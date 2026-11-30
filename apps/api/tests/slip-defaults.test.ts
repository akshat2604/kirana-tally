import { describe, expect, it } from 'vitest';
import { access, mkdtemp, utimes } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { PriceObservation } from '@kirana/shared';
import { draftVerificationChecks } from '../src/services/billing.js';
import {
  decidePaymentMode,
  slipInvoiceDate,
  suggestLineRate,
} from '../src/services/slipDefaults.js';
import { FileVoiceLogStore } from '../src/services/voiceLogStore.js';

function obs(partial: Partial<PriceObservation> & { ratePaise: number }): PriceObservation {
  return {
    id: `obs-${Math.random()}`,
    shopId: 'shop-1',
    itemId: 'item-1',
    canonicalKey: 'item-1|pc',
    unit: 'pc',
    qtyBase: 1,
    source: 'COUNTER',
    invoiceId: 'inv-1',
    observedAt: '2026-11-01T00:00:00.000Z',
    ...partial,
  };
}

describe('suggestLineRate', () => {
  it('suggests the customer rate when the party has bought before', () => {
    const observations = [
      obs({ ratePaise: 10000 }),
      obs({ ratePaise: 10500 }),
      obs({ ratePaise: 11000, partyId: 'party-1' }),
    ];
    expect(suggestLineRate({ itemId: 'item-1', unit: 'pc', partyId: 'party-1' }, observations)).toEqual({
      ratePaise: 11000,
      source: 'CUSTOMER',
    });
  });

  it('suggests the usual rate with three or more sales and no party', () => {
    const observations = [
      obs({ ratePaise: 10000 }),
      obs({ ratePaise: 10500 }),
      obs({ ratePaise: 11000 }),
    ];
    expect(suggestLineRate({ itemId: 'item-1', unit: 'pc' }, observations)).toEqual({
      ratePaise: 10500,
      source: 'USUAL',
    });
  });

  it('suggests nothing with only two sales and no party', () => {
    const observations = [obs({ ratePaise: 10000 }), obs({ ratePaise: 10500 })];
    expect(suggestLineRate({ itemId: 'item-1', unit: 'pc' }, observations)).toBeUndefined();
  });
});

describe('slipInvoiceDate', () => {
  it('uses the capture day in IST when the slip has no date', () => {
    expect(slipInvoiceDate(null, '2026-12-03T18:40:00Z')).toBe('2026-12-04');
  });

  it('uses the date written on the slip when there is one', () => {
    expect(slipInvoiceDate('2026-12-01', '2026-12-03T18:40:00Z')).toBe('2026-12-01');
  });
});

describe('decidePaymentMode', () => {
  it('follows a PAID cue on the slip', () => {
    expect(decidePaymentMode({ slipCue: 'PAID', history: [] })).toEqual({
      mode: 'CASH',
      source: 'SLIP',
    });
  });

  it('follows a CREDIT cue on the slip', () => {
    expect(decidePaymentMode({ slipCue: 'CREDIT', partyId: 'party-1', history: [] })).toEqual({
      mode: 'CREDIT',
      source: 'SLIP',
    });
  });

  it('uses CREDIT for a party whose Tally sales were on a named ledger', () => {
    const history = [obs({ source: 'TALLY_SALE', partyId: 'party-1', ratePaise: 5000 })];
    expect(decidePaymentMode({ partyId: 'party-1', history })).toEqual({
      mode: 'CREDIT',
      source: 'HISTORY',
    });
  });

  it('uses CASH when no party is named', () => {
    expect(decidePaymentMode({ history: [] })).toEqual({ mode: 'CASH', source: 'HISTORY' });
  });

  it('falls back to CASH by default for a party with no credit history', () => {
    const history = [obs({ source: 'COUNTER', partyId: 'party-1', ratePaise: 5000 })];
    expect(decidePaymentMode({ partyId: 'party-1', history })).toEqual({
      mode: 'CASH',
      source: 'DEFAULT',
    });
  });
});

describe('draft verification with suggested rates', () => {
  it('blocks a draft whose line has a suggested rate until it is checked', () => {
    const checks = draftVerificationChecks({
      partyId: undefined,
      lines: [],
      clarificationMeta: {
        lineClarifications: [{ lineIndex: 0, status: 'CLARIFY', reason: 'SUGGESTED_RATE' }],
      },
    });
    expect(checks.length).toBeGreaterThan(0);
  });
});

describe('photo media pruning', () => {
  it('removes the oldest photo once a shop has more than 100 saved media files', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'slip-prune-'));
    const store = new FileVoiceLogStore(root);
    const files: string[] = [];
    for (let i = 0; i < 101; i += 1) {
      const saved = await store.saveAudio({
        shopId: 'shop-prune',
        id: `photo-${i}`,
        createdAt: '2026-12-01T10:00:00.000Z',
        mimeType: 'image/jpeg',
        bytes: Buffer.from(`slip-${i}`),
      });
      const file = path.join(root, saved.path);
      // Fixed, increasing modification times so "oldest" is deterministic.
      const stamp = 1_000_000_000 + i;
      await utimes(file, stamp, stamp);
      files.push(file);
    }

    await expect(access(files[0]!)).rejects.toThrow();
    await expect(access(files[1]!)).resolves.toBeUndefined();
    await expect(access(files[100]!)).resolves.toBeUndefined();
  });
});
