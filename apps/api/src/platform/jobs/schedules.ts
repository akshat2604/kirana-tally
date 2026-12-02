/** Daily jobs the runtime enqueues by itself. Times are IST (UTC+05:30). */
export const SCHEDULES: ReadonlyArray<{ kind: string; atIst: string }> = [
  { kind: 'price.benchmarks', atIst: '02:00' },
  { kind: 'prune.daily', atIst: '03:00' },
];

const IST_OFFSET_MS = (5 * 60 + 30) * 60_000;
const DAY_MS = 86_400_000;

/** The IST calendar day (YYYY-MM-DD) of an instant. */
export function istDate(at: Date): string {
  return new Date(at.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
}

/** The instant an IST calendar day (YYYY-MM-DD) starts. */
export function istDayStart(day: string): Date {
  return new Date(Date.parse(`${day}T00:00:00.000Z`) - IST_OFFSET_MS);
}

/**
 * Schedules whose IST time falls in `(lastTickAt, now]`. The dedupe key carries the IST date, so a
 * schedule is queued at most once a day however many times or on however many servers this runs.
 */
export function dueSchedules(now: Date, lastTickAt: Date): Array<{ kind: string; dedupeKey: string }> {
  const out: Array<{ kind: string; dedupeKey: string }> = [];
  const last = istDayStart(istDate(lastTickAt)).getTime();
  const end = istDayStart(istDate(now)).getTime();
  for (let dayStart = last; dayStart <= end; dayStart += DAY_MS) {
    const day = istDate(new Date(dayStart));
    for (const s of SCHEDULES) {
      const [h, m] = s.atIst.split(':').map(Number) as [number, number];
      const at = dayStart + (h * 60 + m) * 60_000;
      if (at > lastTickAt.getTime() && at <= now.getTime()) out.push({ kind: s.kind, dedupeKey: `${s.kind}:${day}` });
    }
  }
  return out;
}
