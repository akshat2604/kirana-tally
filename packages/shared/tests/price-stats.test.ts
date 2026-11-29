import { describe, expect, it } from 'vitest';
import {
  canonicalPriceKey,
  checkPriceOutlier,
  robustPriceStats,
} from '../src/price-stats.js';

describe('canonicalPriceKey', () => {
  it('gives the same key for differently spaced and cased sizes', () => {
    expect(canonicalPriceKey('Aashirvaad Atta 10Kg', 'Kg')).toBe(
      canonicalPriceKey('aashirvaad atta 10 kg', 'kg'),
    );
  });

  it('normalises grams to kilograms and ml to litres when they divide evenly', () => {
    expect(canonicalPriceKey('Sugar 1000g', 'kg')).toBe(canonicalPriceKey('sugar 1 kg', 'kg'));
    expect(canonicalPriceKey('Oil 1000 ml', 'ml')).toBe(canonicalPriceKey('Oil 1 L', 'ml'));
    expect(canonicalPriceKey('Dal 500 g', 'g')).toBe('500g dal|g');
    expect(canonicalPriceKey('Milk 500 ml', 'ml')).toBe('500ml milk|ml');
  });

  it('removes punctuation and sorts tokens', () => {
    expect(canonicalPriceKey('Fortune, Oil (1L)', 'ml')).toBe(
      canonicalPriceKey('oil fortune 1 l', 'ml'),
    );
  });

  it('transliterates Devanagari names', () => {
    expect(canonicalPriceKey('चीनी', 'kg')).toBe(canonicalPriceKey('chini', 'kg'));
  });

  it('keeps the base unit in the key', () => {
    expect(canonicalPriceKey('Sugar', 'kg')).not.toBe(canonicalPriceKey('Sugar', 'pc'));
    expect(canonicalPriceKey('Sugar', 'Kgs')).toBe(canonicalPriceKey('Sugar', 'kg'));
  });
});

describe('robustPriceStats', () => {
  it('returns zeros for no samples', () => {
    expect(robustPriceStats([])).toEqual({
      count: 0,
      medianPaise: 0,
      madPaise: 0,
      p10Paise: 0,
      p90Paise: 0,
      trimmedMeanPaise: 0,
    });
  });

  it('computes median, MAD and percentiles in integer paise', () => {
    const stats = robustPriceStats([4500, 4600, 4700, 4800, 4900]);
    expect(stats.count).toBe(5);
    expect(stats.medianPaise).toBe(4700);
    expect(stats.madPaise).toBe(100);
    expect(stats.p10Paise).toBe(4540);
    expect(stats.p90Paise).toBe(4860);
    expect(Number.isInteger(stats.trimmedMeanPaise)).toBe(true);
  });

  it('is not moved by one typo', () => {
    const stats = robustPriceStats([5000, 5000, 5000, 5000, 5000, 5000, 50000]);
    expect(stats.medianPaise).toBe(5000);
    expect(stats.madPaise).toBe(0);
  });

  it('trimmed mean drops the top and bottom 10%', () => {
    const rates = [...Array(8).fill(100), 1, 100000];
    const stats = robustPriceStats(rates);
    expect(stats.trimmedMeanPaise).toBe(100);
  });
});

describe('checkPriceOutlier', () => {
  const normal = robustPriceStats([4500, 4600, 4700, 4800, 4900, 5000]);

  it('does not flag normal day-to-day variation', () => {
    expect(checkPriceOutlier(4650, normal).outlier).toBe(false);
    expect(checkPriceOutlier(5200, normal).outlier).toBe(false);
  });

  it('flags a 10x typo or a voice guess far from the typical price', () => {
    const sugar = robustPriceStats([4200, 4300, 4400, 4500, 4500, 4600]);
    const guess = checkPriceOutlier(500000, sugar);
    expect(guess.outlier).toBe(true);
    expect(guess.reason).toContain('above');
    expect(guess.typicalPaise).toBe(sugar.medianPaise);
    expect(checkPriceOutlier(450, sugar).outlier).toBe(true);
  });

  it('never flags with fewer than minSamples samples', () => {
    const few = robustPriceStats([4500, 4600, 4700]);
    expect(checkPriceOutlier(500000, few).outlier).toBe(false);
    expect(checkPriceOutlier(500000, few, { minSamples: 3 }).outlier).toBe(true);
  });

  it('uses the 25% floor when all past prices are identical', () => {
    const flat = robustPriceStats([5000, 5000, 5000, 5000, 5000]);
    expect(checkPriceOutlier(6000, flat).outlier).toBe(false);
    expect(checkPriceOutlier(7000, flat).outlier).toBe(true);
  });
});
