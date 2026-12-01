import { and, asc, eq, gte, lt } from 'drizzle-orm';
import type { PgDatabase } from 'drizzle-orm/pg-core';
import { correctionEvents, type dbSchema } from '../db/schema.js';
import type { CorrectionEvent, CorrectionLogStore, CorrectionRange } from './correctionLog.js';

type Db = PgDatabase<any, typeof dbSchema>;

/** Next calendar day (UTC) of a YYYY-MM-DD string, used as an exclusive upper bound. */
function nextDay(day: string): string {
  const d = new Date(`${day}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

/** Correction log in Postgres. Every query is by shop (+ time), on the (shop_id, at) index. */
export class PostgresCorrectionLogStore implements CorrectionLogStore {
  constructor(private readonly db: Db) {}

  async append(event: CorrectionEvent): Promise<void> {
    if (!/^\d{4}-\d{2}/.test(event.at)) throw new Error(`Correction event has no valid time: ${event.at}`);
    await this.db
      .insert(correctionEvents)
      .values({ id: event.id, shopId: event.shopId, at: event.at, kind: event.kind, event })
      .onConflictDoNothing();
  }

  async list(shopId: string, range: CorrectionRange = {}): Promise<CorrectionEvent[]> {
    const rows = await this.db
      .select({ event: correctionEvents.event })
      .from(correctionEvents)
      .where(
        and(
          eq(correctionEvents.shopId, shopId),
          ...(range.from ? [gte(correctionEvents.at, range.from)] : []),
          ...(range.to ? [lt(correctionEvents.at, nextDay(range.to))] : []),
        ),
      )
      .orderBy(asc(correctionEvents.at));
    return rows.map((r) => r.event as CorrectionEvent);
  }
}
