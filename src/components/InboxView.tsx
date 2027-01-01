import { useState, useEffect, useRef, useCallback } from 'react';
import {
  Search,
  Send,
  Check,
  CheckCheck,
  AlertCircle,
  Clock,
  PauseCircle,
  PlayCircle,
  X,
  Ban,
} from 'lucide-react';
import type { ContactRow, MessageRow, QuickReplyRow, TemplateRow } from '../types';
import { apiFetch } from '../lib/api';
import { formatCurrency, formatPhone, formatRelativeTime, formatShortTime } from '../lib/format';

interface InboxViewProps {
  currencySymbol: string;
  notify: (text: string, type?: 'success' | 'error' | 'info') => void;
  onUnreadChange: () => void;
}

interface ThreadPayload {
  contact: ContactRow;
  messages: MessageRow[];
  window: {
    active: boolean;
    hoursRemaining: number;
    minutesRemaining: number;
  };
  aiPaused: boolean;
  aiPausedUntil: string | null;
}

export function InboxView({ currencySymbol, notify, onUnreadChange }: InboxViewProps) {
  const [contacts, setContacts] = useState<ContactRow[]>([]);
  const [filter, setFilter] = useState<'all' | 'unread' | 'blocked'>('all');
  const [search, setSearch] = useState('');
  const [selectedPhone, setSelectedPhone] = useState<string>('');
  const [thread, setThread] = useState<ThreadPayload | null>(null);
  const [loadingContacts, setLoadingContacts] = useState(true);
  const [loadingThread, setLoadingThread] = useState(false);

  const [quickReplies, setQuickReplies] = useState<QuickReplyRow[]>([]);
  const [approvedTemplates, setApprovedTemplates] = useState<TemplateRow[]>([]);

  // Drafts and template selections are scoped per conversation so switching
  // chats never leaks text or variables into another customer's message.
  const [draftsByPhone, setDraftsByPhone] = useState<Record<string, string>>({});
  const [templateByPhone, setTemplateByPhone] = useState<
    Record<string, { id: string; vars: string[] }>
  >({});
  const [sending, setSending] = useState(false);

  const draftText = selectedPhone ? draftsByPhone[selectedPhone] || '' : '';
  const setDraftText = (value: string) => {
    if (!selectedPhone) return;
    setDraftsByPhone((prev) => ({ ...prev, [selectedPhone]: value }));
  };
  const clearDraft = (phone: string) => {
    setDraftsByPhone((prev) => {
      const next = { ...prev };
      delete next[phone];
      return next;
    });
  };

  const templateState = selectedPhone
    ? templateByPhone[selectedPhone] || { id: '', vars: [] }
    : { id: '', vars: [] };
  const selectedTemplateId = templateState.id;
  const templateVars = templateState.vars;
  const updateTemplateState = (patch: { id?: string; vars?: string[] }) => {
    if (!selectedPhone) return;
    setTemplateByPhone((prev) => ({
      ...prev,
      [selectedPhone]: {
        id: patch.id !== undefined ? patch.id : prev[selectedPhone]?.id || '',
        vars: patch.vars !== undefined ? patch.vars : prev[selectedPhone]?.vars || [],
      },
    }));
  };
  const clearTemplateState = (phone: string) => {
    setTemplateByPhone((prev) => {
      const next = { ...prev };
      delete next[phone];
      return next;
    });
  };


  const messagesEndRef = useRef<HTMLDivElement>(null);
  const notifyRef = useRef(notify);
  const onUnreadChangeRef = useRef(onUnreadChange);
  const selectedPhoneRef = useRef(selectedPhone);
  const threadPhoneRef = useRef<string>('');
  const contactsLoadedRef = useRef(false);
  const userClearedSelectionRef = useRef(false);

  useEffect(() => { notifyRef.current = notify; }, [notify]);
  useEffect(() => { onUnreadChangeRef.current = onUnreadChange; }, [onUnreadChange]);
  useEffect(() => { selectedPhoneRef.current = selectedPhone; }, [selectedPhone]);

  const loadContacts = useCallback(async (opts?: { quiet?: boolean }) => {
    const quiet = opts?.quiet ?? false;
    try {
      const qs = new URLSearchParams();
      if (search.trim()) qs.set('search', search.trim());
      if (filter !== 'all') qs.set('filter', filter);
      const res = await apiFetch<{ contacts: ContactRow[] }>(`/api/contacts?${qs.toString()}`);
      setContacts(res.contacts);
      if (!selectedPhoneRef.current && !userClearedSelectionRef.current && res.contacts.length > 0) {
        selectedPhoneRef.current = res.contacts[0].phone;
        setSelectedPhone(res.contacts[0].phone);
      }
    } catch (err) {
      // Quiet retry on poll; log for diagnostics
      console.warn('[DeskWA] Inbox contacts poll failed:', err);
    } finally {
      if (!quiet || !contactsLoadedRef.current) {
        setLoadingContacts(false);
        contactsLoadedRef.current = true;
      }
    }
  }, [search, filter]);

  const loadThread = useCallback(async (phone: string, opts?: { quiet?: boolean; forceLoading?: boolean }) => {
    if (!phone) return;
    const quiet = opts?.quiet ?? false;
    const showLoading = opts?.forceLoading ?? (!quiet && threadPhoneRef.current !== phone);
    if (showLoading) setLoadingThread(true);
    try {
      const data = await apiFetch<ThreadPayload>(`/api/inbox/${phone}/messages`);
      // Only apply if this is still the selected conversation
      if (selectedPhoneRef.current === phone) {
        setThread(data);
        threadPhoneRef.current = phone;
      }
      if (!quiet) onUnreadChangeRef.current();
    } catch (err) {
      if (!quiet) {
        // Clear stale thread so no send can target a contact other than the one shown
        if (selectedPhoneRef.current === phone) setThread(null);
        notifyRef.current(err instanceof Error ? err.message : 'Could not load conversation.', 'error');
      }
    } finally {
      if (showLoading) setLoadingThread(false);
    }
  }, []);

  useEffect(() => {
    void loadContacts();
  }, [loadContacts]);

  useEffect(() => {
    async function loadHelpers() {
      try {
        const [qrRes, tplRes] = await Promise.all([
          apiFetch<{ quickReplies: QuickReplyRow[] }>('/api/quick-replies'),
          apiFetch<{ templates: TemplateRow[] }>('/api/templates'),
        ]);
        setQuickReplies(qrRes.quickReplies || []);
        setApprovedTemplates((tplRes.templates || []).filter((t) => t.status === 'APPROVED'));
      } catch (err) {
        // Ignore helper load failure; log for diagnostics
        console.warn('[DeskWA] Could not load quick replies or templates:', err);
      }
    }
    void loadHelpers();
  }, []);

  useEffect(() => {
    if (selectedPhone) {
      // Never render the previous contact's thread while switching
      setThread(null);
      void loadThread(selectedPhone, { forceLoading: true });
    } else {
      setThread(null);
    }
  }, [selectedPhone, loadThread]);

  // Poll active conversation gently every 5s (quiet: no loading flicker)
  useEffect(() => {
    const timer = setInterval(() => {
      void loadContacts({ quiet: true });
      const phone = selectedPhoneRef.current;
      if (phone) void loadThread(phone, { quiet: true });
    }, 5000);
    return () => clearInterval(timer);
  }, [loadContacts, loadThread]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [thread?.messages?.length]);

  const chosenTemplate = approvedTemplates.find((t) => String(t.id) === selectedTemplateId);

  function handleSelectTemplate(idStr: string) {
    const tpl = approvedTemplates.find((t) => String(t.id) === idStr);
    updateTemplateState({
      id: idStr,
      vars: tpl
        ? tpl.variable_map.map((v) =>
            v.label.toLowerCase().includes('name') && thread?.contact.name
              ? thread.contact.name
              : ''
          )
        : [],
    });
  }

  async function handleSendText(e: React.FormEvent) {
    e.preventDefault();
    // Only send to the contact whose thread is actually shown
    if (!selectedPhone || thread?.contact.phone !== selectedPhone || !draftText.trim()) return;
    const targetPhone = thread.contact.phone;
    setSending(true);
    try {
      await apiFetch(`/api/inbox/${targetPhone}/send`, {
        method: 'POST',
        body: JSON.stringify({ body: draftText.trim() }),
      });
      clearDraft(targetPhone);
      await loadThread(targetPhone, { quiet: true });
      await loadContacts();
      onUnreadChange();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not send reply.', 'error');
    } finally {
      setSending(false);
    }
  }

  async function handleSendTemplate(e: React.FormEvent) {
    e.preventDefault();
    // Only send to the contact whose thread is actually shown, and only with all variables filled
    if (
      !selectedPhone ||
      thread?.contact.phone !== selectedPhone ||
      !selectedTemplateId ||
      templateVars.length !== (chosenTemplate?.variable_map.length ?? 0) ||
      templateVars.some((v) => !String(v ?? '').trim())
    ) return;
    const targetPhone = thread.contact.phone;
    setSending(true);
    try {
      await apiFetch(`/api/inbox/${targetPhone}/send`, {
        method: 'POST',
        body: JSON.stringify({
          templateId: Number(selectedTemplateId),
          variableValues: templateVars,
        }),
      });
      clearTemplateState(targetPhone);
      notify('Template message sent.', 'success');
      await loadThread(targetPhone, { quiet: true });
      await loadContacts();
      onUnreadChange();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not send template.', 'error');
    } finally {
      setSending(false);
    }
  }

  async function handleResumeAi() {
    if (!selectedPhone) return;
    try {
      await apiFetch(`/api/inbox/${selectedPhone}/resume-ai`, { method: 'POST' });
      notify('AI auto-reply resumed for this contact.', 'success');
      await loadThread(selectedPhone, { quiet: true });
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not resume AI.', 'error');
    }
  }

  const aiPauseRemainingMins = thread?.aiPausedUntil
    ? Math.max(1, Math.round((new Date(thread.aiPausedUntil).getTime() - Date.now()) / 60000))
    : 0;

  return (
    <div className="bg-[#111B21] border border-[#233138] rounded-xl overflow-hidden grid lg:grid-cols-12 h-[calc(100vh-124px)] min-h-[560px] animate-panel">
      {/* Left Conversation List */}
      <div
        className={`${selectedPhone ? 'hidden lg:flex' : 'flex'} lg:col-span-4 border-r border-[#233138] flex-col min-h-0`}
      >
        <div className="p-3.5 border-b border-[#233138] space-y-2.5 bg-[#111B21]">
          <div className="flex items-center gap-2">
            <div className="relative flex-1">
              <Search className="w-3.5 h-3.5 text-[#8696A0] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search name or phone..."
                className="w-full pl-8 pr-3 py-2 rounded-lg bg-[#202C33] border border-transparent focus:border-[#00A884] text-xs text-[#E9EDEF] placeholder-[#8696A0] focus:outline-none"
              />
            </div>
            
          </div>

          <div className="flex items-center gap-1 p-1 bg-[#0B141A] rounded-lg">
            {(
              [
                ['all', 'All'],
                ['unread', 'Unread'],
                ['blocked', 'Opted Out'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setFilter(key)}
                className={`flex-1 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                  filter === key
                    ? 'bg-[#202C33] text-[#E9EDEF]'
                    : 'text-[#8696A0] hover:text-[#E9EDEF]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-[#233138]/70">
          {loadingContacts ? (
            <div className="p-4 space-y-3">
              {[1, 2, 3, 4].map((i) => (
                <div key={i} className="h-14 rounded-lg bg-[#162228] animate-pulse" />
              ))}
            </div>
          ) : contacts.length === 0 ? (
            <div className="p-8 text-center text-xs text-[#8696A0]">
              No conversations match this filter.
            </div>
          ) : (
            contacts.map((c) => {
              const active = c.phone === selectedPhone;
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => {
                    userClearedSelectionRef.current = false;
                    selectedPhoneRef.current = c.phone;
                    setSelectedPhone(c.phone);
                  }}
                  className={`w-full text-left px-4 py-3.5 transition-colors cursor-pointer ${
                    active ? 'bg-[#202C33]' : 'hover:bg-[#162228]'
                  }`}
                >
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-sm font-medium text-[#E9EDEF] truncate">
                      {c.name || formatPhone(c.phone)}
                    </span>
                    <span className="text-[11px] font-mono tabular-nums text-[#667781] shrink-0">
                      {formatRelativeTime(c.last_message_at || c.created_at)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2 mt-1">
                    <span className="text-xs text-[#8696A0] truncate">
                      {c.is_blocked ? 'Opted out (STOP)' : c.last_message || formatPhone(c.phone)}
                    </span>
                    {c.unread_count > 0 && (
                      <span className="min-w-[20px] h-5 px-1.5 rounded-full bg-[#00A884] text-[#0B141A] text-[11px] font-semibold font-mono tabular-nums flex items-center justify-center shrink-0">
                        {c.unread_count}
                      </span>
                    )}
                  </div>
                </button>
              );
            })
          )}
        </div>
      </div>

      {/* Right Chat Thread */}
      <div
        className={`${selectedPhone ? 'flex' : 'hidden lg:flex'} lg:col-span-8 flex-col min-h-0`}
      >
        {!thread && !loadingThread ? (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center wa-chat-backdrop">
            <p className="text-sm text-[#E9EDEF] font-medium">Select a conversation</p>
            <p className="text-xs text-[#8696A0] mt-1 max-w-xs">
              Pick a customer from the left to view message history, check the 24-hour reply window, and reply using Quick Replies or templates.
            </p>
          </div>
        ) : loadingThread || !thread ? (
          <div className="flex-1 flex items-center justify-center wa-chat-backdrop text-xs text-[#8696A0]">
            Loading conversation...
          </div>
        ) : (
          <>
            {/* Thread Header */}
            <div className="px-5 py-3.5 bg-[#162228] border-b border-[#233138] flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <button
                  type="button"
                  onClick={() => {
                    userClearedSelectionRef.current = true;
                    selectedPhoneRef.current = '';
                    setSelectedPhone('');
                  }}
                  className="lg:hidden p-1.5 rounded-lg text-[#8696A0] hover:text-[#E9EDEF] hover:bg-[#202C33] cursor-pointer"
                  aria-label="Back to conversations"
                >
                  <X className="w-4 h-4" />
                </button>
                <div className="min-w-0">
                  <h2 className="text-sm font-semibold text-[#E9EDEF]">
                    {thread.contact.name || formatPhone(thread.contact.phone)}
                  </h2>
                  <p className="text-xs text-[#8696A0] font-mono tabular-nums">
                    {formatPhone(thread.contact.phone)}
                    {thread.contact.tags ? ` · ${thread.contact.tags.split(',').join(', ')}` : ''}
                  </p>
                </div>
              </div>

              {thread.aiPaused && (
                <div className="flex items-center gap-2 text-xs text-[#D99B26]">
                  <PauseCircle className="w-3.5 h-3.5" />
                  <span className="tabular-nums">AI paused ({aiPauseRemainingMins}m left)</span>
                  <button
                    type="button"
                    onClick={handleResumeAi}
                    className="inline-flex items-center gap-1 text-[#00C49A] hover:underline font-medium cursor-pointer ml-1"
                  >
                    <PlayCircle className="w-3.5 h-3.5" />
                    Resume AI
                  </button>
                </div>
              )}
            </div>

            {/* 24-Hour Free Window Banner */}
            {thread.contact.is_blocked ? (
              <div className="px-5 py-2.5 bg-[#E05252]/12 border-b border-[#E05252]/30 flex items-center gap-2 text-xs text-[#E9EDEF]">
                <Ban className="w-4 h-4 text-[#E05252] shrink-0" />
                <span>
                  This contact opted out with STOP. Messaging is disabled to honor their preference.
                </span>
              </div>
            ) : thread.window.active ? (
              <div className="px-5 py-2 bg-[#00A884]/12 border-b border-[#00A884]/30 flex items-center justify-between gap-2 text-xs text-[#E9EDEF]">
                <span className="flex items-center gap-2">
                  <Clock className="w-3.5 h-3.5 text-[#00C49A] shrink-0" />
                  <span>
                    Free reply active{' '}
                    <span className="font-mono tabular-nums text-[#00C49A]">
                      ({thread.window.hoursRemaining}h {thread.window.minutesRemaining}m left)
                    </span>
                  </span>
                </span>
                <span className="text-[11px] text-[#8696A0]">Uses monthly free service quota</span>
              </div>
            ) : (
              <div className="px-5 py-2 bg-[#D99B26]/12 border-b border-[#D99B26]/30 flex items-center gap-2 text-xs text-[#E9EDEF]">
                <AlertCircle className="w-3.5 h-3.5 text-[#D99B26] shrink-0" />
                <span>
                  24-hour window expired — select an Approved Template to restart this conversation.
                </span>
              </div>
            )}

            {/* Message Bubbles */}
            <div className="flex-1 overflow-y-auto px-5 py-4 space-y-2.5 wa-chat-backdrop">
              {thread.messages.length === 0 ? (
                <p className="text-center text-xs text-[#8696A0] py-10">
                  No messages exchanged with this contact yet.
                </p>
              ) : (
                thread.messages.map((m) => {
                  const isOut = m.direction === 'outbound';
                  return (
                    <div
                      key={m.id}
                      className={`flex ${isOut ? 'justify-end' : 'justify-start'}`}
                    >
                      <div
                        className={`max-w-[78%] rounded-xl px-3.5 py-2.5 text-sm leading-relaxed ${
                          isOut
                            ? 'bg-[#005C4B] text-[#E9EDEF] rounded-tr-sm'
                            : 'bg-[#202C33] text-[#E9EDEF] rounded-tl-sm'
                        }`}
                      >
                        {isOut && m.sender_type !== 'human' && (
                          <p className="text-[10px] text-[#A9D6CC] mb-1 capitalize">
                            {m.sender_type === 'rule'
                              ? 'Auto-reply rule'
                              : m.sender_type === 'ai'
                              ? 'AI Assistant'
                              : m.sender_type === 'campaign'
                              ? 'Broadcast template'
                              : 'System confirmation'}
                          </p>
                        )}
                        <p className="whitespace-pre-wrap break-words">{m.body}</p>
                        <div className="flex items-center justify-end gap-1.5 mt-1 text-[10px] text-[#B8C7C4] font-mono tabular-nums">
                          {isOut && m.cost_inr > 0 && (
                            <span>{formatCurrency(m.cost_inr, currencySymbol, 2)} ·</span>
                          )}
                          <span>{formatShortTime(m.created_at)}</span>
                          {isOut && (
                            <>
                              {m.status === 'read' && (
                                <CheckCheck className="w-3.5 h-3.5 text-[#53BDEB]" aria-label="Read" />
                              )}
                              {m.status === 'delivered' && (
                                <CheckCheck className="w-3.5 h-3.5 text-[#B8C7C4]" aria-label="Delivered" />
                              )}
                              {m.status === 'sent' && (
                                <Check className="w-3.5 h-3.5 text-[#B8C7C4]" aria-label="Sent" />
                              )}
                              {m.status === 'failed' && (
                                <AlertCircle
                                  className="w-3.5 h-3.5 text-[#E05252]"
                                  aria-label={m.error_reason || 'Failed'}
                                />
                              )}
                            </>
                          )}
                        </div>
                        {m.status === 'failed' && m.error_reason && (
                          <p className="text-[11px] text-[#FFB4B4] mt-1">{m.error_reason}</p>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
              <div ref={messagesEndRef} />
            </div>

            {/* Composer Area */}
            {!thread.contact.is_blocked && thread.window.active ? (
              <div className="bg-[#162228] border-t border-[#233138] p-3.5 space-y-2.5">
                {quickReplies.length > 0 && (
                  <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                    <span className="text-[11px] text-[#667781] shrink-0 mr-1">Quick replies:</span>
                    {quickReplies.map((qr) => (
                      <button
                        key={qr.id}
                        type="button"
                        onClick={() => setDraftText(qr.body)}
                        className="px-2.5 py-1 rounded-md bg-[#202C33] hover:bg-[#26343C] border border-[#2F4048] text-[11px] text-[#E9EDEF] whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        {qr.title}
                      </button>
                    ))}
                  </div>
                )}

                <form onSubmit={handleSendText} className="flex items-center gap-2.5">
                  <input
                    type="text"
                    value={draftText}
                    onChange={(e) => setDraftText(e.target.value)}
                    placeholder="Type a reply (auto-pauses AI for 2 hours)..."
                    className="flex-1 px-4 py-2.5 rounded-lg bg-[#202C33] border border-[#233138] focus:border-[#00A884] text-sm text-[#E9EDEF] placeholder-[#8696A0] focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={sending || !draftText.trim()}
                    className="px-4 py-2.5 rounded-lg bg-[#00A884] hover:bg-[#00C49A] text-sm font-semibold text-[#0B141A] flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                  >
                    <Send className="w-4 h-4" />
                    <span>Send</span>
                  </button>
                </form>
              </div>
            ) : !thread.contact.is_blocked ? (
              <form
                onSubmit={handleSendTemplate}
                className="bg-[#162228] border-t border-[#233138] p-4 space-y-3"
              >
                <div className="flex flex-wrap items-center gap-2.5">
                  <select
                    value={selectedTemplateId}
                    onChange={(e) => handleSelectTemplate(e.target.value)}
                    className="flex-1 min-w-[220px] px-3.5 py-2.5 rounded-lg bg-[#0B141A] border border-[#233138] text-sm text-[#E9EDEF] focus:border-[#00A884] focus:outline-none"
                  >
                    <option value="">Choose an Approved Template...</option>
                    {approvedTemplates.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.display_name} ({t.category} · {formatCurrency(t.effective_rate, currencySymbol, 2)})
                      </option>
                    ))}
                  </select>
                  <button
                    type="submit"
                    disabled={
                      sending ||
                      !selectedTemplateId ||
                      thread?.contact.phone !== selectedPhone ||
                      (chosenTemplate?.variable_map.length ?? 0) > 0 &&
                        (templateVars.length !== chosenTemplate?.variable_map.length ||
                          templateVars.some((v) => !String(v ?? '').trim()))
                    }
                    className="px-4 py-2.5 rounded-lg bg-[#00A884] hover:bg-[#00C49A] text-sm font-semibold text-[#0B141A] whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                  >
                    {sending ? 'Sending...' : 'Send Template'}
                  </button>
                </div>

                {chosenTemplate && chosenTemplate.variable_map.length > 0 && (
                  <div className="grid sm:grid-cols-2 gap-2.5 pt-1">
                    {chosenTemplate.variable_map.map((v, idx) => (
                      <div key={v.index}>
                        <label className="block text-[11px] text-[#8696A0] mb-1">
                          {v.label}
                        </label>
                        <input
                          type="text"
                          value={templateVars[idx] ?? ''}
                          onChange={(e) => {
                            const next = [...templateVars];
                            next[idx] = e.target.value;
                            updateTemplateState({ vars: next });
                          }}
                          className="w-full px-3 py-1.5 rounded-lg bg-[#0B141A] border border-[#233138] text-xs text-[#E9EDEF] focus:border-[#00A884] focus:outline-none"
                        />
                      </div>
                    ))}
                  </div>
                )}
              </form>
            ) : null}
          </>
        )}
      </div>

          </div>
  );
}