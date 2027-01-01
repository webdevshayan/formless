import { sql } from 'drizzle-orm';
import { getDb } from '@/db/client';
import { forms } from '@/db/schema';

/**
 * Quota (D4): plan_tier metadata only; free tier = 50 submissions/month per
 * form via a simple counter. Lazy monthly reset (Q-T1): the first submit in a
 * new YYYY-MM period zeroes the counter before incrementing.
 *
 * QA fix (HIGH): the increment used to be a blind UPDATE after a stale read
 * (step 4 read quota_used, then step 7 incremented unconditionally), so a
 * parallel burst could all pass the check and drive the counter to 51+.
 * reserveQuota() now performs ONE conditional UPDATE — the guard
 * `(CASE WHEN quota_period = current THEN quota_used ELSE 0 END) < limit` is
 * evaluated atomically with the increment under SQLite's write lock. A burst
 * admits exactly `limit - used` requests; the losers get rowsAffected = 0 →
 * 429 QUOTA_EXCEEDED. Requests that fail between reservation and storage give
 * their reservation back via releaseQuota(), so quota is only consumed by
 * accepted submissions (Q-T1 unchanged).
 */

export const FREE_MONTHLY_LIMIT = 50;

export function currentPeriod(): string {
  return new Date().toISOString().slice(0, 7); // YYYY-MM, UTC
}

export interface QuotaView {
  used: number;
  limit: number;
  period: string;
}

export function effectiveQuota(row: { quotaUsed: number; quotaPeriod: string }): QuotaView {
  const period = currentPeriod();
  const used = row.quotaPeriod === period ? row.quotaUsed : 0;
  return { used, limit: FREE_MONTHLY_LIMIT, period };
}

/**
 * Atomically increments the form's quota counter — but only when the current
 * period's usage is still below FREE_MONTHLY_LIMIT. Returns true when the
 * increment landed (the request may proceed), false when the caller must
 * reject with 429 QUOTA_EXCEEDED.
 */
export async function reserveQuota(formId: string): Promise<boolean> {
  const period = currentPeriod();
  const result = await getDb()
    .update(forms)
    .set({
      quotaPeriod: period,
      quotaUsed: sql`(CASE WHEN ${forms.quotaPeriod} = ${period} THEN ${forms.quotaUsed} ELSE 0 END) + 1`,
    })
    .where(
      sql`${forms.id} = ${formId}
        AND (CASE WHEN ${forms.quotaPeriod} = ${period} THEN ${forms.quotaUsed} ELSE 0 END) < ${FREE_MONTHLY_LIMIT}`,
    );
  return Number(result.rowsAffected) > 0;
}

/**
 * Gives back a reservation made by reserveQuota() when the request fails
 * after reserving but before storing (e.g. validation → 400). Best-effort:
 * never drives the counter negative, never throws into the error path.
 */
export async function releaseQuota(formId: string): Promise<void> {
  try {
    await getDb()
      .update(forms)
      .set({ quotaUsed: sql`max(${forms.quotaUsed} - 1, 0)` })
      .where(sql`${forms.id} = ${formId}`);
  } catch (e) {
    console.error('[quota] release failed (counter may be 1 higher than actual):', e);
  }
}
