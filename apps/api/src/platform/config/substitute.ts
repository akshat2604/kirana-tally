/** `${NAME}` / `${NAME:default}` placeholders in config files (ADR 0005). */

const PLACEHOLDER = /\$\{([A-Za-z0-9_]+)(?::([^}]*))?\}/g;

function cleanEnv(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

/**
 * Replaces placeholders in every string. A string whose placeholder has no value and no default,
 * or that ends up empty, is removed from its object, so "unset" is an absent key, never "" and
 * never the literal `${NAME}`. Empty or whitespace-only variables count as unset. `null` values are
 * dropped too. Arrays are substituted element by element.
 */
export function substitutePlaceholders(tree: unknown, env: NodeJS.ProcessEnv): unknown {
  const REMOVE = Symbol('remove');

  const walk = (node: unknown): unknown => {
    if (typeof node === 'string') {
      let missing = false;
      const out = node.replace(PLACEHOLDER, (_m, name: string, dflt: string | undefined) => {
        const value = cleanEnv(env[name]);
        if (value !== undefined) return value;
        if (dflt !== undefined) return dflt;
        missing = true;
        return '';
      });
      if (missing || out.trim() === '') return REMOVE;
      return out;
    }
    if (Array.isArray(node)) return node.map(walk).filter((v) => v !== REMOVE);
    if (node && typeof node === 'object') {
      const result: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(node as Record<string, unknown>)) {
        if (value === null || value === undefined) continue;
        const next = walk(value);
        if (next !== REMOVE) result[key] = next;
      }
      return result;
    }
    return node;
  };

  const out = walk(tree);
  return out === REMOVE ? {} : out;
}
