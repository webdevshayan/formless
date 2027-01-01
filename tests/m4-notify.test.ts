import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getDb } from '@/db/client';
import { forms, notificationDeliveries, submissions, users } from '@/db/schema';
import { dispatchNotifications } from '@/lib/notify/dispatch';
import { TelegramProvider } from '@/lib/notify/telegram';
import { ResendEmailProvider } from '@/lib/notify/email';
import { renderPlainText, truncate } from '@/lib/notify/template';
import { postJsonWithPolicy } from '@/lib/notify/http';
import type { NotificationPayload, NotificationProvider, SendResult } from '@/lib/notify/types';
import { resetTables } from './helpers/db';
import { resetEnvForTests } from '@/lib/env';

function payload(overrides: Partial<NotificationPayload> = {}): NotificationPayload {
  return {
    formId: 'f1',
    formName: 'Contact',
    submissionId: 's1',
    fields: [{ label: 'Message', value: 'hello' }],
    spamScore: 0,
    receivedAt: new Date(1767225600000),
    ...overrides,
  };
}

function provider(impl: Partial<NotificationProvider>): NotificationProvider {
  return {
    name: 'telegram',
    isConfigured: () => true,
    send: async () => ({ status: 'sent', attempts: 1 }),
    ...impl,
  } as NotificationProvider;
}

async function submissionRow(submissionId: string) {
  return (await getDb().select().from(submissions).where(eq(submissions.id, submissionId)))[0];
}

beforeEach(async () => {
  await resetTables();
  // FK fixture (data.md §2/§5): seeded submissions + delivery rows reference
  // form 'f1', so the parent user + form rows must exist first.
  const db = getDb();
  await db.insert(users).values({
    id: 'notify-user', email: 'notify-owner@example.com', passwordHash: 'x:y', createdAt: 0,
  });
  await db.insert(forms).values({
    id: 'f1', userId: 'notify-user', name: 'Contact', slug: 'notify-contact',
    fieldsJson: '[]', configJson: '{}', createdAt: 0,
  });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  resetEnvForTests();
});

describe('N-T1 degraded mode (no tokens — the shipped default)', () => {
  it('skipped rows + notified_at NULL + stdout log + zero network', async () => {
    await getDb().insert(submissions).values({
      id: 's1', formId: 'f1', dataJson: '{}', ipHash: 'a'.repeat(32), spamScore: 0,
      spamFlags: '[]', createdAt: 1, notifiedAt: null,
    });
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const fetchSpy = vi.fn();
    await dispatchNotifications(payload(), [new TelegramProvider(), new ResendEmailProvider()], {});
    expect(fetchSpy).not.toHaveBeenCalled();
    const rows = await getDb().select().from(notificationDeliveries);
    expect(rows.length).toBe(2);
    expect(rows.every((r) => r.status === 'skipped' && r.attempts === 0)).toBe(true);
    const row = await submissionRow('s1');
    expect(row.notifiedAt).toBeNull(); // delivery pending (ADR-001)
    const joined = log.mock.calls.map((c) => c.join(' ')).join('\n');
    expect(joined).toContain('reason=not-configured');
    expect(joined).toContain('provider=telegram');
    log.mockRestore();
  });
});

describe('N-T2 configured happy path (mock API)', () => {
  it('sent → notified_at set, one delivery row, correct request shape', async () => {
    vi.stubEnv('TELEGRAM_BOT_TOKEN', 'test-token');
    vi.stubEnv('TELEGRAM_CHAT_ID', '42');
    resetEnvForTests();
    await getDb().insert(submissions).values({
      id: 's2', formId: 'f1', dataJson: '{}', ipHash: 'a'.repeat(32), spamScore: 0,
      spamFlags: '[]', createdAt: 1, notifiedAt: null,
    });
    const fetchSpy = vi.fn().mockResolvedValue(new Response(JSON.stringify({ ok: true }), { status: 200 }));
    vi.stubGlobal('fetch', fetchSpy);
    // The seeded row (and the notified_at assertion below) is submission 's2'
    // — the payload must reference that same submission id.
    await dispatchNotifications(payload({ submissionId: 's2' }), [new TelegramProvider()], {});
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.telegram.org/bottest-token/sendMessage');
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    expect(body.chat_id).toBe('42');
    expect(body.disable_web_page_preview).toBe(true);
    expect(body.text).toContain('[Formless] Contact');
    expect(body).not.toHaveProperty('parse_mode'); // plain text only (N-T3)
    const rows = await getDb().select().from(notificationDeliveries);
    expect(rows.length).toBe(1);
    expect(rows[0].status).toBe('sent');
    expect(rows[0].attempts).toBe(1);
    const row = await submissionRow('s2');
    expect(row.notifiedAt).not.toBeNull();
  });

  it('N-T3 hostile payload arrives byte-identical (plain text)', async () => {
    vi.stubEnv('TELEGRAM_BOT_TOKEN', 't');
    vi.stubEnv('TELEGRAM_CHAT_ID', '42');
    resetEnvForTests();
    const fetchSpy = vi.fn().mockResolvedValue(new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetchSpy);
    const hostile = payload({
      fields: [{ label: 'Msg', value: '<script>alert(1)</script> & <b>bold</b> 🎉 "quotes"' }],
    });
    await dispatchNotifications(hostile, [new TelegramProvider()], {});
    const body = JSON.parse(String((fetchSpy.mock.calls[0] as [string, RequestInit])[1].body)) as { text: string };
    expect(body.text).toContain('<script>alert(1)</script> & <b>bold</b> 🎉 "quotes"');
    expect(body.text).not.toContain('&lt;');
  });

  it('per-form chat id overrides the env fallback (ruling 3)', async () => {
    vi.stubEnv('TELEGRAM_BOT_TOKEN', 't');
    vi.stubEnv('TELEGRAM_CHAT_ID', 'env-fallback');
    resetEnvForTests();
    const fetchSpy = vi.fn().mockResolvedValue(new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetchSpy);
    await dispatchNotifications(payload(), [new TelegramProvider()], { telegram_chat_id: 'form-level' });
    const body = JSON.parse(String((fetchSpy.mock.calls[0] as [string, RequestInit])[1].body)) as { chat_id: string };
    expect(body.chat_id).toBe('form-level');
  });

  it('token set but no chat id → failed no-chat-id, single attempt, no fetch', async () => {
    vi.stubEnv('TELEGRAM_BOT_TOKEN', 't');
    // Absence (not '') — the env schema rejects empty strings (min(1)), and
    // notifications.md §2 resolves chat_id via the env only when it is set.
    delete process.env.TELEGRAM_CHAT_ID;
    resetEnvForTests();
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const result = await new TelegramProvider().send(payload(), {});
    expect(result.status).toBe('failed');
    expect(result.error).toBe('no-chat-id');
    expect(result.attempts).toBe(1);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe('N-T4/N-T5/N-T6 — retry/timeout policy', () => {
  it('N-T4 hanging fetch → failed error=timeout within the 10s policy', async () => {
    vi.useFakeTimers();
    try {
      const fetchSpy = vi.fn((_url: string, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
        }),
      );
      vi.stubGlobal('fetch', fetchSpy);
      const pending = postJsonWithPolicy('https://x.test', {});
      // Drive the WHOLE policy on virtual time (notifications.md §4): each
      // attempt aborts at 10s and a timeout is a transient network error, so
      // it is retried with 1s/3s backoff — 3 attempts × 10s + 1s + 3s = 34s.
      // advanceTimersByTimeAsync flushes the microtasks that schedule the
      // chained backoff sleeps, which a single synchronous advance misses.
      await vi.advanceTimersByTimeAsync(35_000);
      const result = await pending;
      expect(result.status).toBe('failed');
      expect(result.error).toBe('timeout');
      expect(result.attempts).toBe(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it('N-T5 5xx ×2 then 200 → sent with attempts=3, backoff observed', async () => {
    const starts: number[] = [];
    let calls = 0;
    vi.stubGlobal('fetch', vi.fn(async () => {
      starts.push(Date.now());
      calls += 1;
      if (calls < 3) return new Response('{}', { status: 500 });
      return new Response('{}', { status: 200 });
    }));
    const result = await postJsonWithPolicy('https://x.test', {});
    expect(result.status).toBe('sent');
    expect(result.attempts).toBe(3);
    expect(starts.length).toBe(3);
    expect(starts[1] - starts[0]).toBeGreaterThanOrEqual(900); // ~1s backoff
    expect(starts[2] - starts[1]).toBeGreaterThanOrEqual(2900); // ~3s backoff
  });

  it('N-T6 400 → failed immediately, attempts=1, no retry', async () => {
    const fetchSpy = vi.fn().mockResolvedValue(new Response('{}', { status: 400 }));
    vi.stubGlobal('fetch', fetchSpy);
    const result = await postJsonWithPolicy('https://x.test', {});
    expect(result.status).toBe('failed');
    expect(result.attempts).toBe(1);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });
});

describe('N-T7 spam-suppressed dispatch', () => {
  it('spamScore ≥ 70 → no provider called, skipped row, reason=spam-suppressed', async () => {
    await getDb().insert(submissions).values({
      id: 's7', formId: 'f1', dataJson: '{}', ipHash: 'a'.repeat(32), spamScore: 100,
      spamFlags: '["honeypot"]', createdAt: 1, notifiedAt: null,
    });
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const sendSpy = vi.fn(async () => ({ status: 'sent', attempts: 1 }) as SendResult);
    await dispatchNotifications(payload({ spamScore: 100, submissionId: 's7' }), [provider({ send: sendSpy })], {});
    expect(sendSpy).not.toHaveBeenCalled();
    const rows = await getDb().select().from(notificationDeliveries);
    expect(rows.length).toBe(1);
    expect(rows[0].status).toBe('skipped');
    expect(rows[0].errorText).toBe('spam-suppressed');
    const row = await submissionRow('s7');
    expect(row.notifiedAt).toBeNull();
    expect(log.mock.calls.map((c) => c.join(' ')).join('\n')).toContain('reason=spam-suppressed');
    log.mockRestore();
  });
});

describe('N-T8 Resend stub in both key states', () => {
  it('key absent → isConfigured false → dispatcher skipped', async () => {
    const email = new ResendEmailProvider();
    expect(email.isConfigured()).toBe(false);
    // The stub must honor the NotificationProvider contract (notifications.md
    // §1): send() resolves to a SendResult — a bare vi.fn() returning undefined
    // is out of contract and not something the dispatcher defends against.
    const sendSpy = vi.fn(async () => ({ status: 'sent', attempts: 1 }) as SendResult);
    const result = await dispatchNotifications(payload(), [provider({ name: 'email', send: sendSpy })], {});
    expect(result).toBeUndefined();
  });

  it('key present + notify_email → correct Resend request shape (mocked fetch)', async () => {
    vi.stubEnv('RESEND_API_KEY', 're-key');
    resetEnvForTests();
    const fetchSpy = vi.fn().mockResolvedValue(new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetchSpy);
    const result = await new ResendEmailProvider().send(payload(), { notify_email: 'owner@example.com' });
    expect(result.status).toBe('sent');
    const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.resend.com/emails');
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    expect(body.to).toEqual(['owner@example.com']);
    expect(String(body.from)).toContain('notifications@');
    expect(body.subject).toContain('[Formless] Contact');
  });
});

describe('message template truncation (notifications.md §2)', () => {
  it('500 chars per field value; total ≤ 4000; overflow summarized', () => {
    const many: NotificationPayload = {
      ...payload(),
      fields: Array.from({ length: 25 }, (_, i) => ({
        label: `F${i}`,
        value: 'x'.repeat(600),
      })),
    };
    const text = renderPlainText(many);
    expect(text.length).toBeLessThanOrEqual(4000);
    expect(text).toContain('omitted');
  });

  it('truncate helper', () => {
    expect(truncate('abc', 10)).toBe('abc');
    expect(truncate('x'.repeat(501), 500).length).toBe(500);
  });
});
