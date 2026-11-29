import { describe, expect, it } from 'vitest';
import { cleanSpokenItemName, extractSpokenRate } from '../src/spoken-rate.js';

describe('extractSpokenRate', () => {
  it('reads rate phrases with a per-unit word', () => {
    expect(extractSpokenRate('kaju 250 gram 1000 rupaye kilo')).toMatchObject({
      rate: 1000,
      perUnit: 'Kg',
      remainingText: 'kaju 250 gram',
    });
    expect(extractSpokenRate('cheeni 2 kilo 44 rs kg')).toMatchObject({ rate: 44, perUnit: 'Kg', remainingText: 'cheeni 2 kilo' });
    expect(extractSpokenRate('chawal 3 kilo, 60 rupees per kg')).toMatchObject({
      rate: 60,
      perUnit: 'Kg',
      remainingText: 'chawal 3 kilo,',
    });
    expect(extractSpokenRate('chai ₹1000/kg')).toMatchObject({ rate: 1000, perUnit: 'Kg' });
    expect(extractSpokenRate('doodh 60 per litre')).toMatchObject({ rate: 60, perUnit: 'Ltr' });
    expect(extractSpokenRate('kaju 1000 rupaye ka kilo')).toMatchObject({ rate: 1000, perUnit: 'Kg' });
    expect(extractSpokenRate('kaju 1000 रुपये किलो')).toMatchObject({ rate: 1000, perUnit: 'Kg' });
    expect(extractSpokenRate('kaju 1000 के किलो')).toMatchObject({ rate: 1000, perUnit: 'Kg' });
    expect(extractSpokenRate('kaju 800 kilo wala')).toMatchObject({ rate: 800, perUnit: 'Kg' });
    expect(extractSpokenRate('kela 10 rupaye piece')).toMatchObject({ rate: 10, perUnit: 'Pcs' });
    expect(extractSpokenRate('kela 10 rupaye nag')).toMatchObject({ rate: 10, perUnit: 'Pcs' });
    expect(extractSpokenRate('tel 290 rupaye litre')).toMatchObject({ rate: 290, perUnit: 'Ltr' });
  });

  it('reads a rupee word before the amount, with the unit after it', () => {
    expect(extractSpokenRate('rs 1000 kg kaju')).toMatchObject({
      rate: 1000,
      perUnit: 'Kg',
      remainingText: 'kaju',
    });
    expect(extractSpokenRate('kaju rs 1000 kg')).toMatchObject({ rate: 1000, perUnit: 'Kg', remainingText: 'kaju' });
    expect(extractSpokenRate('रु 1000 किलो काजू')).toMatchObject({ rate: 1000, perUnit: 'Kg', remainingText: 'काजू' });
    expect(extractSpokenRate('₹ 60 per kg chawal')).toMatchObject({ rate: 60, perUnit: 'Kg', remainingText: 'chawal' });
    expect(extractSpokenRate('rs 1,000 per kilo kaju')).toMatchObject({ rate: 1000, perUnit: 'Kg' });
    expect(extractSpokenRate('₹ 5 per kg')).toMatchObject({ rate: 5, perUnit: 'Kg' });
  });

  it('does not read a small rupee-prefixed amount before a unit as a rate', () => {
    // "rs 2 kg atta" is 2 kg of atta; only "per" or an amount of 10 or more makes it a rate.
    expect(extractSpokenRate('rs 2 kg atta')).toBeUndefined();
    expect(extractSpokenRate('₹ 9 kilo cheeni')).toBeUndefined();
    expect(extractSpokenRate('rs 10 kg kaju')).toMatchObject({ rate: 10, perUnit: 'Kg' });
  });

  it('reads bhav / hisaab phrases without a unit', () => {
    expect(extractSpokenRate('do kilo cheeni 44 ke bhav se')).toMatchObject({
      rate: 44,
      remainingText: 'do kilo cheeni',
    });
    expect(extractSpokenRate('cheeni 44 ka bhav')).toMatchObject({ rate: 44, remainingText: 'cheeni' });
    expect(extractSpokenRate('cheeni 44 ke hisaab se')).toMatchObject({ rate: 44, remainingText: 'cheeni' });
    expect(extractSpokenRate('cheeni 44 के भाव')).toMatchObject({ rate: 44, remainingText: 'cheeni' });
  });

  it('reads a bare wala only after a weight was said', () => {
    expect(extractSpokenRate('badam aadha kilo 800 kilo wala')).toMatchObject({
      rate: 800,
      perUnit: 'Kg',
      remainingText: 'badam aadha kilo',
    });
    expect(extractSpokenRate('badam aadha kilo 800 wala')).toMatchObject({ rate: 800, remainingText: 'badam aadha kilo' });
    expect(extractSpokenRate('badam 800 wala')).toBeUndefined();
  });

  it('does not treat total amounts as rates', () => {
    expect(extractSpokenRate('50 rupaye ki cheeni')).toBeUndefined();
    expect(extractSpokenRate('₹500 ki cheeni')).toBeUndefined();
    expect(extractSpokenRate('kaju 200')).toBeUndefined();
    expect(extractSpokenRate('kaju 250 gram')).toBeUndefined();
    expect(extractSpokenRate('kaju 1950')).toBeUndefined();
  });
});

describe('cleanSpokenItemName', () => {
  it('keeps only the product words', () => {
    expect(cleanSpokenItemName('kaju 250 gram kilo')).toBe('kaju');
    expect(cleanSpokenItemName('badam 800 wala')).toBe('badam');
    expect(cleanSpokenItemName('lal mirch')).toBe('lal mirch');
    expect(cleanSpokenItemName('maggi masala')).toBe('maggi masala');
    expect(cleanSpokenItemName('parle g')).toBe('parle g');
    expect(cleanSpokenItemName('tel 1 litre')).toBe('tel');
    expect(cleanSpokenItemName('tata salt 1kg')).toBe('tata salt');
    expect(cleanSpokenItemName('चीनी किलो')).toBe('चीनी');
  });

  it('never returns an empty name', () => {
    expect(cleanSpokenItemName('250 gram kilo')).toBe('250');
    expect(cleanSpokenItemName('  ')).toBe('');
  });
});
