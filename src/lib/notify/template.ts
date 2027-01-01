import type { NotificationPayload } from './types';

/**
 * Plain-text message template (notifications.md §2). parse_mode is OMITTED —
 * user content is never interpolated into HTML/Markdown, so nothing can break
 * Telegram's parser (N-T3). Truncation: 500 chars/field, 20 fields, ≤ 4000 total.
 */

const MAX_FIELD_VALUE_CHARS = 500;
const MAX_FIELDS = 20;
const MAX_MESSAGE_CHARS = 4000;

export function renderPlainText(payload: NotificationPayload): string {
  const header = `[Formless] ${payload.formName}`;
  const lines = payload.fields
    .slice(0, MAX_FIELDS)
    .map((f) => `${f.label}: ${truncate(f.value, MAX_FIELD_VALUE_CHARS)}`);
  const footer = `score: ${payload.spamScore}/100 · ${payload.receivedAt.toISOString()}`;
  const overflow = payload.fields.length - MAX_FIELDS;
  if (overflow > 0) lines.push(`… ${overflow} more field(s) omitted`);
  const body = [header, ...lines, footer].join('\n');
  if (body.length <= MAX_MESSAGE_CHARS) return body;
  return trimToLimit(header, lines, footer);
}

function trimToLimit(header: string, lines: string[], footer: string): string {
  let kept = lines;
  while ([header, ...kept, footer].join('\n').length > MAX_MESSAGE_CHARS && kept.length > 1) {
    kept = kept.slice(0, -1);
  }
  const omitted = lines.length - kept.length;
  if (omitted > 0) kept = [...kept, `… ${omitted} field(s) omitted for length`];
  return [header, ...kept, footer].join('\n');
}

export function truncate(value: string, max: number): string {
  return value.length <= max ? value : `${value.slice(0, max - 1)}…`;
}
