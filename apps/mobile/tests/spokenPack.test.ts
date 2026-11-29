import { describe, expect, it } from 'vitest';
import { analyzeSpokenPack } from '@kirana/shared';
import { parseQuickOrderText } from '../src/store/billingLogic';
import { createDemoSnapshot } from '../src/data/demoShop';

const items = createDemoSnapshot('PRIMARY_COUNTER').items;

describe('loose goods spoken as "one <item> ₹amount"', () => {
  it('derives the weight from the amount instead of billing 1 Kg at that price', () => {
    for (const text of ['one sugar ₹500', 'one sugar 500', 'sugar 500 rupees']) {
      const [line] = parseQuickOrderText(text, items).lines;
      expect(line, text).toMatchObject({ unit: 'Kg', qty: 11.364, overrideLineTotal: 500 });
    }
  });

  it('bills a bag with no configured size by amount, flagged to check, never as a new Pcs item', () => {
    const [line] = parseQuickOrderText('one sugar bag 5000 rupees', items).lines;
    expect(line).toMatchObject({ unit: 'Kg', needsCheck: true, overrideLineTotal: 5000 });
    expect(line!.isNewItem).toBeUndefined();
  });

  it('reads the pack and measure words, including Hindi', () => {
    expect(analyzeSpokenPack('ek cheeni ki bori')).toMatchObject({ packUnit: 'Bag', withoutPack: 'cheeni' });
    expect(analyzeSpokenPack('चीनी की बोरी').packUnit).toBe('Bag');
    expect(analyzeSpokenPack('1 kilo sugar').hasMeasure).toBe(true);
    expect(analyzeSpokenPack('one sugar').hasMeasure).toBe(false);
  });
});
