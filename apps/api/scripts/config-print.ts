import { pathToFileURL } from 'node:url';
import { stringify } from 'yaml';
import {
  SECRET_PATHS,
  loadMergedTree,
  type ConfigSource,
} from '../src/platform/config/index.js';

type Tree = Record<string, unknown>;

function isTree(v: unknown): v is Tree {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

function scalar(v: unknown): string {
  return stringify(v, { lineWidth: 0 }).trimEnd().replace(/\n/g, ' ');
}

/**
 * The merged settings tree as YAML-like text, one key per line with its source as a trailing
 * comment. Secret keys print `'***set***'` or `'(unset)'`, never their value.
 */
export function renderConfig(tree: Tree, profile: string, sources: Record<string, ConfigSource>): string {
  const lines: string[] = [`# profile: ${profile}`];
  // Secrets that nobody set are absent from the tree; show them as unset.
  const shown = structuredClone(tree);
  for (const path of SECRET_PATHS) {
    const parts = path.split('.');
    let node = shown;
    for (const part of parts.slice(0, -1)) {
      const next = node[part];
      if (isTree(next)) node = next;
      else {
        const created: Tree = {};
        node[part] = created;
        node = created;
      }
    }
    const last = parts[parts.length - 1] as string;
    if (node[last] === undefined) node[last] = '(unset)';
  }
  const render = (node: Tree, indent: string, prefix: string): void => {
    for (const [k, v] of Object.entries(node)) {
      const path = prefix ? `${prefix}.${k}` : k;
      if (v === '(unset)' && SECRET_PATHS.has(path)) {
        lines.push(`${indent}${k}: '(unset)'`);
      } else if (isTree(v) && !SECRET_PATHS.has(path)) {
        lines.push(`${indent}${k}:`);
        render(v, `${indent}  `, path);
      } else if (SECRET_PATHS.has(path)) {
        lines.push(`${indent}${k}: '***set***'  # ${sources[path] ?? 'base'}`);
      } else {
        lines.push(`${indent}${k}: ${scalar(v)}  # ${sources[path] ?? 'base'}`);
      }
    }
  };
  render(shown, '', '');
  return `${lines.join('\n')}\n`;
}

export function printConfig(args: string[], env?: NodeJS.ProcessEnv): string {
  const i = args.indexOf('--profile');
  const profile = i >= 0 ? args[i + 1] : undefined;
  const { tree, sources, profile: resolved } = loadMergedTree({
    ...(env ? { env } : {}),
    ...(profile ? { profile } : {}),
  });
  return renderConfig(tree, resolved, sources);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.stdout.write(printConfig(process.argv.slice(2)));
}
