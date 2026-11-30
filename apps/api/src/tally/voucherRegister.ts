/**
 * Parses a TallyPrime "Voucher Register" Export Data reply (sales vouchers) into per-line rows for the
 * knowledge base. Pure: no I/O. Works the same on the mock and on a real TallyPrime reply.
 *
 * Per sales voucher: the stock lines are ALLINVENTORYENTRIES.LIST (item, actual qty, taxable amount),
 * and the GST rate of each line comes from its sales ledger ("Sales @ 5%"). If a line has no readable
 * ledger, the voucher's GST ledger lines ("CGST @ 2.5%", "SGST @ 2.5%", "IGST @ 5%") are used when they
 * name exactly one slab.
 */
import {
  asArray,
  cleanTallyText,
  findTallyNodes,
  fromTallyDate,
  parseTallyAmount,
  parseTallyQuantity,
  parseTallyXmlTree,
} from '@kirana/tally-xml';
import type { ShopTallyProfile } from '@kirana/shared';
import type { TallyVoucherLine } from '@kirana/knowledge';

type Node = Record<string, unknown>;

/** Slab from a sales ledger name ("Sales @ 5%"). Undefined when the name has no percentage. */
export function slabFromSalesLedger(name: string): number | undefined {
  const m = /@\s*(\d+(?:\.\d+)?)\s*%/.exec(name);
  return m ? Number(m[1]) : undefined;
}

/** Slab from a GST duty ledger name: CGST/SGST at half the slab, IGST at the full slab. */
export function slabFromGstLedger(name: string): number | undefined {
  const m = /^\s*(CGST|SGST|UTGST|IGST)\s*@\s*(\d+(?:\.\d+)?)\s*%/i.exec(name);
  if (!m) return undefined;
  const rate = Number(m[2]);
  return m[1]!.toUpperCase() === 'IGST' ? rate : rate * 2;
}

function voucherGstFallback(voucher: Node): number | undefined {
  const slabs = new Set<number>();
  for (const entry of asArray<Node>(voucher['LEDGERENTRIES.LIST'] as Node | Node[] | undefined)) {
    const slab = slabFromGstLedger(cleanTallyText(entry['LEDGERNAME']));
    if (slab !== undefined) slabs.add(slab);
  }
  return slabs.size === 1 ? [...slabs][0] : undefined;
}

/** Slab from a line's RATEDETAILS GSTRATE (the total slab, as Tally prints it). */
function slabFromRateDetails(inv: Node): number | undefined {
  for (const detail of asArray<Node>(inv['RATEDETAILS.LIST'] as Node | Node[] | undefined)) {
    const rate = Number(cleanTallyText(detail['GSTRATE']));
    if (Number.isFinite(rate) && cleanTallyText(detail['GSTRATE']) !== '') return rate;
  }
  return undefined;
}

/**
 * Parses the reply. A voucher is a sale when its type is "sales" or one of the shop's
 * `profile.salesVoucherTypes` (case-insensitive). Without a profile only "sales" counts.
 * Non-sales vouchers and vouchers with unreadable dates are skipped.
 */
export function parseVoucherRegisterXml(
  xml: string,
  shopId: string,
  profile?: ShopTallyProfile,
): TallyVoucherLine[] {
  const tree = parseTallyXmlTree(xml);
  const out: TallyVoucherLine[] = [];
  const salesTypes = new Set<string>(['sales', ...(profile?.salesVoucherTypes ?? []).map((t) => t.toLowerCase())]);

  for (const voucher of findTallyNodes(tree, 'VOUCHER')) {
    const vtype = (cleanTallyText(voucher['VOUCHERTYPENAME']) || cleanTallyText(voucher['@_VCHTYPE'])).toLowerCase();
    if (!salesTypes.has(vtype)) continue;

    let voucherDate: string;
    try {
      voucherDate = fromTallyDate(cleanTallyText(voucher['DATE']));
    } catch {
      continue;
    }
    const guid =
      cleanTallyText(voucher['GUID']) || cleanTallyText(voucher['@_REMOTEID']) || cleanTallyText(voucher['REMOTEID']);
    if (!guid) continue;

    const voucherNumber = cleanTallyText(voucher['VOUCHERNUMBER']);
    const partyName = cleanTallyText(voucher['PARTYLEDGERNAME']);
    const fallbackSlab = voucherGstFallback(voucher);

    asArray<Node>(voucher['ALLINVENTORYENTRIES.LIST'] as Node | Node[] | undefined).forEach((inv, lineIndex) => {
      const stockItemName = cleanTallyText(inv['STOCKITEMNAME']);
      if (!stockItemName) return;
      const { qty, unit } = parseTallyQuantity(inv['ACTUALQTY']);
      const alloc = asArray<Node>(inv['ACCOUNTINGALLOCATIONS.LIST'] as Node | Node[] | undefined)[0];
      const ledgerSlab = slabFromSalesLedger(cleanTallyText(alloc?.['LEDGERNAME']));
      const taxablePaise = Math.round(Math.abs(parseTallyAmount(inv['AMOUNT'])) * 100);
      const gstSlab = ledgerSlab ?? slabFromRateDetails(inv) ?? fallbackSlab;
      out.push({
        shopId,
        voucherGuid: guid,
        lineIndex,
        voucherDate,
        voucherNumber,
        partyName,
        stockItemName,
        qty,
        unit: unit ?? '',
        taxablePaise,
        ...(gstSlab !== undefined ? { gstSlab } : {}),
      });
    });
  }
  return out;
}
