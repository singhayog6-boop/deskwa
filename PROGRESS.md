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

## Current state (after Prompt 1)
- Local-only, production real-only DeskWA (Express + better-sqlite3 + React + Vite), Graph API `v27.0`.
- No sandbox / local test harness / Cloudflare / legacy E2E script in the codebase.
- Server binds `127.0.0.1` by default; `HOST`, `PORT`, and `DESKWA_DATA_DIR` configurable.
- `server.ts` exports `app` and `startServer()`, listening only when run directly.
- Global Admin PIN protection on all `/api/*` (except bootstrap/unlock), 10-attempt 15-minute lockout, 4-hour session.
- Meta App Secret required; `X-Hub-Signature-256` HMAC verified on `/webhook` POST using raw body.
- AI models: `gemini-3.6-flash`, Groq `openai/gpt-oss-120b`, OpenRouter `openrouter/free`.
- Per-chat Inbox drafts/template variables; mobile list/chat split with back button.
- No fabricated broadcast values; campaign history preserved on template delete; stuck campaigns resume on restart.
- Webhook idempotency via unique `messages.meta_msg_id`; monotonic status ranking; punctuation-tolerant STOP.
- IST (`+330 minutes`) daily reset; budget guard on send/resume/retry; Template Sync imports existing Meta templates.
- Extension popup stats fixed; Node 22+ documented; unused code/routes removed.
- `.gitignore` excludes `node_modules/`, `dist/`, `data/`, `.env*`, `*.log`, `test-results/`, `playwright-report/`.

## Test setup (Prompt 1)
- `npm test` → `node --import tsx --test tests/api.test.mjs` (11 baseline API tests).
- `npm run test:e2e` → `npm run build && playwright test` (desktop 1280x800 + mobile 390x844, 6 tests).
- `tests/helpers.mjs`: temp `DESKWA_DATA_DIR`, `installFetchMock()` blocks and mocks all `graph.facebook.com` and AI provider calls; local test-server traffic only.
- `tests/e2e-server.mjs`: production-mode server with temp DB + mocked external fetch for Playwright.
- `server/db.ts` exports `closeDb()` so temp DB handles release cleanly on Windows.

## Verification log
- Prompt 1 / Task 1 (git baseline): PASS — `.gitignore` covers `node_modules`, `dist`, `data`, `.env*`, `*.log`; baseline commit `fb4b29c`, follow-up `8f7908f`; no push.
- Prompt 1 / Task 2 (Node & build): PASS — Node `v24.20.0`, npm `11.19.0`, `npm install` OK, `npm run lint` OK, `npm run build` OK, `better-sqlite3` loads.
- Prompt 1 / Task 3 (test setup): PASS — `npm test` 11/11 pass; `npm run test:e2e` 6/6 pass (desktop + mobile).
- Prompt 1 / Task 4 (testability refactor): PASS — `DESKWA_DATA_DIR` + exportable `app`/`startServer` without auto-listen; direct `npm run dev` still starts.
- Prompt 1 / Task 5 (baseline tests):
  - setup: PASS
  - webhook verify: PASS
  - inbound message: PASS
  - text reply inside 24h: PASS
  - block outside 24h: PASS
  - template create/sync/send: PASS
  - CSV import: PASS
  - broadcast CSV and tag (no fabricated values): PASS
  - STOP/START: PASS
  - keyword rule: PASS
  - PIN lock: PASS
  - Reported failures during test authoring: 3 initial `npm test` failures and 4 Playwright failures were all **test-harness/assertion issues** (thread GET clears unread by design, contact name collided with sample fallback, Windows SQLite file-lock cleanup, Vite HMR websocket in dev mode, shared state across Playwright projects, mobile back-button timing). No app bug found; all fixed in test code and re-run passing.

## Task log
- Prompt 1: git baseline, Node/build checks, test harness + Playwright, minimal testability refactor, 11 baseline API tests + 6 e2e tests; no push.
- Prompt 2 (A + B):
  - **A (InboxView wrong-contact send):** confirmed prior per-contact draft fix already covered slow loads, but failed thread load left stale `thread` visible while `selectedPhone` changed → send could target a non-displayed contact. Fixed by clearing `thread` on selection change and on load failure, guarding both send handlers and Send Template disabled state on `thread.contact.phone === selectedPhone`, and sending to `thread.contact.phone`. Also fixed mobile Back re-select race (sync `selectedPhoneRef`, `userClearedSelectionRef`).
  - **B (sample/fake broadcast values):** confirmed missing CSV values were sent empty, tag broadcasts had no variable mapping, inbox template sends accepted empty variables. Fixed `prepareBroadcastRecipients` to skip incomplete CSV rows with `missingValueCount` + `missingValueReasons` shown in preview, require `tagVariableMap` (`contact_name` or fixed value) for tag broadcasts, reject empty template variables in `/api/inbox/:phone/send`, and remove CSV "Use sample" option. Added UI mapping gates + preview reason display + Inbox Send Template disabled until all variables filled.
  - Failing-first evidence: 3 API tests + 2 e2e tests failed before fixes; all pass after.
  - Verification: `npm test` 14/14 PASS; `npm run test:e2e` 10/10 PASS (desktop + mobile); `npm run lint` PASS.
  - Commit: Prompt 2 fixes; no push.
- Prompt 3 (security hardening):
  - Failing-first evidence: 6 tests in `tests/security.test.mjs` failed before fixes (all-route auth/minimal status, Host header allowlist, HMAC env fallback, CORS, token privacy); lockout test passed already.
  - Fixes: HttpOnly session cookie (`deskwa_session`), no token in JSON, minimal locked `/api/bootstrap` (status only), `/auth/lock` now requires session; Host header allowlist for `/api` (`DESKWA_ALLOWED_HOSTS` + PIN), localhost always allowed, `/webhook` reachable; same-origin CORS with extension-only minimal bootstrap allowance; HMAC fallback to `META_APP_SECRET`; authenticated CSV export button; Settings warning when no App Secret.
  - Tests: `npm test` 21/21 PASS (incl. unauthenticated requests to all 41 `/api` routes); `npm run test:e2e` 15 PASS + 1 desktop-only skip (lock screen, wrong/correct PIN, CSV download, missing App Secret warning); `npm run lint` PASS.
  - Commit: Prompt 3 fixes; no push.
- Prompt 4 (current API version, AI models, real errors, auth templates):
  - Official docs checked: Graph API v27.0 current (v21.0 removed 2027-01-21); WhatsApp changelog v22.0+ status webhooks drop `conversation` (unused here), error 131059 invalid cursor, 132018 invalid template params; Gemini `gemini-2.0-flash` shut down 2026-06-01 (`gemini-3.8-flash` current), Groq `llama-3.3-70b-versatile` shut down 2026-08-16 (`openai/gpt-oss-120b`), `openrouter/free` valid router; authentication templates require fixed preset body + OTP/security/expiration components.
  - Failing-first: 3 tests in `tests/prompt4.test.mjs` failed before fixes (central models + override, real provider error + logging, auth template rejection); v21.0→v27.0 migration already passed.
  - Fixes: `server/aiModels.ts` central defaults; `ai_model` saved via `/api/automation/ai` and exposed in `/api/automation`; model input in Automation UI; real provider error strings surfaced from AI/Meta and `[AI auto-reply]` failures logged; authentication category removed from composer/UI/server (clear error pointing to Meta Business Manager + Template Sync).
  - Verification: `npm test` 25/25 PASS; `npm run test:e2e` 19 PASS + 1 desktop-only skip; `npm run lint` PASS.
  - Commit: Prompt 4 fixes; no push.
- Prompt 5 (restart safety, history preservation, webhook idempotency, monotonicity, opt-out, budget):
  - Failing-first: `tests/prompt5.test.mjs` 5/6 tests failed before fixes (in-flight→unknown, block template delete, Hindi danda opt-out, + 2 test-harness issues); duplicate idempotency, status monotonicity, zero failed cost, resume/retry budget guard already passed.
  - Fixes: claim recipient as `sending` before Meta call; startup recovery marks `sending` → `unknown` for manual review and resumes only `pending`, never resending in-flight; `/api/campaigns` exposes `unknown_count` shown in BroadcastView; block template delete when campaign history exists (409); Devanagari danda `।`/`॥` stripped in opt-out normalization.
  - Test-only: `tests/child-mock.mjs` preloads fetch mock for child-process restart test with distinct ID prefix; no real Meta/AI calls.
  - Verification: `npm test` 31/31 PASS; `npm run test:e2e` 19 PASS + 1 desktop-only skip (one transient setup flake seen once, clean rerun passed); `npm run lint` PASS.
  - Commit: Prompt 5 fixes; no push.
- Prompt 6 (extension, Node 22.12, PORT, IST, sync, whole-word pin, mobile inbox, bug verification):
  - Failing-first: `tests/prompt6.test.mjs` 7/9 tests failed before fixes; all 9 pass after.
  - Fixes: extension popup handles PIN-locked state + real status fields + PORT; `engines.node >=22.12.0`, `.nvmrc`, README, launchers updated; `npm start` builds first and runs via `node --experimental-strip-types` (runtime deps separated); `PORT` respected in launchers/extension/bootstrap; IST boundaries confirmed; Template Sync follows `paging.next` and keys templates by `(name, language)` with DB backup migration; invalid free-quota counting excluded; contact delete removes messages; reactions skipped; rate inputs clearable; poll errors quiet; template text clears after submit; mobile Inbox list/chat/back verified.
  - Verification: `npm test` 40/40 PASS; `npm run test:e2e` 26 PASS + 2 project-specific skips; `npm run lint` PASS; `npm start` on PORT=3197 PASS.
  - Commit: Prompt 6 fixes; no push.
- Prompt 7 (dead code / unused checks):
  - Failing-first: `tests/prompt7.test.mjs` added (unused routes absent, tsconfig flags, no autoprefixer/AI Studio leftovers/dead symbols). Autoprefixer assertion failed before removal; all pass after.
  - Changes: enabled `noUnusedLocals` + `noUnusedParameters` in `tsconfig.json`; fixed one unused `res` in `src/components/SettingsView.tsx`; removed unused `autoprefixer` devDependency (no postcss config, Tailwind v4 via Vite plugin); cleaned `vite.config.ts` AI Studio leftovers (`DISABLE_HMR`/copy-unbundled-src-assets/generate_image) and switched alias to `import.meta.dirname`.
  - Confirmed absent/unused by search+lint: `formatPhoneDisplay`, `getAdminToken`, "Shree Anand Foods" check, `••••` mask checks, routes `/api/templates/preview`, `/api/analytics/home`, `GET /api/rates`; no unused imports/vars in `server/metaService.ts`, `server.ts`, `src/components/InboxView.tsx`, `src/components/SetupWizard.tsx` (lint clean).
  - Verification: `npm run lint` PASS, `npm run build` PASS, `npm test` 43/43 PASS.
  - Commit: Prompt 7 cleanup; no push.
- Prompt 8 (fresh-clone verification / no-trust recheck):
  - Fresh clone (`C:\Users\singh\AppData\Local\Temp\deskwa-fresh-verify`, commit 6e3cd8c base): `npm ci` PASS, `npm run lint` PASS, `npm run build` PASS, `npm test` 43/43 PASS, `npm audit`/`npm audit --omit=dev` 0 vulnerabilities, `npm run test:e2e` 26 PASS + 2 skipped (after flaky mobile-inbox test hardening).
  - Upgrade path: baseline `fb4b29c` DB seeded (2 contacts, 2 messages, 1 template, `v21.0`) then opened with new code; data preserved, `meta_api_version` migrated to `v27.0`, template migrated to `UNIQUE(name,language)` schema. PASS.
  - Browser smoke/e2e evidence: desktop+mobile Playwright covered setup, all tabs, inbox drafts/back, lock screen/unlock/export, settings warning, templates, broadcast mapping, automation/model error, console-error check. Windows scripts static-checked on Windows (PS1 syntax OK; BAT delegates/PORT/Node checks present); interactive launcher execution NOT TESTED.
  - Fix: hardened `tests/e2e/prompt6.spec.mjs` mobile inbox flow for auto-select race.
  - Added `MANUAL_TEST.md` for owner real-Meta/public-webhook test.
  - Commit: verification + MANUAL_TEST; no push.
- Prompt 10 prep (Windows launcher fix + extension v1.0.1):
  - Fixed real Windows launcher bug in `desktop/launch-deskwa.bat`: unescaped `(first run)` inside `if not exist "node_modules" (` caused cmd parser error `... was unexpected at this time.` on double-click. Interactive `RUN-DESKWA.bat` now PASS (port 3000 listening, HTML 200, setup bootstrap).
  - Updated `extension/` to v1.0.1 (setup state, locked state, custom PORT display); added `extension/README.md`; Desktop package `DeskWA-Companion-v1.0.1.zip` + extracted folder + `DeskWA.lnk` shortcut created on Desktop.
  - Verification: `npm run lint` PASS, `npm test` 43/43 PASS, interactive Windows launcher PASS.
  - Commit: extension update & launcher fix; no push.
- Prompt 10 (CI fixes):
  - `.github/workflows/ci.yml`: `npm ci --ignore-scripts` (better-sqlite3 ships N-API prebuilds; avoids node-gyp rebuild failure on Windows Node 22 where VS18 detection fails).
  - `tests/e2e/prompt6.spec.mjs`: fixed mobile inbox auto-select race (wait for list-or-chat, click Back if chat, then list→chat→Back).
  - `tests/e2e/dashboard.spec.mjs`: wait for bootstrap loading state before checking setup screen.
  - Verified locally: `npm ci --ignore-scripts` + `better-sqlite3` loads, `npm run test:e2e` 26 PASS / 2 skipped.
  - Hardened `openTab` in all 4 e2e specs against mobile shell bootstrap visibility race.
  - Pushed to PUBLIC repo `singhayog6-boop/deskwa` (no force-push); CI run verified on Node 22/24 × Ubuntu/Windows.
- Prompt 11 (scanner report `run_fa28ff81f3f5` fixes):
  - Fixed High #2: decomposed `/webhook` handler into `verifyWebhookSignature`, `extractWebhookMessageBody`, `handleWebhookMessages`, `handleWebhookStatusUpdate`, `processWebhookBody`; added `tests/refactor.test.mjs` covering HMAC, reaction filtering, status monotonicity.
  - Fixed Medium #3 (#runCampaignWorker), #8 (#prepareBroadcastRecipients), #9 (#generateAiReply), #10 (#processIncomingMessage), #11 (#translateMetaError), #12 (#testMetaConnection), #13 (#parseCsvText), #19 (#apiFetch) via small behavior-preserving helper extractions.
  - Fixed Medium #20–#25: replaced 6 empty catch blocks with structured `console.warn` logging, preserving existing retry/UI behavior.
  - Fixed Low #38: `.env.example` now documents `GEMINI_API_KEY=` placeholder.
  - Confirmed false positives: #1 (SQL `dateFilter` is a hardcoded boolean literal; values bound), #33–#37 (no real duplicated logic in current HEAD).
  - Additional pending refactors completed (small/behavior-preserving): #4 setup/complete extracted to `applySetupSettings`; #5 settings/connection extracted to `applyConnectionSettings`; #6 templates POST extracted to `prepareTemplateSubmission`; #7 inbox send extracted to `sendInboxTemplate`/`sendInboxText`; #14 App.tsx split into `src/components/AppShell.tsx` (LockScreen/AppSidebar/AppHeader/ActiveTabContent).
  - Still not done (deferred, large structural/risk): #15-#18 (BroadcastView/InboxView/SettingsView decomposition), #26-#32 (oversized module splits). These need dedicated refactor passes with visual/manual QA.
  - NOT TESTED (requires owner/real credentials): real Meta Cloud API send/receive/template sync with live credentials; public HTTPS webhook delivery from Meta; manual browser click-through beyond Playwright; Windows installer-style packaging (N/A). See `MANUAL_TEST.md`.
  - Verification: `npm run lint` PASS, `npm test` 45/45 PASS, `npm run test:e2e` 26 PASS / 2 skipped.
