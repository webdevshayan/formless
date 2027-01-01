import type { SendResult } from './types';

/**
 * Shared HTTP policy (notifications.md §4): 10s timeout per attempt via
 * AbortController; transient failures (network error, 5xx, 429) retried up to
 * 2 extra attempts with 1s then 3s backoff; other 4xx permanent, no retry.
 */

const TIMEOUT_MS = 10_000;
const EXTRA_ATTEMPTS = 2;
const BACKOFF_MS = [1000, 3000] as const;

interface HttpOutcome {
  ok: boolean;
  status?: number;
  error?: string;
}

export async function postJsonWithPolicy(
  url: string,
  body: Record<string, unknown>,
  fetchImpl: typeof fetch = fetch,
): Promise<SendResult> {
  let attempts = 0;
  let last: HttpOutcome = { ok: false, error: 'not attempted' };
  for (let attempt = 0; attempt <= EXTRA_ATTEMPTS; attempt++) {
    attempts += 1;
    last = await attemptOnce(url, body, fetchImpl);
    if (last.ok) return { status: 'sent', attempts };
    if (!isTransient(last)) break;
    if (attempt < EXTRA_ATTEMPTS) await sleep(BACKOFF_MS[attempt]);
  }
  return { status: 'failed', error: last.error ?? `http ${last.status}`, attempts };
}

async function attemptOnce(url: string, body: Record<string, unknown>, fetchImpl: typeof fetch): Promise<HttpOutcome> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetchImpl(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    if (res.ok) return { ok: true, status: res.status };
    if (res.status === 429 || res.status >= 500) {
      return { ok: false, status: res.status, error: `http ${res.status} (transient)` };
    }
    return { ok: false, status: res.status, error: `http ${res.status}` };
  } catch (e) {
    const message = e instanceof Error && e.name === 'AbortError' ? 'timeout' : String(e);
    return { ok: false, error: message };
  } finally {
    clearTimeout(timer);
  }
}

function isTransient(outcome: HttpOutcome): boolean {
  if (outcome.error === 'timeout') return true;
  if (outcome.status === 429) return true;
  return outcome.status !== undefined && outcome.status >= 500;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
