import { useState, useEffect, useRef, useCallback } from 'react';
import {
  Upload,
  AlertTriangle,
  Play,
  Pause,
  XCircle,
  RotateCcw,
  CheckCircle2,
  X,
} from 'lucide-react';
import type { CampaignRow, TemplateRow } from '../types';
import { apiFetch } from '../lib/api';
import { categoryLabel, formatCurrency, formatDateTime, statusColorClass } from '../lib/format';

interface BroadcastViewProps {
  currencySymbol: string;
  notify: (text: string, type?: 'success' | 'error' | 'info') => void;
  onRefreshBootstrap: () => void;
}

interface PreviewSummary {
  templateName: string;
  category: string;
  unitRateInclGst: number;
  baseRate: number;
  gstPercent: number;
  totalUploaded: number;
  invalidCount: number;
  duplicateCount: number;
  optOutSkipped: number;
  missingValueCount: number;
  missingValueReasons: string[];
  finalCount: number;
  estTotalInr: number;
  budgetGuard: {
    dailyBudgetInr: number;
    todaySpendInr: number;
    projectedSpendInr: number;
    exceedsBudget: boolean;
    enforcement: 'warn' | 'block';
    message: string;
  };
}

export function BroadcastView({ currencySymbol, notify, onRefreshBootstrap }: BroadcastViewProps) {
  const [templates, setTemplates] = useState<TemplateRow[]>([]);
  const [tagOptions, setTagOptions] = useState<string[]>([]);
  const [campaigns, setCampaigns] = useState<CampaignRow[]>([]);

  const [campaignName, setCampaignName] = useState('');
  const [selectedTemplateId, setSelectedTemplateId] = useState<string>('');
  const [source, setSource] = useState<'csv' | 'tag'>('csv');
  const [selectedTag, setSelectedTag] = useState('ALL');

  // CSV parsing & mapping state
  const [csvText, setCsvText] = useState('');
  const [csvHeaders, setCsvHeaders] = useState<string[]>([]);
  const [csvRowCount, setCsvRowCount] = useState(0);
  const [phoneCol, setPhoneCol] = useState('');
  const [nameCol, setNameCol] = useState('');
  const [varMap, setVarMap] = useState<Record<string, string>>({});
  const [tagVarMap, setTagVarMap] = useState<Record<string, string>>({});
  const [tagFixedValues, setTagFixedValues] = useState<Record<string, string>>({});
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Pre-send safety modal
  const [preview, setPreview] = useState<PreviewSummary | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [sending, setSending] = useState(false);

  const loadData = useCallback(async () => {
    try {
      const [tplRes, contactRes, campRes] = await Promise.all([
        apiFetch<{ templates: TemplateRow[] }>('/api/templates'),
        apiFetch<{ tagCounts: Record<string, number> }>('/api/contacts'),
        apiFetch<{ campaigns: CampaignRow[] }>('/api/campaigns'),
      ]);
      const approved = (tplRes.templates || []).filter((t) => t.status === 'APPROVED');
      setTemplates(approved);
      if (!selectedTemplateId && approved.length > 0) {
        setSelectedTemplateId(String(approved[0].id));
      }
      setTagOptions(Object.keys(contactRes.tagCounts || {}).sort());
      setCampaigns(campRes.campaigns || []);
    } catch (err) {
      // Quiet retry on poll; log for diagnostics
      console.warn('[DeskWA] Could not load broadcast data:', err);
    }
  }, [selectedTemplateId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  // Poll campaigns faster while any campaign is running
  useEffect(() => {
    const hasRunning = campaigns.some((c) => c.status === 'running');
    if (!hasRunning) return;
    const timer = setInterval(async () => {
      try {
        const res = await apiFetch<{ campaigns: CampaignRow[] }>('/api/campaigns');
        setCampaigns(res.campaigns || []);
        onRefreshBootstrap();
      } catch (err) {
        // Ignore transient poll error; log for diagnostics
        console.warn('[DeskWA] Campaign poll failed:', err);
      }
    }, 1500);
    return () => clearInterval(timer);
  }, [campaigns, onRefreshBootstrap]);

  const chosenTemplate = templates.find((t) => String(t.id) === selectedTemplateId);

  const tagVariableMap: Record<string, string> = {};
  const tagVarsReady = (chosenTemplate?.variable_map || []).every((v) => {
    const mode = tagVarMap[v.label] || '';
    if (mode === 'contact_name') {
      tagVariableMap[v.label] = 'contact_name';
      return true;
    }
    if (mode === 'fixed') {
      const value = (tagFixedValues[v.label] || '').trim();
      tagVariableMap[v.label] = value;
      return Boolean(value);
    }
    return false;
  });

  async function parseCsvForMapping(text: string, tplId: string) {
    if (!text.trim()) {
      setCsvHeaders([]);
      setCsvRowCount(0);
      return;
    }
    try {
      const res = await apiFetch<{
        headers: string[];
        rowCount: number;
        detectedPhoneCol: string;
        detectedNameCol: string;
        autoVariableMap: Record<string, string>;
      }>('/api/broadcast/parse-csv', {
        method: 'POST',
        body: JSON.stringify({ csvText: text, templateId: tplId ? Number(tplId) : undefined }),
      });
      setCsvHeaders(res.headers);
      setCsvRowCount(res.rowCount);
      setPhoneCol(res.detectedPhoneCol);
      setNameCol(res.detectedNameCol);
      setVarMap(res.autoVariableMap || {});
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not read CSV headers.', 'error');
    }
  }

  function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const text = String(reader.result || '');
      setCsvText(text);
      void parseCsvForMapping(text, selectedTemplateId);
    };
    reader.readAsText(file);
  }

  function handleTemplateChange(newId: string) {
    setSelectedTemplateId(newId);
    if (csvText.trim()) {
      void parseCsvForMapping(csvText, newId);
    }
  }

  async function handleReviewAndSend() {
    if (!selectedTemplateId) {
      notify('Choose an Approved Template first.', 'error');
      return;
    }
    if (source === 'csv' && !csvText.trim()) {
      notify('Upload a CSV file or paste contacts first.', 'error');
      return;
    }
    setPreviewing(true);
    try {
      const res = await apiFetch<PreviewSummary>('/api/broadcast/preview', {
        method: 'POST',
        body: JSON.stringify({
          templateId: Number(selectedTemplateId),
          source,
          csvText,
          phoneColumn: phoneCol,
          nameColumn: nameCol,
          variableColumnMap: varMap,
          tag: selectedTag,
          tagVariableMap: source === 'tag' ? tagVariableMap : undefined,
        }),
      });
      setPreview(res);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not calculate broadcast summary.', 'error');
    } finally {
      setPreviewing(false);
    }
  }

  async function handleConfirmSend() {
    if (!preview) return;
    setSending(true);
    try {
      const res = await apiFetch<{ message: string }>('/api/broadcast/send', {
        method: 'POST',
        body: JSON.stringify({
          name: campaignName.trim(),
          templateId: Number(selectedTemplateId),
          source,
          csvText,
          phoneColumn: phoneCol,
          nameColumn: nameCol,
          variableColumnMap: varMap,
          tag: selectedTag,
          tagVariableMap: source === 'tag' ? tagVariableMap : undefined,
        }),
      });
      notify(res.message || 'Broadcast launched.', 'success');
      setPreview(null);
      setCampaignName('');
      await loadData();
      onRefreshBootstrap();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not start broadcast.', 'error');
    } finally {
      setSending(false);
    }
  }

  async function handleCampaignAction(id: number, action: 'pause' | 'resume' | 'cancel' | 'retry-failed') {
    try {
      const res = await apiFetch<{ message: string }>(`/api/campaigns/${id}/${action}`, {
        method: 'POST',
      });
      notify(res.message, 'success');
      await loadData();
      onRefreshBootstrap();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not update campaign.', 'error');
    }
  }

  return (
    <div className="space-y-6 animate-panel">
      {/* Broadcast Composer */}
      <div className="bg-[#162228] border border-[#233138] rounded-xl p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-[#E9EDEF]">New Bulk Broadcast</h2>
            <p className="text-xs text-[#8696A0] mt-0.5">
              Automatic Indian phone cleaning, duplicate removal, STOP filtering, and exact GST-inclusive cost preview before sending.
            </p>
          </div>
          {chosenTemplate && (
            <span className="text-xs font-mono tabular-nums text-[#00C49A]">
              {categoryLabel(chosenTemplate.category)} ·{' '}
              {formatCurrency(chosenTemplate.effective_rate, currencySymbol, 2)}/msg incl. GST
            </span>
          )}
        </div>

        <div className="grid md:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs text-[#8696A0] mb-1.5">Approved Template</label>
            <select
              value={selectedTemplateId}
              onChange={(e) => handleTemplateChange(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-lg bg-[#0B141A] border border-[#233138] text-sm text-[#E9EDEF] focus:border-[#00A884] focus:outline-none"
            >
              {templates.length === 0 ? (
                <option value="">No Approved Templates available</option>
              ) : (
                templates.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.display_name} ({categoryLabel(t.category)} ·{' '}
                    {formatCurrency(t.effective_rate, currencySymbol, 2)})
                  </option>
                ))
              )}
            </select>
          </div>

          <div>
            <label className="block text-xs text-[#8696A0] mb-1.5">Campaign Name (optional)</label>
            <input
              type="text"
              value={campaignName}
              onChange={(e) => setCampaignName(e.target.value)}
              placeholder="e.g., Weekend VIP Offer"
              className="w-full px-3.5 py-2.5 rounded-lg bg-[#0B141A] border border-[#233138] text-sm text-[#E9EDEF] placeholder-[#667781] focus:border-[#00A884] focus:outline-none"
            />
          </div>
        </div>

        {/* Recipient source switch */}
        <div className="space-y-4">
          <div className="inline-flex items-center gap-1 p-1 bg-[#0B141A] rounded-lg">
            <button
              type="button"
              onClick={() => setSource('csv')}
              className={`px-4 py-1.5 text-xs font-medium rounded-md whitespace-nowrap cursor-pointer ${
                source === 'csv' ? 'bg-[#202C33] text-[#E9EDEF]' : 'text-[#8696A0] hover:text-[#E9EDEF]'
              }`}
            >
              Upload CSV
            </button>
            <button
              type="button"
              onClick={() => setSource('tag')}
              className={`px-4 py-1.5 text-xs font-medium rounded-md whitespace-nowrap cursor-pointer ${
                source === 'tag' ? 'bg-[#202C33] text-[#E9EDEF]' : 'text-[#8696A0] hover:text-[#E9EDEF]'
              }`}
            >
              Select by Tag
            </button>
          </div>

          {source === 'csv' ? (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-3">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".csv,text/csv"
                  onChange={handleFileChange}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="px-4 py-2.5 rounded-lg bg-[#202C33] hover:bg-[#26343C] border border-[#2F4048] text-xs font-medium text-[#E9EDEF] flex items-center gap-2 cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5 text-[#00A884]" />
                  <span>Choose CSV File</span>
                </button>
                {csvRowCount > 0 && (
                  <span className="text-xs font-mono tabular-nums text-[#8696A0]">
                    {csvRowCount} row(s) detected
                  </span>
                )}
              </div>

              <textarea
                rows={4}
                value={csvText}
                onChange={(e) => setCsvText(e.target.value)}
                onBlur={() => void parseCsvForMapping(csvText, selectedTemplateId)}
                placeholder={'Name,Phone,Order No.,Amount,Date\nCustomer Name,98XXXXXXXX,ORD-001,500,DD MMM'}
                className="w-full px-3.5 py-2.5 rounded-lg bg-[#0B141A] border border-[#233138] text-xs font-mono text-[#E9EDEF] placeholder-[#667781] focus:border-[#00A884] focus:outline-none"
              />

              {csvHeaders.length > 0 && (
                <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-2 border-t border-[#233138]">
                  <div>
                    <label className="block text-[11px] text-[#8696A0] mb-1">Phone Column</label>
                    <select
                      value={phoneCol}
                      onChange={(e) => setPhoneCol(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded-lg bg-[#0B141A] border border-[#233138] text-xs text-[#E9EDEF]"
                    >
                      {csvHeaders.map((h) => (
                        <option key={h} value={h}>
                          {h}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] text-[#8696A0] mb-1">Name Column</label>
                    <select
                      value={nameCol}
                      onChange={(e) => setNameCol(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded-lg bg-[#0B141A] border border-[#233138] text-xs text-[#E9EDEF]"
                    >
                      <option value="">None</option>
                      {csvHeaders.map((h) => (
                        <option key={h} value={h}>
                          {h}
                        </option>
                      ))}
                    </select>
                  </div>
                  {(chosenTemplate?.variable_map || []).map((v) => (
                    <div key={v.index}>
                      <label className="block text-[11px] text-[#00C49A] mb-1">
                        Template Field: {v.label}
                      </label>
                      <select
                        value={varMap[v.label] || ''}
                        onChange={(e) => setVarMap((prev) => ({ ...prev, [v.label]: e.target.value }))}
                        className="w-full px-2.5 py-1.5 rounded-lg bg-[#0B141A] border border-[#233138] text-xs text-[#E9EDEF]"
                      >
                        <option value="">Select CSV column</option>
                        {csvHeaders.map((h) => (
                          <option key={h} value={h}>
                            {h}
                          </option>
                        ))}
                      </select>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div className="max-w-sm">
              <label className="block text-xs text-[#8696A0] mb-1.5">Audience Tag</label>
              <select
                value={selectedTag}
                onChange={(e) => setSelectedTag(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-lg bg-[#0B141A] border border-[#233138] text-sm text-[#E9EDEF] focus:border-[#00A884] focus:outline-none"
              >
                <option value="ALL">All Saved Contacts</option>
                {tagOptions.map((t) => (
                  <option key={t} value={t}>
                    Tag: {t}
                  </option>
                ))}
              </select>
              {(chosenTemplate?.variable_map || []).length > 0 && (
                <div className="mt-4 space-y-3">
                  <p className="text-[11px] text-[#8696A0]">
                    Map every template variable to the contact name or a fixed value before sending.
                  </p>
                  {chosenTemplate.variable_map.map((v) => {
                    const mode = tagVarMap[v.label] || '';
                    return (
                      <div key={v.index}>
                        <label className="block text-[11px] text-[#00C49A] mb-1">
                          Template Field: {v.label}
                        </label>
                        <div className="flex flex-wrap gap-2">
                          <select
                            value={mode}
                            onChange={(e) => setTagVarMap((prev) => ({ ...prev, [v.label]: e.target.value }))}
                            className="px-2.5 py-1.5 rounded-lg bg-[#0B141A] border border-[#233138] text-xs text-[#E9EDEF]"
                          >
                            <option value="">Choose mapping...</option>
                            <option value="contact_name">Contact name</option>
                            <option value="fixed">Fixed value</option>
                          </select>
                          {mode === 'fixed' && (
                            <input
                              type="text"
                              value={tagFixedValues[v.label] || ''}
                              onChange={(e) =>
                                setTagFixedValues((prev) => ({ ...prev, [v.label]: e.target.value }))
                              }
                              placeholder="Enter one real value for all recipients"
                              className="flex-1 min-w-[160px] px-2.5 py-1.5 rounded-lg bg-[#0B141A] border border-[#233138] text-xs text-[#E9EDEF]"
                            />
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>

        <div className="flex justify-end pt-3 border-t border-[#233138]">
          <button
            type="button"
            onClick={handleReviewAndSend}
            disabled={
              previewing ||
              templates.length === 0 ||
              (source === 'csv' && !csvText.trim()) ||
              (source === 'tag' && !tagVarsReady)
            }
            className="px-5 py-2.5 rounded-lg bg-[#00A884] hover:bg-[#00C49A] text-sm font-semibold text-[#0B141A] whitespace-nowrap cursor-pointer disabled:opacity-50"
          >
            {previewing ? 'Checking numbers & cost...' : 'Review Cost & Send'}
          </button>
        </div>
      </div>

      {/* Campaign History & Live Progress */}
      <div className="bg-[#162228] border border-[#233138] rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-[#233138]">
          <h2 className="text-base font-semibold text-[#E9EDEF]">Broadcast History &amp; Live Progress</h2>
        </div>

        {campaigns.length === 0 ? (
          <div className="p-10 text-center text-xs text-[#8696A0]">
            No campaigns launched yet.
          </div>
        ) : (
          <div className="divide-y divide-[#233138]">
            {campaigns.map((c) => {
              const processed = c.sent_count + c.failed_count;
              const pct = c.total_count > 0 ? Math.min(100, Math.round((processed / c.total_count) * 100)) : 0;
              return (
                <div key={c.id} className="px-6 py-5 space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div>
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="text-sm font-semibold text-[#E9EDEF]">{c.name}</span>
                        <span className="text-[#667781]">·</span>
                        <span className="text-[#8696A0]">{c.template_name}</span>
                        <span className="text-[#667781]">·</span>
                        <span className={`font-medium capitalize ${statusColorClass(c.status)}`}>
                          {c.status}
                        </span>
                      </div>
                      <p className="text-[11px] text-[#667781] mt-1 font-mono tabular-nums">
                        {formatDateTime(c.created_at)} · Est {formatCurrency(c.est_cost_inr, currencySymbol, 2)} · Actual{' '}
                        {formatCurrency(c.actual_cost_inr, currencySymbol, 2)}
                      </p>
                    </div>

                    <div className="flex items-center gap-2">
                      {c.status === 'running' && (
                        <button
                          type="button"
                          onClick={() => handleCampaignAction(c.id, 'pause')}
                          className="px-2.5 py-1.5 rounded-md bg-[#202C33] hover:bg-[#26343C] text-xs text-[#D99B26] flex items-center gap-1 cursor-pointer"
                        >
                          <Pause className="w-3.5 h-3.5" />
                          <span>Pause</span>
                        </button>
                      )}
                      {c.status === 'paused' && (
                        <button
                          type="button"
                          onClick={() => handleCampaignAction(c.id, 'resume')}
                          className="px-2.5 py-1.5 rounded-md bg-[#202C33] hover:bg-[#26343C] text-xs text-[#00C49A] flex items-center gap-1 cursor-pointer"
                        >
                          <Play className="w-3.5 h-3.5" />
                          <span>Resume</span>
                        </button>
                      )}
                      {(c.status === 'running' || c.status === 'paused') && (
                        <button
                          type="button"
                          onClick={() => handleCampaignAction(c.id, 'cancel')}
                          className="px-2.5 py-1.5 rounded-md bg-[#202C33] hover:bg-[#26343C] text-xs text-[#E05252] flex items-center gap-1 cursor-pointer"
                        >
                          <XCircle className="w-3.5 h-3.5" />
                          <span>Cancel</span>
                        </button>
                      )}
                      {c.failed_count > 0 && c.status !== 'running' && (
                        <button
                          type="button"
                          onClick={() => handleCampaignAction(c.id, 'retry-failed')}
                          className="px-2.5 py-1.5 rounded-md bg-[#202C33] hover:bg-[#26343C] text-xs text-[#E9EDEF] flex items-center gap-1 cursor-pointer"
                        >
                          <RotateCcw className="w-3.5 h-3.5 text-[#00A884]" />
                          <span>Retry Failed ({c.failed_count})</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Progress bar */}
                  <div className="h-2 w-full rounded-full bg-[#0B141A] overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all ${
                        c.status === 'cancelled' ? 'bg-[#E05252]' : 'bg-[#00A884]'
                      }`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>

                  <div className="flex flex-wrap items-center gap-5 text-xs font-mono tabular-nums">
                    <span className="text-[#E9EDEF]">
                      Sent: {c.sent_count}/{c.total_count}
                    </span>
                    <span className="text-[#8696A0]">Delivered: {c.delivered_count}</span>
                    <span className="text-[#00C49A]">Read: {c.read_count}</span>
                    <span className={c.failed_count > 0 ? 'text-[#E05252]' : 'text-[#667781]'}>
                      Failed: {c.failed_count}
                    </span>
                    {(c.unknown_count || 0) > 0 && (
                      <span className="text-[#D99B26]">
                        Unknown: {c.unknown_count} (review in Meta Manager)
                      </span>
                    )}
                    {(c.skipped_optout_count > 0 || c.skipped_duplicate_count > 0) && (
                      <span className="text-[#667781]">
                        Cleaned: {c.skipped_duplicate_count} dup · {c.skipped_optout_count} opted out
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Pre-Send Cost & Safety Summary Modal */}
      {preview && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
          <div className="w-full max-w-lg bg-[#162228] border border-[#233138] rounded-xl p-6 space-y-5 animate-panel">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-semibold text-[#E9EDEF]">
                  Pre-Send Cost &amp; Safety Summary
                </h3>
                <p className="text-xs text-[#8696A0] mt-0.5">
                  {preview.templateName} · {categoryLabel(preview.category)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPreview(null)}
                className="text-[#8696A0] hover:text-[#E9EDEF] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3 text-sm">
              <div className="p-3.5 rounded-lg bg-[#0B141A] border border-[#233138]">
                <p className="text-xs text-[#8696A0]">Numbers uploaded</p>
                <p className="text-lg font-mono tabular-nums font-semibold text-[#E9EDEF] mt-1">
                  {preview.totalUploaded}
                </p>
              </div>
              <div className="p-3.5 rounded-lg bg-[#0B141A] border border-[#233138]">
                <p className="text-xs text-[#8696A0]">Final eligible recipients</p>
                <p className="text-lg font-mono tabular-nums font-semibold text-[#00C49A] mt-1">
                  {preview.finalCount}
                </p>
              </div>
            </div>

            <div className="divide-y divide-[#233138] text-xs">
              <div className="flex justify-between py-2">
                <span className="text-[#8696A0]">Duplicates removed</span>
                <span className="font-mono tabular-nums text-[#E9EDEF]">{preview.duplicateCount}</span>
              </div>
              <div className="flex justify-between py-2">
                <span className="text-[#8696A0]">Invalid numbers skipped</span>
                <span className="font-mono tabular-nums text-[#E9EDEF]">{preview.invalidCount}</span>
              </div>
              <div className="flex justify-between py-2">
                <span className="text-[#8696A0]">Opt-out (STOP) numbers skipped</span>
                <span className="font-mono tabular-nums text-[#E9EDEF]">{preview.optOutSkipped}</span>
              </div>
              <div className="flex justify-between py-2">
                <span className="text-[#8696A0]">Rows skipped (missing required values)</span>
                <span className="font-mono tabular-nums text-[#E9EDEF]">{preview.missingValueCount}</span>
              </div>
              {preview.missingValueReasons.length > 0 && (
                <div className="py-2">
                  <p className="text-[11px] text-[#D99B26] mb-1">Skip reasons</p>
                  <ul className="space-y-1 text-[11px] text-[#8696A0]">
                    {preview.missingValueReasons.slice(0, 8).map((reason, idx) => (
                      <li key={idx}>{reason}</li>
                    ))}
                  </ul>
                </div>
              )}
              <div className="flex justify-between py-2">
                <span className="text-[#8696A0]">
                  Rate per message (incl. {preview.gstPercent}% GST)
                </span>
                <span className="font-mono tabular-nums text-[#E9EDEF]">
                  {formatCurrency(preview.unitRateInclGst, currencySymbol, 4)}
                </span>
              </div>
              <div className="flex justify-between py-3 text-sm font-semibold">
                <span className="text-[#E9EDEF]">Estimated Total Cost</span>
                <span className="font-mono tabular-nums text-[#00C49A]">
                  {formatCurrency(preview.estTotalInr, currencySymbol, 2)}
                </span>
              </div>
            </div>

            {preview.budgetGuard.exceedsBudget ? (
              <div className="flex items-start gap-2.5 p-3 rounded-lg bg-[#E05252]/12 border border-[#E05252]/30 text-xs text-[#E9EDEF]">
                <AlertTriangle className="w-4 h-4 text-[#E05252] shrink-0 mt-0.5" />
                <span>
                  {preview.budgetGuard.message}{' '}
                  {preview.budgetGuard.enforcement === 'block'
                    ? 'Raise your daily budget cap in Settings > Rate Card to send this campaign.'
                    : 'Proceeding will exceed your configured warning threshold.'}
                </span>
              </div>
            ) : (
              <div className="flex items-center gap-2 text-xs text-[#00C49A]">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>
                  Within daily budget cap ({formatCurrency(preview.budgetGuard.projectedSpendInr, currencySymbol, 2)} /{' '}
                  {formatCurrency(preview.budgetGuard.dailyBudgetInr, currencySymbol, 2)}).
                </span>
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setPreview(null)}
                className="px-4 py-2.5 rounded-lg bg-[#202C33] text-xs font-medium text-[#E9EDEF] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmSend}
                disabled={
                  sending ||
                  preview.finalCount === 0 ||
                  (preview.budgetGuard.exceedsBudget && preview.budgetGuard.enforcement === 'block')
                }
                className="px-5 py-2.5 rounded-lg bg-[#00A884] hover:bg-[#00C49A] text-xs font-semibold text-[#0B141A] cursor-pointer disabled:opacity-50"
              >
                {sending ? 'Launching...' : 'Confirm & Send'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
