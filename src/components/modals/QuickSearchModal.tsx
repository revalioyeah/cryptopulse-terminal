import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Bell,
  Briefcase,
  CandlestickChart,
  LayoutDashboard,
  Radar,
  Search,
  ShieldCheck,
  Waves,
  X,
} from 'lucide-react';
import type { NavTabId } from '../../types';
import { useAppStore } from '../../store/useAppStore';
import { useTradingStore } from '../../store/useTradingStore';
import { formatPercent, formatPrice } from '../../utils/format';
import { lockBodyScroll, unlockBodyScroll } from '../../utils/bodyScrollLock';
import { CoinLogo } from '../ui/CoinLogo';

interface QuickSearchModalProps {
  open: boolean;
  onClose: () => void;
}

const QUICK_PAGES: Array<{ id: NavTabId; label: string; desc: string; Icon: typeof LayoutDashboard }> = [
  { id: 'dashboard', label: 'Market Overview', desc: 'KPI Global, Sektor, Berita & Kalender', Icon: LayoutDashboard },
  { id: 'screener', label: 'Screener & Auto-Bot', desc: '500+ Pair Live + 8-Layer Scanner', Icon: Radar },
  { id: 'analysis', label: 'Analisa Coin', desc: 'Chart POI, Orderbook CVD & Derivatif', Icon: CandlestickChart },
  { id: 'setup', label: 'Setup & Risk + Jurnal', desc: 'Backtest, Kalkulator & Jurnal Aktif', Icon: ShieldCheck },
  { id: 'whale', label: 'Pantauan Whale', desc: 'Spot Bandar, Hyperliquid & Tape Live', Icon: Waves },
  { id: 'portfolio', label: 'Portofolio Spot', desc: 'Aset, Kas USDT, Kalender PnL & Privasi', Icon: Briefcase },
];

export function QuickSearchModal({ open, onClose }: QuickSearchModalProps) {
  if (!open) return null;
  return <QuickSearchModalDialog onClose={onClose} />;
}

function QuickSearchModalDialog({ onClose }: { onClose: () => void }) {
  const coins = useAppStore((s) => s.coins);
  const coinsMap = useAppStore((s) => s.coinsMap);
  const setActiveTab = useAppStore((s) => s.setActiveTab);
  const openAnalysis = useAppStore((s) => s.openAnalysis);
  const openSetupForCoin = useAppStore((s) => s.openSetupForCoin);
  const openPriceAlertsModal = useAppStore((s) => s.openPriceAlertsModal);
  const watchlist = useTradingStore((s) => s.watchlist);

  const [query, setQuery] = useState('');
  const inputRef = useRef<HTMLInputElement | null>(null);
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    lockBodyScroll();
    const focusId = window.setTimeout(() => inputRef.current?.focus(), 40);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCloseRef.current();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      unlockBodyScroll();
      window.clearTimeout(focusId);
      window.removeEventListener('keydown', onKey);
    };
  }, []);

  const matchingCoins = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) {
      const watched = watchlist
        .map((sym) => coinsMap[sym])
        .filter((c): c is NonNullable<typeof c> => Boolean(c));
      if (watched.length > 0) return watched.slice(0, 6);
      return coins.slice(0, 6);
    }
    return coins
      .filter(
        (c) =>
          c.baseAsset.toLowerCase().includes(q) ||
          c.symbol.toLowerCase().includes(q) ||
          (c.futuresSymbol && c.futuresSymbol.toLowerCase().includes(q)) ||
          c.name.toLowerCase().includes(q),
      )
      .sort((a, b) => {
        const aExact = a.baseAsset.toLowerCase() === q ? 0 : a.baseAsset.toLowerCase().startsWith(q) ? 1 : 2;
        const bExact = b.baseAsset.toLowerCase() === q ? 0 : b.baseAsset.toLowerCase().startsWith(q) ? 1 : 2;
        return aExact - bExact || b.quoteVolume24h - a.quoteVolume24h;
      })
      .slice(0, 8);
  }, [query, coins, coinsMap, watchlist]);

  const matchingPages = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return QUICK_PAGES;
    return QUICK_PAGES.filter(
      (p) => p.label.toLowerCase().includes(q) || p.desc.toLowerCase().includes(q),
    );
  }, [query]);

  if (typeof document === 'undefined') return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[100] flex items-start justify-center bg-black/75 p-3 pt-12 backdrop-blur-sm sm:pt-20"
      role="dialog"
      aria-modal="true"
      aria-label="Pencarian Cepat Command Palette"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="cp-sheet-in flex max-h-[82dvh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-white/[0.1] bg-[#14181E] shadow-2xl">
        {/* Search Input Header */}
        <div className="flex items-center gap-2.5 border-b border-white/[0.08] px-4 py-3">
          <Search className="h-4.5 w-4.5 shrink-0 text-[#F0B90B]" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && query.trim()) {
                if (matchingCoins.length > 0) {
                  openAnalysis(matchingCoins[0].symbol);
                  onClose();
                } else if (matchingPages.length > 0) {
                  setActiveTab(matchingPages[0].id);
                  onClose();
                }
              }
            }}
            placeholder={`Cari ${coins.length} koin (BTC, SOL, SUI) atau lompat ke halaman...`}
            className="min-h-[34px] w-full bg-transparent text-sm text-[#EAECEF] placeholder-[#5E6673] focus:outline-none focus:shadow-none"
          />
          {query && (
            <button
              type="button"
              onClick={() => {
                setQuery('');
                inputRef.current?.focus();
              }}
              aria-label="Hapus kata kunci"
              className="shrink-0 rounded-md px-2 py-1 text-[11px] font-medium text-[#8B949E] hover:bg-white/[0.06] hover:text-[#EAECEF]"
            >
              Clear
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup pencarian cepat"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-white/[0.08] bg-[#1C2128] text-[#8B949E] hover:text-[#EAECEF]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="cp-scrollbar overflow-y-auto p-3 space-y-4">
          {/* Coins Section */}
          <div>
            <p className="mb-2 px-2 text-[10px] font-semibold uppercase tracking-[0.14em] text-[#5E6673]">
              {query.trim() ? `Hasil Koin (${matchingCoins.length})` : 'Watchlist & Koin Populer'}
            </p>
            {matchingCoins.length === 0 ? (
              <p className="px-2 py-3 text-xs text-[#5E6673]">Koin tidak ditemukan.</p>
            ) : (
              <div className="space-y-1">
                {matchingCoins.map((c) => {
                  const pos = c.priceChangePercent24h >= 0;
                  return (
                    <div
                      key={c.symbol}
                      className="flex items-center justify-between gap-2 rounded-xl border border-transparent bg-[#0B0E11] px-3 py-2 transition hover:border-white/[0.1]"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          openAnalysis(c.symbol);
                          onClose();
                        }}
                        className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <CoinLogo symbol={c.baseAsset} size={22} />
                            <span className="text-sm font-bold text-[#EAECEF]">{c.baseAsset}</span>
                            <span
                              className={`rounded px-1.5 py-0.5 text-[9px] font-bold ${
                                c.hasFutures
                                  ? 'bg-[#F0B90B]/15 text-[#F0B90B]'
                                  : 'bg-white/[0.06] text-[#8B949E]'
                              }`}
                            >
                              {c.hasFutures ? 'FUT' : 'SPOT'}
                            </span>
                            <span className="truncate text-[11px] text-[#5E6673]">{c.name}</span>
                          </div>
                        </div>
                        <div className="shrink-0 text-right">
                          <p className="font-mono tabular-nums text-xs font-bold text-[#EAECEF]">
                            {formatPrice(c.price)}
                          </p>
                          <span
                            className={`font-mono tabular-nums text-[10px] font-semibold ${
                              pos ? 'text-[#00C087]' : 'text-[#F6465D]'
                            }`}
                          >
                            {formatPercent(c.priceChangePercent24h)}
                          </span>
                        </div>
                      </button>

                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          title={`Setup ${c.baseAsset}`}
                          onClick={() => {
                            openSetupForCoin(c.symbol, c.hasFutures ? 'FUTURES' : 'SPOT');
                            onClose();
                          }}
                          className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/[0.08] bg-[#161B22] text-[#F0B90B] hover:border-[#F0B90B]/60"
                        >
                          <ShieldCheck className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          title={`Alert ${c.baseAsset}`}
                          onClick={() => {
                            openPriceAlertsModal(c.symbol);
                            onClose();
                          }}
                          className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/[0.08] bg-[#161B22] text-[#EAECEF] hover:border-[#F0B90B]/60"
                        >
                          <Bell className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Pages Section */}
          {matchingPages.length > 0 && (
            <div>
              <p className="mb-2 px-2 text-[10px] font-semibold uppercase tracking-[0.14em] text-[#5E6673]">
                Navigasi Halaman
              </p>
              <div className="grid grid-cols-1 gap-1 sm:grid-cols-2">
                {matchingPages.map(({ id, label, desc, Icon }) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => {
                      setActiveTab(id);
                      onClose();
                    }}
                    className="flex items-center gap-2.5 rounded-xl border border-transparent bg-[#0B0E11] px-3 py-2 text-left transition hover:border-[#F0B90B]/40"
                  >
                    <Icon className="h-4 w-4 shrink-0 text-[#F0B90B]" />
                    <div className="min-w-0">
                      <p className="truncate text-xs font-semibold text-[#EAECEF]">{label}</p>
                      <p className="truncate text-[10px] text-[#8B949E]">{desc}</p>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
