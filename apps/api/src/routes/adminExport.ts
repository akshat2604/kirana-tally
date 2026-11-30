// Admin export (spec 2026-12-01 correction-log §3): one shop, one date range, streamed as JSONL.
// Each line is one JSON object with a `section` field:
//   correction  every correction event (correctionLog)
//   pair        a labelled photo/voice recording: AI reading + final bill (no audio bytes)
//   item        current catalog items (aliases, pakka default, units)
//   customer    current parties (aliases, group)
//   bill        finalized invoices in range (with lines), and kacha slips in range
// Real names are kept (owner decision, 30 Nov). Owner-only: registered with the admin guard.
import { Readable } from 'node:stream';
import type { FastifyInstance, FastifyRequest, RouteShorthandOptions } from 'fastify';
import type { VoiceLogRecord } from '@kirana/knowledge';
import type { StockLedgerEntry, PartyLedgerEntry } from '@kirana/shared';
import { isDateBound, type CorrectionRange } from '../services/correctionLog.js';
import { AppError, type AppContext } from '../types.js';

/**
 * Dates are whole UTC days: a record or event is in range when the UTC calendar day of its
 * timestamp (`at` / `createdAt`) falls between `from` and `to`, both inclusive. Bills and their
 * invoice dates are compared as given (they are already calendar dates).
 */
function utcDayOf(iso: string): string {
  return iso.slice(0, 10);
}

function inDayRange(iso: string, from: string, to: string): boolean {
  const day = utcDayOf(iso);
  return day >= from && day <= to;
}

function safeFilePart(value: string): string {
  return value.replace(/[^A-Za-z0-9_-]/g, '_');
}

/** Kacha slips are not stored as records: each one is a set of stock ledger rows (and maybe a
 *  udhaar party ledger row) sharing the slip id `kacha_<uuid>` as sourceId. Rebuild them here. */
function kachaSlipsOf(
  stockRows: StockLedgerEntry[],
  partyRows: PartyLedgerEntry[],
  from: string,
  to: string,
): Record<string, unknown>[] {
  const bySlip = new Map<string, StockLedgerEntry[]>();
  for (const row of stockRows) {
    if (!row.sourceId.startsWith('kacha_')) continue;
    if (!inDayRange(row.createdAt, from, to)) continue;
    const list = bySlip.get(row.sourceId) ?? [];
    list.push(row);
    bySlip.set(row.sourceId, list);
  }
  const partyBySlip = new Map<string, PartyLedgerEntry>();
  for (const row of partyRows) {
    if (row.sourceId.startsWith('kacha_')) partyBySlip.set(row.sourceId, row);
  }
  return [...bySlip.entries()]
    .sort(([, a], [, b]) => (a[0]!.createdAt < b[0]!.createdAt ? -1 : 1))
    .map(([slipId, rows]) => {
      const party = partyBySlip.get(slipId);
      return {
        kind: 'KACHA_SLIP',
        id: slipId,
        createdAt: rows[0]!.createdAt,
        partyId: party?.partyId ?? null,
        // Ledger rows hold base quantities and rates; the billed unit and overrides are not stored.
        paymentMode: party ? 'CREDIT' : 'CASH',
        lines: rows.map((r) => ({
          itemId: r.itemId,
          baseQty: -r.qtyDelta,
          baseUnit: r.unit,
          rate: r.rate ?? null,
        })),
      };
    });
}

export function registerAdminExportRoutes(
  app: FastifyInstance,
  ctx: AppContext,
  adminOnly: Pick<RouteShorthandOptions, 'preHandler'>,
): void {
  app.get('/api/admin/export', adminOnly, async (request: FastifyRequest, reply) => {
    const query = (request.query ?? {}) as Record<string, unknown>;
    const shopId = typeof query.shopId === 'string' ? query.shopId : '';
    const from = typeof query.from === 'string' ? query.from : '';
    const to = typeof query.to === 'string' ? query.to : '';
    if (!shopId) throw new AppError(400, 'VALIDATION_ERROR', 'shopId is required');
    if (!isDateBound(from) || !isDateBound(to)) {
      throw new AppError(400, 'VALIDATION_ERROR', 'from and to must be YYYY-MM-DD');
    }
    if (from > to) throw new AppError(400, 'VALIDATION_ERROR', 'from must not be after to');
    if (!(await ctx.repo.getShop(shopId))) {
      throw new AppError(404, 'SHOP_NOT_FOUND', `Shop "${shopId}" not found`);
    }

    const range: CorrectionRange = { from, to };

    async function* lines(): AsyncGenerator<string> {
      const out = (section: string, data: object) => `${JSON.stringify({ section, ...data })}\n`;

      if (ctx.correctionLog) {
        for (const event of await ctx.correctionLog.list(shopId, range)) {
          yield out('correction', event);
        }
      }

      if (ctx.voiceLog) {
        const records: VoiceLogRecord[] = await ctx.voiceLog.list({ shopId, labeledOnly: true });
        for (const r of records) {
          if (!r.label || !inDayRange(r.createdAt, from, to)) continue;
          const inputType = r.channel === 'PHOTO' ? 'PHOTO' : r.audio ? 'VOICE' : null;
          if (!inputType) continue;
          yield out('pair', {
            recordId: r.id,
            shopId: r.shopId,
            createdAt: r.createdAt,
            inputType,
            channel: r.channel,
            transcript: r.transcript,
            inputText: r.inputText ?? null,
            parserSource: r.parserSource ?? null,
            model: r.model,
            aiReading: r.parsedLines,
            finalBill: r.label,
          });
        }
      }

      for (const item of await ctx.repo.listStockItems(shopId)) {
        yield out('item', item);
      }

      for (const party of await ctx.repo.listParties(shopId)) {
        yield out('customer', party);
      }

      const invoices = await ctx.repo.listInvoices(shopId, { fromDate: from, toDate: to });
      for (const invoice of invoices) {
        yield out('bill', { kind: 'INVOICE', ...invoice });
      }

      const [stockRows, partyRows] = await Promise.all([
        ctx.repo.listStockLedgerEntries(shopId),
        ctx.repo.listPartyLedgerEntries(shopId),
      ]);
      for (const slip of kachaSlipsOf(stockRows, partyRows, from, to)) {
        yield out('bill', slip);
      }
    }

    reply
      .header('Content-Type', 'application/x-ndjson; charset=utf-8')
      .header('Content-Disposition', `attachment; filename="kiran-export-${safeFilePart(shopId)}.jsonl"`);
    return reply.send(Readable.from(lines()));
  });
}
