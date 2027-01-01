import 'dotenv/config';
import express from 'express';
import crypto from 'crypto';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';

import { db, getSetting, setSetting, getAllSettings, clearBusinessData } from './server/db.ts';
import {
  clearPinFailures,
  clearSessionCookie,
  createAdminSession,
  extractBearerToken,
  setSessionCookie,
  getPinLockState,
  hashPin,
  isAdminUnlocked,
  isPinConfigured,
  maskSecret,
  recordPinFailure,
  requireAdminPin,
  revokeAdminSession,
  safeCompareStrings,
  sanitizeCsvCell,
  verifyPin,
} from './server/security.ts';
import {
  autoMapVariableColumn,
  detectNameColumn,
  detectPhoneColumn,
  detectTagsColumn,
  normalizeIndianPhone,
  parseCsvText,
} from './server/phoneService.ts';
import {
  convertDisplayTextToMeta,
  detectTemplateCategory,
  renderTemplateWithValues,
  slugifyTemplateName,
  type TemplateCategory,
  type TemplateVariableItem,
} from './server/converterService.ts';
import {
  calculateOutboundMessageCost,
  getDailyBudgetGuard,
  getHomeAnalytics,
  getRateCard,
  getRateForCategory,
} from './server/rateService.ts';
import {
  fetchTemplatesFromMeta,
  sendTemplateMessage,
  sendTextMessage,
  submitTemplateToMeta,
  testMetaConnection,
} from './server/metaService.ts';
import { generateAiReply, processIncomingMessage } from './server/autoReplyService.ts';
import { getDefaultAiModel } from './server/aiModels.ts';

export const app = express();
const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '127.0.0.1';

app.use(
  express.json({
    limit: '6mb',
    verify: (req, _res, buf) => {
      // Preserve exact raw body for Meta webhook HMAC signature verification
      (req as express.Request & { rawBody?: Buffer }).rawBody = buf;
    },
  })
);
app.use(express.urlencoded({ extended: true }));

// Same-origin by default. Only the packaged Chrome extension may read the
// minimal bootstrap status; no wildcard CORS.
app.use((req, res, next) => {
  const origin = String(req.headers.origin || '');
  const host = String(req.headers.host || '');
  if (origin) {
    const sameOrigin = origin === `http://${host}` || origin === `https://${host}`;
    const extensionStatus =
      /^chrome-extension:\/\//i.test(origin) &&
      req.method === 'GET' &&
      req.path === '/api/bootstrap';
    if (sameOrigin || extensionStatus) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
    }
  }
  if (req.method === 'OPTIONS' && req.path.startsWith('/api')) {
    res.sendStatus(204);
    return;
  }
  next();
});

// Do not trust the source IP behind a tunnel: restrict /api to localhost Host
// headers, unless a PIN is configured and the Host is explicitly allowed.
const allowedHosts = new Set(
  String(process.env.DESKWA_ALLOWED_HOSTS || '')
    .split(',')
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean)
);
app.use('/api', (req, res, next) => {
  const host = String(req.headers.host || '').toLowerCase();
  const isLocalHost = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host);
  if (!isLocalHost && (!isPinConfigured() || !allowedHosts.has(host))) {
    res.status(403).json({
      error: 'Host is not allowed. Use localhost, or set DESKWA_ALLOWED_HOSTS and an Admin PIN.',
    });
    return;
  }
  next();
});

// Protect every API endpoint once an Admin PIN is configured. Only unlock and
// the minimal bootstrap status stay reachable without a session.
app.use('/api', (req, res, next) => {
  const publicPaths = new Set(['/bootstrap', '/auth/unlock']);
  if (publicPaths.has(req.path)) {
    next();
    return;
  }
  requireAdminPin(req, res, next);
});

// Active campaign runner tracking (in-memory)
const activeCampaignWorkers = new Set<number>();

function recomputeCampaignCounts(campaignId: number): void {
  const stats = db
    .prepare(
      `SELECT
         COUNT(*) as total,
         SUM(CASE WHEN status IN ('sent', 'delivered', 'read') THEN 1 ELSE 0 END) as sent,
         SUM(CASE WHEN status IN ('delivered', 'read') THEN 1 ELSE 0 END) as delivered,
         SUM(CASE WHEN status = 'read' THEN 1 ELSE 0 END) as read_cnt,
         SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) as failed,
         SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) as pending,
         COALESCE(SUM(cost_inr), 0) as actual_cost
       FROM campaign_recipients
       WHERE campaign_id = ?`
    )
    .get(campaignId) as {
    total: number;
    sent: number | null;
    delivered: number | null;
    read_cnt: number | null;
    failed: number | null;
    pending: number | null;
    actual_cost: number;
  };

  db.prepare(
    `UPDATE campaigns
     SET sent_count = ?,
         delivered_count = ?,
         read_count = ?,
         failed_count = ?,
         actual_cost_inr = ?
     WHERE id = ?`
  ).run(
    stats?.sent || 0,
    stats?.delivered || 0,
    stats?.read_cnt || 0,
    stats?.failed || 0,
    Math.round((stats?.actual_cost || 0) * 10000) / 10000,
    campaignId
  );
}

function pendingCampaignBudgetGuard(campaignId: number): {
  pendingCount: number;
  rate: ReturnType<typeof getRateForCategory>;
  guard: ReturnType<typeof getDailyBudgetGuard>;
} {
  const camp = db
    .prepare('SELECT template_category FROM campaigns WHERE id = ?')
    .get(campaignId) as { template_category?: string } | undefined;
  const row = db
    .prepare("SELECT COUNT(*) as cnt FROM campaign_recipients WHERE campaign_id = ? AND status = 'pending'")
    .get(campaignId) as { cnt: number };
  const rate = getRateForCategory(camp?.template_category || 'utility');
  return {
    pendingCount: row?.cnt || 0,
    rate,
    guard: getDailyBudgetGuard((row?.cnt || 0) * rate.effective_rate),
  };
}

interface CampaignWorkerTemplate {
  id: number;
  name: string;
  meta_body: string;
  language: string;
  category: string;
}

interface CampaignWorkerRecipient {
  id: number;
  phone: string;
  name: string;
  variables_json: string;
}

// Enforce daily budget on every outbound send (including resumed/retried campaigns).
// Returns true if the worker should stop.
function enforceCampaignBudget(campaignId: number, effectiveRate: number): boolean {
  const guard = getDailyBudgetGuard(effectiveRate);
  if (!guard.exceedsBudget || guard.enforcement !== 'block') return false;
  db.prepare(
    "UPDATE campaign_recipients SET status = 'failed', error_reason = ?, updated_at = ? WHERE campaign_id = ? AND status = 'pending'"
  ).run('Daily budget cap reached.', new Date().toISOString(), campaignId);
  db.prepare("UPDATE campaigns SET status = 'paused' WHERE id = ? AND status = 'running'").run(campaignId);
  recomputeCampaignCounts(campaignId);
  return true;
}

async function sendCampaignRecipient(
  campaignId: number,
  tpl: CampaignWorkerTemplate,
  recipient: CampaignWorkerRecipient,
  effectiveRate: number
): Promise<void> {
  let vars: string[] = [];
  try {
    vars = JSON.parse(recipient.variables_json || '[]');
  } catch {
    vars = [];
  }
  const renderedBody = renderTemplateWithValues(tpl.meta_body, vars);

  // Re-check opt-out immediately before sending
  const contactCheck = db
    .prepare('SELECT is_blocked FROM contacts WHERE phone = ?')
    .get(recipient.phone) as { is_blocked: number } | undefined;
  if (contactCheck?.is_blocked === 1) {
    db.prepare(
      "UPDATE campaign_recipients SET status = 'failed', error_reason = 'Recipient opted out (STOP).', updated_at = ? WHERE id = ?"
    ).run(new Date().toISOString(), recipient.id);
    recomputeCampaignCounts(campaignId);
    return;
  }

  // Claim the recipient before calling Meta so a crash mid-send can be
  // identified as "unknown" on restart instead of being sent twice.
  const claim = db
    .prepare("UPDATE campaign_recipients SET status = 'sending', updated_at = ? WHERE id = ? AND status = 'pending'")
    .run(new Date().toISOString(), recipient.id);
  if (claim.changes === 0) return;

  const sendRes = await sendTemplateMessage({
    toPhone: recipient.phone,
    templateName: tpl.name,
    language: tpl.language || 'en_US',
    variableValues: vars,
  });

  const nowIso = new Date().toISOString();
  // Record honest send status (no randomized mock delivery/read simulation)
  const finalStatus = sendRes.ok ? 'sent' : 'failed';
  const cost = sendRes.ok ? effectiveRate : 0;

  db.prepare(
    `UPDATE campaign_recipients
     SET status = ?, meta_msg_id = ?, error_reason = ?, cost_inr = ?, updated_at = ?
     WHERE id = ?`
  ).run(finalStatus, sendRes.metaMsgId || '', sendRes.error || '', cost, nowIso, recipient.id);

  // Upsert contact so thread appears in Inbox
  db.prepare(
    `INSERT INTO contacts (phone, name, tags, is_blocked, unread_count, created_at)
     VALUES (?, ?, 'Customer', 0, 0, ?)
     ON CONFLICT(phone) DO UPDATE SET
       name = CASE WHEN name = '' AND excluded.name != '' THEN excluded.name ELSE name END`
  ).run(recipient.phone, recipient.name || '', nowIso);

  db.prepare(
    `INSERT INTO messages (contact_phone, direction, body, category, cost_inr, meta_msg_id, status, error_reason, template_id, sender_type, created_at)
     VALUES (?, 'outbound', ?, ?, ?, ?, ?, ?, ?, 'campaign', ?)`
  ).run(
    recipient.phone,
    renderedBody,
    tpl.category,
    cost,
    sendRes.metaMsgId || '',
    finalStatus,
    sendRes.error || '',
    tpl.id,
    nowIso
  );

  recomputeCampaignCounts(campaignId);

  // Small pace delay so UI progress bar updates smoothly and Meta rate limits stay safe
  await new Promise((resolve) => setTimeout(resolve, 120));
}

async function runCampaignWorker(campaignId: number): Promise<void> {
  if (activeCampaignWorkers.has(campaignId)) return;
  activeCampaignWorkers.add(campaignId);

  try {
    const campaign = db.prepare('SELECT * FROM campaigns WHERE id = ?').get(campaignId) as
      | { id: number; template_id: number; status: string }
      | undefined;
    if (!campaign || campaign.status !== 'running') return;

    const tpl = db.prepare('SELECT * FROM templates WHERE id = ?').get(campaign.template_id) as
      | CampaignWorkerTemplate
      | undefined;
    if (!tpl) {
      db.prepare("UPDATE campaigns SET status = 'cancelled' WHERE id = ?").run(campaignId);
      return;
    }

    const rate = getRateForCategory(tpl.category);

    while (true) {
      const currentCamp = db.prepare('SELECT status FROM campaigns WHERE id = ?').get(campaignId) as
        | { status: string }
        | undefined;
      if (!currentCamp || currentCamp.status !== 'running') break;
      if (enforceCampaignBudget(campaignId, rate.effective_rate)) break;

      const recipient = db
        .prepare(
          "SELECT * FROM campaign_recipients WHERE campaign_id = ? AND status = 'pending' ORDER BY id ASC LIMIT 1"
        )
        .get(campaignId) as CampaignWorkerRecipient | undefined;

      if (!recipient) {
        db.prepare("UPDATE campaigns SET status = 'completed' WHERE id = ?").run(campaignId);
        recomputeCampaignCounts(campaignId);
        break;
      }

      await sendCampaignRecipient(campaignId, tpl, recipient, rate.effective_rate);
    }
  } finally {
    activeCampaignWorkers.delete(campaignId);
  }
}

// ============================================================
// META CLOUD API WEBHOOK (GET verify + POST events)
// ============================================================
app.get('/webhook', (req, res) => {
  const mode = String(req.query['hub.mode'] || '');
  const token = String(req.query['hub.verify_token'] || '');
  const challenge = String(req.query['hub.challenge'] || '');
  const savedToken = getSetting('meta_verify_token');

  if (mode === 'subscribe' && savedToken && safeCompareStrings(token, savedToken)) {
    res.status(200).send(challenge);
    return;
  }
  res.status(403).send('Verification token mismatch.');
});

interface WebhookMessage {
  id?: string;
  from?: string;
  type?: string;
  text?: { body?: string };
  button?: { text?: string };
  interactive?: { button_reply?: { title?: string }; list_reply?: { title?: string } };
}

interface WebhookStatus {
  id?: string;
  status?: string;
  errors?: Array<{ message?: string; title?: string }>;
}

interface WebhookChangeValue {
  contacts?: Array<{ wa_id?: string; profile?: { name?: string } }>;
  messages?: WebhookMessage[];
  statuses?: WebhookStatus[];
}

interface WebhookBody {
  entry?: Array<{ changes?: Array<{ value?: WebhookChangeValue }> }>;
}

const WEBHOOK_STATUS_RANK: Record<string, number> = { failed: 1, sent: 2, delivered: 3, read: 4 };
const PROCESSABLE_WEBHOOK_TYPES = new Set(['text', 'button', 'interactive']);

function verifyWebhookSignature(req: express.Request, res: express.Response): boolean {
  // Verify Meta X-Hub-Signature-256 against the App Secret before acknowledging
  const appSecret = getSetting('meta_app_secret').trim() || String(process.env.META_APP_SECRET || '').trim();
  const signature = String(req.headers['x-hub-signature-256'] || '');
  const rawBody = (req as express.Request & { rawBody?: Buffer }).rawBody || Buffer.from('');
  if (!appSecret) {
    res.status(403).send('Webhook App Secret is not configured. Set it in Settings > Connection.');
    return false;
  }
  const expected = `sha256=${crypto.createHmac('sha256', appSecret).update(rawBody).digest('hex')}`;
  if (!signature || !safeCompareStrings(signature, expected)) {
    res.status(403).send('Invalid webhook signature.');
    return false;
  }
  return true;
}

function extractWebhookMessageBody(msg: WebhookMessage): string {
  if (!PROCESSABLE_WEBHOOK_TYPES.has(String(msg.type || ''))) return '';
  return (
    msg.text?.body ||
    msg.button?.text ||
    msg.interactive?.button_reply?.title ||
    msg.interactive?.list_reply?.title ||
    ''
  );
}

async function handleWebhookMessages(value: WebhookChangeValue): Promise<void> {
  const contactsMap = new Map<string, string>();
  for (const c of value.contacts || []) {
    if (c.wa_id) contactsMap.set(c.wa_id, c.profile?.name || '');
  }
  for (const msg of value.messages || []) {
    const from = String(msg.from || '');
    if (!from) continue;
    // Reactions, system events, unsupported/control messages must not trigger auto-replies
    const textBody = extractWebhookMessageBody(msg);
    if (!textBody) continue;
    await processIncomingMessage({
      phone: from,
      name: contactsMap.get(from) || '',
      body: textBody,
      metaMsgId: msg.id || '',
    });
  }
}

function handleWebhookStatusUpdate(st: WebhookStatus): void {
  if (!st.id || !st.status) return;
  const statusNorm = st.status.toLowerCase();
  const errMsg = st.errors?.[0]?.title || st.errors?.[0]?.message || '';
  // Never regress status (e.g. late "delivered" after "read")
  const newRank = WEBHOOK_STATUS_RANK[statusNorm] ?? 0;

  const msgRow = db
    .prepare('SELECT id, status FROM messages WHERE meta_msg_id = ?')
    .get(st.id) as { id: number; status: string } | undefined;
  if (msgRow && newRank > (WEBHOOK_STATUS_RANK[String(msgRow.status || '').toLowerCase()] ?? 0)) {
    db.prepare(
      `UPDATE messages SET status = ?, error_reason = CASE WHEN ? != '' THEN ? ELSE error_reason END WHERE id = ?`
    ).run(statusNorm, errMsg, errMsg, msgRow.id);
  }

  const affected = db
    .prepare('SELECT id, campaign_id, status FROM campaign_recipients WHERE meta_msg_id = ?')
    .all(st.id) as Array<{ id: number; campaign_id: number; status: string }>;
  for (const row of affected) {
    if (newRank > (WEBHOOK_STATUS_RANK[String(row.status || '').toLowerCase()] ?? 0)) {
      db.prepare(
        `UPDATE campaign_recipients SET status = ?, error_reason = CASE WHEN ? != '' THEN ? ELSE error_reason END, updated_at = ? WHERE id = ?`
      ).run(statusNorm, errMsg, errMsg, new Date().toISOString(), row.id);
    }
    recomputeCampaignCounts(row.campaign_id);
  }
}

async function processWebhookBody(body: WebhookBody): Promise<void> {
  for (const entry of body?.entry || []) {
    for (const change of entry?.changes || []) {
      const value = change?.value;
      if (!value) continue;
      await handleWebhookMessages(value);
      for (const st of value.statuses || []) {
        handleWebhookStatusUpdate(st);
      }
    }
  }
}

app.post('/webhook', async (req, res) => {
  if (!verifyWebhookSignature(req, res)) return;

  // Acknowledge immediately per Meta Cloud API requirements
  res.status(200).send('EVENT_RECEIVED');

  try {
    await processWebhookBody(req.body as WebhookBody);
  } catch (err) {
    console.error('Webhook processing error:', err instanceof Error ? err.message : err);
  }
});

// ============================================================
// BOOTSTRAP & AUTH (Admin PIN)
// ============================================================
app.get('/api/bootstrap', (req, res) => {
  const settings = getAllSettings();
  const hasMeta = Boolean(settings.meta_phone_number_id && settings.meta_access_token);
  const rawMode = settings.app_mode || (hasMeta ? 'live' : 'setup');
  const appMode = (rawMode === 'live' || rawMode === 'setup') ? rawMode : (hasMeta ? 'live' : 'setup');
  const pinEnabled = isPinConfigured();
  const adminUnlocked = isAdminUnlocked(req);

  // Locked clients (including the browser extension) receive only status, never business data
  if (pinEnabled && !adminUnlocked) {
    res.json({ appMode, pinEnabled, adminUnlocked, port: PORT });
    return;
  }

  res.json({
    appMode,
    hasMetaCredentials: hasMeta,
    businessName: settings.business_name || 'My Business',
    currencySymbol: settings.currency_symbol || '₹',
    dailyBudgetInr: Number(settings.daily_budget_inr || 500),
    budgetEnforcement: settings.budget_enforcement || 'block',
    pinEnabled,
    adminUnlocked,
    metaPhoneNumberId: settings.meta_phone_number_id ? maskSecret(settings.meta_phone_number_id) : '',
    webhookUrl: `${req.protocol}://${req.get('host')}/webhook`,
    port: PORT,
    rateCard: getRateCard(),
    analytics: getHomeAnalytics(),
  });
});

app.post('/api/auth/unlock', (req, res) => {
  const { pin } = req.body as { pin?: string };
  if (!isPinConfigured()) {
    res.json({ unlocked: true });
    return;
  }
  const lock = getPinLockState();
  if (lock.locked) {
    res.status(429).json({
      error: `Too many incorrect PIN attempts. Try again in ${Math.ceil(lock.retryAfterSec / 60)} minute(s).`,
      code: 'PIN_LOCKED',
      retryAfterSec: lock.retryAfterSec,
    });
    return;
  }
  const storedHash = getSetting('admin_pin_hash');
  const salt = getSetting('admin_pin_salt');
  if (!verifyPin(String(pin || ''), storedHash, salt)) {
    const state = recordPinFailure();
    const msg = state.locked
      ? `Too many incorrect PIN attempts. Locked for 15 minutes.`
      : `Incorrect Admin PIN. ${state.remainingAttempts} attempt(s) remaining.`;
    res.status(state.locked ? 429 : 401).json({
      error: msg,
      code: state.locked ? 'PIN_LOCKED' : 'PIN_INVALID',
      retryAfterSec: state.retryAfterSec,
    });
    return;
  }
  clearPinFailures();
  const token = createAdminSession();
  setSessionCookie(res, token);
  res.json({ unlocked: true });
});

app.post('/api/auth/lock', (req, res) => {
  const token = extractBearerToken(req);
  if (token) revokeAdminSession(token);
  clearSessionCookie(res);
  res.json({ locked: true });
});

app.post('/api/auth/pin', requireAdminPin, (req, res) => {
  const { newPin, remove } = req.body as { newPin?: string; remove?: boolean };
  if (remove) {
    setSetting('admin_pin_hash', '');
    setSetting('admin_pin_salt', '');
    clearPinFailures();
    revokeAdminSession();
    clearSessionCookie(res);
    res.json({ ok: true, pinEnabled: false, message: 'Admin PIN removed. Dashboard is now open.' });
    return;
  }
  const cleanPin = String(newPin || '').trim();
  if (!/^\d{4,8}$/.test(cleanPin)) {
    res.status(400).json({ error: 'Admin PIN must be 4 to 8 digits.' });
    return;
  }
  const { hash, salt } = hashPin(cleanPin);
  setSetting('admin_pin_hash', hash);
  setSetting('admin_pin_salt', salt);
  clearPinFailures();
  const token = createAdminSession();
  setSessionCookie(res, token);
  res.json({ ok: true, pinEnabled: true, message: 'Admin PIN saved. Dashboard is now protected.' });
});

// ============================================================
// SETUP WIZARD (real Meta connection)
// ============================================================

interface SetupCompleteBody {
  businessName?: string;
  phoneNumberId?: string;
  wabaId?: string;
  accessToken?: string;
  appSecret?: string;
  verifyToken?: string;
  apiVersion?: string;
  adminPin?: string;
}

function applySetupSettings(body: SetupCompleteBody): void {
  if (body.businessName !== undefined) setSetting('business_name', body.businessName.trim() || 'My Business');
  if (body.phoneNumberId !== undefined) setSetting('meta_phone_number_id', body.phoneNumberId.trim());
  if (body.wabaId !== undefined) setSetting('meta_waba_id', body.wabaId.trim());
  if (body.accessToken !== undefined && body.accessToken.trim() && !body.accessToken.includes('*')) {
    setSetting('meta_access_token', body.accessToken.trim());
  }
  if (body.appSecret !== undefined && body.appSecret.trim() && !body.appSecret.includes('*')) {
    setSetting('meta_app_secret', body.appSecret.trim());
  }
  if (body.verifyToken !== undefined && body.verifyToken.trim()) {
    setSetting('meta_verify_token', body.verifyToken.trim());
  } else if (!getSetting('meta_verify_token')) {
    setSetting('meta_verify_token', `deskwa_${crypto.randomBytes(6).toString('hex')}`);
  }
  if (body.apiVersion !== undefined) setSetting('meta_api_version', body.apiVersion.trim() || 'v27.0');
}

app.post('/api/setup/complete', requireAdminPin, async (req, res) => {
  const body = req.body as SetupCompleteBody;
  applySetupSettings(body);

  if (body.adminPin && /^\d{4,8}$/.test(String(body.adminPin).trim())) {
    const { hash, salt } = hashPin(String(body.adminPin).trim());
    setSetting('admin_pin_hash', hash);
    setSetting('admin_pin_salt', salt);
    setSessionCookie(res, createAdminSession());
  }

  setSetting('app_mode', 'live');

  res.json({
    ok: true,
    appMode: 'live',
    verifyToken: getSetting('meta_verify_token'),
    message: 'Live Meta API settings saved.',
  });
});

app.post('/api/meta/test', async (req, res) => {
  const { phoneNumberId, wabaId, accessToken, apiVersion } = req.body as {
    phoneNumberId?: string;
    wabaId?: string;
    accessToken?: string;
    apiVersion?: string;
  };

  const tokenToTest =
    accessToken && !accessToken.includes('*')
      ? accessToken
      : getSetting('meta_access_token');

  const result = await testMetaConnection({
    phoneNumberId: phoneNumberId || getSetting('meta_phone_number_id'),
    wabaId: wabaId || getSetting('meta_waba_id'),
    accessToken: tokenToTest,
    apiVersion: apiVersion || getSetting('meta_api_version'),
  });
  res.json(result);
});

app.post('/api/meta/generate-verify-token', (_req, res) => {
  const token = `deskwa_${crypto.randomBytes(8).toString('hex')}`;
  res.json({ token });
});

// ============================================================
// SETTINGS (PIN Protected) & RATE CARD
// ============================================================
app.get('/api/settings', requireAdminPin, (req, res) => {
  const s = getAllSettings();
  res.json({
    businessName: s.business_name || 'My Business',
    metaPhoneNumberId: s.meta_phone_number_id || '',
    metaWabaId: s.meta_waba_id || '',
    metaAccessTokenMasked: s.meta_access_token ? maskSecret(s.meta_access_token) : '',
    hasAccessToken: Boolean(s.meta_access_token),
    metaAppSecretMasked: s.meta_app_secret ? maskSecret(s.meta_app_secret) : '',
    hasAppSecret: Boolean(s.meta_app_secret || process.env.META_APP_SECRET),
    metaVerifyToken: s.meta_verify_token || '',
    metaApiVersion: s.meta_api_version || 'v27.0',
    appMode: s.app_mode || 'setup',
    currencySymbol: s.currency_symbol || '₹',
    dailyBudgetInr: Number(s.daily_budget_inr || 500),
    budgetEnforcement: s.budget_enforcement === 'warn' ? 'warn' : 'block',
    webhookUrl: `${req.protocol}://${req.get('host')}/webhook`,
    pinEnabled: isPinConfigured(),
    rateCard: getRateCard(),
  });
});

function applyConnectionSettings(body: Record<string, string | undefined>): void {
  if (body.businessName !== undefined) setSetting('business_name', body.businessName.trim() || 'My Business');
  if (body.metaPhoneNumberId !== undefined) setSetting('meta_phone_number_id', body.metaPhoneNumberId.trim());
  if (body.metaWabaId !== undefined) setSetting('meta_waba_id', body.metaWabaId.trim());
  if (body.metaAccessToken !== undefined && body.metaAccessToken.trim() && !body.metaAccessToken.includes('*')) {
    setSetting('meta_access_token', body.metaAccessToken.trim());
  }
  if (body.metaAppSecret !== undefined && body.metaAppSecret.trim() && !body.metaAppSecret.includes('*')) {
    setSetting('meta_app_secret', body.metaAppSecret.trim());
  }
  if (body.metaVerifyToken !== undefined) setSetting('meta_verify_token', body.metaVerifyToken.trim());
  if (body.metaApiVersion !== undefined) setSetting('meta_api_version', body.metaApiVersion.trim() || 'v27.0');
  if (body.appMode === 'live' || body.appMode === 'setup') {
    setSetting('app_mode', body.appMode);
  }
}

app.put('/api/settings/connection', requireAdminPin, (req, res) => {
  applyConnectionSettings(req.body as Record<string, string | undefined>);
  res.json({ ok: true, message: 'Connection settings saved.' });
});

app.put('/api/rates', requireAdminPin, (req, res) => {
  const { rates, dailyBudgetInr, budgetEnforcement, currencySymbol } = req.body as {
    rates?: Array<{
      category: string;
      base_rate: number;
      gst_percent: number;
      monthly_free_quota: number;
    }>;
    dailyBudgetInr?: number;
    budgetEnforcement?: 'warn' | 'block';
    currencySymbol?: string;
  };

  if (Array.isArray(rates)) {
    const stmt = db.prepare(
      `UPDATE rate_card
       SET base_rate = ?, gst_percent = ?, monthly_free_quota = ?, updated_at = CURRENT_TIMESTAMP
       WHERE category = ?`
    );
    const tx = db.transaction(() => {
      for (const r of rates) {
        const base = Math.max(0, Number(r.base_rate || 0));
        const gst = Math.max(0, Math.min(100, Number(r.gst_percent || 0)));
        const quota = Math.max(0, Math.floor(Number(r.monthly_free_quota || 0)));
        stmt.run(base, gst, quota, String(r.category || '').toLowerCase());
      }
    });
    tx();
  }

  if (dailyBudgetInr !== undefined) {
    setSetting('daily_budget_inr', String(Math.max(0, Number(dailyBudgetInr || 0))));
  }
  if (budgetEnforcement === 'warn' || budgetEnforcement === 'block') {
    setSetting('budget_enforcement', budgetEnforcement);
  }
  if (currencySymbol !== undefined && currencySymbol.trim()) {
    setSetting('currency_symbol', currencySymbol.trim().slice(0, 4));
  }

  res.json({
    ok: true,
    rateCard: getRateCard(),
    dailyBudgetInr: Number(getSetting('daily_budget_inr') || 500),
    budgetEnforcement: getSetting('budget_enforcement'),
    currencySymbol: getSetting('currency_symbol') || '₹',
    message: 'Rate card and budget guard updated across the dashboard.',
  });
});

app.post('/api/settings/reset-data', requireAdminPin, (_req, res) => {
  clearBusinessData();
  setSetting('app_mode', getSetting('meta_phone_number_id') ? 'live' : 'setup');
  res.json({ ok: true, message: 'All business data cleared. Rate card defaults preserved.' });
});

// ============================================================
// TEMPLATES (Plain Message -> Auto Meta Converter)
// ============================================================
app.get('/api/templates', (_req, res) => {
  const rows = db.prepare('SELECT * FROM templates ORDER BY updated_at DESC').all() as Array<
    Record<string, unknown>
  >;
  const enriched = rows.map((r) => {
    const rate = getRateForCategory(String(r.category || 'utility'));
    let variableMap: TemplateVariableItem[] = [];
    try {
      variableMap = JSON.parse(String(r.variable_map || '[]'));
    } catch {
      variableMap = [];
    }
    return {
      ...r,
      variable_map: variableMap,
      effective_rate: rate.effective_rate,
      base_rate: rate.base_rate,
      gst_percent: rate.gst_percent,
    };
  });
  res.json({ templates: enriched });
});

function prepareTemplateSubmission(body: {
  displayName?: string;
  displayText?: string;
  category?: TemplateCategory;
  language?: string;
}):
  | { error: string }
  | {
      slug: string;
      label: string;
      trimmedText: string;
      lang: string;
      metaBody: string;
      variableMap: TemplateVariableItem[];
      finalCategory: TemplateCategory;
    } {
  const { displayName, displayText, category, language } = body;
  if (!displayText || displayText.trim().length < 5) {
    return { error: 'Please write a message of at least 5 characters.' };
  }

  const trimmedText = displayText.trim();
  if (/^\{\{[^}]+\}\}/.test(trimmedText) || /\{\{[^}]+\}\}$/.test(trimmedText)) {
    return {
      error:
        'Meta rejects templates that start or end directly with a variable. Add a few words before and after each field.',
    };
  }
  if (category === 'authentication') {
    return {
      error:
        'Authentication templates have a fixed Meta preset format (verification code, OTP button, security/expiration components) and cannot be created from the free-form composer. Create them in Meta Business Manager and use Template Sync to import them.',
    };
  }

  const lang = (language || 'en_US').trim();
  const label = (displayName || '').trim() || `Template ${new Date().toLocaleDateString('en-IN')}`;
  let slug = slugifyTemplateName(label);
  const dupCheck = db.prepare('SELECT id FROM templates WHERE name = ? AND language = ?').get(slug, lang);
  if (dupCheck) {
    slug = `${slug}_${Math.floor(Math.random() * 900 + 100)}`;
  }

  const { metaBody, variableMap } = convertDisplayTextToMeta(trimmedText);
  const detected = detectTemplateCategory(displayText);
  const finalCategory: TemplateCategory =
    category === 'marketing' || category === 'utility'
      ? category
      : detected.category === 'authentication'
        ? 'utility'
        : detected.category;

  return { slug, label, trimmedText, lang, metaBody, variableMap, finalCategory };
}

app.post('/api/templates', async (req, res) => {
  const draft = prepareTemplateSubmission(req.body);
  if ('error' in draft) {
    res.status(400).json({ error: draft.error });
    return;
  }
  const { slug, label, trimmedText, lang, metaBody, variableMap, finalCategory } = draft;

  const submitResult = await submitTemplateToMeta({
    name: slug,
    category: finalCategory,
    language: lang,
    metaBody,
    variableMap,
  });

  if (!submitResult.ok) {
    res.status(400).json({ error: submitResult.error || 'Could not submit template to Meta.' });
    return;
  }

  const ins = db
    .prepare(
      `INSERT INTO templates (name, display_name, display_text, meta_body, variable_map, category, language, status, rejection_reason, meta_template_id, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      slug,
      label,
      trimmedText,
      metaBody,
      JSON.stringify(variableMap),
      finalCategory,
      lang,
      submitResult.status || 'PENDING',
      submitResult.rejectionReason || '',
      submitResult.metaTemplateId || '',
      new Date().toISOString()
    );

  res.json({
    ok: true,
    id: Number(ins.lastInsertRowid),
    status: submitResult.status,
    message: 'Template submitted to Meta for review.',
  });
});

app.post('/api/templates/sync', async (_req, res) => {
  const result = await fetchTemplatesFromMeta();
  if (!result.ok) {
    res.status(400).json({ error: result.error || 'Could not sync templates from Meta.' });
    return;
  }

  let updatedCount = 0;
  let importedCount = 0;
  const nowIso = new Date().toISOString();
  const updateStmt = db.prepare(
    `UPDATE templates SET status = ?, rejection_reason = ?, meta_template_id = ?, updated_at = ? WHERE (name = ? AND language = ?) OR meta_template_id = ?`
  );
  const insertStmt = db.prepare(
    `INSERT OR IGNORE INTO templates
       (name, display_name, display_text, meta_body, variable_map, category, language, status, rejection_reason, meta_template_id, updated_at)
     VALUES (?, ?, ?, ?, '[]', ?, ?, ?, ?, ?, ?)`
  );

  const tx = db.transaction(() => {
    for (const item of result.items) {
      const existing = db
        .prepare('SELECT id FROM templates WHERE (name = ? AND language = ?) OR meta_template_id = ?')
        .get(item.name, item.language, item.id) as { id: number } | undefined;
      const category: TemplateCategory =
        item.category === 'marketing' || item.category === 'authentication' ? item.category : 'utility';
      if (existing) {
        updatedCount += updateStmt.run(
          item.status,
          item.rejectionReason,
          item.id,
          nowIso,
          item.name,
          item.language,
          item.id
        ).changes;
      } else {
        // Import templates already created in Meta Business Manager
        const inserted = insertStmt.run(
          item.name,
          item.name.replace(/_/g, ' '),
          item.displayText || item.body,
          item.body,
          category,
          item.language || 'en_US',
          item.status,
          item.rejectionReason,
          item.id,
          nowIso
        );
        importedCount += inserted.changes;
      }
    }
  });
  tx();

  res.json({
    ok: true,
    updatedCount,
    importedCount,
    message: `Synced ${updatedCount} template(s) and imported ${importedCount} from Meta.`,
  });
});

app.delete('/api/templates/:id', (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid template ID.' });
    return;
  }
  const history = db
    .prepare('SELECT COUNT(*) as cnt FROM campaigns WHERE template_id = ?')
    .get(id) as { cnt: number };
  if (history.cnt > 0) {
    res.status(409).json({
      error: 'Cannot delete a template used in broadcast history. History is preserved; create a new template instead.',
    });
    return;
  }
  const result = db.prepare('DELETE FROM templates WHERE id = ?').run(id);
  if (result.changes === 0) {
    res.status(404).json({ error: 'Template not found.' });
    return;
  }
  res.json({ ok: true, message: 'Template deleted.' });
});

// ============================================================
// CONTACTS CRM
// ============================================================
app.get('/api/contacts', (req, res) => {
  const search = String(req.query.search || '').trim().toLowerCase();
  const tag = String(req.query.tag || '').trim().toLowerCase();
  const filter = String(req.query.filter || 'all').toLowerCase();

  let rows = db
    .prepare(
      `SELECT c.*,
              (SELECT body FROM messages m WHERE m.contact_phone = c.phone ORDER BY m.created_at DESC LIMIT 1) as last_message,
              (SELECT created_at FROM messages m WHERE m.contact_phone = c.phone ORDER BY m.created_at DESC LIMIT 1) as last_message_at,
              (SELECT direction FROM messages m WHERE m.contact_phone = c.phone ORDER BY m.created_at DESC LIMIT 1) as last_message_direction
       FROM contacts c
       ORDER BY
         CASE WHEN c.unread_count > 0 THEN 0 ELSE 1 END,
         COALESCE(last_message_at, c.created_at) DESC`
    )
    .all() as Array<Record<string, unknown>>;

  if (search) {
    rows = rows.filter(
      (r) =>
        String(r.name || '').toLowerCase().includes(search) ||
        String(r.phone || '').toLowerCase().includes(search) ||
        String(r.tags || '').toLowerCase().includes(search)
    );
  }
  if (tag && tag !== 'all') {
    rows = rows.filter((r) =>
      String(r.tags || '')
        .toLowerCase()
        .split(',')
        .map((t) => t.trim())
        .includes(tag)
    );
  }
  if (filter === 'unread') {
    rows = rows.filter((r) => Number(r.unread_count || 0) > 0);
  } else if (filter === 'blocked') {
    rows = rows.filter((r) => Number(r.is_blocked || 0) === 1);
  } else if (filter === 'active') {
    rows = rows.filter((r) => Number(r.is_blocked || 0) === 0);
  }

  // Distinct tag counts
  const allContacts = db.prepare('SELECT tags FROM contacts').all() as Array<{ tags: string }>;
  const tagCounts: Record<string, number> = {};
  for (const c of allContacts) {
    for (const raw of (c.tags || '').split(',')) {
      const clean = raw.trim();
      if (clean) tagCounts[clean] = (tagCounts[clean] || 0) + 1;
    }
  }

  res.json({ contacts: rows, tagCounts });
});

app.post('/api/contacts', (req, res) => {
  const { phone, name, tags } = req.body as { phone?: string; name?: string; tags?: string };
  const cleaned = normalizeIndianPhone(phone || '');
  if (!cleaned.valid) {
    res.status(400).json({ error: `Invalid phone number: ${cleaned.reason}. Enter a 10-digit Indian mobile number.` });
    return;
  }

  try {
    db.prepare(
      `INSERT INTO contacts (phone, name, tags, is_blocked, created_at)
       VALUES (?, ?, ?, 0, ?)`
    ).run(cleaned.normalized, (name || '').trim(), (tags || '').trim(), new Date().toISOString());
    res.json({ ok: true, phone: cleaned.normalized, message: 'Contact saved.' });
  } catch {
    res.status(409).json({ error: 'A contact with this phone number already exists.' });
  }
});

app.put('/api/contacts/:id', (req, res) => {
  const id = Number(req.params.id);
  const { name, tags, isBlocked } = req.body as {
    name?: string;
    tags?: string;
    isBlocked?: boolean;
  };
  const existing = db.prepare('SELECT * FROM contacts WHERE id = ?').get(id);
  if (!existing) {
    res.status(404).json({ error: 'Contact not found.' });
    return;
  }

  db.prepare(
    `UPDATE contacts
     SET name = COALESCE(?, name),
         tags = COALESCE(?, tags),
         is_blocked = COALESCE(?, is_blocked)
     WHERE id = ?`
  ).run(
    name !== undefined ? name.trim() : null,
    tags !== undefined ? tags.trim() : null,
    isBlocked !== undefined ? (isBlocked ? 1 : 0) : null,
    id
  );
  res.json({ ok: true, message: 'Contact updated.' });
});

app.delete('/api/contacts/:id', (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid contact ID.' });
    return;
  }
  const contact = db.prepare('SELECT phone FROM contacts WHERE id = ?').get(id) as
    | { phone: string }
    | undefined;
  if (!contact) {
    res.status(404).json({ error: 'Contact not found.' });
    return;
  }
  let deleted = 0;
  const tx = db.transaction(() => {
    db.prepare('DELETE FROM messages WHERE contact_phone = ?').run(contact.phone);
    deleted = db.prepare('DELETE FROM contacts WHERE id = ?').run(id).changes;
  });
  tx();
  const result = { changes: deleted };
  if (result.changes === 0) {
    res.status(404).json({ error: 'Contact not found.' });
    return;
  }
  res.json({ ok: true, message: 'Contact deleted.' });
});

app.post('/api/contacts/import-csv', (req, res) => {
  const { csvText, defaultTag } = req.body as { csvText?: string; defaultTag?: string };
  if (!csvText || !csvText.trim()) {
    res.status(400).json({ error: 'No CSV content received.' });
    return;
  }

  const parsed = parseCsvText(csvText);
  if (parsed.headers.length === 0 || parsed.rows.length === 0) {
    res.status(400).json({ error: 'The uploaded file appears empty or has no data rows.' });
    return;
  }

  const phoneCol = detectPhoneColumn(parsed.headers);
  const nameCol = detectNameColumn(parsed.headers);
  const tagsCol = detectTagsColumn(parsed.headers);

  let added = 0;
  let duplicates = 0;
  let invalid = 0;
  const seen = new Set<string>();

  const stmt = db.prepare(
    `INSERT INTO contacts (phone, name, tags, is_blocked, created_at)
     VALUES (?, ?, ?, 0, ?)
     ON CONFLICT(phone) DO UPDATE SET
       name = CASE WHEN excluded.name != '' THEN excluded.name ELSE contacts.name END`
  );

  const tx = db.transaction(() => {
    for (const row of parsed.rows) {
      const cleaned = normalizeIndianPhone(row[phoneCol] || '');
      if (!cleaned.valid) {
        invalid++;
        continue;
      }
      if (seen.has(cleaned.normalized)) {
        duplicates++;
        continue;
      }
      seen.add(cleaned.normalized);
      const nameVal = nameCol ? (row[nameCol] || '').trim() : '';
      const tagVal = tagsCol ? (row[tagsCol] || '').trim() : (defaultTag || 'Customer').trim();
      stmt.run(cleaned.normalized, nameVal, tagVal, new Date().toISOString());
      added++;
    }
  });
  tx();

  res.json({
    ok: true,
    added,
    duplicates,
    invalid,
    message: `Imported ${added} contact(s). Skipped ${duplicates} duplicate(s) and ${invalid} invalid number(s).`,
  });
});

app.get('/api/contacts/export', (_req, res) => {
  const rows = db.prepare('SELECT phone, name, tags, is_blocked, created_at FROM contacts ORDER BY created_at DESC').all() as Array<{
    phone: string;
    name: string;
    tags: string;
    is_blocked: number;
    created_at: string;
  }>;
  const lines = ['Phone,Name,Tags,Status,Created'];
  for (const r of rows) {
    lines.push(
      [
        sanitizeCsvCell(r.phone),
        sanitizeCsvCell(r.name),
        sanitizeCsvCell(r.tags),
        sanitizeCsvCell(r.is_blocked ? 'Opted Out' : 'Active'),
        sanitizeCsvCell(r.created_at),
      ].join(',')
    );
  }
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="deskwa-contacts.csv"');
  res.send(lines.join('\n'));
});

// ============================================================
// INBOX (2-Way Live Chat)
// ============================================================
app.get('/api/inbox/:phone/messages', (req, res) => {
  const phone = String(req.params.phone || '').replace(/\D/g, '');
  const contact = db.prepare('SELECT * FROM contacts WHERE phone = ?').get(phone) as
    | {
        id: number;
        phone: string;
        name: string;
        tags: string;
        is_blocked: number;
        unread_count: number;
        last_customer_msg_at: string | null;
        ai_paused_until: string | null;
      }
    | undefined;

  if (!contact) {
    res.status(404).json({ error: 'Conversation not found.' });
    return;
  }

  // Mark thread as read when opened
  if (contact.unread_count > 0) {
    db.prepare('UPDATE contacts SET unread_count = 0 WHERE phone = ?').run(phone);
  }

  const messages = db
    .prepare('SELECT * FROM messages WHERE contact_phone = ? ORDER BY created_at ASC, id ASC')
    .all(phone);

  // Calculate 24-hour free service reply window
  let windowActive = false;
  let hoursRemaining = 0;
  let minutesRemaining = 0;
  if (contact.last_customer_msg_at) {
    const lastMs = new Date(contact.last_customer_msg_at).getTime();
    const expiresMs = lastMs + 24 * 3600 * 1000;
    const diff = expiresMs - Date.now();
    if (diff > 0) {
      windowActive = true;
      hoursRemaining = Math.floor(diff / 3600000);
      minutesRemaining = Math.floor((diff % 3600000) / 60000);
    }
  }

  const aiPaused =
    contact.ai_paused_until && new Date(contact.ai_paused_until).getTime() > Date.now()
      ? true
      : false;

  res.json({
    contact: { ...contact, unread_count: 0 },
    messages,
    window: {
      active: windowActive,
      hoursRemaining,
      minutesRemaining,
    },
    aiPaused,
    aiPausedUntil: aiPaused ? contact.ai_paused_until : null,
  });
});

interface InboxContactRow {
  id: number;
  phone: string;
  name: string;
  is_blocked: number;
  last_customer_msg_at: string | null;
}

async function sendInboxTemplate(
  phone: string,
  templateId: number,
  variableValues: string[] | undefined,
  pauseUntil: string
): Promise<{ error: string } | { ok: true; aiPausedUntil: string; status: string }> {
  const tpl = db.prepare('SELECT * FROM templates WHERE id = ?').get(templateId) as
    | { id: number; name: string; meta_body: string; variable_map: string; language: string; category: string; status: string }
    | undefined;
  if (!tpl || tpl.status !== 'APPROVED') {
    return { error: 'Select an Approved Template to message outside the 24-hour window.' };
  }

  let tplVars: TemplateVariableItem[] = [];
  try { tplVars = JSON.parse(tpl.variable_map || '[]'); } catch { tplVars = []; }
  const vars = Array.isArray(variableValues) ? variableValues : [];
  const missingVars = tplVars.filter((_v, idx) => !String(vars[idx] ?? '').trim()).map((v) => v.label);
  if (missingVars.length > 0) {
    return { error: `Fill every template variable before sending: ${missingVars.join(', ')}.` };
  }
  const rendered = renderTemplateWithValues(tpl.meta_body, vars);
  const sendRes = await sendTemplateMessage({
    toPhone: phone,
    templateName: tpl.name,
    language: tpl.language || 'en_US',
    variableValues: vars,
  });
  if (!sendRes.ok) {
    return { error: sendRes.error || 'Could not send template message.' };
  }

  const { costInr } = calculateOutboundMessageCost(tpl.category);
  const status = 'sent';
  db.prepare(
    `INSERT INTO messages (contact_phone, direction, body, category, cost_inr, meta_msg_id, status, template_id, sender_type, created_at)
     VALUES (?, 'outbound', ?, ?, ?, ?, ?, ?, 'human', ?)`
  ).run(phone, rendered, tpl.category, costInr, sendRes.metaMsgId, status, tpl.id, new Date().toISOString());

  // Pause AI for 2 hours after manual human reply
  db.prepare('UPDATE contacts SET ai_paused_until = ? WHERE phone = ?').run(pauseUntil, phone);
  return { ok: true, aiPausedUntil: pauseUntil, status };
}

async function sendInboxText(
  phone: string,
  body: string | undefined,
  contact: InboxContactRow,
  pauseUntil: string
): Promise<{ error: string } | { ok: true; aiPausedUntil: string; usedFreeQuota: boolean; costInr: number; status: string }> {
  const text = String(body || '').trim();
  if (!text) {
    return { error: 'Type a message before sending.' };
  }
  const withinWindow =
    contact.last_customer_msg_at &&
    Date.now() - new Date(contact.last_customer_msg_at).getTime() < 24 * 3600 * 1000;
  if (!withinWindow) {
    return {
      error: 'The 24-hour reply window has expired. Choose an Approved Template to message this customer.',
    };
  }

  const sendRes = await sendTextMessage(phone, text);
  if (!sendRes.ok) {
    return { error: sendRes.error || 'Could not send message.' };
  }

  const { costInr, usedFreeQuota } = calculateOutboundMessageCost('service');
  const status = 'sent';
  db.prepare(
    `INSERT INTO messages (contact_phone, direction, body, category, cost_inr, meta_msg_id, status, sender_type, created_at)
     VALUES (?, 'outbound', ?, 'service', ?, ?, ?, 'human', ?)`
  ).run(phone, text, costInr, sendRes.metaMsgId, status, new Date().toISOString());

  // Automatically pause AI auto-reply for 2 hours after manual human reply
  db.prepare('UPDATE contacts SET ai_paused_until = ? WHERE phone = ?').run(pauseUntil, phone);
  return { ok: true, aiPausedUntil: pauseUntil, usedFreeQuota, costInr, status };
}

app.post('/api/inbox/:phone/send', async (req, res) => {
  const phone = String(req.params.phone || '').replace(/\D/g, '');
  const { body, templateId, variableValues } = req.body as {
    body?: string;
    templateId?: number;
    variableValues?: string[];
  };

  const contact = db.prepare('SELECT * FROM contacts WHERE phone = ?').get(phone) as
    | InboxContactRow
    | undefined;
  if (!contact) {
    res.status(404).json({ error: 'Contact not found.' });
    return;
  }
  if (contact.is_blocked === 1) {
    res.status(400).json({ error: 'This customer has opted out (STOP). Respecting their opt-out preference.' });
    return;
  }

  const pauseUntil = new Date(Date.now() + 2 * 3600 * 1000).toISOString();
  const result = templateId
    ? await sendInboxTemplate(phone, Number(templateId), variableValues, pauseUntil)
    : await sendInboxText(phone, body, contact, pauseUntil);
  if ('error' in result) {
    res.status(400).json({ error: result.error });
    return;
  }
  res.json(result);
});

app.post('/api/inbox/:phone/resume-ai', (req, res) => {
  const phone = String(req.params.phone || '').replace(/\D/g, '');
  db.prepare('UPDATE contacts SET ai_paused_until = NULL WHERE phone = ?').run(phone);
  res.json({ ok: true, message: 'AI auto-reply resumed for this contact.' });
});

// ============================================================
// BROADCAST CAMPAIGNS
// ============================================================
app.get('/api/campaigns', (_req, res) => {
  const rows = db
    .prepare(
      `SELECT c.*, COALESCE(c.template_name, t.display_name, '') as template_name,
              COALESCE(c.template_category, t.category, '') as template_category,
              (SELECT COUNT(*) FROM campaign_recipients r WHERE r.campaign_id = c.id AND r.status = 'unknown') as unknown_count
       FROM campaigns c
       LEFT JOIN templates t ON t.id = c.template_id
       ORDER BY c.created_at DESC`
    )
    .all();
  res.json({ campaigns: rows });
});

app.get('/api/campaigns/:id', (req, res) => {
  const id = Number(req.params.id);
  const campaign = db
    .prepare(
      `SELECT c.*, COALESCE(c.template_name, t.display_name, '') as template_name,
              COALESCE(c.template_category, t.category, '') as template_category,
              COALESCE(t.display_text, '') as template_text
       FROM campaigns c
       LEFT JOIN templates t ON t.id = c.template_id
       WHERE c.id = ?`
    )
    .get(id);
  if (!campaign) {
    res.status(404).json({ error: 'Campaign not found.' });
    return;
  }
  const recipients = db
    .prepare('SELECT * FROM campaign_recipients WHERE campaign_id = ? ORDER BY id ASC LIMIT 200')
    .all(id);
  res.json({ campaign, recipients });
});

// Parse CSV header preview for interactive column mapping
app.post('/api/broadcast/parse-csv', (req, res) => {
  const { csvText, templateId } = req.body as { csvText?: string; templateId?: number };
  const parsed = parseCsvText(csvText || '');
  if (parsed.headers.length === 0) {
    res.status(400).json({ error: 'Could not find column headers in the CSV file.' });
    return;
  }

  const phoneCol = detectPhoneColumn(parsed.headers);
  const nameCol = detectNameColumn(parsed.headers);
  const autoMap: Record<string, string> = {};

  if (templateId) {
    const tpl = db.prepare('SELECT variable_map FROM templates WHERE id = ?').get(Number(templateId)) as
      | { variable_map: string }
      | undefined;
    if (tpl) {
      let vars: TemplateVariableItem[] = [];
      try {
        vars = JSON.parse(tpl.variable_map || '[]');
      } catch {
        vars = [];
      }
      for (const v of vars) {
        autoMap[v.label] = autoMapVariableColumn(v.label, parsed.headers);
      }
    }
  }

  res.json({
    headers: parsed.headers,
    rowCount: parsed.rows.length,
    sampleRows: parsed.rows.slice(0, 3),
    detectedPhoneCol: phoneCol,
    detectedNameCol: nameCol,
    autoVariableMap: autoMap,
  });
});

// Pre-send safety & cost calculator (both CSV & Tag source)
interface BroadcastRecipient {
  phone: string;
  name: string;
  variables: string[];
}

interface BroadcastPrepContext {
  tplVars: TemplateVariableItem[];
  blockedSet: Set<string>;
  seen: Set<string>;
  finalRecipients: BroadcastRecipient[];
  invalidCount: number;
  duplicateCount: number;
  optOutSkipped: number;
  missingValueCount: number;
  missingValueReasons: string[];
}

type BroadcastBody = {
  templateId: number;
  source: 'csv' | 'tag';
  csvText?: string;
  phoneColumn?: string;
  nameColumn?: string;
  variableColumnMap?: Record<string, string>;
  tag?: string;
  tagVariableMap?: Record<string, string>;
};

function prepareCsvRecipients(body: BroadcastBody, ctx: BroadcastPrepContext): number {
  const parsed = parseCsvText(body.csvText || '');
  const phoneCol = body.phoneColumn || detectPhoneColumn(parsed.headers);
  const nameCol = body.nameColumn || detectNameColumn(parsed.headers);
  const colMap = body.variableColumnMap || {};

  for (const row of parsed.rows) {
    const cleaned = normalizeIndianPhone(row[phoneCol] || '');
    if (!cleaned.valid) {
      ctx.invalidCount++;
      continue;
    }
    if (ctx.seen.has(cleaned.normalized)) {
      ctx.duplicateCount++;
      continue;
    }
    ctx.seen.add(cleaned.normalized);
    if (ctx.blockedSet.has(cleaned.normalized)) {
      ctx.optOutSkipped++;
      continue;
    }

    const nameVal = nameCol ? (row[nameCol] || '').trim() : '';
    const variables = ctx.tplVars.map((v) => {
      const mappedHeader = colMap[v.label] || autoMapVariableColumn(v.label, parsed.headers);
      const val = mappedHeader ? (row[mappedHeader] || '').trim() : '';
      if (val) return val;
      if (v.label.toLowerCase().includes('name') && nameVal) return nameVal;
      return '';
    });

    const missingLabels = ctx.tplVars.filter((_v, idx) => !variables[idx]).map((v) => v.label);
    if (missingLabels.length > 0) {
      ctx.missingValueCount++;
      ctx.missingValueReasons.push(`Row ${parsed.rows.length}: missing ${missingLabels.join(', ')}`);
      continue;
    }
    ctx.finalRecipients.push({ phone: cleaned.normalized, name: nameVal, variables });
  }
  return parsed.rows.length;
}

function prepareTagRecipients(
  body: BroadcastBody,
  ctx: BroadcastPrepContext
): number | { error: string } {
  const tagFilter = (body.tag || 'ALL').trim();
  const allContacts = db.prepare('SELECT phone, name, tags, is_blocked FROM contacts').all() as Array<{
    phone: string;
    name: string;
    tags: string;
    is_blocked: number;
  }>;
  const matching =
    tagFilter === 'ALL'
      ? allContacts
      : allContacts.filter((c) =>
          (c.tags || '')
            .toLowerCase()
            .split(',')
            .map((t) => t.trim())
            .includes(tagFilter.toLowerCase())
        );

  // Every variable must be explicitly mapped to the contact name or a fixed value
  const tagMap = body.tagVariableMap || {};
  const unmapped = ctx.tplVars.filter((v) => {
    const value = String(tagMap[v.label] || '').trim();
    return !value || (value !== 'contact_name' && !value.trim());
  });
  if (unmapped.length > 0) {
    return {
      error: `Map every template variable (${unmapped.map((v) => v.label).join(', ')}) to Contact name or a fixed value before sending.`,
    };
  }

  for (const c of matching) {
    if (ctx.seen.has(c.phone)) {
      ctx.duplicateCount++;
      continue;
    }
    ctx.seen.add(c.phone);
    if (c.is_blocked === 1) {
      ctx.optOutSkipped++;
      continue;
    }
    const variables = ctx.tplVars.map((v) => {
      const mapped = String(tagMap[v.label] || '').trim();
      return mapped === 'contact_name' ? (c.name || '').trim() : mapped;
    });
    const missingLabels = ctx.tplVars.filter((_v, idx) => !variables[idx]).map((v) => v.label);
    if (missingLabels.length > 0) {
      ctx.missingValueCount++;
      ctx.missingValueReasons.push(`Contact without name: missing ${missingLabels.join(', ')}`);
      continue;
    }
    ctx.finalRecipients.push({ phone: c.phone, name: c.name || '', variables });
  }
  return matching.length;
}

function prepareBroadcastRecipients(body: BroadcastBody) {
  const tpl = db.prepare('SELECT * FROM templates WHERE id = ?').get(Number(body.templateId)) as
    | {
        id: number;
        display_name: string;
        category: string;
        variable_map: string;
        status: string;
      }
    | undefined;
  if (!tpl || tpl.status !== 'APPROVED') {
    return { error: 'Please select an Approved Template.' };
  }

  let tplVars: TemplateVariableItem[] = [];
  try {
    tplVars = JSON.parse(tpl.variable_map || '[]');
  } catch {
    tplVars = [];
  }

  const ctx: BroadcastPrepContext = {
    tplVars,
    blockedSet: new Set(
      (db.prepare('SELECT phone FROM contacts WHERE is_blocked = 1').all() as Array<{ phone: string }>).map(
        (r) => r.phone
      )
    ),
    seen: new Set<string>(),
    finalRecipients: [],
    invalidCount: 0,
    duplicateCount: 0,
    optOutSkipped: 0,
    missingValueCount: 0,
    missingValueReasons: [],
  };

  const result =
    body.source === 'csv' ? prepareCsvRecipients(body, ctx) : prepareTagRecipients(body, ctx);
  if (typeof result !== 'number') return result;
  const totalUploaded = result;

  const rate = getRateForCategory(tpl.category);
  const estTotalInr = Math.round(ctx.finalRecipients.length * rate.effective_rate * 10000) / 10000;
  const budgetGuard = getDailyBudgetGuard(estTotalInr);

  return {
    template: tpl,
    rate,
    totalUploaded,
    invalidCount: ctx.invalidCount,
    duplicateCount: ctx.duplicateCount,
    optOutSkipped: ctx.optOutSkipped,
    missingValueCount: ctx.missingValueCount,
    missingValueReasons: ctx.missingValueReasons,
    finalCount: ctx.finalRecipients.length,
    estTotalInr,
    budgetGuard,
    finalRecipients: ctx.finalRecipients,
  };
}

app.post('/api/broadcast/preview', (req, res) => {
  const prep = prepareBroadcastRecipients(req.body);
  if ('error' in prep) {
    res.status(400).json({ error: prep.error });
    return;
  }
  res.json({
    templateName: prep.template.display_name,
    category: prep.template.category,
    unitRateInclGst: prep.rate.effective_rate,
    baseRate: prep.rate.base_rate,
    gstPercent: prep.rate.gst_percent,
    totalUploaded: prep.totalUploaded,
    invalidCount: prep.invalidCount,
    duplicateCount: prep.duplicateCount,
    optOutSkipped: prep.optOutSkipped,
    missingValueCount: prep.missingValueCount,
    missingValueReasons: prep.missingValueReasons,
    finalCount: prep.finalCount,
    estTotalInr: prep.estTotalInr,
    budgetGuard: prep.budgetGuard,
  });
});

app.post('/api/broadcast/send', (req, res) => {
  const { name, allowBudgetOverride } = req.body as {
    name?: string;
    allowBudgetOverride?: boolean;
  };
  const prep = prepareBroadcastRecipients(req.body);
  if ('error' in prep) {
    res.status(400).json({ error: prep.error });
    return;
  }
  if (prep.finalCount === 0) {
    res.status(400).json({ error: 'No eligible recipients remain after removing duplicates, invalid numbers, and opt-outs.' });
    return;
  }
  if (prep.budgetGuard.exceedsBudget && prep.budgetGuard.enforcement === 'block' && !allowBudgetOverride) {
    res.status(400).json({ error: prep.budgetGuard.message });
    return;
  }

  const campName = (name || '').trim() || `${prep.template.display_name} — ${new Date().toLocaleDateString('en-IN')}`;
  const ins = db
    .prepare(
      `INSERT INTO campaigns (name, template_id, template_name, template_category, total_count, skipped_optout_count, skipped_duplicate_count, skipped_invalid_count, est_cost_inr, actual_cost_inr, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'running', ?)`
    )
    .run(
      campName,
      prep.template.id,
      prep.template.display_name,
      prep.template.category,
      prep.finalCount,
      prep.optOutSkipped,
      prep.duplicateCount,
      prep.invalidCount,
      prep.estTotalInr,
      new Date().toISOString()
    );

  const campaignId = Number(ins.lastInsertRowid);
  const recStmt = db.prepare(
    `INSERT INTO campaign_recipients (campaign_id, phone, name, variables_json, status, updated_at)
     VALUES (?, ?, ?, ?, 'pending', ?)`
  );
  const nowIso = new Date().toISOString();
  const tx = db.transaction(() => {
    for (const r of prep.finalRecipients) {
      recStmt.run(campaignId, r.phone, r.name, JSON.stringify(r.variables), nowIso);
    }
  });
  tx();

  // Launch background paced sender
  void runCampaignWorker(campaignId);

  res.json({ ok: true, campaignId, message: 'Broadcast started.' });
});

app.post('/api/campaigns/:id/pause', (req, res) => {
  const id = Number(req.params.id);
  db.prepare("UPDATE campaigns SET status = 'paused' WHERE id = ? AND status = 'running'").run(id);
  res.json({ ok: true, message: 'Campaign paused.' });
});

app.post('/api/campaigns/:id/resume', (req, res) => {
  const id = Number(req.params.id);
  const { pendingCount, guard } = pendingCampaignBudgetGuard(id);
  if (pendingCount > 0 && guard.exceedsBudget && guard.enforcement === 'block') {
    res.status(400).json({ error: guard.message });
    return;
  }
  db.prepare("UPDATE campaigns SET status = 'running' WHERE id = ? AND status = 'paused'").run(id);
  void runCampaignWorker(id);
  res.json({ ok: true, message: 'Campaign resumed.' });
});

app.post('/api/campaigns/:id/cancel', (req, res) => {
  const id = Number(req.params.id);
  db.prepare("UPDATE campaigns SET status = 'cancelled' WHERE id = ?").run(id);
  db.prepare("UPDATE campaign_recipients SET status = 'failed', error_reason = 'Cancelled by operator.' WHERE campaign_id = ? AND status = 'pending'").run(id);
  recomputeCampaignCounts(id);
  res.json({ ok: true, message: 'Campaign cancelled.' });
});

app.post('/api/campaigns/:id/retry-failed', (req, res) => {
  const id = Number(req.params.id);
  const { guard } = pendingCampaignBudgetGuard(id);
  const failedCount = (
    db.prepare("SELECT COUNT(*) as cnt FROM campaign_recipients WHERE campaign_id = ? AND status = 'failed'").get(id) as { cnt: number }
  ).cnt;
  if (failedCount > 0 && guard.exceedsBudget && guard.enforcement === 'block') {
    res.status(400).json({ error: guard.message });
    return;
  }
  const reset = db
    .prepare("UPDATE campaign_recipients SET status = 'pending', error_reason = '' WHERE campaign_id = ? AND status = 'failed'")
    .run(id);
  if (reset.changes === 0) {
    res.status(400).json({ error: 'There are no failed recipients to retry.' });
    return;
  }
  db.prepare("UPDATE campaigns SET status = 'running' WHERE id = ?").run(id);
  recomputeCampaignCounts(id);
  void runCampaignWorker(id);
  res.json({ ok: true, retried: reset.changes, message: `Retrying ${reset.changes} failed recipient(s).` });
});

// ============================================================
// AUTOMATION: KEYWORD RULES, AI ASSISTANT, QUICK REPLIES
// ============================================================
app.get('/api/automation', (_req, res) => {
  const rules = db.prepare('SELECT * FROM auto_rules ORDER BY id DESC').all();
  const aiKey = getSetting('ai_api_key');
  const aiProvider = getSetting('ai_provider') || 'gemini';
  res.json({
    rules,
    optOutReply: getSetting('opt_out_reply'),
    ai: {
      enabled: getSetting('ai_enabled') === '1',
      provider: aiProvider,
      defaultModel: getDefaultAiModel(aiProvider),
      model: getSetting('ai_model') || getDefaultAiModel(aiProvider),
      hasApiKey: Boolean(aiKey),
      apiKeyMasked: aiKey ? maskSecret(aiKey) : '',
      hasEnvGeminiKey: Boolean(process.env.GEMINI_API_KEY),
      systemPrompt: getSetting('ai_system_prompt'),
      businessHoursOnly: getSetting('business_hours_only') === '1',
      businessHoursStart: getSetting('business_hours_start') || '09:00',
      businessHoursEnd: getSetting('business_hours_end') || '20:00',
    },
  });
});

app.post('/api/automation/rules', (req, res) => {
  const { keyword, matchType, replyText } = req.body as {
    keyword?: string;
    matchType?: 'contains' | 'equals';
    replyText?: string;
  };
  if (!keyword?.trim() || !replyText?.trim()) {
    res.status(400).json({ error: 'Enter both a keyword and a reply message.' });
    return;
  }
  const type = matchType === 'equals' ? 'equals' : 'contains';
  const ins = db
    .prepare('INSERT INTO auto_rules (keyword, match_type, reply_text, is_active) VALUES (?, ?, ?, 1)')
    .run(keyword.trim(), type, replyText.trim());
  res.json({ ok: true, id: Number(ins.lastInsertRowid), message: 'Auto-reply rule added.' });
});

app.put('/api/automation/rules/:id', (req, res) => {
  const id = Number(req.params.id);
  const { keyword, matchType, replyText, isActive } = req.body as {
    keyword?: string;
    matchType?: string;
    replyText?: string;
    isActive?: boolean;
  };
  db.prepare(
    `UPDATE auto_rules
     SET keyword = COALESCE(?, keyword),
         match_type = COALESCE(?, match_type),
         reply_text = COALESCE(?, reply_text),
         is_active = COALESCE(?, is_active)
     WHERE id = ?`
  ).run(
    keyword !== undefined ? keyword.trim() : null,
    matchType !== undefined ? (matchType === 'equals' ? 'equals' : 'contains') : null,
    replyText !== undefined ? replyText.trim() : null,
    isActive !== undefined ? (isActive ? 1 : 0) : null,
    id
  );
  res.json({ ok: true, message: 'Rule updated.' });
});

app.delete('/api/automation/rules/:id', (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid rule ID.' });
    return;
  }
  const result = db.prepare('DELETE FROM auto_rules WHERE id = ?').run(id);
  if (result.changes === 0) {
    res.status(404).json({ error: 'Rule not found.' });
    return;
  }
  res.json({ ok: true, message: 'Rule deleted.' });
});

app.put('/api/automation/opt-out', (req, res) => {
  const { optOutReply } = req.body as { optOutReply?: string };
  setSetting('opt_out_reply', (optOutReply || '').trim());
  res.json({ ok: true, message: 'Opt-out confirmation message updated.' });
});

app.put('/api/automation/ai', (req, res) => {
  const {
    enabled,
    provider,
    model,
    apiKey,
    systemPrompt,
    businessHoursOnly,
    businessHoursStart,
    businessHoursEnd,
  } = req.body as {
    enabled?: boolean;
    provider?: string;
    model?: string;
    apiKey?: string;
    systemPrompt?: string;
    businessHoursOnly?: boolean;
    businessHoursStart?: string;
    businessHoursEnd?: string;
  };

  if (enabled !== undefined) setSetting('ai_enabled', enabled ? '1' : '0');
  if (provider && ['gemini', 'groq', 'openrouter'].includes(provider.toLowerCase())) {
    setSetting('ai_provider', provider.toLowerCase());
  }
  if (model !== undefined) {
    setSetting('ai_model', model.trim().slice(0, 120));
  }
  if (apiKey !== undefined && apiKey.trim() && !apiKey.includes('*')) {
    setSetting('ai_api_key', apiKey.trim());
  }
  if (systemPrompt !== undefined) setSetting('ai_system_prompt', systemPrompt.trim());
  if (businessHoursOnly !== undefined) setSetting('business_hours_only', businessHoursOnly ? '1' : '0');
  if (businessHoursStart !== undefined) setSetting('business_hours_start', businessHoursStart.trim());
  if (businessHoursEnd !== undefined) setSetting('business_hours_end', businessHoursEnd.trim());

  res.json({ ok: true, message: 'AI Assistant settings saved.' });
});

app.post('/api/automation/ai/test', async (req, res) => {
  const { sampleMessage, provider, apiKey, systemPrompt, model } = req.body as {
    sampleMessage?: string;
    provider?: string;
    apiKey?: string;
    systemPrompt?: string;
    model?: string;
  };
  if (!sampleMessage?.trim()) {
    res.status(400).json({ error: 'Enter a sample customer question to test.' });
    return;
  }
  const keyToUse = apiKey && !apiKey.includes('*') ? apiKey : undefined;
  const result = await generateAiReply(sampleMessage.trim(), {
    overrideProvider: provider,
    overrideKey: keyToUse,
    overridePrompt: systemPrompt,
    overrideModel: (model || '').trim() || getSetting('ai_model') || undefined,
  });
  if (!result.ok) {
    res.status(400).json({ error: result.error || 'Could not generate a test reply.' });
    return;
  }
  res.json(result);
});

// Quick Replies
app.get('/api/quick-replies', (_req, res) => {
  const rows = db.prepare('SELECT * FROM quick_replies ORDER BY id ASC').all();
  res.json({ quickReplies: rows });
});

app.post('/api/quick-replies', (req, res) => {
  const { title, body } = req.body as { title?: string; body?: string };
  if (!title?.trim() || !body?.trim()) {
    res.status(400).json({ error: 'Enter both a short title and reply text.' });
    return;
  }
  const ins = db
    .prepare('INSERT INTO quick_replies (title, body) VALUES (?, ?)')
    .run(title.trim(), body.trim());
  res.json({ ok: true, id: Number(ins.lastInsertRowid), message: 'Quick reply saved.' });
});

app.put('/api/quick-replies/:id', (req, res) => {
  const id = Number(req.params.id);
  const { title, body } = req.body as { title?: string; body?: string };
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid quick reply ID.' });
    return;
  }
  if (!title?.trim() || !body?.trim()) {
    res.status(400).json({ error: 'Title and reply text cannot be empty.' });
    return;
  }
  const result = db.prepare('UPDATE quick_replies SET title = ?, body = ? WHERE id = ?').run(
    title.trim(),
    body.trim(),
    id
  );
  if (result.changes === 0) {
    res.status(404).json({ error: 'Quick reply not found.' });
    return;
  }
  res.json({ ok: true, message: 'Quick reply updated.' });
});

app.delete('/api/quick-replies/:id', (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid quick reply ID.' });
    return;
  }
  const result = db.prepare('DELETE FROM quick_replies WHERE id = ?').run(id);
  if (result.changes === 0) {
    res.status(404).json({ error: 'Quick reply not found.' });
    return;
  }
  res.json({ ok: true, message: 'Quick reply deleted.' });
});

// Graceful API error fallback
app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'Requested action is not available.' });
});

// Mount Vite middleware in dev, or serve static dist in production
export async function startServer() {
  const isProd =
    process.env.NODE_ENV === 'production' || process.env.npm_lifecycle_event === 'start';
  const distPath = path.resolve(process.cwd(), 'dist');

  if (!isProd || !fs.existsSync(distPath)) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  // Any recipient claimed as "sending" may already have reached Meta before a
  // crash: mark as unknown for manual review rather than resending.
  db.prepare(
    `UPDATE campaign_recipients
     SET status = 'unknown',
         error_reason = 'Interrupted during send by server restart - verify in Meta Manager before retrying.',
         updated_at = ?
     WHERE status = 'sending'`
  ).run(new Date().toISOString());

  // Resume campaigns left in "running" state across a server restart
  const stuckCampaigns = db
    .prepare(
      `SELECT DISTINCT c.id FROM campaigns c
       JOIN campaign_recipients r ON r.campaign_id = c.id AND r.status = 'pending'
       WHERE c.status = 'running'`
    )
    .all() as Array<{ id: number }>;
  db.prepare(
    `UPDATE campaigns SET status = 'completed'
     WHERE status = 'running'
       AND id NOT IN (SELECT DISTINCT campaign_id FROM campaign_recipients WHERE status = 'pending')`
  ).run();
  for (const c of stuckCampaigns) {
    recomputeCampaignCounts(c.id);
    void runCampaignWorker(c.id);
  }

  app.listen(PORT, HOST, () => {
    console.log(`DeskWA server listening on http://${HOST}:${PORT}`);
  });
}

// Start listening only when run directly, so tests can import `app` safely
const isDirectRun =
  Boolean(process.argv[1]) && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) {
  startServer().catch((err) => {
    console.error('Failed to start server:', err);
    process.exit(1);
  });
}
