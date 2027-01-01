import { resolve } from 'node:path';

/** Shared test artifact paths — single source of truth for setup + global-setup. */
export const TMP_DIR = resolve(import.meta.dirname, '../.tmp');
export const TEST_DB_PATH = resolve(TMP_DIR, 'formless-test.db');
export const TEST_DB_URL = `file:${TEST_DB_PATH}`;

/** Fixed 64-hex test key (32 bytes) — deterministic across test runs. */
export const TEST_ENCRYPTION_KEY = '11'.repeat(32);
