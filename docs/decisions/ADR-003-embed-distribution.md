# ADR-003: Embed distribution — static CSP-safe script + iframe fallback

Date: 2027-01-01 · Status: Accepted · Scope: embed delivery (M3)

## Context
Customers paste one `<script>` tag into arbitrary sites with unknown, sometimes
hostile, CSPs. The script must not break their page, must not trip CSP, and
must survive browsers that block third-party cookies.

## Decision
`/embed.js` is a static, prebuilt script (≤ 15KB gzip, enforced by EMB-T1).
Configuration is purely the `data-form-id` attribute; no eval/Function; no
inline event handlers (all `addEventListener`); one fetch flow —
`GET /f/{form-id}/csrf` then `POST /f/{form-id}/submit` with the signed,
form-bound CSRF token echoed against the double-submit cookie (api.md §5.2).
Hosts with strict CSP — or where the script is blocked — use the iframe
fallback page `GET /f/{form-id}`, same-origin to the submit endpoint.

## Consequences
- Build/test fails above the size budget; static analysis bans eval, Function,
  document.write (EMB-T2) and inline handlers (EMB-T3).
- Cross-origin fetch needs CORS origin-echo + credentials on the two `/f/`
  JSON routes only (api.md §2); everything else stays origin-locked.
- The script owns no globals beyond its namespace and talks only to APP_URL.

## Test gates
EMB-T1 gzip budget · EMB-T2 no eval/Function · EMB-T3 no inline handlers · EMB-T4 fixture-page e2e · EMB-T5 iframe e2e · EMB-T6 clean under a strict CSP fixture.

Domain justification: an embed is a guest in someone else's page — inert, size-disciplined, degrading to an iframe rather than fighting their CSP.
