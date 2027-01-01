import { NextResponse } from 'next/server';
import { POST as loginRoute } from '@/app/api/auth/login/route';
import { POST as registerRoute } from '@/app/api/auth/register/route';
import { cookieMap, makeRequest } from './http';
import { resetRateLimitsForTests } from '@/lib/ratelimit';

export interface TestUser {
  email: string;
  password: string;
  cookies: Record<string, string>;
  userId?: string;
}

/** Registers + logs in through the real routes; returns the session cookie jar. */
export async function createTestUser(
  email: string,
  password = 'correct-horse-battery',
): Promise<TestUser> {
  resetRateLimitsForTests();
  const reg = await registerRoute(
    makeRequest('/api/auth/register', {
      method: 'POST',
      body: { email, password },
    }),
  );
  if (reg.status !== 201) {
    throw new Error(`register failed (${reg.status}): ${JSON.stringify(await reg.json())}`);
  }
  const { user } = (await reg.json()) as { user: { id: string; email: string } };
  return { email, password, cookies: cookieMap(reg), userId: user.id };
}

export async function login(
  email: string,
  password: string,
  cookies?: Record<string, string>,
): Promise<NextResponse> {
  return loginRoute(makeRequest('/api/auth/login', { method: 'POST', body: { email, password }, cookies }));
}

export const VALID_FIELDS = [
  { id: 'name', type: 'name', label: 'Your name', required: true },
  { id: 'email', type: 'email', label: 'Email', required: false },
  { id: 'message', type: 'message', label: 'Message', required: true },
];
