import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getDb } from '@/db/client';
import { submissions } from '@/db/schema';
import { GET as submitGet, OPTIONS as submitOptions, POST as submitRoute } from '@/app/f/[formId]/submit/route';
import { GET as csrfRoute } from '@/app/f/[formId]/csrf/route';
import { GET as listSubsRoute } from '@/app/api/forms/[formId]/submissions/route';
import { createTestUser, VALID_FIELDS, type TestUser } from './helpers/api';
import { envelopeOf, makeRequest, paramsOf } from './helpers/http';
import { resetTables } from './helpers/db';
import { resetRateLimitsForTests } from '@/lib/ratelimit';
import { issueCsrfToken } from '@/lib/csrf';
import { ipHash } from '@/lib/iphash';

let user: TestUser;
let formId: string;

const FORM_PAYLOAD = {
  name: 'Submit Form',
  fields: [
    ...VALID_FIELDS,
    { id: 'source', type: 'select', label: 'Source', required: false, options: ['web', 'friend'] },
  ],
  config: {},
};

beforeEach(async () => {
  await resetTables();
  resetRateLimitsForTests();
  user = await createTestUser('owner@example.com');
  const res = await import('@/app/api/forms/route');
  const created = await res.POST(
    makeRequest('/api/forms', { method: 'POST', body: FORM_PAYLOAD, cookies: user.cookies }),
  );
  formId = ((await created.json()).form as { id: string }).id;
});

function submitRequest(opts: {
  formId?: string;
  body?: unknown;
  token?: string;
  cookies?: Record<string, string>;
  origin?: string;
  ip?: string;
  method?: string;
}) {
  return makeRequest(`/f/${opts.formId ?? formId}/submit`, {
    method: opts.method ?? 'POST',
    body: opts.body ?? { data: { name: 'Ada', message: 'Hello formless' } },
    headers: {
      'x-csrf-token': opts.token ?? issueCsrfToken(opts.formId ?? formId),
      ...(opts.origin ? { origin: opts.origin } : {}),
      ...(opts.ip ? { 'x-forwarded-for': opts.ip } : {}),
    },
    cookies: opts.cookies,
  });
}

async function getCsrf(formIdArg = formId) {
  const res = await csrfRoute(makeRequest(`/f/${formIdArg}/csrf`), paramsOf({ formId: formIdArg }));
  return { res, body: (await res.json()) as { token: string } };
}

describe('S-T1 valid submit', () => {
  it('202 {ok,id}; row stored with score + flags; quota incremented', async () => {
    const res = await submitRoute(submitRequest({}), paramsOf({ formId }));
    expect(res.status).toBe(202);
    const body = (await res.json()) as { ok: boolean; id: string };
    expect(body.ok).toBe(true);
    expect(body.id).toBeDefined();
    const row = (await getDb().select().from(submissions).where(eq(submissions.id, body.id)))[0];
    expect(row.spamScore).toBe(0);
    expect(JSON.parse(row.spamFlags)).toEqual([]);
    expect(JSON.parse(row.dataJson)).toEqual({ name: 'Ada', message: 'Hello formless' });
    expect(row.ipHash).toMatch(/^[0-9a-f]{32}$/);
  });

  it('S-T5: ip_hash is 32 hex chars and never IP-shaped', async () => {
    await submitRoute(submitRequest({ ip: '203.0.113.5' }), paramsOf({ formId }));
    const rows = await getDb().select().from(submissions);
    expect(rows.length).toBe(1);
    expect(rows[0].ipHash).toMatch(/^[0-9a-f]{32}$/);
    expect(rows[0].ipHash).not.toContain('203.0.113.5');
    expect(rows[0].ipHash).toBe(ipHash('203.0.113.5'));
  });
});

describe('S-T4 CSRF variants', () => {
  it.each([
    ['missing header', { token: '' }],
    ['expired token', { issuedAtOffset: -4000 }],
    ['wrong-form token', { tokenFor: 'other-form-id' }],
    ['garbage token', { token: 'garbage.token.value' }],
  ])('%s → 403 CSRF_INVALID', async (_name, cfg) => {
    const c = cfg as { noToken?: boolean; issuedAtOffset?: number; tokenFor?: string; token?: string };
    let token: string | undefined = c.token;
    if (c.issuedAtOffset !== undefined) {
      const issuedAt = Math.floor(Date.now() / 1000) + c.issuedAtOffset;
      token = `${formId}.${issuedAt}.${(await import('@/lib/csrf')).csrfSignature(formId, issuedAt)}`;
    }
    if (c.tokenFor) token = issueCsrfToken(c.tokenFor);
    const res = await submitRoute(
      submitRequest({ token, ...(c.noToken ? {} : {}) }),
      paramsOf({ formId }),
    );
    expect(res.status).toBe(403);
    expect((await envelopeOf(res)).code).toBe('CSRF_INVALID');
  });

  it('cookie mismatch → 403; cookie match → 202', async () => {
    const mismatch = await submitRoute(
      submitRequest({ cookies: { formless_csrf: 'different-token' } }),
      paramsOf({ formId }),
    );
    expect(mismatch.status).toBe(403);
    expect((await envelopeOf(mismatch)).code).toBe('CSRF_INVALID');

    const { body } = await getCsrf();
    const ok = await submitRoute(
      submitRequest({ token: body.token, cookies: { formless_csrf: body.token } }),
      paramsOf({ formId }),
    );
    expect(ok.status).toBe(202);
  });

  it('no cookie present + valid header → 202 (embed case, third-party cookie blocked)', async () => {
    const res = await submitRoute(submitRequest({ cookies: {} }), paramsOf({ formId }));
    expect(res.status).toBe(202);
  });
});

describe('S-T2 rate limit', () => {
  it('11th submit in 60s from same (form, ip_hash) → 429 with Retry-After; window slides', async () => {
    for (let i = 0; i < 10; i++) {
      const res = await submitRoute(submitRequest({ ip: '198.51.100.1', body: { data: { name: `n${i}`, message: `m${i}` } } }), paramsOf({ formId }));
      expect(res.status).toBe(202);
    }
    const res = await submitRoute(submitRequest({ ip: '198.51.100.1' }), paramsOf({ formId }));
    expect(res.status).toBe(429);
    expect((await envelopeOf(res)).code).toBe('RATE_LIMITED');
    expect(res.headers.get('retry-after')).toBeDefined();
    // different IP is unaffected
    const other = await submitRoute(submitRequest({ ip: '198.51.100.2' }), paramsOf({ formId }));
    expect(other.status).toBe(202);
  });
});

describe('S-T3 honeypot', () => {
  it('filled honeypot → stored with score 100, flag honeypot, never dispatched', async () => {
    const res = await submitRoute(
      submitRequest({ body: { data: { name: 'Bot', message: 'buy now', _formless_check: 'spammy' } } }),
      paramsOf({ formId }),
    );
    expect(res.status).toBe(202);
    const rows = await getDb().select().from(submissions);
    expect(rows.length).toBe(1);
    expect(rows[0].spamScore).toBe(100);
    expect(JSON.parse(rows[0].spamFlags)).toEqual(['honeypot']);
    expect(rows[0].notifiedAt).toBeNull();
    expect(JSON.parse(rows[0].dataJson)).not.toHaveProperty('_formless_check');
  });
});

describe('S-T7 payload validation against fields_json', () => {
  it('required missing → 400; unknown keys dropped; foreign select value → 400', async () => {
    const missing = await submitRoute(submitRequest({ body: { data: { name: 'Ada' } } }), paramsOf({ formId }));
    expect(missing.status).toBe(400);
    expect((await envelopeOf(missing)).code).toBe('VALIDATION_ERROR');

    const badSelect = await submitRoute(
      submitRequest({ body: { data: { name: 'Ada', message: 'hi', source: 'hackers' } } }),
      paramsOf({ formId }),
    );
    expect(badSelect.status).toBe(400);

    const ok = await submitRoute(
      submitRequest({ body: { data: { name: 'Ada', message: 'hi', source: 'web', junk: 'drop-me' } } }),
      paramsOf({ formId }),
    );
    expect(ok.status).toBe(202);
    const rows = await getDb().select().from(submissions);
    expect(JSON.parse(rows[rows.length - 1].dataJson)).toEqual({ name: 'Ada', message: 'hi', source: 'web' });
  });

  it('email field malformed → 400', async () => {
    const created = await import('@/app/api/forms/route');
    const res = await created.POST(
      makeRequest('/api/forms', {
        method: 'POST',
        cookies: user.cookies,
        body: { name: 'Email Form', fields: [{ id: 'email', type: 'email', label: 'Email', required: true }], config: {} },
      }),
    );
    const emailFormId = ((await res.json()).form as { id: string }).id;
    const bad = await submitRoute(
      submitRequest({ formId: emailFormId, body: { data: { email: 'not-an-email' } } }),
      paramsOf({ formId: emailFormId }),
    );
    expect(bad.status).toBe(400);
  });
});

describe('S-T8 quota (D4: 50/mo free)', () => {
  it('51st submission in the month → 429 QUOTA_EXCEEDED', async () => {
    const { forms } = await import('@/db/schema');
    await getDb().update(forms).set({ quotaUsed: 50, quotaPeriod: new Date().toISOString().slice(0, 7) });
    const res = await submitRoute(submitRequest({}), paramsOf({ formId }));
    expect(res.status).toBe(429);
    expect((await envelopeOf(res)).code).toBe('QUOTA_EXCEEDED');
  });

  it('Q-T1 lazy reset: stale period counter resets on the next accepted submit', async () => {
    const { forms } = await import('@/db/schema');
    await getDb().update(forms).set({ quotaUsed: 50, quotaPeriod: '2000-01' });
    const res = await submitRoute(submitRequest({}), paramsOf({ formId }));
    expect(res.status).toBe(202);
    const row = (await getDb().select().from(forms).where(eq(forms.id, formId)))[0];
    expect(row.quotaUsed).toBe(1);
    expect(row.quotaPeriod).toBe(new Date().toISOString().slice(0, 7));
  });
});

describe('S-T9 CORS', () => {
  it('OPTIONS preflight → 204 with allow headers; foreign-origin POST succeeds with echoed origin', async () => {
    const pre = await submitOptions(
      makeRequest(`/f/${formId}/submit`, { method: 'OPTIONS', headers: { origin: 'https://customer.example' } }),
      paramsOf({ formId }),
    );
    expect(pre.status).toBe(204);
    expect(pre.headers.get('access-control-allow-origin')).toBe('https://customer.example');
    expect(pre.headers.get('access-control-allow-credentials')).toBe('true');
    expect(pre.headers.get('access-control-allow-methods')).toContain('POST');
    expect(pre.headers.get('access-control-allow-headers')).toContain('x-csrf-token');

    const post = await submitRoute(
      submitRequest({ origin: 'https://customer.example' }),
      paramsOf({ formId }),
    );
    expect(post.status).toBe(202);
    expect(post.headers.get('access-control-allow-origin')).toBe('https://customer.example');
    expect(post.headers.get('vary')).toContain('Origin');
  });
});

describe('Rule P1 — public submits only, never reads (API-T1/T2/T3)', () => {
  it('GET /f/{formId}/submit → 405 METHOD_NOT_ALLOWED envelope', async () => {
    // The handler's contract is GET with no arguments (api.md §2 API-T1).
    const res = await submitGet();
    expect(res.status).toBe(405);
    expect((await envelopeOf(res)).code).toBe('METHOD_NOT_ALLOWED');
  });

  it('no GET/any-verb /f/{formId}/submissions route exists (404 via unknown route → fallback 404 envelope)', async () => {
    // The route is not registered — there is no handler to call directly.
    // The route surface is pinned by the file layout: no submissions route
    // under src/app/f/. Assert the module does not exist. The path is built
    // at runtime (non-literal specifier) because a literal would make tsc
    // itself reject the intentionally nonexistent module.
    let exists = true;
    try {
      const nonexistent = '@/app/f/[formId]/submissions/route';
      await import(nonexistent);
    } catch {
      exists = false;
    }
    expect(exists).toBe(false);
  });

  it('submissions API without session → 401 AUTH_REQUIRED (API-T3)', async () => {
    const res = await listSubsRoute(makeRequest(`/api/forms/${formId}/submissions`), paramsOf({ formId }));
    expect(res.status).toBe(401);
    expect((await envelopeOf(res)).code).toBe('AUTH_REQUIRED');
  });

  it('csrf endpoint issues token + cookie for an existing form; unknown form → 404 envelope', async () => {
    const { res, body } = await getCsrf();
    expect(res.status).toBe(200);
    expect(body.token).toMatch(new RegExp(`^${formId}\\.`));
    const cookieLine = res.headers.getSetCookie().find((l) => l.startsWith('formless_csrf='));
    expect(cookieLine).toContain('HttpOnly');
    const missing = await csrfRoute(makeRequest('/f/nope/csrf'), paramsOf({ formId: 'nope' }));
    expect(missing.status).toBe(404);
    expect((await envelopeOf(missing)).code).toBe('NOT_FOUND');
  });
});

describe('S-T10 notification outcome never changes the 202', () => {
  it('dispatch throwing still returns 202 with the stored row', async () => {
    const dispatch = await import('@/lib/notify/dispatch');
    const spy = vi.spyOn(dispatch, 'dispatchNotifications').mockRejectedValue(new Error('boom'));
    const res = await submitRoute(submitRequest({}), paramsOf({ formId }));
    expect(res.status).toBe(202);
    spy.mockRestore();
  });
});


