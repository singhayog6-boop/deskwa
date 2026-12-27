import { useState, useEffect, useRef } from 'react';
import { RefreshCw, Trash2, AlertCircle, CheckCircle2, Clock } from 'lucide-react';
import type { RateCardRow, TemplateRow } from '../types';
import { apiFetch } from '../lib/api';
import { categoryLabel, formatCurrency, formatDateTime, statusColorClass } from '../lib/format';

interface TemplatesViewProps {
  rateCard: RateCardRow[];
  currencySymbol: string;
  businessName: string;
  notify: (text: string, type?: 'success' | 'error' | 'info') => void;
}

const VARIABLE_CHIPS = ['Name', 'Order No.', 'Amount', 'Date'];

const SAMPLE_VALUES: Record<string, string> = {
  Name: 'Customer',
  'Order No.': 'ORD-001',
  Amount: '500',
  Date: 'DD MMM',
};

const MARKETING_WORDS = ['offer', 'discount', 'sale', 'buy', 'promo', 'coupon', 'deal', 'save', 'flat', 'festive', 'cashback', 'ऑफर', 'छूट', 'सेल'];
const UTILITY_WORDS = ['order', 'bill', 'invoice', 'ready', 'payment', 'reminder', 'dispatched', 'delivered', 'pickup', 'booking', 'ऑर्डर', 'बिल'];
const AUTH_WORDS = ['otp', 'verification code', 'login code', 'one-time', 'passcode'];

function detectCategoryClient(text: string): 'marketing' | 'utility' | 'authentication' {
  const lower = text.toLowerCase();
  if (AUTH_WORDS.some((w) => lower.includes(w))) return 'authentication';
  const mHits = MARKETING_WORDS.filter((w) => lower.includes(w)).length;
  const uHits = UTILITY_WORDS.filter((w) => lower.includes(w)).length;
  if (mHits > 0 && mHits >= uHits) return 'marketing';
  if (uHits > 0) return 'utility';
  return 'utility';
}

function renderPhonePreview(text: string): string {
  if (!text.trim()) {
    return 'Your WhatsApp message preview will appear here as you type.';
  }
  return text.replace(/\{\{([^}]+)\}\}/g, (_m, raw: string) => {
    const key = raw.trim();
    return SAMPLE_VALUES[key] || `[${key}]`;
  });
}

export function TemplatesView({ rateCard, currencySymbol, businessName, notify }: TemplatesViewProps) {
  const [templates, setTemplates] = useState<TemplateRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);

  const [displayName, setDisplayName] = useState('');
  const [displayText, setDisplayText] = useState('');
  const [language, setLanguage] = useState('en_US');
  const [manualCategory, setManualCategory] = useState<'' | 'marketing' | 'utility' | 'authentication'>('');
  const [submitting, setSubmitting] = useState(false);

  const textareaRef = useRef<HTMLTextAreaElement>(null);

  async function loadTemplates() {
    try {
      const res = await apiFetch<{ templates: TemplateRow[] }>('/api/templates');
      setTemplates(res.templates || []);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not load templates.', 'error');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadTemplates();
  }, []);

  const detectedCategory = detectCategoryClient(displayText);
  const activeCategory = manualCategory || detectedCategory;
  const activeRate = rateCard.find((r) => r.category === activeCategory);
  const costPerMsg = activeRate ? activeRate.effective_rate : 0.1357;

  function insertChip(label: string) {
    const token = `{{${label}}}`;
    const el = textareaRef.current;
    if (!el) {
      setDisplayText((prev) => `${prev}${prev.endsWith(' ') || !prev ? '' : ' '}${token}`);
      return;
    }
    const start = el.selectionStart ?? displayText.length;
    const end = el.selectionEnd ?? displayText.length;
    const updated = displayText.slice(0, start) + token + displayText.slice(end);
    setDisplayText(updated);
    requestAnimationFrame(() => {
      el.focus();
      const cursor = start + token.length;
      el.setSelectionRange(cursor, cursor);
    });
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!displayName.trim()) {
      notify('Give this template a short, friendly name.', 'error');
      return;
    }
    if (displayText.trim().length < 5) {
      notify('Write a complete message before submitting.', 'error');
      return;
    }

    setSubmitting(true);
    try {
      const res = await apiFetch<{ message: string }>('/api/templates', {
        method: 'POST',
        body: JSON.stringify({
          displayName: displayName.trim(),
          displayText: displayText.trim(),
          category: activeCategory,
          language,
        }),
      });
      notify(res.message || 'Template submitted for Meta review.', 'success');
      setDisplayName('');
      setManualCategory('');
      await loadTemplates();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not submit template.', 'error');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSync() {
    setSyncing(true);
    try {
      const res = await apiFetch<{ message: string }>('/api/templates/sync', { method: 'POST' });
      notify(res.message || 'Templates synced.', 'success');
      await loadTemplates();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not sync templates.', 'error');
    } finally {
      setSyncing(false);
    }
  }

  async function handleDelete(id: number) {
    try {
      await apiFetch(`/api/templates/${id}`, { method: 'DELETE' });
      notify('Template removed.', 'success');
      await loadTemplates();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not delete template.', 'error');
    }
  }

  return (
    <div className="space-y-6 animate-panel">
      {/* Split Composer + Live Phone Preview */}
      <div className="grid lg:grid-cols-12 gap-5 items-stretch">
        <form
          onSubmit={handleSubmit}
          className="lg:col-span-7 bg-[#162228] border border-[#233138] rounded-xl p-6 flex flex-col justify-between gap-5"
        >
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-semibold text-[#E9EDEF]">Create Message Template</h2>
                <p className="text-xs text-[#8696A0] mt-0.5">
                  Write naturally in English or Hindi. We convert fields automatically for Meta.
                </p>
              </div>
              <span className="text-xs font-mono tabular-nums text-[#00C49A]">
                {categoryLabel(activeCategory)} · {formatCurrency(costPerMsg, currencySymbol, 2)}/msg incl. GST
              </span>
            </div>

            <div className="grid sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2">
                <label className="block text-xs text-[#8696A0] mb-1.5">Template Name</label>
                <input
                  type="text"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="e.g., Order Ready Update"
                  className="w-full px-3.5 py-2.5 rounded-lg bg-[#0B141A] border border-[#233138] text-sm text-[#E9EDEF] placeholder-[#667781] focus:border-[#00A884] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs text-[#8696A0] mb-1.5">Language</label>
                <select
                  value={language}
                  onChange={(e) => setLanguage(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-lg bg-[#0B141A] border border-[#233138] text-sm text-[#E9EDEF] focus:border-[#00A884] focus:outline-none"
                >
                  <option value="en_US">English</option>
                  <option value="hi">Hindi</option>
                </select>
              </div>
            </div>

            <div>
              <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                <label className="text-xs text-[#8696A0]">Insert customer details</label>
                <div className="flex flex-wrap gap-1.5">
                  {VARIABLE_CHIPS.map((label) => (
                    <button
                      key={label}
                      type="button"
                      onClick={() => insertChip(label)}
                      className="px-2.5 py-1 rounded-md bg-[#202C33] hover:bg-[#26343C] border border-[#2F4048] text-xs font-medium text-[#00C49A] whitespace-nowrap cursor-pointer"
                    >
                      + {label}
                    </button>
                  ))}
                </div>
              </div>
              <textarea
                ref={textareaRef}
                rows={4}
                value={displayText}
                onChange={(e) => setDisplayText(e.target.value)}
                placeholder="Write your customer message in plain English or Hindi..."
                className="w-full px-3.5 py-3 rounded-lg bg-[#0B141A] border border-[#233138] text-sm text-[#E9EDEF] placeholder-[#667781] leading-relaxed focus:border-[#00A884] focus:outline-none"
              />
              {(/^\{\{[^}]+\}\}/.test(displayText.trim()) ||
                /\{\{[^}]+\}\}$/.test(displayText.trim())) && (
                <p className="flex items-center gap-1.5 text-xs text-[#D99B26] mt-1.5">
                  <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    Add a few words before and after your dynamic fields so Meta approves the format.
                  </span>
                </p>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="text-xs text-[#8696A0]">
                Auto-detected:{' '}
                <span className="text-[#E9EDEF] font-medium">{categoryLabel(detectedCategory)}</span>
              </div>
              <div className="flex items-center gap-1 p-1 bg-[#0B141A] rounded-lg">
                {(['marketing', 'utility', 'authentication'] as const).map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setManualCategory(cat)}
                    className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                      activeCategory === cat
                        ? 'bg-[#202C33] text-[#E9EDEF]'
                        : 'text-[#8696A0] hover:text-[#E9EDEF]'
                    }`}
                  >
                    {categoryLabel(cat)}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="flex items-center justify-between gap-3 pt-4 border-t border-[#233138]">
            <p className="text-[11px] text-[#667781]">
              Meta typically reviews new templates within a few minutes.
            </p>
            <button
              type="submit"
              disabled={submitting}
              className="px-5 py-2.5 rounded-lg bg-[#00A884] hover:bg-[#00C49A] text-sm font-semibold text-[#0B141A] whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
            >
              {submitting ? 'Submitting...' : 'Submit to Meta'}
            </button>
          </div>
        </form>

        {/* Live WhatsApp Phone Preview */}
        <div className="lg:col-span-5 bg-[#111B21] border border-[#233138] rounded-xl p-6 flex flex-col">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-sm font-semibold text-[#E9EDEF]">Customer Phone Preview</h3>
            <span className="text-[11px] text-[#667781]">Sample values shown</span>
          </div>

          <div className="flex-1 rounded-2xl border border-[#233138] overflow-hidden flex flex-col bg-[#0B141A]">
            <div className="px-4 py-3 bg-[#202C33] border-b border-[#2F4048]/60 flex items-center justify-between">
              <div>
                <p className="text-sm font-semibold text-[#E9EDEF] leading-tight">{businessName}</p>
                <p className="text-[11px] text-[#8696A0]">Official WhatsApp Business</p>
              </div>
            </div>

            <div className="flex-1 wa-chat-backdrop p-4 flex flex-col justify-center">
              <div className="bg-[#202C33] rounded-xl rounded-tl-sm px-4 py-3 max-w-[92%] text-sm text-[#E9EDEF] leading-relaxed shadow-sm">
                <p className="whitespace-pre-wrap break-words">{renderPhonePreview(displayText)}</p>
                <p className="text-[10px] text-[#8696A0] text-right mt-1.5 font-mono">10:30 AM</p>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Saved Templates List */}
      <div className="bg-[#162228] border border-[#233138] rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-[#233138] flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-[#E9EDEF]">Your Templates</h2>
            <p className="text-xs text-[#8696A0]">
              Only Approved templates can be used for broadcasts or expired 24-hour chats.
            </p>
          </div>
          <button
            type="button"
            onClick={handleSync}
            disabled={syncing}
            className="px-3.5 py-2 rounded-lg bg-[#202C33] hover:bg-[#26343C] border border-[#2F4048] text-xs font-medium text-[#E9EDEF] flex items-center gap-2 whitespace-nowrap cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
            <span>{syncing ? 'Syncing...' : 'Sync Status'}</span>
          </button>
        </div>

        {loading ? (
          <div className="p-6 text-xs text-[#8696A0]">Loading templates...</div>
        ) : templates.length === 0 ? (
          <div className="p-10 text-center text-sm text-[#8696A0]">
            No templates yet. Create your first message above and submit it for review.
          </div>
        ) : (
          <div className="divide-y divide-[#233138]">
            {templates.map((t) => (
              <div
                key={t.id}
                className="px-6 py-4 hover:bg-[#1B2A31]/50 transition-colors flex flex-col sm:flex-row sm:items-start justify-between gap-4"
              >
                <div className="space-y-1.5 flex-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="text-sm font-semibold text-[#E9EDEF]">{t.display_name}</span>
                    <span className="text-[#667781]">·</span>
                    <span className="text-[#8696A0]">{categoryLabel(t.category)}</span>
                    <span className="text-[#667781]">·</span>
                    <span className="font-mono tabular-nums text-[#8696A0]">
                      {formatCurrency(t.effective_rate, currencySymbol, 2)}/msg
                    </span>
                    <span className="text-[#667781]">·</span>
                    <span className="text-[#667781]">{formatDateTime(t.updated_at)}</span>
                  </div>
                  <p className="text-sm text-[#E9EDEF]/85 leading-relaxed">{t.display_text}</p>
                  {t.status === 'REJECTED' && t.rejection_reason && (
                    <div className="flex items-start gap-2 pt-1 text-xs text-[#FFB4B4]">
                      <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-[#E05252]" />
                      <span>{t.rejection_reason}</span>
                    </div>
                  )}
                </div>

                <div className="flex items-center gap-3 shrink-0">
                  <span className={`inline-flex items-center gap-1.5 text-xs font-medium ${statusColorClass(t.status)}`}>
                    {t.status === 'APPROVED' && <CheckCircle2 className="w-3.5 h-3.5" />}
                    {t.status === 'PENDING' && <Clock className="w-3.5 h-3.5" />}
                    {t.status === 'REJECTED' && <AlertCircle className="w-3.5 h-3.5" />}
                    {t.status === 'APPROVED'
                      ? 'Approved'
                      : t.status === 'PENDING'
                      ? 'Pending Review'
                      : 'Rejected'}
                  </span>
                  <button
                    type="button"
                    onClick={() => handleDelete(t.id)}
                    aria-label={`Delete ${t.display_name}`}
                    className="p-2 rounded-lg text-[#667781] hover:text-[#E05252] hover:bg-[#202C33] transition-colors cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
