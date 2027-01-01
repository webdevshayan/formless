# Notification Contracts — Formless v0.1

Notifications are dispatched AFTER a submission is stored (fire-and-forget
within the request). Provider outcomes never alter the 202 response (S-T10).
Rationale: ADR-001.

## 1. Provider interface + dispatcher

```ts
export interface NotificationPayload {
  formId: string; formName: string; submissionId: string;
  fields: { label: string; value: string }[]; // ordered per fields_json
  spamScore: number; receivedAt: Date;
}
export type DeliveryStatus = 'sent' | 'failed' | 'skipped';
export interface NotificationProvider {
  readonly name: 'telegram' | 'email';
  isConfigured(): boolean; // env/config check only, no network I/O
  send(p: NotificationPayload): Promise<{ status: DeliveryStatus; error?: string; attempts: number }>;
}
```

Dispatcher (`src/lib/notify/dispatch.ts`) rules:

- Fan out to ALL providers via `Promise.allSettled` — one failing provider must
  not block or fail another.
- Every outcome writes a `notification_deliveries` row (data.md §5).
- `submissions.notified_at` is set when ≥ 1 provider returns 'sent'.
- An unconfigured provider returns `{status:'skipped'}` WITHOUT any network
  call; the dispatcher emits one stdout line
  `[notify] skipped provider=telegram submission=<id> reason=not-configured`
  (visible in Vercel logs — ADR-001 degraded mode).
- `spamScore >= 70` → dispatch skipped entirely for that submission, log line
  carries `reason=spam-suppressed`; a delivery row with status 'skipped' is
  still written (N-T7).

## 2. Telegram provider

- API call: `POST https://api.telegram.org/bot{TELEGRAM_BOT_TOKEN}/sendMessage`
  with JSON body `{chat_id, text, disable_web_page_preview: true}`.
- chat_id resolution: `config_json.telegram_chat_id` → else `TELEGRAM_CHAT_ID`
  env → else result 'failed' with `error = 'no-chat-id'` (no retry).
- **`parse_mode` is OMITTED (plain text).** This is the strict-escaping
  decision: user content is never interpolated into an HTML or Markdown
  template, so nothing can break Telegram's parser. If a future variant opts
  into `parse_mode: 'HTML'` it MUST route user values through a
  `telegramHtmlEscape` helper (`& < > "` → entities) and ship behind its own
  gate (N-T3b) first. v0.1 ships plain text only (N-T3).
- Message template (plain text, labels from fields_json):

```
[Formless] {formName}
{label}: {value}
…one line per field…
score: {spamScore}/100 · {receivedAt ISO}
```

- Truncation: 500 chars per field value, 20 fields max, total message ≤ 4000
  chars (Telegram limit 4096); overflow fields summarized as a count line.

## 3. Email provider (Resend stub)

- Interface-conformant stub. With `RESEND_API_KEY` absent →
  `isConfigured() === false` → dispatcher logs + 'skipped' (N-T8).
- When a key is later provided, `send()` performs
  `POST https://api.resend.com/emails` with
  `{from: 'Formless <notifications@{APP_DOMAIN}>', to: [config_json.notify_email], subject: '[Formless] {formName} — new submission', text: <same template as §2>}`.
- Honest caveat: this path is UNVERIFIED against the live Resend API until a
  key exists in the environment; until then it is covered only by unit tests
  with mocked fetch (N-T8), exactly like the degraded Telegram path.

## 4. Retry / timeout policy

- Timeout: 10s per HTTP attempt (`AbortController`); a hanging provider yields
  'failed' with `error = 'timeout'` (N-T4).
- Retries: transient failures (network error, 5xx, 429) retried up to 2 extra
  attempts with backoff 1s then 3s, inside the same request (N-T5).
- 4xx other than 429 is permanent → 'failed' immediately, no retry (N-T6).
- All attempts are recorded on the single delivery row via `attempts` plus the
  final `status` / `error_text`.
- No cross-request retry queue in v0.1: a failed delivery stays visible in the
  dashboard as failed with `notified_at = NULL` ("delivery pending"); a future
  Vercel cron sweep is additive and out of v0.1 scope.

## 5. Degraded mode (no tokens configured — the shipped default)

1. Telegram and email both report `isConfigured() === false`.
2. Dispatcher writes 'skipped' delivery rows + stdout log lines; zero network
   calls (N-T1).
3. `submissions.notified_at` stays NULL → dashboard shows the "delivery
   pending" badge (D-T4). Storage, dashboard, CSV, and quota are unaffected.
4. Setting `TELEGRAM_BOT_TOKEN` (+ chat id) later flips delivery to live with
   zero code changes — env + redeploy only (E-T2, ADR-001).

## 6. Test gates

| ID | Gate |
|---|---|
| N-T1 | No tokens: 'skipped' rows, notified_at NULL, stdout logs, no network |
| N-T2 | Token configured (mock API): 'sent', notified_at set, one delivery row |
| N-T3 | Payload with `<script>`, `&`, `<b>`, emoji arrives byte-identical (plain text) |
| N-T4 | Mock fetch hangs > 10s → 'failed' error=timeout within policy |
| N-T5 | 5xx ×2 then 200 → 'sent' with attempts=3; backoff delays observed |
| N-T6 | 400 from API → 'failed' immediately, attempts=1 |
| N-T7 | spam_score ≥ 70 → no provider called; log reason=spam-suppressed |
| N-T8 | RESEND_API_KEY absent → 'skipped'; present (mock) → correct Resend request shape |
