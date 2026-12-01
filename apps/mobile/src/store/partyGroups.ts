import type { FinalizedInvoice } from '@kirana/shared';
import type { PartyWithLive } from '../types';

/** Section title for parties with no Tally group (or only a bare "Sundry Debtors" group). */
export const OTHER_GROUP = 'Other';

const SUNDRY_PREFIX = /^\s*sundry\s+(debtors|creditors)\b\s*/i;

/** "Sundry Debtors Dhariawad" -> "Dhariawad". No group, or nothing left after cleaning -> "Other". */
export function villageFromGroup(group: string | null | undefined): string {
  const cleaned = (group ?? '').replace(SUNDRY_PREFIX, '').trim();
  return cleaned || OTHER_GROUP;
}

export interface PartySection {
  title: string;
  data: PartyWithLive[];
}

/** Groups parties by village: villages A-Z, "Other" always last, names A-Z inside each village. */
export function groupPartiesByVillage(parties: PartyWithLive[]): PartySection[] {
  const byVillage = new Map<string, PartyWithLive[]>();
  for (const party of parties) {
    const title = villageFromGroup(party.group);
    const bucket = byVillage.get(title);
    if (bucket) bucket.push(party);
    else byVillage.set(title, [party]);
  }
  const titles = [...byVillage.keys()].sort((a, b) => {
    if (a === OTHER_GROUP) return 1;
    if (b === OTHER_GROUP) return -1;
    return a.localeCompare(b, 'en');
  });
  return titles.map((title) => ({
    title,
    data: (byVillage.get(title) ?? []).slice().sort((a, b) => a.name.localeCompare(b.name, 'en')),
  }));
}

/** Keeps only the first `limit` rows across all sections (sections left empty are dropped). */
export function limitSections(sections: PartySection[], limit: number): PartySection[] {
  const out: PartySection[] = [];
  let remaining = Math.max(0, limit);
  for (const section of sections) {
    if (remaining <= 0) break;
    const data = section.data.slice(0, remaining);
    remaining -= data.length;
    if (data.length > 0) out.push({ title: section.title, data });
  }
  return out;
}

/** Sum of positive live balances (money the shop is owed) and how many customers that is. */
export function receivableSummary(parties: PartyWithLive[]): { total: number; count: number } {
  let total = 0;
  let count = 0;
  for (const party of parties) {
    if (party.liveBalance > 0) {
      total += party.liveBalance;
      count += 1;
    }
  }
  return { total, count };
}

function billTime(invoice: FinalizedInvoice): number {
  const parsed = Date.parse(invoice.invoiceDate);
  return Number.isNaN(parsed) ? 0 : parsed;
}

/** Most recently billed customers (distinct, newest first), skipping supplier-only parties. */
export function recentCustomers(
  parties: PartyWithLive[],
  invoices: FinalizedInvoice[],
  limit = 4,
): PartyWithLive[] {
  const byId = new Map(parties.map((p) => [p.id, p]));
  const seen = new Set<string>();
  const sorted = invoices
    .filter((inv) => inv.partyId)
    .slice()
    .sort((a, b) => billTime(b) - billTime(a));
  const out: PartyWithLive[] = [];
  for (const inv of sorted) {
    const id = inv.partyId as string;
    if (seen.has(id)) continue;
    seen.add(id);
    const party = byId.get(id);
    if (!party || party.role === 'SUPPLIER') continue;
    out.push(party);
    if (out.length >= limit) break;
  }
  return out;
}

/** Latest bill date (as stored on the invoice) for each party id. */
export function lastBillDateByParty(invoices: FinalizedInvoice[]): Map<string, string> {
  const latest = new Map<string, { date: string; time: number }>();
  for (const inv of invoices) {
    if (!inv.partyId) continue;
    const time = billTime(inv);
    const current = latest.get(inv.partyId);
    if (!current || time > current.time) latest.set(inv.partyId, { date: inv.invoiceDate, time });
  }
  return new Map([...latest].map(([id, v]) => [id, v.date]));
}

/** Whole calendar days from an ISO date (or datetime) to `now`, in local time. Null if unreadable. */
export function daysSince(isoDate: string | undefined, now: Date = new Date()): number | null {
  if (!isoDate) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(isoDate);
  if (!match) return null;
  const billed = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  const days = Math.round((today - billed) / 86_400_000);
  return Number.isFinite(days) ? Math.max(0, days) : null;
}

/** Search across name, aliases, phone, GSTIN and village (cleaned group). */
export function partyMatchesQuery(party: PartyWithLive, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return (
    party.name.toLowerCase().includes(q) ||
    (party.phone ?? '').includes(q) ||
    (party.gstin ?? '').toLowerCase().includes(q) ||
    villageFromGroup(party.group).toLowerCase().includes(q) ||
    (party.aliases ?? []).some((a) => a.toLowerCase().includes(q))
  );
}

/** Two-letter avatar text: first letter of the first two words ("Ramesh Sharma" -> "RS"). */
export function initialsOf(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const letters = words.slice(0, 2).map((w) => Array.from(w)[0] ?? '');
  return letters.join('').toUpperCase() || '?';
}

/**
 * Sections as the list shows them: collapsed villages keep their header but no rows, and rows in
 * collapsed villages do not use up the page limit. While a search is typed every village is open.
 * `visibleRows` counts the rows that can be shown (used for "load more").
 */
export function layoutPartySections(
  sections: PartySection[],
  opts: { limit: number; collapsed: ReadonlySet<string>; searching: boolean },
): { sections: PartySection[]; visibleRows: number } {
  const out: PartySection[] = [];
  let remaining = Math.max(0, opts.limit);
  let visibleRows = 0;
  for (const section of sections) {
    const isCollapsed = !opts.searching && opts.collapsed.has(section.title);
    if (isCollapsed) {
      out.push({ title: section.title, data: [] });
      continue;
    }
    visibleRows += section.data.length;
    const data = section.data.slice(0, remaining);
    remaining -= data.length;
    if (data.length > 0) out.push({ title: section.title, data });
  }
  return { sections: out, visibleRows };
}

/** Every village is closed except the open one (owner, 2026-12-01: closed by default, one open at a time). */
export function collapsedExcept(sections: readonly PartySection[], open: string | null): ReadonlySet<string> {
  return new Set(sections.map((s) => s.title).filter((title) => title !== open));
}

/** Tapping a village opens it and closes the one that was open; tapping the open one closes it. */
export function toggleOpenGroup(open: string | null, title: string): string | null {
  return open === title ? null : title;
}
