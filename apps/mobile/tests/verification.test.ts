import { describe, expect, it } from 'vitest';
import { buildProvisionalInvoiceLine } from '@kirana/shared';
import {
  applyVoiceLinesToCart,
  buildCartLineFromItem,
  cartLinesNeedingVerification,
  confirmDraftLocally,
  draftVerificationChecks,
  setCartLineGst,
  setCartLineRate,
  verifyCartLine,
} from '../src/store/billingLogic';
import { createDemoSnapshot } from '../src/data/demoShop';
import type { MobileDraft } from '../src/types';

const snap = createDemoSnapshot('PRIMARY_COUNTER');
const items = snap.items;

describe('nothing is billed until every line is verified', () => {
  it('new items and AI guesses block until verified; ₹0 blocks until priced', () => {
    const atta = buildCartLineFromItem(items.find((i) => /atta/i.test(i.name))!);
    const { cart } = applyVoiceLinesToCart(
      [atta],
      [
        { action: 'ADD', isNewItem: true, guessed: false, line: buildProvisionalInvoiceLine({ spokenName: 'kurkure', spokenAmount: 20 }) },
        { action: 'ADD', isNewItem: false, guessed: true, line: { ...atta, lineId: undefined } as never },
        { action: 'ADD', isNewItem: true, guessed: false, line: buildProvisionalInvoiceLine({ spokenName: 'kaju' }) },
      ],
    );
    expect(cartLinesNeedingVerification(cart).map((l) => l.itemName)).toEqual(
      expect.arrayContaining(['Kurkure', 'Kaju']),
    );
    let next = cart;
    for (const l of cartLinesNeedingVerification(cart)) next = verifyCartLine(next, l.lineId);
    // Kaju is still ₹0 and Kurkure still has no GST picked: verifying does not clear either.
    expect(cartLinesNeedingVerification(next).map((l) => l.itemName).sort()).toEqual(['Kaju', 'Kurkure']);
    const kaju = next.find((l) => l.itemName === 'Kaju')!;
    const kurkure = next.find((l) => l.itemName === 'Kurkure')!;
    const priced = setCartLineRate(next, kaju.lineId, 180);
    // Both still need a GST tap (a hinted slab is pre-selected but must be tapped).
    expect(cartLinesNeedingVerification(priced).map((l) => l.itemName).sort()).toEqual(['Kaju', 'Kurkure']);
    const withGst = setCartLineGst(setCartLineGst(priced, kurkure.lineId, 18), kaju.lineId, 5);
    expect(cartLinesNeedingVerification(withGst)).toHaveLength(0);
  });

  it('a new item with no GST hint asks for GST at the counter; picking a slab clears it', () => {
    const { cart } = applyVoiceLinesToCart(
      [],
      [{ action: 'ADD', isNewItem: true, guessed: false, line: buildProvisionalInvoiceLine({ spokenName: 'zzqq widget', spokenAmount: 20 }) }],
    );
    const line = cart[0]!;
    expect(line.gstNeedsPick).toBe(true);
    expect(line.gstSlab).toBe(5);
    const verified = verifyCartLine(cart, line.lineId);
    expect(cartLinesNeedingVerification(verified).map((l) => l.lineId)).toEqual([line.lineId]);
    const picked = setCartLineGst(verified, line.lineId, 18);
    expect(picked[0]!.gstSlab).toBe(18);
    expect(picked[0]!.gstNeedsPick).toBeFalsy();
    expect(cartLinesNeedingVerification(picked)).toHaveLength(0);
  });

  it('a catalog item never asks for GST at the counter', () => {
    const atta = buildCartLineFromItem(items.find((i) => /atta/i.test(i.name))!);
    expect(atta.gstNeedsPick).toBeFalsy();
    expect(cartLinesNeedingVerification([atta])).toHaveLength(0);
  });

  it('drafts with new items, unclear lines or an unconfirmed customer cannot be confirmed', () => {
    const base = snap.drafts.find((d) => d.lines.length > 0 && !d.kachaBillResult) ?? snap.drafts[0]!;
    const draft: MobileDraft = {
      ...base,
      status: 'READY',
      kachaBillResult: undefined,
      partyCandidateIds: ['p1', 'p2'],
      lineClarifications: [{ lineIndex: 0, spokenText: 'tel', candidateItemIds: [] }] as never,
      lines: [buildProvisionalInvoiceLine({ spokenName: 'kurkure', spokenAmount: 20 })],
    };
    // The new item's guessed GST (HINT) also needs approval, as on the server (drift item 1).
    expect(draftVerificationChecks(draft).map((c) => c.kind)).toEqual([
      'UNCLEAR_ITEMS',
      'CUSTOMER',
      'NEW_ITEM',
      'GST_NOT_APPROVED',
    ]);
    expect(() =>
      confirmDraftLocally({
        role: 'PRIMARY_COUNTER',
        shop: snap.shop!,
        draft,
        drafts: snap.drafts,
        items,
        parties: snap.parties,
        counterSequence: snap.counterSequence,
      }),
    ).toThrow(/verify/i);
  });
});
