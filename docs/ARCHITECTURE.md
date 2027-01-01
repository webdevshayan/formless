# Formless — System Architecture (v0.1)

## 1. End-to-end flow

```
 Customer site                      Formless on Vercel (Next.js 15, Node runtime)
+-----------------------+
|  <script src=APP_URL  |        +---------------------------------------------------+
|    /embed.js          |<-------| /embed.js static script (<=15KB gz, ADR-003)      |
|    data-form-id="X">  |        +---------------------------------------------------+
+-----------+-----------+
            | injects form, reads data-form-id
            | GET /f/X/csrf ---------------> CSRF: signed token + formless_csrf cookie
            |<----------------- {token} --------------------------------------------------.
            | visitor fills the form                                                       |
            | POST /f/X/submit ------------> SUBMIT PIPELINE (api.md §5)                   |
            |   {data}, x-csrf-token       |                                               |
            |                              v                                               |
            |                     +---------------------+                                  |
            |                     | 1 form lookup    404|                                  |
            |                     | 2 CSRF verify    403|                                  |
            |                     | 3 rate limit     429| ip_hash window, 10/min           |
            |                     | 4 quota          429| 50/mo free counter (D4)          |
            |                     | 5 field validate 400| against fields_json              |
            |                     | 6 spam score        | honeypot -> heuristics -> LLM?   |
            |                     |                     | (ADR-002; score stored, not drop)|
            |                     | 7 INSERT + quota++  | Turso via Drizzle                |
            |                     | 8 dispatch -------->| providers (ADR-001)              |
            |<-- 202 {ok, id} ----+                     |                                  |
            |                              |                                                |
            |                              |-> Telegram sendMessage (plain text, N-T3)      |
            |                              |-> Email (Resend stub -> 'skipped' w/o key)     |
            |                              `-> unconfigured -> stdout log + delivery row    |
            |                                 'skipped'; submissions.notified_at = NULL     |
            |                                                   ("delivery pending")       |
            |                                                                              |
 Owner (dashboard, formless_session cookie)                     .'----------------------------'
            | GET /api/forms/X/submissions -> list w/ spam scores, flags, pending badges
            | GET /api/forms/X/submissions/export.csv
            | GET /api/forms/X/quota
```

## 2. Layers

| Layer | Location | Responsibility | Must not |
|---|---|---|---|
| Routes | src/app (api/, f/, embed/, dashboard/) | HTTP contract per api.md | business logic beyond orchestration |
| Domain | src/lib (auth/, csrf.ts, spam/, notify/, ratelimit.ts, iphash.ts) | pure-ish, unit-testable logic | touch cookies/headers directly |
| Data | src/db (schema.ts, client.ts) + drizzle/ | Drizzle schema + Turso access | business rules |
| Env | src/lib/env.ts | zod fail-fast validation (E-T1/E-T2) | defaults that mask missing keys |

## 3. Trust boundaries

- The public submit path treats ALL body data as hostile: validated against
  fields_json, stored as JSON, escaped only at render time (dashboard) or sent
  as plain text (Telegram, N-T3). Raw IP never stored — ip_hash only
  (data.md §4.1).
- Session cookie HttpOnly + Secure; CSRF token is signed and form-bound with
  the double-submit cookie as second factor (api.md §5.2).
- The embed script runs inside arbitrary hostile pages: no eval (EMB-T2), no
  global leakage, talks only to APP_URL, and degrades to the iframe fallback.
- Rule P1 (api.md §1): public form submits only — submissions are never
  publicly readable; gates API-T1/T2/T3 pin the route surface.

## 4. Environment

Fail-fast required vars + degraded-mode optional vars: plan.md §4 matrix
(E-T1/E-T2). Degraded default = no notification tokens; everything else fully
functional (ADR-001).

## 5. Planned repo layout (established in M0)

```
formless/
├── plan.md  contracts/  docs/          # architecture baseline (this commit)
├── drizzle/                            # checked-in SQL migrations + DOWN blocks (E-T5)
├── src/
│   ├── app/                            # api/, f/[formId]/, embed.js route, dashboard/
│   ├── db/                             # schema.ts, client.ts
│   └── lib/                            # env.ts, auth/, csrf.ts, iphash.ts, ratelimit.ts,
│                                       #  spam/, notify/
└── tests/                              # gates: E/A/F/S/EMB/N/D/Q/FK/API-*
```

## 6. Non-goals recap (v0.1)

WhatsApp channel (D2) · Stripe billing (D4, pricing metadata only) · public
submission reads (P1) · LLM scoring enabled by default (D3). Each is additive
by design: ADR-001/ADR-002, api.md §1, plan.md §3.
