import { describe, expect, it } from 'vitest';
import type { InvoiceLineInput } from '@kirana/shared';
import type { KachaSlip } from '../src/types';
import {
  billSourceKey,
  billStatusPills,
  initialsOf,
  kachaLineAmount,
  kachaSlipForInvoice,
} from '../src/components/bill/billDetailInfo';

const base = { channel: 'COUNTER_APP' as const, paymentMode: 'CASH' as const, clientEventId: 'evt-1' };

describe('billSourceKey', () => {
  it('reads WhatsApp bills from the channel', () => {
    expect(billSourceKey({ channel: 'WHATSAPP_BOT' })).toBe('billSourceWhatsApp');
  });
  it('falls back to counter for counter bills', () => {
    expect(billSourceKey({ channel: 'COUNTER_APP' })).toBe('billSourceCounter');
  });
});

describe('billStatusPills', () => {
  it('shows the Tally voucher number when known', () => {
    const pills = billStatusPills({ invoice: { ...base, tallyVoucherNumber: '921' }, isGst: true, unsynced: false });
    expect(pills[0]).toEqual({ kind: 'tally', labelKey: 'billInTally', params: { n: '921' } });
  });
  it('says not in Tally yet when there is no voucher number or it is blank', () => {
    const none = billStatusPills({ invoice: base, isGst: false, unsynced: false });
    expect(none[0]).toEqual({ kind: 'check', labelKey: 'billNotInTally' });
    const blank = billStatusPills({ invoice: { ...base, tallyVoucherNumber: '  ' }, isGst: false, unsynced: false });
    expect(blank[0]?.labelKey).toBe('billNotInTally');
  });
  it('uses pink udhaar for credit and mint cash otherwise', () => {
    const credit = billStatusPills({ invoice: { ...base, paymentMode: 'CREDIT' }, isGst: false, unsynced: false });
    expect(credit[1]).toEqual({ kind: 'udhaar', labelKey: 'payUdhaar' });
    const cash = billStatusPills({ invoice: base, isGst: false, unsynced: false });
    expect(cash[1]).toEqual({ kind: 'paid', labelKey: 'payCash' });
  });
  it('adds the GST pill only for GST shops and the sync warning only when unsynced', () => {
    const gst = billStatusPills({ invoice: base, isGst: true, unsynced: true });
    expect(gst.map((p) => p.labelKey)).toEqual(['billNotInTally', 'payCash', 'billGstBadge', 'notSyncedBadge']);
    const plain = billStatusPills({ invoice: base, isGst: false, unsynced: false });
    expect(plain.map((p) => p.labelKey)).toEqual(['billNotInTally', 'payCash']);
  });
});

describe('kachaLineAmount', () => {
  const line = (o: Partial<InvoiceLineInput>): InvoiceLineInput => ({
    itemId: 'i',
    itemName: 'Gur',
    unit: 'Kg',
    qty: 2,
    rate: 60,
    isTaxInclusive: false,
    gstSlab: 0,
    ...o,
  });
  it('uses qty x rate, or the typed override when present', () => {
    expect(kachaLineAmount(line({}))).toBe(120);
    expect(kachaLineAmount(line({ overrideLineTotal: 115 }))).toBe(115);
    expect(kachaLineAmount(line({ qty: 0.3, rate: 33.33 }))).toBe(10);
  });
});

describe('kachaSlipForInvoice', () => {
  it('matches the slip by clientEventId', () => {
    const slip = { id: 'k1', clientEventId: 'evt-1' } as KachaSlip;
    expect(kachaSlipForInvoice({ clientEventId: 'evt-1' }, [slip])).toBe(slip);
    expect(kachaSlipForInvoice({ clientEventId: 'evt-2' }, [slip])).toBeUndefined();
  });
});

describe('initialsOf', () => {
  it('takes the first letters of the first two words', () => {
    expect(initialsOf('Jain Kirana Store')).toBe('JK');
    expect(initialsOf('suresh')).toBe('SU');
    expect(initialsOf('  ')).toBe('?');
  });
});
