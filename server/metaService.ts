import { getSetting } from './db.ts';
import {
  buildMetaTemplatePayload,
  translateMetaRejectionReason,
  type TemplateCategory,
  type TemplateVariableItem,
} from './converterService.ts';

function getApiBase(): string {
  const versionRaw = getSetting('meta_api_version') || 'v27.0';
  const safeVersion = /^v\d{1,2}\.\d$/.test(versionRaw) ? versionRaw : 'v27.0';
  return `https://graph.facebook.com/${safeVersion}`;
}


export function hasMetaCredentials(): boolean {
  return Boolean(getSetting('meta_phone_number_id') && getSetting('meta_access_token'));
}

export function translateMetaError(errPayload: unknown, fallback = 'Meta could not complete this request.'): string {
  if (!errPayload || typeof errPayload !== 'object') return fallback;
  const errObj = (errPayload as { error?: { code?: number; error_subcode?: number; message?: string; error_user_msg?: string } }).error;
  if (!errObj) return fallback;

  const code = Number(errObj.code || 0);
  const subcode = Number(errObj.error_subcode || 0);

  if (code === 190) {
    return 'Your Access Token has expired or is invalid. Generate a new permanent token in Meta Business Settings and paste it in Connection settings.';
  }
  if (code === 100 && subcode === 33) {
    return 'Your Phone Number ID or WABA ID was not found. Double-check both numbers in your Meta WhatsApp Developer Console.';
  }
  if (code === 100) {
    return 'Meta rejected one of the fields sent. Please verify your Phone Number ID, WABA ID, and message text.';
  }
  if (code === 131047) {
    return 'The 24-hour customer service window has expired. Please send an Approved Template to restart this conversation.';
  }
  if (code === 131026) {
    return 'This phone number could not receive the message (not registered on WhatsApp or temporarily unavailable).';
  }
  if (code === 131051) {
    return 'Unsupported message type for this recipient.';
  }
  if (code === 132000 || code === 132001) {
    return 'The template or its sample values do not match what Meta approved. Click Sync Status in Templates and try again.';
  }
  if (code === 131056 || code === 4 || code === 80007) {
    return 'Meta rate limit reached temporarily. Please wait a minute and retry failed messages.';
  }
  if (code === 130429) {
    return 'Too many messages sent at once. Pause briefly and retry.';
  }
  if (errObj.error_user_msg) {
    return errObj.error_user_msg;
  }
  const realMessage = errObj.message ? errObj.message.replace(/\(#\d+\)\s*/g, '') : '';
  if (realMessage) {
    if (fallback !== 'Meta could not complete this request.') {
      return `${fallback} (Meta: ${realMessage})`;
    }
    return realMessage;
  }
  return fallback;
}

export async function testMetaConnection(overrides?: {
  phoneNumberId?: string;
  wabaId?: string;
  accessToken?: string;
  apiVersion?: string;
}): Promise<{ ok: boolean; displayPhone?: string; verifiedName?: string; message: string }> {
  const phoneId = (overrides?.phoneNumberId ?? getSetting('meta_phone_number_id')).trim();
  const token = (overrides?.accessToken ?? getSetting('meta_access_token')).trim();
  const versionRaw = (overrides?.apiVersion ?? getSetting('meta_api_version')) || 'v27.0';
  const safeVersion = /^v\d{1,2}\.\d$/.test(versionRaw) ? versionRaw : 'v27.0';

  if (!phoneId || !token) {
    return {
      ok: false,
      message: 'Please enter both your Phone Number ID and Permanent Access Token before testing.',
    };
  }

  try {
    const url = `https://graph.facebook.com/${safeVersion}/${encodeURIComponent(phoneId)}?fields=display_phone_number,verified_name,quality_rating`;
    const res = await fetch(url, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
      },
      signal: AbortSignal.timeout(10000),
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return { ok: false, message: translateMetaError(data, 'Could not connect to Meta Cloud API.') };
    }

    const displayPhone = (data as { display_phone_number?: string }).display_phone_number || '';
    const verifiedName = (data as { verified_name?: string }).verified_name || '';

    return {
      ok: true,
      displayPhone,
      verifiedName,
      message: verifiedName
        ? `Connected to ${verifiedName}${displayPhone ? ` (${displayPhone})` : ''}.`
        : 'Connected to Meta WhatsApp Cloud API successfully.',
    };
  } catch (err) {
    const msg = err instanceof Error && err.name === 'TimeoutError'
      ? 'Connection to Meta timed out. Please check your internet connection and try again.'
      : 'Could not reach Meta servers. Check your credentials, internet connection, and try again.';
    return { ok: false, message: msg };
  }
}

export async function sendTextMessage(
  toPhone: string,
  body: string
): Promise<{ ok: boolean; metaMsgId: string; error?: string }> {
  if (!hasMetaCredentials()) {
    return {
      ok: false,
      metaMsgId: '',
      error: 'Meta WhatsApp API credentials are not configured. Go to Settings > Connection and add your real Meta credentials.',
    };
  }

  const phoneId = getSetting('meta_phone_number_id').trim();
  const token = getSetting('meta_access_token').trim();

  try {
    const res = await fetch(`${getApiBase()}/${encodeURIComponent(phoneId)}/messages`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: toPhone,
        type: 'text',
        text: { preview_url: false, body },
      }),
      signal: AbortSignal.timeout(12000),
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return { ok: false, metaMsgId: '', error: translateMetaError(data) };
    }

    const msgId =
      ((data as { messages?: Array<{ id?: string }> }).messages?.[0]?.id) ||
      `wamid.${Date.now()}`;
    return { ok: true, metaMsgId: msgId };
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err || '');
    return {
      ok: false,
      metaMsgId: '',
      error: detail
        ? `Could not reach WhatsApp servers: ${detail}`
        : 'Could not reach WhatsApp servers. Please retry in a moment.',
    };
  }
}

export async function sendTemplateMessage(params: {
  toPhone: string;
  templateName: string;
  language: string;
  variableValues: string[];
}): Promise<{ ok: boolean; metaMsgId: string; error?: string }> {
  if (!hasMetaCredentials()) {
    return {
      ok: false,
      metaMsgId: '',
      error: 'Meta WhatsApp API credentials are not configured. Go to Settings > Connection and add your real Meta credentials.',
    };
  }

  const phoneId = getSetting('meta_phone_number_id').trim();
  const token = getSetting('meta_access_token').trim();

  const components =
    params.variableValues.length > 0
      ? [
          {
            type: 'body',
            parameters: params.variableValues.map((v) => ({
              type: 'text',
              text: String(v || ''),
            })),
          },
        ]
      : [];

  try {
    const res = await fetch(`${getApiBase()}/${encodeURIComponent(phoneId)}/messages`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        to: params.toPhone,
        type: 'template',
        template: {
          name: params.templateName,
          language: { code: params.language || 'en_US' },
          ...(components.length > 0 ? { components } : {}),
        },
      }),
      signal: AbortSignal.timeout(12000),
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return { ok: false, metaMsgId: '', error: translateMetaError(data) };
    }

    const msgId =
      ((data as { messages?: Array<{ id?: string }> }).messages?.[0]?.id) ||
      `wamid.${Date.now()}`;
    return { ok: true, metaMsgId: msgId };
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err || '');
    return {
      ok: false,
      metaMsgId: '',
      error: detail
        ? `Could not reach WhatsApp servers: ${detail}`
        : 'Could not reach WhatsApp servers. Please retry in a moment.',
    };
  }
}

export async function submitTemplateToMeta(params: {
  name: string;
  category: TemplateCategory;
  language: string;
  metaBody: string;
  variableMap: TemplateVariableItem[];
}): Promise<{ ok: boolean; status: string; metaTemplateId: string; rejectionReason?: string; error?: string }> {
  if (!hasMetaCredentials()) {
    return {
      ok: false,
      status: 'ERROR',
      metaTemplateId: '',
      error: 'To submit templates to Meta, configure real Meta credentials in Settings > Connection.',
    };
  }

  const wabaId = getSetting('meta_waba_id').trim();
  const token = getSetting('meta_access_token').trim();
  if (!wabaId) {
    return {
      ok: false,
      status: 'PENDING',
      metaTemplateId: '',
      error: 'Please enter your WhatsApp Business Account (WABA) ID in Settings > Connection first.',
    };
  }

  const payload = buildMetaTemplatePayload(params);

  try {
    const res = await fetch(`${getApiBase()}/${encodeURIComponent(wabaId)}/message_templates`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(15000),
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return {
        ok: false,
        status: 'REJECTED',
        metaTemplateId: '',
        error: translateMetaError(data, 'Meta could not accept this template.'),
      };
    }

    const id = String((data as { id?: string }).id || '');
    const status = String((data as { status?: string }).status || 'PENDING').toUpperCase();
    return { ok: true, status, metaTemplateId: id };
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err || '');
    return {
      ok: false,
      status: 'PENDING',
      metaTemplateId: '',
      error: detail
        ? `Could not reach Meta servers to submit the template: ${detail}`
        : 'Could not reach Meta servers to submit the template.',
    };
  }
}

export async function fetchTemplatesFromMeta(): Promise<{
  ok: boolean;
  items: Array<{
    id: string;
    name: string;
    status: string;
    category: string;
    rejectionReason: string;
    body: string;
    displayText: string;
    language: string;
  }>;
  error?: string;
}> {
  // real mode only
  const wabaId = getSetting('meta_waba_id').trim();
  const token = getSetting('meta_access_token').trim();
  if (!wabaId || !token) {
    return {
      ok: false,
      items: [],
      error: 'Connect your WABA ID and Access Token in Settings > Connection to sync template statuses.',
    };
  }

  try {
    const list: Array<{
      id: string;
      name: string;
      status: string;
      category: string;
      rejectionReason: string;
      body: string;
      displayText: string;
      language: string;
    }> = [];
    let nextUrl: string | null =
      `${getApiBase()}/${encodeURIComponent(wabaId)}/message_templates?fields=id,name,status,category,rejected_reason,language,components&limit=100`;
    let pages = 0;

    while (nextUrl && pages < 20) {
      pages++;
      const res = await fetch(nextUrl, {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(12000),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        return { ok: false, items: [], error: translateMetaError(data) };
      }
      for (const t of ((data as { data?: Array<Record<string, unknown>> }).data || [])) {
        const components = (t.components || []) as Array<{ type?: string; text?: string; example?: { body_text?: string[] } }>;
        const bodyComp = components.find((c) => String(c.type || '').toUpperCase() === 'BODY');
        const body = String(bodyComp?.text || '');
        const rawExample = bodyComp?.example?.body_text?.[0];
        const displayText = rawExample
          ? String(rawExample)
          : body.replace(/\{\{(\d+)\}\}/g, (_m, n: string) => `{{Var ${n}}}`);
        list.push({
          id: String(t.id || ''),
          name: String(t.name || ''),
          status: String(t.status || 'PENDING').toUpperCase(),
          category: String(t.category || 'UTILITY').toLowerCase(),
          rejectionReason: translateMetaRejectionReason(String(t.rejected_reason || '')),
          body,
          displayText,
          language: String(t.language || 'en_US'),
        });
      }
      nextUrl = (data as { paging?: { next?: string } }).paging?.next || null;
    }

    return { ok: true, items: list };
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err || '');
    return {
      ok: false,
      items: [],
      error: detail
        ? `Could not sync template statuses from Meta: ${detail}`
        : 'Could not sync template statuses from Meta right now.',
    };
  }
}
