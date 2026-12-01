// Accuracy and cost metrics for the admin tool (spec §4.5), and the helper that writes
// ai_usage rows from Gemini usage reports.
import type { VoiceLogRecord } from '@kirana/knowledge';
import type { AdminStore, AiUsageRow } from '../db/adminStore.js';
import type { GeminiUsage } from './gemini.js';
import { logBackground } from '../platform/logging.js';

export interface ShopMetrics {
  aiCostInr: number;
  costPerBillInr: number | null;
  costPerApprovedBillInr: number | null;
  spendWithoutBillInr: number;
  lineAccuracy: number | null;
  recordingsLabelled: number;
}

/**
 * Line accuracy of one recording: KEPT diffs divided by
 * max(understood lines, final lines not added by the owner). Null when unlabelled.
 */
export function lineAccuracyOf(record: VoiceLogRecord): number | null {
  const label = record.label;
  if (!label) return null;
  const finalFromVoice = label.finalLines.length - label.addedByOwner.length;
  const denominator = Math.max(record.parsedLines.length, finalFromVoice);
  if (denominator <= 0) return null;
  const kept = label.diffs.filter((d) => d.diff === 'KEPT').length;
  return kept / denominator;
}

/**
 * Shop metrics for one period. The caller passes usage rows and voice-log records already
 * filtered to that shop and period. Usage on a labelled recording counts toward the bill
 * its label names; all other usage is "spend without a bill".
 */
export function computeShopMetrics(input: {
  usage: AiUsageRow[];
  voiceLogs: VoiceLogRecord[];
  invoiceCount: number;
}): ShopMetrics {
  const labelledById = new Map<string, VoiceLogRecord>();
  for (const record of input.voiceLogs) {
    if (record.label) labelledById.set(record.id, record);
  }

  let aiCostInr = 0;
  let approvedCostInr = 0;
  let spendWithoutBillInr = 0;
  const approvedInvoices = new Set<string>();
  for (const row of input.usage) {
    aiCostInr += row.costInr;
    const record = row.voiceLogId ? labelledById.get(row.voiceLogId) : undefined;
    if (record?.label) {
      approvedCostInr += row.costInr;
      approvedInvoices.add(record.label.invoiceId);
    } else {
      spendWithoutBillInr += row.costInr;
    }
  }

  const accuracies = [...labelledById.values()]
    .map((r) => lineAccuracyOf(r))
    .filter((a): a is number => a !== null);

  return {
    aiCostInr,
    costPerBillInr: input.invoiceCount > 0 ? aiCostInr / input.invoiceCount : null,
    costPerApprovedBillInr:
      approvedInvoices.size > 0 ? approvedCostInr / approvedInvoices.size : null,
    spendWithoutBillInr,
    lineAccuracy:
      accuracies.length > 0 ? accuracies.reduce((sum, a) => sum + a, 0) / accuracies.length : null,
    recordingsLabelled: labelledById.size,
  };
}

/**
 * Writes one ai_usage row per Gemini call. Never throws: a failed usage write must not fail
 * the request that made the call.
 */
export async function recordGeminiUsage(
  store: AdminStore | undefined,
  usages: GeminiUsage[],
  base: {
    shopId: string;
    channel: string;
    voiceLogId?: string | null;
    draftId?: string | null;
  },
): Promise<void> {
  if (!store) return;
  for (const u of usages) {
    try {
      await store.recordUsage({
        shopId: base.shopId,
        channel: base.channel,
        model: u.model,
        promptTokens: u.promptTokens,
        outputTokens: u.outputTokens,
        costInr: u.estimatedCostInr,
        ...(base.voiceLogId ? { voiceLogId: base.voiceLogId } : {}),
        ...(base.draftId ? { draftId: base.draftId } : {}),
      });
    } catch (err) {
      logBackground(err, { event: 'record_ai_usage', shopId: base.shopId });
    }
  }
}
