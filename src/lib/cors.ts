import { NextRequest, NextResponse } from 'next/server';

/**
 * CORS (api.md §2): ONLY /f/{form-id}/csrf and /f/{form-id}/submit emit CORS
 * headers — origin echo + credentials so the double-submit cookie can
 * round-trip in the embed script's credentials:'include' fetch. Every other
 * route stays origin-locked.
 */

export function withCors(response: NextResponse, request: NextRequest): NextResponse {
  const origin = request.headers.get('origin');
  if (origin) response.headers.set('Access-Control-Allow-Origin', origin);
  response.headers.set('Access-Control-Allow-Credentials', 'true');
  response.headers.set('Vary', 'Origin');
  return response;
}

export function preflightResponse(request: NextRequest): NextResponse {
  const response = new NextResponse(null, { status: 204 });
  withCors(response, request);
  response.headers.set('Access-Control-Allow-Methods', 'POST, OPTIONS');
  response.headers.set('Access-Control-Allow-Headers', 'content-type, x-csrf-token');
  response.headers.set('Access-Control-Max-Age', '600');
  return response;
}
