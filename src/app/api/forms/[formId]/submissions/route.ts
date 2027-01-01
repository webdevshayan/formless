import { NextRequest, NextResponse } from 'next/server';
import { enforceSessionRateLimit, requireUser } from '@/lib/auth/guard';
import { ApiError, apiHandler } from '@/lib/http';
import { findOwnedForm } from '@/lib/forms/repo';
import { listSubmissionsPage, toSubmissionDto } from '@/lib/submissions/repo';

export const runtime = 'nodejs';

// QA (MED): DB-reading routes must never be statically snapshotted.
export const dynamic = 'force-dynamic';

interface RouteContext {
  params: Promise<{ formId: string }>;
}

/** api.md §4: ?status=ham|spam|all&cursor= — 50/page, created_at DESC. */
export async function GET(request: NextRequest, ctx: RouteContext): Promise<NextResponse> {
  return apiHandler(async () => {
    const user = await requireUser(request);
    enforceSessionRateLimit(user.id, 'subs:list');
    const { formId } = await ctx.params;
    if (!(await findOwnedForm(formId, user.id))) {
      throw new ApiError(404, 'NOT_FOUND', 'Form not found');
    }
    const url = new URL(request.url);
    const status = url.searchParams.get('status') ?? 'all';
    const cursor = url.searchParams.get('cursor') ?? undefined;
    const page = await listSubmissionsPage(formId, status, cursor);
    return NextResponse.json({
      submissions: page.items.map(toSubmissionDto),
      nextCursor: page.nextCursor,
    });
  });
}
