import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { SESSION_COOKIE } from './session';
import { resolveSession } from './store';

/** Server-component session guard for /dashboard (D-T1). */
export async function requirePageUser(): Promise<{ id: string; email: string }> {
  const cookie = (await cookies()).get(SESSION_COOKIE)?.value;
  const session = cookie ? await resolveSession(cookie) : null;
  if (!session) redirect('/login');
  return session.user;
}

export async function pageUser(): Promise<{ id: string; email: string } | null> {
  const cookie = (await cookies()).get(SESSION_COOKIE)?.value;
  const session = cookie ? await resolveSession(cookie) : null;
  return session?.user ?? null;
}
