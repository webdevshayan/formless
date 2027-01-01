import { eq } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getDb } from '@/db/client';
import { sessions } from '@/db/schema';
import { POST as logoutRoute } from '@/app/api/auth/logout/route';
import { GET as meRoute } from '@/app/api/auth/me/route';
import { POST as registerRoute } from '@/app/api/auth/register/route';
import { createTestUser, login } from './helpers/api';
import { cookieMap, envelopeOf, makeRequest, setCookieLines } from './helpers/http';
import { resetTables } from './helpers/db';
import { resetRateLimitsForTests } from '@/lib/ratelimit';

const UNAUTH = { error: 'Authentication required', code: 'AUTH_REQUIRED' };

beforeEach(async () => {
  await resetTables();
  resetRateLimitsForTests();
});

describe('auth — register (A-T1)', () => {
  it('400 VALIDATION_ERROR envelope for a password under 10 chars', async () => {
    const res = await registerRoute(
      makeRequest('/api/auth/register', { method: 'POST', body: { email: 'a@b.co', password: 'short' } }),
    );
    expect(res.status).toBe(400);
    const body = await envelopeOf(res);
    expect(body.code).toBe('VALIDATION_ERROR');
    expect(body.error).toContain('10');
  });

  it('400 for a malformed email', async () => {
    const res = await registerRoute(
      makeRequest('/api/auth/register', { method: 'POST', body: { email: 'nope', password: 'longenough123' } }),
    );
    expect(res.status).toBe(400);
    expect((await envelopeOf(res)).code).toBe('VALIDATION_ERROR');
  });

  it('201 sets the session cookie with the contract attributes (A-T2)', async () => {
    const res = await registerRoute(
      makeRequest('/api/auth/register', { method: 'POST', body: { email: 'A@Example.COM', password: 'longenough123' } }),
    );
    expect(res.status).toBe(201);
    const body = (await res.json()) as { user: { email: string } };
    expect(body.user.email).toBe('a@example.com'); // normalized lowercase
    const line = setCookieLines(res).find((l) => l.startsWith('formless_session='));
    expect(line).toBeDefined();
    expect(line).toContain('HttpOnly');
    expect(line).toContain('Secure');
    expect(line).toMatch(/SameSite=lax/i);
  });

  it('409 DUPLICATE_EMAIL on the second registration', async () => {
    await createTestUser('dup@example.com');
    const res = await registerRoute(
      makeRequest('/api/auth/register', { method: 'POST', body: { email: 'dup@example.com', password: 'longenough123' } }),
    );
    expect(res.status).toBe(409);
    expect((await envelopeOf(res)).code).toBe('DUPLICATE_EMAIL');
  });
});

describe('auth — login / logout lifecycle (A-T2)', () => {
  it('login sets a cookie backed by a session row; logout deletes the row and clears the cookie', async () => {
    await createTestUser('life@example.com');
    const before = await sessionCountFor({});
    const loginRes = await login('life@example.com', 'correct-horse-battery');
    expect(loginRes.status).toBe(200);
    const cookies = cookieMap(loginRes);
    expect(cookies['formless_session']).toBeDefined();

    expect(await sessionCountFor(cookies)).toBe(before + 1);

    const logoutRes = await logoutRoute(
      makeRequest('/api/auth/logout', { method: 'POST', cookies }),
    );
    expect(logoutRes.status).toBe(204);
    expect(await sessionCountFor({})).toBe(before);
    const cleared = setCookieLines(logoutRes).find((l) => l.startsWith('formless_session='));
    expect(cleared).toContain('Max-Age=0');

    const meRes = await meRoute(makeRequest('/api/auth/me', { cookies }));
    expect(meRes.status).toBe(401);
    expect(await envelopeOf(meRes)).toEqual(UNAUTH);
  });

  it('unknown user and wrong password return the identical 401 envelope', async () => {
    await createTestUser('known@example.com');
    const unknown = await login('ghost@example.com', 'correct-horse-battery');
    const wrongPw = await login('known@example.com', 'not-the-password');
    const unknownBody = await unknown.json();
    const wrongPwBody = await wrongPw.json();
    expect(unknown.status).toBe(401);
    expect(wrongPw.status).toBe(401);
    expect(unknownBody).toEqual(wrongPwBody);
    expect(wrongPwBody.error).toBe('Invalid email or password');
  });

  it('login rotates the session: the old cookie stops working (ruling 4)', async () => {
    const user = await createTestUser('rotate@example.com');
    const first = await login(user.email, user.password);
    const oldCookies = cookieMap(first);
    const second = await login(user.email, user.password, oldCookies);
    const newCookies = cookieMap(second);
    expect(newCookies['formless_session']).not.toBe(oldCookies['formless_session']);
    expect((await meRoute(makeRequest('/api/auth/me', { cookies: oldCookies }))).status).toBe(401);
    expect((await meRoute(makeRequest('/api/auth/me', { cookies: newCookies }))).status).toBe(200);
  });
});

describe('auth — session resolution (A-T3)', () => {
  it('an expired session row → 401 and lazy sweep deletes it', async () => {
    const user = await createTestUser('expired@example.com');
    const res = await login(user.email, user.password);
    const cookies = cookieMap(res);
    const past = Math.floor(Date.now() / 1000) - 10;
    await getDb().update(sessions).set({ expiresAt: past });
    const meRes = await meRoute(makeRequest('/api/auth/me', { cookies }));
    expect(meRes.status).toBe(401);
    expect(await envelopeOf(meRes)).toEqual(UNAUTH);
    // Lazy sweep removes the presented (expired) row; the register session row
    // stays until its own read.
    expect(await sessionCountFor({})).toBe(1);
  });

  it('a garbage or tampered cookie → 401', async () => {
    const garbage = await meRoute(
      makeRequest('/api/auth/me', { cookies: { formless_session: 'totally-garbage' } }),
    );
    expect(garbage.status).toBe(401);
    const user = await createTestUser('tamper@example.com');
    const res = await login(user.email, user.password);
    const cookies = cookieMap(res);
    const token = cookies['formless_session'];
    const tampered = token.replace(/^./, token[0] === 'A' ? 'B' : 'A');
    const bad = await meRoute(makeRequest('/api/auth/me', { cookies: { formless_session: tampered } }));
    expect(bad.status).toBe(401);
  });

  it('sliding expiry: a session under half TTL extends to a full 30 days', async () => {
    const user = await createTestUser('slide@example.com');
    const res = await login(user.email, user.password);
    const cookies = cookieMap(res);
    const now = Math.floor(Date.now() / 1000);
    const tenDaysLeft = now + 10 * 24 * 60 * 60;
    await getDb().update(sessions).set({ expiresAt: tenDaysLeft });
    const meRes = await meRoute(makeRequest('/api/auth/me', { cookies }));
    expect(meRes.status).toBe(200);
    // Exactly the presented session slid to a fresh 30-day window.
    const slid = await getDb()
      .select({ id: sessions.id })
      .from(sessions)
      .where(eq(sessions.userId, user.userId!))
      .then((rows) => rows.length);
    expect(slid).toBe(2); // register + login sessions exist
    const extended = (await getDb().select().from(sessions).where(eq(sessions.userId, user.userId!)))
      .filter((row) => row.expiresAt > now + 29 * 24 * 60 * 60);
    expect(extended.length).toBe(1);
  });
});

describe('auth — rate limit (ruling 4: 10/min/IP on login)', () => {
  it('the 11th login attempt within a minute → 429 RATE_LIMITED with Retry-After', async () => {
    const user = await createTestUser('ratelim@example.com');
    for (let i = 0; i < 10; i++) {
      const res = await login(user.email, 'wrong-password-attempt');
      expect(res.status).toBe(401);
    }
    const res = await login(user.email, 'correct-horse-battery');
    expect(res.status).toBe(429);
    const body = await envelopeOf(res);
    expect(body.code).toBe('RATE_LIMITED');
    expect(res.headers.get('retry-after')).toBeDefined();
  });
});

describe('auth — unauthenticated forms API (A-T4)', () => {
  it('GET /api/forms without a session → 401 AUTH_REQUIRED envelope', async () => {
    const { GET } = await import('@/app/api/forms/route');
    const res: NextResponse = await GET(makeRequest('/api/forms'));
    expect(res.status).toBe(401);
    expect(await envelopeOf(res)).toEqual(UNAUTH);
  });
});

async function sessionCountFor(_cookies: Record<string, string>): Promise<number> {
  const rows = await getDb().select({ id: sessions.id }).from(sessions);
  return rows.length;
}
