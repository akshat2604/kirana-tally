import { describe, expect, it } from 'vitest';
import { isGenericItemWord, isLooseSugarWord } from '../src/generic-words.js';

describe('isGenericItemWord: short generic phrases', () => {
  it('accepts the conservative phrase list, case and spacing insensitive', () => {
    for (const w of ['chai patti', 'Chai  Ki Patti', 'chaipatti', 'tea leaf', 'tea leaves', 'khane ka tel', 'refined', 'refined oil', 'sabun ki tikki', 'washing powder', 'kapde dhone ka powder']) {
      expect(isGenericItemWord(w), w).toBe(true);
    }
  });

  it('still rejects branded or sized phrases', () => {
    for (const w of ['chai patti 250g', 'tata chai', 'refined sunflower oil', 'washing powder surf excel']) {
      expect(isGenericItemWord(w), w).toBe(false);
    }
  });
});

describe('isGenericItemWord', () => {
  it('recognises bare category words in English, Hinglish and Devanagari', () => {
    for (const w of ['tea', 'Tea', ' chai ', 'चाय', 'oil', 'tel', 'तेल', 'atta', 'dal', 'चावल', 'sabun', 'namak', 'घी']) {
      expect(isGenericItemWord(w), w).toBe(true);
    }
  });

  it('is false for brands, sizes, multi-word phrases and unknown words', () => {
    for (const w of ['maggi', 'parle', 'fortune', 'tata tea', 'tea 250g', 'chocolate', 'Tata Tea Premium', '', '   ']) {
      expect(isGenericItemWord(w), w).toBe(false);
    }
  });

  it('flags sugar words separately so the matcher can allow loose sugar', () => {
    expect(isGenericItemWord('cheeni')).toBe(true);
    expect(isLooseSugarWord('चीनी')).toBe(true);
    expect(isLooseSugarWord('tea')).toBe(false);
  });
});
