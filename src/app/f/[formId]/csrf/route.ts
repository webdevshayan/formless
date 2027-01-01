import { NextRequest, NextResponse } from 'next/server';
import { withCors } from '@/lib/cors';
import { ApiError, apiHandler } from '@/lib/http';
import { findPublicForm } from '@/lib/forms/repo';
import { CSRF_COOKIE, CSRF_TTL_SECONDS, issueCsrfToken } from '@/lib/csrf';
import type { FormConfig, FormField } from '@/lib/forms/schema';

export const runtime = 'nodejs';

// QA (MED): DB-reading routes must never be statically snapshotted.
export const dynamic = 'force-dynamic';

interface RouteContext {
  params: Promise<{ formId: string }>;
}

/**
 * GET /f/{form-id}/csrf (api.md §2): {token} JSON + formless_csrf cookie + the
 * public form metadata the embed script needs to render (fields are not
 * submission data; Rule P1 covers submissions only — ADR-003 one-fetch flow).
 */
export async function GET(request: NextRequest, ctx: RouteContext): Promise<NextResponse> {
  return apiHandler(async () => {
    const { formId } = await ctx.params;
    const form = await findPublicForm(formId);
    if (!form) throw new ApiError(404, 'NOT_FOUND', 'Form not found');
    const fields = JSON.parse(form.fieldsJson) as FormField[];
    const config = JSON.parse(form.configJson) as FormConfig;
    const token = issueCsrfToken(formId);
    const response = NextResponse.json({
      token,
      fields,
      submitLabel: config.submit_label ?? 'Submit',
      honeypotEnabled: config.honeypot_enabled !== false,
    });
    response.cookies.set(CSRF_COOKIE, token, {
      httpOnly: true,
      secure: true,
      sameSite: 'none', // cross-origin embed needs the cookie to round-trip
      path: '/',
      maxAge: CSRF_TTL_SECONDS,
    });
    return withCors(response, request);
  });
}
