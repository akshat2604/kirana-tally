import { describe, expect, it } from 'vitest';
import type { FinalizedInvoice, InvoiceLineInput } from '@kirana/shared';
import type { MobileDraft } from '../src/types';
import { approveDraftLineGstLocally, draftVerificationChecks, walkInAllowed } from '../src/store/billingLogic';
import {
  gstApprovalNeeded,
  isNewItemLine,
  markLineChecked,
  nextCaptureToSend,
  needsCustomer,
  readyToApprove,
  summarizeBatch,
  verifyNewItemLine,
  type PendingCapture,
  searchBatchCustomers,
} from '../src/store/kachaBatch';

function line(overrides: Partial<InvoiceLineInput> = {}): InvoiceLineInput {
  return {
    itemId: 'item-atta',
    itemName: 'Aashirvaad Atta 10Kg',
    qty: 2,
    unit: 'Pcs',
    rate: 100,
    isTaxInclusive: false,
    gstSlab: 5,
    ...overrides,
  } as InvoiceLineInput;
}

function draft(overrides: Partial<MobileDraft> = {}): MobileDraft {
  return {
    id: 'draft-1',
    shopId: 'shop-1',
    channel: 'COUNTER',
    voucherType: 'SALES',
    invoiceDate: '2026-10-05',
    paymentMode: 'CASH',
    partyId: 'party-ramesh',
    partyName: 'Ramesh Sharma',
    lines: [line()],
    status: 'READY',
    inputSource: 'PHOTO',
    batchId: 'batch-1',
    capturedAt: '2026-10-05T10:00:00.000Z',
    createdAt: '2026-10-05T10:00:00.000Z',
    updatedAt: '2026-10-05T10:00:00.000Z',
    ...overrides,
  } as MobileDraft;
}

function invoice(overrides: Partial<FinalizedInvoice> = {}): FinalizedInvoice {
  return {
    id: 'inv-1',
    draftId: 'draft-done',
    tallyVoucherNumber: '921',
    invoiceNumber: '26-27/C-0001',
    ...overrides,
  } as unknown as FinalizedInvoice;
}

describe('summarizeBatch', () => {
  it('marks a draft with a needs-check line as CHECK with one check', () => {
    const checkDraft = draft({
      id: 'draft-check',
      lines: [line({ itemId: 'new_chips_1', itemName: 'Chips' })],
    });
    const [row] = summarizeBatch([checkDraft], []);
    expect(row).toMatchObject({ draftId: 'draft-check', status: 'CHECK', checks: 1, source: 'PHOTO' });
  });

  it('marks a clean draft as READY', () => {
    const [row] = summarizeBatch([draft()], []);
    expect(row).toMatchObject({ draftId: 'draft-1', status: 'READY', checks: 0 });
  });

  it('marks a finalized draft as DONE with the Tally voucher number from its invoice', () => {
    const done = draft({ id: 'draft-done', status: 'FINALIZED', inputSource: 'VOICE' });
    const [row] = summarizeBatch([done], [invoice()]);
    expect(row).toMatchObject({ draftId: 'draft-done', status: 'DONE', tallyNumber: '921', source: 'VOICE' });
  });

  it('excludes kacha lines from the total and sorts newest first', () => {
    const older = draft({
      id: 'older',
      capturedAt: '2026-10-01T09:00:00.000Z',
      lines: [
        line({ qty: 1, rate: 100, gstSlab: 0 }),
        line({ qty: 1, rate: 50, onPakkaBill: false, gstSlab: 0 }),
      ],
    });
    const newer = draft({ id: 'newer', capturedAt: '2026-10-02T09:00:00.000Z' });
    const rows = summarizeBatch([older, newer], []);
    expect(rows.map((r) => r.draftId)).toEqual(['newer', 'older']);
    expect(rows[1].totalPaise).toBe(10000);
  });
});

describe('readyToApprove', () => {
  it('returns only READY draft ids', () => {
    const rows = summarizeBatch(
      [
        draft({ id: 'a' }),
        draft({ id: 'b', lines: [line({ itemId: 'new_x_1' })] }),
        draft({ id: 'c' }),
      ],
      [],
    );
    expect(readyToApprove(rows)).toEqual(['a', 'c']);
  });

  it('approve over [READY, CHECK, READY] gives exactly the two READY ids', () => {
    const rows = summarizeBatch(
      [
        draft({ id: 'r1', capturedAt: '2026-10-03T00:00:00.000Z' }),
        draft({ id: 'k1', capturedAt: '2026-10-02T00:00:00.000Z', lines: [line({ itemId: 'new_y_1' })] }),
        draft({ id: 'r2', capturedAt: '2026-10-01T00:00:00.000Z' }),
      ],
      [],
    );
    expect(readyToApprove(rows).sort()).toEqual(['r1', 'r2']);
  });
});

describe('nextCaptureToSend', () => {
  const capture = (id: string, capturedAt: string, tries = 0): PendingCapture => ({
    id,
    batchId: 'batch-1',
    kind: 'PHOTO',
    uri: `file:///${id}.jpg`,
    capturedAt,
    tries,
  });

  it('skips captures that already failed three times and returns the oldest of the rest', () => {
    const queue = [
      capture('gone', '2026-10-01T00:00:00.000Z', 3),
      capture('newer', '2026-10-03T00:00:00.000Z'),
      capture('older', '2026-10-02T00:00:00.000Z', 1),
    ];
    expect(nextCaptureToSend(queue)?.id).toBe('older');
  });

  it('returns undefined when every capture has failed three times', () => {
    expect(nextCaptureToSend([capture('x', '2026-10-01T00:00:00.000Z', 3)])).toBeUndefined();
  });
});

describe('markLineChecked', () => {
  it('clears the clarification of a line so the draft check count drops by one', () => {
    const d = draft({
      lines: [line({ itemId: 'item-atta', qty: 1, rate: 100 })],
      lineClarifications: [{ lineIndex: 0, spokenText: 'atta', candidateItemIds: ['a', 'b'] }],
    });
    const before = draftVerificationChecks(d).length;
    expect(before).toBe(1);
    const patch = markLineChecked(d, 0, { qty: 2, rate: 50 });
    expect(patch).toBeDefined();
    const after = draftVerificationChecks({ ...d, ...patch! }).length;
    expect(before - after).toBe(1);
    expect(after).toBe(0);
  });

  it('keeps a line with a zero price blocked', () => {
    const d = draft({ lines: [line({ itemId: 'item-atta', qty: 1, rate: 0 })] });
    const before = draftVerificationChecks(d).length;
    expect(before).toBe(1);
    expect(markLineChecked(d, 0, { qty: 1, rate: 0 })).toBeUndefined();
    expect(draftVerificationChecks(d).length).toBe(before);
  });
});

describe('verifying a new-item line and approving GST clears the draft', () => {
  it('a draft with one new item becomes READY after verify and GST approval', () => {
    const newLine = line({ itemId: 'new_kurkure_masala', itemName: 'Kurkure Masala', gstSlab: 5 });
    const knownLine = { ...line({ itemId: 'item-maggi', itemName: 'Maggi', gstSlab: 12 }), gstSource: 'KNOWLEDGE', gstApproved: false };
    const before = draft({ lines: [newLine, knownLine] as InvoiceLineInput[], status: 'READY' });

    expect(draftVerificationChecks(before).map((c) => c.kind).sort()).toEqual(['GST_NOT_APPROVED', 'NEW_ITEM']);
    expect(summarizeBatch([before], [])[0]?.status).toBe('CHECK');

    const verified = verifyNewItemLine(before.lines, 0, { itemId: 'item_server_1', name: 'Kurkure Masala', gstSlab: 18 });
    const approved = approveDraftLineGstLocally({ ...before, lines: verified }, 1, 12);

    expect(draftVerificationChecks(approved)).toEqual([]);
    expect(summarizeBatch([approved], [])[0]?.status).toBe('READY');
    expect(approved.lines[0]).toMatchObject({ itemId: 'item_server_1', gstSlab: 18 });
    expect(gstApprovalNeeded(approved.lines[1]!)).toBe(false);
  });

  it('a new item line keeps its check until the owner has saved it', () => {
    const before = draft({ lines: [line({ itemId: 'new_tea', itemName: 'Tea' })] });
    expect(draftVerificationChecks(before)).toHaveLength(1);
    expect(isNewItemLine(before.lines[0]!)).toBe(true);
  });
});

describe('customer rule on the batch screen', () => {
  const noCustomer = (overrides: Partial<MobileDraft> = {}) =>
    draft({ partyName: undefined, partyId: undefined, ...overrides });

  it('a draft with no party and no walk-in choice is CHECK with one customer check', () => {
    const [row] = summarizeBatch([noCustomer({ id: 'nc' })], []);
    expect(row).toMatchObject({ draftId: 'nc', status: 'CHECK', checks: 1, needsCustomer: true });
  });

  it('a walk-in draft or a named-party draft is READY', () => {
    const rows = summarizeBatch(
      [noCustomer({ id: 'walk', walkIn: true }), draft({ id: 'named', partyId: 'party-1' })],
      [],
    );
    const byId = Object.fromEntries(rows.map((r) => [r.draftId, r]));
    expect(byId.walk).toMatchObject({ status: 'READY', needsCustomer: false });
    expect(byId.named).toMatchObject({ status: 'READY', needsCustomer: false });
  });

  it('readyToApprove skips a no-customer draft', () => {
    const rows = summarizeBatch([noCustomer({ id: 'nc' }), draft({ id: 'ok' })], []);
    expect(readyToApprove(rows)).toEqual(['ok']);
  });

  it('a draft with ambiguous candidates is not counted twice', () => {
    const [row] = summarizeBatch(
      [noCustomer({ id: 'amb', partyCandidateIds: ['p1', 'p2'], partyClarificationQuery: 'Suresh' })],
      [],
    );
    expect(row.checks).toBe(1);
  });

  it('a CREDIT draft gets no walk-in option, a CASH draft does', () => {
    expect(walkInAllowed('CREDIT')).toBe(false);
    expect(walkInAllowed('CASH')).toBe(true);
    const [row] = summarizeBatch([noCustomer({ id: 'udhaar', paymentMode: 'CREDIT' })], []);
    expect(row).toMatchObject({ needsCustomer: true, paymentMode: 'CREDIT' });
    expect(walkInAllowed(row.paymentMode)).toBe(false);
  });

  it('needsCustomer is false once walkIn is set or a party is named', () => {
    expect(needsCustomer(noCustomer({ walkIn: true }))).toBe(false);
    expect(needsCustomer(draft())).toBe(false);
    expect(needsCustomer(noCustomer())).toBe(true);
  });
});

describe('searchBatchCustomers', () => {
  const parties = [
    { name: 'Nishant Kirana', role: 'CUSTOMER', aliases: ['nishu'] },
    { name: 'Jain Marketing', role: 'CUSTOMER', phone: '9800000001' },
    { name: 'Wholesale Supplier', role: 'SUPPLIER' },
    ...Array.from({ length: 20 }, (_, i) => ({ name: `Village Shop ${i}`, role: 'CUSTOMER' })),
  ];
  it('finds a customer by name, alias or phone and never lists suppliers', () => {
    expect(searchBatchCustomers(parties, 'jain').map((p) => p.name)).toEqual(['Jain Marketing']);
    expect(searchBatchCustomers(parties, 'NISHU').map((p) => p.name)).toEqual(['Nishant Kirana']);
    expect(searchBatchCustomers(parties, '98000').map((p) => p.name)).toEqual(['Jain Marketing']);
    expect(searchBatchCustomers(parties, 'supplier')).toEqual([]);
  });
  it('caps the list so hundreds of customers never render at once', () => {
    expect(searchBatchCustomers(parties, '')).toHaveLength(8);
    expect(searchBatchCustomers(parties, 'village', 5)).toHaveLength(5);
  });
});
