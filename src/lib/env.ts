import { z } from 'zod';

/**
 * Environment contract (plan.md §4): required vars fail fast at boot naming the
 * variable (E-T1); optional vars absent produce one warning line + degraded
 * flags (E-T2). No defaults that mask a missing key.
 */

export class EnvValidationError extends Error {
  constructor(readonly problems: string[]) {
    super(`Invalid environment: ${problems.join('; ')}`);
    this.name = 'EnvValidationError';
  }
}

export interface DegradedFlags {
  /** TELEGRAM_BOT_TOKEN present → live Telegram delivery possible. */
  telegram: boolean;
  /** RESEND_API_KEY present → live email delivery possible. */
  email: boolean;
  /** OPENROUTER_API_KEY present → LLM spam scoring on (ADR-002). */
  llm: boolean;
}

export interface FormlessEnv {
  databaseUrl: string;
  databaseAuthToken?: string;
  encryptionKey: Buffer;
  appUrl?: string;
  flags: DegradedFlags;
}

const REQUIRED_VARS = ['DATABASE_URL', 'ENCRYPTION_KEY'] as const;

const schema = z.object({
  DATABASE_URL: z.string().min(1),
  DATABASE_AUTH_TOKEN: z.string().min(1).optional(),
  ENCRYPTION_KEY: z.string().min(1),
  APP_URL: z.string().min(1).optional(),
  TELEGRAM_BOT_TOKEN: z.string().min(1).optional(),
  TELEGRAM_CHAT_ID: z.string().min(1).optional(),
  RESEND_API_KEY: z.string().min(1).optional(),
  OPENROUTER_API_KEY: z.string().min(1).optional(),
});

type RawEnv = z.infer<typeof schema>;

/** ENCRYPTION_KEY must be exactly 32 bytes: 64 hex chars or a 32-char UTF-8 string. */
export function normalizeEncryptionKey(raw: string): Buffer | null {
  if (/^[0-9a-fA-F]{64}$/.test(raw)) return Buffer.from(raw, 'hex');
  if (Buffer.byteLength(raw, 'utf8') === 32) return Buffer.from(raw, 'utf8');
  return null;
}

function isRemoteDatabaseUrl(url: string): boolean {
  return !url.startsWith('file:');
}

function collectProblems(raw: Record<string, unknown>): string[] {
  const parsed = schema.safeParse(raw);
  const problems: string[] = [];
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      problems.push(`${issue.path.join('.')}: ${issue.message}`);
    }
  }
  for (const name of REQUIRED_VARS) {
    if (!raw[name]) problems.push(`${name}: required but missing (E-T1)`);
  }
  const key = typeof raw.ENCRYPTION_KEY === 'string' ? raw.ENCRYPTION_KEY : '';
  if (key && !normalizeEncryptionKey(key)) {
    problems.push('ENCRYPTION_KEY: must be exactly 32 bytes (64-hex chars or a 32-char string)');
  }
  const dbUrl = typeof raw.DATABASE_URL === 'string' ? raw.DATABASE_URL : '';
  if (isRemoteDatabaseUrl(dbUrl) && !raw.DATABASE_AUTH_TOKEN) {
    problems.push('DATABASE_AUTH_TOKEN: required when DATABASE_URL is a remote (Turso) URL (E-T1)');
  }
  return problems;
}

function degradedFlags(raw: RawEnv): DegradedFlags {
  return {
    telegram: Boolean(raw.TELEGRAM_BOT_TOKEN),
    email: Boolean(raw.RESEND_API_KEY),
    llm: Boolean(raw.OPENROUTER_API_KEY),
  };
}

function warnOptionalEnv(raw: RawEnv): void {
  if (!raw.APP_URL) {
    console.warn('[env] APP_URL absent — embed script URLs fall back to the request origin (E-T2)');
  }
  if (!raw.TELEGRAM_BOT_TOKEN) {
    console.warn('[env] TELEGRAM_BOT_TOKEN absent — telegram notifications run degraded (ADR-001, E-T2)');
  }
  if (!raw.RESEND_API_KEY) {
    console.warn('[env] RESEND_API_KEY absent — email notifications run as skipped stub (ADR-001, E-T2)');
  }
  if (!raw.OPENROUTER_API_KEY) {
    console.warn('[env] OPENROUTER_API_KEY absent — LLM spam scoring off, heuristics only (ADR-002, E-T2)');
  }
}

export function parseEnv(raw: Record<string, unknown>): FormlessEnv {
  const problems = collectProblems(raw);
  if (problems.length > 0) throw new EnvValidationError(problems);
  const parsed = schema.parse(raw);
  return {
    databaseUrl: parsed.DATABASE_URL,
    databaseAuthToken: parsed.DATABASE_AUTH_TOKEN,
    encryptionKey: normalizeEncryptionKey(parsed.ENCRYPTION_KEY) as Buffer,
    appUrl: parsed.APP_URL,
    flags: degradedFlags(parsed),
  };
}

let cached: FormlessEnv | undefined;

/** Memoized env accessor; first call validates and emits E-T2 warnings once. */
export function getEnv(): FormlessEnv {
  if (!cached) {
    const parsed = schema.parse(process.env);
    cached = parseEnv(process.env);
    warnOptionalEnv(parsed);
  }
  return cached;
}

/** Boot-time gate (E-T1): instrumentation.ts calls this so a missing required
 *  variable kills server startup with a message naming the variable. */
export function validateBootEnv(): void {
  parseEnv(process.env);
}

export function resetEnvForTests(): void {
  cached = undefined;
}
