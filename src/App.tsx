import { Suspense, lazy } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AppShell } from './components/layout/AppShell';
import { PriceAlertsModal } from './components/modals/PriceAlertsModal';
import { SettingsBackupModal } from './components/modals/SettingsBackupModal';
import { ConfirmModal } from './components/ui/ConfirmModal';
import { useGlobalAutoScanner } from './hooks/useAutoScanner';
import { useBinanceStream } from './hooks/useBinanceStream';
import { useCloudSync } from './hooks/useCloudSync';
import { usePriceAlertWatcher } from './hooks/usePriceAlertWatcher';
import { useWhaleSetupGuard } from './hooks/useWhaleSetupGuard';
import { useAppStore } from './store/useAppStore';
import { formatDateTime, formatUsd } from './utils/format';

// Route-level code splitting for faster mobile/PWA startup & smaller initial JS bundle
const DashboardPage = lazy(() =>
  import('./pages/DashboardPage').then((m) => ({ default: m.DashboardPage })),
);
const ScreenerPage = lazy(() =>
  import('./pages/ScreenerPage').then((m) => ({ default: m.ScreenerPage })),
);
const AnalysisPage = lazy(() =>
  import('./pages/AnalysisPage').then((m) => ({ default: m.AnalysisPage })),
);
const SetupRiskPage = lazy(() =>
  import('./pages/SetupRiskPage').then((m) => ({ default: m.SetupRiskPage })),
);
const WhaleActivityPage = lazy(() =>
  import('./pages/WhaleActivityPage').then((m) => ({ default: m.WhaleActivityPage })),
);
const PortfolioPage = lazy(() =>
  import('./pages/PortfolioPage').then((m) => ({ default: m.PortfolioPage })),
);

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: false,
      retry: 1,
    },
  },
});

function PageLoadingFallback() {
  return (
    <div className="space-y-4">
      <div className="h-14 animate-pulse rounded-2xl border border-[#2B3139] bg-[#161A1E]" />
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <div
            key={i}
            className="h-24 animate-pulse rounded-xl border border-[#2B3139] bg-[#161A1E]"
          />
        ))}
      </div>
      <div className="h-64 animate-pulse rounded-2xl border border-[#2B3139] bg-[#161A1E]" />
    </div>
  );
}

function TerminalApp() {
  useBinanceStream();
  usePriceAlertWatcher();
  useGlobalAutoScanner();
  useWhaleSetupGuard();
  const { incomingPrompt, confirmIncomingPrompt, cancelIncomingPrompt } = useCloudSync();

  const activeTab = useAppStore((s) => s.activeTab);

  return (
    <>
      <AppShell>
        <Suspense fallback={<PageLoadingFallback />}>
          {activeTab === 'dashboard' && <DashboardPage />}
          {activeTab === 'screener' && <ScreenerPage />}
          {activeTab === 'analysis' && <AnalysisPage />}
          {activeTab === 'setup' && <SetupRiskPage />}
          {activeTab === 'whale' && <WhaleActivityPage />}
          {activeTab === 'portfolio' && <PortfolioPage />}
        </Suspense>
      </AppShell>

      <PriceAlertsModal />
      <SettingsBackupModal />

      <ConfirmModal
        open={Boolean(incomingPrompt)}
        title={
          incomingPrompt?.kind === 'CLOUD_PAIR'
            ? 'Hubungkan Cloud Sync dari Perangkat Lain?'
            : 'Terapkan Data Sync dari Perangkat Lain?'
        }
        description={
          incomingPrompt?.kind === 'CLOUD_PAIR'
            ? `Link pairing Cloud Sync terdeteksi (Gist ${incomingPrompt.gistId.slice(0, 8)}...). Aktifkan Auto-Sync dua arah dan tarik data terbaru dari Cloud sekarang?`
            : incomingPrompt?.kind === 'SNAPSHOT'
              ? `Snapshot (${formatDateTime(incomingPrompt.summary.exportedAt)}) berisi ${incomingPrompt.summary.holdingsCount} aset spot, Kas ${formatUsd(incomingPrompt.summary.usdtBalance)}, ${incomingPrompt.summary.futuresSetupsCount + incomingPrompt.summary.spotSetupsCount} setup jurnal, ${incomingPrompt.summary.watchlistCount} watchlist, dan ${incomingPrompt.summary.alertsCount} alerts. Data lokal saat ini akan ditimpa.`
              : ''
        }
        confirmLabel={
          incomingPrompt?.kind === 'CLOUD_PAIR' ? 'Hubungkan & Tarik Data' : 'Terapkan Sync'
        }
        onConfirm={() => void confirmIncomingPrompt()}
        onCancel={cancelIncomingPrompt}
      />
    </>
  );
}

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <TerminalApp />
    </QueryClientProvider>
  );
}
