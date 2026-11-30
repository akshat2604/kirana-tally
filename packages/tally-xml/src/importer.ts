import { cleanTallyDisplayName } from './display-name.js';
import { XMLParser, XMLValidator } from 'fast-xml-parser';
import {
  GST_SLABS,
  getStateCodeFromGstin,
  getStateCodeFromName,
  type AlternateUnit,
  type GstSlab,
  type Party,
  type PartyRole,
  type StockItem,
} from '@kirana/shared';
import {
  asArray,
  cleanTallyText,
  decodeTallyXmlBuffer,
  isTallyNotApplicable,
  isTallyPrimary,
  parseTallyAmount,
  parseTallyQuantity,
  parseTallyRate,
  round2,
  sanitizeTallyXmlForImport,
  tallyOpeningBalanceToPartyBalance,
  type DecodedXmlEncoding,
} from './xml-utils.js';

export interface ImportedCompany {
  name: string;
  tallyGuid?: string;
  gstin?: string;
  stateCode?: string;
  stateName?: string;
  phone?: string;
}

export interface ImportedUnit {
  name: string;
  originalName?: string;
  decimalPlaces: number;
  uqc?: string;
  isSimpleUnit: boolean;
}

export interface ImportedStockGroup {
  name: string;
  parent?: string;
  tallyGuid?: string;
}

export interface ImportedStockItem {
  name: string;
  tallyName: string;
  tallyGuid?: string;
  stockGroup?: string;
  baseUnit: string;
  /** Mapped from TallyPrime `<ADDITIONALUNITS>`, `<CONVERSION>`, `<DENOMINATOR>` (e.g. 1 Box = 12 Pcs). */
  alternateUnits?: AlternateUnit[];
  hsnCode?: string;
  gstSlab: GstSlab;
  openingStock: number;
  openingRate?: number;
  mrp?: number;
  sellingPrice: number;
  isTaxInclusive: boolean;
  aliases: string[];
  sku?: string;
  barcode?: string;
}

export interface ImportedParty {
  name: string;
  tallyName: string;
  tallyGuid?: string;
  role: PartyRole;
  parentGroup: string;
  /** Direct parent group of the ledger, e.g. 'Sundry Debtors Dhariawad' (village sub-group). */
  group?: string;
  gstin?: string;
  stateCode?: string;
  stateName?: string;
  phone?: string;
  /** Signed balance matching @kirana/shared Party: positive = receivable (Dr), negative = payable (Cr). */
  openingBalance: number;
  aliases: string[];
}

export interface TallyMasterImportResult {
  encoding: DecodedXmlEncoding;
  company: ImportedCompany | null;
  units: ImportedUnit[];
  stockGroups: ImportedStockGroup[];
  stockItems: ImportedStockItem[];
  parties: ImportedParty[];
  warnings: string[];
}

const VALID_GSTIN_RE =
  /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/;

type XmlNode = Record<string, unknown>;

const xmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  parseTagValue: false,
  parseAttributeValue: false,
  trimValues: true,
  processEntities: true,
});

function lookupStateCode(stateName?: string, gstin?: string): string | undefined {
  return getStateCodeFromGstin(gstin) ?? getStateCodeFromName(stateName);
}

function extractLanguageNames(node: XmlNode): string[] {
  const names: string[] = [];
  const langLists = asArray<XmlNode>(
    node['LANGUAGENAME.LIST'] as XmlNode | XmlNode[] | undefined,
  );
  for (const lang of langLists) {
    const nameLists = asArray<XmlNode>(
      lang['NAME.LIST'] as XmlNode | XmlNode[] | undefined,
    );
    for (const nl of nameLists) {
      for (const rawName of asArray(nl['NAME'])) {
        const cleaned = cleanTallyText(rawName);
        if (cleaned && !names.includes(cleaned)) {
          names.push(cleaned);
        }
      }
    }
  }
  return names;
}

function extractMasterName(node: XmlNode): { primaryName: string; aliases: string[] } {
  const attrName = cleanTallyText(node['@_NAME']);
  const tagName = cleanTallyText(node['NAME']);
  const langNames = extractLanguageNames(node);

  const primaryName = attrName || tagName || langNames[0] || '';
  const aliasSet = new Set<string>();

  if (tagName && tagName !== primaryName) {
    aliasSet.add(tagName);
  }
  for (const ln of langNames) {
    if (ln && ln !== primaryName) {
      aliasSet.add(ln);
    }
  }
  const aliasField = cleanTallyText(node['ALIAS']);
  if (aliasField && aliasField !== primaryName) {
    aliasSet.add(aliasField);
  }

  return { primaryName, aliases: [...aliasSet] };
}

function sortByDateField<T extends XmlNode>(entries: T[], field: string): T[] {
  return [...entries].sort((a, b) => {
    const da = cleanTallyText(a[field]);
    const db = cleanTallyText(b[field]);
    return da.localeCompare(db);
  });
}

function normalizeGstSlab(rawRate: number, itemName: string, warnings: string[]): GstSlab {
  if (!Number.isFinite(rawRate) || rawRate <= 0) {
    return 0;
  }
  for (const slab of GST_SLABS) {
    if (Math.abs(rawRate - slab) < 0.05) {
      return slab;
    }
  }
  // Snap to nearest valid Indian GST slab and record a warning
  let nearest: GstSlab = 0;
  let minDiff = Number.POSITIVE_INFINITY;
  for (const slab of GST_SLABS) {
    const diff = Math.abs(rawRate - slab);
    if (diff < minDiff) {
      minDiff = diff;
      nearest = slab;
    }
  }
  warnings.push(
    `StockItem "${itemName}": non-standard GST rate ${rawRate}% snapped to ${nearest}%`,
  );
  return nearest;
}

function extractHsnCode(node: XmlNode): string | undefined {
  // 1. TallyPrime 3.0+ / 4.0+ HSNDETAILS.LIST (pick latest applicable entry with HSNCODE)
  const hsnDetails = sortByDateField(
    asArray<XmlNode>(node['HSNDETAILS.LIST'] as XmlNode | XmlNode[] | undefined),
    'APPLICABLEFROM',
  );
  for (let i = hsnDetails.length - 1; i >= 0; i--) {
    const code = cleanTallyText(hsnDetails[i]?.['HSNCODE']);
    if (code && !isTallyNotApplicable(code)) {
      return code;
    }
  }

  // 2. Tally.ERP 9 / TallyPrime 2.x GSTDETAILS.LIST -> HSNCODE
  const gstDetails = sortByDateField(
    asArray<XmlNode>(node['GSTDETAILS.LIST'] as XmlNode | XmlNode[] | undefined),
    'APPLICABLEFROM',
  );
  for (let i = gstDetails.length - 1; i >= 0; i--) {
    const code = cleanTallyText(gstDetails[i]?.['HSNCODE']);
    if (code && !isTallyNotApplicable(code)) {
      return code;
    }
  }

  // 3. Direct HSNCODE fallback
  const directHsn = cleanTallyText(node['HSNCODE']);
  if (directHsn && !isTallyNotApplicable(directHsn)) {
    return directHsn;
  }

  return undefined;
}

function extractRateFromRateDetails(rateEntries: XmlNode[]): number | null {
  let igstRate = 0;
  let cgstRate = 0;
  let sgstRate = 0;
  let sawAnyRate = false;

  for (const rd of rateEntries) {
    const head = cleanTallyText(rd['GSTRATEDUTYHEAD']).toLowerCase();
    const rateText = cleanTallyText(rd['GSTRATE']);
    const rateNum = Number.parseFloat(rateText);
    if (!Number.isFinite(rateNum)) {
      continue;
    }
    sawAnyRate = true;

    if (
      head === 'igst' ||
      head.includes('integrated')
    ) {
      igstRate = Math.max(igstRate, rateNum);
    } else if (
      head === 'cgst' ||
      head.includes('central')
    ) {
      cgstRate = Math.max(cgstRate, rateNum);
    } else if (
      head === 'sgst' ||
      head.includes('sgst') ||
      head.includes('state') ||
      head.includes('utgst') ||
      head.includes('ut tax')
    ) {
      sgstRate = Math.max(sgstRate, rateNum);
    }
  }

  if (!sawAnyRate) {
    return null;
  }
  if (igstRate > 0) {
    return igstRate;
  }
  if (cgstRate > 0 && sgstRate > 0) {
    return round2(cgstRate + sgstRate);
  }
  if (cgstRate > 0) {
    return round2(cgstRate * 2);
  }
  if (sgstRate > 0) {
    return round2(sgstRate * 2);
  }
  return 0;
}

function extractGstSlab(
  node: XmlNode,
  itemName: string,
  warnings: string[],
): GstSlab {
  const gstDetails = sortByDateField(
    asArray<XmlNode>(node['GSTDETAILS.LIST'] as XmlNode | XmlNode[] | undefined),
    'APPLICABLEFROM',
  );

  for (let i = gstDetails.length - 1; i >= 0; i--) {
    const detail = gstDetails[i];
    if (!detail) continue;

    const taxability = cleanTallyText(detail['TAXABILITY']).toLowerCase();
    if (
      taxability === 'exempt' ||
      taxability === 'nil rated' ||
      taxability === 'non-gst'
    ) {
      return 0;
    }

    // Standard Tally.ERP 9 / TallyPrime 2.x/3.x/4.x: STATEWISEDETAILS.LIST -> RATEDETAILS.LIST
    const statewise = asArray<XmlNode>(
      detail['STATEWISEDETAILS.LIST'] as XmlNode | XmlNode[] | undefined,
    );
    // Prefer "Any" / empty state entry first
    const orderedStates = [...statewise].sort((a, b) => {
      const sa = cleanTallyText(a['STATENAME']).toLowerCase();
      const sb = cleanTallyText(b['STATENAME']).toLowerCase();
      const aIsAny = sa === 'any' || sa === '';
      const bIsAny = sb === 'any' || sb === '';
      if (aIsAny && !bIsAny) return -1;
      if (!aIsAny && bIsAny) return 1;
      return 0;
    });

    for (const sw of orderedStates) {
      const rateDetails = asArray<XmlNode>(
        sw['RATEDETAILS.LIST'] as XmlNode | XmlNode[] | undefined,
      );
      const extracted = extractRateFromRateDetails(rateDetails);
      if (extracted !== null) {
        return normalizeGstSlab(extracted, itemName, warnings);
      }
    }

    // Some TallyPrime 3.0+/4.0+ exports place RATEDETAILS.LIST directly inside GSTDETAILS.LIST
    const directRates = asArray<XmlNode>(
      detail['RATEDETAILS.LIST'] as XmlNode | XmlNode[] | undefined,
    );
    if (directRates.length > 0) {
      const extracted = extractRateFromRateDetails(directRates);
      if (extracted !== null) {
        return normalizeGstSlab(extracted, itemName, warnings);
      }
    }
  }

  return 0;
}

function extractMrp(node: XmlNode): number | undefined {
  const mrpDetails = sortByDateField(
    asArray<XmlNode>(node['MRPDETAILS.LIST'] as XmlNode | XmlNode[] | undefined),
    'FROMDATE',
  );
  for (let i = mrpDetails.length - 1; i >= 0; i--) {
    const detail = mrpDetails[i];
    if (!detail) continue;
    const rateDetails = asArray<XmlNode>(
      detail['MRPRATEDETAILS.LIST'] as XmlNode | XmlNode[] | undefined,
    );
    for (const rd of rateDetails) {
      const parsed = parseTallyRate(rd['MRPRATE']);
      if (parsed.rate > 0) {
        return parsed.rate;
      }
    }
    const directMrp = parseTallyRate(detail['MRPRATE']);
    if (directMrp.rate > 0) {
      return directMrp.rate;
    }
  }

  const stdPrices = sortByDateField(
    asArray<XmlNode>(
      node['STANDARDPRICELIST.LIST'] as XmlNode | XmlNode[] | undefined,
    ),
    'DATE',
  );
  for (let i = stdPrices.length - 1; i >= 0; i--) {
    const parsed = parseTallyRate(stdPrices[i]?.['RATE']);
    if (parsed.rate > 0) {
      return parsed.rate;
    }
  }

  return undefined;
}

function resolvePartyRoleFromGroup(
  parentGroup: string,
  groupParentMap: Map<string, string>,
  warnings: string[],
): PartyRole | null {
  let current = cleanTallyText(parentGroup);
  const visited = new Set<string>();

  for (let depth = 0; depth < 32; depth++) {
    if (!current || isTallyPrimary(current) || isTallyNotApplicable(current)) {
      return null;
    }
    const lower = current.toLowerCase();
    if (lower === 'sundry debtors') {
      return 'CUSTOMER';
    }
    if (lower === 'sundry creditors') {
      return 'SUPPLIER';
    }
    if (visited.has(lower)) {
      warnings.push(`Cyclic accounting group hierarchy detected at "${current}"`);
      return null;
    }
    visited.add(lower);

    const nextParent = groupParentMap.get(lower);
    if (!nextParent) {
      return null;
    }
    current = nextParent;
  }

  return null;
}

function extractLedgerGstDetails(
  node: XmlNode,
  ledgerName: string,
  warnings: string[],
): { gstin?: string; stateName?: string } {
  let rawGstin = '';
  let stateName = '';

  // TallyPrime 3.0+ / 4.0+ LEDGSTREGDETAILS.LIST
  const regDetails = sortByDateField(
    asArray<XmlNode>(
      node['LEDGSTREGDETAILS.LIST'] as XmlNode | XmlNode[] | undefined,
    ),
    'APPLICABLEFROM',
  );
  for (let i = regDetails.length - 1; i >= 0; i--) {
    const reg = regDetails[i];
    if (!reg) continue;
    if (!rawGstin) {
      const g = cleanTallyText(reg['GSTIN']);
      if (g && !isTallyNotApplicable(g)) {
        rawGstin = g;
      }
    }
    if (!stateName) {
      const s = cleanTallyText(reg['STATE']);
      if (s && !isTallyNotApplicable(s)) {
        stateName = s;
      }
    }
  }

  // Fallback to Tally.ERP 9 / TallyPrime 2.x flat fields
  if (!rawGstin) {
    rawGstin = cleanTallyText(node['PARTYGSTIN'] ?? node['GSTIN']);
  }
  if (!stateName) {
    stateName = cleanTallyText(
      node['LEDSTATENAME'] ?? node['PRIORSTATENAME'] ?? node['STATENAME'],
    );
  }

  let validGstin: string | undefined;
  if (rawGstin && !isTallyNotApplicable(rawGstin)) {
    const upper = rawGstin.toUpperCase();
    if (VALID_GSTIN_RE.test(upper)) {
      validGstin = upper;
    } else {
      warnings.push(
        `Ledger "${ledgerName}": ignored invalid GSTIN "${rawGstin}"`,
      );
    }
  }

  return {
    ...(validGstin ? { gstin: validGstin } : {}),
    ...(stateName && !isTallyNotApplicable(stateName) ? { stateName } : {}),
  };
}

function collectTallyMessages(envelope: XmlNode): {
  messages: XmlNode[];
  staticCompanyName?: string;
} {
  const body = (envelope['BODY'] ?? {}) as XmlNode;
  const messages: XmlNode[] = [];
  let staticCompanyName: string | undefined;

  const containerCandidates = [
    body['IMPORTDATA'] as XmlNode | undefined,
    body['EXPORTDATA'] as XmlNode | undefined,
  ];

  for (const container of containerCandidates) {
    if (!container) continue;
    const reqDesc = container['REQUESTDESC'] as XmlNode | undefined;
    const staticVars = reqDesc?.['STATICVARIABLES'] as XmlNode | undefined;
    const svCompany = cleanTallyText(staticVars?.['SVCURRENTCOMPANY']);
    if (svCompany && !staticCompanyName) {
      staticCompanyName = svCompany;
    }

    const reqData = container['REQUESTDATA'] as XmlNode | undefined;
    if (reqData) {
      messages.push(
        ...asArray<XmlNode>(
          reqData['TALLYMESSAGE'] as XmlNode | XmlNode[] | undefined,
        ),
      );
    }
  }

  // Support Tally HTTP live export envelopes (<BODY><DATA><TALLYMESSAGE> or <COLLECTION>)
  const dataNode = body['DATA'] as XmlNode | undefined;
  if (dataNode) {
    messages.push(
      ...asArray<XmlNode>(
        dataNode['TALLYMESSAGE'] as XmlNode | XmlNode[] | undefined,
      ),
    );
    const collection = dataNode['COLLECTION'] as XmlNode | undefined;
    if (collection) {
      messages.push(collection);
    }
  }

  return { messages, staticCompanyName };
}

/**
 * Parses a TallyPrime / Tally.ERP 9 Master XML file (UTF-16LE BOM, UTF-16BE, or UTF-8)
 * supporting both `<IMPORTDATA>` and `<EXPORTDATA>` envelopes and both TallyPrime 2.x/ERP 9
 * and TallyPrime 3.0+/4.0+ GST/HSN schemas.
 */
export function parseTallyMastersXml(
  input: string | Buffer | Uint8Array,
): TallyMasterImportResult {
  const { xml: decodedXml, encoding } = decodeTallyXmlBuffer(input);
  const sanitizedXml = sanitizeTallyXmlForImport(decodedXml);

  const validation = XMLValidator.validate(sanitizedXml);
  if (validation !== true) {
    throw new Error(
      `Invalid Tally XML at line ${validation.err.line}, col ${validation.err.col}: ${validation.err.msg}`,
    );
  }

  const parsed = xmlParser.parse(sanitizedXml) as XmlNode;
  const envelope = parsed['ENVELOPE'] as XmlNode | undefined;
  if (!envelope) {
    throw new Error('Invalid Tally XML: missing root <ENVELOPE> element');
  }

  const warnings: string[] = [];
  const { messages, staticCompanyName } = collectTallyMessages(envelope);

  let company: ImportedCompany | null = null;
  const units: ImportedUnit[] = [];
  const stockGroups: ImportedStockGroup[] = [];
  const groupParentMap = new Map<string, string>();
  const rawStockItems: XmlNode[] = [];
  const rawLedgers: XmlNode[] = [];

  for (const msg of messages) {
    for (const compNode of asArray<XmlNode>(
      msg['COMPANY'] as XmlNode | XmlNode[] | undefined,
    )) {
      const { primaryName } = extractMasterName(compNode);
      if (!primaryName) continue;
      const rawGstin = cleanTallyText(
        compNode['PARTYGSTIN'] ?? compNode['GSTIN'] ?? compNode['CMPGSTIN'],
      ).toUpperCase();
      const validGstin = VALID_GSTIN_RE.test(rawGstin) ? rawGstin : undefined;
      if (rawGstin && !validGstin) {
        warnings.push(`Company "${primaryName}": ignored invalid GSTIN "${rawGstin}"`);
      }
      const stateName =
        cleanTallyText(compNode['STATENAME'] ?? compNode['STATE']) || undefined;
      const phone =
        cleanTallyText(compNode['PHONE'] ?? compNode['PHONENUMBER']) || undefined;
      const tallyGuid = cleanTallyText(compNode['GUID']) || undefined;
      const stateCode = lookupStateCode(stateName, validGstin);
      company = {
        name: primaryName,
        ...(tallyGuid ? { tallyGuid } : {}),
        ...(validGstin ? { gstin: validGstin } : {}),
        ...(stateCode ? { stateCode } : {}),
        ...(stateName ? { stateName } : {}),
        ...(phone ? { phone } : {}),
      };
    }

    for (const unitNode of asArray<XmlNode>(
      msg['UNIT'] as XmlNode | XmlNode[] | undefined,
    )) {
      const name = cleanTallyText(unitNode['@_NAME'] ?? unitNode['NAME']);
      if (!name) continue;
      const originalName = cleanTallyText(unitNode['ORIGINALNAME']) || undefined;
      const decRaw = Number.parseInt(
        cleanTallyText(unitNode['DECIMALPLACES']),
        10,
      );
      const decimalPlaces = Number.isFinite(decRaw) && decRaw >= 0 ? decRaw : 0;
      const uqcRaw = cleanTallyText(
        unitNode['GSTREPUOM'] ?? unitNode['UQC'] ?? unitNode['REPORTINGUQCNAME'],
      );
      const uqc = uqcRaw && !isTallyNotApplicable(uqcRaw) ? uqcRaw : undefined;
      const isSimpleUnit =
        cleanTallyText(unitNode['ISSIMPLEUNIT']).toLowerCase() !== 'no';

      units.push({
        name,
        ...(originalName ? { originalName } : {}),
        decimalPlaces,
        ...(uqc ? { uqc } : {}),
        isSimpleUnit,
      });
    }

    for (const groupNode of asArray<XmlNode>(
      msg['GROUP'] as XmlNode | XmlNode[] | undefined,
    )) {
      const { primaryName } = extractMasterName(groupNode);
      const parent = cleanTallyText(groupNode['PARENT']);
      if (primaryName && parent) {
        groupParentMap.set(primaryName.toLowerCase(), parent);
      }
    }

    for (const sgNode of asArray<XmlNode>(
      msg['STOCKGROUP'] as XmlNode | XmlNode[] | undefined,
    )) {
      const { primaryName } = extractMasterName(sgNode);
      if (!primaryName) continue;
      const parentRaw = cleanTallyText(sgNode['PARENT']);
      const parent =
        parentRaw && !isTallyNotApplicable(parentRaw) ? parentRaw : undefined;
      const tallyGuid = cleanTallyText(sgNode['GUID']) || undefined;
      stockGroups.push({
        name: primaryName,
        ...(parent ? { parent } : {}),
        ...(tallyGuid ? { tallyGuid } : {}),
      });
    }

    rawStockItems.push(
      ...asArray<XmlNode>(msg['STOCKITEM'] as XmlNode | XmlNode[] | undefined),
    );
    rawLedgers.push(
      ...asArray<XmlNode>(msg['LEDGER'] as XmlNode | XmlNode[] | undefined),
    );
  }

  if (!company && staticCompanyName) {
    company = { name: staticCompanyName };
  }

  // Parse stock items
  const stockItems: ImportedStockItem[] = [];
  for (const itemNode of rawStockItems) {
    const { primaryName, aliases } = extractMasterName(itemNode);
    if (!primaryName) continue;

    const tallyGuid = cleanTallyText(itemNode['GUID']) || undefined;
    const parentRaw = cleanTallyText(itemNode['PARENT']);
    const stockGroup =
      parentRaw && !isTallyPrimary(parentRaw) && !isTallyNotApplicable(parentRaw)
        ? parentRaw
        : undefined;

    let baseUnit = cleanTallyText(itemNode['BASEUNITS']);
    if (!baseUnit || isTallyNotApplicable(baseUnit)) {
      baseUnit = 'Pcs';
      warnings.push(`StockItem "${primaryName}": missing BASEUNITS, defaulted to "Pcs"`);
    }

    const hsnCode = extractHsnCode(itemNode);
    const gstSlab = extractGstSlab(itemNode, primaryName, warnings);

    const parsedBal = parseTallyQuantity(itemNode['OPENINGBALANCE']);
    const openingStock = parsedBal.qty;

    let openingRate: number | undefined;
    const parsedRate = parseTallyRate(itemNode['OPENINGRATE']);
    if (parsedRate.rate > 0) {
      openingRate = parsedRate.rate;
    } else if (openingStock > 0) {
      const openingValue = Math.abs(parseTallyAmount(itemNode['OPENINGVALUE']));
      if (openingValue > 0) {
        openingRate = round2(openingValue / openingStock);
      }
    }

    const mrp = extractMrp(itemNode);
    const sellingPrice = mrp ?? openingRate ?? 0;

    let alternateUnits: AlternateUnit[] | undefined;
    const addlUnit = cleanTallyText(itemNode['ADDITIONALUNITS']);
    if (addlUnit && !isTallyNotApplicable(addlUnit)) {
      const denomText = cleanTallyText(itemNode['DENOMINATOR']);
      const denom = denomText ? Number.parseFloat(denomText) : 1;
      const conv = Number.parseFloat(cleanTallyText(itemNode['CONVERSION']));
      if (Number.isFinite(denom) && denom > 0 && Number.isFinite(conv) && conv > 0) {
        const conversionFactor = Math.round((conv / denom) * 1000) / 1000;
        if (conversionFactor > 0) {
          alternateUnits = [
            {
              unit: addlUnit,
              tallyUnitName: addlUnit,
              conversionFactor,
              sellingPrice: round2(sellingPrice * conversionFactor),
              ...(mrp !== undefined ? { mrp: round2(mrp * conversionFactor) } : {}),
              aliases: [],
            },
          ];
        }
      }
    }

    const sku = cleanTallyText(itemNode['PARTNO']) || undefined;
    const barcode = cleanTallyText(itemNode['BARCODE']) || undefined;

    stockItems.push({
      name: primaryName,
      tallyName: primaryName,
      ...(tallyGuid ? { tallyGuid } : {}),
      ...(stockGroup ? { stockGroup } : {}),
      baseUnit,
      ...(alternateUnits ? { alternateUnits } : {}),
      ...(hsnCode ? { hsnCode } : {}),
      gstSlab,
      openingStock,
      ...(openingRate !== undefined ? { openingRate } : {}),
      ...(mrp !== undefined ? { mrp } : {}),
      sellingPrice,
      isTaxInclusive: true,
      aliases,
      ...(sku ? { sku } : {}),
      ...(barcode ? { barcode } : {}),
    });
  }

  // Parse party ledgers (Sundry Debtors / Sundry Creditors + custom nested child groups)
  const parties: ImportedParty[] = [];
  for (const ledgerNode of rawLedgers) {
    const { primaryName, aliases } = extractMasterName(ledgerNode);
    if (!primaryName) continue;

    const parentGroup = cleanTallyText(ledgerNode['PARENT']);
    const role = resolvePartyRoleFromGroup(parentGroup, groupParentMap, warnings);
    if (!role) {
      continue;
    }

    const tallyGuid = cleanTallyText(ledgerNode['GUID']) || undefined;
    const { gstin, stateName } = extractLedgerGstDetails(
      ledgerNode,
      primaryName,
      warnings,
    );
    const stateCode = lookupStateCode(stateName, gstin);
    const phone =
      cleanTallyText(
        ledgerNode['LEDGERMOBILE'] ??
          ledgerNode['LEDGERPHONE'] ??
          ledgerNode['LEDGERCONTACT'],
      ) || undefined;

    const tallyOpening = parseTallyAmount(ledgerNode['OPENINGBALANCE']);
    const openingBalance = tallyOpeningBalanceToPartyBalance(tallyOpening);

    parties.push({
      name: primaryName,
      tallyName: primaryName,
      ...(tallyGuid ? { tallyGuid } : {}),
      role,
      parentGroup,
      ...(parentGroup ? { group: parentGroup } : {}),
      ...(gstin ? { gstin } : {}),
      ...(stateCode ? { stateCode } : {}),
      ...(stateName ? { stateName } : {}),
      ...(phone ? { phone } : {}),
      openingBalance,
      aliases,
    });
  }

  return {
    encoding,
    company,
    units,
    stockGroups,
    stockItems,
    parties,
    warnings,
  };
}

/**
 * Converts imported Tally stock items into `@kirana/shared` `StockItem` records for a shop.
 */
export function toSharedStockItems(
  importedItems: ImportedStockItem[],
  shopId: string,
): StockItem[] {
  return importedItems.map((item, idx) => ({
    id: `item-${idx + 1}`,
    shopId,
    name: item.name,
    tallyName: item.tallyName,
    ...(item.tallyGuid ? { tallyGuid: item.tallyGuid } : {}),
    ...(item.sku ? { sku: item.sku } : {}),
    ...(item.barcode ? { barcode: item.barcode } : {}),
    ...(item.hsnCode ? { hsnCode: item.hsnCode } : {}),
    gstSlab: item.gstSlab,
    baseUnit: item.baseUnit,
    ...(item.alternateUnits ? { alternateUnits: item.alternateUnits } : {}),
    ...(item.mrp !== undefined ? { mrp: item.mrp } : {}),
    sellingPrice: item.sellingPrice,
    isTaxInclusive: item.isTaxInclusive,
    isQuickItem: false,
    aliases: item.aliases,
    openingStock: item.openingStock,
    ...(item.openingRate !== undefined ? { openingRate: item.openingRate } : {}),
  }));
}

/**
 * Converts imported Tally parties into `@kirana/shared` `Party` records for a shop.
 */
export function toSharedParties(
  importedParties: ImportedParty[],
  shopId: string,
): Party[] {
  return importedParties.map((party, idx) => ({
    id: `party-${idx + 1}`,
    shopId,
    name: cleanTallyDisplayName(party.name),
    tallyName: party.tallyName,
    ...(party.tallyGuid ? { tallyGuid: party.tallyGuid } : {}),
    role: party.role,
    ...(party.group ? { group: party.group } : {}),
    ...(party.phone ? { phone: party.phone } : {}),
    ...(party.gstin ? { gstin: party.gstin } : {}),
    ...(party.stateCode ? { stateCode: party.stateCode } : {}),
    ...(party.stateName ? { stateName: party.stateName } : {}),
    aliases: party.aliases,
    openingBalance: party.openingBalance,
  }));
}
