import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const CLI_NAME = '@koco-co/skills';
export const FALLBACK_VERSION = '0.3.0';

/** Read the CLI version from the package manifest that owns dist/cli.js (fallback to constant). */
export function readCliVersion(): string {
  try {
    const here = dirname(fileURLToPath(import.meta.url));
    const pkgPath = resolve(here, '../../package.json');
    const data = JSON.parse(readFileSync(pkgPath, 'utf8')) as { version?: unknown };
    if (typeof data.version === 'string' && data.version.length > 0) return data.version;
  } catch {
    // fall through to fallback
  }
  return FALLBACK_VERSION;
}

export const CLI_VERSION = readCliVersion();
