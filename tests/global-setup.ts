import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { createClient } from '@libsql/client';
import { applyForward, loadMigrations } from './helpers/migrate';
import { TEST_DB_URL, TMP_DIR } from './paths';

/**
 * Runs before all workers: rebuild the shared scratch test DB from the
 * checked-in migrations so every test starts from the real schema.
 */
export default async function globalSetup(): Promise<void> {
  mkdirSync(TMP_DIR, { recursive: true });
  // Must mirror tests/setup.ts: tests always run against this scratch file DB.
  process.env.DATABASE_URL = TEST_DB_URL;
  const path = TEST_DB_URL.slice('file:'.length);
  for (const suffix of ['', '-journal']) {
    if (existsSync(path + suffix)) rmSync(path + suffix);
  }
  const client = createClient({ url: TEST_DB_URL });
  await applyForward(client, loadMigrations('drizzle'));
  client.close();
}
