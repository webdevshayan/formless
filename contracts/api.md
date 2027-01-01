# API Contracts — Formless v0.1

Base: APP_URL (Vercel). JSON endpoints return `Content-Type: application/json`.
Errors ALWAYS use the envelope below — no naked strings, no stack traces.

```json
{ "error": "human-readable message", "code": "MACHINE_CODE" }
```

Codes: VALIDATION_ERROR (400) · AUTH_REQUIRED (401) · FORBIDDEN (403) ·
CSRF_INVALID (403) · NOT_FOUND (404) · METHOD_NOT_ALLOWED (405) ·
RATE_LIMITED (429) · QUOTA_EXCEEDED (429) · INTERNAL (500).
Rate-limited responses include `Retry-After` (seconds).

## 1. Rule P1 — public form submits only, never reads

No route may expose submission data without an authenticated owner session.
The ONLY public routes under `/f/` are the fallback page (`GET /f/{form-id}`),
the CSRF issuance endpoint (`GET /f/{form-id}/csrf`), and the submit endpoint
(`POST /f/{form-id}/submit`). There is no `GET /f/{form-id}/submissions` route
at all — submissions are readable only via `/api/forms/{form-id}/submissions`
behind a session (§4).

| ID | Gate |
|---|---|
| API-T1 | `GET /f/{form-id}/submit` → 405 METHOD_NOT_ALLOWED envelope |
| API-T2 | `GET /f/{form-id}/submissions` (any verb) → 404; route not registered |
| API-T3 | Submissions/CSV endpoints without session → 401 AUTH_REQUIRED envelope |
| API-T4 | Owner-scoped routes with another user's form id → 404 (no existence leak) |

## 2. Public routes

| Method | Path | Auth | Notes |
|---|---|---|---|
| GET | /f/{form-id} | none | Iframe fallback page (HTML); sets `formless_csrf` cookie |
| GET | /f/{form-id}/csrf | none | `{token}` JSON; also sets `formless_csrf` cookie |
| POST | /f/{form-id}/submit | none | Pipeline §5 |
| OPTIONS | /f/{form-id}/submit | none | Preflight: POST; headers `content-type, x-csrf-token` |
| GET | /embed.js | none | Static script (ADR-003); `Cache-Control: public, max-age=31536000, immutable` |
| GET | /embed/{form-id} | none | Alias of `/f/{form-id}` for iframe src |
| GET | /health | none | `{status:'ok', db:'up'}`; db ping fail → 503 envelope (API-T7) |

CORS (embed is cross-origin by design): `/f/{form-id}/csrf` and
`/f/{form-id}/submit` return `Access-Control-Allow-Origin: {request Origin echo}`
with `Access-Control-Allow-Credentials: true` and `Vary: Origin` (required so
the double-submit cookie can round-trip in the embed script's
`credentials: 'include'` fetch); submit accepts POST + OPTIONS only. No other
route emits CORS headers.

Unknown form-id on public routes → 404 NOT_FOUND envelope (the form page is
public, so acknowledging a miss leaks nothing).

## 3. Auth routes

| Method | Path | Body | Success |
|---|---|---|---|
| POST | /api/auth/register | {email, password} | 201 `{user:{id,email}}` + session cookie; password ≥ 10 chars; duplicate → 409 DUPLICATE_EMAIL |
| POST | /api/auth/login | {email, password} | 200 + session cookie; unknown user and wrong password return the identical 401 AUTH_REQUIRED |
| POST | /api/auth/logout | — | 204; clears cookie + deletes session row |
| GET | /api/auth/me | session | 200 `{user}`; else 401 |

Auth rate limit: 5/min/IP per route (ip_hash window) → 429 RATE_LIMITED.

## 4. Forms + dashboard routes (session required)

| Method | Path | Notes |
|---|---|---|
| GET | /api/forms | owner's forms, newest first |
| POST | /api/forms | validates fields_json/config_json (data.md §3); 201 `{form}` |
| GET | /api/forms/{form-id} | 200 `{form}` |
| PATCH | /api/forms/{form-id} | partial update; slug immutable → 400 VALIDATION_ERROR |
| DELETE | /api/forms/{form-id} | 204; cascades submissions + deliveries (FK-T1) |
| GET | /api/forms/{form-id}/submissions?status=ham\|spam\|all&cursor= | cursor pagination (created_at DESC), 50/page |
| GET | /api/forms/{form-id}/submissions/export.csv | `text/csv`; headers = field labels + id, created_at, spam_score, notified_at, ip_hash |
| GET | /api/forms/{form-id}/quota | `{used, limit, period, plan_tier}` (D-T3) |

Session routes rate limit: 60/min/user. Foreign ids → 404 (API-T4). All error
paths use the envelope (API-T5); 500s log the stack server-side but return only
`{error:'Internal error', code:'INTERNAL'}` (API-T6).

## 5. POST /f/{form-id}/submit — pipeline contract

Request: `Content-Type: application/json`; header `x-csrf-token`; body
`{data: {...}}` with values keyed by field id.

Steps run in order; each short-circuits with the listed error:

1. Form lookup → 404 if unknown.
2. **CSRF (double-submit cookie token).** `x-csrf-token` must carry a valid
   signature `HMAC-SHA256(ENCRYPTION_KEY, "{form-id}.{issued_at}")`, ≤ 1h old,
   bound to this form-id — AND equal the `formless_csrf` cookie value when that
   cookie is present → else 403 CSRF_INVALID. The signed form-bound token makes
   the check authoritative even when a browser blocks the third-party cookie in
   the cross-origin embed; the cookie match is the second factor that always
   holds for the same-origin iframe fallback.
3. Rate limit (QA round: ATOMIC): one rate-limit hit is recorded FIRST by a
   conditional `INSERT ... SELECT ... WHERE count < 10` into rate_limit_hits
   (data.md §5.5) — the window count is enforced inside that single statement,
   so a parallel burst can never all read a stale count. When the hit is not
   admitted (10 hits in the last 60s) → 429 RATE_LIMITED + `Retry-After`;
   rejected requests insert no row.
4. Quota (D4, QA round: ATOMIC): one conditional `UPDATE forms SET
   quota_used = quota_used + 1 WHERE id = ? AND (CASE WHEN quota_period =
   current THEN quota_used ELSE 0 END) < 50` reserves quota — guard evaluated
   atomically with the increment, so a burst admits exactly 50 − used
   requests; loser → 429 QUOTA_EXCEEDED. A request that fails after reserving
   but before storing (e.g. step 5 → 400) releases its reservation.
5. Validate `data` against fields_json → 400 VALIDATION_ERROR (required missing,
   email malformed, select value not in options); unknown keys dropped.
6. Spam pipeline (ADR-002): honeypot → heuristics → optional LLM. Score stored,
   never silently drops the submission.
7. INSERT submission; respond 202 `{ok:true, id}` (quota already reserved in
   step 4). Notifications (M4) dispatch AFTER the 202 is sent — waitUntil
   (`next/server` `after` on Vercel), fire-and-forget with logged .catch
   elsewhere. Notification outcome NEVER changes the 202 (S-T10).

| ID | Gate |
|---|---|
| S-T1 | Valid submit → 202 `{ok,id}`; row exists with score + flags |
| S-T2 | 11th submit in 60s (same form + ip_hash) → 429; window slides |
| S-T3 | Honeypot filled → stored with spam_score 100, NOT dispatched |
| S-T4 | Missing header / expired / wrong-form token / cookie mismatch → 403 CSRF_INVALID |
| S-T6 | URL-heavy + gibberish payloads score per ADR-002 thresholds |
| S-T7 | Required missing → 400; unknown keys dropped; foreign select value → 400 |
| S-T8 | 51st free-tier submission in the month → 429 QUOTA_EXCEEDED |
| S-T9 | OPTIONS preflight + POST from a foreign origin succeed |
| S-T10 | 202 returned even when notification fails or degrades |

## 6. Test gates (general API)

| ID | Gate |
|---|---|
| API-T5 | Every error path (400/401/403/404/405/409/429/500) returns the exact envelope shape |
| API-T6 | 500s log stacks server-side; response body never leaks internals |
| API-T7 | /health reflects a db outage: ping fails → 503 envelope `{code:'INTERNAL'}` |
