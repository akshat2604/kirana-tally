import { describe, expect, it } from 'vitest';
import { buildProvisionalInvoiceLine } from '@kirana/shared';
import {
  aliasToTeach,
  applyVoiceLinesToCart,
  buildCartLineFromItem,
} from '../src/store/billingLogic';
import { createDemoSnapshot } from '../src/data/demoShop';
import type { VoiceLineResult } from '../src/services/api';

function demoItems() {
  const snap = createDemoSnapshot('PRIMARY_COUNTER');
  return snap.items;
}

describe('voice lines carry the spoken item name into the cart', () => {
  it('sets spokenText from the parsed itemText on voice lines', () => {
    const maggi = demoItems().find((i) => /maggi/i.test(i.name))!;
    const voiceLines: VoiceLineResult[] = [
      {
        action: 'ADD',
        itemText: 'Tea',
        targetItemId: maggi.id,
        isNewItem: false,
        guessed: true,
        line: {
          itemId: maggi.id,
          itemName: maggi.name,
          qty: 1,
          unit: maggi.baseUnit,
          baseUnit: maggi.baseUnit,
          rate: maggi.sellingPrice,
          isTaxInclusive: maggi.isTaxInclusive,
          gstSlab: maggi.gstSlab,
        } as VoiceLineResult['line'] & object,
      },
    ];
    const { cart } = applyVoiceLinesToCart([], voiceLines);
    expect(cart[0]).toMatchObject({ itemId: maggi.id, needsCheck: true, spokenText: 'Tea' });
  });
});

describe('aliasToTeach', () => {
  const items = demoItems();
  const maggi = items.find((i) => /maggi/i.test(i.name))!;
  const guessed = (spokenText: string | undefined, itemId = maggi.id) => ({
    ...buildCartLineFromItem(maggi, { qty: 1 }),
    itemId,
    ...(spokenText !== undefined ? { spokenText } : {}),
  });

  it('teaches the spoken word of a verified catalog item', () => {
    expect(aliasToTeach(guessed('tea'), maggi)).toBe('tea');
    expect(aliasToTeach(guessed('  Mag  Gi '), maggi)).toBe('mag gi');
  });

  it('teaches up to three words', () => {
    expect(aliasToTeach(guessed('two minute noodles'), maggi)).toBe('two minute noodles');
    expect(aliasToTeach(guessed('bade wali two minute noodles'), maggi)).toBeUndefined();
  });

  it('skips lines with no spoken name, pure numbers, and names the item already answers to', () => {
    expect(aliasToTeach(guessed(undefined), maggi)).toBeUndefined();
    expect(aliasToTeach(guessed('   '), maggi)).toBeUndefined();
    expect(aliasToTeach(guessed('500'), maggi)).toBeUndefined();
    expect(aliasToTeach(guessed(maggi.name), maggi)).toBeUndefined();
    const known = maggi.aliases[0];
    if (known) expect(aliasToTeach(guessed(known), maggi)).toBeUndefined();
  });

  it('never teaches a provisional (new) item or a different item', () => {
    const provisional = buildProvisionalInvoiceLine({ spokenName: 'kurkure', qty: 1, spokenAmount: 20 });
    const newLine = { ...guessed('kurkure', provisional.itemId), isNewItem: true };
    expect(aliasToTeach(newLine, undefined)).toBeUndefined();
    expect(aliasToTeach(guessed('tea', 'other-item'), maggi)).toBeUndefined();
    expect(aliasToTeach(guessed('tea'), undefined)).toBeUndefined();
  });
});
