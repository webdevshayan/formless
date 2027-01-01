import { NextRequest, NextResponse } from 'next/server';
import { ApiError, apiHandler } from '@/lib/http';
import { findPublicForm } from '@/lib/forms/repo';
import { fallbackPageHtml } from '@/lib/fallback/page';
import { CSRF_COOKIE, CSRF_TTL_SECONDS, issueCsrfToken } from '@/lib/csrf';

export const runtime = 'nodejs';

// QA (MED): DB-reading routes must never be statically snapshotted.
export const dynamic = 'force-dynamic';

interface RouteContext {
  params: Promise<{ formId: string }>;
}

/**
 * GET /f/{form-id} — iframe fallback page (api.md §2). Same-origin to the
 * submit endpoint; sets the formless_csrf cookie; mounts /embed.js which
 * re-fetches csrf and submits same-origin. Unknown form → 404 envelope.
 */
export async function GET(request: NextRequest, ctx: RouteContext): Promise<NextResponse> {
  return apiHandler(async () => {
    const { formId } = await ctx.params;
    const form = await findPublicForm(formId);
    if (!form) throw new ApiError(404, 'NOT_FOUND', 'Form not found');
    const token = issueCsrfToken(formId);
    const response = new NextResponse(fallbackPageHtml(formId, form.name), {
      status: 200,
      headers: {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'no-store',
        'x-frame-options': 'ALLOWALL',
        // QA MED (SEO): public form pages must not be indexed. /f/{id} is a
        // route handler (no page metadata), so noindex ships as a header —
        // crawlers can honor it because robots.txt does not disallow /f/.
        'x-robots-tag': 'noindex, nofollow',
      },
    });
    response.cookies.set(CSRF_COOKIE, token, {
      httpOnly: true,
      secure: true,
      sameSite: 'lax', // same-origin context inside the iframe
      path: '/',
      maxAge: CSRF_TTL_SECONDS,
    });
    return response;
  });
}
