export type AppTab =
  | 'home'
  | 'inbox'
  | 'broadcast'
  | 'templates'
  | 'contacts'
  | 'automation'
  | 'settings';

export type RateCategory = 'marketing' | 'utility' | 'authentication' | 'service';

export interface RateCardRow {
  category: RateCategory;
  base_rate: number;
  gst_percent: number;
  monthly_free_quota: number;
  effective_rate: number;
  updated_at: string;
}

export interface CampaignRow {
  id: number;
  name: string;
  template_id: number;
  template_name?: string;
  template_category?: string;
  template_text?: string;
  total_count: number;
  sent_count: number;
  delivered_count: number;
  read_count: number;
  failed_count: number;
  unknown_count?: number;
  skipped_optout_count: number;
  skipped_duplicate_count: number;
  skipped_invalid_count: number;
  est_cost_inr: number;
  actual_cost_inr: number;
  status: 'running' | 'paused' | 'completed' | 'cancelled';
  created_at: string;
}

export interface MessagingFunnelCounts {
  outboundTotal: number;
  sent: number;
  delivered: number;
  read: number;
  failed: number;
  inboundTotal: number;
  autoReplied: number;
  optedOut: number;
}

export interface HomeAnalytics {
  currencySymbol: string;
  todaySpendInr: number;
  dailyBudgetInr: number;
  messagesToday: {
    total: number;
    sent: number;
    delivered: number;
    read: number;
    failed: number;
  };
  unreadReplies: number;
  unreadThreads: number;
  freeServiceQuota: {
    limit: number;
    used: number;
    remaining: number;
  };
  categoryBreakdown: Array<{
    category: RateCategory;
    spend: number;
    count: number;
  }>;
  recentCampaigns: CampaignRow[];
  activeContacts: number;
  funnel: {
    today: MessagingFunnelCounts;
    allTime: MessagingFunnelCounts;
  };
}

export interface BootstrapData {
  appMode: 'setup' | 'live';
  hasMetaCredentials: boolean;
  businessName: string;
  currencySymbol: string;
  dailyBudgetInr: number;
  budgetEnforcement: 'warn' | 'block';
  pinEnabled: boolean;
  adminUnlocked: boolean;
  metaPhoneNumberId: string;
  webhookUrl: string;
  rateCard: RateCardRow[];
  analytics: HomeAnalytics;
}

export interface ContactRow {
  id: number;
  phone: string;
  name: string;
  tags: string;
  is_blocked: number;
  unread_count: number;
  last_customer_msg_at: string | null;
  ai_paused_until: string | null;
  created_at: string;
  last_message?: string | null;
  last_message_at?: string | null;
  last_message_direction?: string | null;
}

export interface MessageRow {
  id: number;
  contact_phone: string;
  direction: 'inbound' | 'outbound';
  body: string;
  category: string;
  cost_inr: number;
  meta_msg_id: string;
  status: 'queued' | 'sent' | 'delivered' | 'read' | 'failed';
  error_reason: string;
  template_id: number | null;
  sender_type: string;
  created_at: string;
}

export interface TemplateVariableItem {
  index: number;
  label: string;
  sample: string;
}

export interface TemplateRow {
  id: number;
  name: string;
  display_name: string;
  display_text: string;
  meta_body: string;
  variable_map: TemplateVariableItem[];
  category: 'marketing' | 'utility' | 'authentication';
  language: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  rejection_reason: string;
  meta_template_id: string;
  updated_at: string;
  effective_rate: number;
  base_rate: number;
  gst_percent: number;
}

export interface AutoRuleRow {
  id: number;
  keyword: string;
  match_type: 'contains' | 'equals';
  reply_text: string;
  is_active: number;
}

export interface QuickReplyRow {
  id: number;
  title: string;
  body: string;
}
