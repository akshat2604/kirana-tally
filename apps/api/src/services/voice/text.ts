import { todayIsoDate } from '@kirana/shared';

export { EXPLICIT_RUPEE_RE, normalizeMewariQuantityText, stripMewariLinkers } from '@kirana/shared';

export { todayIsoDate };

export function stripCodeFences(raw: string): string {
  const trimmed = raw.trim();
  const match = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return match ? match[1].trim() : trimmed;
}

export { spokenWords, normalizePartyKey } from '@kirana/shared';

export function spokenTokens(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^\p{L}\p{M}]+/u)
    .filter(Boolean);
}
