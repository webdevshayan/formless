import { randomUUID } from 'node:crypto';
import { getDb } from '@/db/client';
import { submissions } from '@/db/schema';
import { nowSeconds } from '@/lib/auth/store';
import { ApiError } from '@/lib/http';
import type { FormField } from '@/lib/forms/schema';
import { ipHash } from '@/lib/iphash';
import { countRecentSubmissions, recordRateLimitHit } from '@/lib/ratelimit-db';
import { scoreSubmission, type SpamResult } from '@/lib/spam/scorer';
import { HONEYPOT_FIELD, type DataValidation } from './data';

/**
 * Submit pipeline steps 3–7 (api.md §5): rate limit, quota guard, field
 * validation, spam scoring, storage. The route owns CSRF (2) and dispatch (8).
 */

export const SUBMIT_RATE_LIMIT_PER_MINUTE = 10;
export const SUBMIT_RATE_WINDOW_SECONDS = 60;
export const VELOCITY_WINDOW_SECONDS = 600;

/**
 * Step 3 — records the rate-limit hit atomically (INSERT-first, then the
 * window count is enforced inside the same statement, see ratelimit-db.ts)
 * and throws 429 when the hit is not admitted. Replaces the old
 * read-count-then-check-then-write race that never fired under latency.
 */
export async function enforceSubmitRateLimit(formId: string, ipHashValue: string): Promise<void> {
  const admitted = await recordRateLimitHit(
    formId,
    ipHashValue,
    SUBMIT_RATE_LIMIT_PER_MINUTE,
    SUBMIT_RATE_WINDOW_SECONDS,
  );
  if (!admitted) {
    throw new ApiError(429, 'RATE_LIMITED', 'Too many submissions. Try again shortly.', SUBMIT_RATE_WINDOW_SECONDS);
  }
}

export function validateOrThrow(validation: DataValidation): Record<string, string> {
  if (!validation.ok) throw new ApiError(400, 'VALIDATION_ERROR', validation.message);
  return validation.values;
}

export async function scoreWithVelocity(
  formId: string,
  ipHashValue: string,
  honeypotValue: string,
  values: Record<string, string>,
  fields: FormField[],
): Promise<SpamResult> {
  const velocityCount = await countRecentSubmissions(formId, ipHashValue, VELOCITY_WINDOW_SECONDS);
  return scoreSubmission({
    honeypotValue,
    texts: fields.map((f) => values[f.id] ?? ''),
    velocityCount10Min: velocityCount,
  });
}

export async function storeSubmission(
  formId: string,
  values: Record<string, string>,
  ipHashValue: string,
  spam: SpamResult,
): Promise<string> {
  const id = randomUUID();
  await getDb().insert(submissions).values({
    id,
    formId,
    dataJson: JSON.stringify(values),
    ipHash: ipHashValue,
    spamScore: spam.score,
    spamFlags: JSON.stringify(spam.flags),
    createdAt: nowSeconds(),
    notifiedAt: null,
  });
  return id;
}

export { HONEYPOT_FIELD, ipHash };
