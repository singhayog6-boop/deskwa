import Database from 'better-sqlite3';
import fs from 'fs';
import path from 'path';

// Allow tests to use an isolated temporary database directory
const dataDir = process.env.DESKWA_DATA_DIR
  ? path.resolve(process.env.DESKWA_DATA_DIR)
  : path.resolve(process.cwd(), 'data');
if (!fs.existsSync(dataDir)) {
  fs.mkdirSync(dataDir, { recursive: true });
}

const dbPath = path.join(dataDir, 'app.db');
export const db = new Database(dbPath);

db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

// Initialize schema
db.exec(`
  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL DEFAULT ''
  );

  CREATE TABLE IF NOT EXISTS rate_card (
    category TEXT PRIMARY KEY,
    base_rate REAL NOT NULL,
    gst_percent REAL NOT NULL,
    monthly_free_quota INTEGER NOT NULL DEFAULT 0,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS contacts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    phone TEXT UNIQUE NOT NULL,
    name TEXT NOT NULL DEFAULT '',
    tags TEXT NOT NULL DEFAULT '',
    is_blocked INTEGER NOT NULL DEFAULT 0,
    unread_count INTEGER NOT NULL DEFAULT 0,
    last_customer_msg_at DATETIME,
    ai_paused_until DATETIME,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS templates (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT UNIQUE NOT NULL,
    display_name TEXT NOT NULL DEFAULT '',
    display_text TEXT NOT NULL,
    meta_body TEXT NOT NULL,
    variable_map TEXT NOT NULL DEFAULT '[]',
    category TEXT NOT NULL DEFAULT 'utility',
    language TEXT NOT NULL DEFAULT 'en_US',
    status TEXT NOT NULL DEFAULT 'PENDING',
    rejection_reason TEXT NOT NULL DEFAULT '',
    meta_template_id TEXT NOT NULL DEFAULT '',
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    contact_phone TEXT NOT NULL,
    direction TEXT NOT NULL,
    body TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'service',
    cost_inr REAL NOT NULL DEFAULT 0,
    meta_msg_id TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'sent',
    error_reason TEXT NOT NULL DEFAULT '',
    template_id INTEGER,
    sender_type TEXT NOT NULL DEFAULT 'human',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS campaigns (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    template_id INTEGER,
    template_name TEXT NOT NULL DEFAULT '',
    template_category TEXT NOT NULL DEFAULT '',
    total_count INTEGER NOT NULL DEFAULT 0,
    sent_count INTEGER NOT NULL DEFAULT 0,
    delivered_count INTEGER NOT NULL DEFAULT 0,
    read_count INTEGER NOT NULL DEFAULT 0,
    failed_count INTEGER NOT NULL DEFAULT 0,
    skipped_optout_count INTEGER NOT NULL DEFAULT 0,
    skipped_duplicate_count INTEGER NOT NULL DEFAULT 0,
    skipped_invalid_count INTEGER NOT NULL DEFAULT 0,
    est_cost_inr REAL NOT NULL DEFAULT 0,
    actual_cost_inr REAL NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'running',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (template_id) REFERENCES templates(id) ON DELETE SET NULL
  );

  CREATE TABLE IF NOT EXISTS campaign_recipients (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    campaign_id INTEGER NOT NULL,
    phone TEXT NOT NULL,
    name TEXT NOT NULL DEFAULT '',
    variables_json TEXT NOT NULL DEFAULT '[]',
    status TEXT NOT NULL DEFAULT 'pending',
    meta_msg_id TEXT NOT NULL DEFAULT '',
    error_reason TEXT NOT NULL DEFAULT '',
    cost_inr REAL NOT NULL DEFAULT 0,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (campaign_id) REFERENCES campaigns(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS auto_rules (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    keyword TEXT NOT NULL,
    match_type TEXT NOT NULL DEFAULT 'contains',
    reply_text TEXT NOT NULL,
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS quick_replies (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    body TEXT NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE INDEX IF NOT EXISTS idx_messages_phone ON messages(contact_phone);
  CREATE INDEX IF NOT EXISTS idx_messages_created ON messages(created_at);
  CREATE INDEX IF NOT EXISTS idx_recipients_campaign ON campaign_recipients(campaign_id);
`);

// Allow multiple language versions of the same template name. Back up the
// database before rebuilding the templates table.
const templatesTable = db
  .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'templates'")
  .get() as { sql?: string } | undefined;
if (templatesTable?.sql && /name TEXT UNIQUE/.test(templatesTable.sql)) {
  const backup = `${dbPath}.backup-${Date.now()}`;
  db.exec(`VACUUM INTO '${backup.replace(/'/g, "''")}'`);
  db.pragma('foreign_keys = OFF');
  db.exec(`
    CREATE TABLE templates_new (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      display_name TEXT NOT NULL DEFAULT '',
      display_text TEXT NOT NULL,
      meta_body TEXT NOT NULL,
      variable_map TEXT NOT NULL DEFAULT '[]',
      category TEXT NOT NULL DEFAULT 'utility',
      language TEXT NOT NULL DEFAULT 'en_US',
      status TEXT NOT NULL DEFAULT 'PENDING',
      rejection_reason TEXT NOT NULL DEFAULT '',
      meta_template_id TEXT NOT NULL DEFAULT '',
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(name, language)
    );
    INSERT INTO templates_new SELECT * FROM templates;
    DROP TABLE templates;
    ALTER TABLE templates_new RENAME TO templates;
  `);
  db.pragma('foreign_keys = ON');
}

// Migrate existing databases created before template-history preservation
const campaignCols = db.prepare('PRAGMA table_info(campaigns)').all() as Array<{ name: string }>;
if (!campaignCols.some((c) => c.name === 'template_name')) {
  db.pragma('foreign_keys = OFF');
  db.exec(`
    CREATE TABLE campaigns_new (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      template_id INTEGER,
      template_name TEXT NOT NULL DEFAULT '',
      template_category TEXT NOT NULL DEFAULT '',
      total_count INTEGER NOT NULL DEFAULT 0,
      sent_count INTEGER NOT NULL DEFAULT 0,
      delivered_count INTEGER NOT NULL DEFAULT 0,
      read_count INTEGER NOT NULL DEFAULT 0,
      failed_count INTEGER NOT NULL DEFAULT 0,
      skipped_optout_count INTEGER NOT NULL DEFAULT 0,
      skipped_duplicate_count INTEGER NOT NULL DEFAULT 0,
      skipped_invalid_count INTEGER NOT NULL DEFAULT 0,
      est_cost_inr REAL NOT NULL DEFAULT 0,
      actual_cost_inr REAL NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'running',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (template_id) REFERENCES templates(id) ON DELETE SET NULL
    );
    INSERT INTO campaigns_new (id, name, template_id, total_count, sent_count, delivered_count,
      read_count, failed_count, skipped_optout_count, skipped_duplicate_count, skipped_invalid_count,
      est_cost_inr, actual_cost_inr, status, created_at)
    SELECT id, name, template_id, total_count, sent_count, delivered_count,
      read_count, failed_count, skipped_optout_count, skipped_duplicate_count, skipped_invalid_count,
      est_cost_inr, actual_cost_inr, status, created_at FROM campaigns;
    DROP TABLE campaigns;
    ALTER TABLE campaigns_new RENAME TO campaigns;
  `);
  db.pragma('foreign_keys = ON');
}

// Deduplicate any previously saved duplicate webhook message IDs, then enforce uniqueness
db.exec(`
  DELETE FROM messages WHERE id NOT IN (
    SELECT MIN(id) FROM messages WHERE meta_msg_id != '' GROUP BY meta_msg_id
  ) AND meta_msg_id != '';
  CREATE UNIQUE INDEX IF NOT EXISTS idx_messages_meta_msg_id
    ON messages(meta_msg_id) WHERE meta_msg_id != '';
`);

// Seed default settings (only insert if missing so UI changes always persist)
const defaultSettings: Record<string, string> = {
  business_name: 'My Business',
  meta_phone_number_id: '',
  meta_waba_id: '',
  meta_access_token: '',
  meta_app_secret: '',
  meta_verify_token: '',
  meta_api_version: 'v27.0',
  app_mode: 'setup', // 'setup' | 'live'
  admin_pin_hash: '',
  admin_pin_salt: '',
  ai_enabled: '0',
  ai_provider: 'gemini', // 'gemini' | 'groq' | 'openrouter'
  ai_api_key: '',
  ai_system_prompt:
    'You are a polite, concise WhatsApp business assistant. Answer customer questions about products, timings, delivery, and order status using clear, friendly language in under 3 sentences. If unsure, offer to connect them with a team member.',
  business_hours_only: '0',
  business_hours_start: '09:00',
  business_hours_end: '20:00',
  opt_out_reply:
    'You have been unsubscribed from future promotional updates. Reply START anytime if you would like to hear from us again.',
  daily_budget_inr: '500',
  budget_enforcement: 'block', // 'warn' | 'block'
  currency_symbol: '₹',
};

const insertSettingStmt = db.prepare(
  'INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)'
);
for (const [key, value] of Object.entries(defaultSettings)) {
  insertSettingStmt.run(key, value);
}

// Upgrade deprecated Graph API versions saved in existing installations
db.prepare(
  "UPDATE settings SET value = 'v27.0' WHERE key = 'meta_api_version' AND value IN ('v21.0', 'v20.0', 'v19.0')"
).run();

// Seed default India rate card rows (exact values from specification)
const defaultRates = [
  { category: 'marketing', base_rate: 0.8631, gst_percent: 18, monthly_free_quota: 0 },
  { category: 'utility', base_rate: 0.115, gst_percent: 18, monthly_free_quota: 0 },
  { category: 'authentication', base_rate: 0.115, gst_percent: 18, monthly_free_quota: 0 },
  { category: 'service', base_rate: 0.115, gst_percent: 18, monthly_free_quota: 1000 },
];

const insertRateStmt = db.prepare(
  'INSERT OR IGNORE INTO rate_card (category, base_rate, gst_percent, monthly_free_quota) VALUES (?, ?, ?, ?)'
);
for (const row of defaultRates) {
  insertRateStmt.run(row.category, row.base_rate, row.gst_percent, row.monthly_free_quota);
}

// Helper functions
export function getSetting(key: string): string {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as
    | { value: string }
    | undefined;
  return row ? row.value : '';
}

export function setSetting(key: string, value: string): void {
  db.prepare(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
  ).run(key, value);
}

// Allows tests to release SQLite handles before removing a temporary data dir
export function closeDb(): void {
  db.close();
}

export function getAllSettings(): Record<string, string> {
  const rows = db.prepare('SELECT key, value FROM settings').all() as Array<{
    key: string;
    value: string;
  }>;
  const map: Record<string, string> = {};
  for (const r of rows) {
    map[r.key] = r.value;
  }
  return map;
}

export function clearBusinessData(): void {
  const tx = db.transaction(() => {
    db.exec(`
      DELETE FROM campaign_recipients;
      DELETE FROM campaigns;
      DELETE FROM messages;
      DELETE FROM contacts;
      DELETE FROM templates;
      DELETE FROM auto_rules;
      DELETE FROM quick_replies;
    `);
  });
  tx();
}
