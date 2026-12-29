# DeskWA Manual Test (Real Meta) — Owner Checklist

This checklist is for a **real Meta WhatsApp Cloud API test number**. It does **not** use sandbox/demo flows.

## Safety rules (must follow)
- Use a **Meta test WABA / test phone number** and your own test recipient numbers only.
- Do **not** paste real tokens/PINs/phone numbers into screenshots, issues, or commits.
- Do **not** commit or share `.env`, `data/`, backups, or logs containing secrets.
- Confirm the webhook URL is public HTTPS before testing inbound messages.
- Back up `data/` before testing on any existing DB: copy the whole `data/` folder.

## Preconditions
- Node.js **22.12+** installed (`node -v`).
- Fresh install: `npm ci` (or `npm install`).
- Build/lint/tests pass: `npm run lint`, `npm run build`, `npm test`.
- Meta app has WhatsApp product configured; you have: Phone Number ID, WABA ID, permanent access token, Meta App Secret, verify token you choose.
- Public HTTPS endpoint for webhook (e.g. tunnel/reverse proxy) forwarding to local DeskWA (`http://127.0.0.1:3000` by default, or your `PORT`).

## 1) Clean start (empty DB)
1. Ensure no production `data/` is present (or use a fresh copy of the project).
2. Start: `npm start` (or Windows: `RUN-DESKWA.bat` / `desktop\launch-deskwa.bat`). Confirm it listens on configured `PORT`.
3. Open `http://localhost:PORT`.
4. **Expected:** Setup wizard shown; no console errors.

## 2) Setup / connection
1. Enter Business Name, Phone Number ID, WABA ID, Access Token, App Secret, Webhook Verify Token. Save.
2. **Expected:** Dashboard loads. Settings show masked secrets (not plain values). No token/PIN/app secret in browser network JSON responses except expected non-secret fields.
3. In Meta webhook config, set callback URL to `https://<your-public-host>/webhook` and verify token to the same value. Subscribe to WhatsApp messages.
4. **Expected:** Meta verification succeeds (GET challenge). Bad/missing signature POSTs are rejected by server (check server log shows warning, no crash).

## 3) Locked state / PIN
1. Settings > Security: set an Admin PIN. Confirm lock screen appears.
2. **Expected:** While locked, UI shows lock screen; `/api/bootstrap` returns only minimal status (no contacts/messages/analytics). Extension shows “Locked — enter PIN”.
3. Unlock with correct PIN. Try wrong PIN repeatedly.
4. **Expected:** Wrong PIN shows error; after limit, temporary lockout message appears. Unlock works after wait/correct PIN.
5. Export contacts CSV while unlocked.
6. **Expected:** CSV downloads.

## 4) Mobile layout (390px / phone)
1. Open dashboard on phone-sized viewport.
2. Check each tab: Home, Inbox, Templates, Broadcasts, Contacts, Automation, Settings.
3. **Expected:** No horizontal overflow; nav usable; forms readable.
4. Inbox: tap a conversation.
5. **Expected:** Chat view opens with **Back to conversations**; Back returns to list. Draft text stays in the same conversation only.

## 5) Templates
1. Create a Marketing/Utility template with variables (e.g. `Hello {{name}}, order {{order}} is ready`).
2. **Expected:** Message text clears after submit; template appears as Pending/Submitted per Meta response.
3. Confirm Authentication is not offered in the free-form composer (use Meta Business Manager for auth templates).
4. Click Sync.
5. **Expected:** Existing Meta templates import; different languages for same template name remain separate; pagination imports beyond first page.

## 6) Inbound / 24-hour window
1. From the real test recipient, send a WhatsApp message to the test business number.
2. **Expected:** Contact/conversation appears in Inbox; unread count updates; message body visible.
3. Reply from Inbox within 24 hours.
4. **Expected:** Reply sends (real Meta). Status updates.
5. Open a conversation outside 24-hour window.
6. **Expected:** Free-text send blocked; Approved template required.

## 7) Template send / missing variables
1. Try sending a template with missing variable values.
2. **Expected:** UI blocks; server rejects missing variables. No send.

## 8) Broadcast CSV/tag safety
1. CSV broadcast: include a row missing a required variable.
2. **Expected:** Preview shows missing-value count/reason; missing rows are skipped; no sample “Ramesh/12345” values sent.
3. Tag broadcast with template variables.
4. **Expected:** Must map every variable (contact name or fixed value) before send.

## 9) Opt-out / automation
1. Send “STOP” (and variants like `stop.`, extra spaces, Hindi “रोकें”) from test number.
2. **Expected:** Contact opted out; auto-replies stop.
3. Send “START”.
4. **Expected:** Contact opted in again.
5. Confirm “shipping” (contains “pin”) does NOT trigger PIN keyword rule.

## 10) Webhook safety checks
1. Send the same inbound message id twice (replay) if possible via test tooling.
2. **Expected:** No duplicate auto-reply.
3. Send a reaction message.
4. **Expected:** No auto-reply triggered.

## 11) Upgrade/path sanity (if existing DB)
1. Stop server. Back up `data/`.
2. Start new version against existing DB.
3. **Expected:** Existing contacts/messages/templates/settings remain. Old `meta_api_version=v21.0` migrates to `v27.0`.

## 12) Windows scripts (Windows)
1. Run `desktop\launch-deskwa.bat` (or `RUN-DESKWA.bat`).
2. **Expected:** Checks Node 22.12+, installs deps if missing, starts on configured `PORT`, opens browser.
3. Run `desktop\launch-deskwa.ps1`.
4. **Expected:** Same behavior.

## Record results
For each step record: PASS / FAIL / NOT TESTED, timestamp, screenshot (no secrets), and server log snippet (redact tokens/phones).
