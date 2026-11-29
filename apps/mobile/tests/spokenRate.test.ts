import { describe, expect, it } from 'vitest';
import { parseQuickOrderText } from '../src/store/billingLogic';
import { createDemoSnapshot } from '../src/data/demoShop';

const items = createDemoSnapshot('PRIMARY_COUNTER').items;

describe('offline parser: per-unit rate spoken with the item', () => {
  it('keeps the price words out of a new item name and prices it per unit', () => {
    const [line] = parseQuickOrderText('kaju 250 gram 1000 rupaye kilo', items).lines;
    expect(line).toMatchObject({ itemName: 'Kaju', isNewItem: true, qty: 0.25, unit: 'Kg', rate: 1000 });
    expect(line!.overrideLineTotal).toBeUndefined();
  });

  it('"cheeni 2 kilo 44 rupaye kilo" and "do kilo cheeni 44 ke bhav se": Sugar 2 Kg at 44', () => {
    for (const text of ['cheeni 2 kilo 44 rupaye kilo', 'do kilo cheeni 44 ke bhav se']) {
      const [line] = parseQuickOrderText(text, items).lines;
      expect(line, text).toMatchObject({ itemName: 'Loose Sugar (Cheeni)', qty: 2, unit: 'Kg', rate: 44 });
    }
  });

  it('"chawal 3 kilo, 60 rupees per kg": 3 Kg at 60, the rate clause prices the line before it', () => {
    const lines = parseQuickOrderText('chawal 3 kilo, 60 rupees per kg', items).lines;
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ qty: 3, unit: 'Kg', rate: 60 });
    expect(lines[0]!.itemName).not.toMatch(/\d|kilo|rupees|per/i);
  });

  it('"badam aadha kilo 800 kilo wala": 0.5 Kg at 800', () => {
    const [line] = parseQuickOrderText('badam aadha kilo 800 kilo wala', items).lines;
    expect(line).toMatchObject({ qty: 0.5, unit: 'Kg', rate: 800 });
    expect(line!.itemName).not.toMatch(/kilo|wala|800/i);
  });

  it('"50 rupaye ki cheeni" stays a total amount', () => {
    const [line] = parseQuickOrderText('50 rupaye ki cheeni', items).lines;
    expect(line).toMatchObject({ itemName: 'Loose Sugar (Cheeni)', unit: 'Kg', overrideLineTotal: 50 });
  });

  it('"kaju 200" (a plain amount) is unchanged', () => {
    const [line] = parseQuickOrderText('kaju 200', items).lines;
    // A bare trailing amount on an unknown item is a rupee total (as the server reads it): Kaju at Rs 200.
    expect(line).toMatchObject({ itemName: 'Kaju', isNewItem: true, qty: 1, rate: 200 });
    expect(line!.itemName).not.toMatch(/\d/);
  });
});
