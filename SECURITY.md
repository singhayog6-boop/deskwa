# Security Policy

## Supported versions
The `main` branch is the supported development line. Use the latest release/commit on `main`.

## Reporting a vulnerability
Please **do not** open a public GitHub issue for security vulnerabilities.

Instead, report privately to the repository maintainer/owner with:
- affected version/commit
- reproduction steps or proof of concept
- impact assessment
- any suggested fix

If you need a private contact channel, use the GitHub repository owner's contact method and label the report `DeskWA security`.

## Security notes
- DeskWA is a local dashboard. By default it binds to `127.0.0.1`.
- Admin PIN protects `/api` routes (except minimal locked status and unlock). Set a PIN before exposing the app beyond localhost.
- Webhook signature verification requires a Meta App Secret (`META_APP_SECRET` or Settings). Configure it before using a public webhook.
- Meta access tokens and related settings are stored **unencrypted** in the local SQLite database (`data/app.db`). Protect the machine and the `data/` folder.
- Do not commit `.env`, `data/`, backups, logs, or screenshots containing secrets/customer data.
- Rotate Meta tokens/app secrets immediately if they are exposed.
