import { useEffect, useState } from 'react';
import { useQueries, useQuery } from '@tanstack/react-query';
import {
  ArrowDownLeft,
  ArrowUpRight,
  Bookmark,
  BookmarkCheck,
  CandlestickChart,
  Check,
  Copy,
  ExternalLink,
  Layers,
  Radar,
  RefreshCw,
  Search,
  Trash2,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import {
  CHAIN_LABELS,
  extractEvmAddress,
  fetchWalletMultiChainSnapshot,
  inspectWhaleWallet,
  type ChainId,
  type WalletCoinSummary,
  type WalletHolding,
  type WalletTransfer,
  type WhaleWalletSnapshot,
} from '../../services/adapters/whaleWalletInspector';
import { useAppStore } from '../../store/useAppStore';
import {
  useSettingsStore,
  type WatchedWalletSnapshot,
} from '../../store/useSettingsStore';
import { formatCompactUsd, formatPrice, formatQty } from '../../utils/format';
import { CoinLogo } from '../ui/CoinLogo';

interface WhaleWalletInspectorCardProps {
  inspectedAddress: string;
  onSelectAddress: (address: string) => void;
}

const CHAIN_BADGE_STYLE: Record<ChainId, string> = {
  ETH: 'bg-[#627EEA]/18 text-[#93A8F8]',
  AVAX: 'bg-[#E84142]/18 text-[#FF7B7C]',
  HYPEREVM: 'bg-[#00C087]/18 text-[#5EEAD4]',
  HYPERCORE: 'bg-[#14B8A6]/18 text-[#2DD4BF]',
  OP: 'bg-[#FF0420]/18 text-[#FB7185]',
  ARB: 'bg-[#28A0F0]/18 text-[#60A5FA]',
  BASE: 'bg-[#0052FF]/18 text-[#60A5FA]',
  BSC: 'bg-[#F0B90B]/18 text-[#F0B90B]',
  POL: 'bg-[#8247E5]/18 text-[#C084FC]',
  MNT: 'bg-[#EAECEF]/12 text-[#EAECEF]',
  SONIC: 'bg-[#F97316]/18 text-[#FDBA74]',
  LINEA: 'bg-[#38BDF8]/18 text-[#7DD3FC]',
  ZKSYNC: 'bg-[#6366F1]/18 text-[#A5B4FC]',
  OTHER: 'bg-[#2B3139] text-[#EAECEF]',
};

function TokenIcon({ symbol, logoUrl, size }: { symbol: string; logoUrl?: string; size: number }) {
  const [failed, setFailed] = useState(false);
  if (logoUrl && !failed) {
    return (
      <img
        src={logoUrl}
        alt=""
        aria-hidden="true"
        width={size}
        height={size}
        loading="lazy"
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        className="inline-block shrink-0 rounded-full bg-[#1E2329] object-cover"
        style={{ width: size, height: size }}
      />
    );
  }
  return <CoinLogo symbol={symbol} size={size} />;
}

function dexScreenerUrl(contractAddress?: string, baseAsset?: string): string {
  const q = encodeURIComponent(contractAddress || baseAsset || '');
  return `https://dexscreener.com/search?q=${q}`;
}

const VERDICT_META: Record<
  WalletCoinSummary['verdict'],
  { label: string; badgeClass: string; borderClass: string }
> = {
  AKUMULASI_KUAT: {
    label: 'AKUMULASI KUAT',
    badgeClass: 'bg-[#00C087]/20 text-[#00C087]',
    borderClass: 'border-[#00C087]/40',
  },
  AKUMULASI: {
    label: 'AKUMULASI',
    badgeClass: 'bg-[#00C087]/15 text-[#00C087]',
    borderClass: 'border-[#00C087]/25',
  },
  HOLDING_ONCHAIN: {
    label: 'HOLDING ON-CHAIN',
    badgeClass: 'bg-[#38BDF8]/18 text-[#38BDF8]',
    borderClass: 'border-[#38BDF8]/30',
  },
  NETRAL: {
    label: 'NETRAL / CAMPURAN',
    badgeClass: 'bg-[#F0B90B]/15 text-[#F0B90B]',
    borderClass: 'border-[#2B3139]',
  },
  DISTRIBUSI: {
    label: 'MULAI JUAL / KELUAR',
    badgeClass: 'bg-[#F6465D]/15 text-[#F6465D]',
    borderClass: 'border-[#F6465D]/25',
  },
  DISTRIBUSI_KUAT: {
    label: 'WASPADA JUAL KUAT',
    badgeClass: 'bg-[#F6465D]/20 text-[#F6465D]',
    borderClass: 'border-[#F6465D]/40',
  },
};

const TRANSFER_META: Record<
  WalletTransfer['kind'],
  { label: string; isIn: boolean; badgeClass: string }
> = {
  TARIK_DARI_BURSA: {
    label: 'TARIK DARI BURSA',
    isIn: true,
    badgeClass: 'bg-[#00C087]/20 text-[#00C087]',
  },
  TERIMA_DARI_DOMPET: {
    label: 'MASUK (DOMPET / OTC)',
    isIn: true,
    badgeClass: 'bg-[#38BDF8]/15 text-[#38BDF8]',
  },
  SETOR_KE_BURSA: {
    label: 'SETOR KE BURSA',
    isIn: false,
    badgeClass: 'bg-[#F6465D]/20 text-[#F6465D]',
  },
  KIRIM_KE_DOMPET: {
    label: 'KELUAR KE DOMPET',
    isIn: false,
    badgeClass: 'bg-[#F0B90B]/15 text-[#F0B90B]',
  },
};

function formatDateId(ts: number): string {
  return new Date(ts).toLocaleString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function buildBaselineFromSnapshot(snap: WhaleWalletSnapshot): WatchedWalletSnapshot {
  const map: Record<string, number> = {};
  for (const h of snap.holdings) {
    map[h.baseAsset] = (map[h.baseAsset] ?? 0) + h.amount;
  }
  return {
    capturedAt: snap.fetchedAt,
    totalUsd: snap.holdingsTotalUsd,
    holdings: map,
  };
}

interface HoldingDelta {
  baseAsset: string;
  deltaQty: number;
  deltaUsd: number;
}

function computeDeltas(
  current: WhaleWalletSnapshot,
  baseline: WatchedWalletSnapshot | undefined,
): HoldingDelta[] {
  if (!baseline) return [];
  const curQty = new Map<string, number>();
  const priceByAsset = new Map<string, number>();
  for (const h of current.holdings) {
    curQty.set(h.baseAsset, (curQty.get(h.baseAsset) ?? 0) + h.amount);
    if (h.livePrice > 0) priceByAsset.set(h.baseAsset, h.livePrice);
  }
  const allAssets = new Set<string>([...curQty.keys(), ...Object.keys(baseline.holdings)]);
  const deltas: HoldingDelta[] = [];
  for (const asset of allAssets) {
    const now = curQty.get(asset) ?? 0;
    const prev = baseline.holdings[asset] ?? 0;
    const diff = now - prev;
    const refBase = Math.max(now, prev);
    const pct = refBase > 0 ? Math.abs(diff) / refBase : 0;
    const price = priceByAsset.get(asset) ?? 0;
    const deltaUsd = diff * price;
    // Hanya tandai perubahan signifikan (≥ 1% atau ≥ $500)
    if (pct >= 0.01 || Math.abs(deltaUsd) >= 500) {
      deltas.push({ baseAsset: asset, deltaQty: diff, deltaUsd });
    }
  }
  return deltas.sort((a, b) => Math.abs(b.deltaUsd) - Math.abs(a.deltaUsd));
}

function aggregateHoldingCount(holdings: WalletHolding[]): number {
  return new Set(holdings.map((h) => h.baseAsset)).size;
}

const CURATED_VERIFIED_WHALES: Array<{
  address: string;
  label: string;
  summary: string;
  chains: ChainId[];
}> = [
  {
    address: '0xEf1Ca39Ed10254809E5E37C4c065FECf5f7c60E4',
    label: 'Whale Multi-Chain (ONDO/AVAX/HYPE)',
    summary: 'Akumulasi besar ONDO (ETH), AVAX (Avalanche) & HYPE (HyperEVM)',
    chains: ['ETH', 'AVAX', 'HYPEREVM'],
  },
  {
    address: '0xecb63caa47c7c4e77f60f1ce858cf28dc2b82b00',
    label: 'HL Mega Whale #1',
    summary: 'Staking >110K HYPE + akun Hyperliquid Perps puluhan juta USD',
    chains: ['HYPERCORE'],
  },
  {
    address: '0x45d26f28196d226497130c4bac709d808fed4029',
    label: 'HL Macro Whale #3',
    summary: 'Staking >104K HYPE + Spot & Perps Hyperliquid aktif',
    chains: ['HYPERCORE'],
  },
  {
    address: '0xdf954bbe619273a56e0cfa90dad8382195dc7d72',
    label: 'HL Smart Money #2',
    summary: 'Staking >100K HYPE + cadangan likuiditas besar di HyperCore',
    chains: ['HYPERCORE'],
  },
  {
    address: '0x3dc908374e11623d8eb9f07dfc7a2e5e803a54b0',
    label: 'HL Swing Whale #5',
    summary: 'Holding >80K Spot HYPE + posisi swing aktif',
    chains: ['HYPERCORE'],
  },
  {
    address: '0x7fdafde5cfb5465924316eced2d3715494c517d1',
    label: 'BobbyBigSize (HL Whale)',
    summary: 'Staking >10K HYPE + akun Hyperliquid aktif >$20M',
    chains: ['HYPERCORE'],
  },
  {
    address: '0xb695651daa495f59dd2725c6fe98322d8b51a92d',
    label: 'HL Alpha Whale #7',
    summary: 'Staking >10K HYPE + akun Perps institusional',
    chains: ['HYPERCORE'],
  },
];

export function WhaleWalletInspectorCard({
  inspectedAddress,
  onSelectAddress,
}: WhaleWalletInspectorCardProps) {
  const coinsMap = useAppStore((s) => s.coinsMap);
  const openAnalysis = useAppStore((s) => s.openAnalysis);
  const openSetupForCoin = useAppStore((s) => s.openSetupForCoin);
  const pushToast = useAppStore((s) => s.pushToast);

  const watchedWallets = useSettingsStore((s) => s.watchedWallets);
  const addWatchedWallet = useSettingsStore((s) => s.addWatchedWallet);
  const saveWatchedWalletBaseline = useSettingsStore((s) => s.saveWatchedWalletBaseline);
  const removeWatchedWallet = useSettingsStore((s) => s.removeWatchedWallet);

  const [inputText, setInputText] = useState(inspectedAddress);
  const [lastSyncedAddr, setLastSyncedAddr] = useState(inspectedAddress);
  const [labelDraft, setLabelDraft] = useState('');
  const [showAllTransfers, setShowAllTransfers] = useState(false);
  const [showCatalog, setShowCatalog] = useState(false);

  if (inspectedAddress && inspectedAddress !== lastSyncedAddr) {
    setLastSyncedAddr(inspectedAddress);
    setInputText(inspectedAddress);
    setShowAllTransfers(false);
  }

  const hasCoins = Object.keys(coinsMap).length > 10;

  // Live Multi-Chain Snapshot untuk SEMUA dompet pantauan secara paralel
  const radarQueries = useQueries({
    queries: watchedWallets.map((w) => ({
      queryKey: ['onchain', 'whale-wallet-snapshot', w.address.toLowerCase()],
      queryFn: () => fetchWalletMultiChainSnapshot(w.address, coinsMap),
      enabled: hasCoins,
      staleTime: 120_000,
      refetchInterval: 240_000,
      retry: 1,
    })),
  });

  // Kunci patokan saldo awal otomatis untuk dompet pantauan yang baru pertama kali terpindai
  useEffect(() => {
    watchedWallets.forEach((w, idx) => {
      const snap = radarQueries[idx]?.data;
      if (snap && !w.baselineSnapshot && snap.holdings.length > 0) {
        saveWatchedWalletBaseline(w.address, buildBaselineFromSnapshot(snap));
      }
    });
  }, [watchedWallets, radarQueries, saveWatchedWalletBaseline]);

  // Inspeksi mendalam saat 1 dompet dipilih / dicari
  const profileQuery = useQuery({
    queryKey: ['onchain', 'whale-wallet-profile', inspectedAddress.toLowerCase()],
    queryFn: () => inspectWhaleWallet(inspectedAddress, coinsMap),
    enabled: Boolean(inspectedAddress) && hasCoins,
    staleTime: 60_000,
    retry: 1,
  });

  const isSaved = Boolean(
    inspectedAddress &&
      watchedWallets.some((w) => w.address.toLowerCase() === inspectedAddress.toLowerCase()),
  );

  const isAnyRadarFetching = radarQueries.some((q) => q.isFetching);

  const handleRefreshAllRadar = () => {
    for (const q of radarQueries) void q.refetch();
  };

  const handleSubmit = () => {
    const extracted = extractEvmAddress(inputText);
    if (!extracted) {
      pushToast(
        'Alamat Tidak Valid',
        'Tempel alamat dompet EVM 0x… (42 karakter) atau langsung link Arkham / Etherscan / Snowtrace.',
        'warning',
      );
      return;
    }
    setInputText(extracted);
    setLastSyncedAddr(extracted);
    setShowAllTransfers(false);
    onSelectAddress(extracted);
  };

  const handleSaveWallet = () => {
    if (!inspectedAddress) return;
    const profile = profileQuery.data;
    const topAssets = (profile?.holdings ?? []).slice(0, 3).map((h) => h.baseAsset);
    const defaultLabel =
      labelDraft.trim() ||
      profile?.publicLabel ||
      profile?.ensName ||
      (topAssets.length > 0
        ? `Whale (${topAssets.join('/')})`
        : `Whale ${inspectedAddress.slice(0, 6)}…${inspectedAddress.slice(-4)}`);
    const baseline = profile ? buildBaselineFromSnapshot(profile) : undefined;
    addWatchedWallet(inspectedAddress, defaultLabel, baseline);
    setLabelDraft('');
    pushToast(
      'Dompet Masuk Radar Pantauan',
      `${defaultLabel} sekarang dipantau otomatis multi-chain (ETH, AVAX, Hyperliquid, dll).`,
      'success',
    );
  };

  const handleCopy = async (addr: string) => {
    try {
      await navigator.clipboard.writeText(addr);
      pushToast('Alamat Disalin', `${addr.slice(0, 10)}…${addr.slice(-6)} disalin.`, 'success');
    } catch {
      pushToast('Gagal Menyalin', 'Salin alamat secara manual.', 'warning');
    }
  };

  const profile = profileQuery.data;
  const visibleTransfers = profile
    ? showAllTransfers
      ? profile.transfers
      : profile.transfers.slice(0, 16)
    : [];

  return (
    <section className="cp-card space-y-4 p-4">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex items-start gap-2">
          <Radar className="mt-0.5 h-4 w-4 shrink-0 text-[#F0B90B]" />
          <div>
            <h2 className="text-sm font-semibold text-[#EAECEF]">
              Radar Dompet Bandar Multi-Chain (ETH · Avalanche · Hyperliquid · L2)
            </h2>
            <p className="text-[11px] text-[#848E9C]">
              Lacak portofolio bandar lintas jaringan secara otomatis — termasuk aset di{' '}
              <span className="text-[#EAECEF]">Ethereum, Avalanche C-Chain, HyperEVM, HyperCore, Optimism, Arbitrum, Base, BNB, Polygon</span>.
              Deteksi otomatis jika bandar menambah beli atau mulai melepas aset.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setShowCatalog((v) => !v)}
            className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border px-2.5 text-[11px] font-semibold transition ${
              showCatalog
                ? 'border-[#F0B90B] bg-[#F0B90B]/15 text-[#F0B90B]'
                : 'border-[#2B3139] bg-[#0B0E11] text-[#EAECEF] hover:border-[#F0B90B]/60'
            }`}
          >
            <Bookmark className="h-3.5 w-3.5 text-[#F0B90B]" />
            Katalog Whale ({CURATED_VERIFIED_WHALES.length})
          </button>

          {watchedWallets.length > 0 && (
            <button
              type="button"
              onClick={handleRefreshAllRadar}
              disabled={isAnyRadarFetching}
              className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-[#2B3139] bg-[#0B0E11] px-2.5 text-[11px] font-medium text-[#EAECEF] hover:border-[#F0B90B]/60 disabled:opacity-60"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${isAnyRadarFetching ? 'animate-spin text-[#F0B90B]' : ''}`} />
              Segarkan Radar
            </button>
          )}
        </div>
      </div>

      {/* Curated Verified Multi-Chain & Hyperliquid Whale Catalog */}
      {showCatalog && (
        <div className="rounded-xl border border-[#F0B90B]/30 bg-[#0B0E11] p-3">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-xs font-semibold text-[#F0B90B]">
                Katalog Dompet Whale Terverifikasi (Aktif Multi-Chain &amp; Hyperliquid)
              </h3>
              <p className="text-[10px] text-[#848E9C]">
                Klik <strong>+ Pantau</strong> untuk memasukkan dompet ke Radar Multi-Chain Anda, atau <strong>Cek Detail</strong> untuk langsung melihat isi asetnya.
              </p>
            </div>
          </div>
          <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
            {CURATED_VERIFIED_WHALES.map((item) => {
              const alreadyWatched = watchedWallets.some(
                (w) => w.address.toLowerCase() === item.address.toLowerCase(),
              );
              return (
                <div
                  key={item.address}
                  className="flex items-center justify-between gap-2 rounded-lg border border-[#2B3139] bg-[#161A1E] px-2.5 py-2"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="truncate text-xs font-bold text-[#EAECEF]">{item.label}</span>
                      {item.chains.map((ch) => (
                        <span
                          key={ch}
                          className={`rounded px-1 py-0.5 text-[9px] font-semibold ${CHAIN_BADGE_STYLE[ch]}`}
                        >
                          {CHAIN_LABELS[ch]}
                        </span>
                      ))}
                    </div>
                    <p className="mt-0.5 truncate text-[10px] text-[#848E9C]">{item.summary}</p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        setInputText(item.address);
                        setLastSyncedAddr(item.address);
                        onSelectAddress(item.address);
                      }}
                      className="rounded-md border border-[#2B3139] bg-[#0B0E11] px-2 py-1 text-[10px] font-medium text-[#38BDF8] hover:border-[#38BDF8]/60"
                    >
                      Cek
                    </button>
                    {alreadyWatched ? (
                      <span className="inline-flex items-center gap-0.5 rounded-md bg-[#00C087]/15 px-2 py-1 text-[10px] font-semibold text-[#00C087]">
                        <Check className="h-3 w-3" />
                        Dipantau
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          addWatchedWallet(item.address, item.label);
                          pushToast(
                            'Masuk Radar Pantauan',
                            `${item.label} ditambahkan ke Radar Multi-Chain.`,
                            'success',
                          );
                        }}
                        className="rounded-md bg-[#F0B90B] px-2 py-1 text-[10px] font-bold text-[#0B0E11] hover:bg-[#F0B90B]/90"
                      >
                        + Pantau
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Live Multi-Chain Watched Wallets Grid */}
      {watchedWallets.length > 0 && (
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
          {watchedWallets.map((w, idx) => {
            const q = radarQueries[idx];
            const snap = q?.data;
            const isSelected = inspectedAddress.toLowerCase() === w.address.toLowerCase();
            const deltas = snap ? computeDeltas(snap, w.baselineSnapshot) : [];

            return (
              <div
                key={w.address}
                className={`rounded-xl border p-3 transition ${
                  isSelected
                    ? 'border-[#F0B90B] bg-[#F0B90B]/[0.05]'
                    : 'border-[#2B3139] bg-[#0B0E11] hover:border-[#F0B90B]/45'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <BookmarkCheck className="h-3.5 w-3.5 shrink-0 text-[#F0B90B]" />
                      <span className="truncate text-xs font-bold text-[#EAECEF]">{w.label}</span>
                      <code className="font-mono text-[10px] text-[#848E9C]">
                        {w.address.slice(0, 6)}…{w.address.slice(-4)}
                      </code>
                    </div>
                    {snap && snap.activeChains.length > 0 && (
                      <div className="mt-1 flex flex-wrap gap-1">
                        {snap.activeChains.map((ch) => (
                          <span
                            key={ch}
                            className={`rounded px-1.5 py-0.5 text-[9px] font-bold ${CHAIN_BADGE_STYLE[ch]}`}
                          >
                            {CHAIN_LABELS[ch]}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="shrink-0 text-right">
                    {q?.isLoading ? (
                      <span className="text-[11px] text-[#848E9C]">Memindai…</span>
                    ) : snap ? (
                      <>
                        <div className="font-mono tabular-nums text-sm font-bold text-[#00C087]">
                          {formatCompactUsd(snap.holdingsTotalUsd + snap.perpAccountUsd)}
                        </div>
                        <div className="text-[10px] text-[#848E9C]">
                          {aggregateHoldingCount(snap.holdings)} aset aktif
                        </div>
                      </>
                    ) : (
                      <span className="text-[10px] text-[#F6465D]">Gagal muat</span>
                    )}
                  </div>
                </div>

                {/* Top Multi-Chain Holdings */}
                {snap && snap.holdings.length > 0 && (
                  <div className="mt-2.5 flex flex-wrap gap-1.5">
                    {snap.holdings.slice(0, 5).map((h) => {
                      const pillBody = (
                        <>
                          <TokenIcon symbol={h.baseAsset} logoUrl={h.logoUrl} size={16} />
                          <span className="font-bold text-[#EAECEF]">{h.baseAsset}</span>
                          <span className="font-mono tabular-nums text-[#EAECEF]">
                            {formatQty(h.amount)}
                          </span>
                          <span className="font-mono tabular-nums text-[10px] text-[#00C087]">
                            {formatCompactUsd(h.valueUsd)}
                          </span>
                          <span className={`rounded px-1 text-[9px] font-semibold ${CHAIN_BADGE_STYLE[h.chain]}`}>
                            {h.chain === 'HYPEREVM' ? 'HL-EVM' : h.chain === 'HYPERCORE' ? 'HL' : h.chain}
                          </span>
                        </>
                      );
                      const key = `${h.chain}-${h.baseAsset}-${h.detail ?? ''}-${h.contractAddress ?? ''}`;
                      return h.isBinanceTradable ? (
                        <button
                          key={key}
                          type="button"
                          onClick={() => openAnalysis(h.symbol)}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-[#2B3139] bg-[#161A1E] px-2 py-1 text-[11px] transition hover:border-[#F0B90B]/60"
                        >
                          {pillBody}
                        </button>
                      ) : (
                        <a
                          key={key}
                          href={dexScreenerUrl(h.contractAddress, h.baseAsset)}
                          target="_blank"
                          rel="noreferrer"
                          title="Token DEX / On-Chain — buka di DexScreener"
                          className="inline-flex items-center gap-1.5 rounded-lg border border-[#2B3139] bg-[#161A1E] px-2 py-1 text-[11px] transition hover:border-[#38BDF8]/60"
                        >
                          {pillBody}
                        </a>
                      );
                    })}
                  </div>
                )}

                {/* Balance Delta Alert vs Saved Baseline */}
                {deltas.length > 0 && (
                  <div className="mt-2 flex flex-wrap items-center justify-between gap-1.5 rounded-lg border border-[#F0B90B]/35 bg-[#F0B90B]/10 px-2.5 py-1.5">
                    <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-bold">
                      {deltas.slice(0, 3).map((d) => {
                        const isAdd = d.deltaQty > 0;
                        return (
                          <span
                            key={d.baseAsset}
                            className={`inline-flex items-center gap-0.5 ${
                              isAdd ? 'text-[#00C087]' : 'text-[#F6465D]'
                            }`}
                          >
                            {isAdd ? (
                              <TrendingUp className="h-3 w-3" />
                            ) : (
                              <TrendingDown className="h-3 w-3" />
                            )}
                            {isAdd ? 'NAMBAH' : 'BERKURANG'} {isAdd ? '+' : ''}
                            {formatQty(d.deltaQty)} {d.baseAsset}
                          </span>
                        );
                      })}
                    </div>
                    {snap && (
                      <button
                        type="button"
                        onClick={() => {
                          saveWatchedWalletBaseline(w.address, buildBaselineFromSnapshot(snap));
                          pushToast('Patokan Diperbarui', `Saldo terbaru ${w.label} disimpan sebagai patokan baru.`, 'info');
                        }}
                        className="inline-flex items-center gap-1 rounded bg-[#161A1E] px-1.5 py-0.5 text-[10px] text-[#EAECEF] hover:text-[#F0B90B]"
                      >
                        <Check className="h-2.5 w-2.5" />
                        Tandai Dibaca
                      </button>
                    )}
                  </div>
                )}

                {/* Card Footer Actions */}
                <div className="mt-2.5 flex flex-wrap items-center justify-between gap-1.5 border-t border-[#1E2329] pt-2">
                  <button
                    type="button"
                    onClick={() => {
                      setInputText(w.address);
                      setLastSyncedAddr(w.address);
                      onSelectAddress(isSelected ? '' : w.address);
                    }}
                    className={`inline-flex min-h-[30px] items-center gap-1 rounded-lg px-2.5 text-[11px] font-semibold transition ${
                      isSelected
                        ? 'bg-[#F0B90B] text-[#0B0E11]'
                        : 'border border-[#2B3139] bg-[#161A1E] text-[#38BDF8] hover:border-[#38BDF8]/60'
                    }`}
                  >
                    <Search className="h-3 w-3" />
                    {isSelected ? 'Tutup Detail' : 'Detail Modal & Riwayat'}
                  </button>

                  <div className="flex items-center gap-1">
                    <a
                      href={`https://intel.arkm.com/explorer/address/${w.address}`}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex min-h-[30px] items-center gap-1 rounded-lg border border-[#2B3139] bg-[#161A1E] px-2 text-[10px] font-medium text-[#F0B90B] hover:border-[#F0B90B]/60"
                    >
                      <ExternalLink className="h-3 w-3" />
                      Arkham
                    </a>
                    <button
                      type="button"
                      onClick={() => removeWatchedWallet(w.address)}
                      title="Hapus dari radar pantauan"
                      aria-label={`Hapus ${w.label}`}
                      className="inline-flex min-h-[30px] items-center rounded-lg border border-[#2B3139] bg-[#161A1E] px-2 text-[#848E9C] hover:border-[#F6465D]/50 hover:text-[#F6465D]"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Search / Add Any EVM Whale Wallet */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          handleSubmit();
        }}
        className="flex flex-col gap-2 sm:flex-row"
      >
        <input
          type="text"
          value={inputText}
          onChange={(e) => setInputText(e.target.value)}
          placeholder="Tempel alamat 0x… atau link Arkham / Etherscan / Snowtrace untuk melacak dompet bandar baru…"
          className="min-h-[42px] flex-1 rounded-xl border border-[#2B3139] bg-[#0B0E11] px-3 font-mono text-xs text-[#EAECEF] placeholder:text-[#5E6673] focus:border-[#F0B90B] focus:outline-none"
        />
        <button
          type="submit"
          className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl bg-[#F0B90B] px-4 text-xs font-semibold text-[#0B0E11] hover:bg-[#F0B90B]/90"
        >
          <Search className="h-3.5 w-3.5" />
          <span>Lacak Multi-Chain</span>
        </button>
        {inspectedAddress && (
          <button
            type="button"
            onClick={() => {
              onSelectAddress('');
              setInputText('');
              setLastSyncedAddr('');
            }}
            className="min-h-[42px] rounded-xl border border-[#2B3139] bg-[#0B0E11] px-3 text-xs text-[#848E9C] hover:text-[#EAECEF]"
          >
            Tutup
          </button>
        )}
      </form>

      {/* Deep Multi-Chain Inspection View */}
      {inspectedAddress && (
        <div className="space-y-3 border-t border-[#2B3139] pt-3.5">
          {/* Address Header */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <span className="text-xs font-semibold text-[#38BDF8]">Detail Multi-Chain:</span>
              <code className="truncate font-mono text-xs text-[#EAECEF]">{inspectedAddress}</code>
              <button
                type="button"
                onClick={() => void handleCopy(inspectedAddress)}
                title="Salin Alamat"
                className="rounded p-1 text-[#848E9C] hover:bg-[#1E2329] hover:text-[#EAECEF]"
              >
                <Copy className="h-3.5 w-3.5" />
              </button>
              {profile?.publicLabel && (
                <span className="rounded bg-[#38BDF8]/15 px-1.5 py-0.5 text-[10px] font-semibold text-[#38BDF8]">
                  {profile.publicLabel}
                </span>
              )}
              {profile?.ensName && (
                <span className="rounded bg-[#1E2329] px-1.5 py-0.5 text-[10px] text-[#EAECEF]">
                  {profile.ensName}
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => void profileQuery.refetch()}
                disabled={profileQuery.isFetching}
                className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-[#2B3139] bg-[#0B0E11] px-2.5 text-[11px] text-[#EAECEF] hover:border-[#F0B90B]/60 disabled:opacity-60"
              >
                <RefreshCw className={`h-3 w-3 ${profileQuery.isFetching ? 'animate-spin' : ''}`} />
                Segarkan
              </button>
              <a
                href={`https://intel.arkm.com/explorer/address/${inspectedAddress}`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-[#2B3139] bg-[#0B0E11] px-2.5 text-[11px] font-medium text-[#F0B90B] hover:border-[#F0B90B]/60"
              >
                <ExternalLink className="h-3 w-3" />
                Arkham
              </a>
              <a
                href={`https://etherscan.io/address/${inspectedAddress}#tokentxns`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-[#2B3139] bg-[#0B0E11] px-2.5 text-[11px] text-[#848E9C] hover:text-[#EAECEF]"
              >
                <ExternalLink className="h-3 w-3" />
                Etherscan
              </a>
              <a
                href={`https://bscscan.com/address/${inspectedAddress}#tokentxns`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-[#2B3139] bg-[#0B0E11] px-2.5 text-[11px] text-[#848E9C] hover:text-[#EAECEF]"
              >
                <ExternalLink className="h-3 w-3" />
                BscScan
              </a>
              <a
                href={`https://snowtrace.io/address/${inspectedAddress}`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-[#2B3139] bg-[#0B0E11] px-2.5 text-[11px] text-[#848E9C] hover:text-[#EAECEF]"
              >
                <ExternalLink className="h-3 w-3" />
                Snowtrace
              </a>
              <a
                href={`https://debank.com/profile/${inspectedAddress}`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-[#2B3139] bg-[#0B0E11] px-2.5 text-[11px] text-[#848E9C] hover:text-[#EAECEF]"
              >
                <ExternalLink className="h-3 w-3" />
                DeBank
              </a>
            </div>
          </div>

          {/* Save / Rename Watchlist Bar */}
          <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[#1E2329] bg-[#0B0E11] px-3 py-2">
            <input
              type="text"
              value={labelDraft}
              onChange={(e) => setLabelDraft(e.target.value)}
              placeholder={
                isSaved
                  ? 'Ubah nama label dompet ini di radar (opsional)…'
                  : 'Beri nama dompet ini (mis. Bandar ONDO/AVAX/HYPE)…'
              }
              className="min-h-[34px] min-w-[180px] flex-1 rounded-lg border border-[#2B3139] bg-[#161A1E] px-2.5 text-xs text-[#EAECEF] placeholder:text-[#5E6673] focus:border-[#F0B90B] focus:outline-none"
            />
            <button
              type="button"
              onClick={handleSaveWallet}
              className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-[#F0B90B]/50 bg-[#F0B90B]/15 px-3 text-xs font-semibold text-[#F0B90B] hover:bg-[#F0B90B]/25"
            >
              {isSaved ? <BookmarkCheck className="h-3.5 w-3.5" /> : <Bookmark className="h-3.5 w-3.5" />}
              {isSaved ? 'Perbarui di Radar' : 'Simpan ke Radar Pantauan'}
            </button>
          </div>

          {/* Loading / Error / Profile Data */}
          {profileQuery.isLoading ? (
            <p className="py-6 text-center text-xs text-[#848E9C]">
              Memindai saldo &amp; riwayat transaksi lintas jaringan (Ethereum, BNB Chain/BSC, Avalanche, Hyperliquid, Arbitrum, Base, Optimism, Polygon, dll.)…
            </p>
          ) : profileQuery.isError ? (
            <div className="rounded-xl border border-[#F6465D]/40 bg-[#F6465D]/10 p-3 text-xs text-[#F6465D]">
              {(profileQuery.error as Error)?.message || 'Gagal membaca data dompet.'}
            </div>
          ) : profile ? (
            <div className="space-y-3">
              {/* Multi-Chain Portfolio Overview */}
              <div className="rounded-xl border border-[#2B3139] bg-[#0B0E11] p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[11px] font-semibold uppercase tracking-wide text-[#848E9C]">
                      Total Aset Multi-Chain
                    </span>
                    {profile.activeChains.map((ch) => (
                      <span
                        key={ch}
                        className={`rounded px-1.5 py-0.5 text-[9px] font-bold ${CHAIN_BADGE_STYLE[ch]}`}
                      >
                        {CHAIN_LABELS[ch]}
                      </span>
                    ))}
                  </div>
                  <div className="font-mono tabular-nums text-sm font-bold text-[#00C087]">
                    {formatCompactUsd(profile.holdingsTotalUsd + profile.perpAccountUsd)}
                    {profile.perpAccountUsd >= 100 && (
                      <span className="ml-2 text-[11px] font-normal text-[#848E9C]">
                        (termasuk Perps HL {formatCompactUsd(profile.perpAccountUsd)})
                      </span>
                    )}
                  </div>
                </div>

                {profile.holdings.length === 0 ? (
                  <p className="mt-2 text-xs text-[#848E9C]">
                    Belum ditemukan saldo token terverifikasi ≥ $100 lintas jaringan EVM/Hyperliquid (atau aset sedang di-stake di protokol DeFi — cek via link DeBank / Arkham di atas).
                  </p>
                ) : (
                  <div className="mt-2.5 flex flex-wrap gap-2">
                    {profile.holdings.slice(0, 10).map((h) => {
                      const key = `${h.chain}-${h.baseAsset}-${h.detail ?? ''}-${h.contractAddress ?? ''}`;
                      const content = (
                        <>
                          <TokenIcon symbol={h.baseAsset} logoUrl={h.logoUrl} size={22} />
                          <div>
                            <div className="flex items-center gap-1.5">
                              <span className="font-bold text-[#EAECEF]">{h.baseAsset}</span>
                              <span className="font-mono tabular-nums font-bold text-[#00C087]">
                                {formatCompactUsd(h.valueUsd)}
                              </span>
                              <span
                                className={`rounded px-1 py-0.5 text-[9px] font-semibold ${CHAIN_BADGE_STYLE[h.chain]}`}
                              >
                                {h.chainLabel}
                              </span>
                              {!h.isBinanceTradable && !h.isStable && (
                                <span className="rounded bg-[#38BDF8]/15 px-1 py-0.5 text-[9px] font-semibold text-[#38BDF8]">
                                  DEX
                                </span>
                              )}
                            </div>
                            <div className="font-mono tabular-nums text-[10px] text-[#848E9C]">
                              {formatQty(h.amount)} {h.baseAsset}
                              {h.detail ? ` · ${h.detail}` : ''}
                            </div>
                          </div>
                        </>
                      );
                      return h.isBinanceTradable ? (
                        <button
                          key={key}
                          type="button"
                          onClick={() => openAnalysis(h.symbol)}
                          className="inline-flex items-center gap-2 rounded-lg border border-[#2B3139] bg-[#161A1E] px-2.5 py-1.5 text-left text-xs transition hover:border-[#F0B90B]/60"
                        >
                          {content}
                        </button>
                      ) : (
                        <a
                          key={key}
                          href={dexScreenerUrl(h.contractAddress, h.baseAsset)}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-2 rounded-lg border border-[#2B3139] bg-[#161A1E] px-2.5 py-1.5 text-left text-xs transition hover:border-[#38BDF8]/60"
                        >
                          {content}
                        </a>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Per-Coin Accumulation & Cost Basis Breakdown */}
              {profile.coins.length > 0 && (
                <div className="space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold uppercase tracking-wide text-[#848E9C]">
                      Analisa Aset &amp; Perkiraan Modal Bandar ({profile.coins.length} koin)
                    </span>
                    {profile.oldestScannedAt && (
                      <span className="font-mono tabular-nums text-[10px] text-[#5E6673]">
                        Riwayat on-chain sejak {formatDateId(profile.oldestScannedAt)}
                      </span>
                    )}
                  </div>

                  {profile.coins.map((c) => {
                    const meta = VERDICT_META[c.verdict];
                    const vsAvgPct =
                      c.avgInPrice && c.avgInPrice > 0
                        ? ((c.livePrice - c.avgInPrice) / c.avgInPrice) * 100
                        : null;
                    const isNearModal = vsAvgPct !== null && vsAvgPct <= 4;
                    const hasTxHistory = c.inCount + c.outCount > 0;

                    return (
                      <div
                        key={`${c.symbol}-${c.contractAddress ?? c.chains.join('-')}`}
                        className={`rounded-xl border ${meta.borderClass} bg-[#0B0E11] p-3.5`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2.5">
                            <TokenIcon symbol={c.baseAsset} logoUrl={c.logoUrl} size={28} />
                            <div>
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="text-sm font-bold text-[#EAECEF]">
                                  {c.tokenName}{' '}
                                  <span className="text-[#F0B90B]">({c.baseAsset})</span>
                                </span>
                                <span
                                  className={`rounded px-2 py-0.5 text-[10px] font-bold ${meta.badgeClass}`}
                                >
                                  {meta.label}
                                </span>
                                {!c.isBinanceTradable && !c.isStable && (
                                  <span className="rounded bg-[#38BDF8]/15 px-1.5 py-0.5 text-[9px] font-bold text-[#38BDF8]">
                                    DEX / ON-CHAIN
                                  </span>
                                )}
                                {c.chains.map((ch) => (
                                  <span
                                    key={ch}
                                    className={`rounded px-1.5 py-0.5 text-[9px] font-semibold ${CHAIN_BADGE_STYLE[ch]}`}
                                  >
                                    {CHAIN_LABELS[ch]}
                                  </span>
                                ))}
                              </div>
                              <div className="mt-0.5 text-[11px] text-[#848E9C]">
                                {hasTxHistory ? (
                                  <>
                                    {c.inCount}× masuk ({c.distinctSources} alamat pengirim) ·{' '}
                                    {c.outCount}× keluar
                                    {c.lastActivityAt ? ` · Terakhir ${formatDateId(c.lastActivityAt)}` : ''}
                                  </>
                                ) : (
                                  <>
                                    Terdeteksi langsung on-chain di {c.chains.map((ch) => CHAIN_LABELS[ch]).join(' + ')} (perubahan saldo dipantau otomatis lewat Radar)
                                  </>
                                )}
                              </div>
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5">
                            {c.isBinanceTradable ? (
                              <>
                                <button
                                  type="button"
                                  onClick={() => openAnalysis(c.symbol)}
                                  className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-[#2B3139] bg-[#161A1E] px-2.5 text-[11px] font-semibold text-[#EAECEF] hover:border-[#F0B90B]/60"
                                >
                                  <CandlestickChart className="h-3.5 w-3.5 text-[#F0B90B]" />
                                  Analisa
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    openSetupForCoin(c.symbol, 'SPOT', {
                                      notes: `Radar Dompet ${inspectedAddress.slice(0, 10)}… (${c.chains.join('/')}) · Saldo ${formatQty(c.balanceNow ?? c.netAmount)} ${c.baseAsset} (${formatCompactUsd(c.balanceUsdNow ?? Math.abs(c.netAmount * c.livePrice))})${c.avgInPrice ? ` · Est modal ${formatPrice(c.avgInPrice)}` : ''}`,
                                    })
                                  }
                                  className="inline-flex min-h-[32px] items-center gap-1 rounded-lg bg-[#F0B90B] px-3 text-[11px] font-semibold text-[#0B0E11] hover:bg-[#F0B90B]/90"
                                >
                                  <Layers className="h-3.5 w-3.5" />
                                  Setup Spot DCA
                                </button>
                              </>
                            ) : (
                              <a
                                href={dexScreenerUrl(c.contractAddress, c.baseAsset)}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-[#38BDF8]/50 bg-[#38BDF8]/15 px-3 text-[11px] font-semibold text-[#38BDF8] hover:bg-[#38BDF8]/25"
                              >
                                <ExternalLink className="h-3.5 w-3.5" />
                                Chart DexScreener
                              </a>
                            )}
                          </div>
                        </div>

                        <div className="mt-3 grid grid-cols-2 gap-2 rounded-lg border border-[#1E2329] bg-[#161A1E]/70 p-2.5 sm:grid-cols-4">
                          <div>
                            <div className="text-[10px] text-[#848E9C]">Saldo di Dompet</div>
                            <div className="font-mono tabular-nums text-xs font-bold text-[#EAECEF]">
                              {c.balanceNow !== null
                                ? `${formatQty(c.balanceNow)} ${c.baseAsset}`
                                : '0'}
                            </div>
                            <div className="font-mono tabular-nums text-[10px] text-[#00C087]">
                              {c.balanceUsdNow !== null ? formatCompactUsd(c.balanceUsdNow) : '—'}
                            </div>
                          </div>

                          <div>
                            <div className="text-[10px] text-[#848E9C]">Total Masuk</div>
                            <div className="font-mono tabular-nums text-xs font-bold text-[#00C087]">
                              {hasTxHistory ? `+${formatQty(c.totalIn)} ${c.baseAsset}` : 'Saldo RPC'}
                            </div>
                            <div className="font-mono tabular-nums text-[10px] text-[#848E9C]">
                              {hasTxHistory
                                ? `≈ ${formatCompactUsd(c.totalIn * c.livePrice)}`
                                : 'Riwayat tx tidak publik'}
                            </div>
                          </div>

                          <div>
                            <div className="text-[10px] text-[#848E9C]">Total Keluar</div>
                            <div className="font-mono tabular-nums text-xs font-bold text-[#F6465D]">
                              {hasTxHistory ? `-${formatQty(c.totalOut)} ${c.baseAsset}` : '—'}
                            </div>
                            <div className="font-mono tabular-nums text-[10px] text-[#848E9C]">
                              {c.outToExchange > 0
                                ? `${formatQty(c.outToExchange)} ke bursa`
                                : hasTxHistory
                                  ? 'Belum ada setor bursa'
                                  : 'Pantau delta saldo'}
                            </div>
                          </div>

                          <div>
                            <div className="text-[10px] text-[#848E9C]">Est. Modal vs Sekarang</div>
                            {c.avgInPrice ? (
                              <>
                                <div className="font-mono tabular-nums text-xs font-bold text-[#EAECEF]">
                                  {formatPrice(c.avgInPrice)} → {formatPrice(c.livePrice)}
                                </div>
                                <div
                                  className={`font-mono tabular-nums text-[10px] font-semibold ${
                                    isNearModal ? 'text-[#00C087]' : 'text-[#F0B90B]'
                                  }`}
                                >
                                  {vsAvgPct !== null
                                    ? `${vsAvgPct >= 0 ? '+' : ''}${vsAvgPct.toFixed(1)}% dari est. modal`
                                    : ''}
                                </div>
                              </>
                            ) : (
                              <div className="font-mono tabular-nums text-xs font-semibold text-[#EAECEF]">
                                Live {formatPrice(c.livePrice)}
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Multi-Chain Transfer History */}
              {profile.transfers.length > 0 && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-semibold uppercase tracking-wide text-[#848E9C]">
                      Riwayat Transfer Multi-Chain ({profile.transfers.length})
                    </span>
                    {profile.transfers.length > 16 && (
                      <button
                        type="button"
                        onClick={() => setShowAllTransfers((v) => !v)}
                        className="text-[11px] font-medium text-[#F0B90B] hover:underline"
                      >
                        {showAllTransfers
                          ? 'Ringkas (16 terbaru)'
                          : `Lihat semua (${profile.transfers.length})`}
                      </button>
                    )}
                  </div>

                  <div className="divide-y divide-[#1E2329] rounded-xl border border-[#2B3139] bg-[#0B0E11]">
                    {visibleTransfers.map((t) => {
                      const meta = TRANSFER_META[t.kind];
                      return (
                        <div
                          key={t.id}
                          className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs"
                        >
                          <div className="flex min-w-0 items-center gap-2">
                            <CoinLogo symbol={t.baseAsset} size={20} />
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span
                                  className={`rounded px-1.5 py-0.5 text-[9px] font-bold ${CHAIN_BADGE_STYLE[t.chain]}`}
                                >
                                  {t.chainLabel}
                                </span>
                                <span
                                  className={`inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[10px] font-bold ${meta.badgeClass}`}
                                >
                                  {meta.isIn ? (
                                    <ArrowDownLeft className="h-3 w-3" />
                                  ) : (
                                    <ArrowUpRight className="h-3 w-3" />
                                  )}
                                  {meta.label}
                                </span>
                                <span className="font-mono tabular-nums font-bold text-[#EAECEF]">
                                  {meta.isIn ? '+' : '-'}
                                  {formatQty(t.amount)} {t.baseAsset}
                                </span>
                                <span className="font-mono tabular-nums text-[11px] text-[#848E9C]">
                                  ({formatCompactUsd(t.valueNowUsd)})
                                </span>
                              </div>
                              <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[10px] text-[#848E9C]">
                                <span>
                                  {meta.isIn ? 'Dari' : 'Ke'}{' '}
                                  <span className="font-mono text-[#EAECEF]">
                                    {t.counterpartyLabel}
                                  </span>
                                </span>
                                {t.priceAtTime && (
                                  <span className="font-mono tabular-nums">
                                    · Harga saat itu {formatPrice(t.priceAtTime)}
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>

                          <div className="flex items-center gap-2">
                            <span className="font-mono tabular-nums text-[10px] text-[#848E9C]">
                              {formatDateId(t.timestamp)}
                            </span>
                            {t.explorerTxUrl && (
                              <a
                                href={t.explorerTxUrl}
                                target="_blank"
                                rel="noreferrer"
                                title={`Lihat transaksi di explorer ${t.chainLabel}`}
                                className="rounded p-1 text-[#848E9C] hover:bg-[#1E2329] hover:text-[#F0B90B]"
                              >
                                <ExternalLink className="h-3 w-3" />
                              </a>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          ) : null}
        </div>
      )}
    </section>
  );
}
