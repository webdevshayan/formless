# SHIP NOTES — QA round (fix/qa-round)

## Ops recommendation (QA MED — submit latency, not fixed in code by design)

Prod DB (Turso) sits in `ap-south-1` while the Vercel function region is
`iad1`; every submit pays ~400ms of cross-region latency per query. Migrating
data was explicitly out of scope for this round (OPS decision). Recommendation:
**move the production Turso DB (or a replica) to a region near the Vercel
function region (`iad1` / `east1` US-East)** before the next load-bearing
launch — expected ~3–4× faster submits with zero code change (DEP-T1
unchanged, just re-provision and re-run `drizzle-kit migrate` against the new
URL).

## Also shipped in this round

- Notifications dispatch AFTER the 202 via `next/server` `after` (waitUntil on
  Vercel) — provider round-trips no longer sit inside the request path.
- Submit rate limiting and quota are single-statement atomic
  (rate_limit_hits table, migration 0001) — see contracts/data.md §5.5.
