import { describe, expect, it } from 'vitest';
import { en, hi, type TranslationKey } from '../src/i18n/translations';
import { translate } from '../src/i18n';

function extractPlaceholders(template: string): string[] {
  const matches = template.match(/\{[a-zA-Z0-9_]+\}/g) ?? [];
  return Array.from(new Set(matches)).sort();
}

describe('Hindi / English i18n translations parity (S14)', () => {
  const enKeys = Object.keys(en).sort();
  const hiKeys = Object.keys(hi).sort();

  it('has identical key sets in English and Hindi with zero missing or extra keys', () => {
    expect(hiKeys).toEqual(enKeys);
    expect(enKeys.length).toBeGreaterThan(100);
  });

  it('has non-empty strings and matching interpolation placeholders in both en and hi', () => {
    for (const key of enKeys as TranslationKey[]) {
      const enVal = en[key];
      const hiVal = hi[key];
      expect(enVal.trim().length, `en.${key} must be non-empty`).toBeGreaterThan(0);
      expect(hiVal.trim().length, `hi.${key} must be non-empty`).toBeGreaterThan(0);
      expect(
        extractPlaceholders(hiVal),
        `Placeholder mismatch for key "${key}"`,
      ).toEqual(extractPlaceholders(enVal));
    }
  });

  it('has every Kacha to Pakka batch screen string in English and Hindi', () => {
    const batchKeys: TranslationKey[] = [
      'kachaBatchTitle',
      'kachaBatchPracticeBanner',
      'kachaBatchPhoto',
      'kachaBatchSpeak',
      'kachaBatchReading',
      'kachaBatchReady',
      'kachaBatchToCheck',
      'kachaBatchTallyNumber',
      'kachaBatchNotInTally',
      'kachaBatchIncludeInBill',
      'kachaBatchKeepOutOfTally',
      'kachaBatchApprove',
      'kachaBatchApproveAll',
      'kachaBatchDiscard',
      'kachaBatchCash',
      'kachaBatchUdhaar',
      'kachaBatchBillDate',
      'kachaBatchEntry',
      'kachaBatchEmpty',
      'kachaBatchRetry',
      'kachaBatchNeedsServer',
      'kachaBatchApproveAllConfirm',
      'kachaBatchDiscardConfirm',
      'kachaBatchNoCustomer',
      'kachaBatchChecksLeft',
      'kachaBatchStop',
      'tallyHeldPractice',
      'kachaBatchNewSitting',
      'kachaBatchEditLine',
      'kachaBatchQty',
      'kachaBatchRate',
      'kachaBatchMarkChecked',
      'kachaBatchPriceRequired',
      'kachaBatchCancel',
    ];
    for (const key of batchKeys) {
      expect(en[key], `en.${key}`).toBeTruthy();
      expect(hi[key], `hi.${key}`).toBeTruthy();
    }
  });

  it('interpolates parameters cleanly in both languages', () => {
    expect(translate('en', 'finalizeBillBtn', { amount: 245 })).toContain('245');
    expect(translate('hi', 'finalizeBillBtn', { amount: 245 })).toContain('245');
    expect(translate('hi', 'tallyPreflightTitle', { count: 3 })).toContain('3');
  });
});
