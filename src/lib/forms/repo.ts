import { asc, desc, eq } from 'drizzle-orm';
import { getDb } from '@/db/client';
import { forms } from '@/db/schema';
import type { FormConfig, FormField } from './schema';

/**
 * Owner-scoped form persistence (api.md §4). Every lookup filters by user_id:
 * a foreign form id is indistinguishable from a missing one → 404 (API-T4).
 */

export interface FormRow {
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

export interface FormDto {
  id: string;
  name: string;
  slug: string;
  fields: FormField[];
  config: FormConfig;
  quotaUsed: number;
  quotaPeriod: string;
  createdAt: string;
}

export function toFormDto(row: FormRow): FormDto {
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    fields: JSON.parse(row.fieldsJson) as FormField[],
    config: JSON.parse(row.configJson) as FormConfig,
    quotaUsed: row.quotaUsed,
    quotaPeriod: row.quotaPeriod,
    createdAt: new Date(row.createdAt * 1000).toISOString(),
  };
}

export async function findOwnedForm(formId: string, userId: string): Promise<FormRow | null> {
  const row = (
    await getDb().select().from(forms).where(eq(forms.id, formId)).limit(1)
  )[0];
  if (!row || row.userId !== userId) return null;
  return row as FormRow;
}

/** Public route lookup (form existence is public knowledge on /f/ routes). */
export async function findPublicForm(formId: string): Promise<FormRow | null> {
  const row = (
    await getDb().select().from(forms).where(eq(forms.id, formId)).limit(1)
  )[0];
  return row ? (row as FormRow) : null;
}

export async function listOwnedForms(userId: string): Promise<FormRow[]> {
  const rows = await getDb()
    .select()
    .from(forms)
    .where(eq(forms.userId, userId))
    .orderBy(desc(forms.createdAt), asc(forms.id));
  return rows as FormRow[];
}
