import { describe, expect, it } from 'vitest';
import type { DraftEdit, MobileDraft, PartyWithLive } from '../src/types';
import { groupDraftsByCustomer, NO_CUSTOMER_KEY } from '../src/store/draftMerge';
import { DEFAULT_ORDERS_VIEW, customerGroupTappable, ordersViewIsByCustomer } from '../src/components/drafts/draftGroups';

const line = (extra: Record<string, unknown> = {}) => ({
  itemId: 'item_1',
  itemName: 'Tea',
  qty: 1,
  unit: 'Pkt',
  rate: 100,
  isTaxInclusive: true,
  gstSlab: 5,
  ...extra,
});

const draft = (id: string, extra: Record<string, unknown> = {}) =>
  ({
    id,
    shopId: 'shop-1',
    channel: 'COUNTER_APP',
    voucherType: 'SALES',
    invoiceDate: '2026-12-01',
    paymentMode: 'CASH',
    status: 'READY',
    lines: [line()],
    createdAt: '2026-12-01T10:00:00.000Z',
    updatedAt: '2026-12-01T10:00:00.000Z',
    partyId: 'party_ramesh',
    partyName: 'Ramesh',
    ...extra,
  }) as unknown as MobileDraft;

const parties = [{ id: 'party_ramesh', name: 'Ramesh' }] as Pick<PartyWithLive, 'id' | 'name'>[];

describe('Orders view switch', () => {
  it('starts on By date, the unchanged list', () => {
    expect(DEFAULT_ORDERS_VIEW).toBe('DATE');
    expect(ordersViewIsByCustomer(DEFAULT_ORDERS_VIEW)).toBe(false);
    expect(ordersViewIsByCustomer('CUSTOMER')).toBe(true);
  });
});

describe('customerGroupTappable', () => {
  it('opens the customer page for a chosen customer only, never the No customer group', () => {
    const [group] = groupDraftsByCustomer([draft('d1')], parties);
    expect(customerGroupTappable(group!)).toBe(true);

    const [none] = groupDraftsByCustomer([draft('d2', { partyId: undefined })], parties);
    expect(none!.key).toBe(NO_CUSTOMER_KEY);
    expect(customerGroupTappable(none!)).toBe(false);
  });
});

describe('groupDraftsByCustomer with saved Bill-tab changes', () => {
  it('totals a group from the saved Bill-tab lines when given the edits, as the By date rows show them', () => {
    const d1 = draft('d1', { lines: [line({ qty: 1, rate: 100 })] });
    const d2 = draft('d2', { lines: [line({ qty: 1, rate: 40 })] });
    const edits: Record<string, DraftEdit> = {
      d1: {
        cart: [{ lineId: 'l1', itemId: 'item_1', itemName: 'Tea', qty: 3, unit: 'Pkt', rate: 10 }] as unknown as DraftEdit['cart'],
        paymentMode: 'CASH',
        voiceLogIds: [],
        unreadNotes: [],
      },
    };

    const [group] = groupDraftsByCustomer([d1, d2], parties, edits);
    expect(group).toMatchObject({ count: 2, total: 30 + 40 });
  });

  it('keeps the total from the stored lines when no edits are given', () => {
    const [group] = groupDraftsByCustomer([draft('d1', { lines: [line({ qty: 1, rate: 100 })] })], parties);
    expect(group!.total).toBe(100);
  });
});
