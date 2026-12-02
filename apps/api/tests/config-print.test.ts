import { describe, expect, it } from 'vitest';
import { printConfig } from '../scripts/config-print.js';

describe('config:print', () => {
  it('shows sources and masks secrets', () => {
    const out = printConfig([], { NODE_ENV: 'development', PORT: '5000', GEMINI_API_KEY: 'sk-secret' });
    expect(out).toContain('port: 5000  # env');
    expect(out).toMatch(/apiKey: '\*\*\*set\*\*\*'/);
    expect(out).not.toContain('sk-secret');
    expect(out).toMatch(/host: .*# base/);
  });

  it('marks unset secrets and does not crash for production without JWT_SECRET', () => {
    const out = printConfig(['--profile', 'production'], {});
    expect(out).toContain('# profile: production');
    expect(out).toContain("jwtSecret: '(unset)'");
    expect(out).toMatch(/loginPolicy: members-only  # profile/);
  });

  it('never prints a JWT secret value', () => {
    const out = printConfig([], { NODE_ENV: 'development', JWT_SECRET: 'topsecretvalue' });
    expect(out).not.toContain('topsecretvalue');
  });
});
