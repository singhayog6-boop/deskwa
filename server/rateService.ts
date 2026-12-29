import { db, getSetting } from './db.ts';

export type RateCategory = 'marketing' | 'utility' | 'authentication' | 'service';

export interface RateCardRow {
  category: RateCategory;
  base_rate: number;
  gst_percent: number;
  monthly_free_quota: number;
  effective_rate: number;
  updated_at: string;
}

// Business day/month boundaries follow IST (Asia/Kolkata, UTC+05:30),
// so "Today" resets at 00:00 IST, not 05:30 IST.
function istToday(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

export function computeEffectiveRate(baseRate: number, gstPercent: number): number {
  const eff = Number(baseRate) * (1 + Number(gstPercent) / 100);
  return Math.round(eff * 10000) / 10000;
}

export function getRateCard(): RateCardRow[] {
  const rows = db.prepare('SELECT * FROM rate_card ORDER BY category').all() as Array<{
    category: RateCategory;
    base_rate: number;
    gst_percent: number;
    monthly_free_quota: number;
    updated_at: string;
  }>;

  const order: Record<string, number> = {
    marketing: 1,
    utility: 2,
    authentication: 3,
    service: 4,
  };

  return rows
    .sort((a, b) => (order[a.category] || 99) - (order[b.category] || 99))
    .map((r) => ({
      ...r,
      effective_rate: computeEffectiveRate(r.base_rate, r.gst_percent),
    }));
}

export function getRateForCategory(category: string): RateCardRow {
  const normalized = (category || 'service').toLowerCase();
  const card = getRateCard();
  return (
    card.find((r) => r.category === normalized) || {
      category: 'service',
      base_rate: 0.115,
      gst_percent: 18,
      monthly_free_quota: 1000,
      effective_rate: computeEffectiveRate(0.115, 18),
      updated_at: new Date().toISOString(),
    }
  );
}

export function getMonthlyServiceRepliesUsed(): number {
  const row = db
    .prepare(
      `SELECT COUNT(*) as cnt FROM messages
       WHERE direction = 'outbound'
         AND category = 'service'
         AND status IN ('sent', 'delivered', 'read')
         AND strftime('%Y-%m', created_at, '+330 minutes') = ?`
    )
    .get(istToday().slice(0, 7)) as { cnt: number };
  return row ? row.cnt : 0;
}

export function calculateOutboundMessageCost(category: string): {
  costInr: number;
  usedFreeQuota: boolean;
} {
  const rate = getRateForCategory(category);
  if (rate.category === 'service' && rate.monthly_free_quota > 0) {
    const used = getMonthlyServiceRepliesUsed();
    if (used < rate.monthly_free_quota) {
      return { costInr: 0, usedFreeQuota: true };
    }
  }
  return { costInr: rate.effective_rate, usedFreeQuota: false };
}

export function getTodaySpendInr(): number {
  const row = db
    .prepare(
      `SELECT COALESCE(SUM(cost_inr), 0) as total FROM messages
       WHERE direction = 'outbound'
         AND date(created_at, '+330 minutes') = ?`
    )
    .get(istToday()) as { total: number };
  return Math.round((row?.total || 0) * 10000) / 10000;
}

export function getDailyBudgetGuard(estAdditionalCostInr: number): {
  dailyBudgetInr: number;
  todaySpendInr: number;
  projectedSpendInr: number;
  exceedsBudget: boolean;
  enforcement: 'warn' | 'block';
  message: string;
} {
  const dailyBudgetInr = Math.max(0, Number(getSetting('daily_budget_inr') || 0));
  const enforcement = getSetting('budget_enforcement') === 'warn' ? 'warn' : 'block';
  const todaySpendInr = getTodaySpendInr();
  const projectedSpendInr = Math.round((todaySpendInr + estAdditionalCostInr) * 10000) / 10000;
  const exceedsBudget = dailyBudgetInr > 0 && projectedSpendInr > dailyBudgetInr;
  const currency = getSetting('currency_symbol') || '₹';

  let message = '';
  if (exceedsBudget) {
    message = `This campaign would bring today's spend to ${currency}${projectedSpendInr.toFixed(2)}, above your ${currency}${dailyBudgetInr.toFixed(2)} daily budget cap.`;
  }

  return {
    dailyBudgetInr,
    todaySpendInr,
    projectedSpendInr,
    exceedsBudget,
    enforcement,
    message,
  };
}

export function getHomeAnalytics() {
  const todaySpendInr = getTodaySpendInr();
  const dailyBudgetInr = Math.max(0, Number(getSetting('daily_budget_inr') || 0));
  const currencySymbol = getSetting('currency_symbol') || '₹';

  const todayStats = db
    .prepare(
      `SELECT
         COUNT(*) as total,
         SUM(CASE WHEN status IN ('sent', 'delivered', 'read') THEN 1 ELSE 0 END) as sent,
         SUM(CASE WHEN status IN ('delivered', 'read') THEN 1 ELSE 0 END) as delivered,
         SUM(CASE WHEN status = 'read' THEN 1 ELSE 0 END) as read_count,
         SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) as failed
       FROM messages
       WHERE direction = 'outbound'
         AND date(created_at, '+330 minutes') = ?`
    )
    .get(istToday()) as {
    total: number;
    sent: number | null;
    delivered: number | null;
    read_count: number | null;
    failed: number | null;
  };

  const unreadRow = db
    .prepare('SELECT COALESCE(SUM(unread_count), 0) as total FROM contacts')
    .get() as { total: number };

  const unreadThreadsRow = db
    .prepare('SELECT COUNT(*) as total FROM contacts WHERE unread_count > 0')
    .get() as { total: number };

  const serviceRate = getRateForCategory('service');
  const serviceUsed = getMonthlyServiceRepliesUsed();
  const serviceRemaining = Math.max(0, serviceRate.monthly_free_quota - serviceUsed);

  const categoryRows = db
    .prepare(
      `SELECT category, COALESCE(SUM(cost_inr), 0) as spend, COUNT(*) as count
       FROM messages
       WHERE direction = 'outbound'
         AND date(created_at, '+330 minutes') = ?
       GROUP BY category`
    )
    .all(istToday()) as Array<{ category: string; spend: number; count: number }>;

  const allCategories: RateCategory[] = ['marketing', 'utility', 'authentication', 'service'];
  const breakdown = allCategories.map((cat) => {
    const match = categoryRows.find((r) => r.category === cat);
    return {
      category: cat,
      spend: Math.round((match?.spend || 0) * 10000) / 10000,
      count: match?.count || 0,
    };
  });

  const recentCampaigns = db
    .prepare(
      `SELECT c.*, COALESCE(c.template_name, t.display_name, '') as template_name,
              COALESCE(c.template_category, t.category, '') as template_category
       FROM campaigns c
       LEFT JOIN templates t ON t.id = c.template_id
       ORDER BY c.created_at DESC
       LIMIT 5`
    )
    .all();

  const contactsCount = (
    db.prepare('SELECT COUNT(*) as total FROM contacts WHERE is_blocked = 0').get() as {
      total: number;
    }
  ).total;

  function queryFunnel(todayOnly: boolean) {
    const dateFilter = todayOnly ? "AND date(created_at, '+330 minutes') = ?" : '';
    const params = todayOnly ? [istToday()] : [];
    const outRow = db
      .prepare(
        `SELECT
           COUNT(*) as total,
           SUM(CASE WHEN status IN ('sent', 'delivered', 'read') THEN 1 ELSE 0 END) as sent,
           SUM(CASE WHEN status IN ('delivered', 'read') THEN 1 ELSE 0 END) as delivered,
           SUM(CASE WHEN status = 'read' THEN 1 ELSE 0 END) as read_cnt,
           SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) as failed,
           SUM(CASE WHEN sender_type IN ('rule', 'ai') AND status != 'failed' THEN 1 ELSE 0 END) as auto_replied
         FROM messages
         WHERE direction = 'outbound' ${dateFilter}`
      )
      .get(...params) as {
      total: number;
      sent: number | null;
      delivered: number | null;
      read_cnt: number | null;
      failed: number | null;
      auto_replied: number | null;
    };

    const inRows = db
      .prepare(
        `SELECT body FROM messages
         WHERE direction = 'inbound' ${dateFilter}`
      )
      .all(...params) as Array<{ body: string }>;
    const optOutCommands = new Set(['stop', 'unsubscribe', 'cancel messages', 'opt out', 'optout', 'रोको', 'बंद करो']);
    const optOuts = inRows.filter((r) =>
      optOutCommands.has(String(r.body || '').toLowerCase().trim().replace(/[.!?,;:'"()\-–—]+/g, ' ').replace(/\s+/g, ' ').trim())
    ).length;

    return {
      outboundTotal: outRow?.total || 0,
      sent: outRow?.sent || 0,
      delivered: outRow?.delivered || 0,
      read: outRow?.read_cnt || 0,
      failed: outRow?.failed || 0,
      inboundTotal: inRows.length,
      autoReplied: outRow?.auto_replied || 0,
      optedOut: optOuts,
    };
  }

  return {
    currencySymbol,
    todaySpendInr,
    dailyBudgetInr,
    messagesToday: {
      total: todayStats?.total || 0,
      sent: todayStats?.sent || 0,
      delivered: todayStats?.delivered || 0,
      read: todayStats?.read_count || 0,
      failed: todayStats?.failed || 0,
    },
    unreadReplies: unreadRow?.total || 0,
    unreadThreads: unreadThreadsRow?.total || 0,
    freeServiceQuota: {
      limit: serviceRate.monthly_free_quota,
      used: serviceUsed,
      remaining: serviceRemaining,
    },
    categoryBreakdown: breakdown,
    recentCampaigns,
    activeContacts: contactsCount,
    funnel: {
      today: queryFunnel(true),
      allTime: queryFunnel(false),
    },
  };
}
