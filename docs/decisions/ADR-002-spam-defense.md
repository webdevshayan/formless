# ADR-002: Spam defense-in-depth; scores are stored, never silently dropped

Date: 2027-01-01 · Status: Accepted · Scope: submit pipeline (M2)

## Context
No OPENAI_API_KEY exists in this environment, so LLM scoring cannot be a v0.1
dependency. False positives on contact forms cost real leads, and the owner
needs visibility to tune thresholds rather than a silent blacklist.

## Decision
Layered scoring at POST /f/{form-id}/submit (contracts/api.md §5):
1. Honeypot (hidden embed field) → score 100, reason 'honeypot'.
2. Heuristics: URL count ≥ 3 → +40; gibberish ratio ≥ 0.6 → +30; velocity
   (> 3 submissions by same ip_hash to same form in 10 min) → +30; cap 0..100.
3. LLM scoring only when OPENROUTER_API_KEY is set (OpenRouter, not OpenAI) —
   a gated code path, default off; final score = max(heuristics, llm) when on.
Every submission is STORED regardless of score; spam_score + spam_flags are
persisted for dashboard review. Delivery: ≥ 70 → no notification; 40–69 →
delivered + flagged; < 40 → delivered.

## Consequences
- Thresholds are named constants gated by the golden-corpus test (D-T5).
- ip_hash (data.md §4.1) feeds velocity without storing raw IPs.
- Dashboard score filter is a first-class M5 view; tuning is data-driven.

## Test gates
S-T3 honeypot stored, not dropped · S-T6 heuristic thresholds · N-T7 spam never dispatched · D-T5 corpus separates spam (≥ 70) from ham (< 40).

Domain justification: a form is a lead funnel — dropping input silently turns
spam defense into data loss; recorded scores let the owner judge.
