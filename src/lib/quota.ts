import { eq, sql } from 'drizzle-orm';
import { getDb } from '@/db/client';
import { forms } from '@/db/schema';

/**
 * Quota (D4): plan_tier metadata only; free tier = 50 submissions/month per
 * form via a simple counter. Lazy monthly reset (Q-T1): the first submit in a
 * new YYYY-MM period zeroes the counter before incrementing.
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

export async function incrementQuota(formId: string): Promise<void> {
  const period = currentPeriod();
  await getDb()
    .update(forms)
    .set({
      quotaPeriod: period,
      quotaUsed: sql`(CASE WHEN ${forms.quotaPeriod} = ${period} THEN ${forms.quotaUsed} ELSE 0 END) + 1`,
    })
    .where(eq(forms.id, formId));
}
