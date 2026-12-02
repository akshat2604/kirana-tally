import { existsSync, mkdirSync, readFileSync, readdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';
import { CONFIG_CASES } from './config-golden/cases.js';

const GOLDEN_DIR = fileURLToPath(new URL('./config-golden/', import.meta.url));
const REPO_ROOT = fileURLToPath(new URL('../../../', import.meta.url)).replace(/\/$/, '');
const UPDATE = process.env['UPDATE_GOLDEN'] === '1';

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([k, v]) => [k, sortKeys(v)]),
    );
  }
  return value;
}

/** Repo-absolute paths become `<repo>/...` so goldens do not depend on the checkout location. */
function normalise(text: string): string {
  return text.split(REPO_ROOT).join('<repo>');
}

function snapshot(env: Record<string, string>): string {
  let result: unknown;
  try {
    result = { config: loadConfig(env as NodeJS.ProcessEnv) };
  } catch (err) {
    result = { error: (err as Error).message };
  }
  return normalise(JSON.stringify(sortKeys(result), null, 2)) + '\n';
}

describe('config golden (ADR 0005 step 1)', () => {
  it('has unique case names', () => {
    const names = CONFIG_CASES.map((c) => c.name);
    expect(new Set(names).size).toBe(names.length);
  });

  if (UPDATE) {
    it('writes goldens', () => {
      mkdirSync(GOLDEN_DIR, { recursive: true });
      const wanted = new Set(CONFIG_CASES.map((c) => `${c.name}.json`));
      for (const f of readdirSync(GOLDEN_DIR)) {
        if (f.endsWith('.json') && !wanted.has(f)) unlinkSync(join(GOLDEN_DIR, f));
      }
      for (const c of CONFIG_CASES) writeFileSync(join(GOLDEN_DIR, `${c.name}.json`), snapshot(c.env));
    });
    return;
  }

  it('has no stale golden files', () => {
    const wanted = new Set(CONFIG_CASES.map((c) => `${c.name}.json`));
    const stale = readdirSync(GOLDEN_DIR).filter((f) => f.endsWith('.json') && !wanted.has(f));
    expect(stale).toEqual([]);
  });

  for (const c of CONFIG_CASES) {
    it(c.name, () => {
      const file = join(GOLDEN_DIR, `${c.name}.json`);
      expect(existsSync(file), `missing golden ${c.name}.json (run UPDATE_GOLDEN=1)`).toBe(true);
      expect(snapshot(c.env)).toBe(readFileSync(file, 'utf8'));
    });
  }
});
