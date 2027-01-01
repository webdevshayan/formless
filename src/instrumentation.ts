/**
 * Boot gate (E-T1): runs once when the Next.js server bootstraps (dev/start,
 * not during build). A missing required env var throws here, naming the
 * variable, so the process fails to start instead of serving broken requests.
 */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME === 'edge') return;
  const { validateBootEnv } = await import('@/lib/env');
  validateBootEnv();
}
