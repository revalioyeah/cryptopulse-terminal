import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Activity, DollarSign, Flame, TrendingDown, TrendingUp } from 'lucide-react';
import type { Coin } from '../../types';
import { fetchBulkPerpMetricsMap } from '../../services/adapters/derivativesAdapter';
import { fetchStablecoinLiquidity } from '../../services/adapters/macroLiquidityAdapter';
import { formatCompactUsd, formatPercent } from '../../utils/format';
import { CoinLogo } from '../ui/CoinLogo';

interface MarketRegimeAndSqueezePanelProps {
  coins: Coin[];
  onSelectCoin: (symbol: string) => void;
}

export function MarketRegimeAndSqueezePanel({
  coins,
  onSelectCoin,
}: MarketRegimeAndSqueezePanelProps) {
  const stableQuery = useQuery({
    queryKey: ['macro', 'stablecoin-liquidity'],
    queryFn: fetchStablecoinLiquidity,
    staleTime: 300_000,
    refetchInterval: 600_000,
  });

  const perpQuery = useQuery({
    queryKey: ['derivatives', 'bulk-funding-radar'],
    queryFn: fetchBulkPerpMetricsMap,
    staleTime: 60_000,
    refetchInterval: 120_000,
  });

  // 1. Live Market Breadth & Regime from all 518 Binance Spot pairs
  const breadth = useMemo(() => {
    const valid = coins.filter((c) => c.quoteVolume24h >= 500_000);
    const total = Math.max(valid.length, 1);
    const green = valid.filter((c) => c.priceChangePercent24h > 0).length;
    const red = valid.length - green;
    const greenPct = Number(((green / total) * 100).toFixed(1));

    const btc = coins.find((c) => c.symbol === 'BTCUSDT');
    const eth = coins.find((c) => c.symbol === 'ETHUSDT');
    const btcChg = btc?.priceChangePercent24h ?? 0;
    const ethChg = eth?.priceChangePercent24h ?? 0;
    const ethVsBtc = Number((ethChg - btcChg).toFixed(2));

    const outperformBtc = valid.filter((c) => c.priceChangePercent24h > btcChg).length;
    const altStrengthPct = Number(((outperformBtc / total) * 100).toFixed(1));

    let regime: 'RISK_ON' | 'BTC_DOM' | 'RISK_OFF' | 'CHOPPY' = 'CHOPPY';
    let regimeLabel = 'SIDEWAYS / SELEKTIF';
    let regimeHint = 'Pasar campuran — fokus pada koin dengan struktur paling rapi saja.';
    if (greenPct >= 62 && altStrengthPct >= 52) {
      regime = 'RISK_ON';
      regimeLabel = 'RISK-ON (ALTCOIN RAMAH LONG)';
      regimeHint = 'Mayoritas koin menguat & altcoin mengungguli BTC — kondisi bagus cari peluang Long.';
    } else if (btcChg >= 1.0 && altStrengthPct < 45) {
      regime = 'BTC_DOM';
      regimeLabel = 'BTC DOMINANCE (FOKUS MAJORS)';
      regimeHint = 'Dana mengumpul di BTC/Majors, altcoin tertinggal — utamakan BTC/ETH/BNB/SOL.';
    } else if (greenPct <= 35 || btcChg <= -2.0) {
      regime = 'RISK_OFF';
      regimeLabel = 'RISK-OFF (DEFENSIF / FOKUS SHORT)';
      regimeHint = 'Mayoritas pasar merah — hindari FOMO Long, prioritaskan setup Short atau simpan cash.';
    }

    return {
      total: valid.length,
      green,
      red,
      greenPct,
      ethVsBtc,
      altStrengthPct,
      regime,
      regimeLabel,
      regimeHint,
    };
  }, [coins]);

  // 2. Global Derivatives Funding Squeeze Radar
  const squeezeRadar = useMemo(() => {
    const map = perpQuery.data;
    if (!map || map.size === 0) return null;

    const validSymbols = new Set(
      coins.filter((c) => c.hasFutures && c.quoteVolume24h >= 5_000_000).map((c) => c.symbol),
    );
    const items: Array<{ symbol: string; baseAsset: string; fundingRate8h: number }> = [];
    let sum = 0;

    for (const [sym, metric] of map.entries()) {
      if (!validSymbols.has(sym)) continue;
      if (!Number.isFinite(metric.fundingRate8h)) continue;
      items.push({
        symbol: sym,
        baseAsset: sym.replace(/USDT$/, ''),
        fundingRate8h: metric.fundingRate8h,
      });
      sum += metric.fundingRate8h;
    }

    const avgFunding = items.length > 0 ? Number((sum / items.length).toFixed(4)) : 0;
    const hotLongs = [...items]
      .filter((x) => x.fundingRate8h > 0.01)
      .sort((a, b) => b.fundingRate8h - a.fundingRate8h)
      .slice(0, 4);
    const hotShorts = [...items]
      .filter((x) => x.fundingRate8h < -0.01)
      .sort((a, b) => a.fundingRate8h - b.fundingRate8h)
      .slice(0, 4);

    return { avgFunding, count: items.length, hotLongs, hotShorts };
  }, [perpQuery.data, coins]);

  const stable = stableQuery.data;

  return (
    <section aria-label="Intelijen Makro & Derivatif" className="grid grid-cols-1 gap-3 lg:grid-cols-3">
      {/* Card 1: Market Regime & Breadth */}
      <div className="cp-card flex flex-col justify-between p-4">
        <div>
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <Activity className="h-4 w-4 text-[#F0B90B]" />
              <h2 className="text-xs font-semibold uppercase tracking-wide text-[#EAECEF]">
                Kondisi Pasar & Breadth
              </h2>
            </div>
            <span
              className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                breadth.regime === 'RISK_ON'
                  ? 'bg-[#00C087]/15 text-[#00C087]'
                  : breadth.regime === 'RISK_OFF'
                    ? 'bg-[#F6465D]/15 text-[#F6465D]'
                    : 'bg-[#F0B90B]/15 text-[#F0B90B]'
              }`}
            >
              {breadth.regimeLabel}
            </span>
          </div>

          <p className="mt-1.5 text-[11px] leading-relaxed text-[#848E9C]">{breadth.regimeHint}</p>

          <div className="mt-3">
            <div className="mb-1 flex items-center justify-between font-mono tabular-nums text-[11px]">
              <span className="font-semibold text-[#00C087]">
                Hijau {breadth.green} ({breadth.greenPct}%)
              </span>
              <span className="font-semibold text-[#F6465D]">
                Merah {breadth.red} ({(100 - breadth.greenPct).toFixed(1)}%)
              </span>
            </div>
            <div className="flex h-2 w-full overflow-hidden rounded-full bg-[#1E2329]">
              <div className="h-full bg-[#00C087]" style={{ width: `${breadth.greenPct}%` }} />
              <div
                className="h-full bg-[#F6465D]"
                style={{ width: `${Math.max(0, 100 - breadth.greenPct)}%` }}
              />
            </div>
          </div>
        </div>

        <div className="mt-3 grid grid-cols-2 gap-2 border-t border-[#1E2329] pt-2.5 text-[11px]">
          <div className="rounded-lg bg-[#0B0E11] px-2.5 py-1.5">
            <span className="text-[10px] text-[#848E9C]">Altcoin &gt; BTC</span>
            <p className="font-mono tabular-nums font-bold text-[#EAECEF]">
              {breadth.altStrengthPct}% pair
            </p>
          </div>
          <div className="rounded-lg bg-[#0B0E11] px-2.5 py-1.5">
            <span className="text-[10px] text-[#848E9C]">ETH vs BTC (24h)</span>
            <p
              className={`font-mono tabular-nums font-bold ${
                breadth.ethVsBtc >= 0 ? 'text-[#00C087]' : 'text-[#F6465D]'
              }`}
            >
              {breadth.ethVsBtc >= 0 ? '+' : ''}
              {breadth.ethVsBtc}%
            </p>
          </div>
        </div>
      </div>

      {/* Card 2: Stablecoin Liquidity Flow (DeFiLlama Live) */}
      <div className="cp-card flex flex-col justify-between p-4">
        <div>
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <DollarSign className="h-4 w-4 text-[#00C087]" />
              <h2 className="text-xs font-semibold uppercase tracking-wide text-[#EAECEF]">
                Arus Likuiditas Stablecoin
              </h2>
            </div>
            <span
              className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                stable?.verdict === 'INFLOW'
                  ? 'bg-[#00C087]/15 text-[#00C087]'
                  : stable?.verdict === 'OUTFLOW'
                    ? 'bg-[#F6465D]/15 text-[#F6465D]'
                    : 'bg-[#1E2329] text-[#848E9C]'
              }`}
            >
              {stable
                ? stable.verdict === 'INFLOW'
                  ? 'UANG MASUK ✅'
                  : stable.verdict === 'OUTFLOW'
                    ? 'UANG KELUAR ⚠️'
                    : 'STABIL'
                : 'DEFILLAMA'}
            </span>
          </div>

          {stable ? (
            <>
              <div className="mt-2 flex flex-wrap items-baseline gap-2">
                <span className="font-mono tabular-nums text-lg font-bold text-[#EAECEF]">
                  {formatCompactUsd(stable.totalSupplyUsd)}
                </span>
                <span
                  className={`font-mono tabular-nums text-xs font-semibold ${
                    stable.change7dUsd >= 0 ? 'text-[#00C087]' : 'text-[#F6465D]'
                  }`}
                >
                  7D: {stable.change7dUsd >= 0 ? '+' : '-'}
                  {formatCompactUsd(Math.abs(stable.change7dUsd))} ({formatPercent(stable.change7dPercent)})
                </span>
              </div>
              <p className="mt-1 text-[11px] leading-relaxed text-[#848E9C]">{stable.verdictText}</p>
            </>
          ) : (
            <p className="mt-3 text-xs text-[#848E9C]">Memuat suplai stablecoin global dari DeFiLlama...</p>
          )}
        </div>

        {stable && (
          <div className="mt-3 grid grid-cols-2 gap-1.5 border-t border-[#1E2329] pt-2.5 text-[10px]">
            {stable.topAssets.map((a) => (
              <div
                key={a.symbol}
                className="flex items-center justify-between rounded-lg bg-[#0B0E11] px-2 py-1.5"
              >
                <span className="font-bold text-[#EAECEF]">{a.symbol}</span>
                <span
                  className={`font-mono tabular-nums font-semibold ${
                    a.change7dPercent >= 0 ? 'text-[#00C087]' : 'text-[#F6465D]'
                  }`}
                >
                  {a.change7dPercent >= 0 ? '+' : ''}
                  {a.change7dPercent}%
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Card 3: Global Derivatives Squeeze Radar */}
      <div className="cp-card flex flex-col justify-between p-4">
        <div>
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <Flame className="h-4 w-4 text-[#F6465D]" />
              <h2 className="text-xs font-semibold uppercase tracking-wide text-[#EAECEF]">
                Radar Squeeze Funding
              </h2>
            </div>
            {squeezeRadar && (
              <span className="font-mono tabular-nums rounded bg-[#0B0E11] px-1.5 py-0.5 text-[10px] text-[#848E9C]">
                Rata² {squeezeRadar.avgFunding >= 0 ? '+' : ''}
                {squeezeRadar.avgFunding.toFixed(3)}%
              </span>
            )}
          </div>
          <p className="mt-1 text-[11px] text-[#848E9C]">
            Funding terlalu negatif = ramai Short (rawan lonjakan naik). Terlalu positif = ramai Long (rawan banting turun).
          </p>
        </div>

        {squeezeRadar ? (
          <div className="mt-2.5 grid grid-cols-2 gap-2 border-t border-[#1E2329] pt-2.5">
            <div>
              <span className="mb-1 inline-flex items-center gap-1 text-[10px] font-bold text-[#00C087]">
                <TrendingUp className="h-3 w-3" />
                Rawan Short Squeeze
              </span>
              <div className="space-y-1">
                {squeezeRadar.hotShorts.length === 0 ? (
                  <p className="text-[10px] text-[#5E6673]">Tidak ada ekstrem</p>
                ) : (
                  squeezeRadar.hotShorts.map((item) => (
                    <button
                      key={item.symbol}
                      type="button"
                      onClick={() => onSelectCoin(item.symbol)}
                      className="flex w-full items-center justify-between rounded-lg bg-[#0B0E11] px-2 py-1 text-[11px] hover:border-[#00C087]/50"
                    >
                      <span className="inline-flex items-center gap-1.5 font-bold text-[#EAECEF]">
                        <CoinLogo symbol={item.baseAsset} size={16} />
                        {item.baseAsset}
                      </span>
                      <span className="font-mono tabular-nums font-semibold text-[#F6465D]">
                        {item.fundingRate8h.toFixed(3)}%
                      </span>
                    </button>
                  ))
                )}
              </div>
            </div>

            <div>
              <span className="mb-1 inline-flex items-center gap-1 text-[10px] font-bold text-[#F6465D]">
                <TrendingDown className="h-3 w-3" />
                Rawan Long Squeeze
              </span>
              <div className="space-y-1">
                {squeezeRadar.hotLongs.length === 0 ? (
                  <p className="text-[10px] text-[#5E6673]">Tidak ada ekstrem</p>
                ) : (
                  squeezeRadar.hotLongs.map((item) => (
                    <button
                      key={item.symbol}
                      type="button"
                      onClick={() => onSelectCoin(item.symbol)}
                      className="flex w-full items-center justify-between rounded-lg bg-[#0B0E11] px-2 py-1 text-[11px] hover:border-[#F6465D]/50"
                    >
                      <span className="inline-flex items-center gap-1.5 font-bold text-[#EAECEF]">
                        <CoinLogo symbol={item.baseAsset} size={16} />
                        {item.baseAsset}
                      </span>
                      <span className="font-mono tabular-nums font-semibold text-[#00C087]">
                        +{item.fundingRate8h.toFixed(3)}%
                      </span>
                    </button>
                  ))
                )}
              </div>
            </div>
          </div>
        ) : (
          <p className="mt-3 text-xs text-[#848E9C]">Memuat Funding Rate perpetual live...</p>
        )}
      </div>
    </section>
  );
}
