import { describe, expect, it } from 'vitest';
import { systemClock } from '../src/index.js';

describe('knowledge service skeleton', () => {
  it('exposes a clock', () => {
    expect(systemClock.now()).toBeInstanceOf(Date);
  });
});
