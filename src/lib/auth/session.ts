import { createHash, createHmac, randomBytes } from 'node:crypto';
import { getEnv } from '@/lib/env';

/**
 * Sessions (data.md §2 + orchestrator ruling 4): the cookie value is
 * HMAC-signed (tamper-evident) and carries the raw token only; the DB row id
 * is SHA-256 hex of the token. 30-day sliding expiry, HttpOnly/Secure/Lax.
 */

export const SESSION_COOKIE = 'formless_session';
export const SESSION_TTL_SECONDS = 30 * 24 * 60 * 60;
/** Sliding window: extend when less than half the TTL remains. */
const SLIDE_THRESHOLD_SECONDS = SESSION_TTL_SECONDS / 2;

export interface SessionUser {
  id: string;
  email: string;
}

export interface ResolvedSession {
  sessionId: string;
  user: SessionUser;
}

function sign(value: string): string {
  return createHmac('sha256', getEnv().encryptionKey).update(value).digest('base64url');
}

export function newSessionToken(): string {
  return randomBytes(32).toString('base64url');
}

export function sessionCookieValue(token: string): string {
  return `${token}.${sign(token)}`;
}

/** Verifies the HMAC signature; null for tampered values. */
export function verifySessionCookieValue(value: string): string | null {
  const dot = value.lastIndexOf('.');
  if (dot <= 0) return null;
  const token = value.slice(0, dot);
  const sig = value.slice(dot + 1);
  const expected = sign(token);
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !a.equals(b)) return null;
  return token;
}

export function tokenToSessionId(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function sessionCookieOptions(maxAgeSeconds: number) {
  return {
    httpOnly: true,
    secure: true,
    sameSite: 'lax' as const,
    path: '/',
    maxAge: maxAgeSeconds,
  };
}

export { SLIDE_THRESHOLD_SECONDS };
