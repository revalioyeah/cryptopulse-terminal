import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowDownLeft,
  ArrowUpRight,
  BookmarkCheck,
  BookmarkPlus,
  CandlestickChart,
  Copy,
  Eye,
  ExternalLink,
  Flame,
  Globe,
  Layers,
  RefreshCw,
  Send,
  Wallet,
} from 'lucide-react';
import type { OnChainSpotWhaleEvent } from '../../types';
import { fetchOnChainSpotWhaleAccumulations } from '../../services/adapters/onChainSpotWhaleAdapter';
import { sendTelegramHtmlMessage } from '../../services/adapters/telegramAdapter';
import { discoverMultiChainWhales } from '../../services/adapters/whaleDiscoveryEngine';
import { CHAIN_LABELS, type ChainId } from '../../services/adapters/whaleWalletInspector';
import { useAppStore } from '../../store/useAppStore';
import { useSettingsStore } from '../../store/useSettingsStore';
import { formatCompactUsd, formatPrice, formatQty } from '../../utils/format';
import { formatSpotWhaleAccumulationTelegram } from '../../utils/telegramFormatters';
import { CoinLogo } from '../ui/CoinLogo';
import { MultiChainDexRadarCard } from './MultiChainDexRadarCard';
import { WhaleWalletInspectorCard } from './WhaleWalletInspectorCard';

type SpotView = 'BIG_ACCUMULATION' | 'WATCHLIST' | 'DEX_RADAR';
type FlowFilter = 'ALL' | 'ACCUMULATION' | 'DISTRIBUTION';
type DiscoveryFilter = 'ALL' | 'FRESH' | 'ETH' | 'AVAX' | 'BSC';

const DISCOVERY_CHAIN_BADGE: Partial<Record<ChainId, string>> = {
  ETH: 'bg-[#627EEA]/18 text-[#93A8F8]',
  AVAX: 'bg-[#E84142]/18 text-[#FF7B7C]',
  BSC: 'bg-[#F0B90B]/18 text-[#F0B90B]',
  HYPEREVM: 'bg-[#00C087]/18 text-[#5EEAD4]',
};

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

  const [spotView, setSpotView] = useState<SpotView>('BIG_ACCUMULATION');
  const [flowFilter, setFlowFilter] = useState<FlowFilter>('ACCUMULATION');
  const [discoveryFilter, setDiscoveryFilter] = useState<DiscoveryFilter>('ALL');
  const [minUsd, setMinUsd] = useState<number>(150_000);
  const [inspectedAddress, setInspectedAddress] = useState<string>('');
  const [sendingId, setSendingId] = useState<string | null>(null);

  const hasCoins = Object.keys(coinsMap).length > 10;

  // Fetch base feed with $50K floor so lowering filter pills is instant without extra network round-trips
  const feedQuery = useQuery({
    queryKey: ['onchain', 'spot-whale-accumulations'],
    queryFn: () => fetchOnChainSpotWhaleAccumulations(coinsMap, 50_000, false),
    enabled: hasCoins,
    staleTime: 90_000,
    refetchInterval: 180_000,
  });

  const allEvents = useMemo(() => feedQuery.data ?? [], [feedQuery.data]);

  const discoveryQuery = useQuery({
    queryKey: ['onchain', 'multi-chain-whale-discovery', allEvents.length],
    queryFn: () => discoverMultiChainWhales(allEvents, coinsMap, false),
    enabled: hasCoins && !feedQuery.isLoading,
    staleTime: 120_000,
    refetchInterval: 240_000,
  });

  const discoveredWhales = useMemo(() => discoveryQuery.data ?? [], [discoveryQuery.data]);

  const filteredDiscoveredWhales = useMemo(() => {
    return discoveredWhales
      .filter((w) => {
        if (discoveryFilter === 'FRESH') return w.isFreshWallet;
        if (discoveryFilter === 'ETH' || discoveryFilter === 'AVAX' || discoveryFilter === 'BSC') {
          return w.primaryChain === discoveryFilter || w.activeChains.includes(discoveryFilter);
        }
        return true;
      })
      .slice(0, 6);
  }, [discoveredWhales, discoveryFilter]);

  const filteredEvents = useMemo(() => {
    return allEvents.filter((ev) => {
      if (flowFilter !== 'ALL' && ev.flow !== flowFilter) return false;
      return ev.amountUsd >= minUsd;
    });
  }, [allEvents, flowFilter, minUsd]);

  // Compact top 4 accumulated coins above the live feed (filtered by active minUsd)
  const topSpotCoins = useMemo(() => {
    const map = new Map<
      string,
      {
        symbol: string;
        baseAsset: string;
        totalUsd: number;
        count: number;
        avgEstPrice: number;
        livePrice: number;
      }
    >();

    for (const ev of allEvents) {
      if (ev.flow !== 'ACCUMULATION' || ev.amountUsd < minUsd) continue;
      const mid = (ev.estimatedPriceLow + ev.estimatedPriceHigh) / 2;
      const cur = map.get(ev.symbol);
      if (!cur) {
        map.set(ev.symbol, {
          symbol: ev.symbol,
          baseAsset: ev.baseAsset,
          totalUsd: ev.amountUsd,
          count: 1,
          avgEstPrice: mid,
          livePrice: ev.livePrice,
        });
      } else {
        const newTotal = cur.totalUsd + ev.amountUsd;
        cur.avgEstPrice = (cur.avgEstPrice * cur.totalUsd + mid * ev.amountUsd) / newTotal;
        cur.totalUsd = newTotal;
        cur.count += 1;
      }
    }

    return Array.from(map.values())
      .sort((a, b) => b.totalUsd - a.totalUsd)
      .slice(0, 4);
  }, [allEvents, minUsd]);

  const isWalletWatched = (addr: string) =>
    watchedWallets.some((w) => w.address.toLowerCase() === addr.toLowerCase());

  const handleInspectWallet = (addr: string) => {
    setInspectedAddress(addr);
    setSpotView('WATCHLIST');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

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
            ? 'border-[#00C087]/30 bg-[#0B0E11] hover:border-[#00C087]/65'
            : 'border-[#F6465D]/30 bg-[#0B0E11] hover:border-[#F6465D]/65'
        }`}
      >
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
              {isAcc ? 'TARIK BURSA (BELI)' : 'SETOR BURSA (WASPADA JUAL)'}
            </span>
            <span className="rounded bg-[#1E2329] px-2 py-0.5 text-[10px] font-medium text-[#EAECEF]">
              {isAcc ? `dari ${ev.exchangeLabel}` : `ke ${ev.exchangeLabel}`}
            </span>
          </div>

          <span className="font-mono tabular-nums text-[11px] text-[#848E9C]">
            {formatIdDateTime(ev.timestamp)}
          </span>
        </div>

        <div className="mt-2.5 flex flex-wrap items-center gap-2">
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

        <div className="mt-2.5 grid grid-cols-1 gap-2 rounded-xl border border-[#1E2329] bg-[#161A1E]/70 p-2.5 sm:grid-cols-2">
          <div className="min-w-0">
            <span className="text-[10px] uppercase tracking-wide text-[#848E9C]">
              Dompet Bandar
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
              {isAcc ? 'Est. Modal Bandar vs Harga Kini' : 'Harga Saat Setor vs Kini'}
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
                Kini {formatPrice(ev.livePrice)} ({ev.vsLivePercent >= 0 ? '+' : ''}
                {ev.vsLivePercent}%)
              </span>
            </div>
          </div>
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => handleInspectWallet(ev.whaleAddress)}
              className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-[#2B3139] bg-[#161A1E] px-2.5 text-[11px] font-medium text-[#38BDF8] hover:border-[#38BDF8]/60"
            >
              <Wallet className="h-3 w-3" />
              Cek Dompet
            </button>
            <a
              href={ev.arkhamAddressUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-[#2B3139] bg-[#161A1E] px-2.5 text-[11px] font-medium text-[#EAECEF] hover:border-[#F0B90B]/60 hover:text-[#F0B90B]"
            >
              <ExternalLink className="h-3 w-3" />
              Arkham
            </a>
            {isWalletWatched(ev.whaleAddress) ? (
              <span className="inline-flex min-h-[34px] items-center gap-1 rounded-lg bg-[#00C087]/15 px-2.5 text-[11px] font-semibold text-[#00C087]">
                <BookmarkCheck className="h-3 w-3" />
                Dipantau
              </span>
            ) : (
              <button
                type="button"
                onClick={() => handleQuickWatch(ev.whaleAddress, `Whale ${ev.baseAsset}`)}
                className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-[#F0B90B]/40 bg-[#F0B90B]/10 px-2.5 text-[11px] font-semibold text-[#F0B90B] hover:bg-[#F0B90B]/20"
              >
                <BookmarkPlus className="h-3 w-3" />
                + Pantau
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
              Setup DCA
            </button>
          </div>
        </div>
      </article>
    );
  };

  return (
    <div className="space-y-4">
      {/* Clean 3-Sub-Tab Switcher (keeps Spot Bandar uncluttered & focused) */}
      <div className="flex flex-wrap items-center gap-1.5 rounded-2xl border border-white/[0.08] bg-[#161A1E]/80 p-1.5">
        <button
          type="button"
          onClick={() => setSpotView('BIG_ACCUMULATION')}
          className={`inline-flex min-h-[38px] flex-1 items-center justify-center gap-1.5 rounded-xl px-3 text-xs font-semibold transition sm:flex-initial ${
            spotView === 'BIG_ACCUMULATION'
              ? 'bg-[#00C087] text-[#0B0E11]'
              : 'text-[#848E9C] hover:bg-white/[0.04] hover:text-[#EAECEF]'
          }`}
        >
          <Flame className="h-3.5 w-3.5 shrink-0" />
          <span>Akumulasi Besar</span>
        </button>

        <button
          type="button"
          onClick={() => setSpotView('WATCHLIST')}
          className={`inline-flex min-h-[38px] flex-1 items-center justify-center gap-1.5 rounded-xl px-3 text-xs font-semibold transition sm:flex-initial ${
            spotView === 'WATCHLIST'
              ? 'bg-[#00C087] text-[#0B0E11]'
              : 'text-[#848E9C] hover:bg-white/[0.04] hover:text-[#EAECEF]'
          }`}
        >
          <Eye className="h-3.5 w-3.5 shrink-0" />
          <span>Pantau &amp; Cek Dompet ({watchedWallets.length})</span>
        </button>

        <button
          type="button"
          onClick={() => setSpotView('DEX_RADAR')}
          className={`inline-flex min-h-[38px] flex-1 items-center justify-center gap-1.5 rounded-xl px-3 text-xs font-semibold transition sm:flex-initial ${
            spotView === 'DEX_RADAR'
              ? 'bg-[#00C087] text-[#0B0E11]'
              : 'text-[#848E9C] hover:bg-white/[0.04] hover:text-[#EAECEF]'
          }`}
        >
          <Globe className="h-3.5 w-3.5 shrink-0" />
          <span>Radar DEX Tren</span>
        </button>
      </div>

      {/* VIEW 1: AKUMULASI BESAR (Default — clean 2-block layout) */}
      {spotView === 'BIG_ACCUMULATION' && (
        <div className="space-y-4">
          {/* Block 1: Top High-Conviction Whale Accumulators (max 6 cards) */}
          <section className="cp-card p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Flame className="h-4 w-4 shrink-0 text-[#00C087]" />
                <div>
                  <h2 className="text-sm font-semibold text-[#EAECEF]">
                    Top Whale Akumulasi Besar
                  </h2>
                  <p className="text-[11px] text-[#848E9C]">
                    Hanya dompet pribadi (anti bot) dengan borongan besar: ETH &amp; AVAX ≥$150K (atau ≥$100K Fresh), BSC ≥$25K.
                  </p>
                </div>
              </div>

              <button
                type="button"
                disabled={discoveryQuery.isFetching}
                onClick={() => void discoveryQuery.refetch()}
                className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-[#2B3139] bg-[#0B0E11] px-2.5 text-[11px] font-semibold text-[#EAECEF] hover:border-[#00C087]/60 disabled:opacity-50"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${discoveryQuery.isFetching ? 'animate-spin text-[#00C087]' : ''}`}
                />
                Pindai Ulang
              </button>
            </div>

            {/* Slim 5-pill filter */}
            <div className="mb-3 flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: 'ALL', label: `Semua (${discoveredWhales.length})` },
                  {
                    id: 'FRESH',
                    label: `🆕 Fresh (${discoveredWhales.filter((w) => w.isFreshWallet).length})`,
                  },
                  {
                    id: 'ETH',
                    label: `ETH (${discoveredWhales.filter((w) => w.primaryChain === 'ETH' || w.activeChains.includes('ETH')).length})`,
                  },
                  {
                    id: 'AVAX',
                    label: `AVAX (${discoveredWhales.filter((w) => w.primaryChain === 'AVAX' || w.activeChains.includes('AVAX')).length})`,
                  },
                  {
                    id: 'BSC',
                    label: `BSC (${discoveredWhales.filter((w) => w.primaryChain === 'BSC' || w.activeChains.includes('BSC')).length})`,
                  },
                ] as Array<{ id: DiscoveryFilter; label: string }>
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setDiscoveryFilter(tab.id)}
                  className={`min-h-[30px] rounded-lg px-2.5 text-[11px] font-semibold transition ${
                    discoveryFilter === tab.id
                      ? 'bg-[#00C087] text-[#0B0E11]'
                      : 'border border-[#2B3139] bg-[#0B0E11] text-[#848E9C] hover:text-[#EAECEF]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {discoveryQuery.isLoading ? (
              <div className="rounded-xl border border-[#2B3139] bg-[#0B0E11] p-5 text-center text-xs text-[#848E9C]">
                Menyaring dompet whale akumulasi besar di Ethereum, Avalanche, &amp; BNB Chain…
              </div>
            ) : filteredDiscoveredWhales.length === 0 ? (
              <div className="rounded-xl border border-[#2B3139] bg-[#0B0E11] p-5 text-center text-xs text-[#848E9C]">
                Belum ada whale akumulasi besar di filter ini — pilih <strong>Semua</strong> atau klik <strong>Pindai Ulang</strong>.
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {filteredDiscoveredWhales.map((w) => {
                  const watched = isWalletWatched(w.address);
                  const topNames = w.coins.slice(0, 2).map((c) => c.baseAsset).join('/');
                  const labelHint = w.isUltraFresh
                    ? `Fresh Whale ${topNames}`
                    : w.isDexAlpha
                      ? `BSC Whale ${topNames}`
                      : `Whale ${topNames}`;

                  return (
                    <div
                      key={w.address}
                      className={`flex flex-col justify-between rounded-xl border bg-[#0B0E11] p-3.5 ${
                        w.isUltraFresh
                          ? 'border-[#F0B90B]/50'
                          : 'border-[#2B3139] hover:border-[#00C087]/45'
                      }`}
                    >
                      <div>
                        {/* Header: Address + Total Accumulation USD */}
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex min-w-0 items-center gap-1">
                            <code className="truncate font-mono text-xs font-bold text-[#EAECEF]">
                              {w.address.slice(0, 7)}…{w.address.slice(-4)}
                            </code>
                            <button
                              type="button"
                              onClick={() => void handleCopyAddress(w.address)}
                              title="Salin Alamat"
                              className="rounded p-0.5 text-[#848E9C] hover:bg-[#1E2329] hover:text-[#EAECEF]"
                            >
                              <Copy className="h-3 w-3" />
                            </button>
                            <a
                              href={`https://intel.arkm.com/explorer/address/${w.address}`}
                              target="_blank"
                              rel="noreferrer"
                              title="Cek di Arkham"
                              className="rounded p-0.5 text-[#F0B90B] hover:bg-[#1E2329]"
                            >
                              <ExternalLink className="h-3 w-3" />
                            </a>
                          </div>

                          <span className="font-mono tabular-nums shrink-0 text-sm font-bold text-[#00C087]">
                            +{formatCompactUsd(w.totalUsd)}
                          </span>
                        </div>

                        {/* Chain pills + max 2 concise tags */}
                        <div className="mt-2 flex flex-wrap items-center gap-1">
                          {w.activeChains.slice(0, 2).map((ch) => (
                            <span
                              key={ch}
                              className={`rounded px-1.5 py-0.5 text-[9px] font-bold ${
                                DISCOVERY_CHAIN_BADGE[ch] ?? 'bg-[#1E2329] text-[#EAECEF]'
                              }`}
                            >
                              {CHAIN_LABELS[ch]}
                            </span>
                          ))}
                          {w.tags.slice(0, 2).map((tag) => (
                            <span
                              key={tag}
                              className={`rounded px-1.5 py-0.5 text-[9px] font-bold ${
                                tag.includes('Fresh') || tag.includes('Baru')
                                  ? 'bg-[#F0B90B]/18 text-[#F0B90B]'
                                  : tag.includes('Multi-Chain')
                                    ? 'bg-[#38BDF8]/18 text-[#38BDF8]'
                                    : 'bg-[#00C087]/15 text-[#00C087]'
                              }`}
                            >
                              {tag}
                            </span>
                          ))}
                        </div>

                        {/* Coins accumulated */}
                        <div className="mt-2.5 flex flex-wrap gap-1.5">
                          {w.coins.slice(0, 3).map((c) =>
                            c.isBinanceTradable ? (
                              <button
                                key={c.baseAsset}
                                type="button"
                                onClick={() => openAnalysis(c.symbol)}
                                className="inline-flex items-center gap-1 rounded-md border border-[#1E2329] bg-[#161A1E] px-2 py-0.5 text-[10px] font-bold text-[#EAECEF] hover:border-[#F0B90B]/60"
                              >
                                <CoinLogo symbol={c.baseAsset} size={14} />
                                <span>{c.baseAsset}</span>
                                <span className="font-mono tabular-nums text-[9px] text-[#00C087]">
                                  {formatCompactUsd(c.totalUsd)}
                                </span>
                              </button>
                            ) : (
                              <a
                                key={c.baseAsset}
                                href={`https://dexscreener.com/search?q=${encodeURIComponent(c.contractAddress || c.baseAsset)}`}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex items-center gap-1 rounded-md border border-[#1E2329] bg-[#161A1E] px-2 py-0.5 text-[10px] font-bold text-[#EAECEF] hover:border-[#38BDF8]/60"
                              >
                                <CoinLogo symbol={c.baseAsset} size={14} />
                                <span>{c.baseAsset}</span>
                                <span className="rounded bg-[#38BDF8]/15 px-1 text-[8px] text-[#38BDF8]">
                                  DEX
                                </span>
                                <span className="font-mono tabular-nums text-[9px] text-[#00C087]">
                                  {formatCompactUsd(c.totalUsd)}
                                </span>
                              </a>
                            ),
                          )}
                        </div>
                      </div>

                      {/* Footer: 2 clean buttons */}
                      <div className="mt-3 flex items-center justify-between gap-2 border-t border-[#1E2329] pt-2.5">
                        <button
                          type="button"
                          onClick={() => handleInspectWallet(w.address)}
                          className="rounded-lg border border-[#2B3139] bg-[#161A1E] px-2.5 py-1 text-[10px] font-semibold text-[#38BDF8] hover:border-[#38BDF8]/60"
                        >
                          Cek Detail
                        </button>
                        {watched ? (
                          <span className="inline-flex items-center gap-1 rounded-lg bg-[#00C087]/15 px-2.5 py-1 text-[10px] font-semibold text-[#00C087]">
                            <BookmarkCheck className="h-3 w-3" />
                            Dipantau
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => handleQuickWatch(w.address, labelHint)}
                            className="inline-flex items-center gap-1 rounded-lg bg-[#F0B90B] px-2.5 py-1 text-[10px] font-bold text-[#0B0E11] hover:bg-[#F0B90B]/90"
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
            )}
          </section>

          {/* Block 2: Transaksi Akumulasi Besar Terbaru (with sleek 4-coin summary strip) */}
          <section className="space-y-3">
            {/* Compact Top-4 Coin Summary Strip */}
            {topSpotCoins.length > 0 && (
              <div className="cp-card p-3">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold text-[#848E9C]">
                    Paling Banyak Diborong (≥{formatCompactUsd(minUsd)})
                  </span>
                  <span className="text-[10px] text-[#5E6673]">Klik koin untuk lihat chart</span>
                </div>
                <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
                  {topSpotCoins.map((c) => {
                    const diffPct =
                      ((c.livePrice - c.avgEstPrice) / Math.max(c.avgEstPrice, 1e-9)) * 100;
                    return (
                      <button
                        key={c.symbol}
                        type="button"
                        onClick={() => openAnalysis(c.symbol)}
                        className="flex items-center justify-between gap-2 rounded-xl border border-[#2B3139] bg-[#0B0E11] px-3 py-2 text-left transition hover:border-[#F0B90B]/60"
                      >
                        <div className="flex min-w-0 items-center gap-2">
                          <CoinLogo symbol={c.baseAsset} size={20} />
                          <div className="min-w-0">
                            <p className="truncate text-xs font-bold text-[#EAECEF]">
                              ${c.baseAsset}
                            </p>
                            <p className="font-mono tabular-nums text-[10px] text-[#848E9C]">
                              {c.count}× ·{' '}
                              <span className={diffPct <= 3 ? 'text-[#00C087]' : 'text-[#F0B90B]'}>
                                {diffPct >= 0 ? '+' : ''}
                                {diffPct.toFixed(1)}%
                              </span>
                            </p>
                          </div>
                        </div>
                        <span className="font-mono tabular-nums shrink-0 text-xs font-bold text-[#00C087]">
                          +{formatCompactUsd(c.totalUsd)}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Filter Bar + Refresh */}
            <div className="cp-card flex flex-wrap items-center justify-between gap-2.5 p-3">
              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    { id: 'ACCUMULATION', label: 'Indikasi Beli' },
                    { id: 'DISTRIBUTION', label: 'Waspada Jual' },
                    { id: 'ALL', label: 'Semua' },
                  ] as Array<{ id: FlowFilter; label: string }>
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setFlowFilter(opt.id)}
                    className={`min-h-[34px] rounded-lg px-3 text-xs font-semibold transition ${
                      flowFilter === opt.id
                        ? 'bg-[#F0B90B] text-[#0B0E11]'
                        : 'border border-[#2B3139] bg-[#0B0E11] text-[#848E9C] hover:text-[#EAECEF]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {[50_000, 100_000, 150_000, 250_000, 500_000].map((v) => (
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
                <button
                  type="button"
                  disabled={feedQuery.isFetching}
                  onClick={() => void feedQuery.refetch()}
                  title="Cek Transaksi Terbaru"
                  className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-[#2B3139] bg-[#0B0E11] px-2.5 text-[11px] font-semibold text-[#EAECEF] hover:border-[#F0B90B]/60 disabled:opacity-50"
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 ${feedQuery.isFetching ? 'animate-spin text-[#F0B90B]' : ''}`}
                  />
                  <span className="hidden sm:inline">Refresh</span>
                </button>
              </div>
            </div>

            {filteredEvents.length === 0 ? (
              <div className="cp-card p-8 text-center text-xs text-[#848E9C]">
                {feedQuery.isLoading
                  ? 'Memuat transaksi akumulasi besar Spot…'
                  : 'Belum ada transaksi di atas batas nominal ini. Coba turunkan ke ≥$100K atau ≥$50K.'}
              </div>
            ) : (
              <div className="space-y-3">{filteredEvents.map(renderEventCard)}</div>
            )}
          </section>
        </div>
      )}

      {/* VIEW 2: PANTAU & CEK DOMPET (Dedicated clean inspector & watchlist) */}
      {spotView === 'WATCHLIST' && (
        <WhaleWalletInspectorCard
          inspectedAddress={inspectedAddress}
          onSelectAddress={setInspectedAddress}
        />
      )}

      {/* VIEW 3: RADAR DEX TREN (Dedicated L2 & Solana DEX flow monitor) */}
      {spotView === 'DEX_RADAR' && <MultiChainDexRadarCard />}
    </div>
  );
}
