# DeskWA Companion (Chrome/Edge MV3 extension)

Shows live status for your local DeskWA dashboard from its toolbar popup.

## Load / update in Chrome or Edge
1. Open `chrome://extensions` (or `edge://extensions`).
2. Enable **Developer mode**.
3. If an older DeskWA Companion is loaded, click **Remove**.
4. Click **Load unpacked** and select this `extension` folder (or extract `DeskWA-Companion-v1.0.1.zip` and select the extracted folder).
5. Pin the extension, click its icon, and click **Refresh status**.

## What the popup shows
- **Setup needed** — DeskWA is running but Meta credentials are not configured yet.
- **Locked** — Admin PIN is set; stats hidden and shows a message to unlock in the dashboard.
- **Online** — sends today, spend today, contacts, pending unread replies, plus the active port.
- **Offline** — local DeskWA server is not reachable.

The server URL is saved locally in Chrome/Edge extension storage (default `http://localhost:3000`). If DeskWA runs on a custom `PORT`, the popup adopts it automatically. No tokens/credentials are stored in the extension.

## Verify with fake data only
Start DeskWA (`npm run dev` or `npm start`), complete setup with placeholder values (never real tokens), set/remove a PIN, and check the four popup states above.
