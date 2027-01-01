import { useState, useEffect, useCallback } from 'react';
import {
  Lock,
  Unlock,
  Copy,
  KeyRound,
  RefreshCw,
  CheckCircle2,
  AlertCircle,
  Trash2,
  Plus,
  Edit2,
  Check,
  X,
} from 'lucide-react';
import type { QuickReplyRow, RateCardRow } from '../types';
import { apiFetch } from '../lib/api';
import { categoryLabel, formatCurrency } from '../lib/format';

interface SettingsViewProps {
  pinEnabled: boolean;
  adminUnlocked: boolean;
  onAuthChange: () => Promise<void>;
  notify: (text: string, type?: 'success' | 'error' | 'info') => void;
}

type SettingsSubTab = 'connection' | 'rates' | 'quick-replies' | 'security';

interface SettingsPayload {
  businessName: string;
  metaPhoneNumberId: string;
  metaWabaId: string;
  metaAccessTokenMasked: string;
  hasAccessToken: boolean;
  metaAppSecretMasked: string;
  hasAppSecret: boolean;
  metaVerifyToken: string;
  metaApiVersion: string;
  appMode: 'setup' | 'live';
  currencySymbol: string;
  dailyBudgetInr: number;
  budgetEnforcement: 'warn' | 'block';
  webhookUrl: string;
  pinEnabled: boolean;
  rateCard: RateCardRow[];
}

export function SettingsView({
  pinEnabled,
  adminUnlocked,
  onAuthChange,
  notify,
}: SettingsViewProps) {
  const [subTab, setSubTab] = useState<SettingsSubTab>('connection');
  const [unlockPin, setUnlockPin] = useState('');
  const [unlocking, setUnlocking] = useState(false);

  // Connection state
  const [businessName, setBusinessName] = useState('');
  const [phoneNumberId, setPhoneNumberId] = useState('');
  const [wabaId, setWabaId] = useState('');
  const [accessToken, setAccessToken] = useState('');
  const [appSecret, setAppSecret] = useState('');
  const [hasAppSecret, setHasAppSecret] = useState(false);
  const [verifyToken, setVerifyToken] = useState('');
  const [apiVersion, setApiVersion] = useState('v27.0');
  const [appMode, setAppMode] = useState<'setup' | 'live'>('setup');
  const [webhookUrl, setWebhookUrl] = useState('');
  const [savingConn, setSavingConn] = useState(false);
  const [testingConn, setTestingConn] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null);

  // Rate card state
  const [rates, setRates] = useState<RateCardRow[]>([]);
  const [rateInputs, setRateInputs] = useState<
    Record<string, Partial<Record<'base_rate' | 'gst_percent' | 'monthly_free_quota', string>>>
  >({});
  const [dailyBudget, setDailyBudget] = useState('500');
  const [budgetEnforcement, setBudgetEnforcement] = useState<'warn' | 'block'>('block');
  const [currencySymbol, setCurrencySymbol] = useState('₹');
  const [savingRates, setSavingRates] = useState(false);

  // Quick Replies state
  const [quickReplies, setQuickReplies] = useState<QuickReplyRow[]>([]);
  const [qrTitle, setQrTitle] = useState('');
  const [qrBody, setQrBody] = useState('');
  const [savingQr, setSavingQr] = useState(false);
  const [editingQrId, setEditingQrId] = useState<number | null>(null);
  const [editQrTitle, setEditQrTitle] = useState('');
  const [editQrBody, setEditQrBody] = useState('');

  // Security PIN state
  const [newPin, setNewPin] = useState('');
  const [savingPin, setSavingPin] = useState(false);

  const locked = pinEnabled && !adminUnlocked;

  const loadSettings = useCallback(async () => {
    if (locked) return;
    try {
      const [s, qr] = await Promise.all([
        apiFetch<SettingsPayload>('/api/settings'),
        apiFetch<{ quickReplies: QuickReplyRow[] }>('/api/quick-replies'),
      ]);
      setBusinessName(s.businessName);
      setPhoneNumberId(s.metaPhoneNumberId);
      setWabaId(s.metaWabaId);
      setAccessToken(s.metaAccessTokenMasked || '');
      setAppSecret(s.metaAppSecretMasked || '');
      setHasAppSecret(Boolean(s.hasAppSecret));
      setVerifyToken(s.metaVerifyToken);
      setApiVersion(s.metaApiVersion || 'v27.0');
      setAppMode(s.appMode);
      setWebhookUrl(s.webhookUrl);
      setRates(s.rateCard || []);
      setRateInputs({});
      setDailyBudget(String(s.dailyBudgetInr ?? 500));
      setBudgetEnforcement(s.budgetEnforcement || 'block');
      setCurrencySymbol(s.currencySymbol || '₹');
      setQuickReplies(qr.quickReplies || []);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not load settings.', 'error');
    }
  }, [locked, notify]);

  useEffect(() => {
    void loadSettings();
  }, [loadSettings]);

  async function handleUnlock(e: React.FormEvent) {
    e.preventDefault();
    setUnlocking(true);
    try {
      await apiFetch<{ unlocked: boolean }>('/api/auth/unlock', {
        method: 'POST',
        body: JSON.stringify({ pin: unlockPin }),
      });
      setUnlockPin('');
      notify('Settings unlocked.', 'success');
      await onAuthChange();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Incorrect PIN.', 'error');
    } finally {
      setUnlocking(false);
    }
  }

  async function handleLockNow() {
    try {
      await apiFetch('/api/auth/lock', { method: 'POST' });
    } catch (err) {
      // Server lock still applies even if the request fails
      console.warn('[DeskWA] Lock request failed; server lock still applies:', err);
    }
    notify('Dashboard locked.', 'info');
    await onAuthChange();
  }

  async function handleCopy(text: string, label: string) {
    try {
      await navigator.clipboard.writeText(text);
      notify(`${label} copied.`, 'success');
    } catch {
      notify(`Could not copy ${label}. Select and copy manually.`, 'error');
    }
  }

  async function handleGenerateVerifyToken() {
    try {
      const res = await apiFetch<{ token: string }>('/api/meta/generate-verify-token', {
        method: 'POST',
      });
      setVerifyToken(res.token);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not generate token.', 'error');
    }
  }

  async function handleTestConnection() {
    setTestingConn(true);
    setTestResult(null);
    try {
      const res = await apiFetch<{ ok: boolean; message: string }>('/api/meta/test', {
        method: 'POST',
        body: JSON.stringify({
          phoneNumberId,
          wabaId,
          accessToken: accessToken.includes('*') ? undefined : accessToken,
          apiVersion,
        }),
      });
      setTestResult(res);
    } catch (err) {
      setTestResult({ ok: false, message: err instanceof Error ? err.message : 'Test failed.' });
    } finally {
      setTestingConn(false);
    }
  }

  async function handleSaveConnection(e: React.FormEvent) {
    e.preventDefault();
    setSavingConn(true);
    try {
      await apiFetch('/api/settings/connection', {
        method: 'PUT',
        body: JSON.stringify({
          businessName,
          metaPhoneNumberId: phoneNumberId,
          metaWabaId: wabaId,
          metaAccessToken: accessToken.includes('*') ? undefined : accessToken,
          metaAppSecret: appSecret.includes('*') ? undefined : appSecret,
          metaVerifyToken: verifyToken,
          metaApiVersion: apiVersion,
          appMode,
        }),
      });
      notify('Connection settings saved.', 'success');
      await onAuthChange();
      await loadSettings();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not save connection.', 'error');
    } finally {
      setSavingConn(false);
    }
  }

  function updateRateField(
    category: string,
    field: 'base_rate' | 'gst_percent' | 'monthly_free_quota',
    rawVal: string
  ) {
    // Keep raw text so the input can be cleared and retyped
    setRateInputs((prev) => ({
      ...prev,
      [category]: { ...prev[category], [field]: rawVal },
    }));
    if (rawVal.trim() === '') return;
    const val = Number(rawVal);
    if (!Number.isFinite(val)) return;
    setRates((prev) =>
      prev.map((r) => {
        if (r.category !== category) return r;
        const next = { ...r, [field]: val };
        next.effective_rate =
          Math.round(next.base_rate * (1 + next.gst_percent / 100) * 10000) / 10000;
        return next;
      })
    );
  }

  async function handleSaveRates(e: React.FormEvent) {
    e.preventDefault();
    setSavingRates(true);
    try {
      await apiFetch('/api/rates', {
        method: 'PUT',
        body: JSON.stringify({
          rates: rates.map((r) => ({
            category: r.category,
            base_rate: r.base_rate,
            gst_percent: r.gst_percent,
            monthly_free_quota: r.monthly_free_quota,
          })),
          dailyBudgetInr: Number(dailyBudget || 0),
          budgetEnforcement,
          currencySymbol,
        }),
      });
      notify('Rate card and budget cap saved. All calculators updated.', 'success');
      await onAuthChange();
      await loadSettings();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not save rate card.', 'error');
    } finally {
      setSavingRates(false);
    }
  }

  async function handleAddQuickReply(e: React.FormEvent) {
    e.preventDefault();
    if (!qrTitle.trim() || !qrBody.trim()) return;
    setSavingQr(true);
    try {
      await apiFetch('/api/quick-replies', {
        method: 'POST',
        body: JSON.stringify({ title: qrTitle.trim(), body: qrBody.trim() }),
      });
      setQrTitle('');
      setQrBody('');
      notify('Quick reply added.', 'success');
      await loadSettings();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not add quick reply.', 'error');
    } finally {
      setSavingQr(false);
    }
  }

  async function handleUpdateQuickReply(id: number) {
    if (!editQrTitle.trim() || !editQrBody.trim()) {
      notify('Title and reply text cannot be empty.', 'error');
      return;
    }
    try {
      await apiFetch(`/api/quick-replies/${id}`, {
        method: 'PUT',
        body: JSON.stringify({ title: editQrTitle.trim(), body: editQrBody.trim() }),
      });
      setEditingQrId(null);
      notify('Quick reply updated.', 'success');
      await loadSettings();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not update quick reply.', 'error');
    }
  }

  async function handleDeleteQuickReply(id: number) {
    try {
      await apiFetch(`/api/quick-replies/${id}`, { method: 'DELETE' });
      notify('Quick reply deleted.', 'success');
      await loadSettings();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not delete quick reply.', 'error');
    }
  }

  async function handleSavePin(e: React.FormEvent) {
    e.preventDefault();
    if (!/^\d{4,8}$/.test(newPin.trim())) {
      notify('Enter a 4 to 8 digit Admin PIN.', 'error');
      return;
    }
    setSavingPin(true);
    try {
      const res = await apiFetch<{ token?: string; message: string }>('/api/auth/pin', {
        method: 'POST',
        body: JSON.stringify({ newPin: newPin.trim() }),
      });
      setNewPin('');
      notify(res.message, 'success');
      await onAuthChange();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not save Admin PIN.', 'error');
    } finally {
      setSavingPin(false);
    }
  }

  async function handleRemovePin() {
    try {
      const res = await apiFetch<{ message: string }>('/api/auth/pin', {
        method: 'POST',
        body: JSON.stringify({ remove: true }),
      });
      notify(res.message, 'success');
      await onAuthChange();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not remove PIN.', 'error');
    }
  }

  async function handleClearBusinessData() {
    try {
      const res = await apiFetch<{ message: string }>('/api/settings/reset-data', {
        method: 'POST',
      });
      notify(res.message, 'success');
      await onAuthChange();
      await loadSettings();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not clear data.', 'error');
    }
  }

  if (locked) {
    return (
      <div className="min-h-[420px] flex items-center justify-center animate-panel">
        <form
          onSubmit={handleUnlock}
          className="w-full max-w-sm bg-[#162228] border border-[#233138] rounded-xl p-8 space-y-5 text-center"
        >
          <div className="w-12 h-12 rounded-xl bg-[#202C33] border border-[#2F4048] flex items-center justify-center mx-auto text-[#00A884]">
            <Lock className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-lg font-semibold text-[#E9EDEF]">Settings Locked</h2>
            <p className="text-xs text-[#8696A0] mt-1">
              Enter your Admin PIN to unlock the entire dashboard (inbox, contacts, broadcasts, templates, and settings).
            </p>
          </div>
          <input
            type="password"
            inputMode="numeric"
            maxLength={8}
            value={unlockPin}
            onChange={(e) => setUnlockPin(e.target.value.replace(/\D/g, ''))}
            placeholder="Enter Admin PIN"
            className="w-full px-4 py-2.5 rounded-lg bg-[#0B141A] border border-[#233138] text-center text-lg font-mono tracking-widest text-[#E9EDEF] focus:border-[#00A884] focus:outline-none"
          />
          <button
            type="submit"
            disabled={unlocking || unlockPin.length < 4}
            className="w-full py-2.5 rounded-lg bg-[#00A884] hover:bg-[#00C49A] text-sm font-semibold text-[#0B141A] flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
          >
            <Unlock className="w-4 h-4" />
            <span>{unlocking ? 'Checking...' : 'Unlock Settings'}</span>
          </button>
        </form>
      </div>
    );
  }

  return (
    <div className="space-y-6 animate-panel">
      {/* Sub-navigation */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex items-center gap-1 p-1 bg-[#111B21] border border-[#233138] rounded-lg">
          {(
            [
              ['connection', 'Connection & Webhook'],
              ['rates', 'Rate Card & Budget'],
              ['quick-replies', 'Quick Replies'],
              ['security', 'Security & Data'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setSubTab(id)}
              className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                subTab === id ? 'bg-[#202C33] text-[#E9EDEF]' : 'text-[#8696A0] hover:text-[#E9EDEF]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {pinEnabled && (
          <button
            type="button"
            onClick={handleLockNow}
            className="px-3 py-1.5 rounded-lg bg-[#162228] hover:bg-[#202C33] border border-[#233138] text-xs font-medium text-[#8696A0] hover:text-[#E9EDEF] flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
          >
            <Lock className="w-3.5 h-3.5" />
            <span>Lock Settings</span>
          </button>
        )}
      </div>

      {/* CONNECTION TAB */}
      {subTab === 'connection' && (
        <form
          onSubmit={handleSaveConnection}
          className="bg-[#162228] border border-[#233138] rounded-xl p-6 space-y-5"
        >
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <h2 className="text-base font-semibold text-[#E9EDEF]">Meta Cloud API Connection</h2>
              <p className="text-xs text-[#8696A0] mt-0.5">
                Stored securely in your SQLite database. Access tokens remain masked in the browser.
              </p>
            </div>
            <div className="flex items-center gap-1 p-1 bg-[#0B141A] rounded-lg">
              {(['live'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setAppMode(m)}
                  className={`px-3 py-1 text-xs font-medium rounded-md capitalize whitespace-nowrap cursor-pointer ${
                    appMode === m ? 'bg-[#202C33] text-[#00C49A]' : 'text-[#8696A0] hover:text-[#E9EDEF]'
                  }`}
                >
                  {m === 'live' ? 'Live Meta API' : 'Setup'}
                </button>
              ))}
            </div>
          </div>

          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs text-[#8696A0] mb-1.5">Business Display Name</label>
              <input
                type="text"
                value={businessName}
                onChange={(e) => setBusinessName(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-lg bg-[#0B141A] border border-[#233138] text-sm text-[#E9EDEF] focus:border-[#00A884] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs text-[#8696A0] mb-1.5">Graph API Version</label>
              <input
                type="text"
                value={apiVersion}
                onChange={(e) => setApiVersion(e.target.value)}
                placeholder="v27.0"
                className="w-full px-3.5 py-2.5 rounded-lg bg-[#0B141A] border border-[#233138] text-sm font-mono text-[#E9EDEF] focus:border-[#00A884] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs text-[#8696A0] mb-1.5">Phone Number ID</label>
              <input
                type="text"
                value={phoneNumberId}
                onChange={(e) => setPhoneNumberId(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-lg bg-[#0B141A] border border-[#233138] text-sm font-mono text-[#E9EDEF] focus:border-[#00A884] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs text-[#8696A0] mb-1.5">WABA ID</label>
              <input
                type="text"
                value={wabaId}
                onChange={(e) => setWabaId(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-lg bg-[#0B141A] border border-[#233138] text-sm font-mono text-[#E9EDEF] focus:border-[#00A884] focus:outline-none"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs text-[#8696A0] mb-1.5">Permanent Access Token</label>
              <input
                type="password"
                value={accessToken}
                onChange={(e) => setAccessToken(e.target.value)}
                placeholder="Paste a new permanent token to replace"
                className="w-full px-3.5 py-2.5 rounded-lg bg-[#0B141A] border border-[#233138] text-sm text-[#E9EDEF] focus:border-[#00A884] focus:outline-none"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs text-[#8696A0] mb-1.5">
                Meta App Secret (required for webhook signature verification)
              </label>
              <input
                type="password"
                value={appSecret}
                onChange={(e) => setAppSecret(e.target.value)}
                placeholder="Paste a new App Secret to replace"
                className="w-full px-3.5 py-2.5 rounded-lg bg-[#0B141A] border border-[#233138] text-sm text-[#E9EDEF] focus:border-[#00A884] focus:outline-none"
              />
              {!hasAppSecret && (
                <p className="mt-1.5 text-xs text-[#E05252]">
                  No Meta App Secret set: incoming webhook events will be rejected until you save one here or set META_APP_SECRET in the environment.
                </p>
              )}
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs text-[#8696A0] mb-1.5">Webhook Callback URL</label>
              <div className="flex gap-2">
                <input
                  type="text"
                  readOnly
                  value={webhookUrl}
                  className="flex-1 px-3.5 py-2.5 rounded-lg bg-[#0B141A] border border-[#233138] text-xs font-mono text-[#8696A0]"
                />
                <button
                  type="button"
                  onClick={() => handleCopy(webhookUrl, 'Webhook URL')}
                  className="px-3.5 py-2.5 rounded-lg bg-[#202C33] hover:bg-[#26343C] border border-[#2F4048] text-xs font-medium text-[#E9EDEF] flex items-center gap-1.5 cursor-pointer"
                >
                  <Copy className="w-3.5 h-3.5" />
                  <span>Copy</span>
                </button>
              </div>
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs text-[#8696A0] mb-1.5">Webhook Verify Token</label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={verifyToken}
                  onChange={(e) => setVerifyToken(e.target.value)}
                  className="flex-1 px-3.5 py-2.5 rounded-lg bg-[#0B141A] border border-[#233138] text-sm font-mono text-[#E9EDEF] focus:border-[#00A884] focus:outline-none"
                />
                <button
                  type="button"
                  onClick={handleGenerateVerifyToken}
                  className="px-3 py-2.5 rounded-lg bg-[#202C33] hover:bg-[#26343C] border border-[#2F4048] text-xs text-[#E9EDEF] flex items-center gap-1.5 cursor-pointer"
                >
                  <KeyRound className="w-3.5 h-3.5 text-[#00A884]" />
                  <span>Generate</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleCopy(verifyToken, 'Verify Token')}
                  className="px-3 py-2.5 rounded-lg bg-[#202C33] hover:bg-[#26343C] border border-[#2F4048] text-xs text-[#E9EDEF] cursor-pointer"
                >
                  <Copy className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>

          {testResult && (
            <div
              className={`flex items-start gap-2.5 px-4 py-3 rounded-lg border text-xs ${
                testResult.ok
                  ? 'bg-[#00A884]/10 border-[#00A884]/30 text-[#E9EDEF]'
                  : 'bg-[#E05252]/10 border-[#E05252]/30 text-[#E9EDEF]'
              }`}
            >
              {testResult.ok ? (
                <CheckCircle2 className="w-4 h-4 text-[#00A884] shrink-0 mt-0.5" />
              ) : (
                <AlertCircle className="w-4 h-4 text-[#E05252] shrink-0 mt-0.5" />
              )}
              <span>{testResult.message}</span>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-[#233138]">
            <button
              type="button"
              onClick={handleTestConnection}
              disabled={testingConn}
              className="px-4 py-2 rounded-lg bg-[#202C33] hover:bg-[#26343C] border border-[#2F4048] text-xs font-medium text-[#E9EDEF] flex items-center gap-2 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${testingConn ? 'animate-spin' : ''}`} />
              <span>{testingConn ? 'Testing...' : 'Test Connection'}</span>
            </button>
            <button
              type="submit"
              disabled={savingConn}
              className="px-5 py-2.5 rounded-lg bg-[#00A884] hover:bg-[#00C49A] text-sm font-semibold text-[#0B141A] cursor-pointer disabled:opacity-50"
            >
              {savingConn ? 'Saving...' : 'Save Connection'}
            </button>
          </div>
        </form>
      )}

      {/* RATE CARD TAB */}
      {subTab === 'rates' && (
        <form
          onSubmit={handleSaveRates}
          className="bg-[#162228] border border-[#233138] rounded-xl overflow-hidden"
        >
          <div className="px-6 py-4 border-b border-[#233138]">
            <h2 className="text-base font-semibold text-[#E9EDEF]">Live India Rate Card &amp; Daily Budget Cap</h2>
            <p className="text-xs text-[#8696A0] mt-0.5">
              Changes take effect immediately across all broadcast cost calculators, template badges, and analytics.
            </p>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs font-medium text-[#8696A0] bg-[#111B21]/60 border-b border-[#233138]">
                  <th className="px-6 py-3">Category</th>
                  <th className="px-4 py-3">Base Rate ({currencySymbol})</th>
                  <th className="px-4 py-3">GST (%)</th>
                  <th className="px-4 py-3">Effective Final Rate</th>
                  <th className="px-6 py-3">Monthly Free Quota</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#233138]">
                {rates.map((r) => (
                  <tr key={r.category}>
                    <td className="px-6 py-3.5 font-medium text-[#E9EDEF]">
                      {categoryLabel(r.category)}
                    </td>
                    <td className="px-4 py-3">
                      <input
                        type="number"
                        step="0.0001"
                        min="0"
                        value={rateInputs[r.category]?.base_rate ?? String(r.base_rate)}
                        onChange={(e) => updateRateField(r.category, 'base_rate', e.target.value)}
                        className="w-28 px-3 py-1.5 rounded-lg bg-[#0B141A] border border-[#233138] text-sm font-mono tabular-nums text-[#E9EDEF] focus:border-[#00A884] focus:outline-none"
                      />
                    </td>
                    <td className="px-4 py-3">
                      <input
                        type="number"
                        step="0.1"
                        min="0"
                        max="100"
                        value={rateInputs[r.category]?.gst_percent ?? String(r.gst_percent)}
                        onChange={(e) => updateRateField(r.category, 'gst_percent', e.target.value)}
                        className="w-24 px-3 py-1.5 rounded-lg bg-[#0B141A] border border-[#233138] text-sm font-mono tabular-nums text-[#E9EDEF] focus:border-[#00A884] focus:outline-none"
                      />
                    </td>
                    <td className="px-4 py-3 font-mono tabular-nums text-[#00C49A] font-medium">
                      {formatCurrency(r.effective_rate, currencySymbol, 4)}
                    </td>
                    <td className="px-6 py-3">
                      <input
                        type="number"
                        step="1"
                        min="0"
                        value={rateInputs[r.category]?.monthly_free_quota ?? String(r.monthly_free_quota)}
                        onChange={(e) =>
                          updateRateField(r.category, 'monthly_free_quota', e.target.value)
                        }
                        className="w-28 px-3 py-1.5 rounded-lg bg-[#0B141A] border border-[#233138] text-sm font-mono tabular-nums text-[#E9EDEF] focus:border-[#00A884] focus:outline-none"
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="p-6 border-t border-[#233138] grid sm:grid-cols-3 gap-4 items-end">
            <div>
              <label className="block text-xs text-[#8696A0] mb-1.5">
                Daily Budget Cap ({currencySymbol})
              </label>
              <input
                type="number"
                min="0"
                step="10"
                value={dailyBudget}
                onChange={(e) => setDailyBudget(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-lg bg-[#0B141A] border border-[#233138] text-sm font-mono tabular-nums text-[#E9EDEF] focus:border-[#00A884] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs text-[#8696A0] mb-1.5">When Budget Exceeded</label>
              <select
                value={budgetEnforcement}
                onChange={(e) => setBudgetEnforcement(e.target.value as 'warn' | 'block')}
                className="w-full px-3.5 py-2.5 rounded-lg bg-[#0B141A] border border-[#233138] text-sm text-[#E9EDEF] focus:border-[#00A884] focus:outline-none"
              >
                <option value="block">Block campaign launch</option>
                <option value="warn">Warn only (allow override)</option>
              </select>
            </div>
            <div>
              <label className="block text-xs text-[#8696A0] mb-1.5">Currency Symbol</label>
              <input
                type="text"
                maxLength={4}
                value={currencySymbol}
                onChange={(e) => setCurrencySymbol(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-lg bg-[#0B141A] border border-[#233138] text-sm text-[#E9EDEF] focus:border-[#00A884] focus:outline-none"
              />
            </div>
          </div>

          <div className="px-6 py-4 border-t border-[#233138] flex justify-end">
            <button
              type="submit"
              disabled={savingRates}
              className="px-5 py-2.5 rounded-lg bg-[#00A884] hover:bg-[#00C49A] text-sm font-semibold text-[#0B141A] cursor-pointer disabled:opacity-50"
            >
              {savingRates ? 'Saving...' : 'Save Rate Card'}
            </button>
          </div>
        </form>
      )}

      {/* QUICK REPLIES TAB */}
      {subTab === 'quick-replies' && (
        <div className="bg-[#162228] border border-[#233138] rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-[#233138]">
            <h2 className="text-base font-semibold text-[#E9EDEF]">Inbox Quick Replies</h2>
            <p className="text-xs text-[#8696A0] mt-0.5">
              One-click canned answers shown right above the Inbox message box.
            </p>
          </div>

          <form
            onSubmit={handleAddQuickReply}
            className="p-6 border-b border-[#233138] bg-[#111B21]/40 grid md:grid-cols-12 gap-3 items-end"
          >
            <div className="md:col-span-3">
              <label className="block text-[11px] text-[#8696A0] mb-1">Short Label</label>
              <input
                type="text"
                value={qrTitle}
                onChange={(e) => setQrTitle(e.target.value)}
                placeholder="e.g., Shop Address"
                className="w-full px-3 py-2 rounded-lg bg-[#0B141A] border border-[#233138] text-sm text-[#E9EDEF] focus:border-[#00A884] focus:outline-none"
              />
            </div>
            <div className="md:col-span-7">
              <label className="block text-[11px] text-[#8696A0] mb-1">Full Reply Text</label>
              <input
                type="text"
                value={qrBody}
                onChange={(e) => setQrBody(e.target.value)}
                placeholder="Write the reusable reply message..."
                className="w-full px-3 py-2 rounded-lg bg-[#0B141A] border border-[#233138] text-sm text-[#E9EDEF] focus:border-[#00A884] focus:outline-none"
              />
            </div>
            <div className="md:col-span-2">
              <button
                type="submit"
                disabled={savingQr}
                className="w-full px-3 py-2 rounded-lg bg-[#00A884] hover:bg-[#00C49A] text-xs font-semibold text-[#0B141A] flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add</span>
              </button>
            </div>
          </form>

          <div className="divide-y divide-[#233138]">
            {quickReplies.length === 0 ? (
              <p className="p-6 text-xs text-[#8696A0]">No quick replies yet.</p>
            ) : (
              quickReplies.map((qr) =>
                editingQrId === qr.id ? (
                  <div key={qr.id} className="px-6 py-4 grid md:grid-cols-12 gap-2.5 items-center bg-[#111B21]/40">
                    <input
                      type="text"
                      value={editQrTitle}
                      onChange={(e) => setEditQrTitle(e.target.value)}
                      className="md:col-span-3 px-3 py-1.5 rounded-lg bg-[#0B141A] border border-[#233138] text-sm text-[#E9EDEF] focus:border-[#00A884] focus:outline-none"
                    />
                    <input
                      type="text"
                      value={editQrBody}
                      onChange={(e) => setEditQrBody(e.target.value)}
                      className="md:col-span-7 px-3 py-1.5 rounded-lg bg-[#0B141A] border border-[#233138] text-sm text-[#E9EDEF] focus:border-[#00A884] focus:outline-none"
                    />
                    <div className="md:col-span-2 flex items-center justify-end gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleUpdateQuickReply(qr.id)}
                        aria-label="Save quick reply"
                        className="p-1.5 rounded-md bg-[#00A884] text-[#0B141A] cursor-pointer"
                      >
                        <Check className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingQrId(null)}
                        aria-label="Cancel edit"
                        className="p-1.5 rounded-md bg-[#202C33] text-[#8696A0] hover:text-[#E9EDEF] cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ) : (
                  <div key={qr.id} className="px-6 py-4 flex items-start justify-between gap-4">
                    <div>
                      <p className="text-sm font-medium text-[#E9EDEF]">{qr.title}</p>
                      <p className="text-xs text-[#8696A0] mt-0.5">{qr.body}</p>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingQrId(qr.id);
                          setEditQrTitle(qr.title);
                          setEditQrBody(qr.body);
                        }}
                        aria-label="Edit quick reply"
                        className="p-1.5 rounded-md text-[#667781] hover:text-[#E9EDEF] hover:bg-[#202C33] cursor-pointer"
                      >
                        <Edit2 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteQuickReply(qr.id)}
                        aria-label="Delete quick reply"
                        className="p-1.5 rounded-md text-[#667781] hover:text-[#E05252] hover:bg-[#202C33] cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                )
              )
            )}
          </div>
        </div>
      )}

      {/* SECURITY & DATA TAB */}
      {subTab === 'security' && (
        <div className="grid md:grid-cols-2 gap-5">
          <form
            onSubmit={handleSavePin}
            className="bg-[#162228] border border-[#233138] rounded-xl p-6 space-y-4"
          >
            <div>
              <h2 className="text-base font-semibold text-[#E9EDEF]">Admin PIN Protection</h2>
              <p className="text-xs text-[#8696A0] mt-1 leading-relaxed">
                Lock the entire dashboard (all data and actions) with a 4–8 digit PIN. Attempts are rate-limited after repeated failures.
              </p>
            </div>
            <div>
              <label className="block text-xs text-[#8696A0] mb-1.5">
                {pinEnabled ? 'Set New Admin PIN' : 'Create Admin PIN'}
              </label>
              <input
                type="password"
                inputMode="numeric"
                maxLength={8}
                value={newPin}
                onChange={(e) => setNewPin(e.target.value.replace(/\D/g, ''))}
                placeholder="4 to 8 digits"
                className="w-full px-3.5 py-2.5 rounded-lg bg-[#0B141A] border border-[#233138] text-sm font-mono tracking-widest text-[#E9EDEF] focus:border-[#00A884] focus:outline-none"
              />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="submit"
                disabled={savingPin}
                className="px-4 py-2 rounded-lg bg-[#00A884] hover:bg-[#00C49A] text-xs font-semibold text-[#0B141A] cursor-pointer disabled:opacity-50"
              >
                {savingPin ? 'Saving...' : pinEnabled ? 'Update PIN' : 'Enable PIN Lock'}
              </button>
              {pinEnabled && (
                <button
                  type="button"
                  onClick={handleRemovePin}
                  className="px-4 py-2 rounded-lg bg-[#202C33] hover:bg-[#26343C] text-xs font-medium text-[#E05252] cursor-pointer"
                >
                  Remove PIN
                </button>
              )}
            </div>
          </form>

          <div className="bg-[#162228] border border-[#233138] rounded-xl p-6 space-y-4">
            <div>
              <h2 className="text-base font-semibold text-[#E9EDEF]">Workspace Data</h2>
              <p className="text-xs text-[#8696A0] mt-1 leading-relaxed">
                Clear all contacts, messages, templates, campaigns, rules, and quick replies while preserving your India rate card defaults and API configuration.
              </p>
            </div>
            <div className="flex flex-wrap gap-2.5">
              <button
                type="button"
                onClick={handleClearBusinessData}
                className="px-4 py-2 rounded-lg bg-[#202C33] hover:bg-[#26343C] border border-[#E05252]/40 text-xs font-medium text-[#E05252] cursor-pointer"
              >
                Clear All Business Data
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
