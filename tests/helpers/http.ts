import { NextRequest, NextResponse } from 'next/server';

const BASE = 'http://formless.test';

export interface RequestOptions {
  method?: string;
  body?: unknown;
  headers?: Record<string, string>;
  cookies?: Record<string, string>;
}

export function makeRequest(path: string, opts: RequestOptions = {}): NextRequest {
  const headers = new Headers(opts.headers);
  const cookieHeader = Object.entries(opts.cookies ?? {})
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');
  if (cookieHeader) headers.set('cookie', cookieHeader);
  // Structurally typed (not DOM RequestInit): NextRequest's RequestInit narrows
  // `signal` to AbortSignal | undefined and rejects the DOM type's null.
  const init: { method: string; headers: Headers; body?: string } = {
    method: opts.method ?? 'GET',
    headers,
  };
  if (opts.body !== undefined) {
    headers.set('content-type', 'application/json');
    init.body = JSON.stringify(opts.body);
  }
  return new NextRequest(BASE + path, init);
}

export interface RouteParams<T extends Record<string, string> = Record<string, string>> {
  params: Promise<T>;
}

/**
 * Builds the `ctx` argument for direct route-handler invocation. Generic over
 * the literal shape of `values` so `paramsOf({ formId })` satisfies handlers
 * declaring `params: Promise<{ formId: string }>` — the previous
 * `Promise<Record<string, string>>` widened the type and failed tsc at every
 * call site (46 errors, QA finding).
 */
export function paramsOf<T extends Record<string, string> = Record<string, string>>(
  values: T,
): RouteParams<T> {
  return { params: Promise.resolve(values) };
}

/** Parses all Set-Cookie headers into a name → value map. */
export function cookieMap(response: NextResponse): Record<string, string> {
  const map: Record<string, string> = {};
  for (const line of response.headers.getSetCookie()) {
    const pair = line.split(';')[0] ?? '';
    const eq = pair.indexOf('=');
    if (eq > 0) map[pair.slice(0, eq)] = pair.slice(eq + 1);
  }
  return map;
}

export function setCookieLines(response: NextResponse): string[] {
  return response.headers.getSetCookie();
}

export async function envelopeOf(response: NextResponse): Promise<{ error: string; code: string }> {
  return (await response.json()) as { error: string; code: string };
}
