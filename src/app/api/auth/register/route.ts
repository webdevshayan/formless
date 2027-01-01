import { randomUUID } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getDb } from '@/db/client';
import { users } from '@/db/schema';
import { enforceAuthRateLimit, withSessionCookie } from '@/lib/auth/guard';
import { createSession, nowSeconds } from '@/lib/auth/store';
import { isUniqueConstraintViolation } from '@/lib/db/errors';
import { ApiError, apiHandler } from '@/lib/http';
import { hashPassword } from '@/lib/password';
import { parseJsonBody, parseWith } from '@/lib/request';

export const runtime = 'nodejs';

// QA (MED): DB-reading routes must never be statically snapshotted.
export const dynamic = 'force-dynamic';

const credentials = z.object({
  email: z.string().email().max(200),
  password: z.string().min(10, 'password must be at least 10 characters (A-T1)').max(200),
});

export async function POST(request: NextRequest): Promise<NextResponse> {
  return apiHandler(async () => {
    enforceAuthRateLimit(request, 'register');
    const creds = parseWith(credentials, await parseJsonBody(request));
    const email = creds.email.trim().toLowerCase();
    const created = await insertUser(email, creds.password);
    const session = await createSession(created.id);
    return withSessionCookie(
      NextResponse.json({ user: { id: created.id, email: created.email } }, { status: 201 }),
      session.cookieValue,
      session.expiresAt,
    );
  });
}

async function insertUser(email: string, password: string) {
  const id = randomUUID();
  try {
    const rows = await getDb()
      .insert(users)
      .values({ id, email, passwordHash: await hashPassword(password), createdAt: nowSeconds() })
      .returning({ id: users.id, email: users.email });
    return rows[0];
  } catch (e) {
    if (isUniqueConstraintViolation(e, 'users.email')) {
      throw new ApiError(409, 'DUPLICATE_EMAIL', 'An account with this email already exists');
    }
    throw e;
  }
}
