import { and, eq, gt, sql } from 'drizzle-orm';
import { getDb } from '@/db/client';
import { submissions } from '@/db/schema';
import { nowSeconds } from '@/lib/auth/store';

/**
 * DB-backed sliding windows over subs_form_ip_idx — exact across serverless
 * instances (ADR-002), unlike the in-memory auth limiter.
 */

export async function countRecentSubmissions(
  formId: string,
  ipHashValue: string,
  windowSeconds: number,
): Promise<number> {
  const since = nowSeconds() - windowSeconds;
  const rows = await getDb()
    .select({ n: sql<number>`count(*)` })
    .from(submissions)
    .where(
      and(
        eq(submissions.formId, formId),
        eq(submissions.ipHash, ipHashValue),
        gt(submissions.createdAt, since),
      ),
    );
  return Number(rows[0]?.n ?? 0);
}
