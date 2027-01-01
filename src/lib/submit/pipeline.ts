import { randomUUID } from 'node:crypto';
import { getDb } from '@/db/client';
import { submissions } from '@/db/schema';
import { nowSeconds } from '@/lib/auth/store';
import { ApiError } from '@/lib/http';
import type { FormField } from '@/lib/forms/schema';
import { ipHash } from '@/lib/iphash';
import { countRecentSubmissions } from '@/lib/ratelimit-db';
import { scoreSubmission, type SpamResult } from '@/lib/spam/scorer';
import { HONEYPOT_FIELD, validateSubmissionData, type DataValidation } from './data';

/**
 * Submit pipeline steps 3–7 (api.md §5): rate limit, quota guard, field
 * validation, spam scoring, storage. The route owns CSRF (2) and dispatch (8).
 */

export const SUBMIT_RATE_LIMIT_PER_MINUTE = 10;
export const SUBMIT_RATE_WINDOW_SECONDS = 60;
export const VELOCITY_WINDOW_SECONDS = 600;

export async function isRateLimited(formId: string, ipHashValue: string): Promise<boolean> {
  const recent = await countRecentSubmissions(formId, ipHashValue, SUBMIT_RATE_WINDOW_SECONDS);
  return recent >= SUBMIT_RATE_LIMIT_PER_MINUTE;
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
