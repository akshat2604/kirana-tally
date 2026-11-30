import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { loadCorrectionLogSettings } from '../src/config.js';
import {
  FileCorrectionLogStore,
  MemoryCorrectionLogStore,
  recordCorrection,
  type CorrectionEvent,
  type CorrectionLogStore,
} from '../src/services/correctionLog.js';

function event(over: Partial<CorrectionEvent>): CorrectionEvent {
  return {
    id: 'e-1',
    shopId: 'shop-test',
    at: '2026-12-01T10:00:00.000Z',
    kind: 'ITEM_RENAMED',
    entity: { type: 'item', id: 'item-1' },
    before: 'old',
    after: 'new',
    ...over,
  };
}

let dir: string;

beforeAll(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'kiran-correction-log-'));
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('FileCorrectionLogStore', () => {
  it('appends to <dir>/<shopId>/<yyyy-mm>.jsonl and lists by inclusive date range', async () => {
    const store = new FileCorrectionLogStore(dir);
    await store.append(event({ id: 'a', at: '2026-11-30T09:00:00.000Z' }));
    await store.append(event({ id: 'b', at: '2026-12-01T10:00:00.000Z' }));
    await store.append(event({ id: 'c', at: '2026-12-03T23:59:59.000Z' }));
    await store.append(event({ id: 'd', at: '2026-12-04T00:00:00.000Z', shopId: 'other-shop' }));

    const raw = await readFile(path.join(dir, 'shop-test', '2026-12.jsonl'), 'utf8');
    expect(raw.trim().split('\n')).toHaveLength(2);
    expect(JSON.parse(raw.split('\n')[0]!).id).toBe('b');

    const all = await store.list('shop-test');
    expect(all.map((e) => e.id)).toEqual(['a', 'b', 'c']);

    const december = await store.list('shop-test', { from: '2026-12-01', to: '2026-12-03' });
    expect(december.map((e) => e.id)).toEqual(['b', 'c']);

    const fromOnly = await store.list('shop-test', { from: '2026-12-02' });
    expect(fromOnly.map((e) => e.id)).toEqual(['c']);

    expect(await store.list('no-such-shop')).toEqual([]);
  });

  it('skips a torn last line and keeps shop ids inside the log folder', async () => {
    const store = new FileCorrectionLogStore(dir);
    await store.append(event({ id: 'ok', shopId: 'torn-shop' }));
    const { appendFile } = await import('node:fs/promises');
    await appendFile(path.join(dir, 'torn-shop', '2026-12.jsonl'), '{"id":"half', 'utf8');
    expect((await store.list('torn-shop')).map((e) => e.id)).toEqual(['ok']);
    // Separators and dots are replaced, so the file lands inside <dir>, never above it.
    await store.append(event({ id: 'esc', shopId: '../escape' }));
    expect((await store.list('../escape')).map((e) => e.id)).toEqual(['esc']);
    await expect(readFile(path.join(dir, '..', 'escape', '2026-12.jsonl'), 'utf8')).rejects.toThrow();
  });
});

describe('MemoryCorrectionLogStore', () => {
  it('keeps events per shop, sorted, filtered by date range', async () => {
    const store = new MemoryCorrectionLogStore();
    await store.append(event({ id: 'late', at: '2026-12-02T10:00:00.000Z' }));
    await store.append(event({ id: 'early', at: '2026-11-28T10:00:00.000Z' }));
    await store.append(event({ id: 'other', shopId: 'other-shop', at: '2026-12-02T10:00:00.000Z' }));

    expect((await store.list('shop-test')).map((e) => e.id)).toEqual(['early', 'late']);
    expect((await store.list('shop-test', { to: '2026-11-30' })).map((e) => e.id)).toEqual(['early']);
  });
});

describe('recordCorrection', () => {
  it('fills id and at, and writes through the store', async () => {
    const store = new MemoryCorrectionLogStore();
    await recordCorrection(
      { correctionLog: store },
      {
        shopId: 'shop-test',
        deviceId: 'counter-1',
        kind: 'LINE_CORRECTED',
        entity: { type: 'draft_line', id: 'D-1:0' },
        before: { rate: 10 },
        after: { rate: 12 },
      },
    );
    const [saved] = await store.list('shop-test');
    expect(saved!.id).toMatch(/[0-9a-f-]{36}/);
    expect(saved!.at).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(saved!.deviceId).toBe('counter-1');
  });

  it('never throws when the store append fails', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const broken: CorrectionLogStore = {
      append: async () => {
        throw new Error('disk full');
      },
      list: async () => [],
    };
    await expect(
      recordCorrection(
        { correctionLog: broken },
        { shopId: 'shop-test', kind: 'ITEM_RENAMED', entity: { type: 'item', id: 'i' }, before: 1, after: 2 },
      ),
    ).resolves.toBeUndefined();
    expect(errorSpy).toHaveBeenCalled();
    errorSpy.mockRestore();
  });

  it('is a no-op when there is no store', async () => {
    await expect(
      recordCorrection(
        {},
        { shopId: 'shop-test', kind: 'ITEM_RENAMED', entity: { type: 'item', id: 'i' }, before: 1, after: 2 },
      ),
    ).resolves.toBeUndefined();
  });
});

describe('loadCorrectionLogSettings', () => {
  it('is on outside tests, off under NODE_ENV=test unless CORRECTION_LOG_DIR is set', () => {
    expect(loadCorrectionLogSettings({}, 'development').correctionLogEnabled).toBe(true);
    expect(loadCorrectionLogSettings({}, 'test').correctionLogEnabled).toBe(false);
    expect(loadCorrectionLogSettings({ CORRECTION_LOG_DIR: dir }, 'test')).toEqual({
      correctionLogEnabled: true,
      correctionLogDir: dir,
    });
    expect(loadCorrectionLogSettings({ CORRECTION_LOG: 'off' }, 'production').correctionLogEnabled).toBe(
      false,
    );
  });
});
