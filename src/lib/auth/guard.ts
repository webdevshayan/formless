import type { NextRequest, NextResponse } from 'next/server';
import { ApiError } from '@/lib/http';
import { ipHash } from '@/lib/iphash';
import { rateLimit } from '@/lib/ratelimit';
import { clientIpFrom } from '@/lib/request';
import { SESSION_COOKIE, sessionCookieOptions } from './session';
import { createSession, resolveSession } from './store';

/** Orchestrator ruling 4: auth routes are rate limited 10/min/IP (ip_hash key). */
export const AUTH_RATE_LIMIT_PER_MINUTE = 10;

export function enforceAuthRateLimit(request: NextRequest, route: string): void {
  const key = `auth:${route}:${ipHash(clientIpFrom(request))}`;
  const result = rateLimit(key, AUTH_RATE_LIMIT_PER_MINUTE, 60_000);
  if (!result.allowed) {
    throw new ApiError(429, 'RATE_LIMITED', 'Too many attempts. Try again shortly.', result.retryAfterSeconds);
  }
}

/** Session routes: 60/min/user (api.md §4). */
export function enforceSessionRateLimit(userId: string, route: string): void {
  const result = rateLimit(`session:${route}:${userId}`, 60, 60_000);
  if (!result.allowed) {
    throw new ApiError(429, 'RATE_LIMITED', 'Too many requests. Try again shortly.', result.retryAfterSeconds);
  }
}

/** Throws the api.md §3 envelope when there is no valid session (A-T4). */
export async function requireUser(request: NextRequest): Promise<{ id: string; email: string }> {
  const cookie = request.cookies.get(SESSION_COOKIE)?.value;
  const session = cookie ? await resolveSession(cookie) : null;
  if (!session) throw new ApiError(401, 'AUTH_REQUIRED', 'Authentication required');
  return session.user;
}

/** Sets the session cookie on a JSON response (A-T2). */
export function withSessionCookie<T extends NextResponse>(
  response: T,
  cookieValue: string,
  expiresAt: number,
): T {
  const maxAge = Math.max(0, expiresAt - Math.floor(Date.now() / 1000));
  response.cookies.set(SESSION_COOKIE, cookieValue, sessionCookieOptions(maxAge));
  return response;
}

/** Clears the session cookie (logout — A-T2). */
export function clearSessionCookie<T extends NextResponse>(response: T): T {
  response.cookies.set(SESSION_COOKIE, '', sessionCookieOptions(0));
  return response;
}

export async function createSessionFor(userId: string) {
  return createSession(userId);
}

export { resolveSession };
