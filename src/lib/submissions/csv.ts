import type { FormRow } from '@/lib/forms/repo';
import { listSubmissionsPage } from './repo';

/** D-T2: CSV = field label columns (fields_json order) + fixed audit columns. */

const FIXED_HEADERS = ['id', 'created_at', 'spam_score', 'notified_at', 'ip_hash'] as const;

export async function buildSubmissionsCsv(form: FormRow): Promise<string> {
  const fields = JSON.parse(form.fieldsJson) as { id: string; label: string }[];
  const headers = [...fields.map((f) => f.label), ...FIXED_HEADERS];
  const lines = [csvLine(headers)];
  let cursor: string | undefined;
  for (;;) {
    const page = await listSubmissionsPage(form.id, 'all', cursor);
    for (const row of page.items) {
      const data = JSON.parse(row.dataJson) as Record<string, string>;
      const values = fields.map((f) => data[f.id] ?? '');
      lines.push(csvLine([...values, row.id, iso(row.createdAt), String(row.spamScore), iso(row.notifiedAt), row.ipHash]));
    }
    if (!page.nextCursor) break;
    cursor = page.nextCursor;
  }
  return `${lines.join('\r\n')}\r\n`;
}

function iso(unixSeconds: number | null): string {
  return unixSeconds ? new Date(unixSeconds * 1000).toISOString() : '';
}

/** RFC 4180: quote when needed; embedded quotes doubled. */
function csvCell(value: string): string {
  if (/[",\r\n]/.test(value)) return `"${value.replace(/"/g, '""')}"`;
  return value;
}

function csvLine(values: string[]): string {
  return values.map(csvCell).join(',');
}
