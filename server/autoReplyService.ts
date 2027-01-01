import crypto from 'crypto';
import { db, getSetting } from './db.ts';
import { getDefaultAiModel } from './aiModels.ts';
import { sendTextMessage } from './metaService.ts';
import { calculateOutboundMessageCost } from './rateService.ts';

const OPT_OUT_WORDS = new Set(['stop', 'unsubscribe', 'cancel messages', 'opt out', 'optout', 'रोको', 'बंद करो']);
const OPT_IN_WORDS = new Set(['start', 'subscribe', 'unstop']);

function normalizeCommand(text: string): string {
  return String(text || '')
    .toLowerCase()
    .trim()
    .replace(/[.!?,;:'"()\-–—।॥]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function isWithinBusinessHours(): boolean {
  const onlyHours = getSetting('business_hours_only') === '1';
  if (!onlyHours) return true;

  const startStr = getSetting('business_hours_start') || '09:00';
  const endStr = getSetting('business_hours_end') || '20:00';

  // Compute current time in IST (Asia/Kolkata, UTC+5:30)
  const now = new Date();
  const istParts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(now);

  const hh = Number(istParts.find((p) => p.type === 'hour')?.value || 0);
  const mm = Number(istParts.find((p) => p.type === 'minute')?.value || 0);
  const currentMins = hh * 60 + mm;

  const [sh, sm] = startStr.split(':').map(Number);
  const [eh, em] = endStr.split(':').map(Number);
  const startMins = (sh || 0) * 60 + (sm || 0);
  const endMins = (eh || 20) * 60 + (em || 0);

  return currentMins >= startMins && currentMins <= endMins;
}

interface AiReplyResult {
  ok: boolean;
  reply?: string;
  error?: string;
  provider: string;
}

interface AiProviderRequest {
  customerMessage: string;
  model: string;
  userKey: string;
  systemPrompt: string;
}

async function callGemini(req: AiProviderRequest): Promise<AiReplyResult> {
  const apiKey = req.userKey || process.env.GEMINI_API_KEY || '';
  if (!apiKey) {
    return {
      ok: false,
      provider: 'gemini',
      error: 'No Gemini API key is configured. Add your key in Automation > AI Assistant.',
    };
  }
  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(req.model)}:generateContent?key=${encodeURIComponent(apiKey)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: req.systemPrompt }] },
        contents: [{ role: 'user', parts: [{ text: req.customerMessage }] }],
        generationConfig: { maxOutputTokens: 220, temperature: 0.4 },
      }),
      signal: AbortSignal.timeout(15000),
    }
  );
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = (data as { error?: { message?: string } })?.error?.message || 'Gemini could not generate a reply. Check your API key.';
    return { ok: false, provider: 'gemini', error: msg };
  }
  const parts = (data as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> })?.candidates?.[0]?.content?.parts || [];
  const text = parts.map((p) => p.text || '').join('').trim();
  if (!text) {
    return { ok: false, provider: 'gemini', error: 'Gemini returned an empty reply.' };
  }
  return { ok: true, reply: text, provider: 'gemini' };
}

async function callOpenAiCompatible(
  provider: 'groq' | 'openrouter',
  req: AiProviderRequest
): Promise<AiReplyResult> {
  if (!req.userKey) {
    return {
      ok: false,
      provider,
      error: `Enter your ${provider === 'groq' ? 'Groq' : 'OpenRouter'} API key in Automation > AI Assistant first.`,
    };
  }
  const url =
    provider === 'groq'
      ? 'https://api.groq.com/openai/v1/chat/completions'
      : 'https://openrouter.ai/api/v1/chat/completions';
  const capitalized = provider === 'groq' ? 'Groq' : 'OpenRouter';
  const res = await fetch(url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${req.userKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: req.model,
      messages: [
        { role: 'system', content: req.systemPrompt },
        { role: 'user', content: req.customerMessage },
      ],
      max_tokens: 220,
    }),
    signal: AbortSignal.timeout(15000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    return {
      ok: false,
      provider,
      error:
        (data as { error?: { message?: string } }).error?.message ||
        `${capitalized} could not generate a reply. Check your API key.`,
    };
  }
  const reply = (data as { choices?: Array<{ message?: { content?: string } }> }).choices?.[0]
    ?.message?.content?.trim();
  return reply
    ? { ok: true, reply, provider }
    : { ok: false, provider, error: `${capitalized} returned an empty reply.` };
}

export async function generateAiReply(
  customerMessage: string,
  options?: { overrideProvider?: string; overrideKey?: string; overridePrompt?: string; overrideModel?: string }
): Promise<AiReplyResult> {
  const provider = (options?.overrideProvider || getSetting('ai_provider') || 'gemini').toLowerCase();
  const model = String(options?.overrideModel || getSetting('ai_model') || getDefaultAiModel(provider)).trim();
  const savedKey = getSetting('ai_api_key').trim();
  const userKey = (options?.overrideKey !== undefined ? options.overrideKey : savedKey).trim();
  const systemPrompt =
    options?.overridePrompt ||
    getSetting('ai_system_prompt') ||
    'You are a polite WhatsApp business assistant. Keep answers clear and concise.';

  const req: AiProviderRequest = { customerMessage, model, userKey, systemPrompt };
  try {
    if (provider === 'gemini') return await callGemini(req);
    if (provider === 'groq' || provider === 'openrouter') {
      return await callOpenAiCompatible(provider, req);
    }
    return { ok: false, provider, error: 'Unsupported AI provider selected.' };
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err || '');
    return {
      ok: false,
      provider,
      error: detail
        ? `${provider} request failed: ${detail}`
        : 'Could not reach the AI provider right now. Check your key and try again.',
    };
  }
}

interface IncomingMessageParams {
  phone: string;
  name?: string;
  body: string;
  metaMsgId?: string;
}

interface ContactAutoReplyState {
  id: number;
  name: string;
  is_blocked: number;
  ai_paused_until: string | null;
}

function upsertInboundContact(params: IncomingMessageParams, nowIso: string): ContactAutoReplyState | undefined {
  const existing = db.prepare('SELECT * FROM contacts WHERE phone = ?').get(params.phone) as
    | ContactAutoReplyState
    | undefined;
  if (!existing) {
    db.prepare(
      `INSERT INTO contacts (phone, name, tags, is_blocked, unread_count, last_customer_msg_at, created_at)
       VALUES (?, ?, 'New Lead', 0, 1, ?, ?)`
    ).run(params.phone, params.name || '', nowIso, nowIso);
  } else {
    db.prepare(
      `UPDATE contacts
       SET last_customer_msg_at = ?,
           unread_count = unread_count + 1,
           name = CASE WHEN name = '' AND ? != '' THEN ? ELSE name END
       WHERE phone = ?`
    ).run(nowIso, params.name || '', params.name || '', params.phone);
  }
  return existing;
}

function recordAutoReplyMessage(
  params: IncomingMessageParams,
  text: string,
  sent: { ok: boolean; metaMsgId: string; error?: string },
  senderType: string,
  costInr: number
): void {
  const msgId =
    sent.metaMsgId ||
    (params.metaMsgId
      ? `wamid.autoreply_${params.metaMsgId}`
      : `autoreply_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`);
  db.prepare(
    `INSERT OR IGNORE INTO messages (contact_phone, direction, body, category, cost_inr, meta_msg_id, status, error_reason, sender_type, created_at)
     VALUES (?, 'outbound', ?, 'service', ?, ?, ?, ?, ?, ?)`
  ).run(
    params.phone,
    text,
    sent.ok ? costInr : 0,
    msgId,
    sent.ok ? 'sent' : 'failed',
    sent.error || '',
    senderType,
    new Date().toISOString()
  );
}

function findMatchingKeywordRule(bodyLower: string): { reply_text: string } | undefined {
  const rules = db
    .prepare('SELECT * FROM auto_rules WHERE is_active = 1 ORDER BY id ASC')
    .all() as Array<{ id: number; keyword: string; match_type: string; reply_text: string }>;
  for (const rule of rules) {
    const kw = rule.keyword.trim().toLowerCase();
    if (!kw) continue;
    if (rule.match_type === 'equals' ? bodyLower === kw : bodyLower.includes(kw)) {
      return rule;
    }
  }
  return undefined;
}

function shouldRunAiAutoReply(contact?: { ai_paused_until: string | null }): boolean {
  if (getSetting('ai_enabled') !== '1') return false;
  if (contact?.ai_paused_until) {
    const pausedUntil = new Date(contact.ai_paused_until).getTime();
    if (pausedUntil > Date.now()) return false;
  }
  return isWithinBusinessHours();
}

export async function processIncomingMessage(params: IncomingMessageParams): Promise<{
  savedMessageId: number;
  triggeredAction: 'none' | 'opt_out' | 'opt_in' | 'keyword_rule' | 'ai_reply';
  autoReplyText?: string;
}> {
  const nowIso = new Date().toISOString();
  const bodyTrim = params.body.trim();
  const bodyLower = normalizeCommand(bodyTrim);

  // Idempotency: Meta webhooks can deliver the same message ID more than once
  if (params.metaMsgId) {
    const duplicate = db
      .prepare("SELECT id FROM messages WHERE meta_msg_id = ? AND direction = 'inbound'")
      .get(params.metaMsgId) as { id: number } | undefined;
    if (duplicate) {
      return { savedMessageId: duplicate.id, triggeredAction: 'none' };
    }
  }

  // Upsert contact & open 24-hour customer service window
  const existing = upsertInboundContact(params, nowIso);

  // Record incoming message (ignore duplicates by meta_msg_id)
  const ins = db
    .prepare(
      `INSERT OR IGNORE INTO messages (contact_phone, direction, body, category, cost_inr, meta_msg_id, status, sender_type, created_at)
       VALUES (?, 'inbound', ?, 'service', 0, ?, 'delivered', 'customer', ?)`
    )
    .run(params.phone, bodyTrim, params.metaMsgId || `in_${Date.now()}`, nowIso);

  if (ins.changes === 0) {
    return { savedMessageId: 0, triggeredAction: 'none' };
  }
  const savedMessageId = Number(ins.lastInsertRowid);
  const serviceCost = calculateOutboundMessageCost('service').costInr;

  // 1. Check STOP / UNSUBSCRIBE opt-out
  if (OPT_OUT_WORDS.has(bodyLower)) {
    db.prepare('UPDATE contacts SET is_blocked = 1 WHERE phone = ?').run(params.phone);
    const confirmText =
      getSetting('opt_out_reply') ||
      'You have been unsubscribed from future promotional updates. Reply START anytime to re-subscribe.';
    const sent = await sendTextMessage(params.phone, confirmText);
    recordAutoReplyMessage(params, confirmText, sent, 'system', serviceCost);
    return { savedMessageId, triggeredAction: 'opt_out', autoReplyText: confirmText };
  }

  // 2. Check START opt-in
  if (OPT_IN_WORDS.has(bodyLower) && existing?.is_blocked === 1) {
    db.prepare('UPDATE contacts SET is_blocked = 0 WHERE phone = ?').run(params.phone);
    const welcomeBack = 'Welcome back! You have been re-subscribed to updates from us.';
    const sent = await sendTextMessage(params.phone, welcomeBack);
    recordAutoReplyMessage(params, welcomeBack, sent, 'system', serviceCost);
    return { savedMessageId, triggeredAction: 'opt_in', autoReplyText: welcomeBack };
  }

  // Do not auto-reply to blocked contacts
  const refreshedContact = db
    .prepare('SELECT is_blocked, ai_paused_until FROM contacts WHERE phone = ?')
    .get(params.phone) as { is_blocked: number; ai_paused_until: string | null } | undefined;
  if (refreshedContact?.is_blocked === 1) {
    return { savedMessageId, triggeredAction: 'none' };
  }

  // 3. Check keyword auto-reply rules
  const rule = findMatchingKeywordRule(bodyLower);
  if (rule) {
    const sent = await sendTextMessage(params.phone, rule.reply_text);
    recordAutoReplyMessage(params, rule.reply_text, sent, 'rule', serviceCost);
    return { savedMessageId, triggeredAction: 'keyword_rule', autoReplyText: rule.reply_text };
  }

  // 4. Optional AI assistant (check enabled, human handoff 2h pause, business hours)
  if (!shouldRunAiAutoReply(refreshedContact)) {
    return { savedMessageId, triggeredAction: 'none' };
  }

  const aiResult = await generateAiReply(bodyTrim);
  if (!aiResult.ok) {
    console.error(
      `[AI auto-reply] provider=${aiResult.provider} failed: ${aiResult.error || 'unknown error'}`
    );
  }
  if (aiResult.ok && aiResult.reply) {
    const sent = await sendTextMessage(params.phone, aiResult.reply);
    if (!sent.ok) {
      console.error(`[AI auto-reply] provider=${aiResult.provider} send failed: ${sent.error || 'unknown error'}`);
    }
    recordAutoReplyMessage(params, aiResult.reply, sent, 'ai', serviceCost);
    return { savedMessageId, triggeredAction: 'ai_reply', autoReplyText: aiResult.reply };
  }

  return { savedMessageId, triggeredAction: 'none' };
}
