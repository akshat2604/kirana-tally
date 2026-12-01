import { describe, expect, it } from 'vitest';
import type { AppPersistedSnapshot, CartLine, MobileDraft } from '../src/types';
import { openDraftState, withDraftEdit } from '../src/store/draftEdits';
import { draftSummary } from '../src/components/drafts/draftSummary';
import { billRowCanQuickApprove, billRowGstText } from '../src/components/bill/billRows';

const draftLine = (extra: Record<string, unknown> = {}) => ({
  itemId: 'new_saree',
  itemName: 'Saree',
  qty: 1,
  unit: 'Pcs',
  rate: 100,
  isTaxInclusive: true,
  gstSlab: 5,
  ...extra,
});
const draft = (id: string, extra: Record<string, unknown> = {}) =>
  ({ id, status: 'READY', lines: [draftLine()], paymentMode: 'CASH', ...extra }) as unknown as MobileDraft;
const snapshot = (drafts: MobileDraft[]) => ({ drafts, parties: [] }) as unknown as AppPersistedSnapshot;
const state = (cart: CartLine[]) => ({ cart, paymentMode: 'CASH' as const, voiceLogIds: [], unreadNotes: [] });

describe('saved changes to a draft open on the Bill tab', () => {
  it('opening it again brings back the edited lines, including what was approved', () => {
    const base = snapshot([draft('d1')]);
    const opened = openDraftState(base, 'd1')!;
    const edited = opened.cart.map((l) => ({ ...l, rate: 250, verified: true, needsCheck: false }));
    const saved = withDraftEdit(base, 'd1', state(edited));
    expect(openDraftState(saved, 'd1')!.cart).toEqual(edited);
    // the draft itself is untouched: sync and stock give-back rely on it
    expect(saved.drafts[0]!.lines[0]!.rate).toBe(100);
  });

  it('keeps the saved changes when the bill is cleared', () => {
    const base = snapshot([draft('d1')]);
    const saved = withDraftEdit(base, 'd1', state(openDraftState(base, 'd1')!.cart));
    expect(withDraftEdit(saved, 'd1', state([])).draftEdits?.d1).toBeDefined();
  });

  it('drops saved changes once the draft is billed or gone', () => {
    const base = snapshot([draft('d1')]);
    const saved = withDraftEdit(base, 'd1', state(openDraftState(base, 'd1')!.cart));
    const billed = { ...saved, drafts: [draft('d1', { status: 'FINALIZED' })] };
    expect(withDraftEdit(billed, 'd1', state(saved.draftEdits!.d1!.cart)).draftEdits?.d1).toBeUndefined();
  });

  it('shows the edited total on the Orders row', () => {
    const base = snapshot([draft('d1')]);
    const cart = openDraftState(base, 'd1')!.cart.map((l) => ({ ...l, rate: 250 }));
    const edit = withDraftEdit(base, 'd1', state(cart)).draftEdits!.d1;
    expect(draftSummary(draft('d1'), edit).total).toBe(250);
    expect(draftSummary(draft('d1'), edit).edited).toBe(true);
  });
});

describe('guessed GST from a draft', () => {
  it('opens as a line to check and is marked as a guess', () => {
    const base = snapshot([draft('d1', { lines: [draftLine({ itemId: 'i1', gstSource: 'UNKNOWN', gstApproved: false })] })]);
    const line = openDraftState(base, 'd1')!.cart[0]!;
    expect(line).toMatchObject({ needsCheck: true, gstGuessed: true });
    expect(billRowGstText(line)).toBe('GST 5%?');
    expect(billRowGstText({ ...line, verified: true })).toBe('GST 5%');
  });
});

describe('one-tap approve', () => {
  const line = { qty: 1, rate: 100, isNewItem: true } as unknown as CartLine;
  it('is offered when everything is filled in', () => {
    expect(billRowCanQuickApprove(line)).toBe(true);
  });
  it('is not offered without a price or a GST rate, or when nothing needs approval', () => {
    expect(billRowCanQuickApprove({ ...line, rate: 0 })).toBe(false);
    expect(billRowCanQuickApprove({ ...line, gstNeedsPick: true })).toBe(false);
    expect(billRowCanQuickApprove({ ...line, verified: true })).toBe(false);
  });
});
