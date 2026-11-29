import { useCallback, useEffect, useState, type ReactNode } from 'react';
import {
  Activity,
  Bell,
  BookOpenCheck,
  Briefcase,
  CandlestickChart,
  Cloud,
  Download,
  LayoutDashboard,
  Radar,
  Search,
  Settings,
  ShieldCheck,
  Smartphone,
  Waves,
} from 'lucide-react';
import type { NavTabId } from '../../types';
import { usePwaInstall } from '../../hooks/usePwaInstall';
import { useAppStore } from '../../store/useAppStore';
import { useSettingsStore } from '../../store/useSettingsStore';
import { useTradingStore } from '../../store/useTradingStore';
import { formatPercent, formatPrice } from '../../utils/format';
import { WsStatusBadge } from './WsStatusBadge';
import { QuickSearchModal } from '../modals/QuickSearchModal';
import { ToastContainer } from '../ui/ToastContainer';

interface NavItemConfig {
  id: NavTabId;
  label: string;
  mobileLabel: string;
  Icon: typeof LayoutDashboard;
}

const NAV_ITEMS: NavItemConfig[] = [
  { id: 'dashboard', label: 'Dashboard', mobileLabel: 'Market', Icon: LayoutDashboard },
  { id: 'screener', label: 'Screener', mobileLabel: 'Screen', Icon: Radar },
  { id: 'analysis', label: 'Analisa Coin', mobileLabel: 'Analisa', Icon: CandlestickChart },
  { id: 'setup', label: 'Setup & Risk', mobileLabel: 'Setup', Icon: ShieldCheck },
  { id: 'whale', label: 'Whale Activity', mobileLabel: 'Whale', Icon: Waves },
  { id: 'portfolio', label: 'Portofolio Spot', mobileLabel: 'Porto', Icon: Briefcase },
];

interface AppShellProps {
  children: ReactNode;
}

export function AppShell({ children }: AppShellProps) {
  const [quickSearchOpen, setQuickSearchOpen] = useState(false);
  const closeQuickSearch = useCallback(() => setQuickSearchOpen(false), []);

  const activeTab = useAppStore((s) => s.activeTab);
  const setActiveTab = useAppStore((s) => s.setActiveTab);
  const wsStatus = useAppStore((s) => s.wsStatus);
  const marketSource = useAppStore((s) => s.marketSource);
  const btcCoin = useAppStore((s) => s.coinsMap.BTCUSDT);
  const scannerRunning = useAppStore((s) => s.scannerRunning);
  const cloudSyncBusy = useAppStore((s) => s.cloudSyncBusy);
  const openPriceAlertsModal = useAppStore((s) => s.openPriceAlertsModal);
  const openSettingsModal = useAppStore((s) => s.openSettingsModal);
  const openAnalysis = useAppStore((s) => s.openAnalysis);
  const pushToast = useAppStore((s) => s.pushToast);

  const { canPromptInstall, promptInstall } = usePwaInstall();

  const scannerEnabled = useTradingStore((s) => s.scannerConfig.enabled);
  const activeSetupCount = useTradingStore(
    (s) =>
      s.futuresSetups.filter((f) => f.status === 'Running' || f.status === 'Waiting').length +
      s.spotSetups.filter((sp) => sp.status === 'Running' || sp.status === 'Waiting').length,
  );
  const beginnerMode = useSettingsStore((s) => s.beginnerMode);
  const toggleBeginnerMode = useSettingsStore((s) => s.toggleBeginnerMode);
  const activeAlertsCount = useSettingsStore(
    (s) => s.priceAlerts.filter((a) => a.active && !a.triggered).length,
  );
  const cloudSyncActive = useSettingsStore((s) =>
    Boolean(s.cloudSyncConfig.githubToken.trim() && s.cloudSyncConfig.gistId.trim()),
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setQuickSearchOpen((v) => !v);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const btcPositive = (btcCoin?.priceChangePercent24h ?? 0) >= 0;
  const wsDotClass =
    wsStatus === 'connected'
      ? 'bg-[#00C087]'
      : wsStatus === 'connecting' || wsStatus === 'reconnecting'
        ? 'bg-[#F0B90B] animate-pulse'
        : 'bg-[#F6465D]';

  const handleQuickInstall = async () => {
    const res = await promptInstall();
    if (res === 'accepted') {
      pushToast('Aplikasi Terpasang', 'CryptoPulse Terminal telah terpasang di perangkat Anda.', 'success');
    }
  };

  return (
    <div className="min-h-screen w-full overflow-x-hidden bg-[#0B0E11] text-[#EAECEF]">
      {/* Desktop Fixed Left Sidebar (>= 1024px) */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-[260px] flex-col border-r border-white/[0.07] bg-[#11151B] lg:flex">
        {/* Brand Header */}
        <div className="flex items-center gap-3 border-b border-white/[0.06] px-5 py-4">
          <div className="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-white/[0.08] bg-[#0B0E11] shadow-inner">
            <Activity className="h-4.5 w-4.5 text-[#F0B90B]" />
            <span
              title={`Stream: ${wsStatus}`}
              className={`absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border-2 border-[#11151B] ${wsDotClass}`}
            />
          </div>
          <div className="min-w-0">
            <p className="truncate text-[15px] font-bold tracking-tight text-[#EAECEF]">
              CryptoPulse
            </p>
            <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-[#848E9C]">
              Trading Terminal
            </p>
          </div>
        </div>

        {/* Quick Command Search Bar (Ctrl+K) */}
        <button
          id="btn-desktop-quick-search"
          type="button"
          onClick={() => setQuickSearchOpen(true)}
          className="mx-3 mt-3 flex min-h-[38px] items-center justify-between rounded-xl border border-white/[0.08] bg-[#0B0E11]/90 px-3 text-xs text-[#8B949E] transition hover:border-[#F0B90B]/40 hover:text-[#EAECEF]"
        >
          <span className="flex items-center gap-2">
            <Search className="h-3.5 w-3.5 text-[#F0B90B]" />
            <span>Cari koin cepat...</span>
          </span>
          <kbd className="font-mono rounded border border-white/[0.1] bg-[#161B22] px-1.5 py-0.5 text-[10px] font-semibold text-[#8B949E]">
            ⌘K
          </kbd>
        </button>

        {/* Live BTC Mini Strip inside Sidebar */}
        {btcCoin && (
          <button
            type="button"
            onClick={() => openAnalysis('BTCUSDT')}
            className="mx-3 mt-2.5 flex items-center justify-between rounded-xl border border-white/[0.07] bg-[#0B0E11]/90 px-3.5 py-2.5 text-left transition hover:border-[#F0B90B]/40 active:scale-[0.99]"
          >
            <div>
              <span className="text-[10px] font-semibold uppercase tracking-wider text-[#848E9C]">
                BTC / USDT
              </span>
              {marketSource === 'loading' ? (
                <div className="mt-1 h-4 w-20 animate-pulse rounded bg-[#1C2128]" />
              ) : (
                <p className="font-mono tabular-nums mt-0.5 text-sm font-bold text-[#EAECEF]">
                  {formatPrice(btcCoin.price)}
                </p>
              )}
            </div>
            {marketSource === 'loading' ? (
              <div className="h-5 w-12 animate-pulse rounded bg-[#1C2128]" />
            ) : (
              <span
                className={`font-mono tabular-nums rounded-md px-2 py-0.5 text-[11px] font-semibold ${
                  btcPositive
                    ? 'bg-[#00C087]/15 text-[#00C087]'
                    : 'bg-[#F6465D]/15 text-[#F6465D]'
                }`}
              >
                {formatPercent(btcCoin.priceChangePercent24h)}
              </span>
            )}
          </button>
        )}

        {/* 6 Main Navigation Items */}
        <nav aria-label="Menu Utama" className="cp-scrollbar flex-1 overflow-y-auto px-3 py-4">
          <p className="mb-2 px-3 text-[10px] font-semibold uppercase tracking-[0.14em] text-[#5E6673]">
            Workspace
          </p>
          <div className="space-y-1">
            {NAV_ITEMS.map(({ id, label, Icon }) => {
              const isActive = activeTab === id;
              return (
                <button
                  key={id}
                  id={`nav-desktop-${id}`}
                  type="button"
                  onClick={() => setActiveTab(id)}
                  className={`group relative flex min-h-[42px] w-full items-center gap-3 rounded-xl px-3.5 text-[13px] font-medium transition ${
                    isActive
                      ? 'bg-[#F0B90B]/12 text-[#F0B90B] font-semibold'
                      : 'text-[#8B949E] hover:bg-white/[0.04] hover:text-[#EAECEF]'
                  }`}
                >
                  {isActive && (
                    <span className="absolute left-0 top-1/2 h-5 w-[3px] -translate-y-1/2 rounded-r-full bg-[#F0B90B]" />
                  )}
                  <Icon
                    className={`h-[17px] w-[17px] shrink-0 transition ${
                      isActive ? 'text-[#F0B90B]' : 'text-[#848E9C] group-hover:text-[#EAECEF]'
                    }`}
                  />
                  <span className="truncate">{label}</span>
                  {id === 'screener' && (scannerEnabled || scannerRunning) && (
                    <span className="ml-auto inline-flex items-center gap-1 rounded-full bg-[#00C087]/15 px-1.5 py-0.5 text-[10px] font-semibold text-[#00C087]">
                      <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#00C087]" />
                      {scannerRunning ? 'Scan' : 'ON'}
                    </span>
                  )}
                  {id === 'setup' && activeSetupCount > 0 && (
                    <span className="font-mono tabular-nums ml-auto rounded-full bg-[#F0B90B]/15 px-1.5 py-0.5 text-[10px] font-bold text-[#F0B90B]">
                      {activeSetupCount}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </nav>

        {/* Shortcuts: Compact 2x2 Utility Grid + Live Stream Status */}
        <div className="space-y-2 border-t border-white/[0.06] bg-[#0E1217]/60 p-3">
          <div className="grid grid-cols-2 gap-1.5">
            <button
              id="btn-desktop-alerts"
              type="button"
              onClick={() => openPriceAlertsModal()}
              className="flex min-h-[38px] items-center justify-between rounded-xl border border-white/[0.07] bg-[#161B22] px-2.5 text-[11px] font-medium text-[#EAECEF] transition hover:border-[#F0B90B]/40"
            >
              <span className="flex items-center gap-1.5 truncate">
                <Bell className="h-3.5 w-3.5 shrink-0 text-[#F0B90B]" />
                <span>Alerts</span>
              </span>
              <span className="font-mono tabular-nums text-[10px] font-bold text-[#F0B90B]">
                {activeAlertsCount}
              </span>
            </button>

            <button
              id="btn-desktop-sync"
              type="button"
              onClick={() => openSettingsModal('SYNC')}
              className="flex min-h-[38px] items-center justify-between rounded-xl border border-white/[0.07] bg-[#161B22] px-2.5 text-[11px] font-medium text-[#EAECEF] transition hover:border-[#00C087]/50"
            >
              <span className="flex items-center gap-1.5 truncate">
                {cloudSyncActive ? (
                  <Cloud
                    className={`h-3.5 w-3.5 shrink-0 text-[#00C087] ${cloudSyncBusy ? 'animate-pulse' : ''}`}
                  />
                ) : (
                  <Smartphone className="h-3.5 w-3.5 shrink-0 text-[#F0B90B]" />
                )}
                <span>Sync</span>
              </span>
              <span
                className={`text-[9px] font-bold ${
                  cloudSyncActive ? 'text-[#00C087]' : 'text-[#848E9C]'
                }`}
              >
                {cloudSyncBusy ? '...' : cloudSyncActive ? 'ON' : 'PWA'}
              </span>
            </button>

            <button
              id="btn-desktop-beginner-mode"
              type="button"
              onClick={toggleBeginnerMode}
              className={`flex min-h-[38px] items-center justify-between rounded-xl border px-2.5 text-[11px] font-medium transition ${
                beginnerMode
                  ? 'border-[#38BDF8]/40 bg-[#38BDF8]/12 text-[#38BDF8]'
                  : 'border-white/[0.07] bg-[#161B22] text-[#8B949E] hover:text-[#EAECEF]'
              }`}
            >
              <span className="flex items-center gap-1.5 truncate">
                <BookOpenCheck className="h-3.5 w-3.5 shrink-0" />
                <span>Panduan</span>
              </span>
              <span className="text-[9px] font-bold">{beginnerMode ? 'ON' : 'OFF'}</span>
            </button>

            <button
              id="btn-desktop-settings"
              type="button"
              onClick={() => openSettingsModal('TELEGRAM')}
              className="flex min-h-[38px] items-center gap-1.5 rounded-xl border border-white/[0.07] bg-[#161B22] px-2.5 text-[11px] font-medium text-[#EAECEF] transition hover:border-[#F0B90B]/40"
            >
              <Settings className="h-3.5 w-3.5 shrink-0 text-[#8B949E]" />
              <span className="truncate">Settings</span>
            </button>
          </div>

          <WsStatusBadge status={wsStatus} />
        </div>
      </aside>

      {/* Mobile Sticky Top Header (< 1024px) — Clean, Breathable, Zero Crowding */}
      <header className="safe-area-pt cp-glass sticky top-0 z-30 flex items-center justify-between gap-2 border-b border-white/[0.07] px-3 py-2 lg:hidden">
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-white/[0.08] bg-[#0B0E11]">
            <Activity className="h-4 w-4 text-[#F0B90B]" />
            <span
              className={`absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border-2 border-[#0D1117] ${wsDotClass}`}
            />
          </div>
          {btcCoin ? (
            <button
              type="button"
              onClick={() => openAnalysis('BTCUSDT')}
              className="flex min-h-[38px] min-w-0 flex-col justify-center text-left active:opacity-80"
            >
              <div className="flex items-center gap-1.5">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-[#8B949E]">
                  BTC
                </span>
                {marketSource !== 'loading' && (
                  <span
                    className={`font-mono tabular-nums rounded px-1 py-0.5 text-[10px] font-semibold leading-none ${
                      btcPositive
                        ? 'bg-[#00C087]/15 text-[#00C087]'
                        : 'bg-[#F6465D]/15 text-[#F6465D]'
                    }`}
                  >
                    {formatPercent(btcCoin.priceChangePercent24h)}
                  </span>
                )}
              </div>
              {marketSource === 'loading' ? (
                <span className="mt-1 inline-block h-3.5 w-16 animate-pulse rounded bg-[#1C2128]" />
              ) : (
                <span className="font-mono tabular-nums truncate text-[13px] font-bold tracking-tight text-[#EAECEF]">
                  {formatPrice(btcCoin.price)}
                </span>
              )}
            </button>
          ) : (
            <span className="text-sm font-bold tracking-tight text-[#EAECEF]">CryptoPulse</span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <button
            id="btn-mobile-quick-search"
            type="button"
            onClick={() => setQuickSearchOpen(true)}
            aria-label="Cari koin cepat"
            title="Cari koin cepat"
            className="flex h-9 w-9 items-center justify-center rounded-xl border border-white/[0.08] bg-[#161B22] text-[#F0B90B] transition active:scale-95"
          >
            <Search className="h-4 w-4" />
          </button>

          {canPromptInstall && (
            <button
              type="button"
              onClick={() => void handleQuickInstall()}
              aria-label="Install Aplikasi Mobile"
              title="Install Aplikasi Mobile"
              className="flex h-9 w-9 items-center justify-center rounded-xl border border-[#00C087]/40 bg-[#00C087]/15 text-[#00C087] active:scale-95"
            >
              <Download className="h-4 w-4" />
            </button>
          )}

          <button
            id="btn-mobile-sync"
            type="button"
            onClick={() => openSettingsModal('SYNC')}
            aria-label="Sync Mobile dan Cloud"
            title="Sync Web & Mobile"
            className={`relative flex h-9 w-9 items-center justify-center rounded-xl border transition active:scale-95 ${
              cloudSyncActive
                ? 'border-[#00C087]/40 bg-[#00C087]/12 text-[#00C087]'
                : 'border-white/[0.08] bg-[#161B22] text-[#EAECEF]'
            }`}
          >
            <Cloud className={`h-4 w-4 ${cloudSyncBusy ? 'animate-pulse' : ''}`} />
          </button>

          <button
            id="btn-mobile-alerts"
            type="button"
            onClick={() => openPriceAlertsModal()}
            aria-label="Price Alerts"
            className="relative flex h-9 w-9 items-center justify-center rounded-xl border border-white/[0.08] bg-[#161B22] text-[#EAECEF] transition active:scale-95"
          >
            <Bell className="h-4 w-4 text-[#F0B90B]" />
            {activeAlertsCount > 0 && (
              <span className="font-mono tabular-nums absolute -right-1 -top-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[#F0B90B] px-1 text-[9px] font-bold text-[#0B0E11] shadow">
                {activeAlertsCount}
              </span>
            )}
          </button>

          <button
            id="btn-mobile-settings"
            type="button"
            onClick={() => openSettingsModal('TELEGRAM')}
            aria-label="Settings dan Backup"
            className="flex h-9 w-9 items-center justify-center rounded-xl border border-white/[0.08] bg-[#161B22] text-[#8B949E] transition active:scale-95"
          >
            <Settings className="h-4 w-4" />
          </button>
        </div>
      </header>

      {/* Main Content Area */}
      <main className="min-w-0 max-w-full pb-24 lg:pb-10 lg:pl-[260px]">
        <div
          key={activeTab}
          className="cp-fade-in mx-auto w-full max-w-[1440px] px-3 py-3.5 sm:px-5 sm:py-5 lg:px-7 lg:py-6"
        >
          {children}
        </div>
      </main>

      {/* Mobile Fixed Bottom Navigation Bar — Native App Feel with Active Indicator */}
      <nav
        aria-label="Navigasi Bawah"
        className="safe-area-pb cp-glass fixed inset-x-0 bottom-0 z-30 border-t border-white/[0.08] lg:hidden"
      >
        <div className="grid grid-cols-6 px-1.5 py-1">
          {NAV_ITEMS.map(({ id, mobileLabel, Icon }) => {
            const isActive = activeTab === id;
            return (
              <button
                key={id}
                id={`nav-mobile-${id}`}
                type="button"
                onClick={() => setActiveTab(id)}
                className={`relative flex min-h-[50px] flex-col items-center justify-center gap-1 rounded-xl px-0.5 text-[10px] font-medium transition active:scale-95 ${
                  isActive
                    ? 'bg-[#F0B90B]/[0.08] text-[#F0B90B] font-semibold'
                    : 'text-[#8B949E]'
                }`}
              >
                {isActive && (
                  <span className="absolute top-0 left-1/2 h-[2px] w-6 -translate-x-1/2 rounded-full bg-[#F0B90B]" />
                )}
                <span className="relative">
                  <Icon className={`h-[18px] w-[18px] ${isActive ? 'text-[#F0B90B]' : ''}`} />
                  {id === 'screener' && (scannerEnabled || scannerRunning) && (
                    <span className="absolute -right-1 -top-1 h-2 w-2 animate-pulse rounded-full bg-[#00C087]" />
                  )}
                  {id === 'setup' && activeSetupCount > 0 && (
                    <span className="font-mono tabular-nums absolute -right-2 -top-1.5 flex h-3.5 min-w-[14px] items-center justify-center rounded-full bg-[#F0B90B] px-1 text-[8px] font-bold text-[#0B0E11]">
                      {activeSetupCount}
                    </span>
                  )}
                </span>
                <span className="max-w-full truncate leading-none">{mobileLabel}</span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* Global Quick Command Search (Ctrl+K / Mobile Search) */}
      <QuickSearchModal open={quickSearchOpen} onClose={closeQuickSearch} />

      {/* Internal Toast Queue */}
      <ToastContainer />
    </div>
  );
}
