# ADR-001: Notification provider abstraction with graceful degradation

Date: 2027-01-01 · Status: Accepted · Scope: notifications (M4)

## Context
TELEGRAM_BOT_TOKEN and RESEND_API_KEY are optional in the spec and ABSENT in
this environment. Submissions must still store and surface on the dashboard
with no provider configured. WhatsApp is a known future channel (ruling D2).

## Decision
One `NotificationProvider` interface (contracts/notifications.md §1); dispatch
fans out to all *configured* providers via `Promise.allSettled`. With
TELEGRAM_BOT_TOKEN absent, the provider reports unconfigured → the dispatcher
logs the event to stdout (visible in Vercel logs), writes a
`notification_deliveries` row with status 'skipped', and leaves
`submissions.notified_at = NULL` — rendered as "delivery pending". Wiring a
token later is env + redeploy, zero code changes.

## Consequences
- No notification path can block or fail submission storage; store-then-dispatch.
- Dashboard renders NULL notified_at as pending, never as an error (D-T4).
- WhatsApp later = one new provider class; no schema or route changes (additive).
- Email ships as a Resend stub on the same interface; live behavior unverified
  until a key exists — 'skipped' + mocked unit tests only (N-T8).

## Test gates
N-T1 degraded dispatch (skipped row + NULL + log, no network) · N-T2 configured dispatch (sent + notified_at) · S-T10 notification failure never changes the 202.

Domain justification: a form tool that silently loses notifications is broken;
pending-state honesty keeps it correct before any keys exist.
