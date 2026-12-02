import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { envFileToLocalYaml, runEnvToLocalYaml } from '../scripts/env-to-local-yaml.js';

const ENV = `# comment
DATABASE_URL=file:../../data/kiran-db
GEMINI_API_KEY="abc"
export ADMIN_PASSWORD='x'
PORT=4100
SEED_DEMO_SHOP=true
VOICE_LOG=off
EMPTY=
FOO=1
`;

describe('envFileToLocalYaml', () => {
  it('maps known keys, strips quotes, ignores comments, reports unknown', () => {
    const r = envFileToLocalYaml(ENV);
    const tree = parse(r.yaml);
    expect(tree.database.url).toBe('file:../../data/kiran-db');
    expect(tree.gemini.apiKey).toBe('abc');
    expect(tree.admin.password).toBe('x');
    expect(tree.server.port).toBe(4100);
    expect(tree.database.seedDemoShop).toBe(true);
    expect(tree.voiceLog.enabled).toBe(false);
    expect(r.unknown).toEqual(['FOO']);
    expect(r.moved).toEqual(
      expect.arrayContaining(['DATABASE_URL', 'GEMINI_API_KEY', 'ADMIN_PASSWORD', 'PORT']),
    );
  });
});

describe('runEnvToLocalYaml', () => {
  it('writes the file, refuses to overwrite, and never prints values', () => {
    const dir = mkdtempSync(join(tmpdir(), 'e2y-'));
    const env = join(dir, '.env');
    const out = join(dir, 'application-local.yaml');
    writeFileSync(env, ENV);
    const lines: string[] = [];
    runEnvToLocalYaml({ env, out }, (l) => lines.push(l));
    expect(existsSync(out)).toBe(true);
    expect(readFileSync(out, 'utf8')).toContain('abc');
    const printed = lines.join('\n');
    expect(printed).toContain('GEMINI_API_KEY');
    expect(printed).not.toContain('abc');
    expect(() => runEnvToLocalYaml({ env, out }, () => {})).toThrow(/exists/);
  });
});
