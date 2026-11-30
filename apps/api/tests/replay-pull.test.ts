import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MemoryAdminStore } from '../src/db/adminStore.js';
import { FileVoiceLogStore } from '../src/services/voiceLogStore.js';
import { pullReviews } from '../scripts/replay-pull.js';
import type { ReplayCase } from './voice-replay/score.js';

const SHOP = 'shop-test';
const RECORD_ID = '11111111-2222-4333-8444-555555555555';

let root: string;
let casesDir: string;
let voiceLog: FileVoiceLogStore;
let store: MemoryAdminStore;

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), 'replay-pull-'));
  casesDir = path.join(root, 'cases');
  voiceLog = new FileVoiceLogStore(path.join(root, 'voice-log'));
  store = new MemoryAdminStore();
  await voiceLog.append({
    id: RECORD_ID,
    shopId: SHOP,
    createdAt: '2026-11-30T10:00:00.000Z',
    channel: 'COUNTER_APP',
    transcript: 'Ramesh Sharma ke khate, 2 kg atta 300 rupaye',
    model: 'test-model',
    rawModelOutput: {
      transcript: 'Ramesh Sharma ke khate, 2 kg atta 300 rupaye',
      partyText: 'Ramesh Sharma',
      lines: [
        { rawText: '2 kg atta 300 rupaye', itemText: 'atta', qty: 2, unit: 'Kg', spokenAmount: 300, unitRate: null, action: 'ADD' },
      ],
    },
    parsedLines: [],
  });
  await store.saveParserReview({
    voiceLogId: RECORD_ID,
    shopId: SHOP,
    verdict: 'FIXED',
    expected: {
      party: 'Ramesh Sharma',
      paymentMode: 'CASH',
      lines: [{ item: 'Atta', qty: 2, unit: 'Kg', rate: 150, total: 300, action: 'ADD' }],
      unread: [],
    },
  });
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

async function readCase(): Promise<ReplayCase> {
  return JSON.parse(await readFile(path.join(casesDir, `${RECORD_ID}.json`), 'utf8')) as ReplayCase;
}

describe('pullReviews', () => {
  it('keeps real names by default and marks the review pulled', async () => {
    const result = await pullReviews(store, voiceLog, casesDir);

    expect(result).toEqual({ written: [RECORD_ID], skipped: [] });
    const replayCase = await readCase();
    expect(replayCase.status).toBe('confirmed');
    expect(replayCase.recordId).toBe(RECORD_ID);
    expect(replayCase.transcript).toBe('Ramesh Sharma ke khate, 2 kg atta 300 rupaye');
    expect(replayCase.expected.party).toBe('Ramesh Sharma');
    expect(replayCase.expected.lines[0]).toMatchObject({ item: 'Atta', qty: 2, total: 300, action: 'ADD' });
    expect((replayCase.modelOutput as { partyText: string }).partyText).toBe('Ramesh Sharma');
    expect(await store.listParserReviews({ pulled: false })).toEqual([]);
  });

  it('writes nothing new on a second run', async () => {
    await pullReviews(store, voiceLog, casesDir);
    const again = await pullReviews(store, voiceLog, casesDir);

    expect(again).toEqual({ written: [], skipped: [] });
    expect(await readdir(casesDir)).toEqual([`${RECORD_ID}.json`]);
  });

  it('replaces names with CUSTOMER_n placeholders when maskNames is set', async () => {
    const result = await pullReviews(store, voiceLog, casesDir, { maskNames: true });

    expect(result.written).toEqual([RECORD_ID]);
    const replayCase = await readCase();
    expect(replayCase.status).toBe('confirmed');
    expect(replayCase.transcript).toBe('CUSTOMER_1 ke khate, 2 kg atta 300 rupaye');
    expect(replayCase.expected.party).toBe('CUSTOMER_1');
    expect((replayCase.modelOutput as { partyText: string }).partyText).toBe('CUSTOMER_1');
    expect(JSON.stringify(replayCase)).not.toContain('Ramesh');
  });

  it('never pulls a recording whose newest review is DISCARDED', async () => {
    await store.saveParserReview({
      voiceLogId: RECORD_ID,
      shopId: SHOP,
      reviewedAt: '2099-01-01T00:00:00.000Z',
      verdict: 'DISCARDED',
      expected: null,
    });

    const result = await pullReviews(store, voiceLog, casesDir);

    expect(result).toEqual({ written: [], skipped: [] });
    expect(await readdir(casesDir).catch(() => [])).toEqual([]);
  });

  it('skips a review whose recording is missing and leaves it unpulled', async () => {
    await store.saveParserReview({
      voiceLogId: 'missing-record',
      shopId: SHOP,
      verdict: 'FIXED',
      expected: { lines: [], unread: [] },
    });

    const result = await pullReviews(store, voiceLog, casesDir);

    expect(result).toEqual({ written: [RECORD_ID], skipped: ['missing-record'] });
    const pending = await store.listParserReviews({ pulled: false });
    expect(pending.map((r) => r.voiceLogId)).toEqual(['missing-record']);
  });
});
