import { eq } from 'drizzle-orm';
import { getDb } from '@/db/client';
import { sessions, users } from '@/db/schema';
import type { ResolvedSession } from './session';
import {
  SESSION_TTL_SECONDS,
  SLIDE_THRESHOLD_SECONDS,
  newSessionToken,
  sessionCookieValue,
  tokenToSessionId,
} from './session';

export interface CreatedSession {
  cookieValue: string;
  expiresAt: number;
}

export async function createSession(userId: string): Promise<CreatedSession> {
  const db = getDb();
  const token = newSessionToken();
  const expiresAt = nowSeconds() + SESSION_TTL_SECONDS;
  await db.insert(sessions).values({
    id: tokenToSessionId(token),
    userId,
    expiresAt,
    createdAt: nowSeconds(),
  });
  return { cookieValue: sessionCookieValue(token), expiresAt };
}

/** Lookup + lazy expiry sweep + sliding extension (data.md §2). */
export async function resolveSession(cookieValue: string): Promise<ResolvedSession | null> {
  const { verifySessionCookieValue, tokenToSessionId } = await import('./session');
  const token = verifySessionCookieValue(cookieValue);
  if (!token) return null;
  const db = getDb();
  const sessionId = tokenToSessionId(token);
  const row = (
    await db
      .select({ session: sessions, user: { id: users.id, email: users.email } })
      .from(sessions)
      .innerJoin(users, eq(sessions.userId, users.id))
      .where(eq(sessions.id, sessionId))
      .limit(1)
  )[0];
  if (!row) return null;
  const now = nowSeconds();
  if (row.session.expiresAt <= now) {
    await db.delete(sessions).where(eq(sessions.id, sessionId));
    return null;
  }
  if (row.session.expiresAt - now < SLIDE_THRESHOLD_SECONDS) {
    await db
      .update(sessions)
      .set({ expiresAt: now + SESSION_TTL_SECONDS })
      .where(eq(sessions.id, sessionId));
  }
  return { sessionId, user: row.user };
}

export async function deleteSessionByCookie(cookieValue: string): Promise<void> {
  const { verifySessionCookieValue, tokenToSessionId } = await import('./session');
  const token = verifySessionCookieValue(cookieValue);
  if (!token) return;
  await getDb().delete(sessions).where(eq(sessions.id, tokenToSessionId(token)));
}

export function nowSeconds(): number {
  return Math.floor(Date.now() / 1000);
}
