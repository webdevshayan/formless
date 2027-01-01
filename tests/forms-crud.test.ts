import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DELETE, GET, PATCH } from '@/app/api/forms/[formId]/route';
import { GET as listForms, POST as createForm } from '@/app/api/forms/route';
import { getDb } from '@/db/client';
import { createTestUser, VALID_FIELDS, type TestUser } from './helpers/api';
import { envelopeOf, makeRequest, paramsOf } from './helpers/http';
import { resetTables } from './helpers/db';
import { resetRateLimitsForTests } from '@/lib/ratelimit';

// F-T6 harness: makeSlug is a mockable wrapper around the real implementation.
vi.mock('@/lib/forms/slug', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/forms/slug')>();
  return { ...actual, makeSlug: vi.fn(actual.makeSlug) };
});

let userA: TestUser;
let userB: TestUser;

beforeEach(async () => {
  await resetTables();
  resetRateLimitsForTests();
  userA = await createTestUser('a@example.com');
  userB = await createTestUser('b@example.com');
});

async function createFormViaApi(
  user: TestUser,
  payload: Record<string, unknown>,
): Promise<{ status: number; body: Record<string, unknown> }> {
  const res = await createForm(makeRequest('/api/forms', { method: 'POST', body: payload, cookies: user.cookies }));
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

function validPayload(): Record<string, unknown> {
  return { name: 'My Contact Form', fields: VALID_FIELDS, config: {} };
}

describe('form create + validation gates', () => {
  it('201 creates a form with a unique {name-slug}-{6 chars} slug (F-T3)', async () => {
    const { status, body } = await createFormViaApi(userA, validPayload());
    expect(status).toBe(201);
    const form = body.form as Record<string, unknown>;
    expect(form.id).toBeDefined();
    expect(form.slug).toMatch(/^my-contact-form-[A-Za-z0-9_-]{6}$/);
    expect(form.fields).toEqual(VALID_FIELDS);
    expect(form.quotaUsed).toBe(0);
  });

  it('two forms with the same name get distinct slugs (F-T3)', async () => {
    const first = await createFormViaApi(userA, validPayload());
    const second = await createFormViaApi(userA, validPayload());
    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    const slugA = (first.body.form as Record<string, unknown>).slug;
    const slugB = (second.body.form as Record<string, unknown>).slug;
    expect(slugA).not.toBe(slugB);
  });

  it('unknown field type → 400 (F-T1)', async () => {
    const payload = { name: 'X', fields: [{ id: 'f', type: 'radio', label: 'Pick', required: false }] };
    const { status, body } = await createFormViaApi(userA, payload);
    expect(status).toBe(400);
    expect(body.code).toBe('VALIDATION_ERROR');
  });

  it('select without options → 400 (F-T2)', async () => {
    const payload = { name: 'X', fields: [{ id: 'pick', type: 'select', label: 'Pick', required: false }] };
    const { status } = await createFormViaApi(userA, payload);
    expect(status).toBe(400);
  });

  it('duplicate field ids → 400; more than 20 fields → 400', async () => {
    const dup = { name: 'X', fields: [
      { id: 'same', type: 'text', label: 'One', required: false },
      { id: 'same', type: 'text', label: 'Two', required: false },
    ] };
    expect((await createFormViaApi(userA, dup)).status).toBe(400);
    const tooMany = Array.from({ length: 21 }, (_, i) => ({ id: `f${i}`, type: 'text', label: `F${i}`, required: false }));
    expect((await createFormViaApi(userA, { name: 'X', fields: tooMany })).status).toBe(400);
  });

  it('options on a non-select field → 400', async () => {
    const payload = { name: 'X', fields: [
      { id: 't', type: 'text', label: 'Text', required: false, options: ['a'] },
    ] };
    expect((await createFormViaApi(userA, payload)).status).toBe(400);
  });

  it('javascript: redirect_url → 400 (F-T5)', async () => {
    const payload = { ...validPayload(), config: { redirect_url: 'javascript:alert(1)' } };
    const { status } = await createFormViaApi(userA, payload);
    expect(status).toBe(400);
  });

  it('unknown config keys are dropped, never stored (data.md §3.2)', async () => {
    const payload = { ...validPayload(), config: { submit_label: 'Send it', sneaky: 'drop-me' } };
    const { status, body } = await createFormViaApi(userA, payload);
    expect(status).toBe(201);
    const form = body.form as Record<string, unknown>;
    expect(form.config).toEqual({ submit_label: 'Send it' });
  });

  it('unauthenticated create → 401 (A-T4)', async () => {
    const res = await createForm(makeRequest('/api/forms', { method: 'POST', body: validPayload() }));
    expect(res.status).toBe(401);
    expect((await envelopeOf(res)).code).toBe('AUTH_REQUIRED');
  });
});

describe('form read / update / delete — owner scoping (F-T4, API-T4)', () => {
  it('owner GET/PATCH/DELETE works; a foreign user gets 404 on every verb', async () => {
    const created = await createFormViaApi(userA, validPayload());
    const formId = (created.body.form as Record<string, unknown>).id as string;

    const ownerGet = await GET(makeRequest(`/api/forms/${formId}`, { cookies: userA.cookies }), paramsOf({ formId }));
    expect(ownerGet.status).toBe(200);

    const foreignGet = await GET(makeRequest(`/api/forms/${formId}`, { cookies: userB.cookies }), paramsOf({ formId }));
    expect(foreignGet.status).toBe(404);
    expect((await envelopeOf(foreignGet)).code).toBe('NOT_FOUND');

    const foreignPatch = await PATCH(
      makeRequest(`/api/forms/${formId}`, { method: 'PATCH', body: { name: 'Hacked' }, cookies: userB.cookies }),
      paramsOf({ formId }),
    );
    expect(foreignPatch.status).toBe(404);

    const foreignDelete = await DELETE(
      makeRequest(`/api/forms/${formId}`, { method: 'DELETE', cookies: userB.cookies }),
      paramsOf({ formId }),
    );
    expect(foreignDelete.status).toBe(404);

    const stillThere = await GET(makeRequest(`/api/forms/${formId}`, { cookies: userA.cookies }), paramsOf({ formId }));
    expect(stillThere.status).toBe(200);
  });

  it('PATCH updates name/fields/config; slug is immutable → 400', async () => {
    const created = await createFormViaApi(userA, validPayload());
    const formId = (created.body.form as Record<string, unknown>).id as string;
    const slug = (created.body.form as Record<string, unknown>).slug;

    const res = await PATCH(
      makeRequest(`/api/forms/${formId}`, {
        method: 'PATCH',
        body: { name: 'Renamed', config: { submit_label: 'Go' } },
        cookies: userA.cookies,
      }),
      paramsOf({ formId }),
    );
    expect(res.status).toBe(200);
    const form = (await res.json()).form as Record<string, unknown>;
    expect(form.name).toBe('Renamed');
    expect(form.slug).toBe(slug);
    expect(form.config).toEqual({ submit_label: 'Go' });

    const slugRes = await PATCH(
      makeRequest(`/api/forms/${formId}`, { method: 'PATCH', body: { slug: 'new-slug' }, cookies: userA.cookies }),
      paramsOf({ formId }),
    );
    expect(slugRes.status).toBe(400);
    expect((await envelopeOf(slugRes)).code).toBe('VALIDATION_ERROR');
  });

  it('DELETE → 204, then GET → 404', async () => {
    const created = await createFormViaApi(userA, validPayload());
    const formId = (created.body.form as Record<string, unknown>).id as string;
    const res = await DELETE(makeRequest(`/api/forms/${formId}`, { method: 'DELETE', cookies: userA.cookies }), paramsOf({ formId }));
    expect(res.status).toBe(204);
    const after = await GET(makeRequest(`/api/forms/${formId}`, { cookies: userA.cookies }), paramsOf({ formId }));
    expect(after.status).toBe(404);
  });

  it('GET /api/forms lists only the owner’s forms, newest first (createdAt DESC)', async () => {
    await createFormViaApi(userA, { ...validPayload(), name: 'First Form' });
    await createFormViaApi(userA, { ...validPayload(), name: 'Second Form' });
    await createFormViaApi(userB, { ...validPayload(), name: 'B Only' });
    const res = await listForms(makeRequest('/api/forms', { cookies: userA.cookies }));
    expect(res.status).toBe(200);
    const forms = (await res.json()).forms as Array<Record<string, unknown>>;
    expect(forms.map((f) => f.name)).toEqual(expect.arrayContaining(['First Form', 'Second Form']));
    const created = forms.map((f) => new Date(f.createdAt as string).getTime());
    expect(created).toEqual([...created].sort((a, b) => b - a));
    expect(forms.every((f) => f.name !== 'B Only')).toBe(true);
  });

  it('unknown form id → 404 even for its owner', async () => {
    const res = await GET(
      makeRequest('/api/forms/does-not-exist', { cookies: userA.cookies }),
      paramsOf({ formId: 'does-not-exist' }),
    );
    expect(res.status).toBe(404);
  });
});

describe('F-T6 — slug collision retry regenerates a unique slug', () => {
  it('retries with a fresh slug when the first insert hits the UNIQUE index', async () => {
    const slugModule = await import('@/lib/forms/slug');
    const makeSlugMock = vi.mocked(slugModule.makeSlug);
    makeSlugMock.mockClear();
    makeSlugMock.mockImplementationOnce(() => 'collision-slug');
    makeSlugMock.mockImplementationOnce(() => 'collision-slug');
    // Pre-plant a row that owns the colliding slug.
    await createFormViaApi(userA, validPayload());
    await getDb().run(sql.raw(`UPDATE forms SET slug = 'collision-slug'`));
    const { status, body } = await createFormViaApi(userB, validPayload());
    expect(status).toBe(201);
    expect((body.form as Record<string, unknown>).slug).not.toBe('collision-slug');
    expect(makeSlugMock).toHaveBeenCalledTimes(3);
  });
});
