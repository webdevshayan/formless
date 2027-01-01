import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  EnvValidationError,
  getEnv,
  parseEnv,
  resetEnvForTests,
} from '@/lib/env';
import { TEST_ENCRYPTION_KEY } from './paths';

const BASE = {
  DATABASE_URL: 'file:./scratch.db',
  ENCRYPTION_KEY: TEST_ENCRYPTION_KEY,
};

function without(name: keyof typeof BASE): Record<string, unknown> {
  const env = { ...BASE };
  delete env[name];
  return env;
}

describe('env validation — E-T1 boot fails naming the variable', () => {
  it('throws naming DATABASE_URL when it is missing', () => {
    expect(() => parseEnv(without('DATABASE_URL'))).toThrow(EnvValidationError);
    expect(() => parseEnv(without('DATABASE_URL'))).toThrow(/DATABASE_URL/);
  });

  it('throws naming ENCRYPTION_KEY when it is missing', () => {
    expect(() => parseEnv(without('ENCRYPTION_KEY'))).toThrow(EnvValidationError);
    expect(() => parseEnv(without('ENCRYPTION_KEY'))).toThrow(/ENCRYPTION_KEY/);
  });

  it('throws naming ENCRYPTION_KEY when it is not exactly 32 bytes', () => {
    const cases = ['too-short', 'a'.repeat(63), 'z'.repeat(32) === '' ? '' : 'é'.repeat(31) + 'x'];
    for (const key of cases) {
      expect(() => parseEnv({ ...BASE, ENCRYPTION_KEY: key })).toThrow(/ENCRYPTION_KEY/);
    }
  });

  it('accepts a 32-char UTF-8 string as ENCRYPTION_KEY', () => {
    const env = parseEnv({ ...BASE, ENCRYPTION_KEY: 'k'.repeat(32) });
    expect(env.encryptionKey.length).toBe(32);
    expect(env.encryptionKey.equals(Buffer.from('k'.repeat(32), 'utf8'))).toBe(true);
  });

  it('accepts a 64-hex ENCRYPTION_KEY decoded to 32 bytes', () => {
    const env = parseEnv({ ...BASE, ENCRYPTION_KEY: TEST_ENCRYPTION_KEY });
    expect(env.encryptionKey.length).toBe(32);
  });

  it('throws naming DATABASE_AUTH_TOKEN for a remote URL without a token', () => {
    const env = { ...BASE, DATABASE_URL: 'libsql://mydb.turso.io' };
    expect(() => parseEnv(env)).toThrow(/DATABASE_AUTH_TOKEN/);
  });

  it('accepts a remote URL with a token and a file: URL without one', () => {
    expect(parseEnv({ ...BASE, DATABASE_URL: 'libsql://mydb.turso.io', DATABASE_AUTH_TOKEN: 'tok' }).databaseUrl)
      .toBe('libsql://mydb.turso.io');
    expect(parseEnv(BASE).databaseAuthToken).toBeUndefined();
  });

  it('reports every missing required variable in one error', () => {
    expect(() => parseEnv({})).toThrow(/DATABASE_URL.*ENCRYPTION_KEY|ENCRYPTION_KEY.*DATABASE_URL/s);
  });
});

describe('env degradation flags — E-T2 optional-absent warning + flags', () => {
  afterEach(() => {
    resetEnvForTests();
    vi.restoreAllMocks();
  });

  it('flags all providers unconfigured when optional vars are absent', () => {
    const env = parseEnv(BASE);
    expect(env.flags).toEqual({ telegram: false, email: false, llm: false });
  });

  it('flags a provider configured when its key is present', () => {
    const env = parseEnv({
      ...BASE,
      TELEGRAM_BOT_TOKEN: 't',
      RESEND_API_KEY: 'r',
      OPENROUTER_API_KEY: 'o',
      APP_URL: 'https://formless.example',
    });
    expect(env.flags).toEqual({ telegram: true, email: true, llm: true });
    expect(env.appUrl).toBe('https://formless.example');
  });

  it('emits one warning line per absent optional var, once, from getEnv()', () => {
    const warnings: string[] = [];
    const spy = vi.spyOn(console, 'warn').mockImplementation((...args) => {
      warnings.push(args.join(' '));
    });
    getEnv();
    getEnv(); // memoized — no duplicate warnings
    expect(spy).toHaveBeenCalledTimes(4);
    const joined = warnings.join('\n');
    expect(joined).toContain('TELEGRAM_BOT_TOKEN');
    expect(joined).toContain('RESEND_API_KEY');
    expect(joined).toContain('OPENROUTER_API_KEY');
    expect(joined).toContain('APP_URL');
    expect(joined).toMatch(/\[env\]/);
  });

  it('no warning lines for optional vars that are present', () => {
    process.env.TELEGRAM_BOT_TOKEN = 't';
    const spy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    getEnv();
    const joined = spy.mock.calls.map((c) => c.join(' ')).join('\n');
    expect(joined).not.toContain('TELEGRAM_BOT_TOKEN');
    delete process.env.TELEGRAM_BOT_TOKEN;
  });
});
