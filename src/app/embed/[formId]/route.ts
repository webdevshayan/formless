import { GET as fallbackGet } from '@/app/f/[formId]/route';
import type { NextRequest, NextResponse } from 'next/server';

/**
 * GET /embed/{form-id} — pure alias of GET /f/{form-id} (orchestrator ruling 1):
 * one route handler, two paths.
 */

interface RouteContext {
  params: Promise<{ formId: string }>;
}

export const runtime = 'nodejs';

// QA (MED): DB-reading routes must never be statically snapshotted.
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest, ctx: RouteContext): Promise<NextResponse> {
  return fallbackGet(request, ctx);
}
