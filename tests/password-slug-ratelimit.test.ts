import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DUMMY_PASSWORD_HASH, hashPassword, verifyPassword } from '@/lib/password';
import { makeSlug, slugifyName } from '@/lib/forms/slug';
import { rateLimit, resetRateLimitsForTests } from '@/lib/ratelimit';
import { ipHash } from '@/lib/iphash';

beforeEach(() => {
  resetRateLimitsForTests();
});

describe('password hashing (data.md §1)', () => {
  it('produces the `salt:hash` hex format with per-user random salt', async () => {
    const a = await hashPassword('hunter2hunter2');
    const b = await hashPassword('hunter2hunter2');
    expect(a).toMatch(/^[0-9a-f]{32}:[0-9a-f]{128}$/);
    expect(b).toMatch(/^[0-9a-f]{32}:[0-9a-f]{128}$/);
    expect(a).not.toBe(b); // random salt per user
  });

  it('verifies the right password and rejects the wrong one', async () => {
    const hash = await hashPassword('correct-horse-battery');
    expect(await verifyPassword('correct-horse-battery', hash)).toBe(true);
    expect(await verifyPassword('wrong-password', hash)).toBe(false);
  });

  it('never throws on malformed stored hashes', async () => {
    expect(await verifyPassword('x', 'garbage')).toBe(false);
    expect(await verifyPassword('x', '')).toBe(false);
    expect(await verifyPassword('x', 'aa:bb')).toBe(false);
    expect(await verifyPassword('x', DUMMY_PASSWORD_HASH)).toBe(false);
  });
});

describe('slug generation (data.md §3, F-T6)', () => {
  it('formats as {name-slug}-{6 url-safe chars}', () => {
    expect(makeSlug('My Cool Form!')).toMatch(/^my-cool-form-[A-Za-z0-9_-]{6}$/);
  });

  it('normalizes non-latin names to a safe fallback', () => {
    expect(slugifyName('   ??? ')).toBe('form');
    expect(makeSlug('   ??? ')).toMatch(/^form-[A-Za-z0-9_-]{6}$/);
  });

  it('is random per call — collisions are retried upstream', () => {
    const slugs = new Set(Array.from({ length: 20 }, () => makeSlug('Form')));
    expect(slugs.size).toBe(20);
  });
});

describe('in-memory sliding-window rate limiter (auth routes)', () => {
  it('allows up to the limit then blocks with Retry-After', () => {
    const key = 'test:bucket';
    expect(rateLimit(key, 3, 1000).allowed).toBe(true);
    expect(rateLimit(key, 3, 1000).allowed).toBe(true);
    expect(rateLimit(key, 3, 1000).allowed).toBe(true);
    const blocked = rateLimit(key, 3, 1000);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSeconds).toBeGreaterThan(0);
    expect(blocked.retryAfterSeconds).toBeLessThanOrEqual(1);
  });

  it('window slides: after the window passes, requests are allowed again', () => {
    vi.useFakeTimers();
    try {
      const key = 'test:slide';
      for (let i = 0; i < 3; i++) expect(rateLimit(key, 3, 1000).allowed).toBe(true);
      expect(rateLimit(key, 3, 1000).allowed).toBe(false);
      vi.advanceTimersByTime(1001);
      expect(rateLimit(key, 3, 1000).allowed).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('keys are independent per route/ip', () => {
    expect(rateLimit('login:ip1', 1, 60_000).allowed).toBe(true);
    expect(rateLimit('login:ip1', 1, 60_000).allowed).toBe(false);
    expect(rateLimit('login:ip2', 1, 60_000).allowed).toBe(true);
    expect(rateLimit('register:ip1', 1, 60_000).allowed).toBe(true);
  });
});

describe('ip_hash (data.md §4.1) — S-T5 prerequisites', () => {
  it('is exactly 32 hex chars (128-bit truncated HMAC)', () => {
    const h = ipHash('203.0.113.7');
    expect(h).toMatch(/^[0-9a-f]{32}$/);
    expect(h.length).toBe(32);
  });

  it('is deterministic for the same IP + key and distinct across IPs', () => {
    expect(ipHash('203.0.113.7')).toBe(ipHash('203.0.113.7'));
    expect(ipHash('203.0.113.7')).not.toBe(ipHash('198.51.100.9'));
  });

  it('never carries an IP-shaped value', () => {
    const h = ipHash('10.1.2.3');
    expect(h).not.toContain('10.1.2.3');
    expect(h.startsWith('10')).toBe(false);
  });
});
