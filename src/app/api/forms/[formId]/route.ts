import { eq } from 'drizzle-orm';
import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/db/client';
import { forms, notificationDeliveries, submissions } from '@/db/schema';
import { enforceSessionRateLimit, requireUser } from '@/lib/auth/guard';
import { ApiError, apiHandler } from '@/lib/http';
import { findOwnedForm, toFormDto, type FormRow } from '@/lib/forms/repo';
import { formUpdateSchema, type FormConfig, type FormField } from '@/lib/forms/schema';
import { parseJsonBody, parseWith } from '@/lib/request';

export const runtime = 'nodejs';

// QA (MED): DB-reading routes must never be statically snapshotted.
export const dynamic = 'force-dynamic';

interface RouteContext {
  params: Promise<{ formId: string }>;
}

export async function GET(request: NextRequest, ctx: RouteContext): Promise<NextResponse> {
  return apiHandler(async () => {
    const user = await requireUser(request);
    enforceSessionRateLimit(user.id, 'forms:get');
    const { formId } = await ctx.params;
    const row = await findOwnedFormOr404(formId, user.id);
    return NextResponse.json({ form: toFormDto(row) });
  });
}

export async function PATCH(request: NextRequest, ctx: RouteContext): Promise<NextResponse> {
  return apiHandler(async () => {
    const user = await requireUser(request);
    enforceSessionRateLimit(user.id, 'forms:patch');
    const { formId } = await ctx.params;
    const body = await parseJsonBody(request);
    if ('slug' in body) {
      throw new ApiError(400, 'VALIDATION_ERROR', 'slug is immutable after create');
    }
    const patch = parseWith(formUpdateSchema, body);
    const row = await findOwnedFormOr404(formId, user.id);
    const updated = await applyFormPatch(row, patch);
    return NextResponse.json({ form: toFormDto(updated) });
  });
}

export async function DELETE(request: NextRequest, ctx: RouteContext): Promise<NextResponse> {
  return apiHandler(async () => {
    const user = await requireUser(request);
    enforceSessionRateLimit(user.id, 'forms:delete');
    const { formId } = await ctx.params;
    await findOwnedFormOr404(formId, user.id);
    await deleteFormWithChildren(formId);
    return new NextResponse(null, { status: 204 });
  });
}

/** API-T4: foreign ids are indistinguishable from missing ones — no leak. */
async function findOwnedFormOr404(formId: string, userId: string): Promise<FormRow> {
  const row = await findOwnedForm(formId, userId);
  if (!row) throw new ApiError(404, 'NOT_FOUND', 'Form not found');
  return row;
}

interface FormPatch {
  name?: string;
  fields?: FormField[];
  config?: FormConfig;
}

async function applyFormPatch(row: FormRow, patch: FormPatch): Promise<FormRow> {
  const set = {
    name: patch.name ?? row.name,
    fieldsJson: patch.fields ? JSON.stringify(patch.fields) : row.fieldsJson,
    configJson: patch.config ? JSON.stringify(patch.config) : row.configJson,
  };
  const rows = await getDb().update(forms).set(set).where(eq(forms.id, row.id)).returning();
  return rows[0] as FormRow;
}

/** Belt-and-braces for FK-T1: children are removed explicitly so the route is
 *  deterministic even where PRAGMA foreign_keys is not enforced. */
async function deleteFormWithChildren(formId: string): Promise<void> {
  await getDb().transaction(async (tx) => {
    await tx.delete(notificationDeliveries).where(eq(notificationDeliveries.formId, formId));
    await tx.delete(submissions).where(eq(submissions.formId, formId));
    await tx.delete(forms).where(eq(forms.id, formId));
  });
}
