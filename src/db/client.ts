import { createClient } from '@libsql/client';
import { drizzle, type LibSQLDatabase } from 'drizzle-orm/libsql';
import { getEnv } from '@/lib/env';
import * as schema from './schema';

export type Db = LibSQLDatabase<typeof schema>;

let cached: Db | undefined;

/**
 * Lazily-created Turso/libSQL client (plan.md §1). Lazy so `next build` can
 * bundle routes without executing env validation at build time; validation
 * happens on first use and at boot via instrumentation.
 */
export function getDb(): Db {
  if (!cached) {
    const env = getEnv();
    const client = createClient({
      url: env.databaseUrl,
      authToken: env.databaseAuthToken,
    });
    cached = drizzle(client, { schema });
  }
  return cached;
}

/** Test-only: drop the memoized client so a new DATABASE_URL takes effect. */
export function resetDbForTests(): void {
  cached = undefined;
}
