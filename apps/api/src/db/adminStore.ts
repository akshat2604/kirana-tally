import { and, desc, eq, gte, isNotNull, isNull } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { randomUUID } from 'node:crypto';
import { aiUsage, dbSchema, knowledgeChanges, parserReviews } from './schema.js';

export type KnowledgeChangeKind = 'ALIAS' | 'PAKKA_FLAG' | 'USUAL_RATE' | 'USUAL_GST' | 'PAKKA_CATEGORY';
export type KnowledgeChangeStatus = 'APPLIED' | 'PENDING_APPROVAL' | 'UNDONE' | 'REJECTED';
/** DISCARDED = junk recording (noise, test, wrong shop); never pulled into replay cases. */
export type ParserReviewVerdict = 'CORRECT' | 'FIXED' | 'DISCARDED';

export interface AiUsageInput {
  shopId: string;
  /** ISO timestamp; defaults to now. */
  at?: string;
  channel: string;
  model: string;
  promptTokens: number;
  outputTokens: number;
  costInr: number;
  voiceLogId?: string;
  draftId?: string;
}

export interface AiUsageRow extends AiUsageInput {
  id: string;
  at: string;
}

export interface KnowledgeChangeInput {
  /** null = global (cross-shop) knowledge. */
  shopId: string | null;
  at?: string;
  kind: KnowledgeChangeKind;
  itemId?: string;
  before: unknown;
  after: unknown;
  evidence: unknown;
  status: KnowledgeChangeStatus;
  decidedAt?: string;
}

export interface KnowledgeChangeRow extends KnowledgeChangeInput {
  id: string;
  at: string;
}

export interface ParserReviewInput {
  voiceLogId: string;
  shopId: string;
  reviewedAt?: string;
  verdict: ParserReviewVerdict;
  expected: unknown;
}

export interface ParserReviewRow extends ParserReviewInput {
  id: string;
  reviewedAt: string;
  pulledAt?: string;
}

export interface AdminStore {
  recordUsage(row: AiUsageInput): Promise<void>;
  listUsage(q: { shopId?: string; since?: string }): Promise<AiUsageRow[]>;

  recordKnowledgeChange(c: KnowledgeChangeInput): Promise<KnowledgeChangeRow>;
  listKnowledgeChanges(q: {
    shopId?: string | null;
    status?: KnowledgeChangeStatus;
    kind?: KnowledgeChangeKind;
  }): Promise<KnowledgeChangeRow[]>;
  findPendingChange(
    shopId: string | null,
    kind: KnowledgeChangeKind,
    itemId?: string,
  ): Promise<KnowledgeChangeRow | null>;
  setChangeStatus(id: string, status: KnowledgeChangeStatus, decidedAt: string): Promise<void>;
  replacePendingAfter(id: string, after: unknown, evidence: unknown): Promise<void>;

  saveParserReview(r: ParserReviewInput): Promise<ParserReviewRow>;
  listParserReviews(q: { shopId?: string; pulled?: boolean }): Promise<ParserReviewRow[]>;
  markReviewsPulled(ids: string[]): Promise<void>;
}

function nowIso(): string {
  return new Date().toISOString();
}

/** In-memory admin store (zero-config demo mode and unit tests). */
export class MemoryAdminStore implements AdminStore {
  private usage: AiUsageRow[] = [];
  private changes: KnowledgeChangeRow[] = [];
  private reviews: ParserReviewRow[] = [];

  async recordUsage(row: AiUsageInput): Promise<void> {
    this.usage.push({ ...row, id: randomUUID(), at: row.at ?? nowIso() });
  }

  async listUsage(q: { shopId?: string; since?: string }): Promise<AiUsageRow[]> {
    return this.usage
      .filter((r) => (q.shopId === undefined || r.shopId === q.shopId))
      .filter((r) => (q.since === undefined || r.at >= q.since))
      .map((r) => ({ ...r }));
  }

  async recordKnowledgeChange(c: KnowledgeChangeInput): Promise<KnowledgeChangeRow> {
    const row: KnowledgeChangeRow = { ...c, id: randomUUID(), at: c.at ?? nowIso() };
    this.changes.push(row);
    return { ...row };
  }

  async listKnowledgeChanges(q: {
    shopId?: string | null;
    status?: KnowledgeChangeStatus;
    kind?: KnowledgeChangeKind;
  }): Promise<KnowledgeChangeRow[]> {
    return this.changes
      .filter((r) => q.shopId === undefined || r.shopId === q.shopId)
      .filter((r) => q.status === undefined || r.status === q.status)
      .filter((r) => q.kind === undefined || r.kind === q.kind)
      .map((r) => ({ ...r }));
  }

  async findPendingChange(
    shopId: string | null,
    kind: KnowledgeChangeKind,
    itemId?: string,
  ): Promise<KnowledgeChangeRow | null> {
    const found = this.changes.find(
      (r) =>
        r.status === 'PENDING_APPROVAL' &&
        r.shopId === shopId &&
        r.kind === kind &&
        r.itemId === itemId,
    );
    return found ? { ...found } : null;
  }

  async setChangeStatus(id: string, status: KnowledgeChangeStatus, decidedAt: string): Promise<void> {
    const row = this.changes.find((r) => r.id === id);
    if (row) {
      row.status = status;
      row.decidedAt = decidedAt;
    }
  }

  async replacePendingAfter(id: string, after: unknown, evidence: unknown): Promise<void> {
    const row = this.changes.find((r) => r.id === id);
    if (row) {
      row.after = after;
      row.evidence = evidence;
    }
  }

  async saveParserReview(r: ParserReviewInput): Promise<ParserReviewRow> {
    const row: ParserReviewRow = { ...r, id: randomUUID(), reviewedAt: r.reviewedAt ?? nowIso() };
    this.reviews.push(row);
    return { ...row };
  }

  async listParserReviews(q: { shopId?: string; pulled?: boolean }): Promise<ParserReviewRow[]> {
    return this.reviews
      .filter((r) => q.shopId === undefined || r.shopId === q.shopId)
      .filter((r) => q.pulled === undefined || (r.pulledAt !== undefined) === q.pulled)
      .map((r) => ({ ...r }));
  }

  async markReviewsPulled(ids: string[]): Promise<void> {
    const at = nowIso();
    for (const row of this.reviews) {
      if (ids.includes(row.id)) row.pulledAt = at;
    }
  }
}

type AdminDb = NodePgDatabase<typeof dbSchema>;

/** Postgres (or PGlite) admin store. Tables come from the regular migrations. */
export class PostgresAdminStore implements AdminStore {
  constructor(private readonly db: AdminDb) {}

  async recordUsage(row: AiUsageInput): Promise<void> {
    await this.db.insert(aiUsage).values({
      id: randomUUID(),
      shopId: row.shopId,
      at: row.at ?? nowIso(),
      channel: row.channel,
      model: row.model,
      promptTokens: row.promptTokens,
      outputTokens: row.outputTokens,
      costInr: row.costInr,
      voiceLogId: row.voiceLogId ?? null,
      draftId: row.draftId ?? null,
    });
  }

  async listUsage(q: { shopId?: string; since?: string }): Promise<AiUsageRow[]> {
    const conditions = [
      ...(q.shopId !== undefined ? [eq(aiUsage.shopId, q.shopId)] : []),
      ...(q.since !== undefined ? [gte(aiUsage.at, q.since)] : []),
    ];
    const rows = await this.db
      .select()
      .from(aiUsage)
      .where(conditions.length ? and(...conditions) : undefined)
      .orderBy(desc(aiUsage.at));
    return rows.map((r) => ({
      id: r.id,
      shopId: r.shopId,
      at: r.at,
      channel: r.channel,
      model: r.model,
      promptTokens: r.promptTokens,
      outputTokens: r.outputTokens,
      costInr: r.costInr,
      ...(r.voiceLogId !== null ? { voiceLogId: r.voiceLogId } : {}),
      ...(r.draftId !== null ? { draftId: r.draftId } : {}),
    }));
  }

  async recordKnowledgeChange(c: KnowledgeChangeInput): Promise<KnowledgeChangeRow> {
    const row: KnowledgeChangeRow = { ...c, id: randomUUID(), at: c.at ?? nowIso() };
    await this.db.insert(knowledgeChanges).values({
      id: row.id,
      shopId: row.shopId,
      at: row.at,
      kind: row.kind,
      itemId: row.itemId ?? null,
      before: row.before ?? null,
      after: row.after ?? null,
      evidence: row.evidence ?? null,
      status: row.status,
      decidedAt: row.decidedAt ?? null,
    });
    return row;
  }

  async listKnowledgeChanges(q: {
    shopId?: string | null;
    status?: KnowledgeChangeStatus;
    kind?: KnowledgeChangeKind;
  }): Promise<KnowledgeChangeRow[]> {
    const conditions = [
      ...(q.shopId === null ? [isNull(knowledgeChanges.shopId)] : []),
      ...(typeof q.shopId === 'string' ? [eq(knowledgeChanges.shopId, q.shopId)] : []),
      ...(q.status !== undefined ? [eq(knowledgeChanges.status, q.status)] : []),
      ...(q.kind !== undefined ? [eq(knowledgeChanges.kind, q.kind)] : []),
    ];
    const rows = await this.db
      .select()
      .from(knowledgeChanges)
      .where(conditions.length ? and(...conditions) : undefined)
      .orderBy(desc(knowledgeChanges.at));
    return rows.map(mapChangeRow);
  }

  async findPendingChange(
    shopId: string | null,
    kind: KnowledgeChangeKind,
    itemId?: string,
  ): Promise<KnowledgeChangeRow | null> {
    const [row] = await this.db
      .select()
      .from(knowledgeChanges)
      .where(
        and(
          shopId === null
            ? isNull(knowledgeChanges.shopId)
            : eq(knowledgeChanges.shopId, shopId),
          eq(knowledgeChanges.kind, kind),
          eq(knowledgeChanges.status, 'PENDING_APPROVAL'),
          itemId === undefined ? isNull(knowledgeChanges.itemId) : eq(knowledgeChanges.itemId, itemId),
        ),
      )
      .limit(1);
    return row ? mapChangeRow(row) : null;
  }

  async setChangeStatus(id: string, status: KnowledgeChangeStatus, decidedAt: string): Promise<void> {
    await this.db
      .update(knowledgeChanges)
      .set({ status, decidedAt })
      .where(eq(knowledgeChanges.id, id));
  }

  async replacePendingAfter(id: string, after: unknown, evidence: unknown): Promise<void> {
    await this.db
      .update(knowledgeChanges)
      .set({ after: after ?? null, evidence: evidence ?? null })
      .where(eq(knowledgeChanges.id, id));
  }

  async saveParserReview(r: ParserReviewInput): Promise<ParserReviewRow> {
    const row: ParserReviewRow = { ...r, id: randomUUID(), reviewedAt: r.reviewedAt ?? nowIso() };
    await this.db.insert(parserReviews).values({
      id: row.id,
      voiceLogId: row.voiceLogId,
      shopId: row.shopId,
      reviewedAt: row.reviewedAt,
      verdict: row.verdict,
      expected: row.expected ?? null,
      pulledAt: null,
    });
    return row;
  }

  async listParserReviews(q: { shopId?: string; pulled?: boolean }): Promise<ParserReviewRow[]> {
    const conditions = [
      ...(q.shopId !== undefined ? [eq(parserReviews.shopId, q.shopId)] : []),
      ...(q.pulled === true ? [isNotNull(parserReviews.pulledAt)] : []),
      ...(q.pulled === false ? [isNull(parserReviews.pulledAt)] : []),
    ];
    const rows = await this.db
      .select()
      .from(parserReviews)
      .where(conditions.length ? and(...conditions) : undefined)
      .orderBy(desc(parserReviews.reviewedAt));
    return rows.map((r) => ({
      id: r.id,
      voiceLogId: r.voiceLogId,
      shopId: r.shopId,
      reviewedAt: r.reviewedAt,
      verdict: r.verdict as ParserReviewVerdict,
      expected: r.expected,
      ...(r.pulledAt !== null ? { pulledAt: r.pulledAt } : {}),
    }));
  }

  async markReviewsPulled(ids: string[]): Promise<void> {
    if (ids.length === 0) return;
    const at = nowIso();
    for (const id of ids) {
      await this.db.update(parserReviews).set({ pulledAt: at }).where(eq(parserReviews.id, id));
    }
  }
}

function mapChangeRow(r: typeof knowledgeChanges.$inferSelect): KnowledgeChangeRow {
  return {
    id: r.id,
    shopId: r.shopId,
    at: r.at,
    kind: r.kind as KnowledgeChangeKind,
    ...(r.itemId !== null ? { itemId: r.itemId } : {}),
    before: r.before,
    after: r.after,
    evidence: r.evidence,
    status: r.status as KnowledgeChangeStatus,
    ...(r.decidedAt !== null ? { decidedAt: r.decidedAt } : {}),
  };
}
