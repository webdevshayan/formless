/** libsql constraint violations arrive wrapped (DrizzleQueryError → LibsqlError →
 *  SqliteError), so the marker can sit anywhere in the cause chain. */
export function isUniqueConstraintViolation(e: unknown, table: string): boolean {
  let cur: unknown = e;
  while (cur) {
    const asError = cur as { message?: unknown; cause?: unknown };
    const message = typeof asError.message === 'string' ? asError.message : '';
    if (message.includes(`UNIQUE constraint failed: ${table}`)) return true;
    cur = asError.cause;
  }
  return false;
}
