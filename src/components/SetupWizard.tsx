import { useState } from 'react';
import {
  CheckCircle2,
  AlertCircle,
  KeyRound,
  ShieldCheck,
  RefreshCw,
  MessageSquare,
} from 'lucide-react';
import { apiFetch, setAdminToken } from '../lib/api';

interface SetupWizardProps {
  webhookUrl: string;
  onComplete: () => Promise<void>;
  notify: (text: string, type?: 'success' | 'error' | 'info') => void;
}

export function SetupWizard({ webhookUrl, onComplete, notify }: SetupWizardProps) {
  const [businessName, setBusinessName] = useState('');
  const [phoneNumberId, setPhoneNumberId] = useState('');
  const [wabaId, setWabaId] = useState('');
  const [accessToken, setAccessToken] = useState('');
  const [appSecret, setAppSecret] = useState('');
  const [verifyToken, setVerifyToken] = useState('');
  const [adminPin, setAdminPin] = useState('');

  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [saving, setSaving] = useState(false);

  async function handleGenerateToken() {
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
    setTesting(true);
    setTestResult(null);
    try {
      const res = await apiFetch<{ ok: boolean; message: string }>('/api/meta/test', {
        method: 'POST',
        body: JSON.stringify({
          phoneNumberId,
          wabaId,
          accessToken,
        }),
      });
      setTestResult(res);
    } catch (err) {
      setTestResult({
        ok: false,
        message: err instanceof Error ? err.message : 'Connection test failed.',
      });
    } finally {
      setTesting(false);
    }
  }

  async function handleSaveLive(e: React.FormEvent) {
    e.preventDefault();
    if (!phoneNumberId.trim() || !wabaId.trim() || !accessToken.trim() || !appSecret.trim()) {
      notify('Enter Phone Number ID, WABA ID, Access Token, and Meta App Secret (required to verify webhook signatures).', 'error');
      return;
    }
    if (adminPin.trim() && !/^\d{4,8}$/.test(adminPin.trim())) {
      notify('Optional Admin PIN must be 4 to 8 digits.', 'error');
      return;
    }

    setSaving(true);
    try {
      const res = await apiFetch<{ ok: boolean; token?: string; message: string }>(
        '/api/setup/complete',
        {
          method: 'POST',
          body: JSON.stringify({
            businessName: businessName.trim() || 'My Business',
            phoneNumberId,
            wabaId,
            accessToken,
            appSecret,
            verifyToken,
            adminPin: adminPin.trim() || undefined,
          }),
        }
      );
      if (res.token) setAdminToken(res.token);
      notify(res.message || 'Setup complete.', 'success');
      await onComplete();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not save setup.', 'error');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="min-h-screen bg-[#0B141A] flex items-center justify-center px-4 py-10">
      <div className="w-full max-w-4xl grid lg:grid-cols-12 gap-8 items-stretch">
        {/* Left intro column */}
        <div className="lg:col-span-5 flex flex-col justify-between bg-[#111B21] border border-[#233138] rounded-xl p-8">
          <div>
            <div className="flex items-center gap-2.5 mb-8">
              <div className="w-9 h-9 rounded-lg bg-[#00A884] flex items-center justify-center text-[#0B141A]">
                <MessageSquare className="w-5 h-5" />
              </div>
              <span className="font-display font-bold text-xl tracking-tight text-[#E9EDEF]">
                DeskWA
              </span>
            </div>

            <h1 className="text-2xl font-semibold text-[#E9EDEF] leading-snug mb-3">
              Connect WhatsApp Business in minutes
            </h1>
            <p className="text-sm text-[#8696A0] leading-relaxed mb-8">
              Everything is managed directly from this dashboard—no code editing, no configuration files, and exact India GST-inclusive spend controls built in.
            </p>

            <div className="space-y-4 text-sm text-[#E9EDEF]/90">
              <div className="flex items-start gap-3">
                <CheckCircle2 className="w-4 h-4 text-[#00A884] shrink-0 mt-0.5" />
                <span>Plain English/Hindi message composer converts automatically for Meta approval.</span>
              </div>
              <div className="flex items-start gap-3">
                <CheckCircle2 className="w-4 h-4 text-[#00A884] shrink-0 mt-0.5" />
                <span>Automatic Indian phone cleaning, duplicate removal, and STOP opt-out safety.</span>
              </div>
              <div className="flex items-start gap-3">
                <CheckCircle2 className="w-4 h-4 text-[#00A884] shrink-0 mt-0.5" />
                <span>Live 24-hour free reply window timer and optional dashboard-wide Admin PIN lock.</span>
              </div>
            </div>
          </div>

          
        </div>

        {/* Right setup form */}
        <form
          onSubmit={handleSaveLive}
          className="lg:col-span-7 bg-[#162228] border border-[#233138] rounded-xl p-8 flex flex-col gap-5"
        >
          <div>
            <h2 className="text-lg font-semibold text-[#E9EDEF]">Meta Cloud API Setup</h2>
            <p className="text-xs text-[#8696A0] mt-1">
              Copy these details from your Meta for Developers WhatsApp panel. Saved securely inside your local database.
            </p>
          </div>

          <div className="grid sm:grid-cols-2 gap-4">
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-[#8696A0] mb-1.5">
                Business Display Name
              </label>
              <input
                type="text"
                value={businessName}
                onChange={(e) => setBusinessName(e.target.value)}
                placeholder="e.g., Your Business Name"
                className="w-full px-3.5 py-2.5 rounded-lg bg-[#0B141A] border border-[#233138] text-sm text-[#E9EDEF] placeholder-[#667781] focus:border-[#00A884] focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#8696A0] mb-1.5">
                Phone Number ID
              </label>
              <input
                type="text"
                value={phoneNumberId}
                onChange={(e) => setPhoneNumberId(e.target.value)}
                placeholder="e.g., 109482716253411"
                className="w-full px-3.5 py-2.5 rounded-lg bg-[#0B141A] border border-[#233138] text-sm font-mono tabular-nums text-[#E9EDEF] placeholder-[#667781] focus:border-[#00A884] focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#8696A0] mb-1.5">
                WABA ID (Business Account)
              </label>
              <input
                type="text"
                value={wabaId}
                onChange={(e) => setWabaId(e.target.value)}
                placeholder="e.g., 102938475619283"
                className="w-full px-3.5 py-2.5 rounded-lg bg-[#0B141A] border border-[#233138] text-sm font-mono tabular-nums text-[#E9EDEF] placeholder-[#667781] focus:border-[#00A884] focus:outline-none"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-[#8696A0] mb-1.5">
                Permanent Access Token
              </label>
              <input
                type="password"
                value={accessToken}
                onChange={(e) => setAccessToken(e.target.value)}
                placeholder="Paste your System User permanent token"
                className="w-full px-3.5 py-2.5 rounded-lg bg-[#0B141A] border border-[#233138] text-sm text-[#E9EDEF] placeholder-[#667781] focus:border-[#00A884] focus:outline-none"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-[#8696A0] mb-1.5">
                Meta App Secret (required for webhook signature verification)
              </label>
              <input
                type="password"
                value={appSecret}
                onChange={(e) => setAppSecret(e.target.value)}
                placeholder="From Meta App > Settings > Basic > App Secret"
                className="w-full px-3.5 py-2.5 rounded-lg bg-[#0B141A] border border-[#233138] text-sm text-[#E9EDEF] placeholder-[#667781] focus:border-[#00A884] focus:outline-none"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-[#8696A0] mb-1.5">
                Webhook Verify Token
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={verifyToken}
                  onChange={(e) => setVerifyToken(e.target.value)}
                  placeholder="Create a custom secret phrase"
                  className="flex-1 px-3.5 py-2.5 rounded-lg bg-[#0B141A] border border-[#233138] text-sm font-mono text-[#E9EDEF] placeholder-[#667781] focus:border-[#00A884] focus:outline-none"
                />
                <button
                  type="button"
                  onClick={handleGenerateToken}
                  className="px-3.5 py-2.5 rounded-lg bg-[#202C33] hover:bg-[#26343C] border border-[#2F4048] text-xs font-medium text-[#E9EDEF] whitespace-nowrap shrink-0 flex items-center gap-1.5 cursor-pointer"
                >
                  <KeyRound className="w-3.5 h-3.5 text-[#00A884]" />
                  <span>Generate</span>
                </button>
              </div>
              <p className="text-[11px] text-[#667781] mt-1.5 font-mono truncate">
                Webhook Callback URL: {webhookUrl}
              </p>
            </div>

            <div className="sm:col-span-2">
              <label className="flex items-center gap-1.5 text-xs font-medium text-[#8696A0] mb-1.5">
                <ShieldCheck className="w-3.5 h-3.5 text-[#00A884]" />
                <span>Optional Admin PIN (4–8 digits to lock the entire dashboard)</span>
              </label>
              <input
                type="password"
                inputMode="numeric"
                maxLength={8}
                value={adminPin}
                onChange={(e) => setAdminPin(e.target.value.replace(/\D/g, ''))}
                placeholder="Leave blank to keep the dashboard unlocked"
                className="w-full px-3.5 py-2.5 rounded-lg bg-[#0B141A] border border-[#233138] text-sm font-mono text-[#E9EDEF] placeholder-[#667781] focus:border-[#00A884] focus:outline-none"
              />
            </div>
          </div>

          {testResult && (
            <div
              className={`flex items-start gap-2.5 px-3.5 py-3 rounded-lg border text-xs ${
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

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#233138]">
            <button
              type="button"
              onClick={handleTestConnection}
              disabled={testing}
              className="px-4 py-2.5 rounded-lg bg-[#202C33] hover:bg-[#26343C] border border-[#2F4048] text-sm font-medium text-[#E9EDEF] flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
            >
              <RefreshCw className={`w-4 h-4 ${testing ? 'animate-spin' : ''}`} />
              <span>{testing ? 'Testing...' : 'Test Connection'}</span>
            </button>

            <button
              type="submit"
              disabled={saving}
              className="px-5 py-2.5 rounded-lg bg-[#00A884] hover:bg-[#00C49A] text-sm font-semibold text-[#0B141A] whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
            >
              {saving ? 'Saving...' : 'Save & Launch Dashboard'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
