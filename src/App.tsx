import { useState, useEffect, useCallback, useRef } from 'react';
import type { AppTab, BootstrapData } from './types';
import { apiFetch } from './lib/api';
import { SetupWizard } from './components/SetupWizard';
import { ToastStack, type ToastMessage } from './components/Toast';
import { LockScreen, AppSidebar, AppHeader, ActiveTabContent } from './components/AppShell';

export default function App() {
  const [bootstrap, setBootstrap] = useState<BootstrapData | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<AppTab>('home');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [pinInput, setPinInput] = useState('');
  const [pinError, setPinError] = useState('');
  const [pinBusy, setPinBusy] = useState(false);

  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const toastIdRef = useRef(1);

  const notify = useCallback((text: string, type: 'success' | 'error' | 'info' = 'info') => {
    const id = toastIdRef.current++;
    setToasts((prev) => [...prev.slice(-3), { id, type, text }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4200);
  }, []);

  const dismissToast = useCallback((id: number) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const lastNotifiedErrorRef = useRef('');
  const loadBootstrap = useCallback(async (opts?: { quiet?: boolean }) => {
    try {
      setLoadError(null);
      lastNotifiedErrorRef.current = '';
      const data = await apiFetch<BootstrapData>('/api/bootstrap');
      setBootstrap(data);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not load dashboard.';
      setLoadError(msg);
      // Avoid repeated error toasts from the background polling timer
      if (!opts?.quiet && lastNotifiedErrorRef.current !== msg) {
        lastNotifiedErrorRef.current = msg;
        notify(msg, 'error');
      }
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    void loadBootstrap();
  }, [loadBootstrap]);

  // Any protected API returning PIN_REQUIRED should bring back the unlock gate
  useEffect(() => {
    const onPinRequired = () => void loadBootstrap();
    window.addEventListener('deskwa:pin-required', onPinRequired);
    return () => window.removeEventListener('deskwa:pin-required', onPinRequired);
  }, [loadBootstrap]);

  // Lightweight background refresh for unread replies and today's spend
  useEffect(() => {
    if (!bootstrap || bootstrap.appMode === 'setup') return;
    const timer = setInterval(() => {
      void loadBootstrap({ quiet: true });
    }, 6000);
    return () => clearInterval(timer);
  }, [bootstrap?.appMode, loadBootstrap]);

  async function handleQuickLock() {
    try {
      await apiFetch('/api/auth/lock', { method: 'POST' });
    } catch (err) {
      // Clear local memory token regardless
      console.warn('[DeskWA] Lock request failed; continuing with local lock:', err);
    }
    await loadBootstrap();
    notify('Dashboard locked.', 'info');
  }

  function handleSelectTab(tab: AppTab) {
    setActiveTab(tab);
    setMobileMenuOpen(false);
  }

  async function handleUnlock(e: React.FormEvent) {
    e.preventDefault();
    if (!pinInput.trim()) return;
    setPinBusy(true);
    setPinError('');
    try {
      await apiFetch<{ unlocked: boolean }>('/api/auth/unlock', {
        method: 'POST',
        body: JSON.stringify({ pin: pinInput.trim() }),
      });
      setPinInput('');
      await loadBootstrap();
    } catch (err) {
      setPinError(err instanceof Error ? err.message : 'Could not unlock dashboard.');
    } finally {
      setPinBusy(false);
    }
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-[#0B141A] flex items-center justify-center text-sm text-[#8696A0]">
        Loading DeskWA...
      </div>
    );
  }

  if (!bootstrap) {
    return (
      <div className="min-h-screen bg-[#0B141A] flex flex-col items-center justify-center gap-3 px-4 text-center">
        <div className="text-sm text-[#E9EDEF]">Could not load DeskWA dashboard.</div>
        <div className="text-xs text-[#8696A0] max-w-md">
          {loadError || 'The backend API did not respond. DeskWA needs the Node backend (run RUN-DESKWA.bat and open http://localhost:3000).'}
        </div>
      </div>
    );
  }

  if (bootstrap.pinEnabled && !bootstrap.adminUnlocked) {
    return (
      <LockScreen
        pinInput={pinInput}
        pinError={pinError}
        pinBusy={pinBusy}
        onChangePin={setPinInput}
        onSubmit={handleUnlock}
        toasts={toasts}
        dismissToast={dismissToast}
      />
    );
  }

  if (bootstrap.appMode === 'setup') {
    return (
      <>
        <SetupWizard
          webhookUrl={bootstrap.webhookUrl}
          onComplete={async () => {
            await loadBootstrap();
            setActiveTab('home');
          }}
          notify={notify}
        />
        <ToastStack toasts={toasts} onDismiss={dismissToast} />
      </>
    );
  }

  const sidebar = (
    <AppSidebar
      bootstrap={bootstrap}
      activeTab={activeTab}
      onSelectTab={handleSelectTab}
      onClose={() => setMobileMenuOpen(false)}
      onQuickLock={() => void handleQuickLock()}
    />
  );

  return (
    <div className="min-h-screen bg-[#0B141A] text-[#E9EDEF] flex">
      <aside className="hidden lg:block w-[240px] shrink-0 h-screen sticky top-0">
        {sidebar}
      </aside>

      {mobileMenuOpen && (
        <div className="fixed inset-0 z-40 lg:hidden flex">
          <div className="w-[240px] h-full relative z-50">{sidebar}</div>
          <div
            className="flex-1 bg-black/60"
            onClick={() => setMobileMenuOpen(false)}
            aria-hidden="true"
          />
        </div>
      )}

      <div className="flex-1 min-w-0 flex flex-col">
        <AppHeader
          activeTab={activeTab}
          onOpenMenu={() => setMobileMenuOpen(true)}
          onSelectTab={handleSelectTab}
        />
        <ActiveTabContent
          bootstrap={bootstrap}
          activeTab={activeTab}
          notify={notify}
          loadBootstrap={loadBootstrap}
          onSelectTab={handleSelectTab}
        />
      </div>

      <ToastStack toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}
