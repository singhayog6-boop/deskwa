import { useState, useEffect } from 'react';
import { Plus, Trash2, Send } from 'lucide-react';
import type { AutoRuleRow } from '../types';
import { apiFetch } from '../lib/api';

interface AutomationViewProps {
  notify: (text: string, type?: 'success' | 'error' | 'info') => void;
}

interface AutomationPayload {
  rules: AutoRuleRow[];
  optOutReply: string;
  ai: {
    enabled: boolean;
    provider: 'gemini' | 'groq' | 'openrouter';
    defaultModel: string;
    model: string;
    hasApiKey: boolean;
    apiKeyMasked: string;
    hasEnvGeminiKey: boolean;
    systemPrompt: string;
    businessHoursOnly: boolean;
    businessHoursStart: string;
    businessHoursEnd: string;
  };
}

export function AutomationView({ notify }: AutomationViewProps) {
  const [rules, setRules] = useState<AutoRuleRow[]>([]);
  const [keyword, setKeyword] = useState('');
  const [matchType, setMatchType] = useState<'contains' | 'equals'>('contains');
  const [replyText, setReplyText] = useState('');
  const [addingRule, setAddingRule] = useState(false);

  const [optOutReply, setOptOutReply] = useState('');
  const [savingOptOut, setSavingOptOut] = useState(false);

  // AI Assistant settings
  const [aiEnabled, setAiEnabled] = useState(false);
  const [aiProvider, setAiProvider] = useState<'gemini' | 'groq' | 'openrouter'>('gemini');
  const [aiDefaultModel, setAiDefaultModel] = useState('');
  const [aiModel, setAiModel] = useState('');
  const [aiKey, setAiKey] = useState('');
  const [aiHasSavedKey, setAiHasSavedKey] = useState(false);
  const [hasEnvGeminiKey, setHasEnvGeminiKey] = useState(false);
  const [aiPrompt, setAiPrompt] = useState('');
  const [bizHoursOnly, setBizHoursOnly] = useState(false);
  const [bizStart, setBizStart] = useState('09:00');
  const [bizEnd, setBizEnd] = useState('20:00');
  const [savingAi, setSavingAi] = useState(false);

  // Test AI prompt box
  const [testQuestion, setTestQuestion] = useState('');
  const [testReply, setTestReply] = useState('');
  const [testingAi, setTestingAi] = useState(false);

  async function loadAutomation() {
    try {
      const data = await apiFetch<AutomationPayload>('/api/automation');
      setRules(data.rules || []);
      setOptOutReply(data.optOutReply || '');
      setAiEnabled(data.ai.enabled);
      setAiProvider(data.ai.provider);
      setAiDefaultModel(data.ai.defaultModel || '');
      setAiModel(data.ai.model && data.ai.model !== data.ai.defaultModel ? data.ai.model : '');
      setAiHasSavedKey(data.ai.hasApiKey);
      setAiKey(data.ai.apiKeyMasked || '');
      setHasEnvGeminiKey(data.ai.hasEnvGeminiKey);
      setAiPrompt(data.ai.systemPrompt || '');
      setBizHoursOnly(data.ai.businessHoursOnly);
      setBizStart(data.ai.businessHoursStart || '09:00');
      setBizEnd(data.ai.businessHoursEnd || '20:00');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not load automation settings.', 'error');
    }
  }

  useEffect(() => {
    void loadAutomation();
  }, []);

  async function handleAddRule(e: React.FormEvent) {
    e.preventDefault();
    if (!keyword.trim() || !replyText.trim()) {
      notify('Enter both a keyword and a reply message.', 'error');
      return;
    }
    setAddingRule(true);
    try {
      await apiFetch('/api/automation/rules', {
        method: 'POST',
        body: JSON.stringify({ keyword: keyword.trim(), matchType, replyText: replyText.trim() }),
      });
      setKeyword('');
      setReplyText('');
      notify('Keyword rule added.', 'success');
      await loadAutomation();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not add rule.', 'error');
    } finally {
      setAddingRule(false);
    }
  }

  async function handleToggleRule(r: AutoRuleRow) {
    try {
      await apiFetch(`/api/automation/rules/${r.id}`, {
        method: 'PUT',
        body: JSON.stringify({ isActive: r.is_active === 0 }),
      });
      await loadAutomation();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not update rule.', 'error');
    }
  }

  async function handleDeleteRule(id: number) {
    try {
      await apiFetch(`/api/automation/rules/${id}`, { method: 'DELETE' });
      notify('Rule deleted.', 'success');
      await loadAutomation();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not delete rule.', 'error');
    }
  }

  async function handleSaveOptOut(e: React.FormEvent) {
    e.preventDefault();
    setSavingOptOut(true);
    try {
      await apiFetch('/api/automation/opt-out', {
        method: 'PUT',
        body: JSON.stringify({ optOutReply }),
      });
      notify('Opt-out confirmation message saved.', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not save opt-out message.', 'error');
    } finally {
      setSavingOptOut(false);
    }
  }

  async function handleSaveAi(e: React.FormEvent) {
    e.preventDefault();
    setSavingAi(true);
    try {
      await apiFetch('/api/automation/ai', {
        method: 'PUT',
        body: JSON.stringify({
          enabled: aiEnabled,
          provider: aiProvider,
          model: aiModel.trim(),
          apiKey: aiKey.includes('*') ? undefined : aiKey,
          systemPrompt: aiPrompt,
          businessHoursOnly: bizHoursOnly,
          businessHoursStart: bizStart,
          businessHoursEnd: bizEnd,
        }),
      });
      notify('AI Assistant settings saved.', 'success');
      await loadAutomation();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not save AI settings.', 'error');
    } finally {
      setSavingAi(false);
    }
  }

  async function handleTestAi() {
    setTestingAi(true);
    setTestReply('');
    try {
      const res = await apiFetch<{ reply: string; provider: string }>('/api/automation/ai/test', {
        method: 'POST',
        body: JSON.stringify({
          sampleMessage: testQuestion,
          provider: aiProvider,
          model: aiModel.trim() || undefined,
          apiKey: aiKey.includes('*') ? undefined : aiKey,
          systemPrompt: aiPrompt,
        }),
      });
      setTestReply(res.reply);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not generate test reply.', 'error');
    } finally {
      setTestingAi(false);
    }
  }

  return (
    <div className="space-y-6 animate-panel">
      {/* Keyword Rules */}
      <div className="bg-[#162228] border border-[#233138] rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-[#233138]">
          <h2 className="text-base font-semibold text-[#E9EDEF]">Keyword Auto-Reply Rules</h2>
          <p className="text-xs text-[#8696A0] mt-0.5">
            Instant replies when customers send common questions (always checked before the AI Assistant).
          </p>
        </div>

        <form onSubmit={handleAddRule} className="p-6 border-b border-[#233138] bg-[#111B21]/40 grid md:grid-cols-12 gap-3 items-end">
          <div className="md:col-span-2">
            <label className="block text-[11px] text-[#8696A0] mb-1">Match Type</label>
            <select
              value={matchType}
              onChange={(e) => setMatchType(e.target.value as 'contains' | 'equals')}
              className="w-full px-3 py-2 rounded-lg bg-[#0B141A] border border-[#233138] text-xs text-[#E9EDEF]"
            >
              <option value="contains">Contains</option>
              <option value="equals">Equals exactly</option>
            </select>
          </div>
          <div className="md:col-span-3">
            <label className="block text-[11px] text-[#8696A0] mb-1">Customer Keyword</label>
            <input
              type="text"
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
              placeholder="e.g., timing, price, menu"
              className="w-full px-3 py-2 rounded-lg bg-[#0B141A] border border-[#233138] text-sm text-[#E9EDEF] placeholder-[#667781] focus:border-[#00A884] focus:outline-none"
            />
          </div>
          <div className="md:col-span-5">
            <label className="block text-[11px] text-[#8696A0] mb-1">Automatic Reply</label>
            <input
              type="text"
              value={replyText}
              onChange={(e) => setReplyText(e.target.value)}
              placeholder="e.g., We are open Mon–Sat, 9:30 AM to 8:30 PM."
              className="w-full px-3 py-2 rounded-lg bg-[#0B141A] border border-[#233138] text-sm text-[#E9EDEF] placeholder-[#667781] focus:border-[#00A884] focus:outline-none"
            />
          </div>
          <div className="md:col-span-2">
            <button
              type="submit"
              disabled={addingRule}
              className="w-full px-3 py-2 rounded-lg bg-[#00A884] hover:bg-[#00C49A] text-xs font-semibold text-[#0B141A] flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer disabled:opacity-50"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add Rule</span>
            </button>
          </div>
        </form>

        <div className="divide-y divide-[#233138]">
          {rules.length === 0 ? (
            <p className="p-6 text-xs text-[#8696A0]">No keyword rules configured yet.</p>
          ) : (
            rules.map((r) => (
              <div
                key={r.id}
                className="px-6 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 hover:bg-[#1B2A31]/40"
              >
                <div className="space-y-1 flex-1 min-w-0">
                  <div className="flex items-center gap-2 text-xs">
                    <span className="text-[#8696A0]">If message</span>
                    <span className="text-[#E9EDEF] font-medium">
                      {r.match_type === 'equals' ? 'equals' : 'contains'}
                    </span>
                    <span className="font-mono text-[#00C49A]">&ldquo;{r.keyword}&rdquo;</span>
                  </div>
                  <p className="text-sm text-[#E9EDEF]/90">{r.reply_text}</p>
                </div>

                <div className="flex items-center gap-3 shrink-0">
                  <button
                    type="button"
                    role="switch"
                    aria-checked={r.is_active === 1}
                    onClick={() => handleToggleRule(r)}
                    className={`w-10 h-5 rounded-full transition-colors relative cursor-pointer ${
                      r.is_active === 1 ? 'bg-[#00A884]' : 'bg-[#2A3942]'
                    }`}
                  >
                    <span
                      className={`absolute top-0.5 w-4 h-4 rounded-full bg-white transition-transform ${
                        r.is_active === 1 ? 'left-5' : 'left-0.5'
                      }`}
                    />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDeleteRule(r.id)}
                    aria-label="Delete rule"
                    className="p-1.5 rounded-md text-[#667781] hover:text-[#E05252] hover:bg-[#202C33] cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </div>

      {/* Auto Opt-Out + Optional AI Assistant */}
      <div className="grid lg:grid-cols-12 gap-5 items-stretch">
        <form
          onSubmit={handleSaveOptOut}
          className="lg:col-span-5 bg-[#162228] border border-[#233138] rounded-xl p-6 flex flex-col justify-between gap-4"
        >
          <div className="space-y-3">
            <div>
              <h2 className="text-base font-semibold text-[#E9EDEF]">Automatic Opt-Out (STOP)</h2>
              <p className="text-xs text-[#8696A0] mt-1 leading-relaxed">
                Whenever a customer replies <span className="font-mono text-[#E9EDEF]">STOP</span> or{' '}
                <span className="font-mono text-[#E9EDEF]">UNSUBSCRIBE</span>, they are immediately marked opted out and skipped from all future broadcasts. Replying{' '}
                <span className="font-mono text-[#E9EDEF]">START</span> re-enables them.
              </p>
            </div>
            <div>
              <label className="block text-xs text-[#8696A0] mb-1.5">Confirmation Reply</label>
              <textarea
                rows={4}
                value={optOutReply}
                onChange={(e) => setOptOutReply(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-lg bg-[#0B141A] border border-[#233138] text-sm text-[#E9EDEF] focus:border-[#00A884] focus:outline-none"
              />
            </div>
          </div>
          <div className="flex justify-end">
            <button
              type="submit"
              disabled={savingOptOut}
              className="px-4 py-2 rounded-lg bg-[#202C33] hover:bg-[#26343C] border border-[#2F4048] text-xs font-medium text-[#E9EDEF] cursor-pointer disabled:opacity-50"
            >
              {savingOptOut ? 'Saving...' : 'Save Confirmation'}
            </button>
          </div>
        </form>

        <form
          onSubmit={handleSaveAi}
          className="lg:col-span-7 bg-[#162228] border border-[#233138] rounded-xl p-6 space-y-4"
        >
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 className="text-base font-semibold text-[#E9EDEF]">Optional AI Assistant</h2>
              <p className="text-xs text-[#8696A0] mt-0.5">
                Handles open-ended customer questions when no keyword rule matches. Automatically pauses for 2 hours after you reply manually.
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={aiEnabled}
              onClick={() => setAiEnabled((v) => !v)}
              className={`w-11 h-6 rounded-full transition-colors relative shrink-0 cursor-pointer ${
                aiEnabled ? 'bg-[#00A884]' : 'bg-[#2A3942]'
              }`}
            >
              <span
                className={`absolute top-1 w-4 h-4 rounded-full bg-white transition-transform ${
                  aiEnabled ? 'left-6' : 'left-1'
                }`}
              />
            </button>
          </div>

          <div className="grid sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-[#8696A0] mb-1">
                Model name {aiModel.trim() ? '(custom override)' : `(default: ${aiDefaultModel || 'provider default'})`}
              </label>
              <input
                type="text"
                value={aiModel}
                onChange={(e) => setAiModel(e.target.value)}
                placeholder={aiDefaultModel || 'Provider default model'}
                className="w-full px-3 py-2 rounded-lg bg-[#0B141A] border border-[#233138] text-sm font-mono text-[#E9EDEF] placeholder-[#667781] focus:border-[#00A884] focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs text-[#8696A0] mb-1">Provider</label>
              <select
                value={aiProvider}
                onChange={(e) => setAiProvider(e.target.value as 'gemini' | 'groq' | 'openrouter')}
                className="w-full px-3 py-2 rounded-lg bg-[#0B141A] border border-[#233138] text-sm text-[#E9EDEF] focus:border-[#00A884] focus:outline-none"
              >
                <option value="gemini">Google Gemini</option>
                <option value="groq">Groq</option>
                <option value="openrouter">OpenRouter</option>
              </select>
            </div>

            <div>
              <label className="block text-xs text-[#8696A0] mb-1">
                API Key {aiHasSavedKey ? '(saved on server)' : hasEnvGeminiKey && aiProvider === 'gemini' ? '(server default available)' : ''}
              </label>
              <input
                type="password"
                value={aiKey}
                onChange={(e) => setAiKey(e.target.value)}
                placeholder={
                  aiProvider === 'gemini' && hasEnvGeminiKey
                    ? 'Leave blank to use server key'
                    : 'Paste provider key (kept on server)'
                }
                className="w-full px-3 py-2 rounded-lg bg-[#0B141A] border border-[#233138] text-sm text-[#E9EDEF] placeholder-[#667781] focus:border-[#00A884] focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs text-[#8696A0] mb-1">
              Business Information &amp; FAQs
            </label>
            <textarea
              rows={3}
              value={aiPrompt}
              onChange={(e) => setAiPrompt(e.target.value)}
              placeholder="Share your hours, products, delivery rules, pricing, and tone..."
              className="w-full px-3.5 py-2.5 rounded-lg bg-[#0B141A] border border-[#233138] text-sm text-[#E9EDEF] focus:border-[#00A884] focus:outline-none"
            />
          </div>

          <div className="flex flex-wrap items-center gap-4 text-xs text-[#8696A0]">
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={bizHoursOnly}
                onChange={(e) => setBizHoursOnly(e.target.checked)}
                className="accent-[#00A884]"
              />
              <span>Reply only during business hours (IST)</span>
            </label>
            {bizHoursOnly && (
              <div className="flex items-center gap-2 font-mono">
                <input
                  type="time"
                  value={bizStart}
                  onChange={(e) => setBizStart(e.target.value)}
                  className="px-2 py-1 rounded bg-[#0B141A] border border-[#233138] text-[#E9EDEF]"
                />
                <span>to</span>
                <input
                  type="time"
                  value={bizEnd}
                  onChange={(e) => setBizEnd(e.target.value)}
                  className="px-2 py-1 rounded bg-[#0B141A] border border-[#233138] text-[#E9EDEF]"
                />
              </div>
            )}
          </div>

          {/* Test box */}
          <div className="pt-3 border-t border-[#233138] space-y-2">
            <label className="block text-[11px] text-[#8696A0]">Preview how AI answers</label>
            <div className="flex gap-2">
              <input
                type="text"
                value={testQuestion}
                onChange={(e) => setTestQuestion(e.target.value)}
                placeholder="Type a sample customer question to test..."
                className="flex-1 px-3 py-2 rounded-lg bg-[#0B141A] border border-[#233138] text-xs text-[#E9EDEF] placeholder-[#667781] focus:border-[#00A884] focus:outline-none"
              />
              <button
                type="button"
                onClick={handleTestAi}
                disabled={testingAi}
                className="px-3.5 py-2 rounded-lg bg-[#202C33] hover:bg-[#26343C] border border-[#2F4048] text-xs font-medium text-[#E9EDEF] flex items-center gap-1.5 whitespace-nowrap cursor-pointer disabled:opacity-50"
              >
                <Send className="w-3.5 h-3.5 text-[#00A884]" />
                <span>{testingAi ? 'Testing...' : 'Test Reply'}</span>
              </button>
            </div>
            {testReply && (
              <div className="p-3 rounded-lg bg-[#005C4B]/40 border border-[#00A884]/30 text-xs text-[#E9EDEF] leading-relaxed">
                {testReply}
              </div>
            )}
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={savingAi}
              className="px-5 py-2 rounded-lg bg-[#00A884] hover:bg-[#00C49A] text-xs font-semibold text-[#0B141A] cursor-pointer disabled:opacity-50"
            >
              {savingAi ? 'Saving...' : 'Save AI Settings'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
