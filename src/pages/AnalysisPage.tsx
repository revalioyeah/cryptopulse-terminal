import { useMemo, useRef, useState } from 'react';
import { useQueries, useQuery } from '@tanstack/react-query';
import { Bell, Layers, ShieldCheck, Star } from 'lucide-react';
import type { MtfTrendItem, Timeframe } from '../types';
import { useBinanceKlinesQuery } from '../hooks/useMarketQueries';
import { fetchBinanceKlines } from '../services/adapters/binanceAdapter';
import {
  computeLiquidationClusters,
  fetchDerivativesSnapshot,
} from '../services/adapters/derivativesAdapter';
import {
  fetchHyperliquidWhaleSnapshots,
  findHyperliquidConsensusForSymbol,
} from '../services/adapters/hyperliquidWhaleAdapter';
import { fetchLiveCryptoNews } from '../services/adapters/newsAdapter';
import { buildCoinMarketBriefing } from '../services/coinBriefing';
import { buildTechnicalSummary, evaluateSingleTimeframeTrend } from '../services/indicators';
import { getHigherTimeframeForSetup } from '../services/setupAdvisor';
import { useAppStore } from '../store/useAppStore';
import { useTradingStore } from '../store/useTradingStore';
import { formatCompactUsd, formatPercent, formatPrice } from '../utils/format';
import { CoinSearchSelect } from '../components/ui/CoinSearchSelect';
import { SimpleGuideBanner } from '../components/ui/SimpleGuideBanner';
import { InteractiveCandleChart } from '../components/analysis/InteractiveCandleChart';
import { CoinCompareCard } from '../components/analysis/CoinCompareCard';
import { OrderbookCvdCard } from '../components/analysis/OrderbookCvdCard';
import { CryptoNewsFeed } from '../components/dashboard/CryptoNewsFeed';
import {
  AnalysisBriefingSidebar,
  LiquidationClustersCard,
  MarketBriefingStrip,
  MtfTrendMatrixCard,
} from '../components/analysis/AnalysisPanels';

const MTF_TIMEFRAMES: Array<'15m' | '1h' | '4h' | '1d'> = ['15m', '1h', '4h', '1d'];

export function AnalysisPage() {
  const coins = useAppStore((s) => s.coins);
  const coinsMap = useAppStore((s) => s.coinsMap);
  const selectedSymbol = useAppStore((s) => s.selectedSymbol);
  const setSelectedSymbol = useAppStore((s) => s.setSelectedSymbol);
  const openSetupForCoin = useAppStore((s) => s.openSetupForCoin);
  const openPriceAlertsModal = useAppStore((s) => s.openPriceAlertsModal);
  const pushToast = useAppStore((s) => s.pushToast);

  const watchlist = useTradingStore((s) => s.watchlist);
  const toggleWatchlist = useTradingStore((s) => s.toggleWatchlist);
  const futuresSetups = useTradingStore((s) => s.futuresSetups);
  const spotSetups = useTradingStore((s) => s.spotSetups);
  const trackedWhaleWallets = useTradingStore((s) => s.trackedWhaleWallets);

  const [timeframe, setTimeframe] = useState<Timeframe>('4h');
  const [sidebarTab, setSidebarTab] = useState<'DECISION' | 'LEVELS' | 'DERIVATIVES'>('DECISION');
  const [detailTab, setDetailTab] = useState<'ORDERBOOK' | 'MTF_LIQ' | 'COMPARE' | 'NEWS'>('ORDERBOOK');
  const sidebarRef = useRef<HTMLDivElement>(null);

  const customHlWallets = useMemo(
    () => trackedWhaleWallets.filter((w) => w.kind === 'HYPERLIQUID'),
    [trackedWhaleWallets],
  );

  const coin = coinsMap[selectedSymbol] ?? coins[0];
  const btcCoin = coinsMap.BTCUSDT;
  const rsVsBtc24h =
    coin.symbol !== 'BTCUSDT' && btcCoin
      ? Number((coin.priceChangePercent24h - btcCoin.priceChangePercent24h).toFixed(2))
      : null;

  const activeFuturesSetup = useMemo(
    () =>
      futuresSetups.find(
        (s) => s.symbol === coin.symbol && (s.status === 'Running' || s.status === 'Waiting'),
      ) ?? null,
    [futuresSetups, coin.symbol],
  );

  const activeSpotSetup = useMemo(
    () =>
      spotSetups.find(
        (s) => s.symbol === coin.symbol && (s.status === 'Running' || s.status === 'Waiting'),
      ) ?? null,
    [spotSetups, coin.symbol],
  );

  const isStarred = watchlist.includes(coin.symbol);

  const htfTf = getHigherTimeframeForSetup(timeframe);
  const klinesQuery = useBinanceKlinesQuery(coin.symbol, timeframe, 300, coin.price);
  const btcHtfQuery = useBinanceKlinesQuery('BTCUSDT', htfTf, 120, btcCoin?.price);
  const btc1dQuery = useBinanceKlinesQuery('BTCUSDT', '1d', 120, btcCoin?.price);
  const candles = useMemo(() => klinesQuery.data?.candles ?? [], [klinesQuery.data?.candles]);
  const btcHtfCandles = useMemo(() => btcHtfQuery.data?.candles ?? [], [btcHtfQuery.data?.candles]);
  const btc1dCandles = useMemo(() => btc1dQuery.data?.candles ?? [], [btc1dQuery.data?.candles]);

  const btcHtfTrend = useMemo(() => {
    if (btcHtfCandles.length < 30) return 'Sideways' as const;
    return evaluateSingleTimeframeTrend(btcHtfCandles.slice(0, -1), htfTf).trend;
  }, [btcHtfCandles, htfTf]);

  const summary = useMemo(() => buildTechnicalSummary(candles), [candles]);

  const derivativesQuery = useQuery({
    queryKey: ['derivatives', coin.symbol],
    queryFn: () => fetchDerivativesSnapshot(coin),
    staleTime: 30_000,
    refetchInterval: 45_000,
  });

  const mtfQueries = useQueries({
    queries: MTF_TIMEFRAMES.map((tf) => ({
      queryKey: ['binance', 'klines-mtf', coin.symbol, tf],
      queryFn: () => fetchBinanceKlines(coin.symbol, tf, 120, coin.price),
      staleTime: 120_000,
      retry: 1,
    })),
  });

  const mtfItems = useMemo<MtfTrendItem[]>(() => {
    return MTF_TIMEFRAMES.map((tf, idx) => {
      const tfCandles = mtfQueries[idx]?.data?.candles ?? [];
      return evaluateSingleTimeframeTrend(tfCandles, tf);
    });
  }, [mtfQueries]);

  const candles4h = mtfQueries[2]?.data?.candles;
  const candles1d = mtfQueries[3]?.data?.candles;
  const htfIndex = MTF_TIMEFRAMES.indexOf(htfTf);
  const htfCandles = useMemo(
    () => (htfIndex >= 0 ? (mtfQueries[htfIndex]?.data?.candles ?? []) : []),
    [htfIndex, mtfQueries],
  );

  const hlWhalesQuery = useQuery({
    queryKey: ['hyperliquid', 'whales', customHlWallets.map((w) => w.address).join(',')],
    queryFn: () => fetchHyperliquidWhaleSnapshots(customHlWallets),
    staleTime: 60_000,
    retry: 1,
  });

  const newsQuery = useQuery({
    queryKey: ['crypto-news-live'],
    queryFn: () => fetchLiveCryptoNews(false),
    staleTime: 240_000,
    refetchInterval: 300_000,
  });

  const hlConsensus = useMemo(
    () => findHyperliquidConsensusForSymbol(hlWhalesQuery.data ?? [], coin.symbol),
    [hlWhalesQuery.data, coin.symbol],
  );

  const liqClusters = useMemo(
    () => computeLiquidationClusters(coin, derivativesQuery.data?.openInterestUsd),
    [coin, derivativesQuery.data?.openInterestUsd],
  );

  const briefing = useMemo(
    () =>
      buildCoinMarketBriefing({
        coin,
        timeframe,
        candles,
        htfCandles,
        candles1d,
        candles4h,
        btcHtfTrend,
        btc1dCandles,
        mtfItems,
        summary,
        rsVsBtc24h,
        derivatives: derivativesQuery.data,
        liqClusters,
        hlConsensus,
        newsItems: newsQuery.data,
      }),
    [
      coin,
      timeframe,
      candles,
      htfCandles,
      candles1d,
      candles4h,
      btcHtfTrend,
      btc1dCandles,
      mtfItems,
      summary,
      rsVsBtc24h,
      derivativesQuery.data,
      liqClusters,
      hlConsensus,
      newsQuery.data,
    ],
  );

  const pos = coin.priceChangePercent24h >= 0;

  return (
    <div className="space-y-4 sm:space-y-5">
      <SimpleGuideBanner tab="analysis" />

      {/* Header & Coin Switcher */}
      <div className="cp-card flex flex-col gap-3 p-3.5 sm:p-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
          <div className="w-full sm:w-auto sm:min-w-[210px]">
            <CoinSearchSelect
              id="analysis-coin-select"
              coins={coins}
              value={coin.symbol}
              onChange={setSelectedSymbol}
            />
          </div>

          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
              <h1 className="font-mono tabular-nums text-xl font-bold tracking-tight text-[#EAECEF] sm:text-2xl">
                {formatPrice(coin.price)}
              </h1>
              <span
                className={`font-mono tabular-nums rounded-md px-2 py-0.5 text-xs font-semibold ${
                  pos ? 'bg-[#00C087]/15 text-[#00C087]' : 'bg-[#F6465D]/15 text-[#F6465D]'
                }`}
              >
                {formatPercent(coin.priceChangePercent24h)}
              </span>
              {rsVsBtc24h !== null && (
                <span
                  title="Kekuatan relatif koin ini dibandingkan pergerakan BTC 24 jam terakhir"
                  className={`font-mono tabular-nums rounded-md px-1.5 py-0.5 text-[10px] font-bold ${
                    rsVsBtc24h >= 0
                      ? 'bg-[#38BDF8]/15 text-[#38BDF8]'
                      : 'bg-white/[0.06] text-[#8B949E]'
                  }`}
                >
                  vs BTC {rsVsBtc24h >= 0 ? '+' : ''}
                  {rsVsBtc24h}%
                </span>
              )}
              <span
                className={`rounded-md px-1.5 py-0.5 text-[10px] font-bold ${
                  coin.hasFutures
                    ? 'bg-[#F0B90B]/15 text-[#F0B90B]'
                    : 'bg-white/[0.06] text-[#8B949E]'
                }`}
              >
                {coin.hasFutures
                  ? coin.futuresSymbol && coin.futuresSymbol !== coin.symbol
                    ? `FUTURES (${coin.futuresSymbol})`
                    : 'FUTURES + SPOT'
                  : 'SPOT ONLY'}
              </span>
            </div>
            <p className="font-mono tabular-nums mt-1 text-[11px] text-[#8B949E]">
              H {formatPrice(coin.high24h)} · L {formatPrice(coin.low24h)} · Vol{' '}
              {formatCompactUsd(coin.quoteVolume24h)}
            </p>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center">
          <button
            type="button"
            onClick={() => {
              const added = toggleWatchlist(coin.symbol);
              pushToast(
                added ? `${coin.baseAsset} masuk Watchlist` : `${coin.baseAsset} dihapus dari Watchlist`,
                undefined,
                added ? 'success' : 'info',
              );
            }}
            className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border border-white/[0.08] bg-[#0B0E11] px-2.5 text-xs font-medium text-[#EAECEF] transition hover:border-[#F0B90B]/50 active:scale-95 sm:px-3"
          >
            <Star
              className={`h-4 w-4 shrink-0 ${isStarred ? 'fill-[#F0B90B] text-[#F0B90B]' : 'text-[#8B949E]'}`}
            />
            <span className="truncate">{isStarred ? 'Watchlist' : 'Bintangi'}</span>
          </button>

          <button
            type="button"
            onClick={() => openPriceAlertsModal(coin.symbol)}
            className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border border-white/[0.08] bg-[#0B0E11] px-2.5 text-xs font-medium text-[#EAECEF] transition hover:border-[#F0B90B]/50 active:scale-95 sm:px-3"
          >
            <Bell className="h-4 w-4 shrink-0 text-[#F0B90B]" />
            <span>Alert</span>
          </button>

          {coin.hasFutures && (
            <button
              type="button"
              onClick={() => openSetupForCoin(coin.symbol, 'FUTURES')}
              className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl bg-[#F0B90B] px-2.5 text-xs font-bold text-[#0B0E11] transition hover:bg-[#F0B90B]/90 active:scale-95 sm:px-3.5"
            >
              <ShieldCheck className="h-4 w-4 shrink-0" />
              <span className="truncate">Setup Futures</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => openSetupForCoin(coin.symbol, 'SPOT')}
            className={`inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl px-2.5 text-xs font-bold transition active:scale-95 sm:px-3.5 ${
              coin.hasFutures
                ? 'border border-[#38BDF8]/45 bg-[#38BDF8]/12 text-[#38BDF8] hover:bg-[#38BDF8] hover:text-[#0B0E11]'
                : 'col-span-2 bg-[#F0B90B] text-[#0B0E11] hover:bg-[#F0B90B]/90 sm:col-span-1'
            }`}
          >
            <Layers className="h-4 w-4 shrink-0" />
            <span className="truncate">Spot DCA</span>
          </button>
        </div>
      </div>

      {/* Executive Market Direction & Watchpoints Strip */}
      <MarketBriefingStrip
        briefing={briefing}
        mtfItems={mtfItems}
        isLoading={klinesQuery.isLoading}
        onSelectWatchpointsTab={() => {
          setSidebarTab('DECISION');
          sidebarRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }}
      />

      {/* Main Chart + 3-Tab Briefing Sidebar Grid */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        <div className="min-w-0 xl:col-span-8">
          <InteractiveCandleChart
            symbol={coin.symbol}
            timeframe={timeframe}
            onChangeTimeframe={setTimeframe}
            candles={candles}
            summary={summary}
            isLoading={klinesQuery.isLoading}
            isFallback={klinesQuery.data?.isFallback ?? false}
            activeSetup={activeFuturesSetup}
            activeSpotSetup={activeSpotSetup}
          />
        </div>
        <div ref={sidebarRef} className="min-w-0 xl:col-span-4">
          <AnalysisBriefingSidebar
            symbol={coin.symbol}
            summary={summary}
            briefing={briefing}
            derivatives={derivativesQuery.data}
            hlConsensus={hlConsensus}
            hlLoading={hlWhalesQuery.isLoading}
            hasFutures={coin.hasFutures}
            activeTab={sidebarTab}
            onChangeTab={setSidebarTab}
            onOpenFuturesSetup={(draft) => openSetupForCoin(coin.symbol, 'FUTURES', draft)}
            onOpenSpotSetup={(draft) => openSetupForCoin(coin.symbol, 'SPOT', draft)}
          />
        </div>
      </div>

      {/* Interactive Deep Intelligence Sub-Tabs below Chart */}
      <div className="space-y-3">
        <div
          role="tablist"
          aria-label="Panel intelijen lanjutan"
          className="cp-scroll-x cp-scroll-x-sm-wrap items-center gap-1.5 rounded-2xl border border-white/[0.08] bg-[#0B0E11] p-1"
        >
          {(
            [
              { id: 'ORDERBOOK', label: 'Orderbook & CVD' },
              { id: 'MTF_LIQ', label: 'MTF & Likuidasi' },
              { id: 'COMPARE', label: 'Bandingkan 2 Koin' },
              { id: 'NEWS', label: `Berita ${coin.baseAsset}` },
            ] as const
          ).map((tab) => {
            const active = detailTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setDetailTab(tab.id)}
                className={`min-h-[36px] shrink-0 rounded-xl px-3 text-xs font-semibold transition active:scale-95 ${
                  active
                    ? 'bg-[#F0B90B] text-[#0B0E11]'
                    : 'text-[#8B949E] hover:bg-white/[0.04] hover:text-[#EAECEF]'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        <div key={detailTab} className="cp-fade-in">
          {detailTab === 'ORDERBOOK' && <OrderbookCvdCard symbol={coin.symbol} />}

          {detailTab === 'MTF_LIQ' && (
            <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
              <div className="min-w-0 xl:col-span-7">
                <MtfTrendMatrixCard
                  items={mtfItems}
                  plainSummary={briefing?.plainSummaries.mtf}
                />
              </div>
              <div className="min-w-0 xl:col-span-5">
                <LiquidationClustersCard
                  clusters={liqClusters}
                  plainSummary={briefing?.plainSummaries.liquidation}
                />
              </div>
            </div>
          )}

          {detailTab === 'COMPARE' && (
            <CoinCompareCard primaryCoin={coin} primaryDerivatives={derivativesQuery.data} />
          )}

          {detailTab === 'NEWS' && <CryptoNewsFeed filterBaseAsset={coin.baseAsset} compact />}
        </div>
      </div>
    </div>
  );
}
