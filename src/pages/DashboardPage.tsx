import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Flame, LayoutGrid, Newspaper, RefreshCw, TrendingUp } from 'lucide-react';
import { useGlobalMarketQuery, useFearGreedQuery } from '../hooks/useMarketQueries';
import { buildFallbackFearGreed, buildFallbackGlobalMarket } from '../services/adapters/mockData';
import { useAppStore } from '../store/useAppStore';
import { useTradingStore } from '../store/useTradingStore';
import { GlobalKpiCards } from '../components/dashboard/GlobalKpiCards';
import { MarketRegimeAndSqueezePanel } from '../components/dashboard/MarketRegimeAndSqueezePanel';
import { SectorHeatmap } from '../components/dashboard/SectorHeatmap';
import { WatchlistStrip } from '../components/dashboard/WatchlistStrip';
import { TopMovers } from '../components/dashboard/TopMovers';
import { CryptoNewsFeed } from '../components/dashboard/CryptoNewsFeed';
import { MacroCalendar } from '../components/dashboard/MacroCalendar';
import { SimpleGuideBanner } from '../components/ui/SimpleGuideBanner';

type DashboardSection = 'ALL' | 'PULSE' | 'MOVERS' | 'NEWS_MACRO';

export function DashboardPage() {
  const queryClient = useQueryClient();
  const coins = useAppStore((s) => s.coins);
  const coinsMap = useAppStore((s) => s.coinsMap);
  const marketSource = useAppStore((s) => s.marketSource);
  const openAnalysis = useAppStore((s) => s.openAnalysis);
  const openScreenerForSector = useAppStore((s) => s.openScreenerForSector);
  const openPriceAlertsModal = useAppStore((s) => s.openPriceAlertsModal);
  const pushToast = useAppStore((s) => s.pushToast);

  const watchlist = useTradingStore((s) => s.watchlist);
  const toggleWatchlist = useTradingStore((s) => s.toggleWatchlist);

  const [section, setSection] = useState<DashboardSection>('ALL');

  const globalQuery = useGlobalMarketQuery();
  const fgQuery = useFearGreedQuery();

  const globalData = globalQuery.data ?? buildFallbackGlobalMarket();
  const fearGreed = fgQuery.data ?? buildFallbackFearGreed();

  const handleRefresh = () => {
    void queryClient.invalidateQueries({ queryKey: ['binance', 'tickers24h'] });
    void globalQuery.refetch();
    void fgQuery.refetch();
    pushToast('Data Pasar Diperbarui', 'Menyegarkan seluruh pair koin live, CoinGecko & Fear & Greed.', 'info');
  };

  const handleToggleWatchlist = (symbol: string) => {
    const added = toggleWatchlist(symbol);
    const asset = coinsMap[symbol]?.baseAsset ?? symbol;
    pushToast(
      added ? `${asset} ditambahkan ke Watchlist` : `${asset} dihapus dari Watchlist`,
      undefined,
      added ? 'success' : 'info',
    );
  };

  return (
    <div className="space-y-4 sm:space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 sm:gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-lg font-bold tracking-tight text-[#EAECEF] sm:text-2xl">
              Market Overview
            </h1>
            {marketSource === 'live' && (
              <span className="inline-flex items-center gap-1 rounded-md bg-[#00C087]/15 px-2 py-0.5 text-[10px] font-bold text-[#00C087]">
                <span className="h-1.5 w-1.5 rounded-full bg-[#00C087]" />
                {coins.length} PAIR LIVE
              </span>
            )}
            {marketSource === 'fallback' && (
              <span className="inline-flex items-center gap-1 rounded-md bg-[#F0B90B]/15 px-2 py-0.5 text-[10px] font-bold text-[#F0B90B]">
                CACHE OFFLINE
              </span>
            )}
          </div>
          <p className="mt-0.5 text-[11px] text-[#8B949E] sm:text-xs">
            Intelijen pasar real-time, breadth &amp; likuiditas stablecoin, radar squeeze, berita live, dan agenda makro.
          </p>
        </div>

        <button
          type="button"
          onClick={handleRefresh}
          className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-white/[0.08] bg-[#161B22] px-3 text-xs font-medium text-[#EAECEF] transition hover:border-[#F0B90B]/50 hover:text-[#F0B90B] active:scale-95 sm:min-h-[40px] sm:px-3.5"
        >
          <RefreshCw
            className={`h-3.5 w-3.5 ${
              globalQuery.isFetching || fgQuery.isFetching ? 'animate-spin text-[#F0B90B]' : ''
            }`}
          />
          <span>Segarkan</span>
        </button>
      </div>

      <SimpleGuideBanner tab="dashboard" />

      {/* Always-Visible Global KPI Strip */}
      <GlobalKpiCards
        globalData={globalData}
        fearGreed={fearGreed}
        isLoading={(globalQuery.isLoading && !globalQuery.data) || (fgQuery.isLoading && !fgQuery.data)}
      />

      {/* Modern Interactive Section Focus Switcher */}
      <div
        role="tablist"
        aria-label="Filter tampilan Market Overview"
        className="cp-scroll-x cp-scroll-x-sm-wrap items-center gap-1.5 rounded-2xl border border-white/[0.08] bg-[#0B0E11] p-1"
      >
        {(
          [
            { id: 'ALL', label: 'Semua', Icon: LayoutGrid },
            { id: 'PULSE', label: 'Pulse & Sektor', Icon: Flame },
            { id: 'MOVERS', label: 'Watchlist & Movers', Icon: TrendingUp },
            { id: 'NEWS_MACRO', label: 'Berita & Kalender', Icon: Newspaper },
          ] as const
        ).map(({ id, label, Icon }) => {
          const active = section === id;
          return (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setSection(id)}
              className={`inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-xl px-3 text-xs font-semibold transition active:scale-95 ${
                active
                  ? 'bg-[#F0B90B] text-[#0B0E11]'
                  : 'text-[#8B949E] hover:bg-white/[0.04] hover:text-[#EAECEF]'
              }`}
            >
              <Icon className="h-3.5 w-3.5 shrink-0" />
              <span>{label}</span>
            </button>
          );
        })}
      </div>

      {marketSource === 'loading' ? (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {[0, 1, 2].map((i) => (
            <div
              key={i}
              className="h-32 animate-pulse rounded-xl border border-white/[0.07] bg-[#14181E]"
            />
          ))}
        </div>
      ) : (
        <div key={section} className="cp-fade-in space-y-4 sm:space-y-5">
          {(section === 'ALL' || section === 'PULSE') && (
            <>
              <MarketRegimeAndSqueezePanel coins={coins} onSelectCoin={openAnalysis} />
              <SectorHeatmap coins={coins} onSelectSector={openScreenerForSector} />
            </>
          )}

          {(section === 'ALL' || section === 'MOVERS') && (
            <>
              <WatchlistStrip
                watchlistSymbols={watchlist}
                coinsMap={coinsMap}
                onOpenAnalysis={openAnalysis}
                onOpenAlert={(sym) => openPriceAlertsModal(sym)}
                onToggleWatchlist={handleToggleWatchlist}
              />
              <TopMovers coins={coins} onSelectCoin={openAnalysis} />
            </>
          )}

          {(section === 'ALL' || section === 'NEWS_MACRO') && (
            <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
              <div className="min-w-0 xl:col-span-7">
                <CryptoNewsFeed />
              </div>
              <div className="min-w-0 xl:col-span-5">
                <MacroCalendar coinsMap={coinsMap} onSelectCoin={openAnalysis} />
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
