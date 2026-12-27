import { useState } from 'react';
import { ArrowRight, ChevronRight } from 'lucide-react';
import type { AppTab, HomeAnalytics } from '../types';
import { categoryLabel, formatCurrency, formatDateTime, statusColorClass } from '../lib/format';

interface HomeViewProps {
  analytics: HomeAnalytics;
  onNavigate: (tab: AppTab) => void;
}

const CATEGORY_COLORS: Record<string, string> = {
  marketing: '#00A884',
  utility: '#3B9EBF',
  authentication: '#D99B26',
  service: '#7C93A0',
};

export function HomeView({ analytics, onNavigate }: HomeViewProps) {
  const [funnelRange, setFunnelRange] = useState<'today' | 'allTime'>('today');
  const sym = analytics.currencySymbol || '₹';
  const totalCategorySpend = analytics.categoryBreakdown.reduce((sum, c) => sum + c.spend, 0);
  const budgetPct =
    analytics.dailyBudgetInr > 0
      ? Math.min(100, Math.round((analytics.todaySpendInr / analytics.dailyBudgetInr) * 100))
      : 0;
  const quotaPct =
    analytics.freeServiceQuota.limit > 0
      ? Math.min(
          100,
          Math.round((analytics.freeServiceQuota.remaining / analytics.freeServiceQuota.limit) * 100)
        )
      : 0;

  const funnelData = analytics.funnel?.[funnelRange] ?? {
    outboundTotal: 0,
    sent: 0,
    delivered: 0,
    read: 0,
    failed: 0,
    inboundTotal: 0,
    autoReplied: 0,
    optedOut: 0,
  };
  const pctOf = (num: number, den: number) => (den > 0 ? Math.round((num / den) * 100) : 0);
  const hasFunnelActivity = funnelData.outboundTotal > 0 || funnelData.inboundTotal > 0;

  return (
    <div className="space-y-6 animate-panel">
      {/* 4 Summary KPI Cards */}
      <div className="grid sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-[#162228] border border-[#233138] rounded-xl p-5 flex flex-col justify-between">
          <p className="text-xs font-medium text-[#8696A0]">Today&apos;s Spend (incl. GST)</p>
          <p className="text-2xl font-semibold font-mono tabular-nums text-[#E9EDEF] mt-3">
            {formatCurrency(analytics.todaySpendInr, sym, 2)}
          </p>
          <p className="text-xs text-[#667781] mt-2 font-mono tabular-nums">
            Daily cap {formatCurrency(analytics.dailyBudgetInr, sym, 0)} · {budgetPct}% used
          </p>
        </div>

        <div className="bg-[#162228] border border-[#233138] rounded-xl p-5 flex flex-col justify-between">
          <p className="text-xs font-medium text-[#8696A0]">Messages Today</p>
          <p className="text-2xl font-semibold font-mono tabular-nums text-[#E9EDEF] mt-3">
            {analytics.messagesToday.sent}
          </p>
          <p className="text-xs text-[#8696A0] mt-2 tabular-nums">
            {analytics.messagesToday.delivered} delivered · {analytics.messagesToday.read} read
          </p>
        </div>

        <button
          type="button"
          onClick={() => onNavigate('inbox')}
          className="text-left bg-[#162228] hover:bg-[#1B2A31] border border-[#233138] hover:border-[#00A884]/50 rounded-xl p-5 flex flex-col justify-between transition-colors cursor-pointer"
        >
          <div className="flex items-center justify-between w-full">
            <p className="text-xs font-medium text-[#8696A0]">Unread Customer Replies</p>
            <ArrowRight className="w-3.5 h-3.5 text-[#00A884]" />
          </div>
          <p className="text-2xl font-semibold font-mono tabular-nums text-[#E9EDEF] mt-3">
            {analytics.unreadReplies}
          </p>
          <p className="text-xs text-[#00C49A] mt-2">
            {analytics.unreadThreads > 0
              ? `Across ${analytics.unreadThreads} open chat(s) · Open Inbox`
              : 'All caught up · Open Inbox'}
          </p>
        </button>

        <div className="bg-[#162228] border border-[#233138] rounded-xl p-5 flex flex-col justify-between">
          <p className="text-xs font-medium text-[#8696A0]">Free Monthly Service Replies</p>
          <p className="text-2xl font-semibold font-mono tabular-nums text-[#E9EDEF] mt-3">
            {analytics.freeServiceQuota.remaining.toLocaleString('en-IN')}
            <span className="text-sm text-[#667781] font-normal">
              {' '}
              / {analytics.freeServiceQuota.limit.toLocaleString('en-IN')}
            </span>
          </p>
          <div className="mt-3 h-1.5 w-full rounded-full bg-[#0B141A] overflow-hidden">
            <div
              className="h-full bg-[#00A884] rounded-full transition-all"
              style={{ width: `${quotaPct}%` }}
            />
          </div>
        </div>
      </div>

      {/* Live Messaging Funnel Flow Chart */}
      <div className="bg-[#162228] border border-[#233138] rounded-xl p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-[#E9EDEF]">Live Messaging Funnel</h2>
            <p className="text-xs text-[#8696A0] mt-0.5">
              Real-time flow from outbound send to customer delivery, read receipts, and inbound automation
            </p>
          </div>

          <div className="inline-flex items-center gap-1 p-1 bg-[#0B141A] rounded-lg">
            {(
              [
                ['today', 'Today'],
                ['allTime', 'All Time'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setFunnelRange(key)}
                className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                  funnelRange === key
                    ? 'bg-[#202C33] text-[#E9EDEF]'
                    : 'text-[#8696A0] hover:text-[#E9EDEF]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {!hasFunnelActivity ? (
          <div className="py-10 px-4 rounded-lg bg-[#0B141A] border border-[#233138] text-center space-y-2">
            <p className="text-sm font-medium text-[#E9EDEF]">No message activity yet</p>
            <p className="text-xs text-[#8696A0] max-w-md mx-auto">
              Once you send a message, launch a broadcast, or receive a webhook reply, your live delivery and automation flow will appear here automatically.
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            {/* Outbound Flow Row */}
            <div>
              <p className="text-xs font-medium text-[#8696A0] mb-2.5">Outbound Delivery Path</p>
              <div className="grid grid-cols-1 md:grid-cols-[1fr_auto_1fr_auto_1fr_auto_1fr] gap-2.5 items-center">
                <div className="p-4 rounded-lg bg-[#0B141A] border border-[#233138]">
                  <p className="text-xs text-[#8696A0]">Sent</p>
                  <p className="text-xl font-mono tabular-nums font-semibold text-[#E9EDEF] mt-1">
                    {funnelData.sent}
                  </p>
                  <div className="mt-2.5 h-1.5 rounded-full bg-[#202C33] overflow-hidden">
                    <div
                      className="h-full bg-[#7C93A0] rounded-full transition-all"
                      style={{ width: `${pctOf(funnelData.sent, funnelData.outboundTotal)}%` }}
                    />
                  </div>
                  <p className="text-[11px] font-mono tabular-nums text-[#667781] mt-1.5">
                    {pctOf(funnelData.sent, funnelData.outboundTotal)}% of {funnelData.outboundTotal} attempted
                  </p>
                </div>

                <ChevronRight className="hidden md:block w-4 h-4 text-[#667781]" />

                <div className="p-4 rounded-lg bg-[#0B141A] border border-[#233138]">
                  <p className="text-xs text-[#8696A0]">Delivered</p>
                  <p className="text-xl font-mono tabular-nums font-semibold text-[#E9EDEF] mt-1">
                    {funnelData.delivered}
                  </p>
                  <div className="mt-2.5 h-1.5 rounded-full bg-[#202C33] overflow-hidden">
                    <div
                      className="h-full bg-[#3B9EBF] rounded-full transition-all"
                      style={{ width: `${pctOf(funnelData.delivered, funnelData.sent)}%` }}
                    />
                  </div>
                  <p className="text-[11px] font-mono tabular-nums text-[#667781] mt-1.5">
                    {pctOf(funnelData.delivered, funnelData.sent)}% of sent
                  </p>
                </div>

                <ChevronRight className="hidden md:block w-4 h-4 text-[#667781]" />

                <div className="p-4 rounded-lg bg-[#0B141A] border border-[#233138]">
                  <p className="text-xs text-[#8696A0]">Read</p>
                  <p className="text-xl font-mono tabular-nums font-semibold text-[#00C49A] mt-1">
                    {funnelData.read}
                  </p>
                  <div className="mt-2.5 h-1.5 rounded-full bg-[#202C33] overflow-hidden">
                    <div
                      className="h-full bg-[#00A884] rounded-full transition-all"
                      style={{ width: `${pctOf(funnelData.read, funnelData.delivered)}%` }}
                    />
                  </div>
                  <p className="text-[11px] font-mono tabular-nums text-[#667781] mt-1.5">
                    {pctOf(funnelData.read, funnelData.delivered)}% of delivered
                  </p>
                </div>

                <ChevronRight className="hidden md:block w-4 h-4 text-[#667781]" />

                <div className="p-4 rounded-lg bg-[#0B141A] border border-[#233138]">
                  <p className="text-xs text-[#8696A0]">Failed</p>
                  <p
                    className={`text-xl font-mono tabular-nums font-semibold mt-1 ${
                      funnelData.failed > 0 ? 'text-[#E05252]' : 'text-[#8696A0]'
                    }`}
                  >
                    {funnelData.failed}
                  </p>
                  <div className="mt-2.5 h-1.5 rounded-full bg-[#202C33] overflow-hidden">
                    <div
                      className="h-full bg-[#E05252] rounded-full transition-all"
                      style={{ width: `${pctOf(funnelData.failed, funnelData.outboundTotal)}%` }}
                    />
                  </div>
                  <p className="text-[11px] font-mono tabular-nums text-[#667781] mt-1.5">
                    {pctOf(funnelData.failed, funnelData.outboundTotal)}% failure rate
                  </p>
                </div>
              </div>
            </div>

            {/* Inbound & Automation Flow Row */}
            <div className="pt-4 border-t border-[#233138]">
              <p className="text-xs font-medium text-[#8696A0] mb-2.5">Inbound &amp; Automation Path</p>
              <div className="grid grid-cols-1 md:grid-cols-[1fr_auto_1fr_auto_1fr] gap-2.5 items-center">
                <div className="p-4 rounded-lg bg-[#0B141A] border border-[#233138]">
                  <p className="text-xs text-[#8696A0]">Inbound Replies</p>
                  <p className="text-xl font-mono tabular-nums font-semibold text-[#E9EDEF] mt-1">
                    {funnelData.inboundTotal}
                  </p>
                  <p className="text-[11px] text-[#667781] mt-2">
                    Messages received from customers
                  </p>
                </div>

                <ChevronRight className="hidden md:block w-4 h-4 text-[#667781]" />

                <div className="p-4 rounded-lg bg-[#0B141A] border border-[#233138]">
                  <p className="text-xs text-[#8696A0]">Auto-Replied (Rule / AI)</p>
                  <p className="text-xl font-mono tabular-nums font-semibold text-[#00C49A] mt-1">
                    {funnelData.autoReplied}
                  </p>
                  <p className="text-[11px] font-mono tabular-nums text-[#667781] mt-2">
                    {pctOf(funnelData.autoReplied, funnelData.inboundTotal)}% handled automatically
                  </p>
                </div>

                <ChevronRight className="hidden md:block w-4 h-4 text-[#667781]" />

                <div className="p-4 rounded-lg bg-[#0B141A] border border-[#233138]">
                  <p className="text-xs text-[#8696A0]">Opted Out (STOP)</p>
                  <p
                    className={`text-xl font-mono tabular-nums font-semibold mt-1 ${
                      funnelData.optedOut > 0 ? 'text-[#D99B26]' : 'text-[#8696A0]'
                    }`}
                  >
                    {funnelData.optedOut}
                  </p>
                  <p className="text-[11px] font-mono tabular-nums text-[#667781] mt-2">
                    {pctOf(funnelData.optedOut, funnelData.inboundTotal)}% opt-out requests
                  </p>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Category Spend Breakdown + Daily Budget */}
      <div className="grid lg:grid-cols-12 gap-5">
        <div className="lg:col-span-8 bg-[#162228] border border-[#233138] rounded-xl p-6">
          <div className="flex items-baseline justify-between gap-4 mb-5">
            <div>
              <h2 className="text-base font-semibold text-[#E9EDEF]">Spend Breakdown by Category</h2>
              <p className="text-xs text-[#8696A0] mt-0.5">
                Today&apos;s GST-inclusive charges grouped by Meta conversation type
              </p>
            </div>
            <span className="text-sm font-mono tabular-nums text-[#E9EDEF]">
              {formatCurrency(totalCategorySpend, sym, 2)}
            </span>
          </div>

          {/* Segmented proportional bar */}
          <div className="h-3 w-full rounded-full bg-[#0B141A] overflow-hidden flex mb-6">
            {totalCategorySpend > 0 ? (
              analytics.categoryBreakdown.map((item) => {
                if (item.spend <= 0) return null;
                const pct = (item.spend / totalCategorySpend) * 100;
                return (
                  <div
                    key={item.category}
                    title={`${categoryLabel(item.category)}: ${formatCurrency(item.spend, sym, 2)}`}
                    style={{
                      width: `${pct}%`,
                      backgroundColor: CATEGORY_COLORS[item.category] || '#8696A0',
                    }}
                    className="h-full first:rounded-l-full last:rounded-r-full transition-all"
                  />
                );
              })
            ) : (
              <div className="h-full w-full bg-[#202C33]" />
            )}
          </div>

          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {analytics.categoryBreakdown.map((item) => {
              const pct = totalCategorySpend > 0 ? Math.round((item.spend / totalCategorySpend) * 100) : 0;
              return (
                <div key={item.category} className="pt-3 border-t border-[#233138]">
                  <div className="flex items-center gap-2 text-xs text-[#8696A0]">
                    <span
                      className="w-2.5 h-2.5 rounded-sm shrink-0"
                      style={{ backgroundColor: CATEGORY_COLORS[item.category] || '#8696A0' }}
                    />
                    <span>{categoryLabel(item.category)}</span>
                  </div>
                  <p className="text-base font-mono tabular-nums font-medium text-[#E9EDEF] mt-1.5">
                    {formatCurrency(item.spend, sym, 2)}
                  </p>
                  <p className="text-[11px] text-[#667781] tabular-nums mt-0.5">
                    {item.count} msg · {pct}% share
                  </p>
                </div>
              );
            })}
          </div>
        </div>

        <div className="lg:col-span-4 bg-[#162228] border border-[#233138] rounded-xl p-6 flex flex-col justify-between">
          <div>
            <h2 className="text-base font-semibold text-[#E9EDEF]">Daily Budget Guard</h2>
            <p className="text-xs text-[#8696A0] mt-0.5">
              Protects against accidental overspending on bulk campaigns.
            </p>

            <div className="mt-6">
              <div className="flex justify-between text-xs mb-2">
                <span className="text-[#8696A0]">Used today</span>
                <span className="font-mono tabular-nums text-[#E9EDEF]">{budgetPct}%</span>
              </div>
              <div className="h-2.5 w-full rounded-full bg-[#0B141A] overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all ${
                    budgetPct >= 90 ? 'bg-[#E05252]' : budgetPct >= 70 ? 'bg-[#D99B26]' : 'bg-[#00A884]'
                  }`}
                  style={{ width: `${budgetPct}%` }}
                />
              </div>
              <p className="text-xs font-mono tabular-nums text-[#8696A0] mt-2.5">
                {formatCurrency(analytics.todaySpendInr, sym, 2)} of{' '}
                {formatCurrency(analytics.dailyBudgetInr, sym, 2)}
              </p>
            </div>
          </div>

          <div className="mt-6 pt-4 border-t border-[#233138] flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => onNavigate('broadcast')}
              className="flex-1 py-2 px-3 rounded-lg bg-[#00A884] hover:bg-[#00C49A] text-xs font-semibold text-[#0B141A] whitespace-nowrap cursor-pointer"
            >
              New Broadcast
            </button>
            <button
              type="button"
              onClick={() => onNavigate('settings')}
              className="py-2 px-3 rounded-lg bg-[#202C33] hover:bg-[#26343C] border border-[#2F4048] text-xs font-medium text-[#E9EDEF] whitespace-nowrap cursor-pointer"
            >
              Adjust Limit
            </button>
          </div>
        </div>
      </div>

      {/* Recent Broadcasts Table */}
      <div className="bg-[#162228] border border-[#233138] rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-[#233138] flex items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-[#E9EDEF]">Recent Broadcasts</h2>
            <p className="text-xs text-[#8696A0]">
              {analytics.activeContacts} active contacts available for campaigns
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('broadcast')}
            className="text-xs font-medium text-[#00C49A] hover:underline whitespace-nowrap cursor-pointer"
          >
            View all broadcasts
          </button>
        </div>

        {analytics.recentCampaigns.length === 0 ? (
          <div className="px-6 py-10 text-center">
            <p className="text-sm text-[#8696A0]">No broadcasts sent yet.</p>
            <button
              type="button"
              onClick={() => onNavigate('broadcast')}
              className="mt-3 px-4 py-2 rounded-lg bg-[#202C33] hover:bg-[#26343C] text-xs font-medium text-[#E9EDEF] cursor-pointer"
            >
              Create First Broadcast
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs font-medium text-[#8696A0] border-b border-[#233138] bg-[#111B21]/60">
                  <th className="px-6 py-3">Campaign</th>
                  <th className="px-4 py-3">Category</th>
                  <th className="px-4 py-3 text-right">Sent</th>
                  <th className="px-4 py-3 text-right">Delivered</th>
                  <th className="px-4 py-3 text-right">Read</th>
                  <th className="px-4 py-3 text-right">Actual Cost</th>
                  <th className="px-6 py-3">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#233138]">
                {analytics.recentCampaigns.map((c) => (
                  <tr key={c.id} className="hover:bg-[#1B2A31]/60 transition-colors">
                    <td className="px-6 py-3.5">
                      <p className="text-[#E9EDEF] font-medium">{c.name}</p>
                      <p className="text-xs text-[#667781]">
                        {c.template_name || 'Template'} · {formatDateTime(c.created_at)}
                      </p>
                    </td>
                    <td className="px-4 py-3.5 text-xs text-[#8696A0]">
                      {categoryLabel(c.template_category || '')}
                    </td>
                    <td className="px-4 py-3.5 text-right font-mono tabular-nums text-[#E9EDEF]">
                      {c.sent_count}/{c.total_count}
                    </td>
                    <td className="px-4 py-3.5 text-right font-mono tabular-nums text-[#E9EDEF]">
                      {c.delivered_count}
                    </td>
                    <td className="px-4 py-3.5 text-right font-mono tabular-nums text-[#00C49A]">
                      {c.read_count}
                    </td>
                    <td className="px-4 py-3.5 text-right font-mono tabular-nums text-[#E9EDEF]">
                      {formatCurrency(c.actual_cost_inr, sym, 2)}
                    </td>
                    <td className={`px-6 py-3.5 text-xs font-medium capitalize ${statusColorClass(c.status)}`}>
                      {c.status}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
