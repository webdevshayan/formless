import { NextRequest, NextResponse } from 'next/server';
import { enforceSessionRateLimit, requireUser } from '@/lib/auth/guard';
import { ApiError, apiHandler } from '@/lib/http';
import { findOwnedForm } from '@/lib/forms/repo';
import { buildSubmissionsCsv } from '@/lib/submissions/csv';

export const runtime = 'nodejs';

// QA (MED): DB-reading routes must never be statically snapshotted.
export const dynamic = 'force-dynamic';

interface RouteContext {
  params: Promise<{ formId: string }>;
}

/** D-T2: text/csv export; headers = field labels + id, created_at, spam_score, notified_at, ip_hash. */
export async function GET(request: NextRequest, ctx: RouteContext): Promise<NextResponse> {
  return apiHandler(async () => {
    const user = await requireUser(request);
    enforceSessionRateLimit(user.id, 'subs:csv');
    const { formId } = await ctx.params;
    const form = await findOwnedForm(formId, user.id);
    if (!form) throw new ApiError(404, 'NOT_FOUND', 'Form not found');
    const csv = await buildSubmissionsCsv(form);
    return new NextResponse(csv, {
      status: 200,
      headers: {
        'content-type': 'text/csv; charset=utf-8',
        'content-disposition': `attachment; filename="submissions-${formId}.csv"`,
      },
    });
  });
}
