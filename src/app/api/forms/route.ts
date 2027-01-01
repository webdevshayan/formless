import { randomUUID } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/db/client';
import { forms } from '@/db/schema';
import { enforceSessionRateLimit, requireUser } from '@/lib/auth/guard';
import { nowSeconds } from '@/lib/auth/store';
import { isUniqueConstraintViolation } from '@/lib/db/errors';
import { ApiError, apiHandler } from '@/lib/http';
import { listOwnedForms, toFormDto, type FormRow } from '@/lib/forms/repo';
import { formCreateSchema, type FormConfig, type FormField } from '@/lib/forms/schema';
import { makeSlug } from '@/lib/forms/slug';
import { parseJsonBody, parseWith } from '@/lib/request';

export const runtime = 'nodejs';

// QA (MED): DB-reading routes must never be statically snapshotted.
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest): Promise<NextResponse> {
  return apiHandler(async () => {
    const user = await requireUser(request);
    enforceSessionRateLimit(user.id, 'forms:list');
    const rows = await listOwnedForms(user.id);
    return NextResponse.json({ forms: rows.map(toFormDto) });
  });
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  return apiHandler(async () => {
    const user = await requireUser(request);
    enforceSessionRateLimit(user.id, 'forms:create');
    const body = parseWith(formCreateSchema, await parseJsonBody(request));
    const row = await insertFormWithSlugRetry(user.id, body.name, body.fields, body.config);
    return NextResponse.json({ form: toFormDto(row) }, { status: 201 });
  });
}

const SLUG_ATTEMPTS = 5;

interface FormInsertValues {
  id: string;
  userId: string;
  name: string;
  slug: string;
  fieldsJson: string;
  configJson: string;
  quotaUsed: number;
  quotaPeriod: string;
  createdAt: number;
}

/** F-T6: slug UNIQUE enforced; collisions regenerate a new slug and retry. */
async function insertFormWithSlugRetry(
  userId: string,
  name: string,
  fields: FormField[],
  config?: FormConfig,
): Promise<FormRow> {
  const base: Omit<FormInsertValues, 'slug'> = {
    id: randomUUID(),
    userId,
    name,
    fieldsJson: JSON.stringify(fields),
    configJson: JSON.stringify(config ?? {}),
    quotaUsed: 0,
    quotaPeriod: '',
    createdAt: nowSeconds(),
  };
  for (let attempt = 0; attempt < SLUG_ATTEMPTS; attempt++) {
    try {
      const rows = await getDb()
        .insert(forms)
        .values({ ...base, slug: makeSlug(name) })
        .returning();
      return rows[0] as FormRow;
    } catch (e) {
      if (!isUniqueConstraintViolation(e, 'forms.slug')) throw e;
    }
  }
  throw new ApiError(500, 'INTERNAL', 'Could not allocate a unique slug');
}
