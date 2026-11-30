import { Bell, CandlestickChart, Star } from 'lucide-react';
import type { Coin } from '../../types';
import { formatPercent, formatPrice } from '../../utils/format';
import { CoinLogo } from '../ui/CoinLogo';

interface WatchlistStripProps {
  watchlistSymbols: string[];
  coinsMap: Record<string, Coin>;
  onOpenAnalysis: (symbol: string) => void;
  onOpenAlert: (symbol: string) => void;
  onToggleWatchlist: (symbol: string) => void;
}

export function WatchlistStrip({
  watchlistSymbols,
  coinsMap,
  onOpenAnalysis,
  onOpenAlert,
  onToggleWatchlist,
}: WatchlistStripProps) {
  const watchedCoins = watchlistSymbols
    .map((sym) => coinsMap[sym])
    .filter((c): c is Coin => Boolean(c));

  return (
    <section aria-label="Watchlist Favorit" className="cp-card p-3.5 sm:p-4">
      <div className="mb-3 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Star className="h-4 w-4 fill-[#F0B90B] text-[#F0B90B]" />
          <h2 className="text-sm font-semibold text-[#EAECEF]">Watchlist Favorit</h2>
          <span className="font-mono tabular-nums rounded-md bg-white/[0.06] px-2 py-0.5 text-[11px] font-medium text-[#8B949E]">
            {watchedCoins.length}
          </span>
        </div>
        <span className="hidden text-xs text-[#8B949E] sm:inline">Akses cepat Analisa &amp; Alert</span>
      </div>

      {watchedCoins.length === 0 ? (
        <div className="rounded-xl border border-dashed border-white/[0.1] bg-[#0B0E11] px-4 py-6 text-center text-xs text-[#8B949E]">
          Belum ada coin favorit. Tekan ikon ★ di Screener untuk menambahkan ke Watchlist.
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-2 sm:gap-2.5 lg:grid-cols-3">
          {watchedCoins.map((coin) => {
            const positive = coin.priceChangePercent24h >= 0;
            return (
              <div
                key={coin.symbol}
                className="flex flex-col justify-between rounded-xl border border-white/[0.07] bg-[#0B0E11] p-2.5 transition hover:border-white/20 sm:p-3"
              >
                <div className="flex items-start justify-between gap-1">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <CoinLogo symbol={coin.baseAsset} size={20} />
                      <span className="truncate text-sm font-bold text-[#EAECEF]">
                        {coin.baseAsset}
                      </span>
                      <span className="hidden rounded bg-white/[0.06] px-1.5 py-0.5 text-[10px] text-[#8B949E] sm:inline">
                        {coin.sector}
                      </span>
                    </div>
                    <p className="font-mono tabular-nums mt-1 truncate text-xs font-semibold text-[#EAECEF] sm:text-sm">
                      {formatPrice(coin.price)}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onToggleWatchlist(coin.symbol)}
                    aria-label={`Hapus ${coin.baseAsset} dari watchlist`}
                    className="flex h-8 w-8 -mr-1.5 -mt-1.5 shrink-0 items-center justify-center rounded-lg text-[#F0B90B] hover:bg-white/[0.06] sm:h-9 sm:w-9"
                  >
                    <Star className="h-3.5 w-3.5 fill-[#F0B90B] sm:h-4 sm:w-4" />
                  </button>
                </div>

                <div className="mt-2.5 flex items-center justify-between gap-1.5">
                  <span
                    className={`font-mono tabular-nums text-[11px] font-semibold sm:text-xs ${
                      positive ? 'text-[#00C087]' : 'text-[#F6465D]'
                    }`}
                  >
                    {formatPercent(coin.priceChangePercent24h)}
                  </span>

                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => onOpenAnalysis(coin.symbol)}
                      title={`Analisa ${coin.baseAsset}`}
                      aria-label={`Analisa ${coin.baseAsset}`}
                      className="flex h-8 min-w-[32px] items-center justify-center gap-1 rounded-lg border border-white/[0.08] bg-[#161B22] px-2 text-xs font-medium text-[#EAECEF] transition hover:border-[#F0B90B]/50 hover:text-[#F0B90B] active:scale-95 sm:h-9 sm:px-2.5"
                    >
                      <CandlestickChart className="h-3.5 w-3.5" />
                      <span className="hidden xl:inline">Chart</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onOpenAlert(coin.symbol)}
                      title={`Pasang Alert ${coin.baseAsset}`}
                      aria-label={`Pasang Price Alert ${coin.baseAsset}`}
                      className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/[0.08] bg-[#161B22] text-[#F0B90B] transition hover:border-[#F0B90B]/50 active:scale-95 sm:h-9 sm:w-9"
                    >
                      <Bell className="h-3.5 w-3.5" />
                    </button>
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
