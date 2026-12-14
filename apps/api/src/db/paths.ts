import { dirname, extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(import.meta.url);
const dir = dirname(here);

/** `.js` when running compiled code from dist/, `.ts` when running sources with tsx. */
export const SOURCE_EXT = extname(here);

export const MIGRATIONS_DIR = join(dir, 'migrations');
export const SEEDS_DIR = join(dir, 'seeds');
