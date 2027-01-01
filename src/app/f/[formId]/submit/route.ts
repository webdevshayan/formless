import { NextRequest, NextResponse } from 'next/server';
import { preflightResponse, withCors } from '@/lib/cors';
import { ApiError, apiHandler, errorResponse } from '@/lib/http';
import { parseJsonBody, clientIpFrom } from '@/lib/request';
import { effectiveQuota, incrementQuota, FREE_MONTHLY_LIMIT } from '@/lib/quota';
import { dispatchNotifications } from '@/lib/notify/dispatch';
import { TelegramProvider } from '@/lib/notify/telegram';
import { ResendEmailProvider } from '@/lib/notify/email';
import type { NotificationPayload } from '@/lib/notify/types';
import { findPublicForm, type FormRow } from '@/lib/forms/repo';
import { CSRF_COOKIE, csrfCheckPasses } from '@/lib/csrf';
import {
  isRateLimited,
  scoreWithVelocity,
  storeSubmission,
  validateOrThrow,
} from '@/lib/submit/pipeline';
import { HONEYPOT_FIELD, validateSubmissionData } from '@/lib/submit/data';
import { ipHash } from '@/lib/iphash';
import { nowSeconds } from '@/lib/auth/store';
import type { FormConfig, FormField } from '@/lib/forms/schema';

export const runtime = 'nodejs';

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
  if (await isRateLimited(form.id, ipHashValue)) {
    throw new ApiError(429, 'RATE_LIMITED', 'Too many submissions. Try again shortly.', 60);
  }

  const quota = effectiveQuota(form); // step 4 → 429 QUOTA_EXCEEDED
  if (quota.used >= FREE_MONTHLY_LIMIT) {
    throw new ApiError(429, 'QUOTA_EXCEEDED', 'Monthly submission quota reached', 3600);
  }

  const fields = JSON.parse(form.fieldsJson) as FormField[];
  const body = await parseJsonBody(request);
  const raw = dataObjectOf(body);
  const honeypotValue = typeof raw[HONEYPOT_FIELD] === 'string' ? raw[HONEYPOT_FIELD] : '';
  const values = validateOrThrow(validateSubmissionData(raw, fields)); // step 5 → 400

  const spam = await scoreWithVelocity(form.id, ipHashValue, honeypotValue, values, fields); // step 6
  const submissionId = await storeSubmission(form.id, values, ipHashValue, spam); // step 7
  await incrementQuota(form.id);

  await dispatchQuietly(form, submissionId, values, fields, spam.score); // step 8 (S-T10)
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
