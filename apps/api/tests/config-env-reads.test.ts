import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// ADR 0005: every setting comes from the config loader. Only these places may read the environment.
const REPO = fileURLToPath(new URL('../../../', import.meta.url));
// Set by npm, not a setting: these files may mention only INIT_CWD.
const INIT_CWD_ONLY = ['apps/api/scripts/restore-db.ts', 'apps/api/scripts/import-logs.ts'];
const ROOTS = ['apps/api/src', 'apps/api/scripts', 'scripts'];
const ALLOWED = [
  'apps/api/src/platform/config/',
  'scripts/share.mjs', // EXPO_PUBLIC_API_URL passed to Expo
];

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (name === 'node_modules' || name === 'dist') return [];
    return statSync(full).isDirectory() ? walk(full) : [full];
  });
}

describe('environment reads', () => {
  it('only the config loader and the named exceptions read process.env', () => {
    const offenders = ROOTS.flatMap((root) => walk(join(REPO, root)))
      .map((f) => relative(REPO, f))
      .filter((f) => /\.(ts|tsx|mjs|js)$/.test(f) && !ALLOWED.some((a) => f.startsWith(a)) && !INIT_CWD_ONLY.includes(f))
      .filter((f) => /process\.env|\benv\[/.test(readFileSync(join(REPO, f), 'utf8')));
    const initOnly = INIT_CWD_ONLY.filter((f) =>
      readFileSync(join(REPO, f), 'utf8')
        .split('\n')
        .some((line) => /process\.env|\benv\[/.test(line) && !line.includes('INIT_CWD')),
    );
    expect([...offenders, ...initOnly]).toEqual([]);
  });
});
