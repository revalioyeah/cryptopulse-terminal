import { useMemo, useState } from 'react';
import {
  Activity,
  Award,
  ChevronDown,
  ChevronUp,
  FlaskConical,
  ListChecks,
  ShieldCheck,
  Sparkles,
  Wand2,
} from 'lucide-react';
import type {
  BacktestExitMode,
  BacktestResult,
  BacktestStrategyId,
  Coin,
  Timeframe,
  TradeDirection,
} from '../../types';
import { useBinanceKlinesQuery } from '../../hooks/useMarketQueries';
import { optimizeBacktestSetup } from '../../services/backtestEngine';
import { compareBacktestStrategies } from '../../services/setupAdvisor';
import { useAppStore } from '../../store/useAppStore';
import { formatPercent, formatPrice } from '../../utils/format';
import { EquityCurveChart } from './EquityCurveChart';

interface BacktestPanelProps {
  coin: Coin;
  onApplyToSetup: (result: BacktestResult) => void;
}

const STRATEGIES: Array<{ id: BacktestStrategyId; label: string; desc: string }> = [
  {
    id: 'high_conviction',
    label: 'High-Conviction (EMA + MACD + RSI)',
    desc: 'Strategi utama Scanner Pro: trend EMA 20/50 + ekspansi MACD + RSI sehat.',
  },
  {
    id: 'smc_sweep',
    label: 'SMC Liquidity Sweep Reclaim',
    desc: 'Deteksi sweep swing high/low 15-bar dengan rejection wick ≥42% searah EMA50.',
  },
  {
    id: 'ema_pullback',
    label: 'EMA 20/50 Pullback',
    desc: 'Ikuti trend EMA 20/50 saat retest dinamis di area nilai.',
  },
  {
    id: 'breakout_volume',
    label: 'Breakout + Volume Spike',
    desc: 'Breakout high/low 20-bar dengan konfirmasi lonjakan volume ≥1.35x.',
  },
  {
    id: 'rsi_reversal',
    label: 'RSI Reversal',
    desc: 'Pembalikan arah saat RSI keluar dari zona jenuh (<33 / >67).',
  },
];

const TF_OPTIONS: Array<{ id: Timeframe; label: string }> = [
  { id: '15m', label: '15m' },
  { id: '1h', label: '1H' },
  { id: '4h', label: '4H' },
  { id: '1d', label: '1D' },
];

type DirFilterUi = 'ALL' | TradeDirection;

function formatTradeDate(unixSec: number): string {
  const d = new Date(unixSec * 1000);
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  return `${dd}/${mm} ${hh}:${mi}`;
}

export function BacktestPanel({ coin, onApplyToSetup }: BacktestPanelProps) {
  const pushToast = useAppStore((s) => s.pushToast);

  const [strategy, setStrategy] = useState<BacktestStrategyId>('high_conviction');
  const [timeframe, setTimeframe] = useState<Timeframe>('4h');
  const [dirFilter, setDirFilter] = useState<DirFilterUi>('ALL');
  const [exitMode, setExitMode] = useState<BacktestExitMode>('PARTIAL_BE');
  const [targetRR, setTargetRR] = useState<number>(2.5);
  const [atrMultiplier, setAtrMultiplier] = useState<number>(1.85);
  const [showTradeLog, setShowTradeLog] = useState<boolean>(false);

  const candleLimit = timeframe === '4h' || timeframe === '1d' ? 1000 : 750;
  const klinesQuery = useBinanceKlinesQuery(coin.symbol, timeframe, candleLimit, coin.price);
  // Strictly evaluate backtest on closed historical bars (anti-repaint)
  const candles = useMemo(() => {
    const raw = klinesQuery.data?.candles ?? [];
    return raw.length > 60 ? raw.slice(0, -1) : raw;
  }, [klinesQuery.data?.candles]);

  const activeDirFilter = dirFilter === 'ALL' ? undefined : dirFilter;

  const comparison = useMemo(() => {
    if (candles.length < 80) return [];
    return compareBacktestStrategies(
      candles,
      coin.symbol,
      timeframe,
      targetRR,
      atrMultiplier,
      activeDirFilter,
      exitMode,
    );
  }, [candles, coin.symbol, timeframe, targetRR, atrMultiplier, activeDirFilter, exitMode]);

  const result = useMemo<BacktestResult | null>(() => {
    const found = comparison.find((c) => c.strategy === strategy);
    return found?.result ?? null;
  }, [comparison, strategy]);

  const bestItem = comparison[0] ?? null;

  const handleAutoOptimize = () => {
    if (candles.length < 80) return;
    const pick = optimizeBacktestSetup(
      candles,
      coin.symbol,
      timeframe,
      activeDirFilter,
      exitMode,
    );
    if (!pick) return;
    setStrategy(pick.strategy);
    setTargetRR(pick.targetRR);
    setAtrMultiplier(pick.atrMultiplier);
    pushToast(
      `Auto-Optimize Selesai (${coin.baseAsset} ${timeframe.toUpperCase()})`,
      `Terbaik anti-overfit: ${STRATEGIES.find((s) => s.id === pick.strategy)?.label ?? pick.strategy} · R:R 1:${pick.targetRR} · ATR ${pick.atrMultiplier}x · Grade ${pick.result.grade} (OOS ${pick.result.oos.verdict}).`,
      pick.result.oos.verdict === 'ROBUST' ? 'success' : 'info',
    );
  };

  const gradeBadge = (grade: BacktestResult['grade']) => {
    if (grade === 'A+' || grade === 'A') return 'bg-[#00C087]/20 text-[#00C087] border-[#00C087]/40';
    if (grade === 'B+' || grade === 'B') return 'bg-[#F0B90B]/15 text-[#F0B90B] border-[#F0B90B]/40';
    return 'bg-[#F6465D]/15 text-[#F6465D] border-[#F6465D]/40';
  };

  const oosBadge = (verdict: BacktestResult['oos']['verdict']) => {
    if (verdict === 'ROBUST') return 'bg-[#00C087]/15 text-[#00C087] border-[#00C087]/40';
    if (verdict === 'MODERATE') return 'bg-[#F0B90B]/15 text-[#F0B90B] border-[#F0B90B]/40';
    if (verdict === 'LIMITED') return 'bg-[#38BDF8]/15 text-[#38BDF8] border-[#38BDF8]/40';
    if (verdict === 'OVERFIT') return 'bg-[#F6465D]/15 text-[#F6465D] border-[#F6465D]/40';
    return 'bg-[#1E2329] text-[#848E9C] border-[#2B3139]';
  };

  const oosLabel = (verdict: BacktestResult['oos']['verdict']) => {
    if (verdict === 'ROBUST') return 'OOS ROBUST ✅';
    if (verdict === 'MODERATE') return 'OOS MODERAT';
    if (verdict === 'LIMITED') return 'OOS TERBATAS ⚠️';
    if (verdict === 'OVERFIT') return 'RISIKO OVERFIT ⚠️';
    return 'SAMPEL MINIM';
  };

  const recentTrades = useMemo(
    () => (result ? [...result.trades].reverse().slice(0, 15) : []),
    [result],
  );

  return (
    <section aria-label="Backtest-First Strategy Engine" className="cp-card p-4">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#2B3139] pb-3">
        <div className="flex items-center gap-2">
          <FlaskConical className="h-4 w-4 text-[#F0B90B]" />
          <div>
            <h2 className="text-sm font-semibold text-[#EAECEF]">
              Institutional Backtest Setup Engine ({coin.baseAsset}/USDT)
            </h2>
            <p className="text-[11px] text-[#848E9C]">
              Anti look-ahead · Fee 0.1% + Slippage 0.04% · Walk-Forward 70/30 OOS · {candles.length}{' '}
              bar tertutup real
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            id="btn-auto-optimize-bt"
            type="button"
            disabled={candles.length < 80}
            onClick={handleAutoOptimize}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[#38BDF8]/50 bg-[#38BDF8]/10 px-3 text-xs font-semibold text-[#38BDF8] transition hover:bg-[#38BDF8] hover:text-[#0B0E11] disabled:opacity-50"
          >
            <Wand2 className="h-3.5 w-3.5" />
            <span>Auto-Optimize</span>
          </button>

          {bestItem &&
            bestItem.strategy !== strategy &&
            bestItem.result.profitFactor > (result?.profitFactor ?? 0) && (
              <button
                type="button"
                onClick={() => setStrategy(bestItem.strategy)}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[#00C087]/50 bg-[#00C087]/10 px-3 text-xs font-semibold text-[#00C087] transition hover:bg-[#00C087] hover:text-[#0B0E11]"
              >
                <Award className="h-3.5 w-3.5" />
                <span>
                  Terbaik: {bestItem.label} ({bestItem.result.grade})
                </span>
              </button>
            )}

          {result && (
            <button
              id="btn-apply-backtest"
              type="button"
              onClick={() => onApplyToSetup(result)}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-[#F0B90B] px-3.5 text-xs font-semibold text-[#0B0E11] transition hover:bg-[#F0B90B]/90"
            >
              <Sparkles className="h-3.5 w-3.5" />
              <span>1-Klik Terapkan ke Setup</span>
            </button>
          )}
        </div>
      </div>

      {/* Controls Row 1 */}
      <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <label
            htmlFor="bt-strategy"
            className="mb-1 block text-[11px] font-medium uppercase tracking-wide text-[#848E9C]"
          >
            Preset Strategi (5 Engine)
          </label>
          <select
            id="bt-strategy"
            value={strategy}
            onChange={(e) => setStrategy(e.target.value as BacktestStrategyId)}
            className="min-h-[42px] w-full rounded-xl border border-[#2B3139] bg-[#0B0E11] px-3 text-xs font-medium text-[#EAECEF] focus:border-[#F0B90B] focus:outline-none"
          >
            {STRATEGIES.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>
        </div>

        <div>
          <span className="mb-1 block text-[11px] font-medium uppercase tracking-wide text-[#848E9C]">
            Timeframe
          </span>
          <div className="grid grid-cols-4 gap-1 rounded-xl border border-[#2B3139] bg-[#0B0E11] p-1">
            {TF_OPTIONS.map((tf) => (
              <button
                key={tf.id}
                type="button"
                onClick={() => setTimeframe(tf.id)}
                className={`font-mono tabular-nums min-h-[34px] rounded-lg text-xs font-semibold transition ${
                  timeframe === tf.id
                    ? 'bg-[#F0B90B] text-[#0B0E11]'
                    : 'text-[#848E9C] hover:text-[#EAECEF]'
                }`}
              >
                {tf.label}
              </button>
            ))}
          </div>
        </div>

        <div>
          <span className="mb-1 block text-[11px] font-medium uppercase tracking-wide text-[#848E9C]">
            Filter Arah (Directional)
          </span>
          <div className="grid grid-cols-3 gap-1 rounded-xl border border-[#2B3139] bg-[#0B0E11] p-1">
            {(['ALL', 'LONG', 'SHORT'] as DirFilterUi[]).map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => setDirFilter(d)}
                className={`min-h-[34px] rounded-lg text-[11px] font-semibold transition ${
                  dirFilter === d
                    ? d === 'LONG'
                      ? 'bg-[#00C087] text-[#0B0E11]'
                      : d === 'SHORT'
                        ? 'bg-[#F6465D] text-white'
                        : 'bg-[#F0B90B] text-[#0B0E11]'
                    : 'text-[#848E9C] hover:text-[#EAECEF]'
                }`}
              >
                {d === 'ALL' ? 'Semua' : d}
              </button>
            ))}
          </div>
        </div>

        <div>
          <span className="mb-1 block text-[11px] font-medium uppercase tracking-wide text-[#848E9C]">
            Manajemen Exit
          </span>
          <div className="grid grid-cols-2 gap-1 rounded-xl border border-[#2B3139] bg-[#0B0E11] p-1">
            <button
              type="button"
              onClick={() => setExitMode('PARTIAL_BE')}
              className={`min-h-[34px] rounded-lg px-2 text-[11px] font-semibold transition ${
                exitMode === 'PARTIAL_BE'
                  ? 'bg-[#00C087] text-[#0B0E11]'
                  : 'text-[#848E9C] hover:text-[#EAECEF]'
              }`}
            >
              TP1 40% + BE
            </button>
            <button
              type="button"
              onClick={() => setExitMode('FIXED_RR')}
              className={`min-h-[34px] rounded-lg px-2 text-[11px] font-semibold transition ${
                exitMode === 'FIXED_RR'
                  ? 'bg-[#F0B90B] text-[#0B0E11]'
                  : 'text-[#848E9C] hover:text-[#EAECEF]'
              }`}
            >
              Fixed R:R
            </button>
          </div>
        </div>
      </div>

      {/* Controls Row 2: Sliders */}
      <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="rounded-xl border border-[#2B3139] bg-[#0B0E11] px-3 py-2">
          <label
            htmlFor="bt-rr"
            className="flex justify-between text-[11px] font-medium uppercase tracking-wide text-[#848E9C]"
          >
            <span>Target R:R Utama (TP2)</span>
            <span className="font-mono tabular-nums font-bold text-[#EAECEF]">
              1 : {targetRR.toFixed(1)}
            </span>
          </label>
          <input
            id="bt-rr"
            type="range"
            min={1.2}
            max={4.0}
            step={0.1}
            value={targetRR}
            onChange={(e) => setTargetRR(Number(e.target.value))}
            className="mt-1.5 h-2 w-full cursor-pointer accent-[#F0B90B]"
          />
        </div>

        <div className="rounded-xl border border-[#2B3139] bg-[#0B0E11] px-3 py-2">
          <label
            htmlFor="bt-atr"
            className="flex justify-between text-[11px] font-medium uppercase tracking-wide text-[#848E9C]"
          >
            <span>ATR Multiplier (Stop Loss)</span>
            <span className="font-mono tabular-nums font-bold text-[#EAECEF]">
              {atrMultiplier.toFixed(1)}x ATR
            </span>
          </label>
          <input
            id="bt-atr"
            type="range"
            min={0.8}
            max={3.0}
            step={0.1}
            value={atrMultiplier}
            onChange={(e) => setAtrMultiplier(Number(e.target.value))}
            className="mt-1.5 h-2 w-full cursor-pointer accent-[#F0B90B]"
          />
        </div>
      </div>

      {/* 5-Strategy Quick Comparison Strip */}
      {comparison.length > 0 && (
        <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-5">
          {comparison.map((item, idx) => {
            const selected = item.strategy === strategy;
            const isTop = idx === 0;
            return (
              <button
                key={item.strategy}
                type="button"
                onClick={() => setStrategy(item.strategy)}
                className={`flex min-h-[48px] items-center justify-between gap-2 rounded-xl border px-2.5 py-2 text-left transition ${
                  selected
                    ? 'border-[#F0B90B] bg-[#F0B90B]/10'
                    : 'border-[#2B3139] bg-[#0B0E11] hover:border-[#F0B90B]/40'
                }`}
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-1">
                    <span className="truncate text-[11px] font-semibold text-[#EAECEF]">
                      {item.label}
                    </span>
                    {isTop && (
                      <span className="shrink-0 rounded bg-[#00C087]/15 px-1 py-0.5 text-[9px] font-bold uppercase text-[#00C087]">
                        Top
                      </span>
                    )}
                  </div>
                  <p className="font-mono tabular-nums text-[10px] text-[#848E9C]">
                    PF {item.result.profitFactor.toFixed(2)} · {item.result.totalTrades}t ·{' '}
                    {item.result.oos.verdict === 'ROBUST'
                      ? 'OOS✅'
                      : item.result.oos.verdict === 'LIMITED'
                        ? 'OOS~'
                        : item.result.oos.verdict === 'OVERFIT'
                          ? 'OOS⚠️'
                          : 'OOS·'}
                  </p>
                </div>
                <span
                  className={`font-mono tabular-nums shrink-0 rounded-md border px-1.5 py-0.5 text-[11px] font-bold ${gradeBadge(
                    item.result.grade,
                  )}`}
                >
                  {item.result.grade}
                </span>
              </button>
            );
          })}
        </div>
      )}

      {/* Results Summary */}
      {result ? (
        <div className="mt-3.5 space-y-3">
          {/* Live Closed-Bar Signal + Walk-Forward OOS Banner */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#2B3139] bg-[#0B0E11] px-3 py-2.5">
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <Activity
                className={`h-4 w-4 shrink-0 ${
                  result.liveSignalStatus === 'ACTIVE_NOW'
                    ? 'text-[#00C087]'
                    : result.liveSignalStatus === 'RECENT_3BARS'
                      ? 'text-[#F0B90B]'
                      : 'text-[#848E9C]'
                }`}
              />
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span
                    className={`rounded px-1.5 py-0.5 text-[10px] font-bold uppercase ${
                      result.liveSignalStatus === 'ACTIVE_NOW'
                        ? 'bg-[#00C087]/20 text-[#00C087]'
                        : result.liveSignalStatus === 'RECENT_3BARS'
                          ? 'bg-[#F0B90B]/15 text-[#F0B90B]'
                          : 'bg-[#1E2329] text-[#848E9C]'
                    }`}
                  >
                    {result.liveSignalStatus === 'ACTIVE_NOW'
                      ? `SINYAL ${result.suggestedDirection} AKTIF SEKARANG`
                      : result.liveSignalStatus === 'RECENT_3BARS'
                        ? `TRIGGER ${result.suggestedDirection} <3 BAR`
                        : `BIAS ${result.suggestedDirection} (STANDBY)`}
                  </span>
                  <span className="text-[11px] text-[#EAECEF]">{result.liveSignalNote}</span>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-[10px] font-bold ${oosBadge(
                  result.oos.verdict,
                )}`}
              >
                <ShieldCheck className="h-3 w-3" />
                {oosLabel(result.oos.verdict)}
              </span>
              <span className="font-mono tabular-nums text-[10px] text-[#848E9C]">
                IS(70%): {result.oos.inSampleExpectancyR >= 0 ? '+' : ''}
                {result.oos.inSampleExpectancyR}R ({result.oos.inSampleTrades}t) · OOS(30%):{' '}
                {result.oos.outOfSampleExpectancyR >= 0 ? '+' : ''}
                {result.oos.outOfSampleExpectancyR}R ({result.oos.outOfSampleTrades}t, PF{' '}
                {result.oos.outOfSampleProfitFactor.toFixed(2)})
              </span>
            </div>
          </div>

          {/* 8 KPI Cards */}
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 lg:grid-cols-8">
            <div className="rounded-xl border border-[#2B3139] bg-[#0B0E11] p-2.5">
              <span className="text-[10px] uppercase tracking-wider text-[#848E9C]">Grade</span>
              <div className="mt-1">
                <span
                  className={`font-mono tabular-nums inline-block rounded-lg border px-2 py-0.5 text-sm font-bold ${gradeBadge(
                    result.grade,
                  )}`}
                >
                  {result.grade}
                </span>
              </div>
              <p className="font-mono tabular-nums mt-0.5 text-[10px] text-[#5E6673]">
                {result.totalTrades} trade
              </p>
            </div>

            <div className="rounded-xl border border-[#2B3139] bg-[#0B0E11] p-2.5">
              <span className="text-[10px] uppercase tracking-wider text-[#848E9C]">Win Rate</span>
              <p className="font-mono tabular-nums mt-1 text-sm font-bold text-[#EAECEF]">
                {result.winRate.toFixed(1)}%
              </p>
              <p className="font-mono tabular-nums text-[10px] text-[#5E6673]">
                {result.wins}W / {result.losses}L
                {result.partialBeCount > 0 ? ` (${result.partialBeCount} BE)` : ''}
              </p>
            </div>

            <div className="rounded-xl border border-[#2B3139] bg-[#0B0E11] p-2.5">
              <span className="text-[10px] uppercase tracking-wider text-[#848E9C]">
                Profit Factor
              </span>
              <p
                className={`font-mono tabular-nums mt-1 text-sm font-bold ${
                  result.profitFactor >= 1.3
                    ? 'text-[#00C087]'
                    : result.profitFactor >= 1
                      ? 'text-[#F0B90B]'
                      : 'text-[#F6465D]'
                }`}
              >
                {result.profitFactor.toFixed(2)}
              </p>
              <p className="font-mono tabular-nums text-[10px] text-[#5E6673]">
                Sharpe {result.sharpeRatio.toFixed(2)}
              </p>
            </div>

            <div className="rounded-xl border border-[#2B3139] bg-[#0B0E11] p-2.5">
              <span className="text-[10px] uppercase tracking-wider text-[#848E9C]">
                Expectancy
              </span>
              <p
                className={`font-mono tabular-nums mt-1 text-sm font-bold ${
                  result.expectancyR >= 0 ? 'text-[#00C087]' : 'text-[#F6465D]'
                }`}
              >
                {result.expectancyR >= 0 ? '+' : ''}
                {result.expectancyR.toFixed(2)}R
              </p>
              <p className="font-mono tabular-nums text-[10px] text-[#5E6673]">
                Avg {result.avgHoldBars} bar
              </p>
            </div>

            <div className="rounded-xl border border-[#2B3139] bg-[#0B0E11] p-2.5">
              <span className="text-[10px] uppercase tracking-wider text-[#848E9C]">Net PnL</span>
              <p
                className={`font-mono tabular-nums mt-1 text-sm font-bold ${
                  result.netPnlPercent >= 0 ? 'text-[#00C087]' : 'text-[#F6465D]'
                }`}
              >
                {formatPercent(result.netPnlPercent)}
              </p>
              <p className="font-mono tabular-nums text-[10px] text-[#5E6673]">
                OOS {result.oos.outOfSampleExpectancyR >= 0 ? '+' : ''}
                {result.oos.outOfSampleExpectancyR}R
              </p>
            </div>

            <div className="rounded-xl border border-[#2B3139] bg-[#0B0E11] p-2.5">
              <span className="text-[10px] uppercase tracking-wider text-[#848E9C]">
                Max DD / Streak
              </span>
              <p className="font-mono tabular-nums mt-1 text-sm font-bold text-[#F6465D]">
                -{result.maxDrawdownPercent.toFixed(1)}%
              </p>
              <p className="font-mono tabular-nums text-[10px] text-[#5E6673]">
                Max {result.maxConsecutiveLosses}x loss
              </p>
            </div>

            <div className="rounded-xl border border-[#2B3139] bg-[#0B0E11] p-2.5">
              <span className="text-[10px] uppercase tracking-wider text-[#848E9C]">
                L / S Edge
              </span>
              <p className="font-mono tabular-nums mt-1 text-[11px] font-bold text-[#00C087]">
                L {result.longWinRate.toFixed(0)}% · PF {result.longProfitFactor.toFixed(1)}
              </p>
              <p className="font-mono tabular-nums text-[11px] font-bold text-[#F6465D]">
                S {result.shortWinRate.toFixed(0)}% · PF {result.shortProfitFactor.toFixed(1)}
              </p>
            </div>

            <div className="rounded-xl border border-[#2B3139] bg-[#0B0E11] p-2.5">
              <span className="text-[10px] uppercase tracking-wider text-[#848E9C]">Saran</span>
              <p
                className={`mt-1 text-xs font-bold ${
                  result.suggestedDirection === 'LONG' ? 'text-[#00C087]' : 'text-[#F6465D]'
                }`}
              >
                {result.suggestedDirection}
              </p>
              <p className="font-mono tabular-nums truncate text-[10px] text-[#848E9C]">
                SL {formatPrice(result.suggestedStopLoss)}
              </p>
            </div>
          </div>

          {/* Equity Curve */}
          <div>
            <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#848E9C]">
              <span>
                Equity Curve (Base 100 · Risk 1%/Trade ·{' '}
                {exitMode === 'PARTIAL_BE' ? 'TP1 40% + SL→BE' : 'Fixed R:R'} · Time-Stop 48b)
              </span>
              <span className="font-mono tabular-nums">
                Akhir: {(100 + result.netPnlPercent).toFixed(2)}
              </span>
            </div>
            <EquityCurveChart points={result.equityCurve} height={155} />
          </div>

          {/* Collapsible Historical Trade Audit Log */}
          <div className="rounded-xl border border-[#2B3139] bg-[#0B0E11] p-3">
            <button
              type="button"
              onClick={() => setShowTradeLog((prev) => !prev)}
              className="flex w-full items-center justify-between gap-2 text-left"
            >
              <div className="flex items-center gap-2">
                <ListChecks className="h-4 w-4 text-[#F0B90B]" />
                <span className="text-xs font-semibold text-[#EAECEF]">
                  Audit Riwayat Trade Backtest ({recentTrades.length} dari {result.totalTrades}{' '}
                  trade terakhir)
                </span>
              </div>
              <span className="inline-flex items-center gap-1 text-[11px] text-[#848E9C]">
                {showTradeLog ? 'Tutup' : 'Lihat Log Trade'}
                {showTradeLog ? (
                  <ChevronUp className="h-3.5 w-3.5" />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5" />
                )}
              </span>
            </button>

            {showTradeLog && (
              <div className="cp-scrollbar mt-2.5 max-h-56 overflow-x-auto overflow-y-auto">
                {recentTrades.length === 0 ? (
                  <p className="py-3 text-center text-xs text-[#848E9C]">
                    Belum ada trade yang terpicu pada konfigurasi ini.
                  </p>
                ) : (
                  <table className="w-full min-w-[560px] text-left text-[11px]">
                    <thead>
                      <tr className="border-b border-[#2B3139] text-[10px] uppercase text-[#848E9C]">
                        <th className="py-1.5 pr-2">Entry</th>
                        <th className="py-1.5 pr-2">Arah</th>
                        <th className="py-1.5 pr-2">Harga Entry → Exit</th>
                        <th className="py-1.5 pr-2">Durasi</th>
                        <th className="py-1.5 pr-2">Hasil</th>
                        <th className="py-1.5 text-right">Net R</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#1E2329]">
                      {recentTrades.map((t, i) => (
                        <tr key={`${t.entryTime}-${i}`} className="text-[#EAECEF]">
                          <td className="font-mono tabular-nums py-1.5 pr-2 text-[#848E9C]">
                            {formatTradeDate(t.entryTime)}
                          </td>
                          <td className="py-1.5 pr-2">
                            <span
                              className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                                t.direction === 'LONG'
                                  ? 'bg-[#00C087]/15 text-[#00C087]'
                                  : 'bg-[#F6465D]/15 text-[#F6465D]'
                              }`}
                            >
                              {t.direction}
                            </span>
                          </td>
                          <td className="font-mono tabular-nums py-1.5 pr-2">
                            {formatPrice(t.entryPrice)} → {formatPrice(t.exitPrice)}
                          </td>
                          <td className="font-mono tabular-nums py-1.5 pr-2 text-[#848E9C]">
                            {t.holdBars ?? 1} bar
                          </td>
                          <td className="py-1.5 pr-2">
                            <span
                              className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                                t.outcome === 'WIN'
                                  ? 'bg-[#00C087]/15 text-[#00C087]'
                                  : t.outcome === 'PARTIAL_BE'
                                    ? 'bg-[#F0B90B]/15 text-[#F0B90B]'
                                    : t.outcome === 'TIMEOUT'
                                      ? 'bg-[#1E2329] text-[#848E9C]'
                                      : 'bg-[#F6465D]/15 text-[#F6465D]'
                              }`}
                            >
                              {t.outcome === 'PARTIAL_BE' ? 'TP1 + BE' : t.outcome}
                            </span>
                          </td>
                          <td
                            className={`font-mono tabular-nums py-1.5 text-right font-bold ${
                              t.rMultiple > 0
                                ? 'text-[#00C087]'
                                : t.rMultiple < 0
                                  ? 'text-[#F6465D]'
                                  : 'text-[#848E9C]'
                            }`}
                          >
                            {t.rMultiple >= 0 ? '+' : ''}
                            {t.rMultiple.toFixed(2)}R
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className="mt-4 rounded-xl border border-[#2B3139] bg-[#0B0E11] p-6 text-center text-xs text-[#848E9C]">
          Memuat candle historis untuk simulasi backtest...
        </div>
      )}
    </section>
  );
}
