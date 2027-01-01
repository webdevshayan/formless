# Formless — Architecture Plan (v0.1 baseline)

Single-file form embed: site owners paste one `<script>` tag; submissions land
in their Telegram (email optional) behind a spam filter. Build order lives here;
wire-level contracts in `contracts/`, rulings in `docs/decisions/`, system
overview in `docs/ARCHITECTURE.md`.

## 1. Fixed stack (non-negotiable)

| Layer | Choice | Gate |
|---|---|---|
| Framework | Next.js 15 App Router, Node runtime (no Edge for db routes) | E-T3 |
| Language | TypeScript `strict: true`; `tsc --noEmit` clean in CI | E-T4 |
| Styling | Tailwind CSS | — |
| DB | Turso (libSQL) + Drizzle ORM, checked-in migrations | E-T5 |
| Notifications | Telegram Bot API; Resend email stub (optional key) | N-T1/N-T2 |
| Hosting | Vercel; `main` branch is the only deploy source | DEP-T1 |

## 2. Decision register (orchestrator rulings — documented, not relitigated)

| # | Ruling | Where documented |
|---|---|---|
| D1 | TELEGRAM_BOT_TOKEN / RESEND_API_KEY absent → provider abstraction; submissions store + dashboard work; notifications log to stdout; `notified_at = NULL` = "delivery pending" | ADR-001, contracts/notifications.md §5 |
| D2 | WhatsApp delivery OUT of scope v0.1 (spec data model + tests cover Telegram + email only); later additive via provider interface | ADR-001, §3 scope |
| D3 | OPENAI_API_KEY absent → honeypot + heuristics now; LLM scoring is a key-gated code path (OpenRouter when wired) | ADR-002 |
| D4 | Pricing metadata only: no Stripe; `users.plan_tier` + per-form counter; free = 50 submissions/mo → 429 QUOTA_EXCEEDED; $4/mo tier neither enforced nor verified in v0.1 | contracts/data.md §1/§3, api.md §5.4 |

## 3. Scope

| In scope v0.1 | Non-goal v0.1 (reason) |
|---|---|
| Email+password auth, session cookies | OAuth/magic links (no provider keys) |
| Form CRUD: name, email, message, custom text/select; config_json | Drag-drop builder, conditional logic |
| Public submit-only endpoint (rule P1) | Any public read of submissions (api.md §1) |
| Static embed script + iframe fallback | WhatsApp channel (D2) |
| Telegram notify + Resend stub + delivery log | Live Resend verification (no key; N-T8) |
| Dashboard: submissions, spam scores, CSV, quota counter | Billing, teams, submission editing |

## 4. Environment matrix

| Var | Required | Absent → | Consumed by |
|---|---|---|---|
| DATABASE_URL | yes | boot fails (E-T1) | src/db |
| DATABASE_AUTH_TOKEN | yes | boot fails (E-T1) | src/db |
| ENCRYPTION_KEY | yes, 32 bytes | boot fails (E-T1) | ip_hash HMAC (data.md §4.1), CSRF signing (api.md §5.2) |
| APP_URL | prod | health warns (E-T2) | embed script URLs, notification links |
| TELEGRAM_BOT_TOKEN | no | degraded mode (ADR-001) | notify/telegram |
| TELEGRAM_CHAT_ID | no | per-form config required | notify/telegram |
| RESEND_API_KEY | no | email stub skips (ADR-001) | notify/email |
| OPENROUTER_API_KEY | no | LLM scoring path off (ADR-002) | spam/llm |

Zod-validated at boot: required missing → process exits naming the variable
(E-T1); optional absent → one warning line + `isConfigured() === false` flags
(E-T2). No defaults that mask a missing key.

## 5. Milestones

Each milestone ends deployable; its test gates run in CI before merge to `main`.

### M0 — Scaffold + Drizzle/Turso + env validation
Deliverables: Next.js 15 + TS strict + Tailwind scaffold; Drizzle schema files
(data.md §1–6) + Turso client factory; `drizzle-kit` config + first migration;
`src/lib/env.ts`; `GET /health`.
Gates: E-T1 boot fails naming the missing required env var · E-T2 optional-absent
warning + degraded flags · E-T3 boots on Node runtime · E-T4 `tsc --noEmit`
clean · E-T5 migrations apply forward + documented DOWN reverses on a scratch DB ·
E-T6 `/health` 200 with db ping.

### M1 — Auth + form CRUD
Deliverables: users/sessions tables; scrypt password hashing (data.md §1);
session cookie (httpOnly, Secure, SameSite=Lax, 30-day sliding); register /
login / logout / me; forms CRUD validating fields_json (name/email/message +
custom text/select) and config_json; unique slugs; quota columns + plan_tier
metadata (D4).
Gates: A-T1 password < 10 chars → 400 · A-T2 login sets / logout clears cookie +
row lifecycle · A-T3 expired/garbage session → 401 · A-T4 unauthenticated forms
API → 401 · F-T1 unknown field type → 400 · F-T2 select without options → 400 ·
F-T3/F-T6 slug uniqueness + collision retry · F-T4 foreign-form PATCH/DELETE →
404 (API-T4) · F-T5 `javascript:` redirect_url → 400.

### M2 — Public submit endpoint
Deliverables: POST /f/{form-id}/submit pipeline exactly as api.md §5; CSRF
double-submit cookie token (signed, form-bound, 1h TTL); rate limit 10/min/IP
per form via ip_hash window; honeypot + heuristics scoring (ADR-002); ip_hash
storage (HMAC-SHA256 truncated — never raw IP).
Gates: S-T1 valid → 202 + stored · S-T2 11th in 60s → 429 · S-T3 honeypot →
score 100, stored, not delivered · S-T4 CSRF variants rejected · S-T5 no
IP-shaped value in ip_hash · S-T6 heuristic thresholds · S-T7 payload validated
against fields_json · S-T8 quota 51st → 429 QUOTA_EXCEEDED · S-T9 CORS
preflight + foreign-origin POST · S-T10 notification failure never changes 202.

### M3 — Embed script + iframe fallback
Deliverables: `/embed.js` static route (≤15KB gzip, CSP-compatible, no eval, no
inline handlers, `data-form-id` attribute, fetch to the submit endpoint with
CSRF); `GET /f/{form-id}` iframe fallback page (same-origin submits).
Gates: EMB-T1 gzip ≤ 15KB enforced by a failing test · EMB-T2 static analysis
bans eval/Function/document.write · EMB-T3 no inline event handlers · EMB-T4
fixture-page e2e submit · EMB-T5 iframe-fallback e2e submit · EMB-T6 runs clean
under a strict CSP fixture (`script-src 'self' APP_URL`).

### M4 — Notification dispatch
Deliverables: provider interface + dispatcher (notifications.md §1); Telegram
provider (plain-text parse mode; strict-escape variant documented); Resend
email stub; notification_deliveries delivery log; notified_at reconciliation.
Gates: N-T1 degraded mode · N-T2 configured happy path · N-T3 hostile payload
byte-identical · N-T4 10s timeout → failed · N-T5 5xx retry ×2 with backoff ·
N-T6 4xx no retry · N-T7 spam-suppressed (score ≥ 70) never dispatched · N-T8
Resend stub behavior in both key states.

### M5 — Dashboard + spam test suite
Deliverables: dashboard pages (forms list, form detail, submissions table with
spam scores + flags + pending-delivery badges, status filters); CSV export;
quota counter widget; golden spam/ham corpus suite exercising the full M2
pipeline.
Gates: D-T1 owner-scoped access (401/404) · D-T2 CSV rows/headers match
submissions + field labels · D-T3 quota endpoint reports used/limit/period ·
D-T4 notified_at NULL renders "delivery pending" · D-T5 corpus: flagged ≥ 70,
ham < 40 · D-T6 stable cursor pagination.

## 6. Deploy + verification ritual

- DEP-T1: only `main` deploys (Vercel project id `vercel_project_id_formless`);
  migrations run as the deploy build step (`drizzle-kit migrate`); no manual
  console mutations.
- Post-deploy: `GET /health` → ok; submit once through the embed page; confirm
  the dashboard row exists with a "delivery pending" badge until a Telegram
  token is configured (D1).
