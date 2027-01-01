/**
 * In-memory sliding-window rate limiter for AUTH routes (api.md §3). Keys are
 * per-route + ip_hash so instances never share counters across users.
 *
 * Honest limitation (documented, not hidden): serverless instances each keep
 * their own window, so limits are per-instance best-effort. The public submit
 * limiter is different — it is DB-backed via subs_form_ip_idx so it is exact
 * across instances (ADR-002).
 */

interface Bucket {
  timestamps: number[];
}

const buckets = new Map<string, Bucket>();

export interface RateLimitResult {
  allowed: boolean;
  retryAfterSeconds: number;
}

export function rateLimit(key: string, limit: number, windowMs: number): RateLimitResult {
  const now = Date.now();
  const fresh = (buckets.get(key)?.timestamps ?? []).filter((ts) => ts > now - windowMs);
  if (fresh.length >= limit) {
    buckets.set(key, { timestamps: fresh });
    return { allowed: false, retryAfterSeconds: Math.ceil((fresh[0] + windowMs - now) / 1000) };
  }
  fresh.push(now);
  buckets.set(key, { timestamps: fresh });
  if (buckets.size > 10_000) pruneBuckets(now);
  return { allowed: true, retryAfterSeconds: 0 };
}

function pruneBuckets(now: number): void {
  for (const [key, bucket] of buckets) {
    if (!bucket.timestamps.some((ts) => ts > now - 3_600_000)) buckets.delete(key);
  }
}

export function resetRateLimitsForTests(): void {
  buckets.clear();
}
