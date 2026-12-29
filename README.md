# DeskWA — WhatsApp Business Dashboard

DeskWA is a local WhatsApp Business dashboard built on the official Meta WhatsApp Cloud API.
It includes Inbox (live 2-way chat), Templates, Broadcasts, Contacts CRM, Automation (keyword rules + optional AI replies), and rate/budget guardrails. Operates in real Meta Cloud API mode only (Graph API v27.0; saved v21.0 settings are auto-migrated on startup).

Default AI models (`server/aiModels.ts`, overridable per provider in Automation → Model name): Gemini `gemini-3.8-flash`, Groq `openai/gpt-oss-120b`, OpenRouter `openrouter/free`.

Authentication templates require Meta's fixed preset text and OTP/security/expiration components; they cannot be created from the free-form composer. Create them in Meta Business Manager and import via Templates → Sync Status.

## What was cleaned
- Removed Google AI Studio artifacts (`.aistudio/`, `metadata.json`, AI Studio README/env).
- Removed unused `@google/genai` dependency; Gemini AI replies now use the public REST API (optional).
- No mock/demo business data is shipped. The app starts blank.

## Run (Windows)
1. Install Node.js 22.12+ (`.nvmrc`; required by `better-sqlite3` and native TS execution).
2. Install deps:
   ```bash
   npm install
   ```
3. Start the app:
   ```bash
   npm run dev
   ```
4. Open http://localhost:3000 (or `http://localhost:$PORT` if `PORT` is set)

For production, run `npm start` (builds `dist/` first, then serves it with Node's native TypeScript execution).

Or double-click `RUN-DESKWA.bat` (installs deps on first run, then starts and opens the browser at the configured `PORT`).


## Desktop app shortcut
- Run `desktop/create-desktop-shortcut.ps1` (right click -> Run with PowerShell) to place a "DeskWA" shortcut on your Desktop.
- The shortcut launches the local server and opens the dashboard.

## Chrome extension (companion)
A lightweight Manifest V3 extension lives in `extension/`.
1. Open `chrome://extensions` (or Edge `edge://extensions`).
2. Enable **Developer mode**.
3. Click **Load unpacked** and select the `extension/` folder.
4. Pin "DeskWA Companion" — it gives one-click open + live server status.

## Modes
- **Live (real mode only)**: connect your real Meta WhatsApp Cloud API credentials in Setup/Settings, set the webhook to `/webhook`.

## Security
- Server binds to `127.0.0.1` by default (`HOST` and `PORT` env vars override). `/api` accepts localhost `Host` headers only, unless an Admin PIN is set and the host is listed in `DESKWA_ALLOWED_HOSTS`; `/webhook` stays reachable.
- Admin PIN (4–8 digits) protects **all** dashboard API endpoints (except unlock and a minimal status endpoint with no business data). Sessions are `HttpOnly` cookies, expire after 4 hours; 10 wrong unlock attempts trigger a 15-minute lockout.
- Meta App Secret (Settings or `META_APP_SECRET`) is required to verify `X-Hub-Signature-256` on every incoming `/webhook` POST against the raw body — unsigned or forged events are rejected.
- CORS is same-origin by default; the bundled Chrome extension may read only the minimal status bootstrap.

## Project layout
- `server.ts` — Express API + Vite dev middleware / static serve
- `server/` — db, meta, automation, rate, phone, security services
- `src/` — React UI
- `desktop/` — Windows launcher + desktop shortcut creator
- `extension/` — Chrome/Edge companion extension
