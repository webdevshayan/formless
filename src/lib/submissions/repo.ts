import { and, desc, eq, lt, sql } from 'drizzle-orm';
import { getDb } from '@/db/client';
import { submissions } from '@/db/schema';
import { ApiError } from '@/lib/http';

/**
 * Owner-scoped submission reads (api.md §4). Cursor pagination on
 * (created_at DESC, id DESC), 50/page. spam ≥ 70 = spam filter bucket (ADR-002
 * delivery-suppression threshold).
 */

export const PAGE_SIZE = 50;
export const SPAM_BUCKET_MIN = 70;

export interface SubmissionRow {
  id: string;
  formId: string;
  dataJson: string;
  ipHash: string;
  spamScore: number;
  spamFlags: string;
  createdAt: number;
  notifiedAt: number | null;
}

export interface SubmissionDto {
  id: string;
  data: Record<string, string>;
  ipHash: string;
  spamScore: number;
  spamFlags: string[];
  createdAt: string;
  notifiedAt: string | null;
}

export function toSubmissionDto(row: SubmissionRow): SubmissionDto {
  return {
    id: row.id,
    data: JSON.parse(row.dataJson) as Record<string, string>,
    ipHash: row.ipHash,
    spamScore: row.spamScore,
    spamFlags: JSON.parse(row.spamFlags) as string[],
    createdAt: new Date(row.createdAt * 1000).toISOString(),
    notifiedAt: row.notifiedAt ? new Date(row.notifiedAt * 1000).toISOString() : null,
  };
}

function statusCondition(formId: string, status: string) {
  const base = eq(submissions.formId, formId);
  if (status === 'spam') return and(base, sql`${submissions.spamScore} >= ${SPAM_BUCKET_MIN}`);
  if (status === 'ham') return and(base, sql`${submissions.spamScore} < ${SPAM_BUCKET_MIN}`);
  return base;
}

export async function listSubmissionsPage(
  formId: string,
  status: string,
  cursor: string | undefined,
): Promise<{ items: SubmissionRow[]; nextCursor: string | null }> {
  let cursorCondition;
  if (cursor) {
    const { createdAt, id } = decodeCursor(cursor);
    cursorCondition = sql`(${submissions.createdAt} < ${createdAt} OR (${submissions.createdAt} = ${createdAt} AND ${submissions.id} < ${id}))`;
  }
  const where = cursorCondition
    ? and(statusCondition(formId, status), cursorCondition)
    : statusCondition(formId, status);
  const rows = await getDb()
    .select()
    .from(submissions)
    .where(where)
    .orderBy(desc(submissions.createdAt), desc(submissions.id))
    .limit(PAGE_SIZE + 1);
  const page = rows.slice(0, PAGE_SIZE) as unknown as SubmissionRow[];
  const last = page[page.length - 1];
  const nextCursor = rows.length > PAGE_SIZE && last ? encodeCursor(last.createdAt, last.id) : null;
  return { items: page, nextCursor };
}

function encodeCursor(createdAt: number, id: string): string {
  return Buffer.from(`${createdAt}|${id}`, 'utf8').toString('base64url');
}

function decodeCursor(cursor: string): { createdAt: number; id: string } {
  try {
    const [createdAtRaw, id] = Buffer.from(cursor, 'base64url').toString('utf8').split('|');
    const createdAt = Number(createdAtRaw);
    if (!Number.isInteger(createdAt) || !id) throw new Error('bad cursor');
    return { createdAt, id };
  } catch {
    throw new ApiError(400, 'VALIDATION_ERROR', 'Invalid cursor');
  }
}
