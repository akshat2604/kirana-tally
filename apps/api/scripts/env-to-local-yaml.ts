// One-off helper: npm run config:from-env [-- --env <path> --out <path>]
// Reads an old .env and writes config/application-local.yaml (git-ignored). Refuses to overwrite.
// Prints key names only, never values.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stringify } from 'yaml';
import { ENV_MAP, type EnvMapEntry } from '../src/platform/config/envMap.js';

export interface EnvToYamlResult {
  yaml: string;
  moved: string[];
  unknown: string[];
}

function unquote(raw: string): string {
  const t = raw.trim();
  if (t.length >= 2 && (t[0] === '"' || t[0] === "'") && t.endsWith(t[0]!)) return t.slice(1, -1);
  return t;
}

function convert(entry: EnvMapEntry, text: string): string | number | boolean | undefined {
  switch (entry.kind) {
    case 'int':
    case 'number': {
      const n = Number(text);
      return Number.isFinite(n) && n > 0 ? n : undefined;
    }
    case 'lower':
      return text.toLowerCase();
    case 'seed':
      return text === 'true' || text === '1';
    case 'offFlag':
      return text.toLowerCase() === 'off' ? false : undefined;
    default:
      return text;
  }
}

function setPath(tree: Record<string, unknown>, path: string, value: unknown): void {
  const parts = path.split('.');
  let node = tree;
  for (const p of parts.slice(0, -1)) {
    const next = node[p];
    if (!next || typeof next !== 'object') node[p] = {};
    node = node[p] as Record<string, unknown>;
  }
  node[parts[parts.length - 1]!] = value;
}

export function envFileToLocalYaml(envText: string): EnvToYamlResult {
  const tree: Record<string, unknown> = {};
  const moved: string[] = [];
  const unknown: string[] = [];
  for (const rawLine of envText.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const m = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$/.exec(line);
    if (!m) continue;
    const name = m[1]!;
    const text = unquote(m[2]!);
    if (!text) continue;
    const entry = ENV_MAP.find((e) => e.env === name);
    if (!entry) {
      unknown.push(name);
      continue;
    }
    const value = convert(entry, text);
    if (value === undefined) {
      unknown.push(name);
      continue;
    }
    setPath(tree, entry.path, value);
    moved.push(name);
  }
  const header = '# Moved from .env by npm run config:from-env. Git-ignored; holds real secrets. Never read in production.\n';
  return { yaml: header + stringify(tree), moved, unknown };
}

export function runEnvToLocalYaml(
  opts: { env: string; out: string },
  log: (line: string) => void = console.log,
): EnvToYamlResult {
  if (existsSync(opts.out)) throw new Error(`${opts.out} exists; not overwriting it.`);
  if (!existsSync(opts.env)) throw new Error(`${opts.env} not found.`);
  const result = envFileToLocalYaml(readFileSync(opts.env, 'utf8'));
  mkdirSync(dirname(opts.out), { recursive: true });
  writeFileSync(opts.out, result.yaml, { mode: 0o600 });
  log(`Wrote ${opts.out}`);
  log(`Moved: ${result.moved.join(', ') || '(none)'}`);
  if (result.unknown.length) log(`Not moved (unknown or unusable): ${result.unknown.join(', ')}`);
  return result;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const args = process.argv.slice(2);
  const opt = (flag: string, fallback: string): string => {
    const i = args.indexOf(flag);
    return i >= 0 && args[i + 1] ? resolve(args[i + 1]!) : fallback;
  };
  const root = process.cwd();
  try {
    runEnvToLocalYaml({
      env: opt('--env', resolve(root, '.env')),
      out: opt('--out', resolve(root, 'config/application-local.yaml')),
    });
  } catch (e) {
    console.error((e as Error).message);
    process.exit(1);
  }
}
