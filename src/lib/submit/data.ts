import type { FormField } from '@/lib/forms/schema';

/**
 * S-T7: payload validated against fields_json. Unknown keys dropped at the
 * boundary; values normalized to strings; required/email/select rules enforced.
 * An empty string counts as "not provided" — the embed script (ADR-003) posts
 * every named input, so untouched optional fields arrive as '' and must not
 * fail email/select validation; a required field still fails (S-T7).
 * The honeypot field is never part of stored data.
 */

export const HONEYPOT_FIELD = '_formless_check';

export type DataValidation =
  | { ok: true; values: Record<string, string> }
  | { ok: false; message: string };

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function validateSubmissionData(
  raw: Record<string, unknown>,
  fields: FormField[],
): DataValidation {
  const values: Record<string, string> = {};
  for (const field of fields) {
    const present = raw[field.id] !== undefined && raw[field.id] !== null;
    if (!present) {
      if (field.required) {
        return { ok: false, message: `Field "${field.label}" is required` };
      }
      continue;
    }
    const value = normalizeValue(raw[field.id]);
    if (value === '') {
      if (field.required) {
        return { ok: false, message: `Field "${field.label}" is required` };
      }
      continue;
    }
    if (field.type === 'email' && !EMAIL_PATTERN.test(value)) {
      return { ok: false, message: `Field "${field.label}" must be a valid email address` };
    }
    if (field.type === 'select' && !(field.options ?? []).includes(value)) {
      return { ok: false, message: `Field "${field.label}" must be one of the offered options` };
    }
    values[field.id] = value;
  }
  return { ok: true, values };
}

function normalizeValue(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return JSON.stringify(value);
}
