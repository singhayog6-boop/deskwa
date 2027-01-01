# DeskWA

DeskWA is a local WhatsApp Business dashboard for the **official Meta WhatsApp Cloud API**. It runs on your computer (Node.js + Express + SQLite + React) and gives you an inbox, templates, broadcasts, contacts, automation, and cost guardrails — without sending your data to a DeskWA cloud.

> **Not affiliated with or endorsed by Meta or WhatsApp.** WhatsApp and Meta are trademarks of their respective owners. You are responsible for complying with [WhatsApp Business Platform policies](https://business.whatsapp.com/policy), [Meta Platform Terms](https://developers.facebook.com/terms/), and applicable laws. Only message people who have given valid opt-in and honor opt-out requests.

## Project status

- **Local automated checks:** lint, build, unit/integration tests, and Playwright E2E pass in CI (Node 22/24, Ubuntu + Windows).
- **Real Meta testing:** requires your own Meta WhatsApp Cloud API credentials and a public HTTPS webhook URL. Use `MANUAL_TEST.md` for the owner-run live checklist.
- **Scope:** local desktop dashboard (single machine). Not a hosted SaaS product.

## What it does

- **Inbox**: reply to customers inside the 24-hour WhatsApp customer service window; use approved templates to start/restart conversations outside the window.
- **Templates**: compose, submit, and sync WhatsApp message templates (Marketing/Utility). Template sends require explicit variable mapping (no sample/placeholder values are sent).
- **Broadcasts**: CSV or tag-based campaigns with cost estimate, missing-variable checks, budget guard, and restart-safe progress tracking.
- **Contacts**: import/export CSV, tags, opt-in/blocked status.
- **Automation**: keyword rules, AI auto-reply (optional), STOP/START opt-out handling.
- **Security**: Admin PIN lock (HttpOnly session), webhook HMAC verification, localhost-by-default binding, same-origin API checks.
- **Real-only**: uses the real Meta Graph API. No sandbox/demo mode.

## Screenshots (fake data only)

![Setup wizard (fake data)](docs/screenshots/setup.png)

![Home dashboard (fake data)](docs/screenshots/home.png)

## Requirements

- Node.js **22.12+** (`.nvmrc` included)
- npm
- A Meta WhatsApp Business account / Cloud API app (for real messaging)
- For inbound webhooks: a public **HTTPS** URL that forwards to your local DeskWA server

## Install

```bash
npm ci
npm run dev
```

Open http://localhost:3000 (or `http://localhost:$PORT` if you set `PORT`).

Production-style run (builds `dist/` then serves it):

```bash
npm start
```

Windows: double-click `RUN-DESKWA.bat` (or `desktop\launch-deskwa.bat`). It checks Node 22.12+, installs deps on first run, starts on the configured `PORT`, and opens the browser.

## Meta setup

1. Create a Meta app with WhatsApp product and a WhatsApp Business Account (WABA).
2. Get: **Phone Number ID**, **WABA ID**, a **permanent access token** (System User recommended), and your **App Secret**.
3. Start DeskWA and complete the Setup Wizard (or Settings > Connection).
4. Set an **Admin PIN** in Settings before exposing the app beyond localhost.
5. Configure the webhook (below).

The app stores settings locally in SQLite (`data/app.db`). **Tokens/access credentials are stored unencrypted in the local SQLite file** — protect the machine and `data/` folder, and rotate credentials if exposed.

## Webhook and tunnel (inbound messages)

Meta requires a public HTTPS webhook URL.

1. Run DeskWA locally (default `127.0.0.1:3000`).
2. Expose it with an HTTPS tunnel/reverse proxy you trust (e.g. Cloudflare Tunnel, ngrok) to `http://127.0.0.1:3000`.
3. In Meta App > WhatsApp > Configuration, set:
   - Callback URL: `https://<your-public-host>/webhook`
   - Verify token: the value you configured in DeskWA
4. Subscribe to message/webhook fields you need.
5. Set `META_APP_SECRET` (env) or App Secret in Settings. DeskWA verifies `X-Hub-Signature-256` using the raw request body and rejects missing/invalid signatures.

If you place DeskWA behind a tunnel/hostname, keep an Admin PIN set and configure `DESKWA_ALLOWED_HOSTS` for the allowed Host header(s). Do not expose DeskWA without PIN + App Secret.

## 24-hour window and templates

- **Inside 24 hours** of the customer's last message: you can send free-form session messages.
- **Outside 24 hours**: WhatsApp requires an approved template message to restart the conversation.
- Template variable values must be provided explicitly (CSV mapping or per-contact values). DeskWA blocks sends when required variables are missing.
- Authentication templates use Meta's fixed format; create them in Meta Business Manager and use **Template Sync** to import.

## Costs

DeskWA shows local cost estimates and budget guards based on the configured rate card. **Rate card values are defaults/placeholders and must be checked against current Meta pricing for your country/category before relying on them.** Meta pricing changes; verify in official Meta docs.

## Tests

```bash
npm run lint
npm run build
npm test          # Node API/security/regression tests (temp DB, mocked Meta/AI)
npm run test:e2e  # Playwright desktop + mobile (local server, mocked Meta/AI)
```

The test suite never calls real Meta/AI APIs and never sends real WhatsApp messages.

## Troubleshooting

- **`npm start` / native module errors**: use Node 22.12+ and run `npm ci`.
- **Webhook verification fails**: verify token must match exactly; URL must be public HTTPS and reach `/webhook`.
- **Webhook returns 403**: check App Secret / `META_APP_SECRET`; signature must be valid.
- **Locked out by PIN**: wait for the temporary lockout window, then retry the correct PIN.
- **Template send blocked**: fill every template variable; outside 24h window only approved templates can be sent.
- **Port in use**: set `PORT=xxxx` before starting.

## Limitations

- Local single-user app (SQLite on local disk). Not a multi-tenant hosted SaaS.
- Tokens/settings are stored unencrypted in local SQLite (`data/app.db`).
- Message delivery/read states depend on Meta webhooks being configured and reachable.
- AI auto-replies require your own AI provider key/model and can fail; failures are logged and surfaced.
- Rate/cost estimates are informational; confirm actual pricing with Meta.

## Development

See [CONTRIBUTING.md](CONTRIBUTING.md), [SECURITY.md](SECURITY.md), and [MANUAL_TEST.md](MANUAL_TEST.md).

## License

MIT — see [LICENSE](LICENSE).
