import { describe, expect, it } from 'vitest';
import { createDemoSnapshot } from '../src/data/demoShop';
import { buildCartLineFromItem, canMakeBill } from '../src/store/billingLogic';
import {
  applyUseAsCustomer,
  firstUnreadPhrase,
  firstUnreadPhraseLine,
  isFirstUnreadPhrase,
  strongPartyForName,
} from '../src/store/unreadFirst';
import type { CartLine, PartyWithLive, UnreadNote } from '../src/types';

const TRANSCRIPT = 'Jain Marketing customer name, telephone beedi do box';
const LINES = [{ heardText: 'telephone beedi do box' }];

function beediLine(): CartLine {
  const snap = createDemoSnapshot('PRIMARY_COUNTER');
  const item = snap.items[0];
  if (!item) throw new Error('demo data missing');
  return { ...buildCartLineFromItem(item, { qty: 2 }), heardText: 'telephone beedi do box' };
}

function jainParty(): PartyWithLive {
  const snap = createDemoSnapshot('PRIMARY_COUNTER');
  const base = snap.parties[0];
  if (!base) throw new Error('demo parties missing');
  return { ...base, id: 'party-jain', name: 'Jain Marketing', tallyName: 'Jain Marketing', aliases: [] };
}

describe('first unread phrase detection', () => {
  it('treats a phrase said before the first bill line as the first phrase', () => {
    expect(isFirstUnreadPhrase(TRANSCRIPT, 'Jain Marketing', LINES)).toBe(true);
    expect(firstUnreadPhrase(TRANSCRIPT, ['Jain Marketing'], LINES)).toBe('Jain Marketing');
  });

  it('does not treat a phrase said after the first bill line as the first phrase', () => {
    const said = 'telephone beedi do box, ram kumar';
    expect(isFirstUnreadPhrase(said, 'ram kumar', LINES)).toBe(false);
  });

  it('picks the earliest unread phrase when several precede the line', () => {
    expect(firstUnreadPhrase(TRANSCRIPT, ['telephone beedi', 'Jain Marketing'], LINES)).toBe('Jain Marketing');
  });

  it('counts any unread phrase as first when there are no bill lines', () => {
    expect(isFirstUnreadPhrase('Jain Marketing', 'Jain Marketing', [])).toBe(true);
  });

  it('gives no first phrase when the transcript does not contain it', () => {
    expect(isFirstUnreadPhrase(TRANSCRIPT, 'Gupta Traders', LINES)).toBe(false);
    expect(isFirstUnreadPhrase('', 'Jain Marketing', [])).toBe(false);
  });
});

describe('first unread phrase becomes a new-item line', () => {
  it('is a priced-at-zero new item that blocks making the bill', () => {
    const line = firstUnreadPhraseLine('Jain Marketing');
    expect(line.unreadPhrase).toBe(true);
    expect(line.isNewItem).toBe(true);
    expect(line.rate).toBe(0);
    expect(line.heardText).toBe('Jain Marketing');
    expect(line.itemName).toBe('Jain Marketing');
    expect(line.itemId.startsWith('new_')).toBe(true);
    expect(canMakeBill([line], [])).toBe(false);
  });
});

describe('use as customer', () => {
  it('removes the first-phrase line and returns the name', () => {
    const first = firstUnreadPhraseLine('Jain Marketing');
    const beedi = beediLine();
    const applied = applyUseAsCustomer([first, beedi], [], first.lineId);
    expect(applied.name).toBe('Jain Marketing');
    expect(applied.cart.map((l) => l.lineId)).toEqual([beedi.lineId]);
    expect(applied.notes).toEqual([]);
  });

  it('removes a Not-understood note and leaves the cart alone', () => {
    const note: UnreadNote = { id: 'u-ram', text: 'ram kumar' };
    const beedi = beediLine();
    const applied = applyUseAsCustomer([beedi], [note], note.id);
    expect(applied.name).toBe('ram kumar');
    expect(applied.notes).toEqual([]);
    expect(applied.cart).toEqual([beedi]);
  });

  it('changes nothing for an unknown id or a normal line', () => {
    const beedi = beediLine();
    const applied = applyUseAsCustomer([beedi], [], 'nope');
    expect(applied.name).toBeUndefined();
    expect(applied.cart).toEqual([beedi]);
  });

  it('selects a strong party match, and no match gives no party', () => {
    expect(strongPartyForName('Jain Marketing', [jainParty()])?.id).toBe('party-jain');
    expect(strongPartyForName('Ramesh Sharma', [jainParty()])).toBeUndefined();
  });
});

describe('non-first unread phrase stays a note', () => {
  it('a phrase said after the bill line is not made into a line', () => {
    const said = 'telephone beedi do box, ram kumar';
    expect(firstUnreadPhrase(said, ['ram kumar'], LINES)).toBeUndefined();
  });
});
