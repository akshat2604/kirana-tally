import { describe, expect, it } from 'vitest';
import type { FinalizedInvoice } from '@kirana/shared';
import {
  dayLabel,
  filterInvoices,
  groupInvoicesByDay,
  summarizeInvoices,
} from '../src/store/billHistory';

function inv(p: Partial<FinalizedInvoice> & { id: string }): FinalizedInvoice {
  return {
    shopId: 's',
    channel: 'COUNTER_APP',
    invoiceSeries: 'C',
    invoiceNumber: `26-27/C-${p.id}`,
    financialYear: '26-27',
    voucherType: 'SALES',
    invoiceDate: '2026-11-29',
    partyName: 'Cash Walk-in Customer',
    tallyPartyName: 'Cash',
    paymentMode: 'CASH',
    lines: [],
    gstSummary: [],
    hsnSummary: [],
    totalTaxableValue: 0,
    totalCgst: 0,
    totalSgst: 0,
    totalIgst: 0,
    roundOff: 0,
    grandTotal: 100,
    clientEventId: `evt_${p.id}`,
    tallyGuid: `g_${p.id}`,
    createdAt: '2026-11-29T10:00:00.000Z',
    ...p,
  } as FinalizedInvoice;
}

const bills = [
  inv({ id: '0001', grandTotal: 120, createdAt: '2026-11-29T09:00:00.000Z' }),
  inv({ id: '0002', grandTotal: 350.5, paymentMode: 'CREDIT', partyName: 'Ramesh Sharma', createdAt: '2026-11-29T11:00:00.000Z' }),
  inv({ id: '0003', grandTotal: 80, paymentMode: 'UPI', invoiceDate: '2026-11-28', createdAt: '2026-11-28T18:00:00.000Z',
    lines: [{ itemName: 'Parle-G Biscuit 100g' } as FinalizedInvoice['lines'][number]] }),
];

describe('past bills helpers', () => {
  it('groups by day, newest day and newest bill first, with day totals', () => {
    const groups = groupInvoicesByDay(bills);
    expect(groups.map((g) => [g.date, g.invoices.map((i) => i.id), g.total])).toEqual([
      ['2026-11-29', ['0002', '0001'], 470.5],
      ['2026-11-28', ['0003'], 80],
    ]);
  });

  it('summarises by payment mode', () => {
    expect(summarizeInvoices(bills)).toEqual({ count: 3, total: 550.5, cash: 120, upi: 80, udhaar: 350.5 });
  });

  it('filters by payment and searches number, customer, item and amount', () => {
    expect(filterInvoices(bills, { payment: 'CREDIT' }).map((i) => i.id)).toEqual(['0002']);
    expect(filterInvoices(bills, { query: 'ramesh' }).map((i) => i.id)).toEqual(['0002']);
    expect(filterInvoices(bills, { query: 'parle' }).map((i) => i.id)).toEqual(['0003']);
    expect(filterInvoices(bills, { query: 'C-0001' }).map((i) => i.id)).toEqual(['0001']);
    expect(filterInvoices(bills, { query: '351' }).map((i) => i.id)).toEqual(['0002']);
  });

  it('labels today and yesterday', () => {
    const now = new Date(2026, 10, 29, 15, 0);
    const labels = { today: 'Today', yesterday: 'Yesterday' };
    expect(dayLabel('2026-11-29', labels, now)).toBe('Today');
    expect(dayLabel('2026-11-28', labels, now)).toBe('Yesterday');
    expect(dayLabel('2026-11-20', labels, now)).not.toBe('Today');
  });
});
