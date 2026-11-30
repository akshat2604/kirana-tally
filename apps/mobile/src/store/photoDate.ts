/**
 * When a gallery photo was taken, from its EXIF data, as an ISO time. A slip uploaded days later
 * still gets the day it was photographed (bill date rule: slip date, else capture date).
 * EXIF "DateTimeOriginal" is local camera time ("2026:11:30 14:22:01"); the phone's time zone is
 * used to read it. Returns undefined when the photo carries no usable date.
 */
export function photoTakenAt(exif: Record<string, unknown> | null | undefined): string | undefined {
  if (!exif) return undefined;
  const raw = exif.DateTimeOriginal ?? exif.DateTimeDigitized ?? exif.DateTime;
  if (typeof raw !== 'string') return undefined;
  const m = /^(\d{4}):(\d{2}):(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/.exec(raw.trim());
  if (!m) return undefined;
  const [, y, mo, d, h, mi, s] = m.map(Number) as unknown as number[];
  const date = new Date(y!, mo! - 1, d!, h!, mi!, s!);
  if (Number.isNaN(date.getTime()) || y! < 2000) return undefined;
  return date.toISOString();
}
