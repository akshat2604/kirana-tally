import { describe, expect, it } from 'vitest';
import { createDemoSnapshot } from '../src/data/demoShop';
import { buildCartLineFromItem, saveCartAsKachaSlipLocally } from '../src/store/billingLogic';
import { draftToCartState } from '../src/store/actions/drafts';
import { draftSnapshotMatches, restoreDraftCart } from '../src/store/draftCart';
import { finalizeCartBill } from '../src/store/billing/cartBill';
import type { AppPersistedSnapshot, MobileDraft } from '../src/types';

function setup() {
  const base = createDemoSnapshot('PRIMARY_COUNTER');
  const item = base.items.find((i) => !i.isLooseItem)!;
  const saved = saveCartAsKachaSlipLocally({
    role: 'PRIMARY_COUNTER',
    shop: base.shop!,
    cart: [buildCartLineFromItem(item, { qty: 2 })],
    items: base.items,
    paymentMode: 'CASH',
  });
  return { base, item, draft: saved.draft, items: saved.updatedItems };
}

function bill(
  s: ReturnType<typeof setup>,
  qty: number,
  drafts: MobileDraft[] = [s.draft],
  sourceDraftId: string | null = s.draft.id,
) {
  return finalizeCartBill({
    role: 'PRIMARY_COUNTER',
    shop: s.base.shop!,
    cart: [buildCartLineFromItem(s.item, { qty })],
    items: s.items,
    parties: s.base.parties,
    counterSequence: s.base.counterSequence,
    options: { paymentMode: 'CASH' },
    drafts,
    sourceDraftId: sourceDraftId ?? undefined,
  });
}

const stockOf = (items: AppPersistedSnapshot['items'], id: string) => items.find((i) => i.id === id)!.liveStock;

describe('billing a cart loaded from a draft', () => {
  it('closes the draft and names it on the bill to upload', () => {
    const s = setup();
    const out = bill(s, 2)!;

    expect(out.drafts.map((d) => d.status)).toEqual(['FINALIZED']);
    expect(out.result.pendingSync.draftId).toBe(s.draft.id);
  });

  it('takes the stock of the bill, not the slip plus the bill', () => {
    const s = setup();
    const out = bill(s, 5)!;

    expect(stockOf(out.result.updatedItems, s.item.id)).toBe(stockOf(s.base.items, s.item.id) - 5);
  });

  it('refuses when the draft was already billed from Orders', () => {
    const s = setup();

    expect(bill(s, 2, [{ ...s.draft, status: 'FINALIZED' }])).toBeNull();
  });

  it('leaves drafts alone for an ordinary bill', () => {
    const s = setup();
    const out = bill(s, 1, [s.draft], null)!;

    expect(out.drafts).toEqual([s.draft]);
    expect(out.result.pendingSync.draftId).toBeUndefined();
  });

  it('keeps the link when the app restarts', () => {
    const s = setup();
    const line = buildCartLineFromItem(s.item, { qty: 2 });
    const snap: AppPersistedSnapshot = { ...s.base, draftCart: [line], draftSourceId: 'draft_1' };

    expect(restoreDraftCart(snap).sourceDraftId).toBe('draft_1');
    expect(draftSnapshotMatches(snap, [line], undefined, 'CASH', [], [], undefined)).toBe(false);
  });

  it('brings price-only slip lines along as rows that must be dealt with', () => {
    const s = setup();
    const draft = {
      ...s.draft,
      kachaBillResult: {
        isGstReady: false,
        lines: [{ lineIndex: 0, status: 'PRICE_ONLY', amount: 220, rawText: '220' }],
      },
    } as unknown as MobileDraft;

    const state = draftToCartState([draft], s.base.parties, draft.id)!;

    expect(state.unreadNotes.map((n) => n.text)).toEqual(['220 · ₹220']);
  });
});
