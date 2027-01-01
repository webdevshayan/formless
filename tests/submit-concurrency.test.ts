import { eq } from 'drizzle-orm';
import type { NextResponse } from 'next/server';
import { beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/db/client';
import { forms } from '@/db/schema';
import { POST as submitRoute } from '@/app/f/[formId]/submit/route';
import { createTestUser, VALID_FIELDS, type TestUser } from './helpers/api';
import { makeRequest, paramsOf } from './helpers/http';
import { countRows, resetTables } from './helpers/db';
import { resetRateLimitsForTests } from '@/lib/ratelimit';
import { issueCsrfToken } from '@/lib/csrf';

/**
 * Concurrency gates for the QA HIGH findings:
 *  - the per-IP 10/min limiter used read-count-then-check-then-write, so a
 *    parallel burst all read the same stale count and NO request was ever
 *    429'd (verified live in prod: 35+ submits, zero 429s);
 *  - the quota counter could be driven past 50 the same way.
 * Both are now enforced inside a single atomic statement (hit recorded first;
 * conditional quota UPDATE). These tests fire REAL parallel submits through
 * the route handler on the shared file DB and assert the exact allowed
 * boundary — the old pattern cannot satisfy them.
 */

let user: TestUser;
let formId: string;

const FORM_PAYLOAD = { name: 'Concurrency Form', fields: VALID_FIELDS, config: {} };

beforeEach(async () => {
  await resetTables();
  resetRateLimitsForTests();
  user = await createTestUser('concurrency-owner@example.com');
  const { POST: createForm } = await import('@/app/api/forms/route');
  const created = await createForm(
    makeRequest('/api/forms', {
      method: 'POST',
      body: FORM_PAYLOAD,
      cookies: user.cookies,
    }),
  );
  formId = ((await created.json()).form as { id: string }).id;
});

function burst(n: number, ip: string): Promise<NextResponse[]> {
  return Promise.all(
    Array.from({ length: n }, (_, i) =>
      submitRoute(
        makeRequest(`/f/${formId}/submit`, {
          method: 'POST',
          body: { data: { name: `p${i}`, message: 'parallel burst' } },
          headers: { 'x-csrf-token': issueCsrfToken(formId), 'x-forwarded-for': ip },
        }),
        paramsOf({ formId }),
      ),
    ),
  );
}

describe('QA concurrency — rate limiter fires under parallelism', () => {
  it('15 parallel submits (same form + ip) → EXACTLY 10 × 202, 5 × 429 RATE_LIMITED', async () => {
    const responses = await burst(15, '198.51.100.77');
    const accepted = responses.filter((r) => r.status === 202);
    const limited = responses.filter((r) => r.status === 429);
    expect(accepted.length).toBe(10);
    expect(limited.length).toBe(5);
    for (const r of limited) {
      expect((await r.json() as { code: string }).code).toBe('RATE_LIMITED');
    }
    // exactly the allowed hits were recorded — rejected requests consume none
    expect(await countRows('rate_limit_hits')).toBe(10);
    expect(await countRows('submissions')).toBe(10);
    const row = (await getDb().select().from(forms).where(eq(forms.id, formId)))[0];
    expect(row.quotaUsed).toBe(10);
  });
});

describe('QA concurrency — quota boundary is atomic', () => {
  it('quota at 45 + 10 parallel submits → EXACTLY 5 × 202, 5 × 429 QUOTA_EXCEEDED; counter lands on 50, never 51+', async () => {
    await getDb()
      .update(forms)
      .set({ quotaUsed: 45, quotaPeriod: new Date().toISOString().slice(0, 7) });
    const responses = await burst(10, '198.51.100.88');
    const accepted = responses.filter((r) => r.status === 202);
    const overQuota = responses.filter((r) => r.status === 429);
    expect(accepted.length).toBe(5);
    expect(overQuota.length).toBe(5);
    for (const r of overQuota) {
      expect((await r.json() as { code: string }).code).toBe('QUOTA_EXCEEDED');
    }
    const row = (await getDb().select().from(forms).where(eq(forms.id, formId)))[0];
    expect(row.quotaUsed).toBe(50);
    expect(await countRows('submissions')).toBe(5);
  });

  it('a request that fails after reserving (validation → 400) gives the reservation back', async () => {
    const res = await submitRoute(
      makeRequest(`/f/${formId}/submit`, {
        method: 'POST',
        body: { data: { name: 'Ada' } }, // message (required) missing → 400
        headers: { 'x-csrf-token': issueCsrfToken(formId), 'x-forwarded-for': '198.51.100.90' },
      }),
      paramsOf({ formId }),
    );
    expect(res.status).toBe(400);
    const row = (await getDb().select().from(forms).where(eq(forms.id, formId)))[0];
    expect(row.quotaUsed).toBe(0);
    expect(await countRows('submissions')).toBe(0);
  });
});
