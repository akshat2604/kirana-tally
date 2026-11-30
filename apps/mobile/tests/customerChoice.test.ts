import { describe, expect, it } from 'vitest';
import { needsCustomerChoice, walkInAllowed } from '../src/store/billingLogic';

describe('needsCustomerChoice: Make bill asks who the bill is for', () => {
  it('asks when no customer is picked and no walk-in choice was made', () => {
    expect(needsCustomerChoice({ party: null, walkInChosen: false, paymentMode: 'CASH' })).toBe(true);
    expect(needsCustomerChoice({ party: null, walkInChosen: false, paymentMode: 'UPI' })).toBe(true);
  });

  it('does not ask once a customer is picked', () => {
    expect(needsCustomerChoice({ party: { id: 'p1' }, walkInChosen: false, paymentMode: 'CREDIT' })).toBe(false);
    expect(needsCustomerChoice({ party: { id: 'p1' }, walkInChosen: false, paymentMode: 'CASH' })).toBe(false);
  });

  it('does not ask after the shopkeeper chose Cash (walk-in)', () => {
    expect(needsCustomerChoice({ party: null, walkInChosen: true, paymentMode: 'CASH' })).toBe(false);
  });
});

describe('walkInAllowed: udhaar needs a named customer', () => {
  it('offers walk-in for cash and UPI', () => {
    expect(walkInAllowed('CASH')).toBe(true);
    expect(walkInAllowed('UPI')).toBe(true);
  });

  it('does not offer walk-in for CREDIT', () => {
    expect(walkInAllowed('CREDIT')).toBe(false);
  });
});
