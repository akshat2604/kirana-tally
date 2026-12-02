import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Folder holding `application.yaml`: `KIRAN_CONFIG_DIR` if set, else the first `config/` found
 * walking up from this file (works from `src/` under tsx and from compiled `dist/`).
 */
export function locateConfigDir(
  env: NodeJS.ProcessEnv = process.env,
  fromUrl: string = import.meta.url,
): string {
  const override = env['KIRAN_CONFIG_DIR']?.trim();
  if (override) return override;
  let dir = dirname(fileURLToPath(fromUrl));
  for (;;) {
    const candidate = join(dir, 'config');
    if (existsSync(join(candidate, 'application.yaml'))) return candidate;
    const parent = dirname(dir);
    if (parent === dir) {
      throw new Error(
        `config/application.yaml not found above ${fileURLToPath(fromUrl)} (set KIRAN_CONFIG_DIR to the config folder)`,
      );
    }
    dir = parent;
  }
}
