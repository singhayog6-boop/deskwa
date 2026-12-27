# DeskWA Progress

## Workflow rules (apply to every task)
1. Reproduce each bug with a **failing test before** fixing it; fix it; show the same test **passing**.
2. Keep changes small and in the existing style. No rewrites, no features beyond the task.
3. Never call real Meta or AI APIs in tests — mock them. Never send a real message.
4. Never print, commit, or upload tokens, API keys, PINs, phone numbers, `.env`, or `data/`.
5. Back up `data/` before any schema change; migrations must preserve existing data.
6. Verify external facts (API versions, model names) against official docs, not memory.
7. Confirm each line reference and bug description in code; if wrong, say so and skip it.
8. Report per item: **PASS / FAIL / NOT TESTED**, with evidence. Never claim untested work.
9. Commit after each task with a clear message. **Do not push until Prompt 10.**
10. Update this file after each task so a new session can continue.

## Current state (baseline commit)
- Local-only, production real-only DeskWA (Express + better-sqlite3 + React + Vite), Graph API `v27.0`.
- No sandbox / local test harness / Cloudflare / E2E script in the codebase.
- Server binds `127.0.0.1` by default; `HOST` and `PORT` env vars supported.
- Global Admin PIN protection on all `/api/*` (except bootstrap/unlock), 10-attempt 15-minute lockout, 4-hour session.
- Meta App Secret required; `X-Hub-Signature-256` HMAC verified on `/webhook` POST using raw body.
- AI models: `gemini-3.6-flash`, Groq `openai/gpt-oss-120b`, OpenRouter `openrouter/free`.
- Per-chat Inbox drafts/template variables; mobile list/chat split with back button.
- No fabricated broadcast values; campaign history preserved on template delete; stuck campaigns resume on restart.
- Webhook idempotency via unique `messages.meta_msg_id`; monotonic status ranking; punctuation-tolerant STOP.
- IST (`+330 minutes`) daily reset; budget guard on send/resume/retry; Template Sync imports existing Meta templates.
- Extension popup stats fixed; Node 22+ documented; unused code/routes removed.
- `.gitignore` excludes `node_modules/`, `dist/`, `data/`, `.env*`.

## Verification completed before baseline (temporary scripts outside repo; not committed)
- TypeScript `tsc --noEmit`: PASS; `npm run build`: PASS.
- 32 API security/integrity checks: PASS (PIN, lockout, signature, duplicates, STOP., status ordering, no sample data, history preservation, removed routes).
- Logic checks: category detection (`shipping` → utility, `PIN code` → authentication), IST midnight boundary: PASS.
- Real-browser checks: PIN gate/unlock, Asha/Bala draft isolation, mobile Inbox, Setup App Secret field: PASS; 0 console errors, 0 failed requests.
- Campaign restart recovery: PASS.
- **Note:** No committed automated test suite exists yet. Each upcoming bug task must add a focused failing-then-passing test (mocked Meta/AI, no secrets printed).

## Task log
- Baseline: production hardening pass completed; git initialized; no push.
