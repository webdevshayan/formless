import { eq } from 'drizzle-orm';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getDb } from '@/db/client';
import { users } from '@/db/schema';
import {
  enforceAuthRateLimit,
  withSessionCookie,
} from '@/lib/auth/guard';
import { SESSION_COOKIE } from '@/lib/auth/session';
import { createSession, deleteSessionByCookie } from '@/lib/auth/store';
import { ApiError, apiHandler } from '@/lib/http';
import { DUMMY_PASSWORD_HASH, verifyPassword } from '@/lib/password';
import { parseJsonBody, parseWith } from '@/lib/request';

export const runtime = 'nodejs';

// QA (MED): DB-reading routes must never be statically snapshotted.
export const dynamic = 'force-dynamic';

const credentials = z.object({
  email: z.string().email().max(200),
  password: z.string().min(1).max(200),
});

export async function POST(request: NextRequest): Promise<NextResponse> {
  return apiHandler(async () => {
    enforceAuthRateLimit(request, 'login');
    const creds = parseWith(credentials, await parseJsonBody(request));
    const email = creds.email.trim().toLowerCase();
    await authenticateOr401(email, creds.password);
    const user = (await getDb().select({ id: users.id, email: users.email }).from(users).where(eq(users.email, email)).limit(1))[0];
    await rotateSession(request);
    const session = await createSession(user.id);
    return withSessionCookie(
      NextResponse.json({ user: { id: user.id, email: user.email } }),
      session.cookieValue,
      session.expiresAt,
    );
  });
}

/** Identical generic failure for unknown user + wrong password (A-T2), with
 *  dummy-hash verification keeping timing uniform across both branches. */
async function authenticateOr401(email: string, password: string): Promise<void> {
  const row = (
    await getDb().select({ passwordHash: users.passwordHash }).from(users).where(eq(users.email, email)).limit(1)
  )[0];
  const ok = await verifyPassword(password, row?.passwordHash ?? DUMMY_PASSWORD_HASH);
  if (!row || !ok) {
    throw new ApiError(401, 'AUTH_REQUIRED', 'Invalid email or password');
  }
}

/** Orchestrator ruling 4: sessions rotate on login — the old row is deleted. */
async function rotateSession(request: NextRequest): Promise<void> {
  const oldCookie = request.cookies.get(SESSION_COOKIE)?.value;
  if (oldCookie) await deleteSessionByCookie(oldCookie);
}
