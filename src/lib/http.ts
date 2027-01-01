import { NextResponse } from 'next/server';

/**
 * Error envelope per api.md: every error path returns
 * `{ "error": "human-readable message", "code": "MACHINE_CODE" }`.
 * 500s log the stack server-side but never leak internals (API-T6).
 */

export type ErrorCode =
  | 'VALIDATION_ERROR' | 'AUTH_REQUIRED' | 'FORBIDDEN' | 'CSRF_INVALID'
  | 'NOT_FOUND' | 'METHOD_NOT_ALLOWED' | 'DUPLICATE_EMAIL'
  | 'RATE_LIMITED' | 'QUOTA_EXCEEDED' | 'INTERNAL';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: ErrorCode,
    message: string,
    readonly retryAfterSeconds?: number,
  ) {
    super(message);
    this.name = 'ApiError';
  }

  toResponse(): NextResponse {
    return errorResponse(this.status, this.code, this.message, this.retryAfterSeconds);
  }
}

export function errorResponse(
  status: number,
  code: ErrorCode,
  message: string,
  retryAfterSeconds?: number,
): NextResponse {
  const headers = new Headers({ 'content-type': 'application/json' });
  if (retryAfterSeconds !== undefined) {
    headers.set('Retry-After', String(retryAfterSeconds));
  }
  return NextResponse.json({ error: message, code }, { status, headers });
}

/** Wraps a route handler: ApiError → its envelope; anything else → generic 500. */
export async function apiHandler(run: () => Promise<NextResponse>): Promise<NextResponse> {
  try {
    return await run();
  } catch (e) {
    if (e instanceof ApiError) return e.toResponse();
    console.error('[api] internal error:', e);
    return errorResponse(500, 'INTERNAL', 'Internal error');
  }
}
