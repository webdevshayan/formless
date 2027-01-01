import { randomUUID } from 'node:crypto';
import { and, eq, gt, sql } from 'drizzle-orm';
import { getDb } from '@/db/client';
import { rateLimitHits, submissions } from '@/db/schema';
import { nowSeconds } from '@/lib/auth/store';

/**
 * DB-backed sliding windows, exact across serverless instances (ADR-002),
 * unlike the in-memory auth limiter.
 *
 * QA fix (HIGH): the submit limiter used to READ a count, CHECK it, and only
 * then WRITE the submission — a TOCTOU race. With ~1.7s of submit latency a
 * parallel burst all read the same stale count, so the 10/min limiter never
 * fired (35+ prod submits, zero 429s). Now the hit is recorded FIRST by a
 * single conditional statement — `INSERT ... SELECT ... WHERE count < limit`
 * — which is atomic in SQLite/libSQL (one statement = one write lock). The
 * 11th concurrent request observes the 10 already-committed hits inside its
 * own statement and inserts nothing; `rowsAffected = 0` → 429.
 */

/**
 * Records one rate-limit hit for (formId, ipHash) atomically.
 * Returns true when the hit is admitted (window count was below the limit),
 * false when the caller must reject with 429. Rejected requests consume no
 * hit: their INSERT matches no rows.
 */
export async function recordRateLimitHit(
  formId: string,
  ipHashValue: string,
  limit: number,
  windowSeconds: number,
): Promise<boolean> {
  const since = nowSeconds() - windowSeconds;
  const result = await getDb().run(sql`
    INSERT INTO rate_limit_hits (id, form_id, ip_hash, created_at)
    SELECT ${randomUUID()}, ${formId}, ${ipHashValue}, ${nowSeconds()}
    WHERE (
      SELECT count(*)
      FROM rate_limit_hits
      WHERE form_id = ${formId}
        AND ip_hash = ${ipHashValue}
        AND created_at > ${since}
    ) < ${limit}
  `);
  return Number(result.rowsAffected) > 0;
}

/**
 * Velocity heuristic input (ADR-002 step 6): accepted submissions by
 * (form, ip) in the last windowSeconds. Reads the submissions table, not the
 * hit table — it scores real traffic, not rejected attempts.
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
