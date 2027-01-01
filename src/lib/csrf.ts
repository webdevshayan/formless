import { createHmac, timingSafeEqual } from 'node:crypto';
import { getEnv } from '@/lib/env';
import { nowSeconds } from '@/lib/auth/store';

/**
 * CSRF contract (api.md §5.2): token = "{formId}.{issued_at}.{sig}" where
 * sig = HMAC-SHA256(ENCRYPTION_KEY, "{formId}.{issued_at}"), ≤ 1h old, bound to
 * the form id. The signed form-bound token is authoritative even when a browser
 * blocks the third-party cookie in the cross-origin embed; the double-submit
 * cookie match is the second factor that always holds same-origin.
 */

export const CSRF_COOKIE = 'formless_csrf';
export const CSRF_TTL_SECONDS = 3600;

export function csrfSignature(formId: string, issuedAt: number): string {
  return createHmac('sha256', getEnv().encryptionKey)
    .update(`${formId}.${issuedAt}`)
    .digest('base64url');
}

export function issueCsrfToken(formId: string): string {
  const issuedAt = nowSeconds();
  return `${formId}.${issuedAt}.${csrfSignature(formId, issuedAt)}`;
}

export function verifyCsrfToken(token: string, formId: string): boolean {
  const parts = token.split('.');
  if (parts.length !== 3) return false;
  const [tokenFormId, issuedAtRaw, sig] = parts;
  if (tokenFormId !== formId) return false;
  const issuedAt = Number(issuedAtRaw);
  if (!Number.isInteger(issuedAt)) return false;
  const age = nowSeconds() - issuedAt;
  if (age > CSRF_TTL_SECONDS || age < -60) return false; // expiry + tiny clock skew
  const expected = csrfSignature(tokenFormId, issuedAt);
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Full check: valid signed token AND cookie match when the cookie is present. */
export function csrfCheckPasses(headerToken: string, cookieValue: string | undefined, formId: string): boolean {
  if (!headerToken || !verifyCsrfToken(headerToken, formId)) return false;
  if (cookieValue !== undefined && cookieValue !== headerToken) return false;
  return true;
}
