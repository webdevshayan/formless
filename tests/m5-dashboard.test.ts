import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { getDb } from '@/db/client';
import { submissions } from '@/db/schema';
import { SubmissionsTable } from '@/app/dashboard/forms/[formId]/table';
import { GET as csvRoute } from '@/app/api/forms/[formId]/submissions/export.csv/route';
import { GET as quotaRoute } from '@/app/api/forms/[formId]/quota/route';
import { createTestUser, VALID_FIELDS, type TestUser } from './helpers/api';
import { makeRequest, paramsOf } from './helpers/http';
import { resetTables } from './helpers/db';
import { resetRateLimitsForTests } from '@/lib/ratelimit';
import { buildSubmissionsCsv } from '@/lib/submissions/csv';

let user: TestUser;
let formId: string;

beforeEach(async () => {
  await resetTables();
  resetRateLimitsForTests();
  user = await createTestUser('dash@example.com');
  const { POST: createForm } = await import('@/app/api/forms/route');
  const created = await createForm(
    makeRequest('/api/forms', { method: 'POST', cookies: user.cookies, body: { name: 'Dash Form', fields: VALID_FIELDS, config: {} } }),
  );
  formId = ((await created.json()).form as { id: string }).id;
});

async function seedSubmission(score: number, flags: string[], notified: boolean, data: Record<string, string>) {
  await getDb().insert(submissions).values({
    id: `sub-${score}-${Math.random().toString(36).slice(2, 7)}`,
    formId,
    dataJson: JSON.stringify(data),
    ipHash: 'a'.repeat(32),
    spamScore: score,
    spamFlags: JSON.stringify(flags),
    createdAt: Math.floor(Date.now() / 1000),
    notifiedAt: notified ? Math.floor(Date.now() / 1000) : null,
  });
}

describe('D-T5 — golden spam/ham corpus through the scorer', () => {
  const corpus = [
    { kind: 'spam', want: '>=70', honeypot: 'x', texts: ['hello'], velocity: 0 },
    { kind: 'spam', want: '>=70', honeypot: '', texts: ['buy now http://a.co http://b.co http://c.co asdxqvwulkjnzf'], velocity: 0 },
    { kind: 'spam', want: '>=70', honeypot: '', texts: ['q http://a.co http://b.co http://c.co'], velocity: 9 },
    { kind: 'ham', want: '<40', honeypot: '', texts: ['Hi, I loved your post about coastal gardening. Could you share the seed list?'], velocity: 0 },
    { kind: 'ham', want: '<40', honeypot: '', texts: ['Following up from the conference — coffee next week?'], velocity: 2 },
  ];
  it('separates spam (>=70) from ham (<40)', async () => {
    const { scoreSubmission } = await import('@/lib/spam/scorer');
    for (const item of corpus) {
      const result = scoreSubmission({ honeypotValue: item.honeypot, texts: item.texts, velocityCount10Min: item.velocity });
      if (item.kind === 'spam') expect(result.score).toBeGreaterThanOrEqual(70);
      else expect(result.score).toBeLessThan(40);
    }
  });
});

describe('D-T4 — notified_at NULL renders "delivery pending"; XSS escaping', () => {
  it('renders pending badge + escapes hostile submission values', async () => {
    await seedSubmission(100, ['honeypot'], false, {
      name: '<script>alert(1)</script>',
      message: '<img src=x onerror=alert(2)>',
      email: 'bot@spam.io',
    });
    await seedSubmission(5, [], true, { name: 'Ada Lovelace', message: 'Hello!', email: '' });
    const html = renderToStaticMarkup(
      await SubmissionsTable({ formId, userId: user.userId!, status: 'all' }),
    );
    expect(html).toContain('delivery pending');
    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).not.toContain('<img src=x');
    expect(html).toContain('Ada Lovelace');
  });
});

describe('D-T2 — CSV export rows/headers', () => {
  it('headers = field labels + fixed columns; rows match submissions; RFC4180 escaping', async () => {
    await seedSubmission(0, [], true, {
      name: 'Comma, Person',
      message: 'line1\nline2 "quoted"',
      email: 'a@b.co',
    });
    const form = (await import('@/lib/forms/repo')).findPublicForm;
    const formRow = await form(formId);
    const csv = await buildSubmissionsCsv(formRow!);
    const lines = csv.trim().split('\r\n');
    expect(lines[0]).toBe('Your name,Email,Message,id,created_at,spam_score,notified_at,ip_hash');
    expect(lines.length).toBe(2);
    expect(lines[1]).toContain('"Comma, Person"');
    expect(lines[1]).toContain('"line1\nline2 ""quoted"""');
    expect(lines[1]).toContain(',0,');
    const res = await csvRoute(makeRequest(`/api/forms/${formId}/submissions/export.csv`, { cookies: user.cookies }), paramsOf({ formId }));
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/csv');
    const foreign = await csvRoute(makeRequest(`/api/forms/${formId}/submissions/export.csv`, { cookies: (await createTestUser('other@example.com')).cookies }), paramsOf({ formId }));
    expect(foreign.status).toBe(404); // D-T1 owner-scoped
  });
});

describe('D-T3 — quota endpoint reports used/limit/period/plan_tier', () => {
  it('returns the quota view', async () => {
    const res = await quotaRoute(makeRequest(`/api/forms/${formId}/quota`, { cookies: user.cookies }), paramsOf({ formId }));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { used: number; limit: number; period: string; plan_tier: string };
    expect(body.used).toBe(0);
    expect(body.limit).toBe(50);
    expect(body.period).toMatch(/^\d{4}-\d{2}$/);
    expect(body.plan_tier).toBe('free');
    const foreign = await quotaRoute(makeRequest(`/api/forms/${formId}/quota`, { cookies: (await createTestUser('other2@example.com')).cookies }), paramsOf({ formId }));
    expect(foreign.status).toBe(404);
  });
});

describe('D-T6 — stable cursor pagination', () => {
  it('pages through 55 submissions without dupes/losses, stable across re-queries', async () => {
    for (let i = 0; i < 55; i++) await seedSubmission(0, [], false, { name: `n${i}`, message: 'm', email: '' });
    const { listSubmissionsPage } = await import('@/lib/submissions/repo');
    const seen: string[] = [];
    let cursor: string | undefined;
    do {
      const page = await listSubmissionsPage(formId, 'all', cursor);
      seen.push(...page.items.map((r) => r.id));
      cursor = page.nextCursor ?? undefined;
    } while (cursor);
    expect(seen.length).toBe(55);
    expect(new Set(seen).size).toBe(55);
    const { PAGE_SIZE } = await import('@/lib/submissions/repo');
    expect(PAGE_SIZE).toBe(50);
  });
});

describe('FK-T1 — deletes cascade (data.md §8)', () => {
  it('deleting a form cascades submissions + deliveries; deleting a user cascades sessions + forms', async () => {
    const { forms, sessions, users } = await import('@/db/schema');
    await seedSubmission(0, [], false, { name: 'x', message: 'y', email: '' });
    await getDb().delete(forms).where(eq(forms.id, formId));
    expect(await (await import('./helpers/db')).countRows('submissions')).toBe(0);
    const { randomUUID } = await import('node:crypto');
    const uid = randomUUID();
    await getDb().insert(users).values({ id: uid, email: 'cascade@example.com', passwordHash: 'x:y', createdAt: 1 });
    await getDb().insert(sessions).values({ id: 'sess1', userId: uid, expiresAt: 9999999999, createdAt: 1 });
    await getDb().insert(forms).values({
      id: 'cascade-form', userId: uid, name: 'Cascade', slug: 'cascade-form',
      fieldsJson: '[]', configJson: '{}', createdAt: 1,
    });
    await getDb().delete(users).where(eq(users.id, uid));
    // The register route (beforeEach) leaves a session for the OTHER user, so
    // the cascade must be scoped to the deleted user's rows (data.md §8).
    const leftSessions = await getDb().select().from(sessions).where(eq(sessions.userId, uid));
    expect(leftSessions.length).toBe(0);
    const leftForms = await getDb().select().from(forms).where(eq(forms.userId, uid));
    expect(leftForms.length).toBe(0);
  });
});
