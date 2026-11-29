import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeftRight, ChevronDown, ChevronUp, ShieldCheck, Trophy } from 'lucide-react';
import type { Coin, DerivativesSnapshot } from '../../types';
import { fetchDerivativesSnapshot } from '../../services/adapters/derivativesAdapter';
import {
  computeHyperliquidConsensus,
  fetchHyperliquidWhaleSnapshots,
} from '../../services/adapters/hyperliquidWhaleAdapter';
import { useAppStore } from '../../store/useAppStore';
import { useTradingStore } from '../../store/useTradingStore';
import { formatCompactUsd, formatPercent, formatPrice } from '../../utils/format';
import { CoinSearchSelect } from '../ui/CoinSearchSelect';

interface CoinCompareCardProps {
  primaryCoin: Coin;
  primaryDerivatives?: DerivativesSnapshot;
}

export function CoinCompareCard({ primaryCoin, primaryDerivatives }: CoinCompareCardProps) {
  const coins = useAppStore((s) => s.coins);
  const coinsMap = useAppStore((s) => s.coinsMap);
  const openSetupForCoin = useAppStore((s) => s.openSetupForCoin);
  const trackedWhaleWallets = useTradingStore((s) => s.trackedWhaleWallets);

  const [expanded, setExpanded] = useState(false);
  const [secondarySymbol, setSecondarySymbol] = useState<string>(() =>
    primaryCoin.symbol === 'ETHUSDT' ? 'SOLUSDT' : 'ETHUSDT',
  );

  const effectiveSecondarySymbol =
    secondarySymbol === primaryCoin.symbol
      ? primaryCoin.symbol === 'BTCUSDT'
        ? 'ETHUSDT'
        : 'BTCUSDT'
      : secondarySymbol;

  const secondaryCoin = coinsMap[effectiveSecondarySymbol] ?? coins[1] ?? primaryCoin;
  const btcChange24h = coinsMap.BTCUSDT?.priceChangePercent24h ?? 0;

  const secondaryDerivQuery = useQuery({
    queryKey: ['derivatives', secondaryCoin.symbol],
    queryFn: () => fetchDerivativesSnapshot(secondaryCoin),
    enabled: expanded,
    staleTime: 45_000,
  });

  const hlQuery = useQuery({
    queryKey: ['hl-compare-consensus', trackedWhaleWallets.length],
    queryFn: async () => {
      const snaps = await fetchHyperliquidWhaleSnapshots(trackedWhaleWallets);
      return computeHyperliquidConsensus(snaps);
    },
    enabled: expanded,
    staleTime: 120_000,
  });

  const comparison = useMemo(() => {
    const a = primaryCoin;
    const b = secondaryCoin;
    const aRs = Number((a.priceChangePercent24h - btcChange24h).toFixed(2));
    const bRs = Number((b.priceChangePercent24h - btcChange24h).toFixed(2));
    const aFund = primaryDerivatives?.fundingRate8h;
    const bFund = secondaryDerivQuery.data?.fundingRate8h;
    const aOi = primaryDerivatives?.openInterestUsd ?? 0;
    const bOi = secondaryDerivQuery.data?.openInterestUsd ?? 0;

    const consensusList = hlQuery.data ?? [];
    const aHl = consensusList.find((c) => c.coin === a.baseAsset.toUpperCase());
    const bHl = consensusList.find((c) => c.coin === b.baseAsset.toUpperCase());

    let scoreA = 0;
    let scoreB = 0;
    const reasonsA: string[] = [];
    const reasonsB: string[] = [];

    if (aRs > bRs + 0.3) {
      scoreA += 2;
      reasonsA.push('RS vs BTC lebih kuat');
    } else if (bRs > aRs + 0.3) {
      scoreB += 2;
      reasonsB.push('RS vs BTC lebih kuat');
    }

    if (a.quoteVolume24h > b.quoteVolume24h * 1.15) {
      scoreA += 1;
      reasonsA.push('likuiditas lebih besar');
    } else if (b.quoteVolume24h > a.quoteVolume24h * 1.15) {
      scoreB += 1;
      reasonsB.push('likuiditas lebih besar');
    }

    // Healthy RSI zone (35-65) beats overextended (>75 or <22)
    const aRsiHealthy = a.rsi14 >= 35 && a.rsi14 <= 65;
    const bRsiHealthy = b.rsi14 >= 35 && b.rsi14 <= 65;
    if (aRsiHealthy && !bRsiHealthy) {
      scoreA += 1;
      reasonsA.push('RSI masih sehat (belum overextended)');
    } else if (bRsiHealthy && !aRsiHealthy) {
      scoreB += 1;
      reasonsB.push('RSI masih sehat (belum overextended)');
    }

    // Less crowded funding (closer to 0) is healthier
    if (aFund !== undefined && bFund !== undefined) {
      if (Math.abs(aFund) + 0.004 < Math.abs(bFund)) {
        scoreA += 1;
        reasonsA.push('funding tidak crowded');
      } else if (Math.abs(bFund) + 0.004 < Math.abs(aFund)) {
        scoreB += 1;
        reasonsB.push('funding tidak crowded');
      }
    }

    const winner =
      scoreA > scoreB
        ? { coin: a, reasons: reasonsA }
        : scoreB > scoreA
          ? { coin: b, reasons: reasonsB }
          : null;

    return { aRs, bRs, aFund, bFund, aOi, bOi, aHl, bHl, winner };
  }, [primaryCoin, secondaryCoin, btcChange24h, primaryDerivatives, secondaryDerivQuery.data, hlQuery.data]);

  return (
    <section aria-label="Bandingkan 2 Koin Sebelahan" className="cp-card p-4">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="flex w-full flex-wrap items-center justify-between gap-2 text-left"
      >
        <div className="flex items-center gap-2">
          <ArrowLeftRight className="h-4 w-4 text-[#F0B90B]" />
          <div>
            <h2 className="text-sm font-semibold text-[#EAECEF]">
              Bandingkan 2 Koin (Head-to-Head) — {primaryCoin.baseAsset} vs {secondaryCoin.baseAsset}
            </h2>
            <p className="text-[11px] text-[#848E9C]">
              Bantu pilih 1 koin terkuat bila ada beberapa kandidat sinyal sekaligus (RS vs BTC, Volume, Funding, &amp; Whale HL).
            </p>
          </div>
        </div>
        <span className="inline-flex items-center gap-1 rounded-lg border border-[#2B3139] bg-[#0B0E11] px-2.5 py-1 text-[11px] font-semibold text-[#EAECEF]">
          {expanded ? 'Tutup' : 'Buka Perbandingan'}
          {expanded ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
        </span>
      </button>

      {expanded && (
        <div className="mt-3.5 space-y-3 border-t border-[#2B3139] pt-3.5">
          {/* Selector for Coin B */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-medium text-[#848E9C]">
              Bandingkan <strong className="text-[#EAECEF]">{primaryCoin.baseAsset}</strong> dengan:
            </span>
            <div className="w-full sm:w-64">
              <CoinSearchSelect
                coins={coins}
                value={secondaryCoin.symbol}
                onChange={setSecondarySymbol}
                placeholder="Pilih koin pembanding..."
              />
            </div>
          </div>

          {/* Side-by-Side Table */}
          <div className="overflow-x-auto rounded-xl border border-[#2B3139] bg-[#0B0E11]">
            <table className="w-full min-w-[440px] text-left text-xs">
              <thead>
                <tr className="border-b border-[#2B3139] text-[11px] text-[#848E9C]">
                  <th className="px-3 py-2 font-medium">Metrik</th>
                  <th className="px-3 py-2 font-bold text-[#F0B90B]">{primaryCoin.baseAsset}/USDT</th>
                  <th className="px-3 py-2 font-bold text-[#38BDF8]">{secondaryCoin.baseAsset}/USDT</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1E2329] font-mono tabular-nums">
                <tr>
                  <td className="px-3 py-2 font-sans text-[#848E9C]">Harga &amp; 24h</td>
                  <td className="px-3 py-2">
                    <span className="font-bold text-[#EAECEF]">{formatPrice(primaryCoin.price)}</span>{' '}
                    <span
                      className={
                        primaryCoin.priceChangePercent24h >= 0 ? 'text-[#00C087]' : 'text-[#F6465D]'
                      }
                    >
                      ({formatPercent(primaryCoin.priceChangePercent24h, 1)})
                    </span>
                  </td>
                  <td className="px-3 py-2">
                    <span className="font-bold text-[#EAECEF]">{formatPrice(secondaryCoin.price)}</span>{' '}
                    <span
                      className={
                        secondaryCoin.priceChangePercent24h >= 0 ? 'text-[#00C087]' : 'text-[#F6465D]'
                      }
                    >
                      ({formatPercent(secondaryCoin.priceChangePercent24h, 1)})
                    </span>
                  </td>
                </tr>
                <tr>
                  <td className="px-3 py-2 font-sans text-[#848E9C]">Kekuatan vs BTC (24h)</td>
                  <td
                    className={`px-3 py-2 font-bold ${
                      comparison.aRs >= 0 ? 'text-[#00C087]' : 'text-[#F6465D]'
                    }`}
                  >
                    {comparison.aRs >= 0 ? '+' : ''}
                    {comparison.aRs}%
                  </td>
                  <td
                    className={`px-3 py-2 font-bold ${
                      comparison.bRs >= 0 ? 'text-[#00C087]' : 'text-[#F6465D]'
                    }`}
                  >
                    {comparison.bRs >= 0 ? '+' : ''}
                    {comparison.bRs}%
                  </td>
                </tr>
                <tr>
                  <td className="px-3 py-2 font-sans text-[#848E9C]">Volume 24h / RSI (14)</td>
                  <td className="px-3 py-2 text-[#EAECEF]">
                    {formatCompactUsd(primaryCoin.quoteVolume24h)} · RSI {primaryCoin.rsi14.toFixed(0)}
                  </td>
                  <td className="px-3 py-2 text-[#EAECEF]">
                    {formatCompactUsd(secondaryCoin.quoteVolume24h)} · RSI {secondaryCoin.rsi14.toFixed(0)}
                  </td>
                </tr>
                <tr>
                  <td className="px-3 py-2 font-sans text-[#848E9C]">Funding 8h &amp; Open Interest</td>
                  <td className="px-3 py-2 text-[#EAECEF]">
                    {comparison.aFund !== undefined
                      ? `${comparison.aFund >= 0 ? '+' : ''}${comparison.aFund.toFixed(3)}%`
                      : '—'}{' '}
                    · OI {comparison.aOi > 0 ? formatCompactUsd(comparison.aOi) : '—'}
                  </td>
                  <td className="px-3 py-2 text-[#EAECEF]">
                    {comparison.bFund !== undefined
                      ? `${comparison.bFund >= 0 ? '+' : ''}${comparison.bFund.toFixed(3)}%`
                      : '—'}{' '}
                    · OI {comparison.bOi > 0 ? formatCompactUsd(comparison.bOi) : '—'}
                  </td>
                </tr>
                <tr>
                  <td className="px-3 py-2 font-sans text-[#848E9C]">Konsensus Whale HL</td>
                  <td className="px-3 py-2">
                    {comparison.aHl ? (
                      <span
                        className={
                          comparison.aHl.dominantSide === 'LONG'
                            ? 'font-bold text-[#00C087]'
                            : 'font-bold text-[#F6465D]'
                        }
                      >
                        {comparison.aHl.dominantSide} {comparison.aHl.dominancePct}%
                      </span>
                    ) : (
                      <span className="text-[#5E6673]">Netral / Tidak dominan</span>
                    )}
                  </td>
                  <td className="px-3 py-2">
                    {comparison.bHl ? (
                      <span
                        className={
                          comparison.bHl.dominantSide === 'LONG'
                            ? 'font-bold text-[#00C087]'
                            : 'font-bold text-[#F6465D]'
                        }
                      >
                        {comparison.bHl.dominantSide} {comparison.bHl.dominancePct}%
                      </span>
                    ) : (
                      <span className="text-[#5E6673]">Netral / Tidak dominan</span>
                    )}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          {/* Winner Verdict + 1-Click Setup */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#00C087]/35 bg-[#00C087]/8 px-3.5 py-2.5 text-xs">
            <div className="flex items-center gap-2">
              <Trophy className="h-4 w-4 shrink-0 text-[#F0B90B]" />
              <span className="text-[#EAECEF]">
                {comparison.winner ? (
                  <>
                    <strong className="text-[#00C087]">
                      {comparison.winner.coin.baseAsset} lebih unggul
                    </strong>
                    {comparison.winner.reasons.length > 0
                      ? `: ${comparison.winner.reasons.join(', ')}.`
                      : '.'}
                  </>
                ) : (
                  'Kedua koin seimbang — pilih yang paling dekat dengan area Limit POI di chart.'
                )}
              </span>
            </div>

            {comparison.winner && (
              <button
                type="button"
                onClick={() =>
                  openSetupForCoin(
                    comparison.winner!.coin.symbol,
                    comparison.winner!.coin.hasFutures ? 'FUTURES' : 'SPOT',
                  )
                }
                className="inline-flex min-h-[34px] items-center gap-1 rounded-lg bg-[#F0B90B] px-3 text-[11px] font-bold text-[#0B0E11] hover:bg-[#F0B90B]/90"
              >
                <ShieldCheck className="h-3.5 w-3.5" />
                Setup {comparison.winner.coin.baseAsset}
              </button>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
