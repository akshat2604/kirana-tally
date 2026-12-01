import { describe, expect, it } from 'vitest';
import type { Party, StockItem } from '@kirana/shared';
import { MemoryRepository } from '../src/db/memory-repository.js';
import { cleanTallyDisplayNames } from '../src/services/tallyDisplayNames.js';

const SHOP_ID = 'shop-clean-names';

// Synthetic names only.
function party(id: string, name: string, tallyName = name): Party {
  return {
    id,
    shopId: SHOP_ID,
    name,
    tallyName,
    role: 'CUSTOMER',
    aliases: [],
    openingBalance: 0,
  } as unknown as Party;
}

function item(id: string, name: string, tallyName = name): StockItem {
  return {
    id,
    shopId: SHOP_ID,
    name,
    tallyName,
    gstSlab: 5,
    baseUnit: 'Pcs',
    sellingPrice: 10,
    isTaxInclusive: true,
    isQuickItem: false,
    aliases: [],
    openingStock: 0,
  } as unknown as StockItem;
}

async function seed(): Promise<MemoryRepository> {
  const repo = new MemoryRepository();
  await repo.upsertParty(party('p1', 'X..Test Ram Ji'));
  await repo.upsertParty(party('p2', '.x Test Shyam Lal'));
  await repo.upsertParty(party('p3', '.TEST GOPAL'));
  await repo.upsertParty(party('p4', 'Owner Picked Name', 'X..Test Owner'));
  await repo.upsertParty(party('p5', 'Test Clean Name'));
  await repo.upsertStockItem(item('i1', 'TEST TEA 200GM.'));
  await repo.upsertStockItem(item('i2', 'TEST ITEM 7.6 MIX'));
  return repo;
}

describe('cleanTallyDisplayNames', () => {
  it('previews without saving', async () => {
    const repo = await seed();
    const changes = await cleanTallyDisplayNames(repo, SHOP_ID, { apply: false });
    expect(changes.map((c) => [c.kind, c.from, c.to])).toHaveLength(4);
    expect(changes.map((c) => [c.kind, c.from, c.to])).toEqual(expect.arrayContaining([
      ['PARTY', 'X..Test Ram Ji', 'Test Ram Ji'],
      ['PARTY', '.x Test Shyam Lal', 'Test Shyam Lal'],
      ['PARTY', '.TEST GOPAL', 'TEST GOPAL'],
      ['ITEM', 'TEST TEA 200GM.', 'TEST TEA 200GM'],
    ]));
    const p1 = (await repo.listParties(SHOP_ID)).find((p) => p.id === 'p1');
    expect(p1?.name).toBe('X..Test Ram Ji');
  });

  it('cleans the shown name, keeps the Tally name, and skips owner renames', async () => {
    const repo = await seed();
    await cleanTallyDisplayNames(repo, SHOP_ID, { apply: true });
    const parties = new Map((await repo.listParties(SHOP_ID)).map((p) => [p.id, p]));
    expect(parties.get('p1')).toMatchObject({ name: 'Test Ram Ji', tallyName: 'X..Test Ram Ji' });
    expect(parties.get('p2')).toMatchObject({ name: 'Test Shyam Lal', tallyName: '.x Test Shyam Lal' });
    expect(parties.get('p4')).toMatchObject({ name: 'Owner Picked Name', tallyName: 'X..Test Owner' });
    const items = new Map((await repo.listStockItems(SHOP_ID)).map((i) => [i.id, i]));
    expect(items.get('i1')).toMatchObject({ name: 'TEST TEA 200GM', tallyName: 'TEST TEA 200GM.' });
    expect(items.get('i2')?.name).toBe('TEST ITEM 7.6 MIX');

    // Running again finds nothing (cleaned rows no longer equal their Tally name).
    expect(await cleanTallyDisplayNames(repo, SHOP_ID, { apply: true })).toEqual([]);
  });
});
