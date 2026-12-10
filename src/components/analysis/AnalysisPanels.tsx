import { useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  CheckCircle2,
  Compass,
  Crosshair,
  Layers,
  MapPin,
  ShieldAlert,
  ShieldCheck,
  Waves,
  Zap,
} from 'lucide-react';
import type {
  DerivativesSnapshot,
  HyperliquidConsensusRow,
  LiquidationCluster,
  MtfTrendItem,
  SetupDraftPayload,
  TechnicalSummary,
} from '../../types';
import { runAiSetupAudit } from '../../services/adapters/aiCopilotAdapter';
import type {
  CoinMarketBriefing,
  PriceLadderItem,
  WatchpointTone,
} from '../../services/coinBriefing';
import { useSettingsStore } from '../../store/useSettingsStore';
import { formatCompactUsd, formatCountdown, formatPercent, formatPrice } from '../../utils/format';
import { AiCopilotCard } from '../shared/AiCopilotCard';
import { NewsConditionCard } from '../shared/NewsConditionCard';

function watchpointToneClasses(tone: WatchpointTone): {
  pill: string;
  card: string;
  dot: string;
  title: string;
} {
  if (tone === 'danger') {
    return {
      pill: 'border-[#F6465D]/35 bg-[#F6465D]/12 text-[#F6465D]',
      card: 'border-[#F6465D]/30 bg-[#F6465D]/[0.06]',
      dot: 'bg-[#F6465D]',
      title: 'text-[#FFD1D8]',
    };
  }
  if (tone === 'warn') {
    return {
      pill: 'border-[#F0B90B]/35 bg-[#F0B90B]/12 text-[#F0B90B]',
      card: 'border-[#F0B90B]/30 bg-[#F0B90B]/[0.06]',
      dot: 'bg-[#F0B90B]',
      title: 'text-[#FDE68A]',
    };
  }
  return {
    pill: 'border-[#00C087]/35 bg-[#00C087]/12 text-[#00C087]',
    card: 'border-[#00C087]/25 bg-[#00C087]/[0.05]',
    dot: 'bg-[#00C087]',
    title: 'text-[#A7F3D0]',
  };
}

function WatchpointIcon({ tone, className }: { tone: WatchpointTone; className?: string }) {
  if (tone === 'danger') return <ShieldAlert className={className ?? 'h-3.5 w-3.5 shrink-0'} />;
  if (tone === 'warn') return <AlertTriangle className={className ?? 'h-3.5 w-3.5 shrink-0'} />;
  return <CheckCircle2 className={className ?? 'h-3.5 w-3.5 shrink-0'} />;
}

function ladderKindStyle(kind: PriceLadderItem['kind']): {
  tag: string;
  badge: string;
  row: string;
  priceColor: string;
} {
  switch (kind) {
    case 'LIVE':
      return {
        tag: 'LIVE',
        badge: 'bg-[#F0B90B] text-[#0B0E11]',
        row: 'border-[#F0B90B]/55 bg-[#F0B90B]/12',
        priceColor: 'text-[#F0B90B]',
      };
    case 'RESISTANCE':
      return {
        tag: 'R1',
        badge: 'bg-[#F6465D]/18 text-[#F6465D]',
        row: 'border-[#2B3139] bg-[#0B0E11]',
        priceColor: 'text-[#F6465D]',
      };
    case 'LIQ_SHORT':
      return {
        tag: 'LIQ ↑',
        badge: 'bg-[#F6465D]/15 text-[#F6465D]',
        row: 'border-[#2B3139] bg-[#0B0E11]',
        priceColor: 'text-[#F6465D]',
      };
    case 'SUPPORT':
      return {
        tag: 'S1',
        badge: 'bg-[#00C087]/18 text-[#00C087]',
        row: 'border-[#2B3139] bg-[#0B0E11]',
        priceColor: 'text-[#00C087]',
      };
    case 'LIQ_LONG':
      return {
        tag: 'LIQ ↓',
        badge: 'bg-[#00C087]/15 text-[#00C087]',
        row: 'border-[#2B3139] bg-[#0B0E11]',
        priceColor: 'text-[#00C087]',
      };
    case 'POI':
      return {
        tag: 'POI',
        badge: 'bg-[#38BDF8]/18 text-[#38BDF8]',
        row: 'border-[#38BDF8]/35 bg-[#38BDF8]/[0.06]',
        priceColor: 'text-[#38BDF8]',
      };
    case 'TP':
      return {
        tag: 'TP1',
        badge: 'bg-[#00C087]/20 text-[#00C087]',
        row: 'border-[#00C087]/30 bg-[#00C087]/[0.05]',
        priceColor: 'text-[#00C087]',
      };
    case 'SL':
      return {
        tag: 'SL',
        badge: 'bg-[#F6465D]/20 text-[#F6465D]',
        row: 'border-[#F6465D]/30 bg-[#F6465D]/[0.05]',
        priceColor: 'text-[#F6465D]',
      };
  }
}

export function MarketBriefingStrip({
  briefing,
  mtfItems,
  isLoading,
  onSelectWatchpointsTab,
}: {
  briefing: CoinMarketBriefing | null;
  mtfItems: MtfTrendItem[];
  isLoading?: boolean;
  onSelectWatchpointsTab?: () => void;
}) {
  if (!briefing) {
    return (
      <div className="cp-card p-3.5 sm:p-4">
        <div className="flex items-center gap-2 text-xs text-[#848E9C]">
          <Compass className="h-4 w-4 animate-pulse text-[#F0B90B]" />
          <span>
            {isLoading
              ? 'Menyusun ringkasan arahan market & checklist risiko...'
              : 'Menunggu data candle untuk menyusun ringkasan arahan market.'}
          </span>
        </div>
      </div>
    );
  }

  const toneBorder =
    briefing.actionTone === 'bull'
      ? 'border-[#00C087]/35 bg-gradient-to-r from-[#00C087]/[0.07] via-[#12161C] to-[#12161C]'
      : briefing.actionTone === 'bear'
        ? 'border-[#F6465D]/35 bg-gradient-to-r from-[#F6465D]/[0.07] via-[#12161C] to-[#12161C]'
        : 'border-[#F0B90B]/35 bg-gradient-to-r from-[#F0B90B]/[0.07] via-[#12161C] to-[#12161C]';

  const stateBadgeStyle =
    briefing.marketStateTone === 'bull'
      ? 'border-[#00C087]/35 bg-[#00C087]/15 text-[#00C087]'
      : briefing.marketStateTone === 'bear'
        ? 'border-[#F6465D]/35 bg-[#F6465D]/15 text-[#F6465D]'
        : 'border-[#F0B90B]/35 bg-[#F0B90B]/15 text-[#F0B90B]';

  const actionBadgeStyle =
    briefing.actionTone === 'bull'
      ? 'bg-[#00C087] text-[#0B0E11]'
      : briefing.actionTone === 'bear'
        ? 'bg-[#F6465D] text-white'
        : 'bg-[#F0B90B] text-[#0B0E11]';

  const newsBadgeStyle =
    briefing.newsCondition.tone === 'danger'
      ? 'border-[#F6465D]/45 bg-[#F6465D]/18 text-[#F6465D]'
      : briefing.newsCondition.tone === 'warn'
        ? 'border-[#F0B90B]/40 bg-[#F0B90B]/15 text-[#F0B90B]'
        : briefing.newsCondition.tone === 'good'
          ? 'border-[#00C087]/40 bg-[#00C087]/15 text-[#00C087]'
          : 'border-white/10 bg-white/[0.04] text-[#8B949E]';

  const extraWatchpoints = Math.max(0, briefing.watchpoints.length - 3);

  return (
    <div className={`cp-card border p-3.5 sm:p-4 ${toneBorder}`}>
      {/* Top Row: Direction & Action Badges + Compact 4-TF Strip */}
      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[10px] font-bold uppercase tracking-wider text-[#848E9C]">
            Ringkasan Arahan Market
          </span>
          <span className={`rounded-md border px-2 py-0.5 text-[10px] font-bold ${stateBadgeStyle}`}>
            {briefing.marketStateBadge}
          </span>
          <span className={`rounded-md px-2 py-0.5 text-[10px] font-extrabold ${actionBadgeStyle}`}>
            {briefing.actionBadge}
          </span>
          <span
            title={briefing.newsCondition.headline}
            className={`rounded-md border px-2 py-0.5 text-[10px] font-bold ${newsBadgeStyle}`}
          >
            {briefing.newsCondition.badgeLabel}
          </span>
        </div>

        {/* Compact 4-TF Alignment Strip */}
        <div className="flex flex-wrap items-center gap-1">
          {mtfItems.map((m) => {
            const isBull = m.trend === 'Bullish';
            const isBear = m.trend === 'Bearish';
            const cls = isBull
              ? 'border-[#00C087]/30 bg-[#00C087]/12 text-[#00C087]'
              : isBear
                ? 'border-[#F6465D]/30 bg-[#F6465D]/12 text-[#F6465D]'
                : 'border-white/10 bg-white/[0.04] text-[#8B949E]';
            return (
              <span
                key={m.timeframe}
                title={`Timeframe ${m.timeframe.toUpperCase()}: ${m.trend} (RSI ${m.rsi.toFixed(0)})`}
                className={`inline-flex items-center gap-0.5 rounded-md border px-1.5 py-0.5 font-mono tabular-nums text-[10px] font-bold uppercase ${cls}`}
              >
                <span>{m.timeframe}</span>
                {isBull ? (
                  <ArrowUpRight className="h-3 w-3" />
                ) : isBear ? (
                  <ArrowDownRight className="h-3 w-3" />
                ) : (
                  <ArrowRight className="h-3 w-3" />
                )}
              </span>
            );
          })}
        </div>
      </div>

      {/* Main Plain-Language Headline & One-Liner */}
      <div className="mt-2.5">
        <h2 className="text-sm font-bold text-[#EAECEF] sm:text-[15px]">
          {briefing.actionHeadline}
        </h2>
        <p className="mt-1 text-xs leading-relaxed text-[#B7BDC6]">{briefing.actionOneLiner}</p>
      </div>

      {/* Top 3 Color-Coded Watchpoints */}
      {briefing.topBadges.length > 0 && (
        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          {briefing.topBadges.map((item) => {
            const toneStyle = watchpointToneClasses(item.tone);
            return (
              <span
                key={item.label}
                className={`inline-flex max-w-full items-center gap-1.5 rounded-lg border px-2 py-1 text-[11px] font-semibold ${toneStyle.pill}`}
              >
                <WatchpointIcon tone={item.tone} className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">{item.label}</span>
              </span>
            );
          })}
          {extraWatchpoints > 0 && onSelectWatchpointsTab && (
            <button
              type="button"
              onClick={onSelectWatchpointsTab}
              className="inline-flex items-center rounded-lg border border-white/10 bg-[#0B0E11] px-2 py-1 text-[11px] font-semibold text-[#B7BDC6] transition hover:border-[#F0B90B]/50 hover:text-[#F0B90B]"
            >
              +{extraWatchpoints} detail lainnya
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export function AnalysisBriefingSidebar({
  symbol,
  summary,
  briefing,
  derivatives,
  hlConsensus,
  hlLoading,
  hasFutures,
  activeTab,
  onChangeTab,
  onOpenFuturesSetup,
  onOpenSpotSetup,
}: {
  symbol: string;
  summary: TechnicalSummary;
  briefing: CoinMarketBriefing | null;
  derivatives?: DerivativesSnapshot;
  hlConsensus?: HyperliquidConsensusRow | null;
  hlLoading?: boolean;
  hasFutures: boolean;
  activeTab: 'DECISION' | 'LEVELS' | 'DERIVATIVES';
  onChangeTab: (tab: 'DECISION' | 'LEVELS' | 'DERIVATIVES') => void;
  onOpenFuturesSetup?: (draft: Omit<SetupDraftPayload, 'symbol' | 'mode'>) => void;
  onOpenSpotSetup?: (draft: Omit<SetupDraftPayload, 'symbol' | 'mode'>) => void;
}) {
  const biasStyles = {
    'Strong Buy': 'bg-[#00C087]/20 text-[#00C087] border-[#00C087]/40',
    Buy: 'bg-[#00C087]/12 text-[#00C087] border-[#00C087]/30',
    Neutral: 'bg-[#F0B90B]/15 text-[#F0B90B] border-[#F0B90B]/30',
    Sell: 'bg-[#F6465D]/12 text-[#F6465D] border-[#F6465D]/30',
    'Strong Sell': 'bg-[#F6465D]/20 text-[#F6465D] border-[#F6465D]/40',
  }[summary.bias];

  const gaugePct = Math.round(((summary.score + 100) / 200) * 100);
  const dangerCount = briefing?.watchpoints.filter((w) => w.tone === 'danger').length ?? 0;
  const aiNewsConfig = useSettingsStore((s) => s.aiNewsConfig);

  return (
    <div className="cp-card p-3.5 sm:p-4">
      {/* Header + Bias Pill */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Activity className="h-4 w-4 text-[#F0B90B]" />
          <h2 className="text-sm font-semibold text-[#EAECEF]">Detail Analisa Koin</h2>
        </div>
        <span className={`rounded-lg border px-2.5 py-0.5 text-xs font-bold ${biasStyles}`}>
          {summary.bias}
        </span>
      </div>

      {/* 3 Anti-Tumpuk Sub-Tabs */}
      <div
        role="tablist"
        aria-label="Detail analisa sidebar"
        className="mt-3 grid grid-cols-3 gap-1 rounded-xl border border-white/[0.08] bg-[#0B0E11] p-1"
      >
        {(
          [
            { id: 'DECISION', label: 'Keputusan', badge: dangerCount > 0 ? dangerCount : null },
            { id: 'LEVELS', label: 'Level Kunci', badge: null },
            { id: 'DERIVATIVES', label: 'Derivatif', badge: null },
          ] as const
        ).map((tab) => {
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => onChangeTab(tab.id)}
              className={`inline-flex min-h-[34px] items-center justify-center gap-1 rounded-lg px-2 text-[11px] font-bold transition active:scale-95 ${
                active
                  ? 'bg-[#F0B90B] text-[#0B0E11]'
                  : 'text-[#8B949E] hover:bg-white/[0.04] hover:text-[#EAECEF]'
              }`}
            >
              <span className="truncate">{tab.label}</span>
              {tab.badge !== null && (
                <span
                  className={`font-mono tabular-nums rounded-full px-1.5 py-0.2 text-[9px] font-extrabold ${
                    active ? 'bg-[#0B0E11]/20 text-[#0B0E11]' : 'bg-[#F6465D]/20 text-[#F6465D]'
                  }`}
                >
                  {tab.badge}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* TAB 1: KEPUTUSAN & POI */}
      {activeTab === 'DECISION' && (
        <div className="mt-3.5 space-y-3 cp-fade-in">
          {/* Compact Bias Spectrum Bar */}
          <div>
            <div className="mb-1 flex justify-between text-[11px] text-[#848E9C]">
              <span>Strong Sell</span>
              <span className="font-mono tabular-nums font-semibold text-[#EAECEF]">
                Skor: {summary.score >= 0 ? `+${summary.score}` : summary.score}
              </span>
              <span>Strong Buy</span>
            </div>
            <div className="relative h-2 w-full rounded-full bg-gradient-to-r from-[#F6465D] via-[#F0B90B] to-[#00C087]">
              <div
                className="absolute top-1/2 h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-[#0B0E11] bg-[#EAECEF] shadow"
                style={{ left: `${gaugePct}%` }}
              />
            </div>
          </div>

          {!briefing ? (
            <div className="rounded-xl border border-dashed border-[#2B3139] bg-[#0B0E11] p-4 text-center text-xs text-[#848E9C]">
              Memuat struktur harga dan zona POI...
            </div>
          ) : (
            <>
              {/* Structure & Key Metric Chips */}
              <div className="flex flex-wrap items-center gap-1.5">
                <span className={`rounded-md border px-2 py-0.5 text-[10px] font-bold ${briefing.structureTone}`}>
                  {briefing.structureLabel}
                </span>
                {briefing.divergence !== 'NONE' && (
                  <span
                    className={`rounded-md border px-2 py-0.5 text-[10px] font-bold ${
                      briefing.divergence === 'BULLISH'
                        ? 'border-[#00C087]/35 bg-[#00C087]/15 text-[#00C087]'
                        : 'border-[#F6465D]/35 bg-[#F6465D]/15 text-[#F6465D]'
                    }`}
                  >
                    {briefing.divergence === 'BULLISH' ? 'RSI Bullish Div ↑' : 'RSI Bearish Div ↓'}
                  </span>
                )}
              </div>

              <div className="grid grid-cols-3 gap-1.5 text-center">
                <div className="rounded-lg border border-[#2B3139] bg-[#0B0E11] px-2 py-1.5">
                  <span className="block text-[10px] text-[#848E9C]">Tren ADX</span>
                  <span className={`font-mono tabular-nums text-[11px] font-bold ${briefing.adxTone}`}>
                    {briefing.adxLabel}
                  </span>
                </div>
                <div className="rounded-lg border border-[#2B3139] bg-[#0B0E11] px-2 py-1.5">
                  <span className="block text-[10px] text-[#848E9C]">Volatilitas</span>
                  <span className="font-mono tabular-nums text-[11px] font-bold text-[#EAECEF]">
                    {briefing.atrPct.toFixed(2)}%
                  </span>
                </div>
                <div className="rounded-lg border border-[#2B3139] bg-[#0B0E11] px-2 py-1.5">
                  <span className="block text-[10px] text-[#848E9C]">Volume</span>
                  <span className={`font-mono tabular-nums text-[11px] font-bold ${briefing.volTone}`}>
                    {briefing.volRatio.toFixed(2)}x
                  </span>
                </div>
              </div>

              {/* Live News & Macro Condition Card (with optional AI News Synthesis) */}
              <NewsConditionCard
                symbol={symbol}
                baseAsset={briefing.assetLabel}
                direction={briefing.leanDirection}
                newsCondition={briefing.newsCondition}
                mode="ANALYSIS"
                compact
              />

              {/* AI Second Opinion (Combines Technical + POI + Derivatives + Whale + News) */}
              <AiCopilotCard
                title="AI Second Opinion Analisa"
                subtitle="Evaluasi gabungan struktur, POI, whale & news"
                buttonLabel="Audit AI"
                contextKey={`analysis:${symbol}:${briefing.timeframe}:${briefing.leanDirection}:${briefing.newsCondition.regime}`}
                compact
                onRun={(forceRefresh) =>
                  runAiSetupAudit({
                    config: aiNewsConfig,
                    symbol,
                    baseAsset: briefing.assetLabel,
                    mode: 'ANALYSIS',
                    direction: briefing.leanDirection,
                    timeframe: briefing.timeframe,
                    livePrice: briefing.livePrice,
                    score: Math.round(((summary.score + 100) / 200) * 100),
                    htfTrend: `${briefing.htfTimeframe.toUpperCase()} ${briefing.htfRegime.trend}${briefing.htfRegime.isSideways ? ` (Range ${briefing.htfRegime.rangePositionPct}%)` : ''}`,
                    btcHtfTrend: briefing.watchpoints.find((w) => w.category === 'Arah BTC')?.title ?? 'Searah',
                    poiLabel: briefing.smartFutures.poiLabel,
                    entryPrice: briefing.smartFutures.entry1,
                    stopLoss: briefing.smartFutures.stopLoss,
                    slPercent: briefing.smartFutures.slPercent,
                    tp1: briefing.smartFutures.tp1,
                    riskPercent: briefing.newsCondition.futuresAdjustment.recommendedRiskCap,
                    leverage: briefing.smartFutures.recommendedLeverage,
                    newsBadge: briefing.newsCondition.badgeLabel,
                    newsHeadline: briefing.newsCondition.triggerHeadlines[0]?.title,
                    whaleSummary: briefing.plainSummaries.whale,
                    fundingPct: derivatives && !derivatives.isMock ? derivatives.fundingRate8h : null,
                    warnings: briefing.watchpoints
                      .filter((w) => w.tone === 'danger' || w.tone === 'warn')
                      .map((w) => w.title),
                    strengths: briefing.watchpoints
                      .filter((w) => w.tone === 'good')
                      .map((w) => w.title),
                    forceRefresh,
                  })
                }
              />

              {/* Color-Coded Watchpoints Checklist */}
              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-[#848E9C]">
                    Hal yang Perlu Diperhatikan ({briefing.watchpoints.length})
                  </span>
                  <span className="text-[10px] text-[#5E6673]">Merah · Kuning · Hijau</span>
                </div>
                <div className="space-y-1.5">
                  {briefing.watchpoints.map((w) => {
                    const cls = watchpointToneClasses(w.tone);
                    return (
                      <div key={w.id} className={`rounded-xl border p-2.5 ${cls.card}`}>
                        <div className="flex items-start gap-2">
                          <span className={`mt-1 h-2 w-2 shrink-0 rounded-full ${cls.dot}`} />
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="text-[9px] font-bold uppercase tracking-wide text-[#848E9C]">
                                {w.category}
                              </span>
                            </div>
                            <p className={`mt-0.5 text-[11px] font-bold leading-snug ${cls.title}`}>
                              {w.title}
                            </p>
                            <p className="mt-0.5 text-[10px] leading-relaxed text-[#B7BDC6]">
                              {w.detail}
                            </p>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Actionable Futures & Spot Strategy Cards */}
              <div className="space-y-2">
                {hasFutures && (
                  <div className="rounded-xl border border-[#2B3139] bg-[#0B0E11] p-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <span className="text-[10px] font-bold uppercase tracking-wide text-[#848E9C]">
                        Rencana Futures ({briefing.timeframe.toUpperCase()} · SL ≥{' '}
                        {briefing.minSafeSlPct.toFixed(1)}%)
                      </span>
                      <span
                        className={`rounded px-1.5 py-0.5 text-[9px] font-bold ${
                          briefing.futuresGate === 'LAYAK_LIMIT'
                            ? briefing.leanDirection === 'LONG'
                              ? 'bg-[#00C087]/18 text-[#00C087]'
                              : 'bg-[#F6465D]/18 text-[#F6465D]'
                            : briefing.futuresGate === 'SKIP'
                              ? 'bg-[#F6465D]/15 text-[#F6465D]'
                              : 'bg-[#F0B90B]/15 text-[#F0B90B]'
                        }`}
                      >
                        {briefing.futuresGateLabel}
                      </span>
                    </div>
                    <div className="font-mono tabular-nums mt-1.5 grid grid-cols-3 gap-1.5 text-[10px]">
                      <div className="rounded bg-[#161A1E] px-2 py-1">
                        <span className="block text-[#848E9C]">Limit POI</span>
                        <strong className="text-[#EAECEF]">
                          {formatPrice(briefing.smartFutures.entry1)}
                        </strong>
                      </div>
                      <div className="rounded bg-[#161A1E] px-2 py-1">
                        <span className="block text-[#848E9C]">
                          SL ({briefing.smartFutures.slPercent}%)
                        </span>
                        <strong className="text-[#F6465D]">
                          {formatPrice(briefing.smartFutures.stopLoss)}
                        </strong>
                      </div>
                      <div className="rounded bg-[#161A1E] px-2 py-1">
                        <span className="block text-[#848E9C]">TP1 (40%+BE)</span>
                        <strong className="text-[#00C087]">
                          {formatPrice(briefing.smartFutures.tp1)}
                        </strong>
                      </div>
                    </div>
                    <p className="mt-1.5 text-[10px] text-[#8B949E]">
                      {briefing.smartFutures.poiLabel} · SL {briefing.smartFutures.slBasisLabel} ·
                      Rekomendasi Lev ≤{' '}
                      <span className="font-mono tabular-nums font-semibold text-[#EAECEF]">
                        {briefing.smartFutures.recommendedLeverage}x
                      </span>
                      {briefing.newsCondition.regime !== 'NEUTRAL' && (
                        <>
                          {' '}
                          · Risk ≤{' '}
                          <span className="font-mono tabular-nums font-semibold text-[#F0B90B]">
                            {briefing.newsCondition.futuresAdjustment.recommendedRiskCap}%
                          </span>
                        </>
                      )}
                    </p>
                    {onOpenFuturesSetup && (
                      <button
                        type="button"
                        onClick={() =>
                          onOpenFuturesSetup({
                            direction: briefing.leanDirection,
                            timeframe:
                              briefing.timeframe === '5m' || briefing.timeframe === '15m'
                                ? '1h'
                                : briefing.timeframe,
                            entryMode: 'LAYERING',
                            entryPrice: briefing.smartFutures.entry1,
                            entry2: briefing.smartFutures.entry2,
                            entry3: briefing.smartFutures.entry3,
                            stopLoss: briefing.smartFutures.stopLoss,
                            tp1: briefing.smartFutures.tp1,
                            tp2: briefing.smartFutures.tp2,
                            tp3: briefing.smartFutures.tp3,
                            poiLabel: briefing.smartFutures.poiLabel,
                            riskPercent:
                              briefing.newsCondition.futuresAdjustment.recommendedRiskCap,
                            leverage: briefing.smartFutures.recommendedLeverage,
                            notes: `Analisa ${briefing.timeframe.toUpperCase()} (${briefing.futuresGateLabel} · ${briefing.newsCondition.badgeLabel}) · ${briefing.smartFutures.poiLabel} · SL ${briefing.smartFutures.slBasisLabel}`,
                          })
                        }
                        className="mt-2 inline-flex min-h-[36px] w-full items-center justify-center gap-1.5 rounded-lg bg-[#F0B90B] px-3 text-[11px] font-bold text-[#0B0E11] transition hover:bg-[#F0B90B]/90 active:scale-[0.99]"
                      >
                        <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
                        <span>Kirim Rencana {briefing.leanDirection} ke Setup Futures</span>
                      </button>
                    )}
                  </div>
                )}

                <div className="rounded-xl border border-[#2B3139] bg-[#0B0E11] p-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <span className="text-[10px] font-bold uppercase tracking-wide text-[#848E9C]">
                      Rencana Spot (3-Layer DCA)
                    </span>
                    <span
                      className={`rounded px-1.5 py-0.5 text-[9px] font-bold ${
                        briefing.spotRegime.regime === 'AKUMULASI_IDEAL'
                          ? 'bg-[#00C087]/18 text-[#00C087]'
                          : briefing.spotRegime.regime === 'MODE_BERTAHAN'
                            ? 'bg-[#F6465D]/18 text-[#F6465D]'
                            : 'bg-[#F0B90B]/15 text-[#F0B90B]'
                      }`}
                    >
                      {briefing.spotRegime.badgeLabel}
                    </span>
                  </div>
                  <p className="mt-1 text-[10px] leading-relaxed text-[#8B949E]">
                    {briefing.spotRegime.headline}
                  </p>
                  {onOpenSpotSetup && (
                    <button
                      type="button"
                      onClick={() =>
                        onOpenSpotSetup({
                          notes: `Analisa Spot (${briefing.spotRegime.badgeLabel} · ${briefing.newsCondition.badgeLabel}) · 1D ${briefing.spotRegime.trend1d} / 4H ${briefing.spotRegime.trend4h} · Demand ${briefing.spotRegime.demandPoiLabel}`,
                        })
                      }
                      className="mt-2 inline-flex min-h-[36px] w-full items-center justify-center gap-1.5 rounded-lg border border-[#38BDF8]/45 bg-[#38BDF8]/12 px-3 text-[11px] font-semibold text-[#38BDF8] transition hover:bg-[#38BDF8] hover:text-[#0B0E11] active:scale-[0.99]"
                    >
                      <Layers className="h-3.5 w-3.5 shrink-0" />
                      <span>
                        Kirim ke Setup Spot DCA (
                        {(briefing.newsCondition.spotAdjustment.forceProfile ??
                          briefing.spotRegime.recommendedProfile) === 'BALANCED'
                          ? '30/35/35'
                          : '20/30/50'}
                        )
                      </span>
                    </button>
                  )}
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {/* TAB 2: LEVEL KUNCI & SKENARIO */}
      {activeTab === 'LEVELS' && (
        <div className="mt-3.5 space-y-3 cp-fade-in">
          {!briefing ? (
            <div className="rounded-xl border border-dashed border-[#2B3139] bg-[#0B0E11] p-4 text-center text-xs text-[#848E9C]">
              Menunggu data harga untuk menyusun peta level kunci...
            </div>
          ) : (
            <>
              {/* Plain-Language Scenarios */}
              <div className="space-y-2">
                <div
                  className={`rounded-xl border p-2.5 ${
                    briefing.leanDirection === 'LONG'
                      ? 'border-[#00C087]/35 bg-[#00C087]/[0.06]'
                      : 'border-[#F6465D]/35 bg-[#F6465D]/[0.06]'
                  }`}
                >
                  <p className="text-[11px] font-bold text-[#EAECEF]">
                    {briefing.scenarios.primaryTitle}
                  </p>
                  <p className="mt-1 text-[11px] leading-relaxed text-[#B7BDC6]">
                    {briefing.scenarios.primaryText}
                  </p>
                </div>

                <div className="rounded-xl border border-[#F6465D]/30 bg-[#F6465D]/[0.05] p-2.5">
                  <p className="text-[11px] font-bold text-[#FFD1D8]">
                    {briefing.scenarios.invalidationTitle}
                  </p>
                  <p className="mt-1 text-[11px] leading-relaxed text-[#B7BDC6]">
                    {briefing.scenarios.invalidationText}
                  </p>
                </div>
              </div>

              {/* Ordered Price Ladder (High -> Low) */}
              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-[#848E9C]">
                    <MapPin className="h-3 w-3 text-[#F0B90B]" />
                    Peta Level Harga (Atas → Bawah)
                  </span>
                  <span className="text-[10px] text-[#5E6673]">Jarak vs Live</span>
                </div>
                <div className="space-y-1.5">
                  {briefing.keyLevels.map((item) => {
                    const style = ladderKindStyle(item.kind);
                    const isLive = item.kind === 'LIVE';
                    return (
                      <div
                        key={item.id}
                        className={`flex items-center justify-between gap-2 rounded-xl border px-2.5 py-2 ${style.row}`}
                      >
                        <div className="flex min-w-0 items-center gap-2">
                          <span
                            className={`shrink-0 rounded px-1.5 py-0.5 font-mono tabular-nums text-[9px] font-extrabold ${style.badge}`}
                          >
                            {style.tag}
                          </span>
                          <div className="min-w-0">
                            <p
                              className={`truncate text-[11px] font-semibold ${
                                isLive ? 'text-[#F0B90B]' : 'text-[#EAECEF]'
                              }`}
                            >
                              {item.label}
                            </p>
                            <p className="truncate text-[10px] text-[#848E9C]">{item.sublabel}</p>
                          </div>
                        </div>
                        <div className="shrink-0 text-right font-mono tabular-nums">
                          <p className={`text-xs font-bold ${style.priceColor}`}>
                            {formatPrice(item.price)}
                          </p>
                          <p className="text-[10px] text-[#8B949E]">
                            {isLive
                              ? 'SEKARANG'
                              : `${item.distancePct >= 0 ? '+' : ''}${item.distancePct.toFixed(2)}%`}
                          </p>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Patterns */}
              {summary.patterns.length > 0 && (
                <div>
                  <span className="text-[10px] font-bold uppercase tracking-wider text-[#848E9C]">
                    Pola &amp; Struktur Terdeteksi
                  </span>
                  <ul className="mt-1.5 space-y-1.5">
                    {summary.patterns.map((pat) => (
                      <li
                        key={pat}
                        className="rounded-lg border border-[#2B3139] bg-[#0B0E11] px-2.5 py-2 text-[11px] text-[#EAECEF]"
                      >
                        {pat}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* TAB 3: DERIVATIF & WHALE */}
      {activeTab === 'DERIVATIVES' && (
        <div className="mt-3.5 space-y-3 cp-fade-in">
          {derivatives ? (
            <DerivativesSnapshotCard
              data={derivatives}
              plainSummary={briefing?.plainSummaries.derivatives}
              embedded
            />
          ) : (
            <div className="rounded-xl border border-dashed border-[#2B3139] bg-[#0B0E11] p-4 text-center text-xs text-[#848E9C]">
              Memuat data Funding Rate &amp; Open Interest live...
            </div>
          )}

          {/* Hyperliquid Whale Consensus Panel */}
          <div className="rounded-xl border border-[#2B3139] bg-[#0B0E11] p-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <Waves className="h-3.5 w-3.5 text-[#38BDF8]" />
                <span className="text-xs font-semibold text-[#EAECEF]">
                  Konsensus Whale Hyperliquid
                </span>
              </div>
              {hlConsensus && (
                <span
                  className={`font-mono tabular-nums rounded px-1.5 py-0.5 text-[10px] font-bold ${
                    hlConsensus.dominantSide === 'LONG'
                      ? 'bg-[#00C087]/18 text-[#00C087]'
                      : 'bg-[#F6465D]/18 text-[#F6465D]'
                  }`}
                >
                  {hlConsensus.dominantSide} {hlConsensus.dominancePct}%
                </span>
              )}
            </div>

            {hlLoading && !hlConsensus ? (
              <p className="mt-2 text-[11px] text-[#848E9C]">
                Memeriksa posisi terbuka mega-whale Hyperliquid...
              </p>
            ) : hlConsensus ? (
              <div className="mt-2 space-y-2">
                {briefing?.plainSummaries.whale && (
                  <p className="text-[11px] leading-relaxed text-[#B7BDC6]">
                    {briefing.plainSummaries.whale}
                  </p>
                )}
                {(() => {
                  const total = hlConsensus.longUsd + hlConsensus.shortUsd;
                  const longPct = total > 0 ? (hlConsensus.longUsd / total) * 100 : 50;
                  const shortPct = 100 - longPct;
                  return (
                    <>
                      <div className="flex items-center justify-between text-[11px] font-mono tabular-nums">
                        <span className="font-semibold text-[#00C087]">
                          Long {formatCompactUsd(hlConsensus.longUsd)} ({hlConsensus.longCount})
                        </span>
                        <span className="font-semibold text-[#F6465D]">
                          Short {formatCompactUsd(hlConsensus.shortUsd)} ({hlConsensus.shortCount})
                        </span>
                      </div>
                      <div className="flex h-2 w-full overflow-hidden rounded-full bg-[#1E2329]">
                        <div className="h-full bg-[#00C087]" style={{ width: `${longPct}%` }} />
                        <div className="h-full bg-[#F6465D]" style={{ width: `${shortPct}%` }} />
                      </div>
                    </>
                  );
                })()}
              </div>
            ) : (
              <p className="mt-2 text-[11px] text-[#848E9C]">
                Belum ada posisi aktif dari mega-whale Hyperliquid terpantau untuk koin ini.
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export function DerivativesSnapshotCard({
  data,
  plainSummary,
  embedded = false,
}: {
  data: DerivativesSnapshot;
  plainSummary?: string;
  embedded?: boolean;
}) {
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const fundingPos = data.fundingRate8h >= 0;
  const oiPos = data.openInterestChange24h >= 0;

  return (
    <div className={embedded ? '' : 'cp-card p-4'}>
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Zap className="h-4 w-4 text-[#F0B90B]" />
          <h3 className="text-xs font-semibold text-[#EAECEF] sm:text-sm">Derivatives Snapshot</h3>
        </div>
        <span
          className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[10px] font-semibold ${
            data.isMock
              ? 'bg-[#1E2329] text-[#848E9C]'
              : 'bg-[#00C087]/15 text-[#00C087]'
          }`}
        >
          {!data.isMock && <span className="h-1.5 w-1.5 rounded-full bg-[#00C087]" />}
          {data.isMock ? data.source : `LIVE · ${data.source}`}
        </span>
      </div>

      {plainSummary && !data.isMock && (
        <div className="mt-2.5 rounded-xl border border-[#38BDF8]/25 bg-[#38BDF8]/[0.06] px-3 py-2 text-[11px] leading-relaxed text-[#D2E8F8]">
          <span className="font-bold text-[#38BDF8]">Bahasa Gampang: </span>
          {plainSummary}
        </div>
      )}

      {data.isMock ? (
        <div className="mt-3 rounded-xl border border-dashed border-[#2B3139] bg-[#0B0E11] p-4 text-center text-xs text-[#848E9C]">
          Kontrak perpetual USDT untuk aset ini tidak tersedia di Gate.io / Bitget / Hyperliquid.
          Data derivatif tidak disimulasikan.
        </div>
      ) : (
        <>
          <div className="mt-3 grid grid-cols-2 gap-2.5">
            <div className="rounded-xl border border-[#2B3139] bg-[#0B0E11] p-3">
              <span className="text-[11px] text-[#848E9C]">Funding Rate (8h)</span>
              <p
                className={`font-mono tabular-nums mt-1 text-base font-bold sm:text-lg ${
                  fundingPos ? 'text-[#00C087]' : 'text-[#F6465D]'
                }`}
              >
                {fundingPos ? '+' : ''}
                {data.fundingRate8h.toFixed(4)}%
              </p>
              <p className="font-mono tabular-nums mt-0.5 text-[10px] text-[#5E6673]">
                Next: {formatCountdown(data.nextFundingTime, nowMs)}
              </p>
            </div>

            <div className="rounded-xl border border-[#2B3139] bg-[#0B0E11] p-3">
              <span className="text-[11px] text-[#848E9C]">Open Interest</span>
              <p className="font-mono tabular-nums mt-1 text-base font-bold text-[#EAECEF] sm:text-lg">
                {formatCompactUsd(data.openInterestUsd)}
              </p>
              {data.oiChangeAvailable ? (
                <p
                  className={`font-mono tabular-nums mt-0.5 text-[11px] font-semibold ${
                    oiPos ? 'text-[#00C087]' : 'text-[#F6465D]'
                  }`}
                >
                  {formatPercent(data.openInterestChange24h)} (24h)
                </p>
              ) : (
                <p className="mt-0.5 text-[10px] text-[#5E6673]">OI Live Aktif</p>
              )}
            </div>
          </div>

          {/* Long / Short Ratio Bar */}
          <div className="mt-3 rounded-xl border border-[#2B3139] bg-[#0B0E11] p-3">
            {data.longShortAvailable ? (
              <>
                <div className="mb-1.5 flex items-center justify-between gap-2 text-xs">
                  <span className="font-mono tabular-nums font-semibold text-[#00C087]">
                    Long {data.longRatioPercent.toFixed(1)}%
                  </span>
                  <span className="truncate text-[10px] text-[#848E9C]">L/S Account Ratio</span>
                  <span className="font-mono tabular-nums font-semibold text-[#F6465D]">
                    Short {data.shortRatioPercent.toFixed(1)}%
                  </span>
                </div>
                <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-[#1E2329]">
                  <div
                    className="h-full bg-[#00C087]"
                    style={{ width: `${data.longRatioPercent}%` }}
                  />
                  <div
                    className="h-full bg-[#F6465D]"
                    style={{ width: `${data.shortRatioPercent}%` }}
                  />
                </div>
              </>
            ) : (
              <p className="text-center text-[11px] text-[#848E9C]">
                Long/Short Account Ratio tidak dipublikasikan bursa ini untuk pair {data.symbol}.
              </p>
            )}
          </div>

          {/* 3-Exchange Funding Comparison (Gate.io vs Bitget vs Hyperliquid) */}
          {data.multiExchangeFunding && data.multiExchangeFunding.length >= 2 && (
            <div className="mt-3 rounded-xl border border-[#2B3139] bg-[#0B0E11] p-2.5">
              <span className="mb-1.5 block text-[10px] font-semibold uppercase tracking-wide text-[#848E9C]">
                Perbandingan Funding 8h Lintas Bursa
              </span>
              <div className="grid grid-cols-3 gap-1.5">
                {data.multiExchangeFunding.map((ex) => (
                  <div
                    key={ex.exchange}
                    className="rounded-lg border border-[#1E2329] bg-[#161A1E] px-2 py-1.5 text-center"
                  >
                    <span className="block text-[10px] text-[#848E9C]">{ex.exchange}</span>
                    <span
                      className={`font-mono tabular-nums text-[11px] font-bold ${
                        ex.fundingRate8h >= 0 ? 'text-[#00C087]' : 'text-[#F6465D]'
                      }`}
                    >
                      {ex.fundingRate8h >= 0 ? '+' : ''}
                      {ex.fundingRate8h.toFixed(4)}%
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}

export function MtfTrendMatrixCard({
  items,
  plainSummary,
}: {
  items: MtfTrendItem[];
  plainSummary?: string;
}) {
  const bullCount = items.filter((i) => i.trend === 'Bullish').length;
  const bearCount = items.filter((i) => i.trend === 'Bearish').length;

  const confluence =
    bullCount >= 3
      ? { label: `Konfluensi Bullish (${bullCount}/4 TF)`, style: 'bg-[#00C087]/15 text-[#00C087]' }
      : bearCount >= 3
        ? { label: `Konfluensi Bearish (${bearCount}/4 TF)`, style: 'bg-[#F6465D]/15 text-[#F6465D]' }
        : { label: 'Konfluensi Campuran / Transisi', style: 'bg-[#F0B90B]/15 text-[#F0B90B]' };

  return (
    <div className="cp-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Layers className="h-4 w-4 text-[#F0B90B]" />
          <h2 className="text-sm font-semibold text-[#EAECEF]">Multi-Timeframe (MTF) Trend Matrix</h2>
        </div>
        <span className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold ${confluence.style}`}>
          {confluence.label}
        </span>
      </div>

      {plainSummary && (
        <div className="mt-2.5 rounded-xl border border-[#38BDF8]/25 bg-[#38BDF8]/[0.06] px-3 py-2 text-[11px] leading-relaxed text-[#D2E8F8]">
          <span className="font-bold text-[#38BDF8]">Kesimpulan Cepat: </span>
          {plainSummary}
        </div>
      )}

      <div className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        {items.map((item) => {
          const trendColor =
            item.trend === 'Bullish'
              ? 'text-[#00C087] bg-[#00C087]/15'
              : item.trend === 'Bearish'
                ? 'text-[#F6465D] bg-[#F6465D]/15'
                : 'text-[#F0B90B] bg-[#F0B90B]/15';

          return (
            <div
              key={item.timeframe}
              className="rounded-xl border border-[#2B3139] bg-[#0B0E11] p-3"
            >
              <div className="flex items-center justify-between">
                <span className="font-mono tabular-nums text-xs font-bold uppercase text-[#EAECEF]">
                  {item.timeframe}
                </span>
                <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${trendColor}`}>
                  {item.trend}
                </span>
              </div>
              <p className="font-mono tabular-nums mt-2 text-xs text-[#EAECEF]">
                RSI: <strong>{item.rsi.toFixed(1)}</strong>
              </p>
              <p className="mt-1 truncate text-[11px] text-[#848E9C]">{item.emaAlignment}</p>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function LiquidationClustersCard({
  clusters,
  plainSummary,
}: {
  clusters: LiquidationCluster[];
  plainSummary?: string;
}) {
  return (
    <div className="cp-card p-4">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Crosshair className="h-4 w-4 text-[#F0B90B]" />
          <h2 className="text-sm font-semibold text-[#EAECEF]">
            Liquidation Clusters (Stop-Hunt Zones)
          </h2>
        </div>
        <span className="text-[11px] text-[#848E9C]">Estimasi 25x &amp; 50x</span>
      </div>

      {plainSummary && (
        <div className="mt-2.5 rounded-xl border border-[#F0B90B]/25 bg-[#F0B90B]/[0.06] px-3 py-2 text-[11px] leading-relaxed text-[#FDE68A]">
          <span className="font-bold text-[#F0B90B]">Artinya: </span>
          {plainSummary}
        </div>
      )}

      <div className="mt-3 space-y-2">
        {clusters.map((c) => {
          const isShortLiq = c.side === 'SHORT_LIQ';
          return (
            <div
              key={`${c.side}-${c.leverage}`}
              className="rounded-xl border border-[#2B3139] bg-[#0B0E11] p-2.5"
            >
              <div className="flex items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2">
                  <span
                    className={`rounded px-1.5 py-0.5 font-mono tabular-nums text-[10px] font-bold ${
                      isShortLiq
                        ? 'bg-[#F6465D]/15 text-[#F6465D]'
                        : 'bg-[#00C087]/15 text-[#00C087]'
                    }`}
                  >
                    {isShortLiq ? `SHORT LIQ ${c.leverage}` : `LONG LIQ ${c.leverage}`}
                  </span>
                  <span className="font-mono tabular-nums font-semibold text-[#EAECEF]">
                    {formatPrice(c.price)}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <span
                    className={`font-mono tabular-nums text-[11px] ${
                      isShortLiq ? 'text-[#F6465D]' : 'text-[#00C087]'
                    }`}
                  >
                    {formatPercent(c.distancePercent)}
                  </span>
                  <span className="font-mono tabular-nums font-semibold text-[#F0B90B]">
                    {formatCompactUsd(c.estimatedVolumeUsd)}
                  </span>
                </div>
              </div>
              <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[#1E2329]">
                <div
                  className={`h-full rounded-full ${isShortLiq ? 'bg-[#F6465D]' : 'bg-[#00C087]'}`}
                  style={{ width: `${c.intensity}%` }}
                />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
