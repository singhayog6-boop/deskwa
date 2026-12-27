// Plain message -> Meta Cloud API Template auto-converter & category detector

export interface TemplateVariableItem {
  index: number;
  label: string;
  sample: string;
}

export type TemplateCategory = 'marketing' | 'utility' | 'authentication';

const SAMPLE_VALUES: Record<string, string> = {
  Name: 'Customer',
  'Order No.': 'ORD-001',
  Amount: '500',
  Date: 'DD MMM',
};

const MARKETING_KEYWORDS = [
  'offer',
  'discount',
  'sale',
  'buy',
  'promo',
  'coupon',
  'deal',
  'save',
  'off',
  'flat',
  'festival',
  'festive',
  'combo',
  'cashback',
  'hurry',
  'limited',
  'exclusive',
  'special',
  'shop now',
  'free gift',
  'diwali',
  'new year',
  'ऑफर',
  'छूट',
  'सेल',
];

const UTILITY_KEYWORDS = [
  'order',
  'bill',
  'invoice',
  'ready',
  'payment',
  'reminder',
  'dispatched',
  'delivered',
  'shipped',
  'confirmed',
  'booking',
  'appointment',
  'pickup',
  'tracking',
  'receipt',
  'due',
  'scheduled',
  'update',
  'ऑर्डर',
  'बिल',
  'पेमेंट',
];

const AUTH_KEYWORDS = ['otp', 'verification code', 'one-time', 'login code', 'verify code', 'passcode', 'pin'];

export function detectTemplateCategory(text: string): {
  category: TemplateCategory;
  matchedKeywords: string[];
} {
  const lower = String(text || '').toLowerCase();

  const authMatches = AUTH_KEYWORDS.filter((kw) => {
    if (/^[a-z0-9]+$/i.test(kw) && kw.length <= 4) {
      return new RegExp(`\\b${kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(lower);
    }
    return lower.includes(kw);
  });
  if (authMatches.length > 0) {
    return { category: 'authentication', matchedKeywords: authMatches };
  }

  const marketingMatches = MARKETING_KEYWORDS.filter((kw) => {
    const escaped = kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    // Use word boundary for short English words like "off" or "buy"
    if (/^[a-z]+$/i.test(kw) && kw.length <= 4) {
      return new RegExp(`\\b${escaped}\\b`, 'i').test(lower);
    }
    return lower.includes(kw);
  });

  const utilityMatches = UTILITY_KEYWORDS.filter((kw) => lower.includes(kw));

  if (marketingMatches.length > 0 && marketingMatches.length >= utilityMatches.length) {
    return { category: 'marketing', matchedKeywords: marketingMatches };
  }
  if (utilityMatches.length > 0) {
    return { category: 'utility', matchedKeywords: utilityMatches };
  }

  return { category: 'utility', matchedKeywords: [] };
}

export function slugifyTemplateName(input: string): string {
  const cleaned = String(input || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s_]/g, '')
    .trim()
    .replace(/[\s-]+/g, '_')
    .replace(/_+/g, '_')
    .slice(0, 50);
  return cleaned || `template_${Date.now()}`;
}

export function convertDisplayTextToMeta(displayText: string): {
  metaBody: string;
  variableMap: TemplateVariableItem[];
} {
  const variableMap: TemplateVariableItem[] = [];
  const labelToIndex = new Map<string, number>();

  const metaBody = String(displayText || '').replace(/\{\{([^}]+)\}\}/g, (_full, rawLabel: string) => {
    const label = rawLabel.trim();
    if (!label) return '';

    // Keep numeric placeholders mapped nicely if someone types them
    let idx = labelToIndex.get(label);
    if (!idx) {
      idx = variableMap.length + 1;
      labelToIndex.set(label, idx);
      variableMap.push({
        index: idx,
        label,
        sample: SAMPLE_VALUES[label] || `Sample ${idx}`,
      });
    }
    return `{{${idx}}}`;
  });

  return { metaBody, variableMap };
}

export function renderTemplateWithValues(metaBody: string, values: string[]): string {
  return String(metaBody || '').replace(/\{\{(\d+)\}\}/g, (_m, numStr: string) => {
    const idx = Number(numStr) - 1;
    const val = values[idx];
    return val !== undefined ? String(val) : '';
  });
}

export function buildMetaTemplatePayload(params: {
  name: string;
  category: TemplateCategory;
  language: string;
  metaBody: string;
  variableMap: TemplateVariableItem[];
}) {
  const bodyComponent: Record<string, unknown> = {
    type: 'BODY',
    text: params.metaBody,
  };

  if (params.variableMap.length > 0) {
    bodyComponent.example = {
      body_text: [params.variableMap.map((v) => v.sample || `Sample ${v.index}`)],
    };
  }

  return {
    name: params.name,
    category: params.category.toUpperCase(),
    language: params.language || 'en_US',
    components: [bodyComponent],
  };
}

export function translateMetaRejectionReason(reason: string): string {
  const upper = String(reason || '').toUpperCase();
  if (!upper || upper === 'NONE') return '';
  if (upper.includes('INVALID_FORMAT')) {
    return 'Formatting issue: Make sure variables are not placed at the very start or end of the message without surrounding words.';
  }
  if (upper.includes('TAG_CONTENT_MISMATCH')) {
    return 'Category mismatch: The wording reads like a promotional offer. Switch the category to Marketing and submit again.';
  }
  if (upper.includes('PROMOTIONAL')) {
    return 'This message includes promotional language. Please change the category to Marketing and resubmit.';
  }
  if (upper.includes('SCAM') || upper.includes('ABUSIVE_CONTENT')) {
    return 'Meta flagged phrasing that looks misleading or overly urgent. Use clear, honest business language and resubmit.';
  }
  if (upper.includes('INCORRECT_CATEGORY')) {
    return 'Selected category does not match the message content. Switch between Marketing and Utility and try again.';
  }
  return reason;
}
