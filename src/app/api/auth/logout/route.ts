import { NextRequest, NextResponse } from 'next/server';
import { clearSessionCookie } from '@/lib/auth/guard';
import { SESSION_COOKIE } from '@/lib/auth/session';
import { deleteSessionByCookie } from '@/lib/auth/store';
import { apiHandler } from '@/lib/http';

export const runtime = 'nodejs';

/** A-T2: 204, session row deleted, cookie cleared. Idempotent. */
export async function POST(request: NextRequest): Promise<NextResponse> {
  return apiHandler(async () => {
    const cookie = request.cookies.get(SESSION_COOKIE)?.value;
    if (cookie) await deleteSessionByCookie(cookie);
    return clearSessionCookie(new NextResponse(null, { status: 204 }));
  });
}
