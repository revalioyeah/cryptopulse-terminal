import { useState } from 'react';
import {
  Bot,
  CandlestickChart,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Play,
  Power,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  XCircle,
} from 'lucide-react';
import type {
  AutoSignalMode,
  AutoSignalRule,
  BacktestGrade,
  FuturesSignalTier,
  ScannerDirectionFilter,
  ScannerSensitivity,
  ScannerUniverseScope,
} from '../../types';
import { useAutoScanner } from '../../hooks/useAutoScanner';
import { runAiScreenerRanking } from '../../services/adapters/aiCopilotAdapter';
import { useAppStore } from '../../store/useAppStore';
import { useSettingsStore } from '../../store/useSettingsStore';
import { useTradingStore } from '../../store/useTradingStore';
import { formatPrice, formatShortTime } from '../../utils/format';
import { AiCopilotCard } from '../shared/AiCopilotCard';
import { SpotFunnelPanel } from './SpotFunnelPanel';
import { CoinLogo } from '../ui/CoinLogo';

const COOLDOWN_OPTIONS = [
  { label: '2 Menit', value: 120 },
  { label: '5 Menit', value: 300 },
  { label: '15 Menit', value: 900 },
  { label: '1 Jam', value: 3600 },
  { label: '4 Jam', value: 14400 },
];

const INTERVAL_OPTIONS = [
  { label: 'Tiap 1 Menit', value: 60 },
  { label: 'Tiap 3 Menit', value: 180 },
  { label: 'Tiap 5 Menit', value: 300 },
  { label: 'Tiap 15 Menit', value: 900 },
];

const RULE_OPTIONS: Array<{ value: AutoSignalRule; label: string }> = [
  { value: 'HIGH_CONVICTION', label: 'High-Conviction (HTF + EMA + ADX + MACD)' },
  { value: 'MOMENTUM_BREAKOUT', label: 'Momentum Breakout + Vol Spike Real' },
  { value: 'EMA_PULLBACK', label: 'EMA 20/50 Pullback Confirmation' },
  { value: 'RSI_OVERSOLD_BOUNCE', label: 'RSI Reversal + Divergence (Long/Short)' },
];

const MIN_VOLUME_OPTIONS = [
  { label: 'Min Vol $2M', value: 2_000_000 },
  { label: 'Min Vol $5M', value: 5_000_000 },
  { label: 'Min Vol $10M', value: 10_000_000 },
  { label: 'Min Vol $25M', value: 25_000_000 },
  { label: 'Min Vol $50M', value: 50_000_000 },
];

const GRADE_OPTIONS: BacktestGrade[] = ['B', 'B+', 'A', 'A+'];

const SENSITIVITY_OPTIONS: Array<{
  id: ScannerSensitivity;
  label: string;
  desc: string;
  minScore: number;
  minPf: number;
  minGrade: BacktestGrade;
}> = [
  {
    id: 'STRICT',
    label: 'Strict',
    desc: 'Ketat (A+ ≥82, A ≥72)',
    minScore: 72,
    minPf: 1.25,
    minGrade: 'A',
  },
  {
    id: 'BALANCED',
    label: 'Balanced',
    desc: 'Default (A+ ≥78, A ≥65, B ≥55)',
    minScore: 65,
    minPf: 1.05,
    minGrade: 'B+',
  },
  {
    id: 'AGGRESSIVE',
    label: 'Aggressive',
    desc: 'Luas (A+ ≥74, A ≥60, B ≥50)',
    minScore: 60,
    minPf: 0.95,
    minGrade: 'B',
  },
];

type AuditTierFilter = 'ALL' | FuturesSignalTier;

function formatPatternTag(pattern?: string): string | null {
  if (!pattern) return null;
  if (pattern === 'OB_FVG') return 'OB+FVG';
  if (pattern === 'SR_FLIP') return 'S-R Flip';
  if (pattern === 'DEMAND_BOUNCE') return 'Demand Bounce';
  if (pattern === 'SUPPLY_REJECTION') return 'Supply Reject';
  if (pattern === 'EMA_VWAP_PULLBACK') return 'EMA/VWAP';
  if (pattern === 'OB') return 'Order Block';
  if (pattern === 'OTE') return 'Fib OTE';
  if (pattern === 'FVG_ONLY') return 'FVG Only';
  return pattern;
}

export function AutoSignalBotPanel() {
  const {
    scannerConfig,
    scannerLogs,
    isScanning,
    progressText,
    progressPct,
    lastScanAt,
    lastFuturesReport,
    lastSpotFunnelReport,
    updateScannerConfig,
    scanNow,
    resendSignalToTelegram,
    saveSpotCandidateToJournal,
  } = useAutoScanner();

  const clearScannerLogs = useTradingStore((s) => s.clearScannerLogs);
  const openAnalysis = useAppStore((s) => s.openAnalysis);
  const openSetupForCoin = useAppStore((s) => s.openSetupForCoin);
  const openSettingsModal = useAppStore((s) => s.openSettingsModal);
  const aiNewsConfig = useSettingsStore((s) => s.aiNewsConfig);
  const [showAuditList, setShowAuditList] = useState(true);
  const [auditTierFilter, setAuditTierFilter] = useState<AuditTierFilter>('ALL');

  const activeAiKey = (
    aiNewsConfig.apiKey ||
    aiNewsConfig.apiKeys?.[aiNewsConfig.provider] ||
    ''
  ).trim();
  const isAiKeyReady = aiNewsConfig.enabled && activeAiKey.length > 0;
  const aiProviderName =
    aiNewsConfig.provider === 'YETA'
      ? 'Yeta'
      : aiNewsConfig.provider === 'DEEPSEEK'
        ? 'DeepSeek'
        : aiNewsConfig.provider === 'GROQ'
          ? 'Groq'
          : 'Gemini';
  const aiAutoRankOn = scannerConfig.aiAutoRank !== false;
  const aiGateOn = Boolean(scannerConfig.aiGateEnabled);

  const activeSensitivity: ScannerSensitivity = scannerConfig.sensitivity ?? 'BALANCED';
  const isBoth = scannerConfig.mode === 'BOTH';
  const showFutures = scannerConfig.mode === 'FUTURES' || isBoth;
  const showSpot = scannerConfig.mode === 'SPOT_DCA' || isBoth;
  const isFutures = showFutures;

  const filteredAudits = lastFuturesReport
    ? lastFuturesReport.audits.filter((a) =>
        auditTierFilter === 'ALL' ? true : a.tier === auditTierFilter,
      )
    : [];

  return (
    <section aria-label="Auto-Signal Scanner Bot" className="cp-card p-4">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#2B3139] pb-3.5">
        <div className="flex items-center gap-2.5">
          <div
            className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border ${
              scannerConfig.enabled
                ? 'border-[#00C087]/50 bg-[#00C087]/15 text-[#00C087]'
                : 'border-[#2B3139] bg-[#0B0E11] text-[#F0B90B]'
            }`}
          >
            <Bot className="h-5 w-5" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-semibold text-[#EAECEF]">
                Auto-Signal Scanner Pro
              </h2>
              <span
                className={`rounded px-1.5 py-0.5 text-[10px] font-bold uppercase ${
                  scannerConfig.enabled
                    ? 'bg-[#00C087]/15 text-[#00C087]'
                    : 'bg-[#1E2329] text-[#848E9C]'
                }`}
              >
                {scannerConfig.enabled ? 'AKTIF DI BACKGROUND' : 'STANDBY'}
              </span>
            </div>
            <p className="text-xs text-[#848E9C]">
              {isBoth
                ? 'Dual Engine Aktif: Tiered Futures Pro (40 Pair · 1000b 4H · OB+FVG/S-R Flip/EMA · Skor 0-100) + Spot Funnel 100 Coin.'
                : showFutures
                  ? 'Tiered Weighted Futures Pro (40 Pair · 1000b 4H): Tier A+ (≥78), Tier A (65-77), Watchlist B (55-64) + HTF Mode Range Guard.'
                  : 'Spot Funnel 100 Coin: Outperformance vs BTC → Tokenomic MCap/FDV → Trend 1D/4H Real → Layak Watchlist + 3-Layer DCA.'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => updateScannerConfig({ enabled: !scannerConfig.enabled })}
            className={`inline-flex min-h-[40px] items-center gap-2 rounded-xl px-3.5 text-xs font-semibold transition ${
              scannerConfig.enabled
                ? 'bg-[#00C087] text-[#0B0E11] hover:bg-[#00C087]/90'
                : 'border border-[#2B3139] bg-[#1E2329] text-[#EAECEF] hover:border-[#F0B90B]/60'
            }`}
          >
            <Power className="h-3.5 w-3.5" />
            <span>{scannerConfig.enabled ? 'Matikan Auto-Scan' : 'Aktifkan Auto-Scan'}</span>
          </button>

          <button
            id="btn-scan-now"
            type="button"
            disabled={isScanning}
            onClick={() => void scanNow(true)}
            className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-[#F0B90B] px-3.5 text-xs font-semibold text-[#0B0E11] transition hover:bg-[#F0B90B]/90 disabled:opacity-60"
          >
            <Play className={`h-3.5 w-3.5 ${isScanning ? 'animate-pulse' : ''}`} />
            <span>
              {isScanning
                ? 'Memindai...'
                : isBoth
                  ? 'Scan Futures + Spot'
                  : showFutures
                    ? 'Scan Futures Pro'
                    : 'Scan Funnel 100 Coin'}
            </span>
          </button>
        </div>
      </div>

      {/* Live Scanning Progress Bar */}
      {isScanning && (
        <div className="mt-3 rounded-xl border border-[#F0B90B]/30 bg-[#F0B90B]/5 p-2.5">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="truncate font-medium text-[#F0B90B]">
              {progressText || 'Memvalidasi data real Binance...'}
            </span>
            <span className="font-mono tabular-nums shrink-0 font-bold text-[#F0B90B]">
              {progressPct}%
            </span>
          </div>
          <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-[#0B0E11]">
            <div
              className="h-full rounded-full bg-[#F0B90B] transition-all duration-300"
              style={{ width: `${Math.max(8, progressPct)}%` }}
            />
          </div>
        </div>
      )}

      {/* Mode Switch + Primary Controls */}
      <div className="mt-3.5 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {/* Mode Switch */}
        <div>
          <label className="mb-1.5 block text-[11px] font-medium uppercase tracking-wide text-[#848E9C]">
            Mode Scanner
          </label>
          <div className="grid grid-cols-3 gap-1 rounded-xl border border-[#2B3139] bg-[#0B0E11] p-1">
            {(['BOTH', 'FUTURES', 'SPOT_DCA'] as AutoSignalMode[]).map((m) => {
              const active = scannerConfig.mode === m;
              return (
                <button
                  key={m}
                  id={`btn-scanner-mode-${m.toLowerCase()}`}
                  type="button"
                  onClick={() => updateScannerConfig({ mode: m })}
                  className={`min-h-[36px] rounded-lg px-1.5 text-[11px] font-semibold transition ${
                    active ? 'bg-[#F0B90B] text-[#0B0E11]' : 'text-[#848E9C] hover:text-[#EAECEF]'
                  }`}
                >
                  {m === 'BOTH' ? 'Futures+Spot' : m === 'FUTURES' ? 'Futures' : 'Spot 100'}
                </button>
              );
            })}
          </div>
        </div>

        {isFutures ? (
          <>
            {/* Trigger Rule */}
            <div>
              <label
                htmlFor="scanner-rule"
                className="mb-1.5 block text-[11px] font-medium uppercase tracking-wide text-[#848E9C]"
              >
                Metode / Strategi
              </label>
              <select
                id="scanner-rule"
                value={scannerConfig.rule}
                onChange={(e) => updateScannerConfig({ rule: e.target.value as AutoSignalRule })}
                className="min-h-[44px] w-full rounded-xl border border-[#2B3139] bg-[#0B0E11] px-3 text-xs font-medium text-[#EAECEF] focus:border-[#F0B90B] focus:outline-none"
              >
                {RULE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            {/* Direction & Timeframe */}
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label
                  htmlFor="scanner-direction"
                  className="mb-1.5 block text-[11px] font-medium uppercase tracking-wide text-[#848E9C]"
                >
                  Arah
                </label>
                <select
                  id="scanner-direction"
                  value={scannerConfig.directionFilter}
                  onChange={(e) =>
                    updateScannerConfig({
                      directionFilter: e.target.value as ScannerDirectionFilter,
                    })
                  }
                  className="min-h-[44px] w-full rounded-xl border border-[#2B3139] bg-[#0B0E11] px-2.5 text-xs font-medium text-[#EAECEF] focus:border-[#F0B90B] focus:outline-none"
                >
                  <option value="BOTH">Long &amp; Short</option>
                  <option value="LONG_ONLY">Long Saja</option>
                  <option value="SHORT_ONLY">Short Saja</option>
                </select>
              </div>
              <div>
                <label
                  htmlFor="scanner-tf"
                  className="mb-1.5 block text-[11px] font-medium uppercase tracking-wide text-[#848E9C]"
                >
                  Timeframe
                </label>
                <select
                  id="scanner-tf"
                  value={scannerConfig.timeframe}
                  onChange={(e) =>
                    updateScannerConfig({
                      timeframe: e.target.value as '15m' | '1h' | '4h',
                    })
                  }
                  className="font-mono tabular-nums min-h-[44px] w-full rounded-xl border border-[#2B3139] bg-[#0B0E11] px-2.5 text-xs font-medium text-[#EAECEF] focus:border-[#F0B90B] focus:outline-none"
                >
                  <option value="15m">15m (HTF 1H)</option>
                  <option value="1h">1H (HTF 4H)</option>
                  <option value="4h">4H (HTF 1D)</option>
                </select>
              </div>
            </div>

            {/* Scope & Min Volume */}
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label
                  htmlFor="scanner-scope"
                  className="mb-1.5 block text-[11px] font-medium uppercase tracking-wide text-[#848E9C]"
                >
                  Target Scan
                </label>
                <select
                  id="scanner-scope"
                  value={scannerConfig.universeScope}
                  onChange={(e) =>
                    updateScannerConfig({
                      universeScope: e.target.value as ScannerUniverseScope,
                    })
                  }
                  className="min-h-[44px] w-full rounded-xl border border-[#2B3139] bg-[#0B0E11] px-2.5 text-xs font-medium text-[#EAECEF] focus:border-[#F0B90B] focus:outline-none"
                >
                  <option value="TOP_100">Top 100 Vol</option>
                  <option value="ALL_LIQUID">Semua Likuid</option>
                  <option value="WATCHLIST">Watchlist</option>
                </select>
              </div>
              <div>
                <label
                  htmlFor="scanner-minvol"
                  className="mb-1.5 block text-[11px] font-medium uppercase tracking-wide text-[#848E9C]"
                >
                  Likuiditas
                </label>
                <select
                  id="scanner-minvol"
                  value={scannerConfig.minVolume24hUsd}
                  onChange={(e) =>
                    updateScannerConfig({ minVolume24hUsd: Number(e.target.value) })
                  }
                  className="font-mono tabular-nums min-h-[44px] w-full rounded-xl border border-[#2B3139] bg-[#0B0E11] px-2.5 text-xs font-medium text-[#EAECEF] focus:border-[#F0B90B] focus:outline-none"
                >
                  {MIN_VOLUME_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </>
        ) : (
          <>
            {/* Spot Funnel Quality Gates */}
            <div>
              <label
                htmlFor="scanner-float"
                className="mb-1.5 block text-[11px] font-medium uppercase tracking-wide text-[#848E9C]"
              >
                Min Float Tokenomic (MCap/FDV)
              </label>
              <select
                id="scanner-float"
                value={scannerConfig.minMcapFdvRatio}
                onChange={(e) =>
                  updateScannerConfig({ minMcapFdvRatio: Number(e.target.value) })
                }
                className="font-mono tabular-nums min-h-[44px] w-full rounded-xl border border-[#2B3139] bg-[#0B0E11] px-3 text-xs font-medium text-[#EAECEF] focus:border-[#F0B90B] focus:outline-none"
              >
                <option value={0.45}>≥ 45% Circulating (Agresif)</option>
                <option value={0.55}>≥ 55% Circulating (Standar Pro)</option>
                <option value={0.65}>≥ 65% Circulating (Ketat)</option>
                <option value={0.75}>≥ 75% Circulating (Anti-Dilusi)</option>
              </select>
            </div>

            <div>
              <label
                htmlFor="scanner-spot-score"
                className="mb-1.5 block text-[11px] font-medium uppercase tracking-wide text-[#848E9C]"
              >
                Min Skor Layak Watchlist
              </label>
              <select
                id="scanner-spot-score"
                value={scannerConfig.minSpotScore}
                onChange={(e) =>
                  updateScannerConfig({ minSpotScore: Number(e.target.value) })
                }
                className="font-mono tabular-nums min-h-[44px] w-full rounded-xl border border-[#2B3139] bg-[#0B0E11] px-3 text-xs font-medium text-[#EAECEF] focus:border-[#F0B90B] focus:outline-none"
              >
                <option value={60}>≥ 60 / 100 (Moderat)</option>
                <option value={68}>≥ 68 / 100 (Standar Pro)</option>
                <option value={74}>≥ 74 / 100 (Selektif)</option>
                <option value={80}>≥ 80 / 100 (Core Tier Only)</option>
              </select>
            </div>

            <div>
              <label
                htmlFor="scanner-spot-budget"
                className="mb-1.5 block text-[11px] font-medium uppercase tracking-wide text-[#848E9C]"
              >
                Budget DCA / Setup (USDT)
              </label>
              <input
                id="scanner-spot-budget"
                type="number"
                min={50}
                step={50}
                value={scannerConfig.defaultSpotBudget}
                onChange={(e) =>
                  updateScannerConfig({
                    defaultSpotBudget: Math.max(50, Number(e.target.value) || 500),
                  })
                }
                className="font-mono tabular-nums min-h-[44px] w-full rounded-xl border border-[#2B3139] bg-[#0B0E11] px-3 text-xs font-medium text-[#EAECEF] focus:border-[#F0B90B] focus:outline-none"
              />
            </div>
          </>
        )}
      </div>

      {/* Second Row: Quality Gates + Interval/Cooldown + Auto Checkboxes */}
      <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {isFutures ? (
          <>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label
                  htmlFor="scanner-min-grade"
                  className="mb-1.5 block text-[11px] font-medium uppercase tracking-wide text-[#848E9C]"
                >
                  Min Grade BT
                </label>
                <select
                  id="scanner-min-grade"
                  value={scannerConfig.minBacktestGrade}
                  onChange={(e) =>
                    updateScannerConfig({
                      minBacktestGrade: e.target.value as BacktestGrade,
                    })
                  }
                  className="font-mono tabular-nums min-h-[42px] w-full rounded-xl border border-[#2B3139] bg-[#0B0E11] px-2.5 text-xs font-medium text-[#EAECEF] focus:border-[#F0B90B] focus:outline-none"
                >
                  {GRADE_OPTIONS.map((g) => (
                    <option key={g} value={g}>
                      Grade ≥ {g}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label
                  htmlFor="scanner-min-score"
                  className="mb-1.5 block text-[11px] font-medium uppercase tracking-wide text-[#848E9C]"
                >
                  Min Skor
                </label>
                <select
                  id="scanner-min-score"
                  value={scannerConfig.minConfluenceScore}
                  onChange={(e) =>
                    updateScannerConfig({ minConfluenceScore: Number(e.target.value) })
                  }
                  className="font-mono tabular-nums min-h-[42px] w-full rounded-xl border border-[#2B3139] bg-[#0B0E11] px-2.5 text-xs font-medium text-[#EAECEF] focus:border-[#F0B90B] focus:outline-none"
                >
                  <option value={55}>≥ 55/100</option>
                  <option value={65}>≥ 65/100</option>
                  <option value={72}>≥ 72/100</option>
                  <option value={80}>≥ 80/100</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label
                  htmlFor="scanner-pf"
                  className="mb-1.5 block text-[11px] font-medium uppercase tracking-wide text-[#848E9C]"
                >
                  Min PF
                </label>
                <select
                  id="scanner-pf"
                  value={scannerConfig.minProfitFactor}
                  onChange={(e) =>
                    updateScannerConfig({ minProfitFactor: Number(e.target.value) })
                  }
                  className="font-mono tabular-nums min-h-[42px] w-full rounded-xl border border-[#2B3139] bg-[#0B0E11] px-2.5 text-xs font-medium text-[#EAECEF] focus:border-[#F0B90B] focus:outline-none"
                >
                  <option value={1.0}>PF ≥ 1.00</option>
                  <option value={1.15}>PF ≥ 1.15</option>
                  <option value={1.3}>PF ≥ 1.30</option>
                  <option value={1.5}>PF ≥ 1.50</option>
                </select>
              </div>
              <div>
                <label
                  htmlFor="scanner-lev"
                  className="mb-1.5 block text-[11px] font-medium uppercase tracking-wide text-[#848E9C]"
                >
                  Leverage
                </label>
                <select
                  id="scanner-lev"
                  value={scannerConfig.defaultLeverage}
                  onChange={(e) =>
                    updateScannerConfig({ defaultLeverage: Number(e.target.value) })
                  }
                  className="font-mono tabular-nums min-h-[42px] w-full rounded-xl border border-[#2B3139] bg-[#0B0E11] px-2.5 text-xs font-medium text-[#EAECEF] focus:border-[#F0B90B] focus:outline-none"
                >
                  <option value={3}>3x (Aman)</option>
                  <option value={5}>5x (Standar)</option>
                  <option value={8}>8x</option>
                  <option value={10}>10x</option>
                </select>
              </div>
            </div>
          </>
        ) : (
          <div className="flex items-center rounded-xl border border-[#2B3139] bg-[#0B0E11] px-3 py-2 text-xs text-[#848E9C] sm:col-span-2">
            <div>
              <span className="font-semibold text-[#EAECEF]">Urutan Saringan Ketat 4 Tahap:</span>{' '}
              <span className="text-[#F0B90B]">100 Coin</span> →{' '}
              <span className="text-[#EAECEF]">Outperformance BTC</span> →{' '}
              <span className="text-[#38BDF8]">Tokenomic Float/FDV</span> →{' '}
              <span className="text-[#A78BFA]">Trend 1D+4H Real</span> →{' '}
              <span className="text-[#00C087]">Layak Watchlist</span>
            </div>
          </div>
        )}

        {/* Interval & Anti-Spam Cooldown */}
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label
              htmlFor="scanner-interval"
              className="mb-1.5 block text-[11px] font-medium uppercase tracking-wide text-[#848E9C]"
            >
              Interval
            </label>
            <select
              id="scanner-interval"
              value={scannerConfig.intervalSeconds}
              onChange={(e) =>
                updateScannerConfig({ intervalSeconds: Number(e.target.value) })
              }
              className="font-mono tabular-nums min-h-[42px] w-full rounded-xl border border-[#2B3139] bg-[#0B0E11] px-2.5 text-xs font-medium text-[#EAECEF] focus:border-[#F0B90B] focus:outline-none"
            >
              {INTERVAL_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label
              htmlFor="scanner-cooldown"
              className="mb-1.5 block text-[11px] font-medium uppercase tracking-wide text-[#848E9C]"
            >
              Cooldown
            </label>
            <select
              id="scanner-cooldown"
              value={scannerConfig.cooldownSeconds}
              onChange={(e) =>
                updateScannerConfig({ cooldownSeconds: Number(e.target.value) })
              }
              className="font-mono tabular-nums min-h-[42px] w-full rounded-xl border border-[#2B3139] bg-[#0B0E11] px-2.5 text-xs font-medium text-[#EAECEF] focus:border-[#F0B90B] focus:outline-none"
            >
              {COOLDOWN_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Auto-actions Checkboxes */}
        <div className="flex flex-col justify-center gap-1.5 rounded-xl border border-[#2B3139] bg-[#0B0E11] px-3 py-2">
          {isFutures ? (
            <label className="flex min-h-[26px] cursor-pointer items-center gap-2 text-xs text-[#EAECEF]">
              <input
                type="checkbox"
                checked={scannerConfig.requireBtcAlignment}
                onChange={(e) =>
                  updateScannerConfig({ requireBtcAlignment: e.target.checked })
                }
                className="h-4 w-4 rounded accent-[#F0B90B]"
              />
              <span>Wajib Searah HTF BTC</span>
            </label>
          ) : (
            <label className="flex min-h-[26px] cursor-pointer items-center gap-2 text-xs text-[#EAECEF]">
              <input
                type="checkbox"
                checked={scannerConfig.autoAddWatchlist}
                onChange={(e) =>
                  updateScannerConfig({ autoAddWatchlist: e.target.checked })
                }
                className="h-4 w-4 rounded accent-[#00C087]"
              />
              <span>Auto-masuk Watchlist</span>
            </label>
          )}
          <label className="flex min-h-[26px] cursor-pointer items-center gap-2 text-xs text-[#EAECEF]">
            <input
              type="checkbox"
              checked={scannerConfig.autoSendTelegram}
              onChange={(e) => updateScannerConfig({ autoSendTelegram: e.target.checked })}
              className="h-4 w-4 rounded accent-[#F0B90B]"
            />
            <span>Auto-kirim Telegram</span>
          </label>
          <label className="flex min-h-[26px] cursor-pointer items-center gap-2 text-xs text-[#EAECEF]">
            <input
              type="checkbox"
              checked={scannerConfig.autoSaveJournal}
              onChange={(e) => updateScannerConfig({ autoSaveJournal: e.target.checked })}
              className="h-4 w-4 rounded accent-[#F0B90B]"
            />
            <span>Auto-simpan Jurnal</span>
          </label>
        </div>
      </div>

      {/* Sensitivity Preset Bar for Futures (Strict / Balanced Default / Aggressive) */}
      {isFutures && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#2B3139] bg-[#0B0E11] px-3 py-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wide text-[#848E9C]">
              Sensitivitas Filter:
            </span>
            <div className="grid grid-cols-3 gap-1 rounded-lg border border-[#2B3139] bg-[#161A1E] p-0.5">
              {SENSITIVITY_OPTIONS.map((opt) => {
                const selected = activeSensitivity === opt.id;
                return (
                  <button
                    key={opt.id}
                    id={`btn-sensitivity-${opt.id.toLowerCase()}`}
                    type="button"
                    onClick={() =>
                      updateScannerConfig({
                        sensitivity: opt.id,
                        minConfluenceScore: opt.minScore,
                        minProfitFactor: opt.minPf,
                        minBacktestGrade: opt.minGrade,
                      })
                    }
                    className={`min-h-[30px] rounded-md px-2.5 text-[11px] font-semibold transition ${
                      selected
                        ? 'bg-[#F0B90B] text-[#0B0E11]'
                        : 'text-[#848E9C] hover:text-[#EAECEF]'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>
          <span className="text-[11px] text-[#848E9C]">
            {SENSITIVITY_OPTIONS.find((o) => o.id === activeSensitivity)?.desc} · Telegram &amp; Auto-Save: Tier A+ &amp; A
          </span>
        </div>
      )}

      {/* Stage-2 AI Auto-Validator & Soft Gate Strip */}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-[#38BDF8]/25 bg-[#0B0E11] px-3 py-2.5">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <div className="flex items-center gap-1.5">
            <Sparkles className="h-3.5 w-3.5 text-[#38BDF8]" />
            <span className="text-[11px] font-semibold uppercase tracking-wide text-[#EAECEF]">
              Validasi AI Tahap-2:
            </span>
          </div>

          <label className="flex min-h-[28px] cursor-pointer items-center gap-2 text-xs text-[#EAECEF]">
            <input
              id="chk-scanner-ai-autorank"
              type="checkbox"
              checked={aiAutoRankOn}
              onChange={(e) =>
                updateScannerConfig({
                  aiAutoRank: e.target.checked,
                  ...(e.target.checked ? {} : { aiGateEnabled: false }),
                })
              }
              className="h-4 w-4 rounded accent-[#38BDF8]"
            />
            <span>AI Auto-Rank (Top 3 + News)</span>
          </label>

          <label
            className={`flex min-h-[28px] items-center gap-2 text-xs ${
              aiAutoRankOn
                ? 'cursor-pointer text-[#EAECEF]'
                : 'cursor-not-allowed text-[#5E6673]'
            }`}
            title="Jika aktif, hanya kandidat yang terpilih AI Top 1–3 yang dikirim ke Telegram & Auto-Simpan Jurnal (fallback otomatis ke engine jika AI sedang sibuk)."
          >
            <input
              id="chk-scanner-ai-gate"
              type="checkbox"
              disabled={!aiAutoRankOn}
              checked={aiAutoRankOn && aiGateOn}
              onChange={(e) => updateScannerConfig({ aiGateEnabled: e.target.checked })}
              className="h-4 w-4 rounded accent-[#F0B90B] disabled:opacity-40"
            />
            <span>AI Soft Gate (Filter TG/Jurnal)</span>
          </label>
        </div>

        <div className="flex items-center gap-2">
          {isAiKeyReady ? (
            <span className="inline-flex items-center gap-1 rounded-lg border border-[#00C087]/35 bg-[#00C087]/10 px-2 py-1 text-[10px] font-semibold text-[#00C087]">
              <Sparkles className="h-3 w-3" />
              {aiAutoRankOn
                ? `Otomatis · ${aiProviderName}${aiGateOn ? ' · Gate ON' : ''}`
                : `Siap · ${aiProviderName} (Auto-Rank OFF)`}
            </span>
          ) : (
            <button
              type="button"
              onClick={() => openSettingsModal('AI')}
              className="inline-flex min-h-[30px] items-center gap-1 rounded-lg border border-[#F0B90B]/40 bg-[#F0B90B]/10 px-2.5 text-[10px] font-semibold text-[#F0B90B] transition hover:bg-[#F0B90B] hover:text-[#0B0E11]"
            >
              <Sparkles className="h-3 w-3" />
              <span>Aktifkan API Key AI</span>
            </button>
          )}
        </div>
      </div>

      {/* Mode-Specific Diagnostic Output */}
      {isFutures && lastFuturesReport && (
        <div className="mt-4 rounded-xl border border-[#2B3139] bg-[#0B0E11] p-3">
          <button
            type="button"
            onClick={() => setShowAuditList((prev) => !prev)}
            className="flex w-full flex-wrap items-center justify-between gap-2 text-left"
          >
            <div className="flex flex-wrap items-center gap-2">
              <ShieldAlert className="h-4 w-4 text-[#F0B90B]" />
              <span className="text-xs font-semibold text-[#EAECEF]">
                Audit Tiered Futures ({lastFuturesReport.timeframe.toUpperCase()} / HTF{' '}
                {lastFuturesReport.htfTimeframe.toUpperCase()} · {lastFuturesReport.sensitivity})
              </span>
              <span className="font-mono tabular-nums rounded bg-[#00C087]/15 px-1.5 py-0.5 text-[10px] font-bold text-[#00C087]">
                A+: {lastFuturesReport.tierAPlusCount}
              </span>
              <span className="font-mono tabular-nums rounded bg-[#38BDF8]/15 px-1.5 py-0.5 text-[10px] font-bold text-[#38BDF8]">
                A: {lastFuturesReport.tierACount}
              </span>
              <span className="font-mono tabular-nums rounded bg-[#F0B90B]/15 px-1.5 py-0.5 text-[10px] font-bold text-[#F0B90B]">
                Watchlist B: {lastFuturesReport.tierBCount}
              </span>
              <span
                className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                  lastFuturesReport.btcHtfTrend === 'Bullish'
                    ? 'bg-[#00C087]/15 text-[#00C087]'
                    : lastFuturesReport.btcHtfTrend === 'Bearish'
                      ? 'bg-[#F6465D]/15 text-[#F6465D]'
                      : 'bg-[#1E2329] text-[#848E9C]'
                }`}
              >
                BTC HTF: {lastFuturesReport.btcHtfTrend}
              </span>
            </div>
            <span className="inline-flex items-center gap-1 text-[11px] text-[#848E9C]">
              {showAuditList ? 'Sembunyikan' : 'Lihat Detail'}
              {showAuditList ? (
                <ChevronUp className="h-3.5 w-3.5" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5" />
              )}
            </span>
          </button>

          {/* Compact Filter Funnel Counter Strip */}
          {lastFuturesReport.funnel && (
            <div className="mt-2.5 flex flex-wrap items-center gap-1.5 rounded-lg border border-white/[0.06] bg-[#161A1E] px-2.5 py-1.5 font-mono tabular-nums text-[10px] text-[#848E9C]">
              <span className="font-semibold text-[#EAECEF]">
                {lastFuturesReport.funnel.evaluated} Pair
              </span>
              <span>→</span>
              <span>{lastFuturesReport.funnel.volatilityOk} Volatilitas OK</span>
              <span>→</span>
              <span>{lastFuturesReport.funnel.structureValid} Struktur Valid</span>
              <span>→</span>
              <span>{lastFuturesReport.funnel.poiReady} POI Siap</span>
              <span>→</span>
              <span className="font-bold text-[#00C087]">
                {lastFuturesReport.funnel.tierAPlus + lastFuturesReport.funnel.tierA} Setup Lolos
              </span>
              {lastFuturesReport.funnel.tierBWatchlist > 0 && (
                <span className="font-semibold text-[#F0B90B]">
                  (+{lastFuturesReport.funnel.tierBWatchlist} Watchlist B)
                </span>
              )}
            </div>
          )}

          {/* Auto-Populated Stage-2 AI Summary Banner (runs automatically with scan when AI enabled) */}
          {lastFuturesReport.aiSummary && (
            <div className="mt-2.5 rounded-xl border border-[#38BDF8]/35 bg-[#161A1E] p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <Sparkles className="h-3.5 w-3.5 text-[#38BDF8]" />
                  <span className="text-xs font-bold text-[#EAECEF]">
                    AI Auto-Rank Top Picks (Futures + News)
                  </span>
                  <span className="rounded bg-[#38BDF8]/15 px-1.5 py-0.5 text-[10px] font-semibold text-[#38BDF8]">
                    {lastFuturesReport.aiSummary.providerLabel}
                  </span>
                  {lastFuturesReport.aiSummary.gatedOutCount ? (
                    <span className="rounded bg-[#F0B90B]/15 px-1.5 py-0.5 text-[10px] font-semibold text-[#F0B90B]">
                      🛡️ Soft Gate: {lastFuturesReport.aiSummary.gatedOutCount} sinyal ditahan
                    </span>
                  ) : null}
                </div>
                <span className="font-mono tabular-nums text-[10px] text-[#5E6673]">
                  {formatShortTime(lastFuturesReport.aiSummary.generatedAt)}
                </span>
              </div>
              <p className="mt-1.5 text-xs font-medium text-[#EAECEF]">
                {lastFuturesReport.aiSummary.headline}
              </p>
              {lastFuturesReport.aiSummary.picks.length > 0 && (
                <div className="mt-2 grid grid-cols-1 gap-1.5 sm:grid-cols-3">
                  {lastFuturesReport.aiSummary.picks.map((pick, idx) => (
                    <button
                      key={pick.symbol}
                      type="button"
                      onClick={() => openAnalysis(pick.symbol)}
                      className="rounded-lg border border-[#38BDF8]/30 bg-[#0B0E11] p-2 text-left transition hover:border-[#F0B90B]/60"
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="rounded bg-[#38BDF8]/20 px-1.5 py-0.5 font-mono text-[10px] font-bold text-[#38BDF8]">
                          ✨ AI TOP #{idx + 1}
                        </span>
                        <span className="truncate text-[11px] font-bold text-[#EAECEF]">
                          {pick.label}
                        </span>
                      </div>
                      <p className="mt-1 line-clamp-2 text-[11px] text-[#848E9C]">{pick.reason}</p>
                    </button>
                  ))}
                </div>
              )}
              {lastFuturesReport.aiSummary.actionPlan && (
                <p className="mt-2 rounded-lg border border-[#F0B90B]/25 bg-[#F0B90B]/8 px-2.5 py-1.5 text-[11px] text-[#F0B90B]">
                  <span className="font-semibold">Aksi Prioritas:</span>{' '}
                  {lastFuturesReport.aiSummary.actionPlan}
                </p>
              )}
            </div>
          )}

          {/* Fallback On-Demand AI Top-3 Futures Screener Ranking (when Auto-Rank was off or skipped) */}
          {!lastFuturesReport.aiSummary &&
            lastFuturesReport.audits.some((a) => a.tier !== 'REJECTED') && (
              <div className="mt-2.5">
                <AiCopilotCard
                  title="AI Ranking Top 3 Setup Futures Terbaik"
                  subtitle="Bandingkan semua kandidat Tier A+/A/B + OOS + Whale HL dalam 1 klik"
                  buttonLabel="Pilih Top 3 (AI)"
                  contextKey={`bot-fut:${lastFuturesReport.scannedAt}:${lastFuturesReport.timeframe}:${lastFuturesReport.sensitivity}`}
                  compact
                  onSelectPickSymbol={(sym) => openAnalysis(sym)}
                  onRun={(forceRefresh) => {
                    const candidates = lastFuturesReport.audits
                      .filter((a) => a.tier !== 'REJECTED')
                      .slice(0, 12)
                      .map((a) => ({
                        symbol: a.symbol,
                        baseAsset: a.baseAsset,
                        directionOrTier: `${a.direction} · Tier ${a.tier}`,
                        score: a.confluenceScore,
                        detail: `POI ${a.poiLabel ?? a.poiKind ?? 'N/A'} | SL ${a.slPercent ?? 0}% | R:R 1:${a.rrToResistance.toFixed(1)} | BT ${a.backtestGrade} (OOS ${a.oosVerdict ?? 'N/A'}, PF ${a.profitFactor}) | HTF ${a.htfTrend} | BTC ${a.btcAligned ? 'Searah' : 'Lawan'}${a.whaleNote ? ` | ${a.whaleNote}` : ''}${a.regimeWarning ? ` | Warn: ${a.regimeWarning}` : ''}`,
                      }));
                    return runAiScreenerRanking({
                      config: aiNewsConfig,
                      scopeLabel: `Futures Pro Scanner (${lastFuturesReport.timeframe.toUpperCase()} · ${lastFuturesReport.sensitivity})`,
                      btcContext: `BTC HTF ${lastFuturesReport.btcHtfTrend}`,
                      candidates,
                      forceRefresh,
                    });
                  }}
                />
              </div>
            )}

          {showAuditList && (
            <>
              {/* Audit Tier Filter Pills */}
              <div className="mt-2.5 flex flex-wrap items-center gap-1">
                {(
                  [
                    { id: 'ALL', label: `Semua (${lastFuturesReport.audits.length})` },
                    { id: 'A+', label: `Tier A+ (${lastFuturesReport.tierAPlusCount})` },
                    { id: 'A', label: `Tier A (${lastFuturesReport.tierACount})` },
                    { id: 'B', label: `Watchlist B (${lastFuturesReport.tierBCount})` },
                    {
                      id: 'REJECTED',
                      label: `Ditolak (${lastFuturesReport.audits.filter((x) => x.tier === 'REJECTED').length})`,
                    },
                  ] as const
                ).map((pill) => (
                  <button
                    key={pill.id}
                    type="button"
                    onClick={() => setAuditTierFilter(pill.id)}
                    className={`font-mono tabular-nums min-h-[28px] rounded-lg px-2 text-[10px] font-semibold transition ${
                      auditTierFilter === pill.id
                        ? 'bg-[#F0B90B] text-[#0B0E11]'
                        : 'bg-[#161A1E] text-[#848E9C] hover:text-[#EAECEF]'
                    }`}
                  >
                    {pill.label}
                  </button>
                ))}
              </div>

              <div className="cp-scrollbar mt-2 max-h-64 space-y-1.5 overflow-y-auto pr-1">
                {filteredAudits.length === 0 ? (
                  <p className="py-3 text-center text-[11px] text-[#5E6673]">
                    Tidak ada kandidat pada kategori tier ini.
                  </p>
                ) : (
                  filteredAudits.map((a) => {
                    const tierBadgeClass =
                      a.tier === 'A+'
                        ? 'bg-[#00C087] text-[#0B0E11]'
                        : a.tier === 'A'
                          ? 'bg-[#38BDF8]/20 text-[#38BDF8] border border-[#38BDF8]/40'
                          : a.tier === 'B'
                            ? 'bg-[#F0B90B]/15 text-[#F0B90B] border border-[#F0B90B]/40'
                            : 'bg-[#1E2329] text-[#848E9C]';
                    const patternTag = formatPatternTag(a.patternType);

                    return (
                      <div
                        key={a.symbol}
                        className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-xs ${
                          a.tier === 'A+'
                            ? 'border-[#00C087]/50 bg-[#00C087]/8'
                            : a.tier === 'A'
                              ? 'border-[#38BDF8]/40 bg-[#38BDF8]/5'
                              : a.tier === 'B'
                                ? 'border-[#F0B90B]/35 bg-[#F0B90B]/5'
                                : 'border-[#2B3139] bg-[#161A1E]/80'
                        }`}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            {a.passed ? (
                              <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#00C087]" />
                            ) : a.tier === 'B' ? (
                              <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-[#F0B90B]" />
                            ) : (
                              <XCircle className="h-3.5 w-3.5 shrink-0 text-[#F6465D]" />
                            )}
                            <span className={`font-mono tabular-nums rounded px-1.5 py-0.5 text-[10px] font-bold ${tierBadgeClass}`}>
                              {a.tier === 'B' ? 'Watch B' : a.tier === 'REJECTED' ? 'Skip' : `Tier ${a.tier}`}
                            </span>
                            {a.aiTopPickRank && (
                              <span className="font-mono tabular-nums rounded border border-[#38BDF8]/50 bg-[#38BDF8]/20 px-1.5 py-0.5 text-[10px] font-extrabold text-[#38BDF8]">
                                ✨ AI TOP #{a.aiTopPickRank}
                              </span>
                            )}
                            <CoinLogo symbol={a.baseAsset} size={18} />
                            <span className="font-bold text-[#EAECEF]">{a.baseAsset}</span>
                            <span
                              className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                                a.direction === 'LONG'
                                  ? 'bg-[#00C087]/15 text-[#00C087]'
                                  : 'bg-[#F6465D]/15 text-[#F6465D]'
                              }`}
                            >
                              {a.direction}
                            </span>
                            {a.bounceBadge ? (
                              <span
                                className={`rounded border px-1.5 py-0.5 text-[10px] font-extrabold ${
                                  a.direction === 'LONG'
                                    ? 'border-[#00C087]/40 bg-[#00C087]/15 text-[#00C087]'
                                    : 'border-[#F6465D]/40 bg-[#F6465D]/15 text-[#F6465D]'
                                }`}
                              >
                                ⚡ {a.bounceBadge}
                              </span>
                            ) : (
                              patternTag && (
                                <span className="rounded bg-[#1E2329] px-1.5 py-0.5 text-[10px] font-semibold text-[#EAECEF]">
                                  {patternTag}
                                </span>
                              )
                            )}
                            <span className="font-mono tabular-nums text-[11px] text-[#F0B90B]">
                              Skor {a.confluenceScore} · BT {a.backtestGrade} (PF {a.profitFactor}
                              {a.backtestTrades !== undefined ? `, ${a.backtestTrades}t` : ''})
                            </span>
                            {a.oosVerdict && (
                              <span
                                className={`rounded px-1.5 py-0.5 text-[9px] font-bold ${
                                  a.oosVerdict === 'ROBUST'
                                    ? 'bg-[#00C087]/15 text-[#00C087]'
                                    : a.oosVerdict === 'LIMITED'
                                      ? 'bg-[#F0B90B]/15 text-[#F0B90B]'
                                      : a.oosVerdict === 'OVERFIT'
                                        ? 'bg-[#F6465D]/15 text-[#F6465D]'
                                        : 'bg-[#1E2329] text-[#848E9C]'
                                }`}
                              >
                                OOS {a.oosVerdict}
                              </span>
                            )}
                            {a.slPercent !== undefined && (
                              <span className="font-mono tabular-nums text-[10px] text-[#848E9C]">
                                SL {a.slPercent}%
                              </span>
                            )}
                            <span className="font-mono tabular-nums text-[10px] text-[#848E9C]">
                              RSI {a.rsi14} · ADX {a.adx14} · HTF {a.htfTrend}
                            </span>
                            {a.poiLabel && a.poiEntryPrice && (
                              <span className="font-mono tabular-nums rounded bg-[#0B0E11] px-1.5 py-0.5 text-[10px] text-[#38BDF8]">
                                Limit @ {formatPrice(a.poiEntryPrice)} ({(a.poiDistancePercent ?? 0) >= 0 ? '+' : ''}
                                {a.poiDistancePercent ?? 0}%)
                              </span>
                            )}
                            {a.regimeWarning && (
                              <span className="rounded bg-[#F0B90B]/15 px-1.5 py-0.5 text-[10px] font-semibold text-[#F0B90B]">
                                ⚠️ {a.regimeWarning}
                              </span>
                            )}
                            {a.whaleNote && (
                              <span
                                className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                                  a.whaleAligned === 'ALIGNED'
                                    ? 'bg-[#00C087]/15 text-[#00C087]'
                                    : 'bg-[#F6465D]/15 text-[#F6465D]'
                                }`}
                              >
                                {a.whaleNote}
                              </span>
                            )}
                          </div>
                          <p
                            className={`mt-0.5 text-[11px] ${
                              a.passed
                                ? 'text-[#00C087]'
                                : a.tier === 'B'
                                  ? 'text-[#F0B90B]'
                                  : 'text-[#848E9C]'
                            }`}
                          >
                            {a.passed
                              ? `LOLOS (${a.tier}): ${a.reasons.join(' · ')}${a.warnings && a.warnings.length > 0 ? ` · ⚠️ ${a.warnings[0]}` : ''}`
                              : a.tier === 'B'
                                ? `WATCHLIST: ${a.reasons.join(' · ')}${a.warnings && a.warnings.length > 0 ? ` · ${a.warnings[0]}` : ''}`
                                : `Ditolak: ${a.rejectReason}`}
                          </p>
                          {a.aiNote && (
                            <p className="mt-0.5 text-[11px] font-medium text-[#38BDF8]">
                              ✨ AI: {a.aiNote}
                            </p>
                          )}
                        </div>

                        <div className="flex shrink-0 items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => openAnalysis(a.symbol)}
                            className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-[#2B3139] bg-[#0B0E11] px-2.5 text-[11px] text-[#EAECEF] hover:border-[#F0B90B]/60 hover:text-[#F0B90B]"
                          >
                            <CandlestickChart className="h-3 w-3" />
                            Chart
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              openSetupForCoin(a.symbol, 'FUTURES', {
                                direction: a.direction,
                                timeframe: lastFuturesReport.timeframe,
                                entryMode: 'LAYERING',
                                entryPrice: a.poiEntryPrice,
                                poiLabel: a.poiLabel,
                                riskPercent: a.recommendedRiskPct,
                                notes: a.bounceBadge
                                  ? `${a.bounceBadge} (${lastFuturesReport.timeframe.toUpperCase()}) · ${a.rejectionProofs?.join(' + ') ?? a.poiLabel ?? ''}`
                                  : undefined,
                              })
                            }
                            className="inline-flex min-h-[36px] items-center gap-1 rounded-lg bg-[#F0B90B]/15 px-2.5 text-[11px] font-semibold text-[#F0B90B] hover:bg-[#F0B90B] hover:text-[#0B0E11]"
                          >
                            <ShieldCheck className="h-3 w-3" />
                            POI
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </>
          )}
        </div>
      )}

      {showSpot &&
        lastSpotFunnelReport &&
        !lastSpotFunnelReport.aiSummary &&
        lastSpotFunnelReport.candidates.length > 0 && (
          <div className="mt-4">
            <AiCopilotCard
              title="AI Ranking Top 3 Spot Akumulasi"
            subtitle="Pilih 3 koin terbaik dari hasil Funnel Spot 100 Coin berdasarkan RS, Tokenomic & Trend"
            buttonLabel="Pilih Top 3 Spot (AI)"
            contextKey={`bot-spot:${lastSpotFunnelReport.scannedAt}`}
            compact
            onSelectPickSymbol={(sym) => openAnalysis(sym)}
            onRun={(forceRefresh) => {
              const candidates = lastSpotFunnelReport.candidates
                .filter((c) => c.passedTrend || c.finalScore >= 60)
                .slice(0, 12)
                .map((c) => ({
                  symbol: c.symbol,
                  baseAsset: c.baseAsset,
                  directionOrTier: `SPOT · ${c.tier ?? c.stageReached}`,
                  score: c.finalScore,
                  detail: `Sektor ${c.sector} | 7d ${c.change7d.toFixed(1)}% (RS ${c.rsVsBtc7d >= 0 ? '+' : ''}${c.rsVsBtc7d.toFixed(1)}%) | MCap/FDV ${(c.mcapFdvRatio * 100).toFixed(0)}% | 1D ${c.trend1d ?? '-'} / 4H ${c.trend4h ?? '-'}${c.whaleAccumulationUsd ? ` | Bandar +$${Math.round(c.whaleAccumulationUsd / 1000)}K` : ''}`,
                }));
              return runAiScreenerRanking({
                config: aiNewsConfig,
                scopeLabel: 'Spot 100 Coin Funnel',
                btcContext: `BTC 7d ${lastSpotFunnelReport.btcBench7d.toFixed(1)}% / 30d ${lastSpotFunnelReport.btcBench30d.toFixed(1)}%`,
                candidates,
                forceRefresh,
              });
            }}
          />
        </div>
      )}

      {showSpot && (
        <SpotFunnelPanel
          report={lastSpotFunnelReport}
          isScanning={isScanning}
          onRunFunnel={() => void scanNow(true)}
          onSaveSpotDca={(cand) => void saveSpotCandidateToJournal(cand)}
        />
      )}

      {/* Auto-Signal Log List */}
      <div className="mt-4 rounded-xl border border-[#2B3139] bg-[#0B0E11] p-3">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="text-xs font-semibold text-[#EAECEF]">Log Sinyal Terverifikasi</span>
            <span className="font-mono tabular-nums rounded bg-[#1E2329] px-1.5 py-0.5 text-[11px] text-[#848E9C]">
              {scannerLogs.length}
            </span>
            {lastScanAt && (
              <span className="font-mono tabular-nums text-[11px] text-[#5E6673]">
                Terakhir: {formatShortTime(lastScanAt)}
              </span>
            )}
          </div>
          {scannerLogs.length > 0 && (
            <button
              type="button"
              onClick={clearScannerLogs}
              className="inline-flex min-h-[34px] items-center gap-1 rounded-lg px-2 text-[11px] text-[#848E9C] hover:bg-[#1E2329] hover:text-[#F6465D]"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Bersihkan
            </button>
          )}
        </div>

        {scannerLogs.length === 0 ? (
          <p className="py-3 text-center text-xs text-[#5E6673]">
            Belum ada sinyal yang lolos Quality Gate. Klik tombol Scan atau aktifkan Auto-Scan.
          </p>
        ) : (
          <div className="cp-scrollbar max-h-64 space-y-2 overflow-y-auto pr-1">
            {scannerLogs.slice(0, 15).map((log) => (
              <div
                key={log.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#2B3139] bg-[#161A1E] px-3 py-2.5"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <CoinLogo symbol={log.baseAsset} size={18} />
                    <span className="text-xs font-bold text-[#EAECEF]">{log.baseAsset}</span>
                    {log.aiTopPick && (
                      <span className="font-mono tabular-nums rounded border border-[#38BDF8]/50 bg-[#38BDF8]/20 px-1.5 py-0.5 text-[10px] font-extrabold text-[#38BDF8]">
                        ✨ AI #{log.aiTopPickRank ?? 1}
                      </span>
                    )}
                    <span
                      className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                        log.direction === 'SHORT'
                          ? 'bg-[#F6465D]/15 text-[#F6465D]'
                          : log.direction === 'ACCUMULATE'
                            ? 'bg-[#F0B90B]/15 text-[#F0B90B]'
                            : 'bg-[#00C087]/15 text-[#00C087]'
                      }`}
                    >
                      {log.direction}
                    </span>
                    {log.timeframe && (
                      <span className="font-mono tabular-nums rounded bg-[#0B0E11] px-1.5 py-0.5 text-[10px] uppercase text-[#848E9C]">
                        {log.timeframe}
                      </span>
                    )}
                    {log.poiLabel && (
                      <span className="rounded bg-[#38BDF8]/15 px-1.5 py-0.5 text-[10px] font-semibold text-[#38BDF8]">
                        Limit {log.poiLabel}
                      </span>
                    )}
                    {log.whaleNote && (
                      <span
                        className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                          log.whaleAligned === 'CONFLICT'
                            ? 'bg-[#F6465D]/15 text-[#F6465D]'
                            : 'bg-[#00C087]/15 text-[#00C087]'
                        }`}
                      >
                        {log.whaleNote}
                      </span>
                    )}
                    <span className="font-mono tabular-nums rounded bg-[#0B0E11] px-1.5 py-0.5 text-[10px] text-[#F0B90B]">
                      {log.scoreOrGrade}
                    </span>
                    <span className="font-mono tabular-nums text-[11px] text-[#EAECEF]">
                      @ {formatPrice(log.avgEntry ?? log.entryPrice)}
                    </span>
                    {log.stopLoss && log.takeProfit && (
                      <span className="font-mono tabular-nums text-[10px] text-[#848E9C]">
                        SL <span className="text-[#F6465D]">{formatPrice(log.stopLoss)}</span>
                        {log.tp1 && (
                          <>
                            {' · '}TP1 <span className="text-[#00C087]">{formatPrice(log.tp1)}</span>
                          </>
                        )}
                        {' · '}TP2 <span className="text-[#00C087]">{formatPrice(log.takeProfit)}</span>
                        {log.rrRatio ? ` (1:${log.rrRatio.toFixed(1)})` : ''}
                      </span>
                    )}
                    {log.savedToJournal && (
                      <span className="inline-flex items-center gap-0.5 text-[10px] text-[#00C087]">
                        <Check className="h-3 w-3" /> Jurnal
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 truncate text-[11px] text-[#848E9C]">{log.summary}</p>
                  {log.aiReason && (
                    <p className="mt-0.5 truncate text-[11px] font-medium text-[#38BDF8]">
                      ✨ AI: {log.aiReason}
                    </p>
                  )}
                </div>

                <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                  <span className="font-mono tabular-nums text-[10px] text-[#5E6673]">
                    {formatShortTime(log.createdAt)}
                  </span>
                  <button
                    type="button"
                    onClick={() => openAnalysis(log.symbol)}
                    className="inline-flex min-h-[40px] items-center gap-1 rounded-lg border border-[#2B3139] bg-[#0B0E11] px-2.5 text-[11px] font-medium text-[#EAECEF] transition hover:border-[#F0B90B]/60 hover:text-[#F0B90B]"
                  >
                    <CandlestickChart className="h-3 w-3" />
                    <span>Chart</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      openSetupForCoin(log.symbol, log.mode === 'SPOT_DCA' ? 'SPOT' : 'FUTURES', {
                        direction:
                          log.direction === 'LONG' || log.direction === 'SHORT'
                            ? log.direction
                            : undefined,
                        timeframe: log.timeframe,
                        entryMode: log.entry2 && log.entry3 ? 'LAYERING' : 'SINGLE',
                        entryPrice: log.entryPrice,
                        entry2: log.entry2,
                        entry3: log.entry3,
                        poiLabel: log.poiLabel,
                        stopLoss: log.stopLoss,
                        tp1: log.tp1,
                        tp2: log.takeProfit,
                        tp3: log.tp3,
                        notes: `Scanner Pro: ${log.summary}`,
                      })
                    }
                    className="inline-flex min-h-[40px] items-center gap-1 rounded-lg bg-[#F0B90B]/15 px-2.5 text-[11px] font-semibold text-[#F0B90B] transition hover:bg-[#F0B90B] hover:text-[#0B0E11]"
                  >
                    <ShieldCheck className="h-3 w-3" />
                    <span>Setup</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void resendSignalToTelegram(log)}
                    className="inline-flex min-h-[40px] items-center gap-1 rounded-lg border border-[#2B3139] bg-[#1E2329] px-2.5 text-[11px] font-medium text-[#EAECEF] transition hover:border-[#F0B90B]/60 hover:text-[#F0B90B]"
                  >
                    <Send className="h-3 w-3" />
                    <span>{log.telegramSent ? 'Ulang' : 'TG'}</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
