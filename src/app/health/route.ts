import { NextResponse } from 'next/server';
import { pingDb } from '@/db/ping';
import { errorResponse } from '@/lib/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** E-T6 / API-T7: 200 {status:'ok', db:'up'}; ping failure → 503 envelope. */
export async function GET(): Promise<NextResponse> {
  try {
    await pingDb();
    return NextResponse.json({ status: 'ok', db: 'up' });
  } catch (e) {
    console.error('[health] db ping failed:', e);
    return errorResponse(503, 'INTERNAL', 'Internal error');
  }
}
