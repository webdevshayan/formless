import { sql } from 'drizzle-orm';
import { getDb } from './client';

/** E-T6: /health reports db:'up' only when this actually round-trips. */
export async function pingDb(): Promise<void> {
  await getDb().get(sql`SELECT 1 AS ok`);
}
