# Data Contracts — Formless v0.1

Turso (libSQL) via Drizzle ORM (`sqlite-core`). All timestamps are INTEGER unix
epoch seconds (UTC). All IDs are TEXT UUIDs (`crypto.randomUUID()`). Every table
is created by a checked-in Drizzle migration (reversibility: §7).

## 1. users

| column | type | constraints |
|---|---|---|
| id | TEXT | PK |
| email | TEXT | NOT NULL UNIQUE (normalized lowercase) |
| password_hash | TEXT | NOT NULL — scrypt via `node:crypto` (no native deps), format `salt:hash` hex, per-user random salt, N=16384 r=8 p=1 |
| plan_tier | TEXT | NOT NULL DEFAULT 'free' — **METADATA ONLY in v0.1** (ruling D4: no Stripe). The quota check reads it (free → 50/mo, §3); nothing else consumes it; no billing wiring exists to set a paid tier. |
| created_at | INTEGER | NOT NULL |

## 2. sessions

| column | type | constraints |
|---|---|---|
| id | TEXT | PK = SHA-256 hex of the session token (raw token lives only in the cookie) |
| user_id | TEXT | NOT NULL FK → users.id ON DELETE CASCADE |
| expires_at | INTEGER | NOT NULL — expired rows deleted lazily on read + daily sweep |
| created_at | INTEGER | NOT NULL |

Cookie `formless_session`: HttpOnly; Secure; SameSite=Lax; 30-day sliding expiry.

## 3. forms

| column | type | constraints |
|---|---|---|
| id | TEXT | PK — public identifier used in `/f/{form-id}` |
| user_id | TEXT | NOT NULL FK → users.id |
| name | TEXT | NOT NULL, 1..120 chars |
| slug | TEXT | NOT NULL UNIQUE — `{name-slug}-{6 nanoid chars}`; immutable after create |
| fields_json | TEXT | NOT NULL — JSON array, schema §3.1 |
| config_json | TEXT | NOT NULL — JSON object, schema §3.2 |
| quota_used | INTEGER | NOT NULL DEFAULT 0 — simple per-form counter (D4) |
| quota_period | TEXT | NOT NULL DEFAULT '' — `YYYY-MM`; lazily reset when a submit lands in a new period (Q-T1) |
| created_at | INTEGER | NOT NULL |

### 3.1 fields_json item schema

```ts
{ id: string          // stable key inside data_json; unique within the array
  type: 'name' | 'email' | 'message' | 'text' | 'select'
  label: string       // 1..120 chars; reused in embed, dashboard, CSV header
  required: boolean
  placeholder?: string
  options?: string[] } // select only, 1..50 items (F-T2)
```

Rules: array length 1..20; duplicate `id` → invalid; `text`/`select` are the
custom types (M1); unknown `type` → invalid (F-T1).

### 3.2 config_json schema

```ts
{ redirect_url?: string       // http/https only; `javascript:` rejected (F-T5)
  telegram_chat_id?: string   // overrides TELEGRAM_CHAT_ID env for this form
  notify_email?: string       // consumed by the email provider
  honeypot_enabled?: boolean  // default true
  submit_label?: string }     // default 'Submit'
```

Unknown keys in config_json are dropped by validation, not stored.

## 4. submissions

| column | type | constraints |
|---|---|---|
| id | TEXT | PK |
| form_id | TEXT | NOT NULL FK → forms.id ON DELETE CASCADE |
| data_json | TEXT | NOT NULL — JSON object keyed by fields_json `id`; values normalized to strings; unknown keys dropped at the boundary (S-T7) |
| ip_hash | TEXT | NOT NULL — see §4.1 |
| spam_score | INTEGER | NOT NULL DEFAULT 0 — range 0..100 (ADR-002) |
| spam_flags | TEXT | NOT NULL DEFAULT '[]' — JSON array of reason strings for dashboard review |
| created_at | INTEGER | NOT NULL |
| notified_at | INTEGER | NULL — NULL means "delivery pending" (ADR-001); set when ≥ 1 provider reports sent |

Append-only in v0.1: no API mutates data_json after insert; dashboard moderation
deletes rows, never edits them.

### 4.1 ip_hash (privacy contract)

- `ip_hash = hex(HMAC-SHA256(key = ENCRYPTION_KEY, msg = client_ip)).slice(0, 32)`
  → 128-bit truncated MAC stored as 32 hex chars.
- Key is the deployment-wide `ENCRYPTION_KEY` (32 bytes, required env).
- NOT rotated: stable per-IP hashes are what make the 10/min/IP rate limit and
  the velocity heuristic possible across serverless instances (api.md §5.3).
- Raw IPs are never persisted or logged. Gate S-T5 asserts no IP-shaped value
  ever reaches the column and that stored values are exactly 32 hex chars.

## 5. notification_deliveries (delivery log, M4)

| column | type | constraints |
|---|---|---|
| id | TEXT | PK |
| submission_id | TEXT | NOT NULL FK → submissions.id ON DELETE CASCADE |
| form_id | TEXT | NOT NULL FK → forms.id |
| provider | TEXT | NOT NULL — 'telegram' \| 'email' |
| status | TEXT | NOT NULL — 'sent' \| 'failed' \| 'skipped' |
| attempts | INTEGER | NOT NULL DEFAULT 1 |
| error_text | TEXT | NULL — provider/API error, truncated to 500 chars |
| created_at | INTEGER | NOT NULL |

`submissions.notified_at` is set only when ≥ 1 row with status 'sent' exists for
the submission. The dashboard renders NULL as "delivery pending", not as an
error (ADR-001, D-T4).

## 5.5 rate_limit_hits (QA round: atomic 10/min/IP submit limiter)

| column | type | constraints |
|---|---|---|
| id | TEXT | PK |
| form_id | TEXT | NOT NULL FK → forms.id ON DELETE CASCADE |
| ip_hash | TEXT | NOT NULL — same §4.1 contract as submissions.ip_hash |
| created_at | INTEGER | NOT NULL — unix seconds; window membership |

One row per rate-limit check that admitted a submit attempt, recorded by a
single conditional `INSERT ... SELECT ... WHERE count < limit` (atomic: the
count guard is evaluated with the insert under the write lock). This replaces
the old read-submissions-count-then-check-then-write pattern, which never
fired under latency: a parallel burst all read the same stale count. Requests
rejected with 429 insert no row (they consume no hit). Rows are prunable —
only the current 60s sliding window is ever counted; velocity scoring
(ADR-002) still reads `submissions`, not this table.

## 6. Indexes

| name | table | columns | serves |
|---|---|---|---|
| forms_slug_uq | forms | slug UNIQUE | public form lookup |
| forms_user_idx | forms | user_id | dashboard form list |
| subs_form_created_idx | submissions | form_id, created_at DESC | submissions list, velocity window |
| subs_form_ip_idx | submissions | form_id, ip_hash, created_at | velocity window |
| subs_form_score_idx | submissions | form_id, spam_score | dashboard spam filter |
| sess_user_idx | sessions | user_id | logout-all, expiry sweep |
| deliveries_sub_idx | notification_deliveries | submission_id | notified_at reconciliation |
| rate_hits_window_idx | rate_limit_hits | form_id, ip_hash, created_at | 10/min/IP limiter window |

## 7. Migrations (reversible)

- `drizzle-kit generate` produces SQL into `drizzle/`; files are checked in and
  never hand-edited after landing.
- Production applies forward only, via `drizzle-kit migrate` in the deploy step
  (DEP-T1).
- Reversibility policy: each migration is small and additive; every migration
  file opens with a `-- DOWN:` comment block holding the exact reverse SQL
  (DROP INDEX/TABLE in dependency order). Gate E-T5 runs on a scratch database:
  forward-migrate all → apply DOWN blocks → schema empty → forward again → OK.
- `drizzle-kit push` is dev-only against a scratch DB, never production.

## 8. Test gates (data layer)

| ID | Gate |
|---|---|
| E-T5 | Forward + DOWN + forward migration cycle on scratch DB |
| S-T5 | ip_hash is 32 hex chars; no IP-shaped value stored |
| F-T6 | Slug UNIQUE enforced; collision retry produces a new slug |
| Q-T1 | quota_used increments only on accepted (202) submissions; lazy monthly reset across a period boundary |
| FK-T1 | Deleting a form cascades submissions + deliveries; deleting a user cascades sessions + forms |
