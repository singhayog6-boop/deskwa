// Indian phone number normalization & lightweight CSV parser

export interface PhoneCleanResult {
  valid: boolean;
  normalized: string;
  reason?: string;
}

export function normalizeIndianPhone(input: string): PhoneCleanResult {
  const raw = String(input ?? '').trim();
  if (!raw) {
    return { valid: false, normalized: '', reason: 'Empty phone number' };
  }
  // Remove spaces, dashes, brackets, dots, plus signs
  let digits = raw.replace(/[\s\-().+]/g, '').replace(/\D/g, '');

  if (!digits) {
    return { valid: false, normalized: '', reason: 'No digits found' };
  }

  // Strip international prefix 00
  if (digits.startsWith('00')) {
    digits = digits.slice(2);
  }

  // Strip single leading trunk zero on 11-digit Indian number (e.g., 09820112233)
  if (digits.length === 11 && digits.startsWith('0')) {
    digits = digits.slice(1);
  }

  // Auto-prepend 91 to 10-digit Indian mobile numbers
  if (digits.length === 10) {
    if (/^[6-9]\d{9}$/.test(digits)) {
      return { valid: true, normalized: `91${digits}` };
    }
    return { valid: false, normalized: digits, reason: 'Invalid 10-digit Indian mobile number' };
  }

  // Already has 91 country code
  if (digits.length === 12 && digits.startsWith('91')) {
    const local = digits.slice(2);
    if (/^[6-9]\d{9}$/.test(local)) {
      return { valid: true, normalized: digits };
    }
    return { valid: false, normalized: digits, reason: 'Invalid Indian mobile digits' };
  }

  // Allow other valid international E.164 lengths (11-15 digits)
  if (digits.length >= 11 && digits.length <= 15) {
    return { valid: true, normalized: digits };
  }

  return { valid: false, normalized: digits, reason: `Unexpected length (${digits.length} digits)` };
}

export interface ParsedCsvTable {
  headers: string[];
  rows: Record<string, string>[];
}

// RFC-4180 aware CSV parser with zero external dependency issues
export function parseCsvText(csvText: string): ParsedCsvTable {
  const text = String(csvText || '').replace(/^\uFEFF/, '');
  const records: string[][] = [];
  let currentRow: string[] = [];
  let currentField = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        currentField += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        currentField += ch;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        currentRow.push(currentField.trim());
        currentField = '';
      } else if (ch === '\r' && next === '\n') {
        currentRow.push(currentField.trim());
        if (currentRow.some((c) => c.length > 0)) {
          records.push(currentRow);
        }
        currentRow = [];
        currentField = '';
        i++;
      } else if (ch === '\n' || ch === '\r') {
        currentRow.push(currentField.trim());
        if (currentRow.some((c) => c.length > 0)) {
          records.push(currentRow);
        }
        currentRow = [];
        currentField = '';
      } else {
        currentField += ch;
      }
    }
  }

  currentRow.push(currentField.trim());
  if (currentRow.some((c) => c.length > 0)) {
    records.push(currentRow);
  }

  if (records.length === 0) {
    return { headers: [], rows: [] };
  }

  const headers = records[0].map((h, idx) => h || `column_${idx + 1}`);
  const rows: Record<string, string>[] = [];

  for (let r = 1; r < records.length; r++) {
    const rowObj: Record<string, string> = {};
    let hasValue = false;
    for (let c = 0; c < headers.length; c++) {
      const value = records[r][c] ?? '';
      rowObj[headers[c]] = value;
      if (value.trim()) hasValue = true;
    }
    if (hasValue) {
      rows.push(rowObj);
    }
  }

  return { headers, rows };
}

export function detectPhoneColumn(headers: string[]): string {
  const patterns = ['phone', 'mobile', 'number', 'whatsapp', 'contact', 'tel', 'cell', 'no'];
  const lower = headers.map((h) => ({ raw: h, norm: h.toLowerCase().trim() }));
  for (const p of patterns) {
    const match = lower.find((h) => h.norm === p || h.norm.includes(p));
    if (match) return match.raw;
  }
  return headers[0] || '';
}

export function detectNameColumn(headers: string[]): string {
  const patterns = ['name', 'customer', 'client', 'full name', 'first'];
  const lower = headers.map((h) => ({ raw: h, norm: h.toLowerCase().trim() }));
  for (const p of patterns) {
    const match = lower.find((h) => h.norm === p || h.norm.includes(p));
    if (match) return match.raw;
  }
  return '';
}

export function detectTagsColumn(headers: string[]): string {
  const patterns = ['tag', 'group', 'label', 'segment', 'category'];
  const lower = headers.map((h) => ({ raw: h, norm: h.toLowerCase().trim() }));
  for (const p of patterns) {
    const match = lower.find((h) => h.norm === p || h.norm.includes(p));
    if (match) return match.raw;
  }
  return '';
}

export function autoMapVariableColumn(label: string, headers: string[]): string {
  const normLabel = label.toLowerCase().replace(/[^a-z0-9]/g, '');
  for (const h of headers) {
    const normH = h.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (normH === normLabel || normH.includes(normLabel) || normLabel.includes(normH)) {
      return h;
    }
  }
  if (normLabel.includes('order')) {
    return headers.find((h) => /order|inv|bill|ref|id/i.test(h)) || '';
  }
  if (normLabel.includes('amount')) {
    return headers.find((h) => /amount|price|total|cost|rs|inr|fee|due/i.test(h)) || '';
  }
  if (normLabel.includes('date')) {
    return headers.find((h) => /date|day|time|due|deadline/i.test(h)) || '';
  }
  if (normLabel.includes('name')) {
    return detectNameColumn(headers);
  }
  return '';
}
