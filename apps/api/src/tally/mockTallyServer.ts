/**
 * In-process mock of TallyPrime's HTTP XML server (default port 9000).
 *
 * Demo stand-in for a real TallyPrime company: a POST with `<TALLYREQUEST>Import Data</TALLYREQUEST>`
 * creates or alters masters and vouchers; `Export Data` returns the company's masters.
 *
 * Idempotency rule (same as TallyPrime's GUID/REMOTEID behaviour):
 * - a master (stock item / ledger) is ALTERED when its NAME (case-insensitive) already exists, else CREATED;
 * - a voucher is ALTERED when its GUID (or REMOTEID) already exists, else CREATED. Re-importing never duplicates.
 *
 * Vouchers are rejected (ERRORS +1, one LINEERROR, nothing stored) when a ledger or stock item is unknown,
 * when there are fewer than two ledger entries, or when the ledger entries do not net to exactly 0.00.
 *
 * Run standalone: `npm run tally:mock` from the repo root (port from TALLY_MOCK_PORT, default 9000).
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { pathToFileURL } from 'node:url';
import type { Shop } from '@kirana/shared';
import {
  asArray,
  cleanTallyText,
  decodeTallyXmlBuffer,
  escapeXml,
  exportMastersToTallyXml,
  findTallyNodes,
  parseTallyAmount,
  parseTallyMastersXml,
  parseTallyXmlTree,
  toSharedParties,
  toSharedStockItems,
  type ImportedParty,
  type ImportedStockItem,
} from '@kirana/tally-xml';
import { MockTallyMasterSource } from '../services/tallyMasterSource.js';
import { loadResolvedConfig } from '../platform/config/index.js';
import {
  generateDemoSales,
  renderVoucherRegisterXml,
  salesVoucherFromNode,
  type MockSalesVoucher,
} from './mockSalesRegister.js';

export const MOCK_TALLY_COMPANY_NAME = 'Shree Ganesh Kirana Store';

export interface MockTallyCounters {
  created: number;
  altered: number;
  errors: number;
  lineErrors: string[];
}

export interface MockTallyLedger {
  name: string;
  guid?: string;
  parent?: string;
}

export interface MockTallyVoucher {
  guid: string;
  voucherType: string;
  voucherNumber: string;
  date: string;
  partyLedger: string;
}

type Node = Record<string, unknown>;

/** The company's data inside the mock. Tests may mutate it directly to simulate a change made in TallyPrime. */
export class MockTallyCompany {
  readonly stockItems = new Map<string, ImportedStockItem>();
  readonly parties = new Map<string, ImportedParty>();
  readonly ledgers = new Map<string, MockTallyLedger>();
  readonly vouchers = new Map<string, MockTallyVoucher>();
  /** Sales vouchers with their stock lines: the DEMO seed plus any Kiran sales pushed in. Served by "Voucher Register". */
  readonly sales: MockSalesVoucher[] = [];

  constructor(readonly companyName: string) {}

  /** Voucher Register export for [fromYmd, toYmd] (YYYYMMDD, inclusive). */
  exportVoucherRegisterXml(fromYmd: string, toYmd: string): string {
    return renderVoucherRegisterXml(this.sales, fromYmd, toYmd);
  }

  /** Creates or alters a stock item by its Tally name. */
  upsertStockItem(item: ImportedStockItem): 'CREATED' | 'ALTERED' {
    const key = item.tallyName.trim().toLowerCase();
    const existed = this.stockItems.has(key);
    this.stockItems.set(key, item);
    if (!this.ledgers.has(key)) {
      this.ledgers.set(key, { name: item.tallyName });
    }
    return existed ? 'ALTERED' : 'CREATED';
  }

  /** Imports an XML document the way Tally's Import Data does. Never throws; problems become LINEERRORs. */
  importXml(xml: string): MockTallyCounters {
    const counters: MockTallyCounters = { created: 0, altered: 0, errors: 0, lineErrors: [] };
    let tree: Node;
    try {
      tree = parseTallyXmlTree(xml);
    } catch (err) {
      counters.errors += 1;
      counters.lineErrors.push(`Invalid XML: ${errorText(err)}`);
      return counters;
    }

    const bump = (outcome: 'CREATED' | 'ALTERED') => {
      if (outcome === 'CREATED') counters.created += 1;
      else counters.altered += 1;
    };

    // Masters first, as Kiran sends them: stock items and ledgers (parties are ledgers too).
    const stockNodes = findTallyNodes(tree, 'STOCKITEM');
    const ledgerNodes = findTallyNodes(tree, 'LEDGER');
    if (stockNodes.length > 0 || ledgerNodes.length > 0) {
      try {
        const parsed = parseTallyMastersXml(xml);
        for (const item of parsed.stockItems) bump(this.upsertStockItem(item));
        for (const party of parsed.parties) {
          this.parties.set(party.tallyName.trim().toLowerCase(), party);
        }
        for (const node of ledgerNodes) {
          const name = cleanTallyText(node['@_NAME']);
          if (!name) continue;
          const key = name.toLowerCase();
          const existed = this.ledgers.has(key);
          const guid = cleanTallyText(node['GUID']);
          const parent = cleanTallyText(node['PARENT']);
          this.ledgers.set(key, {
            name,
            ...(guid ? { guid } : {}),
            ...(parent ? { parent } : {}),
          });
          bump(existed ? 'ALTERED' : 'CREATED');
        }
      } catch (err) {
        counters.errors += 1;
        counters.lineErrors.push(`Master import failed: ${errorText(err)}`);
      }
    }

    for (const voucher of findTallyNodes(tree, 'VOUCHER')) {
      const problem = this.checkVoucher(voucher);
      if (problem) {
        counters.errors += 1;
        counters.lineErrors.push(problem);
        continue;
      }
      const guid =
        cleanTallyText(voucher['GUID']) ||
        cleanTallyText(voucher['@_REMOTEID']) ||
        cleanTallyText(voucher['REMOTEID']);
      const existed = this.vouchers.has(guid);
      this.vouchers.set(guid, {
        guid,
        voucherType: cleanTallyText(voucher['VOUCHERTYPENAME']) || cleanTallyText(voucher['@_VCHTYPE']),
        voucherNumber: cleanTallyText(voucher['VOUCHERNUMBER']),
        date: cleanTallyText(voucher['DATE']),
        partyLedger: cleanTallyText(voucher['PARTYLEDGERNAME']),
      });
      const sale = salesVoucherFromNode(voucher);
      if (sale) {
        const at = this.sales.findIndex((s) => s.guid === sale.guid);
        if (at >= 0) this.sales[at] = sale;
        else this.sales.push(sale);
      }
      bump(existed ? 'ALTERED' : 'CREATED');
    }

    return counters;
  }

  /** Returns a voucher error message, or null when the voucher can be stored. */
  private checkVoucher(voucher: Node): string | null {
    const label =
      `${cleanTallyText(voucher['VOUCHERTYPENAME']) || 'Voucher'} ` +
      (cleanTallyText(voucher['VOUCHERNUMBER']) || cleanTallyText(voucher['GUID']));
    const problems: string[] = [];
    // Every amount that Tally nets to zero: ledger entries plus the accounting allocations under inventory lines.
    const amounts: Array<{ ledger: string; amount: string }> = [];
    const referencedLedgers: string[] = [];

    const partyLedger = cleanTallyText(voucher['PARTYLEDGERNAME']);
    if (partyLedger) referencedLedgers.push(partyLedger);

    for (const key of ['LEDGERENTRIES.LIST', 'ALLLEDGERENTRIES.LIST']) {
      for (const e of asArray<Node>(voucher[key] as Node | Node[] | undefined)) {
        const ledger = cleanTallyText(e['LEDGERNAME']);
        amounts.push({ ledger, amount: cleanTallyText(e['AMOUNT']) });
        referencedLedgers.push(ledger);
      }
    }
    for (const inv of asArray<Node>(voucher['ALLINVENTORYENTRIES.LIST'] as Node | Node[] | undefined)) {
      const stock = cleanTallyText(inv['STOCKITEMNAME']);
      if (!this.stockItems.has(stock.toLowerCase())) {
        problems.push(`stock item "${stock}" does not exist`);
      }
      for (const alloc of asArray<Node>(inv['ACCOUNTINGALLOCATIONS.LIST'] as Node | Node[] | undefined)) {
        const ledger = cleanTallyText(alloc['LEDGERNAME']);
        amounts.push({ ledger, amount: cleanTallyText(alloc['AMOUNT']) });
        referencedLedgers.push(ledger);
      }
    }

    for (const ledger of new Set(referencedLedgers)) {
      if (!this.ledgers.has(ledger.toLowerCase())) {
        problems.push(`ledger "${ledger}" does not exist`);
      }
    }

    if (amounts.length < 2) {
      problems.push('a voucher needs at least two ledger entries');
    } else {
      const netPaise = amounts.reduce(
        (sum, e) => sum + Math.round(parseTallyAmount(e.amount) * 100),
        0,
      );
      if (netPaise !== 0) {
        problems.push(`ledger entries do not balance to 0.00 (difference ${(netPaise / 100).toFixed(2)})`);
      }
    }

    return problems.length === 0 ? null : `Voucher ${label}: ${problems.join('; ')}`;
  }

  /** Tally "All Masters" export: the company's stock items and parties (standard ledgers are regenerated). */
  exportMastersXml(): string {
    const shop = this.shopLike();
    return exportMastersToTallyXml({
      shop,
      items: toSharedStockItems([...this.stockItems.values()], shop.id),
      parties: toSharedParties([...this.parties.values()], shop.id),
      includeStandardLedgers: true,
    });
  }

  private shopLike(): Shop {
    return {
      id: 'mock-tally-company',
      name: this.companyName,
      tallyCompanyName: this.companyName,
      stateCode: '08',
      stateName: 'Rajasthan',
      gstMode: 'REGULAR',
      tallyCashMode: 'INDIVIDUAL',
      phone: '0000000000',
    };
  }
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export interface MockTallyServer {
  url: string;
  port: number;
  state: MockTallyCompany;
  close(): Promise<void>;
}

export interface StartMockTallyOptions {
  /** 0 picks a free port (tests). Defaults to 9000, TallyPrime's default. */
  port?: number;
  host?: string;
}

const SEED_SHOP: Shop = {
  id: 'mock-seed-shop',
  name: MOCK_TALLY_COMPANY_NAME,
  tallyCompanyName: MOCK_TALLY_COMPANY_NAME,
  stateCode: '08',
  stateName: 'Rajasthan',
  gstMode: 'REGULAR',
  tallyCashMode: 'INDIVIDUAL',
  phone: '0000000000',
};

/** A company seeded from the same masters the API demo shop imports. */
export async function createSeededMockCompany(): Promise<MockTallyCompany> {
  const company = new MockTallyCompany(MOCK_TALLY_COMPANY_NAME);
  const masters = await new MockTallyMasterSource().fetchMastersXml(SEED_SHOP);
  company.importXml(masters);
  // A TallyPrime company always has the standard ledgers (Cash, Bank, GST sales/purchase/duty, Round Off).
  company.importXml(exportMastersToTallyXml({ shop: SEED_SHOP, includeStandardLedgers: true }));
  company.sales.push(...generateDemoSales());
  return company;
}

function replyXml(res: ServerResponse, status: number, body: string): void {
  res.writeHead(status, { 'Content-Type': 'text/xml; charset=utf-8' });
  res.end(body);
}

function counterReply(c: MockTallyCounters): string {
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<RESPONSE>',
    `<CREATED>${c.created}</CREATED>`,
    `<ALTERED>${c.altered}</ALTERED>`,
    '<DELETED>0</DELETED>',
    '<EXCEPTIONS>0</EXCEPTIONS>',
    `<ERRORS>${c.errors}</ERRORS>`,
    ...c.lineErrors.map((e) => `<LINEERROR>${escapeXml(e)}</LINEERROR>`),
    '</RESPONSE>',
  ].join('');
}

function readBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

export async function startMockTallyServer(
  options: StartMockTallyOptions = {},
): Promise<MockTallyServer> {
  const state = await createSeededMockCompany();
  const host = options.host ?? '127.0.0.1';

  const server: Server = createServer((req, res) => {
    void (async () => {
      if (req.method !== 'POST') {
        res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('TallyPrime mock server is running');
        return;
      }
      try {
        const xml = decodeTallyXmlBuffer(await readBody(req)).xml;
        const requestType = /<TALLYREQUEST>\s*([^<]*?)\s*<\/TALLYREQUEST>/i
          .exec(xml)?.[1]
          ?.trim()
          .toLowerCase();
        const reportId = /<ID>\s*([^<]*?)\s*<\/ID>/i.exec(xml)?.[1]?.trim().toLowerCase();
        if (requestType === 'export data' && reportId === 'voucher register') {
          const from = /<SVFROMDATE>\s*(\d{8})\s*<\/SVFROMDATE>/i.exec(xml)?.[1] ?? '00000101';
          const to = /<SVTODATE>\s*(\d{8})\s*<\/SVTODATE>/i.exec(xml)?.[1] ?? '99991231';
          replyXml(res, 200, state.exportVoucherRegisterXml(from, to));
        } else if (requestType === 'export data') {
          const masters = state
            .exportMastersXml()
            .replace('<TALLYREQUEST>Import Data</TALLYREQUEST>', '<TALLYREQUEST>Export Data</TALLYREQUEST>');
          replyXml(res, 200, masters);
        } else if (requestType === 'import data') {
          replyXml(res, 200, counterReply(state.importXml(xml)));
        } else {
          replyXml(
            res,
            200,
            counterReply({ created: 0, altered: 0, errors: 1, lineErrors: ['Unknown TALLYREQUEST'] }),
          );
        }
      } catch (err) {
        replyXml(
          res,
          500,
          counterReply({ created: 0, altered: 0, errors: 1, lineErrors: [errorText(err)] }),
        );
      }
    })();
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(options.port ?? 9000, host, () => resolve());
  });
  const port = (server.address() as AddressInfo).port;

  return {
    url: `http://${host}:${port}`,
    port,
    state,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.closeAllConnections();
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}

const isEntrypoint =
  typeof process.argv[1] === 'string' &&
  import.meta.url === pathToFileURL(process.argv[1]).href;

if (isEntrypoint) {
  const port = loadResolvedConfig().settings.tally.mock.port;
  startMockTallyServer({ port })
    .then((mock) => {
      console.log(`Mock TallyPrime running at ${mock.url} (company "${MOCK_TALLY_COMPANY_NAME}")`);
    })
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}
