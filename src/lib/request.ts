import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { ApiError } from '@/lib/http';

/**
 * Client IP resolution for rate limiting + ip_hash. Vercel sets
 * x-forwarded-for / x-real-ip; a missing header resolves to 'unknown' (the
 * hash of that sentinel is still a stable 32-hex value — raw IPs are never
 * stored or logged, data.md §4.1).
 */
export function clientIpFrom(request: NextRequest): string {
  const forwarded = request.headers.get('x-forwarded-for');
  if (forwarded) {
    const first = forwarded.split(',')[0]?.trim();
    if (first) return first;
  }
  return request.headers.get('x-real-ip')?.trim() || 'unknown';
}

/** Parses a JSON object body; malformed or non-object → 400 envelope. */
export async function parseJsonBody(request: NextRequest): Promise<Record<string, unknown>> {
  let parsed: unknown;
  try {
    parsed = await request.json();
  } catch {
    throw new ApiError(400, 'VALIDATION_ERROR', 'Request body must be valid JSON');
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'Request body must be a JSON object');
  }
  return parsed as Record<string, unknown>;
}

/** Zod parse that maps failures to the 400 VALIDATION_ERROR envelope. */
export function parseWith<T>(schema: z.ZodType<T>, data: unknown): T {
  const result = schema.safeParse(data);
  if (!result.success) {
    const detail = result.error.issues
      .map((i) => `${i.path.join('.') || 'body'}: ${i.message}`)
      .join('; ');
    throw new ApiError(400, 'VALIDATION_ERROR', detail);
  }
  return result.data;
}
