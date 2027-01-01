import { sql } from 'drizzle-orm';
import { getDb } from '@/db/client';

/** Deletes all rows in FK-safe order — shared fixture reset between tests. */
export async function resetTables(): Promise<void> {
  const db = getDb();
  for (const table of [
    'rate_limit_hits',
    'notification_deliveries',
    'submissions',
    'sessions',
    'forms',
    'users',
  ]) {
    await db.run(sql.raw(`DELETE FROM ${table}`));
  }
}

export async function countRows(table: string): Promise<number> {
  const res = await getDb().run(sql.raw(`SELECT COUNT(*) AS n FROM ${table}`));
  return Number(res.rows[0]?.n ?? 0);
}
