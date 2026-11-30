/**
 * Talks to a TallyPrime HTTP XML server (real, or `mockTallyServer.ts` in demo mode).
 *
 * syncNow = push (masters, then vouchers; outbox events marked SYNCED_LIVE on success)
 *         -> confirm nothing is still PENDING -> pull (Export Data "All Masters" merged by TallyService).
 * Pull is skipped while anything is still PENDING so a failed push is never hidden behind a pull.
 */
import { cleanTallyText, decodeTallyXmlBuffer, findTallyNodes, parseTallyXmlTree } from '@kirana/tally-xml';
import { toTallyDate } from '@kirana/tally-xml';
import type { TallyVoucherLine } from '@kirana/knowledge';
import type { KiranRepository } from '../db/repository.js';
import { AppError, type TallyImportSummary, type TallyServiceInterface } from '../types.js';
import { parseVoucherRegisterXml } from './voucherRegister.js';

export interface TallyImportReply {
  created: number;
  altered: number;
  errors: number;
  exceptions: number;
  errorLines: string[];
}

export interface TallyPushResult {
  created: number;
  altered: number;
  errors: number;
  errorLines: string[];
}

export interface TallySyncResult {
  pushed: TallyPushResult;
  /** null when the pull was skipped because outbox events are still PENDING. */
  pulled: TallyImportSummary | null;
  pendingAfter: number;
}

export interface TallyConnectorOptions {
  url: string;
  repo: KiranRepository;
  tallyService: TallyServiceInterface;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  /**
   * Runs at the end of a successful syncNow (after the masters pull). Errors are swallowed so a
   * knowledge refresh can never fail a sync.
   */
  onSynced?: (shopId: string) => Promise<unknown>;
}

/** Export Data envelope for the "Voucher Register" report over a date range (YYYYMMDD in the request). */
const VOUCHER_REGISTER_ENVELOPE = (fromYmd: string, toYmd: string): string =>
  [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<ENVELOPE>',
    '  <HEADER>',
    '    <VERSION>1</VERSION>',
    '    <TALLYREQUEST>Export Data</TALLYREQUEST>',
    '    <TYPE>Collection</TYPE>',
    '    <ID>Voucher Register</ID>',
    '  </HEADER>',
    '  <BODY>',
    '    <DESC><STATICVARIABLES>',
    '      <SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>',
    `      <SVFROMDATE>${fromYmd}</SVFROMDATE>`,
    `      <SVTODATE>${toYmd}</SVTODATE>`,
    '    </STATICVARIABLES></DESC>',
    '  </BODY>',
    '</ENVELOPE>',
  ].join('\n');

/** Reads the counters of a Tally import reply (`<RESPONSE>` or `<ENVELOPE>` shaped). */
export function parseTallyImportReply(body: string): TallyImportReply {
  const tree = parseTallyXmlTree(body);
  const holder = findFirstWithKeys(tree, ['CREATED', 'ALTERED', 'ERRORS']);
  if (!holder) {
    throw new AppError(502, 'TALLY_BAD_REPLY', 'TallyPrime replied without import counters');
  }
  const count = (key: string): number => {
    const n = Number.parseInt(cleanTallyText(holder[key]), 10);
    return Number.isFinite(n) ? n : 0;
  };
  const errorLines = findTallyNodes(tree, 'LINEERROR')
    .map((n) => cleanTallyText(n))
    .filter((s) => s.length > 0);
  return {
    created: count('CREATED'),
    altered: count('ALTERED'),
    errors: count('ERRORS'),
    exceptions: count('EXCEPTIONS'),
    errorLines,
  };
}

function findFirstWithKeys(node: unknown, keys: string[]): Record<string, unknown> | null {
  if (Array.isArray(node)) {
    for (const child of node) {
      const hit = findFirstWithKeys(child, keys);
      if (hit) return hit;
    }
  } else if (node && typeof node === 'object') {
    const record = node as Record<string, unknown>;
    if (keys.some((k) => k in record)) return record;
    for (const value of Object.values(record)) {
      const hit = findFirstWithKeys(value, keys);
      if (hit) return hit;
    }
  }
  return null;
}

const EXPORT_ENVELOPE = (report: string): string =>
  [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<ENVELOPE>',
    '  <HEADER>',
    '    <VERSION>1</VERSION>',
    '    <TALLYREQUEST>Export Data</TALLYREQUEST>',
    '    <TYPE>Collection</TYPE>',
    `    <ID>${report}</ID>`,
    '  </HEADER>',
    '  <BODY>',
    '    <DESC><STATICVARIABLES><SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT></STATICVARIABLES></DESC>',
    '  </BODY>',
    '</ENVELOPE>',
  ].join('\n');

export class TallyConnector {
  private readonly lastSyncAt = new Map<string, string>();
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;

  constructor(private readonly opts: TallyConnectorOptions) {
    this.fetchImpl = opts.fetchImpl ?? globalThis.fetch.bind(globalThis);
    this.timeoutMs = opts.timeoutMs ?? 15_000;
  }

  get url(): string {
    return this.opts.url;
  }

  getLastSyncAt(shopId: string): string | undefined {
    return this.lastSyncAt.get(shopId);
  }

  private async post(xml: string): Promise<string> {
    let res: Response;
    try {
      res = await this.fetchImpl(this.opts.url, {
        method: 'POST',
        headers: { 'Content-Type': 'text/xml; charset=utf-8' },
        body: xml,
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (err) {
      throw new AppError(
        502,
        'TALLY_UNREACHABLE',
        `Cannot reach TallyPrime at ${this.opts.url}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    const buf = Buffer.from(await res.arrayBuffer());
    const text = decodeTallyXmlBuffer(buf).xml;
    if (!res.ok) {
      throw new AppError(502, 'TALLY_HTTP_ERROR', `TallyPrime answered HTTP ${res.status}`);
    }
    return text;
  }

  private async postImport(xml: string): Promise<TallyImportReply> {
    return parseTallyImportReply(await this.post(xml));
  }

  /** Export Data for a named report, e.g. "All Masters". Returns the raw XML reply. */
  async requestExport(report: string): Promise<string> {
    return this.post(EXPORT_ENVELOPE(report));
  }

  async isReachable(): Promise<boolean> {
    try {
      await this.requestExport('List of Accounts');
      return true;
    } catch {
      return false;
    }
  }

  private async pendingIds(shopId: string, types: string[]): Promise<string[]> {
    const pending = await this.opts.repo.listTallySyncEvents(shopId, { status: 'PENDING' });
    return pending.filter((e) => types.includes(e.entityType)).map((e) => e.eventId);
  }

  /** Sends pending masters, then pending vouchers. Events stay PENDING (with lastError) when TallyPrime rejects them. */
  async push(shopId: string): Promise<TallyPushResult & { syncedEventIds: string[] }> {
    const result: TallyPushResult & { syncedEventIds: string[] } = {
      created: 0,
      altered: 0,
      errors: 0,
      errorLines: [],
      syncedEventIds: [],
    };
    const masterIds = await this.pendingIds(shopId, ['STOCK_ITEM', 'PARTY']);
    const voucherIds = await this.pendingIds(shopId, ['INVOICE', 'RECEIPT', 'PAYMENT']);
    if (masterIds.length === 0 && voucherIds.length === 0) return result;

    const accumulate = (reply: TallyImportReply) => {
      result.created += reply.created;
      result.altered += reply.altered;
      result.errors += reply.errors;
      result.errorLines.push(...reply.errorLines);
    };
    const fail = async (ids: string[], reason: string) => {
      if (ids.length > 0) {
        await this.opts.repo.updateTallySyncEventsStatus(shopId, ids, 'PENDING', reason);
      }
    };

    // 1. Masters (all items and parties). Vouchers depend on them, so stop on failure.
    const masterXml = await this.opts.tallyService.exportMastersXml(shopId);
    const masterReply = await this.postImport(masterXml);
    accumulate(masterReply);
    if (masterReply.errors > 0 || masterReply.errorLines.length > 0) {
      await fail(masterIds, masterReply.errorLines.join('; ') || 'Master import rejected');
      return result;
    }
    if (masterIds.length > 0) {
      await this.opts.repo.updateTallySyncEventsStatus(shopId, masterIds, 'SYNCED_LIVE');
      result.syncedEventIds.push(...masterIds);
    }

    // 2. Vouchers for the pending invoices, receipts and payments.
    if (voucherIds.length === 0) return result;
    let voucherXml: string;
    try {
      voucherXml = (
        await this.opts.tallyService.exportVouchersXml(shopId, { pendingOnly: true, markExported: false })
      ).xml;
    } catch (err) {
      // Kiran's own balance check refused a voucher; nothing is sent for it.
      const reason = err instanceof Error ? err.message : String(err);
      result.errors += 1;
      result.errorLines.push(reason);
      await fail(voucherIds, reason);
      return result;
    }
    const voucherReply = await this.postImport(voucherXml);
    accumulate(voucherReply);
    if (voucherReply.errors > 0 || voucherReply.errorLines.length > 0) {
      await fail(voucherIds, voucherReply.errorLines.join('; ') || 'Voucher import rejected');
      return result;
    }
    await this.opts.repo.updateTallySyncEventsStatus(shopId, voucherIds, 'SYNCED_LIVE');
    result.syncedEventIds.push(...voucherIds);
    return result;
  }

  /** Pulls the company's masters from TallyPrime into Kiran (aliases and barcodes are preserved by the importer). */
  async pull(shopId: string): Promise<TallyImportSummary> {
    const xml = await this.requestExport('All Masters');
    const summary = await this.opts.tallyService.importMastersXml(shopId, xml);
    return summary;
  }

  /**
   * Pulls sales vouchers (stock lines and GST) dated from..to (YYYY-MM-DD, inclusive) from TallyPrime's
   * "Voucher Register" and returns them as knowledge-base lines. Nothing is stored here.
   */
  async pullVouchers(shopId: string, range: { from: string; to: string }): Promise<TallyVoucherLine[]> {
    const xml = await this.post(
      VOUCHER_REGISTER_ENVELOPE(toTallyDate(range.from), toTallyDate(range.to)),
    );
    const shop = await this.opts.repo.getShop(shopId);
    return parseVoucherRegisterXml(xml, shopId, shop?.tallyProfile);
  }

  async pendingCount(shopId: string): Promise<number> {
    return (await this.opts.repo.listTallySyncEvents(shopId, { status: 'PENDING' })).length;
  }

  async syncNow(shopId: string): Promise<TallySyncResult> {
    const pushResult = await this.push(shopId);
    const pushed: TallyPushResult = {
      created: pushResult.created,
      altered: pushResult.altered,
      errors: pushResult.errors,
      errorLines: pushResult.errorLines,
    };
    const pendingAfter = await this.pendingCount(shopId);
    if (pendingAfter > 0) {
      return { pushed, pulled: null, pendingAfter };
    }
    const pulled = await this.pull(shopId);
    this.lastSyncAt.set(shopId, new Date().toISOString());
    if (this.opts.onSynced) {
      try {
        await this.opts.onSynced(shopId);
      } catch {
        // Knowledge refresh is advisory: it must never fail the sync.
      }
    }
    return { pushed, pulled, pendingAfter: 0 };
  }
}
