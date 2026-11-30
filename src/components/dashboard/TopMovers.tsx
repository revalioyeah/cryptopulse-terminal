import { useMemo, useState } from 'react';
import { Flame, TrendingDown, TrendingUp } from 'lucide-react';
import type { Coin } from '../../types';
import { formatCompactUsd, formatPercent, formatPrice } from '../../utils/format';
import { CoinLogo } from '../ui/CoinLogo';

interface TopMoversProps {
  coins: Coin[];
  onSelectCoin: (symbol: string) => void;
}

function MoverRows({
  items,
  onSelectCoin,
}: {
  items: Coin[];
  onSelectCoin: (symbol: string) => void;
}) {
  return (
    <div className="space-y-1.5">
      {items.map((coin, index) => {
        const positive = coin.priceChangePercent24h >= 0;
        return (
          <button
            key={coin.symbol}
            type="button"
            onClick={() => onSelectCoin(coin.symbol)}
            className="flex min-h-[46px] w-full items-center justify-between gap-2 rounded-xl border border-white/[0.05] bg-[#0B0E11] px-3 py-2 text-left transition hover:border-white/[0.15] hover:bg-[#161B22] active:scale-[0.99]"
          >
            <div className="flex min-w-0 items-center gap-2.5">
              <span className="font-mono tabular-nums w-4 text-xs font-medium text-[#5E6673]">
                {index + 1}
              </span>
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <CoinLogo symbol={coin.baseAsset} size={20} />
                  <span className="text-sm font-semibold text-[#EAECEF]">{coin.baseAsset}</span>
                  <span className="truncate rounded bg-white/[0.05] px-1.5 py-0.5 text-[10px] text-[#8B949E]">
                    {coin.sector}
                  </span>
                </div>
                <p className="font-mono tabular-nums text-[11px] text-[#5E6673]">
                  Vol {formatCompactUsd(coin.quoteVolume24h)}
                </p>
              </div>
            </div>

            <div className="shrink-0 text-right">
              <p className="font-mono tabular-nums text-sm font-semibold text-[#EAECEF]">
                {formatPrice(coin.price)}
              </p>
              <span
                className={`font-mono tabular-nums inline-block rounded px-1.5 py-0.5 text-[11px] font-semibold ${
                  positive
                    ? 'bg-[#00C087]/15 text-[#00C087]'
                    : 'bg-[#F6465D]/15 text-[#F6465D]'
                }`}
              >
                {formatPercent(coin.priceChangePercent24h)}
              </span>
            </div>
          </button>
        );
      })}
    </div>
  );
}

export function TopMovers({ coins, onSelectCoin }: TopMoversProps) {
  const [mobileTab, setMobileTab] = useState<'GAINERS' | 'LOSERS' | 'VOLUME'>('GAINERS');

  const { gainers, losers, topVolume } = useMemo(() => {
    const liquid =
      coins.length > 40 ? coins.filter((c) => c.quoteVolume24h >= 500_000) : coins;
    const pool = liquid.length >= 10 ? liquid : coins;
    const sorted = [...pool].sort((a, b) => b.priceChangePercent24h - a.priceChangePercent24h);
    const byVol = [...pool].sort((a, b) => b.quoteVolume24h - a.quoteVolume24h);
    return {
      gainers: sorted.slice(0, 5),
      losers: [...sorted].reverse().slice(0, 5),
      topVolume: byVol.slice(0, 5),
    };
  }, [coins]);

  return (
    <section aria-label="Top Gainers dan Top Losers">
      {/* Mobile Interactive 3-Tab Switcher (< 1024px) */}
      <div className="cp-card p-3.5 lg:hidden">
        <div className="mb-3 grid grid-cols-3 gap-1 rounded-xl border border-white/[0.08] bg-[#0B0E11] p-1">
          <button
            type="button"
            onClick={() => setMobileTab('GAINERS')}
            className={`inline-flex min-h-[34px] items-center justify-center gap-1 rounded-lg text-xs font-semibold transition ${
              mobileTab === 'GAINERS'
                ? 'bg-[#00C087]/20 text-[#00C087]'
                : 'text-[#8B949E]'
            }`}
          >
            <TrendingUp className="h-3.5 w-3.5" />
            <span>Gainers</span>
          </button>
          <button
            type="button"
            onClick={() => setMobileTab('LOSERS')}
            className={`inline-flex min-h-[34px] items-center justify-center gap-1 rounded-lg text-xs font-semibold transition ${
              mobileTab === 'LOSERS'
                ? 'bg-[#F6465D]/20 text-[#F6465D]'
                : 'text-[#8B949E]'
            }`}
          >
            <TrendingDown className="h-3.5 w-3.5" />
            <span>Losers</span>
          </button>
          <button
            type="button"
            onClick={() => setMobileTab('VOLUME')}
            className={`inline-flex min-h-[34px] items-center justify-center gap-1 rounded-lg text-xs font-semibold transition ${
              mobileTab === 'VOLUME'
                ? 'bg-[#F0B90B]/20 text-[#F0B90B]'
                : 'text-[#8B949E]'
            }`}
          >
            <Flame className="h-3.5 w-3.5" />
            <span>Vol Top</span>
          </button>
        </div>

        <MoverRows
          items={mobileTab === 'GAINERS' ? gainers : mobileTab === 'LOSERS' ? losers : topVolume}
          onSelectCoin={onSelectCoin}
        />
      </div>

      {/* Desktop 2-Column Side-by-Side (>= 1024px) */}
      <div className="hidden grid-cols-2 gap-3 lg:grid">
        <div className="cp-card p-4">
          <div className="mb-3 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <TrendingUp className="h-4 w-4 text-[#00C087]" />
              <h2 className="text-sm font-semibold text-[#EAECEF]">Top 5 Gainers (24h)</h2>
            </div>
            <span className="text-[11px] text-[#8B949E]">Binance USDT</span>
          </div>
          <MoverRows items={gainers} onSelectCoin={onSelectCoin} />
        </div>

        <div className="cp-card p-4">
          <div className="mb-3 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <TrendingDown className="h-4 w-4 text-[#F6465D]" />
              <h2 className="text-sm font-semibold text-[#EAECEF]">Top 5 Losers (24h)</h2>
            </div>
            <span className="text-[11px] text-[#8B949E]">Binance USDT</span>
          </div>
          <MoverRows items={losers} onSelectCoin={onSelectCoin} />
        </div>
      </div>
    </section>
  );
}
