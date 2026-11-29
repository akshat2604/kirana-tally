import { describe, expect, it } from 'vitest';
import { buildProvisionalInvoiceLine } from '@kirana/shared';
import {
  applyVoiceLinesToCart,
  buildCartLineFromItem,
  cartLinesNeedingVerification,
  confirmDraftLocally,
  draftVerificationChecks,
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
    // Kaju is still ₹0: verifying does not make a free line billable.
    expect(cartLinesNeedingVerification(next).map((l) => l.itemName)).toEqual(['Kaju']);
    const kaju = next.find((l) => l.itemName === 'Kaju')!;
    expect(cartLinesNeedingVerification(setCartLineRate(next, kaju.lineId, 180))).toHaveLength(0);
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
    expect(draftVerificationChecks(draft).map((c) => c.kind)).toEqual(['UNCLEAR_ITEMS', 'CUSTOMER', 'NEW_ITEM']);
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
