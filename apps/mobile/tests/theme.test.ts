import { describe, expect, it } from 'vitest';
import { colors, fontFamily, radius, spacing, typography, wallet } from '../src/theme';

describe('wallet theme tokens', () => {
  it('exports the wallet palette values from the design', () => {
    expect(wallet.bg).toBe('#F4F5F2');
    expect(wallet.card).toBe('#FFFFFF');
    expect(wallet.hero).toBe('#161616');
    expect(wallet.money).toBe('#6BCB5E');
    expect(wallet.ink).toBe('#111111');
    expect(wallet.inactive).toBe('#8A8D88');
  });

  it('keeps the existing colour token names, now mapped to the wallet values', () => {
    expect(colors.background).toBe(wallet.bg);
    expect(colors.surface).toBe(wallet.card);
    expect(colors.primary).toBe(wallet.hero);
    expect(colors.textPrimary).toBe(wallet.ink);
    expect(colors.textOnPrimary).toBe('#FFFFFF');
  });

  it('exports Poppins font families and the size scale', () => {
    expect(fontFamily.regular).toBe('Poppins_400Regular');
    expect(fontFamily.medium).toBe('Poppins_500Medium');
    expect(fontFamily.semibold).toBe('Poppins_600SemiBold');
    expect(typography.hero).toBe(32);
    expect(typography.body).toBe(16);
    expect(typography.family).toBe(fontFamily);
  });

  it('exports radii and spacing', () => {
    expect(radius.lg).toBe(20);
    expect(radius.md).toBe(16);
    expect(spacing.lg).toBe(16);
  });
});
