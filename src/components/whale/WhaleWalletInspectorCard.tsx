import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowDownLeft,
  ArrowUpRight,
  Bookmark,
  BookmarkCheck,
  CandlestickChart,
  Copy,
  ExternalLink,
  Layers,
  RefreshCw,
  Search,
  Trash2,
  Wallet,
} from 'lucide-react';
import {
  extractEvmAddress,
  inspectWhaleWallet,
  type WalletCoinSummary,
  type WalletTransfer,
} from '../../services/adapters/whaleWalletInspector';
import { useAppStore } from '../../store/useAppStore';
import { useSettingsStore } from '../../store/useSettingsStore';
import { formatCompactUsd, formatPrice, formatQty } from '../../utils/format';
import { CoinLogo } from '../ui/CoinLogo';

interface WhaleWalletInspectorCardProps {
  inspectedAddress: string;
  onSelectAddress: (address: string) => void;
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
  const removeWatchedWallet = useSettingsStore((s) => s.removeWatchedWallet);

  const [inputText, setInputText] = useState(inspectedAddress);
  const [lastSyncedAddr, setLastSyncedAddr] = useState(inspectedAddress);
  const [labelDraft, setLabelDraft] = useState('');
  const [showAllTransfers, setShowAllTransfers] = useState(false);

  // Sinkronkan input saat user klik "Lacak Dompet Ini" dari kartu event di bawah
  if (inspectedAddress && inspectedAddress !== lastSyncedAddr) {
    setLastSyncedAddr(inspectedAddress);
    setInputText(inspectedAddress);
    setShowAllTransfers(false);
  }

  const hasCoins = Object.keys(coinsMap).length > 10;

  const profileQuery = useQuery({
    queryKey: ['onchain', 'whale-wallet-profile', inspectedAddress],
    queryFn: () => inspectWhaleWallet(inspectedAddress, coinsMap),
    enabled: Boolean(inspectedAddress) && hasCoins,
    staleTime: 60_000,
    retry: 1,
  });

  const isSaved = Boolean(
    inspectedAddress &&
      watchedWallets.some((w) => w.address.toLowerCase() === inspectedAddress.toLowerCase()),
  );

  const handleSubmit = () => {
    const extracted = extractEvmAddress(inputText);
    if (!extracted) {
      pushToast(
        'Alamat Tidak Valid',
        'Tempel alamat dompet Ethereum 0x… (42 karakter) atau langsung link Arkham / Etherscan.',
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
    const topCoin = profile?.coins[0]?.baseAsset ?? profile?.holdings[0]?.baseAsset;
    const defaultLabel =
      labelDraft.trim() ||
      profile?.publicLabel ||
      profile?.ensName ||
      (topCoin ? `Whale ${topCoin}` : `Whale ${inspectedAddress.slice(0, 6)}…${inspectedAddress.slice(-4)}`);
    addWatchedWallet(inspectedAddress, defaultLabel);
    setLabelDraft('');
    pushToast('Dompet Disimpan', `${defaultLabel} ditambahkan ke daftar pantauan dompet bandar.`, 'success');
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
      : profile.transfers.slice(0, 15)
    : [];

  return (
    <section className="cp-card p-4">
      <div className="flex flex-col gap-1">
        <div className="flex items-center gap-2">
          <Wallet className="h-4 w-4 text-[#F0B90B]" />
          <h3 className="text-xs font-semibold uppercase tracking-wide text-[#EAECEF]">
            Cek &amp; Simpan Dompet Bandar (Jaringan Ethereum)
          </h3>
        </div>
        <p className="text-[11px] text-[#848E9C]">
          Tempel alamat dompet <code className="text-[#F0B90B]">0x…</code> atau langsung link{' '}
          <span className="text-[#EAECEF]">Arkham / Etherscan</span>. Sistem membaca saldo saat ini,
          hingga 200 transaksi terakhir, asal transfer (bursa vs OTC/dompet lain), dan perkiraan modal
          beli berdasarkan harga Binance saat transaksi terjadi.
        </p>
      </div>

      {/* Input Row */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          handleSubmit();
        }}
        className="mt-2.5 flex flex-col gap-2 sm:flex-row"
      >
        <input
          type="text"
          value={inputText}
          onChange={(e) => setInputText(e.target.value)}
          placeholder="Tempel alamat 0x… atau link https://arkm.com/explorer/address/0x…"
          className="min-h-[42px] flex-1 rounded-xl border border-[#2B3139] bg-[#0B0E11] px-3 font-mono text-xs text-[#EAECEF] placeholder:text-[#5E6673] focus:border-[#F0B90B] focus:outline-none"
        />
        <button
          type="submit"
          className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl bg-[#F0B90B] px-4 text-xs font-semibold text-[#0B0E11] hover:bg-[#F0B90B]/90"
        >
          <Search className="h-3.5 w-3.5" />
          <span>Lacak Dompet</span>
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

      {/* Saved Watched Wallets Strip */}
      {watchedWallets.length > 0 && (
        <div className="mt-3">
          <div className="mb-1.5 text-[10px] font-semibold uppercase tracking-wide text-[#848E9C]">
            Dompet Bandar Pantauan Anda ({watchedWallets.length})
          </div>
          <div className="flex flex-wrap gap-1.5">
            {watchedWallets.map((w) => {
              const active = inspectedAddress.toLowerCase() === w.address.toLowerCase();
              return (
                <div
                  key={w.address}
                  className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] transition ${
                    active
                      ? 'border-[#F0B90B] bg-[#F0B90B]/15 text-[#F0B90B]'
                      : 'border-[#2B3139] bg-[#0B0E11] text-[#EAECEF] hover:border-[#F0B90B]/50'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setInputText(w.address);
                      setLastSyncedAddr(w.address);
                      onSelectAddress(w.address);
                    }}
                    className="inline-flex items-center gap-1.5 text-left"
                  >
                    <BookmarkCheck className="h-3 w-3 shrink-0 text-[#F0B90B]" />
                    <span className="font-semibold">{w.label}</span>
                    <span className="font-mono text-[10px] text-[#848E9C]">
                      {w.address.slice(0, 6)}…{w.address.slice(-4)}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => removeWatchedWallet(w.address)}
                    title="Hapus dari pantauan"
                    aria-label={`Hapus ${w.label}`}
                    className="ml-0.5 rounded p-0.5 text-[#5E6673] hover:bg-[#1E2329] hover:text-[#F6465D]"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Inspection Result */}
      {inspectedAddress && (
        <div className="mt-3.5 space-y-3 border-t border-[#2B3139] pt-3.5">
          {/* Wallet Header & Actions */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <span className="text-xs font-semibold text-[#38BDF8]">Profil Dompet:</span>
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
            </div>
          </div>

          {/* Save Wallet Bar */}
          <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[#1E2329] bg-[#0B0E11] px-3 py-2">
            <input
              type="text"
              value={labelDraft}
              onChange={(e) => setLabelDraft(e.target.value)}
              placeholder={
                isSaved
                  ? 'Ubah nama label dompet ini (opsional)...'
                  : 'Beri nama dompet ini (mis. Bandar ONDO)...'
              }
              className="min-h-[34px] min-w-[180px] flex-1 rounded-lg border border-[#2B3139] bg-[#161A1E] px-2.5 text-xs text-[#EAECEF] placeholder:text-[#5E6673] focus:border-[#F0B90B] focus:outline-none"
            />
            <button
              type="button"
              onClick={handleSaveWallet}
              className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-[#F0B90B]/50 bg-[#F0B90B]/15 px-3 text-xs font-semibold text-[#F0B90B] hover:bg-[#F0B90B]/25"
            >
              {isSaved ? <BookmarkCheck className="h-3.5 w-3.5" /> : <Bookmark className="h-3.5 w-3.5" />}
              {isSaved ? 'Perbarui Label Pantauan' : 'Simpan ke Pantauan'}
            </button>
          </div>

          {/* Loading / Error / Data */}
          {profileQuery.isLoading ? (
            <p className="py-6 text-center text-xs text-[#848E9C]">
              Membaca saldo &amp; riwayat transfer ERC-20 dompet ini dari blockchain Ethereum...
            </p>
          ) : profileQuery.isError ? (
            <div className="rounded-xl border border-[#F6465D]/40 bg-[#F6465D]/10 p-3 text-xs text-[#F6465D]">
              {(profileQuery.error as Error)?.message || 'Gagal membaca data dompet.'}
            </div>
          ) : profile ? (
            <div className="space-y-3">
              {/* Holdings Snapshot */}
              <div className="rounded-xl border border-[#2B3139] bg-[#0B0E11] p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold uppercase tracking-wide text-[#848E9C]">
                    Saldo Koin Saat Ini di Dompet (Tradable Binance)
                  </span>
                  <span className="font-mono tabular-nums text-xs font-bold text-[#EAECEF]">
                    Total {formatCompactUsd(profile.holdingsTotalUsd + profile.ethBalanceUsd)}
                    {profile.ethBalance > 0.001 && (
                      <span className="ml-2 font-normal text-[#848E9C]">
                        (ETH: {formatQty(profile.ethBalance)})
                      </span>
                    )}
                  </span>
                </div>

                {profile.holdings.length === 0 ? (
                  <p className="mt-2 text-xs text-[#848E9C]">
                    Tidak ada saldo koin Binance Spot ≥ $100 saat ini di jaringan Ethereum (kemungkinan sudah dipindahkan atau berada di jaringan lain seperti Base/Arbitrum/Solana).
                  </p>
                ) : (
                  <div className="mt-2 flex flex-wrap gap-2">
                    {profile.holdings.slice(0, 8).map((h) => (
                      <button
                        key={h.symbol}
                        type="button"
                        onClick={() => openAnalysis(h.symbol)}
                        className="inline-flex items-center gap-2 rounded-lg border border-[#2B3139] bg-[#161A1E] px-2.5 py-1.5 text-left text-xs transition hover:border-[#F0B90B]/60"
                      >
                        <CoinLogo symbol={h.baseAsset} size={20} />
                        <div>
                          <div className="font-bold text-[#EAECEF]">
                            {h.baseAsset}{' '}
                            <span className="font-mono tabular-nums text-[#00C087]">
                              {formatCompactUsd(h.valueUsd)}
                            </span>
                          </div>
                          <div className="font-mono tabular-nums text-[10px] text-[#848E9C]">
                            {formatQty(h.amount)} {h.baseAsset}
                          </div>
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Per-Coin Accumulation Breakdown */}
              {profile.coins.length === 0 ? (
                <div className="rounded-xl border border-[#2B3139] bg-[#0B0E11] p-4 text-center text-xs text-[#848E9C]">
                  Tidak ditemukan transaksi koin Binance Spot pada {profile.scannedTransfers} transfer ERC-20 terbaru dompet ini.
                </div>
              ) : (
                <div className="space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold uppercase tracking-wide text-[#848E9C]">
                      Ringkasan Akumulasi per Koin ({profile.scannedTransfers} transfer terakhir
                      {profile.hasMoreHistory ? '+' : ''})
                    </span>
                    {profile.oldestScannedAt && (
                      <span className="font-mono tabular-nums text-[10px] text-[#5E6673]">
                        Sejak {formatDateId(profile.oldestScannedAt)}
                      </span>
                    )}
                  </div>

                  {profile.coins.map((c) => {
                    const meta = VERDICT_META[c.verdict];
                    const netUsd = c.netAmount * c.livePrice;
                    const vsAvgPct =
                      c.avgInPrice && c.avgInPrice > 0
                        ? ((c.livePrice - c.avgInPrice) / c.avgInPrice) * 100
                        : null;
                    const isNearModal = vsAvgPct !== null && vsAvgPct <= 4;

                    return (
                      <div
                        key={c.symbol}
                        className={`rounded-xl border ${meta.borderClass} bg-[#0B0E11] p-3.5`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <CoinLogo symbol={c.baseAsset} size={26} />
                            <div>
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-sm font-bold text-[#EAECEF]">
                                  {c.tokenName} <span className="text-[#F0B90B]">({c.baseAsset})</span>
                                </span>
                                <span
                                  className={`rounded px-2 py-0.5 text-[10px] font-bold ${meta.badgeClass}`}
                                >
                                  {meta.label}
                                </span>
                              </div>
                              <div className="mt-0.5 text-[11px] text-[#848E9C]">
                                {c.inCount}× masuk (dari {c.distinctSources} alamat pengirim) ·{' '}
                                {c.outCount}× keluar · Terakhir {formatDateId(c.lastActivityAt)}
                              </div>
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5">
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
                                  notes: `Dompet Pantauan ${inspectedAddress.slice(0, 10)}… · Net ${formatQty(c.netAmount)} ${c.baseAsset} (${formatCompactUsd(Math.abs(netUsd))})${c.avgInPrice ? ` · Est modal ${formatPrice(c.avgInPrice)}` : ''}`,
                                })
                              }
                              className="inline-flex min-h-[32px] items-center gap-1 rounded-lg bg-[#F0B90B] px-3 text-[11px] font-semibold text-[#0B0E11] hover:bg-[#F0B90B]/90"
                            >
                              <Layers className="h-3.5 w-3.5" />
                              Setup Spot DCA
                            </button>
                          </div>
                        </div>

                        <div className="mt-3 grid grid-cols-2 gap-2 rounded-lg border border-[#1E2329] bg-[#161A1E]/70 p-2.5 sm:grid-cols-4">
                          <div>
                            <div className="text-[10px] text-[#848E9C]">Total Masuk</div>
                            <div className="font-mono tabular-nums text-xs font-bold text-[#00C087]">
                              +{formatQty(c.totalIn)} {c.baseAsset}
                            </div>
                            <div className="font-mono tabular-nums text-[10px] text-[#848E9C]">
                              ≈ {formatCompactUsd(c.totalIn * c.livePrice)}
                            </div>
                          </div>

                          <div>
                            <div className="text-[10px] text-[#848E9C]">Total Keluar</div>
                            <div className="font-mono tabular-nums text-xs font-bold text-[#F6465D]">
                              -{formatQty(c.totalOut)} {c.baseAsset}
                            </div>
                            <div className="font-mono tabular-nums text-[10px] text-[#848E9C]">
                              {c.outToExchange > 0
                                ? `${formatQty(c.outToExchange)} ke bursa`
                                : 'Belum ada setor bursa'}
                            </div>
                          </div>

                          <div>
                            <div className="text-[10px] text-[#848E9C]">Net Akumulasi</div>
                            <div
                              className={`font-mono tabular-nums text-xs font-bold ${
                                c.netAmount >= 0 ? 'text-[#00C087]' : 'text-[#F6465D]'
                              }`}
                            >
                              {c.netAmount >= 0 ? '+' : ''}
                              {formatQty(c.netAmount)} {c.baseAsset}
                            </div>
                            <div className="font-mono tabular-nums text-[10px] text-[#848E9C]">
                              {c.balanceNow !== null
                                ? `Sisa di dompet: ${formatQty(c.balanceNow)}`
                                : 'Saldo 0 di dompet'}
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
                              <div className="font-mono tabular-nums text-xs text-[#848E9C]">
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

              {/* Transfer History List */}
              {profile.transfers.length > 0 && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-semibold uppercase tracking-wide text-[#848E9C]">
                      Riwayat Transfer Koin ({profile.transfers.length})
                    </span>
                    {profile.transfers.length > 15 && (
                      <button
                        type="button"
                        onClick={() => setShowAllTransfers((v) => !v)}
                        className="text-[11px] font-medium text-[#F0B90B] hover:underline"
                      >
                        {showAllTransfers
                          ? 'Ringkas (15 terbaru)'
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
                                  <span className="font-mono text-[#EAECEF]">{t.counterpartyLabel}</span>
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
                            {t.txHash && (
                              <a
                                href={`https://etherscan.io/tx/${t.txHash}`}
                                target="_blank"
                                rel="noreferrer"
                                title="Lihat transaksi di Etherscan"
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
