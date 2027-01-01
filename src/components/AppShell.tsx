import {
  LayoutDashboard,
  MessageSquare,
  Send,
  FileText,
  Users,
  Bot,
  Settings,
  Menu,
  X,
  Lock,
} from 'lucide-react';
import type { AppTab, BootstrapData } from '../types';
import { ToastStack, type ToastMessage } from './Toast';
import { HomeView } from './HomeView';
import { InboxView } from './InboxView';
import { TemplatesView } from './TemplatesView';
import { BroadcastView } from './BroadcastView';
import { ContactsView } from './ContactsView';
import { AutomationView } from './AutomationView';
import { SettingsView } from './SettingsView';

export const NAV_ITEMS: Array<{ id: AppTab; label: string; icon: typeof LayoutDashboard }> = [
  { id: 'home', label: 'Home', icon: LayoutDashboard },
  { id: 'inbox', label: 'Inbox', icon: MessageSquare },
  { id: 'broadcast', label: 'Broadcast', icon: Send },
  { id: 'templates', label: 'Templates', icon: FileText },
  { id: 'contacts', label: 'Contacts', icon: Users },
  { id: 'automation', label: 'Automation', icon: Bot },
  { id: 'settings', label: 'Settings', icon: Settings },
];

export const TAB_TITLES: Record<AppTab, string> = {
  home: 'Home Overview',
  inbox: 'Live Inbox',
  broadcast: 'Bulk Broadcast',
  templates: 'Message Templates',
  contacts: 'Contacts',
  automation: 'Automation & AI',
  settings: 'Settings',
};

interface ToastProps {
  toasts: ToastMessage[];
  dismissToast: (id: number) => void;
}

export function LockScreen({
  pinInput,
  pinError,
  pinBusy,
  onChangePin,
  onSubmit,
  toasts,
  dismissToast,
}: ToastProps & {
  pinInput: string;
  pinError: string;
  pinBusy: boolean;
  onChangePin: (value: string) => void;
  onSubmit: (e: React.FormEvent) => void;
}) {
  return (
    <>
      <div className="min-h-screen bg-[#0B141A] flex items-center justify-center px-4">
        <form
          onSubmit={onSubmit}
          className="w-full max-w-sm bg-[#111B21] border border-[#233138] rounded-xl p-7 space-y-5"
        >
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-lg bg-[#00A884]/15 text-[#00C49A] flex items-center justify-center">
              <Lock className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-base font-semibold text-[#E9EDEF]">DeskWA is locked</h1>
              <p className="text-xs text-[#8696A0]">
                Enter your Admin PIN to unlock the dashboard.
              </p>
            </div>
          </div>
          <div>
            <label className="block text-xs text-[#8696A0] mb-1.5">Admin PIN</label>
            <input
              type="password"
              autoFocus
              inputMode="numeric"
              value={pinInput}
              onChange={(e) => onChangePin(e.target.value)}
              placeholder="••••"
              className="w-full px-3 py-2.5 rounded-lg bg-[#0B141A] border border-[#2F4048] text-sm text-[#E9EDEF] tracking-widest focus:outline-none focus:border-[#00A884]"
            />
          </div>
          {pinError && <p className="text-xs text-[#E05252]">{pinError}</p>}
          <button
            type="submit"
            disabled={pinBusy || !pinInput.trim()}
            className="w-full py-2.5 rounded-lg bg-[#00A884] hover:bg-[#00C49A] text-sm font-semibold text-[#0B141A] cursor-pointer disabled:opacity-60"
          >
            {pinBusy ? 'Unlocking...' : 'Unlock Dashboard'}
          </button>
        </form>
      </div>
      <ToastStack toasts={toasts} onDismiss={dismissToast} />
    </>
  );
}

export function AppSidebar({
  bootstrap,
  activeTab,
  onSelectTab,
  onClose,
  onQuickLock,
}: {
  bootstrap: BootstrapData;
  activeTab: AppTab;
  onSelectTab: (tab: AppTab) => void;
  onClose: () => void;
  onQuickLock: () => void;
}) {
  const unreadCount = bootstrap.analytics.unreadReplies || 0;
  return (
    <div className="flex flex-col h-full bg-[#111B21] border-r border-[#233138]">
      {/* Brand */}
      <div className="h-[60px] px-5 flex items-center justify-between border-b border-[#233138] shrink-0">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-[#00A884] flex items-center justify-center text-[#0B141A] shrink-0">
            <MessageSquare className="w-4 h-4" />
          </div>
          <span className="font-display font-bold text-lg tracking-tight text-[#E9EDEF] whitespace-nowrap">
            DeskWA
          </span>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="lg:hidden text-[#8696A0] hover:text-[#E9EDEF] cursor-pointer"
          aria-label="Close navigation"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      {/* Nav Tabs */}
      <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto" aria-label="Main navigation">
        {NAV_ITEMS.map(({ id, label, icon: Icon }) => {
          const active = activeTab === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => onSelectTab(id)}
              className={`w-full flex items-center justify-between px-3 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                active
                  ? 'bg-[#202C33] text-[#00C49A]'
                  : 'text-[#8696A0] hover:text-[#E9EDEF] hover:bg-[#162228]'
              }`}
            >
              <span className="flex items-center gap-3">
                <Icon className="w-4 h-4 shrink-0" />
                <span>{label}</span>
              </span>
              {id === 'inbox' && unreadCount > 0 && (
                <span className="min-w-[20px] h-5 px-1.5 rounded-full bg-[#00A884] text-[#0B141A] text-[11px] font-semibold font-mono tabular-nums flex items-center justify-center">
                  {unreadCount}
                </span>
              )}
              {id === 'settings' && bootstrap.pinEnabled && !bootstrap.adminUnlocked && (
                <Lock className="w-3.5 h-3.5 text-[#667781]" />
              )}
            </button>
          );
        })}
      </nav>

      {/* Bottom workspace context */}
      <div className="p-4 border-t border-[#233138] space-y-2.5 shrink-0">
        <div className="min-w-0">
          <p className="text-xs font-medium text-[#E9EDEF] truncate">{bootstrap.businessName}</p>
          <p className="text-[11px] mt-0.5 text-[#00C49A]">
            {bootstrap.appMode === 'live' ? 'Live Meta Cloud API' : 'Setup Required'}
          </p>
        </div>

        {bootstrap.pinEnabled && bootstrap.adminUnlocked && (
          <button
            type="button"
            onClick={onQuickLock}
            className="w-full py-1.5 px-3 rounded-lg bg-[#162228] hover:bg-[#202C33] border border-[#233138] text-xs text-[#8696A0] hover:text-[#E9EDEF] flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <Lock className="w-3 h-3" />
            <span>Lock Settings</span>
          </button>
        )}
      </div>
    </div>
  );
}

export function AppHeader({
  activeTab,
  onOpenMenu,
  onSelectTab,
}: {
  activeTab: AppTab;
  onOpenMenu: () => void;
  onSelectTab: (tab: AppTab) => void;
}) {
  return (
    <header className="h-[60px] px-4 lg:px-7 bg-[#111B21]/90 backdrop-blur border-b border-[#233138] flex items-center justify-between gap-4 sticky top-0 z-30 shrink-0">
      <div className="flex items-center gap-3 min-w-0">
        <button
          type="button"
          onClick={onOpenMenu}
          className="lg:hidden p-1.5 rounded-lg text-[#8696A0] hover:text-[#E9EDEF] hover:bg-[#202C33] cursor-pointer"
          aria-label="Open navigation"
        >
          <Menu className="w-5 h-5" />
        </button>
        <h1 className="text-base font-semibold text-[#E9EDEF] truncate">
          {TAB_TITLES[activeTab]}
        </h1>
      </div>

      <div className="shrink-0">
        {activeTab === 'home' && (
          <button
            type="button"
            onClick={() => onSelectTab('broadcast')}
            className="px-4 py-2 rounded-lg bg-[#00A884] hover:bg-[#00C49A] text-xs font-semibold text-[#0B141A] whitespace-nowrap cursor-pointer"
          >
            New Broadcast
          </button>
        )}

        {activeTab === 'templates' && (
          <button
            type="button"
            onClick={() => onSelectTab('broadcast')}
            className="px-3.5 py-2 rounded-lg bg-[#202C33] hover:bg-[#26343C] border border-[#2F4048] text-xs font-medium text-[#E9EDEF] whitespace-nowrap cursor-pointer"
          >
            Use in Broadcast
          </button>
        )}
      </div>
    </header>
  );
}

export function ActiveTabContent({
  bootstrap,
  activeTab,
  notify,
  loadBootstrap,
  onSelectTab,
}: {
  bootstrap: BootstrapData;
  activeTab: AppTab;
  notify: (text: string, type?: 'success' | 'error' | 'info') => void;
  loadBootstrap: () => Promise<void>;
  onSelectTab: (tab: AppTab) => void;
}) {
  return (
    <main className="flex-1 p-4 lg:p-7 max-w-[1440px] w-full mx-auto">
      {activeTab === 'home' && (
        <HomeView analytics={bootstrap.analytics} onNavigate={onSelectTab} />
      )}
      {activeTab === 'inbox' && (
        <InboxView
          currencySymbol={bootstrap.currencySymbol}
          notify={notify}
          onUnreadChange={() => void loadBootstrap()}
        />
      )}
      {activeTab === 'broadcast' && (
        <BroadcastView
          currencySymbol={bootstrap.currencySymbol}
          notify={notify}
          onRefreshBootstrap={() => void loadBootstrap()}
        />
      )}
      {activeTab === 'templates' && (
        <TemplatesView
          rateCard={bootstrap.rateCard}
          currencySymbol={bootstrap.currencySymbol}
          businessName={bootstrap.businessName}
          notify={notify}
        />
      )}
      {activeTab === 'contacts' && <ContactsView notify={notify} />}
      {activeTab === 'automation' && <AutomationView notify={notify} />}
      {activeTab === 'settings' && (
        <SettingsView
          pinEnabled={bootstrap.pinEnabled}
          adminUnlocked={bootstrap.adminUnlocked}
          onAuthChange={loadBootstrap}
          notify={notify}
        />
      )}
    </main>
  );
}
