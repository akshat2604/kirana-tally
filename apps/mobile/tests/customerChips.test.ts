import { describe, expect, it } from 'vitest';
import { newCustomerChipName } from '../src/store/billingLogic';

describe('customer suggestion chips: "+ New customer" next to candidate chips', () => {
  it('shows the spoken name when it is not one of the candidates', () => {
    expect(newCustomerChipName('Mahendra ji Jain', ['Kanhaiya Lal Jain'])).toBe('Mahendra ji Jain');
  });

  it('hides the chip when the spoken name equals a candidate name (case-insensitive)', () => {
    expect(newCustomerChipName('ramesh sharma', ['Ramesh Sharma', 'Suresh Sharma'])).toBeNull();
    expect(newCustomerChipName('  RAMESH SHARMA ', ['Ramesh Sharma'])).toBeNull();
  });

  it('shows the chip with no candidates at all', () => {
    expect(newCustomerChipName('Amni Jain', [])).toBe('Amni Jain');
  });

  it('gives no chip for a missing or blank spoken name', () => {
    expect(newCustomerChipName(undefined, ['Ramesh Sharma'])).toBeNull();
    expect(newCustomerChipName(null, [])).toBeNull();
    expect(newCustomerChipName('   ', [])).toBeNull();
  });

  it('trims the spoken name it returns', () => {
    expect(newCustomerChipName('  Amni Jain ', [])).toBe('Amni Jain');
  });
});
