import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowDownLeft,
  ArrowUpRight,
  BookmarkCheck,
  BookmarkPlus,
  CandlestickChart,
  Copy,
  ExternalLink,
  Flame,
  Layers,
  RefreshCw,
  Send,
  Sparkles,
  Wallet,
} from 'lucide-react';
import type { OnChainSpotWhaleEvent } from '../../types';
import { fetchOnChainSpotWhaleAccumulations } from '../../services/adapters/onChainSpotWhaleAdapter';
import { sendTelegramHtmlMessage } from '../../services/adapters/telegramAdapter';
import { useAppStore } from '../../store/useAppStore';
import { useSettingsStore } from '../../store/useSettingsStore';
import { formatCompactUsd, formatPrice, formatQty } from '../../utils/format';
import { formatSpotWhaleAccumulationTelegram } from '../../utils/telegramFormatters';
import { CoinLogo } from '../ui/CoinLogo';
import { WhaleWalletInspectorCard } from './WhaleWalletInspectorCard';

type FlowFilter = 'ALL' | 'ACCUMULATION' | 'DISTRIBUTION';

function formatIdDateTime(ts: number): string {
  return new Date(ts).toLocaleString('id-ID', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function SpotAccumulationPanel() {
  const coinsMap = useAppStore((s) => s.coinsMap);
  const openAnalysis = useAppStore((s) => s.openAnalysis);
  const openSetupForCoin = useAppStore((s) => s.openSetupForCoin);
  const pushToast = useAppStore((s) => s.pushToast);
  const openSettingsModal = useAppStore((s) => s.openSettingsModal);
  const telegramConfig = useSettingsStore((s) => s.telegramConfig);
  const watchedWallets = useSettingsStore((s) => s.watchedWallets);
  const addWatchedWallet = useSettingsStore((s) => s.addWatchedWallet);

  const [flowFilter, setFlowFilter] = useState<FlowFilter>('ACCUMULATION');
  const [minUsd, setMinUsd] = useState<number>(75_000);
  const [inspectedAddress, setInspectedAddress] = useState<string>('');
  const [sendingId, setSendingId] = useState<string | null>(null);

  const hasCoins = Object.keys(coinsMap).length > 10;

  const feedQuery = useQuery({
    queryKey: ['onchain', 'spot-whale-accumulations', minUsd],
    queryFn: () => fetchOnChainSpotWhaleAccumulations(coinsMap, minUsd, false),
    enabled: hasCoins,
    staleTime: 90_000,
    refetchInterval: 180_000,
  });

  const allEvents = useMemo(() => feedQuery.data ?? [], [feedQuery.data]);

  const filteredEvents = useMemo(() => {
    return allEvents.filter((ev) => {
      if (flowFilter !== 'ALL' && ev.flow !== flowFilter) return false;
      return ev.amountUsd >= minUsd;
    });
  }, [allEvents, flowFilter, minUsd]);

  // Aggregate Top Accumulated Spot Coins by USD outflow from exchanges
  const topSpotCoins = useMemo(() => {
    const map = new Map<
      string,
      {
        symbol: string;
        baseAsset: string;
        tokenName: string;
        totalUsd: number;
        count: number;
        exchanges: Set<string>;
        avgEstPrice: number;
        livePrice: number;
      }
    >();

    for (const ev of allEvents) {
      if (ev.flow !== 'ACCUMULATION') continue;
      const mid = (ev.estimatedPriceLow + ev.estimatedPriceHigh) / 2;
      const cur = map.get(ev.symbol);
      if (!cur) {
        map.set(ev.symbol, {
          symbol: ev.symbol,
          baseAsset: ev.baseAsset,
          tokenName: ev.tokenName,
          totalUsd: ev.amountUsd,
          count: 1,
          exchanges: new Set([ev.exchangeLabel]),
          avgEstPrice: mid,
          livePrice: ev.livePrice,
        });
      } else {
        const newTotal = cur.totalUsd + ev.amountUsd;
        cur.avgEstPrice = (cur.avgEstPrice * cur.totalUsd + mid * ev.amountUsd) / newTotal;
        cur.totalUsd = newTotal;
        cur.count += 1;
        cur.exchanges.add(ev.exchangeLabel);
      }
    }

    return Array.from(map.values())
      .sort((a, b) => b.totalUsd - a.totalUsd)
      .slice(0, 6);
  }, [allEvents]);

  // Auto-Discovery: Dompet Akumulator Baru / Berulang dari feed Ethereum + Avalanche
  const discoveredWhales = useMemo(() => {
    const distributing = new Set<string>();
    for (const ev of allEvents) {
      if (ev.flow === 'DISTRIBUTION' && ev.whaleAddress) {
        distributing.add(ev.whaleAddress.toLowerCase());
      }
    }

    const map = new Map<
      string,
      {
        address: string;
        totalUsd: number;
        count: number;
        coins: Set<string>;
        sources: Set<string>;
        latestAt: number;
      }
    >();

    for (const ev of allEvents) {
      if (ev.flow !== 'ACCUMULATION' || !/^0x[a-fA-F0-9]{40}$/.test(ev.whaleAddress)) continue;
      const key = ev.whaleAddress.toLowerCase();
      if (distributing.has(key)) continue;
      const cur = map.get(key);
      if (!cur) {
        map.set(key, {
          address: ev.whaleAddress,
          totalUsd: ev.amountUsd,
          count: 1,
          coins: new Set([ev.baseAsset]),
          sources: new Set([ev.exchangeLabel]),
          latestAt: ev.timestamp,
        });
      } else {
        cur.totalUsd += ev.amountUsd;
        cur.count += 1;
        cur.coins.add(ev.baseAsset);
        cur.sources.add(ev.exchangeLabel);
        cur.latestAt = Math.max(cur.latestAt, ev.timestamp);
      }
    }

    return Array.from(map.values())
      .filter((w) => w.count >= 2 || w.totalUsd >= 120_000)
      .sort((a, b) => {
        // Prioritaskan pembeli berulang / multi-koin, lalu nominal USD terbesar
        const aScore = (a.count >= 2 ? 1_000_000 : 0) + (a.coins.size >= 2 ? 500_000 : 0) + a.totalUsd;
        const bScore = (b.count >= 2 ? 1_000_000 : 0) + (b.coins.size >= 2 ? 500_000 : 0) + b.totalUsd;
        return bScore - aScore;
      })
      .slice(0, 6);
  }, [allEvents]);

  const isWalletWatched = (addr: string) =>
    watchedWallets.some((w) => w.address.toLowerCase() === addr.toLowerCase());

  const handleQuickWatch = (addr: string, labelHint: string) => {
    addWatchedWallet(addr, labelHint);
    pushToast(
      'Masuk Radar Pantauan',
      `${labelHint} (${addr.slice(0, 8)}…) sekarang dipantau otomatis multi-chain.`,
      'success',
    );
  };

  const handleCopyAddress = async (addr: string) => {
    try {
      await navigator.clipboard.writeText(addr);
      pushToast('Alamat Disalin', `${addr.slice(0, 10)}...${addr.slice(-6)} disalin ke clipboard.`, 'success');
    } catch {
      pushToast('Gagal Menyalin', 'Salin alamat secara manual.', 'warning');
    }
  };

  const handleSendTelegram = async (ev: OnChainSpotWhaleEvent) => {
    if (!telegramConfig.botToken || !telegramConfig.chatId) {
      pushToast('Telegram Belum Aktif', 'Atur Bot Token & Chat ID di Settings & Backup.', 'warning');
      openSettingsModal();
      return;
    }
    setSendingId(ev.id);
    try {
      const res = await sendTelegramHtmlMessage(
        telegramConfig,
        formatSpotWhaleAccumulationTelegram(ev),
      );
      if (res.ok) {
        pushToast('Alert Terkirim ke Telegram', `Info akumulasi $${ev.baseAsset} berhasil dikirim.`, 'success');
      } else {
        pushToast('Gagal Kirim Telegram', res.message, 'error');
      }
    } finally {
      setSendingId(null);
    }
  };

  const renderEventCard = (ev: OnChainSpotWhaleEvent) => {
    const isAcc = ev.flow === 'ACCUMULATION';
    const isCheapNow = ev.vsLivePercent <= 2.5;
    return (
      <article
        key={ev.id}
        className={`rounded-2xl border p-3.5 transition ${
          isAcc
            ? 'border-[#00C087]/35 bg-[#0B0E11] hover:border-[#00C087]/70'
            : 'border-[#F6465D]/35 bg-[#0B0E11] hover:border-[#F6465D]/70'
        }`}
      >
        {/* Top Banner: Crystal-clear Buy vs Sell signal */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span
              className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[10px] font-bold uppercase ${
                isAcc
                  ? 'bg-[#00C087]/18 text-[#00C087]'
                  : 'bg-[#F6465D]/20 text-[#F6465D]'
              }`}
            >
              {isAcc ? (
                <ArrowUpRight className="h-3 w-3" />
              ) : (
                <ArrowDownLeft className="h-3 w-3" />
              )}
              {isAcc ? 'INDIKASI BELI · TARIK DARI BURSA' : 'WASPADA JUAL · SETOR KE BURSA'}
            </span>
            <span className="rounded bg-[#1E2329] px-2 py-0.5 text-[10px] font-medium text-[#EAECEF]">
              {isAcc ? `dari ${ev.exchangeLabel}` : `ke ${ev.exchangeLabel}`}
            </span>
          </div>

          <span className="font-mono tabular-nums text-[11px] text-[#848E9C]">
            {formatIdDateTime(ev.timestamp)}
          </span>
        </div>

        {/* Main Institutional Summary */}
        <div className="mt-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <CoinLogo symbol={ev.baseAsset} size={22} />
            <h3 className="text-base font-bold text-[#EAECEF]">
              {ev.tokenName}{' '}
              <span className="text-[#F0B90B]">(${ev.baseAsset})</span>
            </h3>
            <span
              className={`font-mono tabular-nums text-base font-bold ${
                isAcc ? 'text-[#00C087]' : 'text-[#F6465D]'
              }`}
            >
              {formatCompactUsd(ev.amountUsd)}
            </span>
            <span className="font-mono tabular-nums text-xs text-[#848E9C]">
              ({formatQty(ev.amount)} {ev.baseAsset})
            </span>
          </div>
          <p className="mt-1 text-xs text-[#EAECEF]">
            {isAcc
              ? `Bandar menarik ${formatCompactUsd(ev.amountUsd)} $${ev.baseAsset} keluar dari ${ev.exchangeLabel} ke dompet pribadi (tanda beli & disimpan, tidak dijual di bursa).`
              : `Bandar menyetor ${formatCompactUsd(ev.amountUsd)} $${ev.baseAsset} masuk ke ${ev.exchangeLabel} (tanda bersiap untuk dijual di bursa).`}
          </p>
        </div>

        {/* Wallet Address + Price Range */}
        <div className="mt-3 grid grid-cols-1 gap-2 rounded-xl border border-[#1E2329] bg-[#161A1E]/70 p-2.5 sm:grid-cols-2">
          <div className="min-w-0">
            <span className="text-[10px] uppercase tracking-wide text-[#848E9C]">
              Alamat Dompet Bandar
            </span>
            <div className="mt-0.5 flex items-center gap-1.5">
              <code className="truncate font-mono text-[11px] text-[#EAECEF]">
                {ev.whaleAddress}
              </code>
              <button
                type="button"
                onClick={() => void handleCopyAddress(ev.whaleAddress)}
                title="Salin Alamat"
                className="shrink-0 rounded p-1 text-[#848E9C] hover:bg-[#2B3139] hover:text-[#EAECEF]"
              >
                <Copy className="h-3 w-3" />
              </button>
            </div>
          </div>

          <div>
            <span className="text-[10px] uppercase tracking-wide text-[#848E9C]">
              {isAcc ? 'Perkiraan Harga Beli Bandar vs Sekarang' : 'Harga Saat Disetor vs Sekarang'}
            </span>
            <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
              <span className="font-mono tabular-nums text-xs font-semibold text-[#EAECEF]">
                {formatPrice(ev.estimatedPriceLow)} – {formatPrice(ev.estimatedPriceHigh)}
              </span>
              <span
                className={`font-mono tabular-nums rounded px-1.5 py-0.5 text-[10px] font-bold ${
                  isCheapNow
                    ? 'bg-[#00C087]/15 text-[#00C087]'
                    : 'bg-[#F0B90B]/15 text-[#F0B90B]'
                }`}
              >
                Sekarang {formatPrice(ev.livePrice)} ({ev.vsLivePercent >= 0 ? '+' : ''}
                {ev.vsLivePercent}%)
              </span>
            </div>
            <p
              className={`mt-1 text-[10px] ${
                !isAcc ? 'text-[#F6465D]' : isCheapNow ? 'text-[#00C087]' : 'text-[#F0B90B]'
              }`}
            >
              {isAcc
                ? isCheapNow
                  ? '✅ Harga sekarang masih dekat modal bandar — cocok dipantau untuk cicil beli (DCA).'
                  : '⚠️ Harga sudah naik jauh dari modal bandar — tunggu koreksi dulu, jangan FOMO.'
                : '⚠️ Bandar baru setor koin ke bursa — hati-hati rawan turun kalau mau beli sekarang.'}
            </p>
          </div>
        </div>

        {/* Action Row */}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <a
              href={ev.arkhamAddressUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-[#2B3139] bg-[#161A1E] px-2.5 text-[11px] font-medium text-[#EAECEF] hover:border-[#F0B90B]/60 hover:text-[#F0B90B]"
            >
              <ExternalLink className="h-3 w-3" />
              Cek di Arkham
            </a>
            <a
              href={ev.etherscanTxUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-[#2B3139] bg-[#161A1E] px-2.5 text-[11px] font-medium text-[#848E9C] hover:text-[#EAECEF]"
            >
              <ExternalLink className="h-3 w-3" />
              {ev.etherscanTxUrl.includes('snowtrace.io') ? 'Snowtrace' : 'Etherscan'}
            </a>
            <button
              type="button"
              onClick={() => {
                setInspectedAddress(ev.whaleAddress);
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
              className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-[#2B3139] bg-[#161A1E] px-2.5 text-[11px] font-medium text-[#38BDF8] hover:border-[#38BDF8]/60"
            >
              <Wallet className="h-3 w-3" />
              Lacak Dompet Ini
            </button>
            {isWalletWatched(ev.whaleAddress) ? (
              <span className="inline-flex min-h-[34px] items-center gap-1 rounded-lg bg-[#00C087]/15 px-2.5 text-[11px] font-semibold text-[#00C087]">
                <BookmarkCheck className="h-3 w-3" />
                Di Radar
              </span>
            ) : (
              <button
                type="button"
                onClick={() => handleQuickWatch(ev.whaleAddress, `Whale ${ev.baseAsset}`)}
                className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-[#F0B90B]/40 bg-[#F0B90B]/10 px-2.5 text-[11px] font-semibold text-[#F0B90B] hover:bg-[#F0B90B]/20"
              >
                <BookmarkPlus className="h-3 w-3" />
                + Pantau di Radar
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              disabled={sendingId === ev.id}
              onClick={() => void handleSendTelegram(ev)}
              className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-[#2B3139] bg-[#161A1E] px-2.5 text-[11px] font-medium text-[#EAECEF] hover:border-[#F0B90B]/60"
            >
              <Send className="h-3 w-3 text-[#F0B90B]" />
              Telegram
            </button>
            <button
              type="button"
              onClick={() => openAnalysis(ev.symbol)}
              className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-[#2B3139] bg-[#161A1E] px-2.5 text-[11px] font-semibold text-[#EAECEF] hover:border-[#F0B90B]/60"
            >
              <CandlestickChart className="h-3.5 w-3.5 text-[#F0B90B]" />
              Analisa
            </button>
            <button
              type="button"
              onClick={() =>
                openSetupForCoin(ev.symbol, 'SPOT', {
                  notes: `Whale Spot Akumulasi ${formatCompactUsd(ev.amountUsd)} via ${ev.exchangeLabel} (${ev.whaleAddress.slice(0, 10)}...) · Est beli ${formatPrice(ev.estimatedPriceLow)}-${formatPrice(ev.estimatedPriceHigh)}`,
                })
              }
              className="inline-flex min-h-[34px] items-center gap-1 rounded-lg bg-[#F0B90B] px-3 text-[11px] font-semibold text-[#0B0E11] hover:bg-[#F0B90B]/90"
            >
              <Layers className="h-3.5 w-3.5" />
              Setup Spot DCA
            </button>
          </div>
        </div>
      </article>
    );
  };

  return (
    <div className="space-y-4">
      {/* Multi-Chain Whale Wallet Radar & Inspector (ETH, AVAX, Hyperliquid, L2) */}
      <WhaleWalletInspectorCard
        inspectedAddress={inspectedAddress}
        onSelectAddress={setInspectedAddress}
      />

      {/* Auto-Discovery: Dompet Akumulator Baru / Berulang (Ethereum + Avalanche) */}
      {discoveredWhales.length > 0 && (
        <section className="cp-card p-4">
          <div className="mb-3 flex items-center gap-2">
            <Flame className="h-4 w-4 text-[#00C087]" />
            <div>
              <h2 className="text-sm font-semibold text-[#EAECEF]">
                Dompet Akumulator Baru Terdeteksi (Auto-Discovery ETH + AVAX)
              </h2>
              <p className="text-[11px] text-[#848E9C]">
                Dompet pribadi yang otomatis tertangkap sedang menarik koin besar / berulang tanpa setor balik ke bursa — klik <strong>+ Pantau</strong> untuk lacak multi-chain.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
            {discoveredWhales.map((w) => {
              const coinList = Array.from(w.coins);
              const watched = isWalletWatched(w.address);
              const labelHint = `Whale ${coinList.slice(0, 2).join('/')}`;
              return (
                <div
                  key={w.address}
                  className="flex flex-col justify-between rounded-xl border border-[#00C087]/25 bg-[#0B0E11] p-3"
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <code className="font-mono text-xs font-bold text-[#EAECEF]">
                            {w.address.slice(0, 8)}…{w.address.slice(-4)}
                          </code>
                          <span className="rounded bg-[#00C087]/18 px-1.5 py-0.5 text-[9px] font-bold text-[#00C087]">
                            {w.count >= 2 ? `BELI BERULANG ${w.count}×` : 'AKUMULASI BESAR'}
                          </span>
                        </div>
                        <p className="mt-0.5 truncate text-[10px] text-[#848E9C]">
                          via {Array.from(w.sources).join(', ')}
                        </p>
                      </div>
                      <span className="font-mono tabular-nums shrink-0 text-sm font-bold text-[#00C087]">
                        +{formatCompactUsd(w.totalUsd)}
                      </span>
                    </div>

                    <div className="mt-2 flex flex-wrap gap-1">
                      {coinList.slice(0, 4).map((sym) => (
                        <span
                          key={sym}
                          className="inline-flex items-center gap-1 rounded bg-[#161A1E] px-1.5 py-0.5 text-[10px] font-bold text-[#EAECEF]"
                        >
                          <CoinLogo symbol={sym} size={14} />
                          {sym}
                        </span>
                      ))}
                    </div>
                  </div>

                  <div className="mt-2.5 flex items-center justify-between gap-1.5 border-t border-[#1E2329] pt-2">
                    <button
                      type="button"
                      onClick={() => {
                        setInspectedAddress(w.address);
                        window.scrollTo({ top: 0, behavior: 'smooth' });
                      }}
                      className="rounded-md border border-[#2B3139] bg-[#161A1E] px-2 py-1 text-[10px] font-semibold text-[#38BDF8] hover:border-[#38BDF8]/60"
                    >
                      Cek Multi-Chain
                    </button>
                    {watched ? (
                      <span className="inline-flex items-center gap-1 rounded-md bg-[#00C087]/15 px-2 py-1 text-[10px] font-semibold text-[#00C087]">
                        <BookmarkCheck className="h-3 w-3" />
                        Dipantau
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => handleQuickWatch(w.address, labelHint)}
                        className="inline-flex items-center gap-1 rounded-md bg-[#F0B90B] px-2 py-1 text-[10px] font-bold text-[#0B0E11] hover:bg-[#F0B90B]/90"
                      >
                        <BookmarkPlus className="h-3 w-3" />
                        + Pantau
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Top Spot Coins Being Accumulated On-Chain */}
      <section className="cp-card p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-[#F0B90B]" />
            <div>
              <h2 className="text-sm font-semibold text-[#EAECEF]">
                Koin yang Sedang Diborong Bandar Spot (Ethereum + Avalanche)
              </h2>
              <p className="text-[11px] text-[#848E9C]">
                Memindai penarikan besar dari bursa (Coinbase, Binance, OKX, Bybit, Kraken) + 17 kontrak token institusi Ethereum &amp; Avalanche C-Chain.
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={feedQuery.isFetching}
            onClick={() => void feedQuery.refetch()}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-[#2B3139] bg-[#0B0E11] px-3 text-xs font-semibold text-[#EAECEF] hover:border-[#F0B90B]/60 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${feedQuery.isFetching ? 'animate-spin text-[#F0B90B]' : ''}`} />
            <span>Cek Terbaru</span>
          </button>
        </div>

        {topSpotCoins.length > 0 ? (
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
            {topSpotCoins.map((c) => {
              const diffPct = ((c.livePrice - c.avgEstPrice) / Math.max(c.avgEstPrice, 1e-9)) * 100;
              return (
                <div
                  key={c.symbol}
                  className="flex flex-col justify-between rounded-xl border border-[#2B3139] bg-[#0B0E11] p-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-start gap-2">
                      <CoinLogo symbol={c.baseAsset} size={24} className="mt-0.5" />
                      <div>
                        <span className="text-sm font-bold text-[#EAECEF]">
                          {c.tokenName} <span className="text-[#F0B90B]">(${c.baseAsset})</span>
                        </span>
                        <p className="text-[10px] text-[#848E9C]">
                          {c.count}x tarik simpan (Indikasi Beli) · {Array.from(c.exchanges).join(', ')}
                        </p>
                      </div>
                    </div>
                    <span className="font-mono tabular-nums text-sm font-bold text-[#00C087]">
                      +{formatCompactUsd(c.totalUsd)}
                    </span>
                  </div>

                  <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-[#1E2329] pt-2">
                    <span className="font-mono tabular-nums text-[10px] text-[#848E9C]">
                      Est. Modal {formatPrice(c.avgEstPrice)} · Kini{' '}
                      <strong className={diffPct <= 3 ? 'text-[#00C087]' : 'text-[#F0B90B]'}>
                        {diffPct >= 0 ? '+' : ''}
                        {diffPct.toFixed(1)}%
                      </strong>
                    </span>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => openAnalysis(c.symbol)}
                        className="rounded-md border border-[#2B3139] px-2 py-1 text-[10px] font-semibold text-[#EAECEF] hover:border-[#F0B90B]/60"
                      >
                        Chart
                      </button>
                      <button
                        type="button"
                        onClick={() => openSetupForCoin(c.symbol, 'SPOT')}
                        className="rounded-md bg-[#F0B90B] px-2 py-1 text-[10px] font-bold text-[#0B0E11]"
                      >
                        Cicil Spot
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="rounded-xl border border-[#2B3139] bg-[#0B0E11] p-5 text-center text-xs text-[#848E9C]">
            {feedQuery.isLoading
              ? 'Sedang memindai transaksi koin besar terbaru dari Coinbase, Binance, OKX, Bybit, Kraken...'
              : 'Belum ada penarikan koin besar di atas batas nominal saat ini — coba turunkan batas nominal atau klik Cek Terbaru.'}
          </div>
        )}
      </section>

      {/* Filter Bar & Live On-Chain Spot Whale Feed */}
      <section className="space-y-3">
        <div className="cp-card flex flex-wrap items-center justify-between gap-2.5 p-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'ACCUMULATION', label: 'Indikasi Beli (Tarik Bursa)' },
                { id: 'DISTRIBUTION', label: 'Waspada Jual (Setor Bursa)' },
                { id: 'ALL', label: 'Semua (Beli & Jual)' },
              ] as Array<{ id: FlowFilter; label: string }>
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setFlowFilter(opt.id)}
                className={`min-h-[36px] rounded-lg px-3 text-xs font-semibold transition ${
                  flowFilter === opt.id
                    ? 'bg-[#F0B90B] text-[#0B0E11]'
                    : 'border border-[#2B3139] bg-[#0B0E11] text-[#848E9C] hover:text-[#EAECEF]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-1">
            {[50_000, 75_000, 250_000, 500_000, 1_000_000].map((v) => (
              <button
                key={v}
                type="button"
                onClick={() => setMinUsd(v)}
                className={`font-mono tabular-nums min-h-[34px] rounded-lg px-2.5 text-[11px] font-semibold transition ${
                  minUsd === v
                    ? 'bg-[#00C087] text-[#0B0E11]'
                    : 'border border-[#2B3139] bg-[#0B0E11] text-[#848E9C] hover:text-[#EAECEF]'
                }`}
              >
                ≥{formatCompactUsd(v)}
              </button>
            ))}
          </div>
        </div>

        {filteredEvents.length === 0 ? (
          <div className="cp-card p-8 text-center text-xs text-[#848E9C]">
            {feedQuery.isLoading
              ? 'Memuat data transaksi bandar Spot...'
              : 'Belum ada transaksi yang sesuai filter ini. Coba pilih nominal ≥$50K atau klik Cek Terbaru.'}
          </div>
        ) : (
          <div className="space-y-3">{filteredEvents.map(renderEventCard)}</div>
        )}
      </section>
    </div>
  );
}
