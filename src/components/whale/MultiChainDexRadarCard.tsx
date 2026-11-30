import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { CandlestickChart, ExternalLink, Layers, RefreshCw } from 'lucide-react';
import {
  fetchMultiChainDexFlows,
  type MultiChainId,
} from '../../services/adapters/multiChainDexAdapter';
import { useAppStore } from '../../store/useAppStore';
import { formatCompactUsd, formatPercent, formatPrice } from '../../utils/format';
import { CoinLogo } from '../ui/CoinLogo';

const CHAIN_TABS: Array<{ id: MultiChainId | 'ALL'; label: string }> = [
  { id: 'ALL', label: 'Semua L2 & SOL' },
  { id: 'arbitrum', label: 'Arbitrum' },
  { id: 'base', label: 'Base' },
  { id: 'solana', label: 'Solana' },
  { id: 'optimism', label: 'Optimism' },
];

export function MultiChainDexRadarCard() {
  const [chainFilter, setChainFilter] = useState<MultiChainId | 'ALL'>('ALL');
  const coinsMap = useAppStore((s) => s.coinsMap);
  const openAnalysis = useAppStore((s) => s.openAnalysis);

  const flowQuery = useQuery({
    queryKey: ['multichain-dex-flows'],
    queryFn: () => fetchMultiChainDexFlows(false),
    staleTime: 90_000,
    refetchInterval: 120_000,
  });

  const rows = useMemo(() => {
    const all = flowQuery.data ?? [];
    if (chainFilter === 'ALL') return all;
    return all.filter((r) => r.chainId === chainFilter);
  }, [flowQuery.data, chainFilter]);

  return (
    <section aria-label="Radar Multi-Chain DEX L2 dan Solana" className="cp-card p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Layers className="h-4 w-4 text-[#38BDF8]" />
          <div>
            <h2 className="text-sm font-semibold text-[#EAECEF]">
              Pantauan Beli vs Jual di DEX (Arbitrum · Base · Solana · Optimism)
            </h2>
            <p className="text-[11px] text-[#848E9C]">
              Perbandingan jumlah transaksi Beli vs Jual langsung di pasar DEX — bantu lihat koin yang mulai ramai diborong sebelum ramai di bursa besar.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {CHAIN_TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setChainFilter(t.id)}
              className={`min-h-[34px] rounded-lg border px-2.5 text-[11px] font-semibold transition ${
                chainFilter === t.id
                  ? 'border-[#38BDF8] bg-[#38BDF8]/15 text-[#38BDF8]'
                  : 'border-[#2B3139] bg-[#0B0E11] text-[#848E9C] hover:text-[#EAECEF]'
              }`}
            >
              {t.label}
            </button>
          ))}
          <button
            type="button"
            onClick={() => void flowQuery.refetch()}
            aria-label="Segarkan Data Multi-Chain"
            className="flex h-[34px] w-[34px] items-center justify-center rounded-lg border border-[#2B3139] bg-[#0B0E11] text-[#848E9C] hover:border-[#38BDF8]/60 hover:text-[#38BDF8]"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${flowQuery.isFetching ? 'animate-spin text-[#38BDF8]' : ''}`} />
          </button>
        </div>
      </div>

      {flowQuery.isLoading && rows.length === 0 ? (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-24 animate-pulse rounded-xl bg-[#0B0E11]" />
          ))}
        </div>
      ) : rows.length === 0 ? (
        <p className="py-5 text-center text-xs text-[#5E6673]">
          Data transaksi DEX sedang dimuat atau belum tersedia di jaringan ini.
        </p>
      ) : (
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
          {rows.map((item) => {
            const hasBinance = Boolean(coinsMap[item.symbol]);
            const verdictClass =
              item.verdict === 'AKUMULASI'
                ? 'bg-[#00C087]/15 text-[#00C087]'
                : item.verdict === 'DISTRIBUSI'
                  ? 'bg-[#F6465D]/15 text-[#F6465D]'
                  : 'bg-[#1E2329] text-[#848E9C]';
            const verdictLabel =
              item.verdict === 'AKUMULASI'
                ? 'BANYAK DIBELI'
                : item.verdict === 'DISTRIBUSI'
                  ? 'BANYAK DIJUAL'
                  : 'SEIMBANG';

            return (
              <div
                key={`${item.chainId}-${item.baseAsset}`}
                className="flex flex-col justify-between gap-2.5 rounded-xl border border-[#2B3139] bg-[#0B0E11] p-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <CoinLogo symbol={item.baseAsset} size={22} />
                      <span className="text-sm font-bold text-[#EAECEF]">{item.baseAsset}</span>
                      <span className="rounded bg-[#1E2329] px-1.5 py-0.5 text-[10px] font-semibold text-[#38BDF8]">
                        {item.chainLabel}
                      </span>
                      <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${verdictClass}`}>
                        {verdictLabel}
                      </span>
                    </div>
                    <p className="font-mono tabular-nums mt-0.5 text-[11px] text-[#848E9C]">
                      Volume 24J {formatCompactUsd(item.volume24hUsd)} · Likuiditas {formatCompactUsd(item.liquidityUsd)}
                    </p>
                  </div>

                  <div className="text-right">
                    <p className="font-mono tabular-nums text-xs font-bold text-[#EAECEF]">
                      {formatPrice(item.priceUsd)}
                    </p>
                    <span
                      className={`font-mono tabular-nums text-[10px] font-semibold ${
                        item.priceChange24h >= 0 ? 'text-[#00C087]' : 'text-[#F6465D]'
                      }`}
                    >
                      {formatPercent(item.priceChange24h, 1)}
                    </span>
                  </div>
                </div>

                {/* Buy vs Sell Pressure Bar */}
                <div>
                  <div className="mb-1 flex items-center justify-between text-[10px]">
                    <span className="font-mono tabular-nums text-[#00C087]">
                      Beli 24J: {item.buys24h} ({item.buyPressurePct}%)
                    </span>
                    <span className="font-mono tabular-nums text-[#F6465D]">
                      Jual 24J: {item.sells24h}
                    </span>
                  </div>
                  <div className="flex h-1.5 w-full overflow-hidden rounded-full bg-[#F6465D]/40">
                    <div
                      className="h-full bg-[#00C087]"
                      style={{ width: `${item.buyPressurePct}%` }}
                    />
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 pt-0.5">
                  <span className="text-[10px] text-[#5E6673]">
                    1 Jam Terakhir: {item.buys1h} Beli / {item.sells1h} Jual · {item.dexId}
                  </span>
                  <div className="flex items-center gap-1.5">
                    {hasBinance && (
                      <button
                        type="button"
                        onClick={() => openAnalysis(item.symbol)}
                        className="inline-flex min-h-[30px] items-center gap-1 rounded-lg border border-[#2B3139] bg-[#161A1E] px-2 text-[10px] font-semibold text-[#EAECEF] hover:border-[#F0B90B]/60 hover:text-[#F0B90B]"
                      >
                        <CandlestickChart className="h-3 w-3" />
                        Chart
                      </button>
                    )}
                    <a
                      href={item.dexUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex min-h-[30px] items-center gap-1 rounded-lg border border-[#2B3139] bg-[#161A1E] px-2 text-[10px] font-semibold text-[#38BDF8] hover:border-[#38BDF8]/60"
                    >
                      DEX
                      <ExternalLink className="h-2.5 w-2.5" />
                    </a>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
