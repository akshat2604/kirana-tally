import { describe, expect, it } from 'vitest';
import { cleanTallyDisplayName } from '../src/display-name.js';

describe('cleanTallyDisplayName', () => {
  it('drops the accountant marker prefixes on ledger names', () => {
    expect(cleanTallyDisplayName('X..Anil Ji Kalawat')).toBe('Anil Ji Kalawat');
    expect(cleanTallyDisplayName('.GANPAT JI LABANA')).toBe('GANPAT JI LABANA');
    expect(cleanTallyDisplayName('. x Jain Marketing')).toBe('Jain Marketing');
    expect(cleanTallyDisplayName('.x Ramesh Traders')).toBe('Ramesh Traders');
    expect(cleanTallyDisplayName('..Mohan Lal')).toBe('Mohan Lal');
  });

  it('drops doubled x markers (XX.., Xx..)', () => {
    expect(cleanTallyDisplayName('XX..ARJUN MEENA')).toBe('ARJUN MEENA');
    expect(cleanTallyDisplayName('Xx..Sundar Kirana')).toBe('Sundar Kirana');
    expect(cleanTallyDisplayName('xx Test Lal')).toBe('Test Lal');
    expect(cleanTallyDisplayName('XXL Garments')).toBe('XXL Garments');
  });

  it('turns dots between words into spaces and drops trailing dots', () => {
    expect(cleanTallyDisplayName('ANMOL TEA 200GM.')).toBe('ANMOL TEA 200GM');
    expect(cleanTallyDisplayName('AG.MEDIUM PKT FLOWER MIX10/-')).toBe('AG MEDIUM PKT FLOWER MIX10/-');
    expect(cleanTallyDisplayName('AJAY TB. 104 NO.')).toBe('AJAY TB 104 NO');
    expect(cleanTallyDisplayName('ZB POUCH MIX 5/-.')).toBe('ZB POUCH MIX 5/-');
    expect(cleanTallyDisplayName('X..Ashok K.Kesrimal Doshi')).toBe('Ashok K Kesrimal Doshi');
  });

  it('keeps decimals, normal names and names that only start with X', () => {
    expect(cleanTallyDisplayName('AG-LONG 7.6 PARFUM MIX')).toBe('AG-LONG 7.6 PARFUM MIX');
    expect(cleanTallyDisplayName('Nishant Kirana')).toBe('Nishant Kirana');
    expect(cleanTallyDisplayName('Xavier Stores')).toBe('Xavier Stores');
  });

  it('never returns an empty name', () => {
    expect(cleanTallyDisplayName('...')).toBe('...');
  });
});
