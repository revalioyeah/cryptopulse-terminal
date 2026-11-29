import { Activity, Coins, Gauge, Globe } from 'lucide-react';
import type { FearGreedData, GlobalMarketData } from '../../types';
import { formatCompactUsd, formatPercent } from '../../utils/format';

interface GlobalKpiCardsProps {
  globalData: GlobalMarketData;
  fearGreed: FearGreedData;
  isLoading: boolean;
}

function getFearGreedColor(val: number): string {
  if (val <= 25) return '#F6465D';
  if (val <= 45) return '#F97316';
  if (val <= 55) return '#F0B90B';
  if (val <= 75) return '#00C087';
  return '#10B981';
}

function FearGreedGauge({ value }: { value: number }) {
  const clamped = Math.min(100, Math.max(0, value));
  // Semicircle from 180 deg to 0 deg
  const angleRad = Math.PI - (clamped / 100) * Math.PI;
  const cx = 60;
  const cy = 54;
  const r = 42;
  const nx = cx + r * 0.78 * Math.cos(angleRad);
  const ny = cy - r * 0.78 * Math.sin(angleRad);
  const color = getFearGreedColor(clamped);

  return (
    <svg viewBox="0 0 120 66" className="h-10 w-20 shrink-0 sm:h-14 sm:w-28" aria-hidden="true">
      {/* Background track */}
      <path
        d="M 18 54 A 42 42 0 0 1 102 54"
        fill="none"
        stroke="#2B3139"
        strokeWidth="8"
        strokeLinecap="round"
      />
      {/* Colored arc segments */}
      <path
        d="M 18 54 A 42 42 0 0 1 40 18"
        fill="none"
        stroke="#F6465D"
        strokeWidth="8"
        strokeLinecap="round"
        opacity="0.85"
      />
      <path
        d="M 43 16 A 42 42 0 0 1 77 16"
        fill="none"
        stroke="#F0B90B"
        strokeWidth="8"
        opacity="0.85"
      />
      <path
        d="M 80 18 A 42 42 0 0 1 102 54"
        fill="none"
        stroke="#00C087"
        strokeWidth="8"
        strokeLinecap="round"
        opacity="0.85"
      />
      {/* Needle */}
      <line
        x1={cx}
        y1={cy}
        x2={nx}
        y2={ny}
        stroke={color}
        strokeWidth="2.5"
        strokeLinecap="round"
      />
      <circle cx={cx} cy={cy} r="4" fill={color} />
    </svg>
  );
}

export function GlobalKpiCards({ globalData, fearGreed, isLoading }: GlobalKpiCardsProps) {
  const mcapPositive = globalData.marketCapChangePercent24h >= 0;
  const fgColor = getFearGreedColor(fearGreed.value);
  const fgDelta =
    fearGreed.previousValue !== undefined ? fearGreed.value - fearGreed.previousValue : null;

  return (
    <section
      aria-label="KPI Pasar Global"
      className="grid grid-cols-2 gap-2.5 sm:gap-3 xl:grid-cols-4"
    >
      {/* KPI 1: Total Market Cap + Global Volume 24h */}
      <div className="cp-card flex flex-col justify-between p-3 sm:p-4">
        <div className="flex items-center justify-between gap-1.5">
          <span className="flex items-center gap-1.5 truncate text-[11px] font-medium text-[#8B949E] sm:text-xs">
            <Globe className="h-3.5 w-3.5 shrink-0 text-[#F0B90B]" />
            <span className="truncate">Market Cap</span>
          </span>
          <span
            className={`font-mono tabular-nums shrink-0 rounded-md px-1.5 py-0.5 text-[10px] font-semibold sm:text-[11px] ${
              mcapPositive
                ? 'bg-[#00C087]/15 text-[#00C087]'
                : 'bg-[#F6465D]/15 text-[#F6465D]'
            }`}
          >
            {formatPercent(globalData.marketCapChangePercent24h)}
          </span>
        </div>

        <div className="mt-2 sm:mt-2.5">
          {isLoading ? (
            <div className="h-6 w-24 animate-pulse rounded bg-[#1C2128] sm:h-7 sm:w-32" />
          ) : (
            <p className="font-mono tabular-nums text-lg font-bold tracking-tight text-[#EAECEF] sm:text-2xl">
              {formatCompactUsd(globalData.totalMarketCapUsd)}
            </p>
          )}
        </div>

        <div className="mt-2.5 flex items-center justify-between border-t border-white/[0.06] pt-2 text-[11px] sm:mt-3 sm:pt-2.5 sm:text-xs">
          <span className="text-[#8B949E]">Vol 24h</span>
          <span className="font-mono tabular-nums font-semibold text-[#EAECEF]">
            {formatCompactUsd(globalData.totalVolume24hUsd)}
          </span>
        </div>
      </div>

      {/* KPI 2: BTC Dominance */}
      <div className="cp-card flex flex-col justify-between p-3 sm:p-4">
        <div className="flex items-center justify-between gap-1.5">
          <span className="flex items-center gap-1.5 truncate text-[11px] font-medium text-[#8B949E] sm:text-xs">
            <Coins className="h-3.5 w-3.5 shrink-0 text-[#F0B90B]" />
            <span className="truncate">BTC.D</span>
          </span>
          <span className="hidden rounded bg-white/[0.05] px-1.5 py-0.5 text-[10px] font-medium text-[#8B949E] sm:inline-block">
            {globalData.isFallback ? 'Cache' : 'CoinGecko'}
          </span>
        </div>

        <div className="mt-2 flex flex-wrap items-baseline gap-x-2 gap-y-0.5 sm:mt-2.5">
          {isLoading ? (
            <div className="h-6 w-20 animate-pulse rounded bg-[#1C2128] sm:h-7 sm:w-28" />
          ) : (
            <>
              <p className="font-mono tabular-nums text-lg font-bold tracking-tight text-[#EAECEF] sm:text-2xl">
                {globalData.btcDominance.toFixed(2)}%
              </p>
              <span className="font-mono tabular-nums text-[10px] text-[#8B949E] sm:text-xs">
                ETH {globalData.ethDominance.toFixed(1)}%
              </span>
            </>
          )}
        </div>

        <div className="mt-2.5 sm:mt-3">
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#0B0E11]">
            <div
              className="h-full rounded-full bg-[#F0B90B]"
              style={{ width: `${isLoading ? 0 : Math.min(100, globalData.btcDominance)}%` }}
            />
          </div>
          <p className="mt-1.5 line-clamp-1 text-[10px] text-[#8B949E] sm:line-clamp-none sm:text-[11px]">
            {globalData.btcDominance >= 56
              ? 'Modal dominan di BTC; selektif altcoin.'
              : 'Ruang rotasi ke altcoin terbuka.'}
          </p>
        </div>
      </div>

      {/* KPI 3: USDT Dominance */}
      <div className="cp-card flex flex-col justify-between p-3 sm:p-4">
        <div className="flex items-center justify-between gap-1.5">
          <span className="flex items-center gap-1.5 truncate text-[11px] font-medium text-[#8B949E] sm:text-xs">
            <Activity className="h-3.5 w-3.5 shrink-0 text-[#00C087]" />
            <span className="truncate">USDT.D</span>
          </span>
          <span
            className={`shrink-0 rounded px-1.5 py-0.5 text-[9px] font-semibold sm:text-[10px] ${
              globalData.usdtDominance <= 4.5
                ? 'bg-[#00C087]/15 text-[#00C087]'
                : 'bg-[#F6465D]/15 text-[#F6465D]'
            }`}
          >
            {globalData.usdtDominance <= 4.5 ? 'Risk-On' : 'Defensive'}
          </span>
        </div>

        <div className="mt-2 flex flex-wrap items-baseline gap-x-2 gap-y-0.5 sm:mt-2.5">
          {isLoading ? (
            <div className="h-6 w-20 animate-pulse rounded bg-[#1C2128] sm:h-7 sm:w-24" />
          ) : (
            <>
              <p className="font-mono tabular-nums text-lg font-bold tracking-tight text-[#EAECEF] sm:text-2xl">
                {globalData.usdtDominance.toFixed(2)}%
              </p>
              <span className="hidden text-xs text-[#8B949E] sm:inline">Dry Powder</span>
            </>
          )}
        </div>

        <div className="mt-2.5 border-t border-white/[0.06] pt-2 text-[10px] leading-snug text-[#8B949E] sm:mt-3 sm:pt-2.5 sm:text-[11px]">
          USDT.D turun = modal masuk ke aset kripto.
        </div>
      </div>

      {/* KPI 4: Fear & Greed Index with Gauge */}
      <div className="cp-card flex flex-col justify-between p-3 sm:p-4">
        <div className="flex items-center justify-between gap-1.5">
          <span className="flex items-center gap-1.5 truncate text-[11px] font-medium text-[#8B949E] sm:text-xs">
            <Gauge className="h-3.5 w-3.5 shrink-0 text-[#F0B90B]" />
            <span className="truncate">Fear &amp; Greed</span>
          </span>
          <span className="hidden rounded bg-white/[0.05] px-1.5 py-0.5 text-[10px] font-medium text-[#8B949E] sm:inline-block">
            {fearGreed.isFallback ? 'Cache' : 'Alt.me'}
          </span>
        </div>

        {isLoading ? (
          <div className="mt-2.5 flex items-center justify-between gap-2">
            <div className="h-10 w-16 animate-pulse rounded bg-[#1C2128] sm:h-12 sm:w-24" />
            <div className="h-10 w-16 animate-pulse rounded bg-[#1C2128] sm:h-12 sm:w-24" />
          </div>
        ) : (
          <div className="mt-1.5 flex items-center justify-between gap-1.5 sm:gap-2">
            <div className="min-w-0">
              <div className="flex items-baseline gap-1">
                <span
                  className="font-mono tabular-nums text-lg font-bold sm:text-2xl"
                  style={{ color: fgColor }}
                >
                  {fearGreed.value}
                </span>
                <span className="font-mono tabular-nums text-[10px] text-[#8B949E] sm:text-xs">
                  /100
                </span>
              </div>
              <p className="truncate text-[11px] font-semibold sm:text-xs" style={{ color: fgColor }}>
                {fearGreed.classification}
              </p>
              {fgDelta !== null && (
                <p className="font-mono tabular-nums mt-0.5 hidden text-[11px] text-[#8B949E] sm:block">
                  vs kemarin: {fgDelta >= 0 ? `+${fgDelta}` : fgDelta}
                </p>
              )}
            </div>
            <FearGreedGauge value={fearGreed.value} />
          </div>
        )}
      </div>
    </section>
  );
}
