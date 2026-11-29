import { describe, expect, it } from 'vitest';
import { defaultOnPakkaBill } from '../src/pakka-default.js';

describe('defaultOnPakkaBill', () => {
  it('keeps loose goods with 0% GST off the pakka bill by default', () => {
    expect(defaultOnPakkaBill({ isLooseItem: true, gstSlab: 0, hsnCode: '1701' })).toBe(false);
  });

  it('keeps loose goods without an HSN code off the pakka bill by default', () => {
    expect(defaultOnPakkaBill({ isLooseItem: true, gstSlab: 5 })).toBe(false);
  });

  it('puts loose goods with GST and HSN on the pakka bill', () => {
    expect(defaultOnPakkaBill({ isLooseItem: true, gstSlab: 5, hsnCode: '1006' })).toBe(true);
  });

  it('puts ordinary items on the pakka bill', () => {
    expect(defaultOnPakkaBill({ gstSlab: 0 })).toBe(true);
    expect(defaultOnPakkaBill({ isLooseItem: false, gstSlab: 0 })).toBe(true);
  });

  it('lets an explicit shop decision win over the default', () => {
    expect(
      defaultOnPakkaBill({ isLooseItem: true, gstSlab: 0, onPakkaBillByDefault: true }),
    ).toBe(true);
    expect(defaultOnPakkaBill({ gstSlab: 5, onPakkaBillByDefault: false })).toBe(false);
  });
});
