import { after } from 'next/server';
import { NextRequest, NextResponse } from 'next/server';
import { preflightResponse, withCors } from '@/lib/cors';
import { ApiError, apiHandler, errorResponse } from '@/lib/http';
import { parseJsonBody, clientIpFrom } from '@/lib/request';
import { releaseQuota, reserveQuota } from '@/lib/quota';
import { dispatchNotifications } from '@/lib/notify/dispatch';
import { TelegramProvider } from '@/lib/notify/telegram';
import { ResendEmailProvider } from '@/lib/notify/email';
import type { NotificationPayload } from '@/lib/notify/types';
import { findPublicForm, type FormRow } from '@/lib/forms/repo';
import { CSRF_COOKIE, csrfCheckPasses } from '@/lib/csrf';
import {
  enforceSubmitRateLimit,
  scoreWithVelocity,
  storeSubmission,
  validateOrThrow,
} from '@/lib/submit/pipeline';
import { HONEYPOT_FIELD, validateSubmissionData } from '@/lib/submit/data';
import { ipHash } from '@/lib/iphash';
import { nowSeconds } from '@/lib/auth/store';
import type { SpamResult } from '@/lib/spam/scorer';
import type { FormConfig, FormField } from '@/lib/forms/schema';

export const runtime = 'nodejs';

// QA (MED): DB-reading routes must never be statically snapshotted.
export const dynamic = 'force-dynamic';

interface RouteContext {
  params: Promise<{ formId: string }>;
}

/** API-T1: the submit endpoint accepts POST (+ OPTIONS) only. */
export async function GET(): Promise<NextResponse> {
  return errorResponse(405, 'METHOD_NOT_ALLOWED', 'Use POST to submit this form');
}

export async function OPTIONS(request: NextRequest, ctx: RouteContext): Promise<NextResponse> {
  await ctx.params;
  return preflightResponse(request);
}

export async function POST(request: NextRequest, ctx: RouteContext): Promise<NextResponse> {
  return apiHandler(async () => withCors(await submitPipeline(request, await ctx.params), request));
}

/** api.md §5 — ordered steps, each short-circuiting with its envelope. */
async function submitPipeline(
  request: NextRequest,
  params: { formId: string },
): Promise<NextResponse> {
  const form = await findPublicForm(params.formId); // step 1 → 404
  if (!form) throw new ApiError(404, 'NOT_FOUND', 'Form not found');

  const headerToken = request.headers.get('x-csrf-token') ?? ''; // step 2 → 403
  const cookieToken = request.cookies.get(CSRF_COOKIE)?.value;
  if (!csrfCheckPasses(headerToken, cookieToken, form.id)) {
    throw new ApiError(403, 'CSRF_INVALID', 'Missing or invalid CSRF token');
  }

  const ipHashValue = ipHash(clientIpFrom(request)); // step 3 → 429
  // Atomic: the hit is recorded FIRST and the window count is enforced inside
  // the same statement — a parallel burst can never all read a stale count.
  await enforceSubmitRateLimit(form.id, ipHashValue);

  // step 4 → 429 QUOTA_EXCEEDED. Atomic conditional increment (guard evaluated
  // with the increment under the write lock) — can never accept 51 at a limit
  // of 50, unlike the old read-then-increment pattern.
  if (!(await reserveQuota(form.id))) {
    throw new ApiError(429, 'QUOTA_EXCEEDED', 'Monthly submission quota reached', 3600);
  }

  let fields: FormField[];
  let values: Record<string, string>;
  let spam: SpamResult;
  let submissionId: string;
  try {
    fields = JSON.parse(form.fieldsJson) as FormField[];
    const body = await parseJsonBody(request);
    const raw = dataObjectOf(body);
    const honeypotValue = typeof raw[HONEYPOT_FIELD] === 'string' ? raw[HONEYPOT_FIELD] : '';
    values = validateOrThrow(validateSubmissionData(raw, fields)); // step 5 → 400

    spam = await scoreWithVelocity(form.id, ipHashValue, honeypotValue, values, fields); // step 6
    submissionId = await storeSubmission(form.id, values, ipHashValue, spam); // step 7
  } catch (e) {
    // The reservation must not outlive a rejected request (Q-T1: quota counts
    // accepted submissions only).
    await releaseQuota(form.id);
    throw e;
  }

  dispatchAfterResponse(form, submissionId, values, fields, spam.score); // step 8 (S-T10)
  return NextResponse.json({ ok: true, id: submissionId }, { status: 202 });
}

function dataObjectOf(body: Record<string, unknown>): Record<string, unknown> {
  const data = body.data;
  return data && typeof data === 'object' && !Array.isArray(data)
    ? (data as Record<string, unknown>)
    : {};
}

/** Fire-and-forget within the request; outcome NEVER changes the 202 (S-T10). */
async function dispatchQuietly(
  form: FormRow,
  submissionId: string,
  values: Record<string, string>,
  fields: FormField[],
  spamScore: number,
): Promise<void> {
  const config = JSON.parse(form.configJson) as FormConfig;
  const payload: NotificationPayload = {
    formId: form.id,
    formName: form.name,
    submissionId,
    fields: fields.map((f) => ({ label: f.label, value: values[f.id] ?? '' })),
    spamScore,
    receivedAt: new Date(nowSeconds() * 1000),
  };
  try {
    await dispatchNotifications(payload, [new TelegramProvider(), new ResendEmailProvider()], config);
  } catch (e) {
    console.error('[submit] dispatch failed (submission still stored):', e);
  }
}

/**
 * Step 8 (QA MED): notifications no longer run inside the request path — the
 * submit latency no longer includes provider round-trips. Uses next/server
 * `after` (waitUntil on Vercel); where no request scope exists (direct handler
 * invocation in tests, non-Next runtimes) it degrades to fire-and-forget with
 * a logged .catch — the same containment pattern as dispatchQuietly.
 */
function dispatchAfterResponse(
  form: FormRow,
  submissionId: string,
  values: Record<string, string>,
  fields: FormField[],
  spamScore: number,
): void {
  const task = () => dispatchQuietly(form, submissionId, values, fields, spamScore);
  try {
    after(task);
  } catch {
    void task().catch((e) => console.error('[submit] post-response dispatch failed:', e));
  }
}
