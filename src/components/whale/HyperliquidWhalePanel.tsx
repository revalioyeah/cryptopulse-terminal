import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  TrendingDown,
  TrendingUp,
  Users,
} from 'lucide-react';
import {
  computeHyperliquidConsensus,
  fetchHyperliquidWalletDetail,
  fetchHyperliquidWhaleSnapshots,
} from '../../services/adapters/hyperliquidWhaleAdapter';
import { useAppStore } from '../../store/useAppStore';
import { useTradingStore } from '../../store/useTradingStore';
import { formatCompactUsd, formatPrice, formatShortTime } from '../../utils/format';

function formatFillDirectionId(dir: string | undefined, side: 'BUY' | 'SELL'): string {
  const raw = (dir ?? '').trim().toLowerCase();
  if (raw === 'open long') return 'Buka Long (Naik)';
  if (raw === 'close long') return 'Tutup Long';
  if (raw === 'open short') return 'Buka Short (Turun)';
  if (raw === 'close short') return 'Tutup Short';
  if (raw.includes('long > short')) return 'Balik Arah ke Short';
  if (raw.includes('short > long')) return 'Balik Arah ke Long';
  if (dir && dir.trim()) return dir;
  return side === 'BUY' ? 'Beli' : 'Jual';
}

export function HyperliquidWhalePanel() {
  const coinsMap = useAppStore((s) => s.coinsMap);
  const openAnalysis = useAppStore((s) => s.openAnalysis);
  const openSetupForCoin = useAppStore((s) => s.openSetupForCoin);
  const pushToast = useAppStore((s) => s.pushToast);

  const trackedWhaleWallets = useTradingStore((s) => s.trackedWhaleWallets);
  const addTrackedWhaleWallet = useTradingStore((s) => s.addTrackedWhaleWallet);
  const removeTrackedWhaleWallet = useTradingStore((s) => s.removeTrackedWhaleWallet);

  const [newAddress, setNewAddress] = useState('');
  const [newLabel, setNewLabel] = useState('');
  const [expandedAddress, setExpandedAddress] = useState<string | null>(null);

  const customHlWallets = useMemo(
    () => trackedWhaleWallets.filter((w) => w.kind === 'HYPERLIQUID'),
    [trackedWhaleWallets],
  );

  const snapshotsQuery = useQuery({
    queryKey: ['hyperliquid', 'whales', customHlWallets.map((w) => w.address).join(',')],
    queryFn: () => fetchHyperliquidWhaleSnapshots(customHlWallets),
    staleTime: 30_000,
    refetchInterval: 60_000,
  });

  const detailQuery = useQuery({
    queryKey: ['hyperliquid', 'whale-detail', expandedAddress],
    queryFn: () => fetchHyperliquidWalletDetail(expandedAddress ?? ''),
    enabled: Boolean(expandedAddress),
    staleTime: 25_000,
  });

  const snapshots = useMemo(() => snapshotsQuery.data ?? [], [snapshotsQuery.data]);
  const consensus = useMemo(() => computeHyperliquidConsensus(snapshots), [snapshots]);

  const handleAddWallet = () => {
    const clean = newAddress.trim();
    if (!/^0x[a-fA-F0-9]{40}$/.test(clean)) {
      pushToast('Alamat Tidak Valid', 'Masukkan alamat dompet Hyperliquid 0x... yang valid (42 karakter).', 'warning');
      return;
    }
    const added = addTrackedWhaleWallet({
      address: clean,
      label: newLabel.trim() || `Whale ${clean.slice(0, 8)}...`,
      kind: 'HYPERLIQUID',
      addedAt: Date.now(),
    });
    if (!added) {
      pushToast('Dompet Sudah Diikuti', 'Alamat dompet tersebut sudah ada dalam daftar pantauan Anda.', 'info');
      return;
    }
    setNewAddress('');
    setNewLabel('');
    pushToast('Dompet Whale Ditambahkan', 'Posisi live dompet Hyperliquid ini akan dipantau & disinkron ke Cloud.', 'success');
  };

  return (
    <div className="space-y-4">
      {/* Smart-Money Consensus Banner */}
      <section className="cp-card p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Users className="h-4 w-4 text-[#F0B90B]" />
            <div>
              <h2 className="text-sm font-semibold text-[#EAECEF]">
                Arah Mayoritas Whale Futures ({snapshots.length} Dompet Aktif)
              </h2>
              <p className="text-[11px] text-[#848E9C]">
                Data live Hyperliquid — melihat apakah pemain bermodal besar sedang ramai pasang NAIK (Long) atau TURUN (Short).
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={snapshotsQuery.isFetching}
            onClick={() => void snapshotsQuery.refetch()}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-[#2B3139] bg-[#0B0E11] px-3 text-xs font-semibold text-[#EAECEF] hover:border-[#F0B90B]/60 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${snapshotsQuery.isFetching ? 'animate-spin text-[#F0B90B]' : ''}`} />
            <span>Perbarui Posisi</span>
          </button>
        </div>

        {consensus.length > 0 ? (
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
            {consensus.slice(0, 5).map((row) => {
              const isLong = row.dominantSide === 'LONG';
              const total = row.longUsd + row.shortUsd;
              const longPct = total > 0 ? (row.longUsd / total) * 100 : 50;
              const tradable = Boolean(coinsMap[row.symbol]?.hasFutures);
              return (
                <div
                  key={row.coin}
                  className="rounded-xl border border-[#2B3139] bg-[#0B0E11] p-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-bold text-[#EAECEF]">{row.coin}</span>
                    <span
                      className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-bold ${
                        isLong
                          ? 'bg-[#00C087]/15 text-[#00C087]'
                          : 'bg-[#F6465D]/15 text-[#F6465D]'
                      }`}
                    >
                      {isLong ? <TrendingUp className="h-3 w-3" /> : <TrendingDown className="h-3 w-3" />}
                      {isLong ? 'NAIK' : 'TURUN'} {row.dominancePct}%
                    </span>
                  </div>

                  <div className="mt-2 flex h-1.5 w-full overflow-hidden rounded-full bg-[#1E2329]">
                    <div className="h-full bg-[#00C087]" style={{ width: `${longPct}%` }} />
                    <div className="h-full bg-[#F6465D]" style={{ width: `${100 - longPct}%` }} />
                  </div>

                  <div className="mt-1.5 flex items-center justify-between font-mono tabular-nums text-[10px]">
                    <span className="text-[#00C087]">
                      Naik {formatCompactUsd(row.longUsd)} ({row.longCount})
                    </span>
                    <span className="text-[#F6465D]">
                      Turun {formatCompactUsd(row.shortUsd)} ({row.shortCount})
                    </span>
                  </div>

                  {tradable && (
                    <button
                      type="button"
                      onClick={() =>
                        openSetupForCoin(row.symbol, 'FUTURES', {
                          direction: row.dominantSide,
                          notes: `Arah Mayoritas Whale Hyperliquid: ${row.dominantSide} ${row.dominancePct}% (${formatCompactUsd(isLong ? row.longUsd : row.shortUsd)})`,
                        })
                      }
                      className="mt-2.5 w-full rounded-lg border border-[#2B3139] bg-[#161A1E] py-1.5 text-[10px] font-semibold text-[#F0B90B] hover:border-[#F0B90B]/60"
                    >
                      Ikuti {isLong ? 'Long (Naik)' : 'Short (Turun)'} ke Setup
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          <div className="rounded-xl border border-[#2B3139] bg-[#0B0E11] p-5 text-center text-xs text-[#848E9C]">
            {snapshotsQuery.isLoading
              ? 'Mengambil posisi live dompet Whale Hyperliquid...'
              : 'Belum ada posisi terbuka yang terdeteksi.'}
          </div>
        )}
      </section>

      {/* Follow Custom Hyperliquid Whale Wallet */}
      <section className="cp-card p-4">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-[#EAECEF]">
          Ikuti Dompet Whale Hyperliquid Pilihan (Otomatis Sync HP ↔ Web)
        </h3>
        <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-12">
          <input
            type="text"
            value={newAddress}
            onChange={(e) => setNewAddress(e.target.value)}
            placeholder="Tempel alamat dompet 0x..."
            className="min-h-[42px] rounded-xl border border-[#2B3139] bg-[#0B0E11] px-3 font-mono text-xs text-[#EAECEF] placeholder:text-[#5E6673] focus:border-[#F0B90B] focus:outline-none sm:col-span-6"
          />
          <input
            type="text"
            value={newLabel}
            onChange={(e) => setNewLabel(e.target.value)}
            placeholder="Nama panggilan (mis. Bandar #1)"
            className="min-h-[42px] rounded-xl border border-[#2B3139] bg-[#0B0E11] px-3 text-xs text-[#EAECEF] placeholder:text-[#5E6673] focus:border-[#F0B90B] focus:outline-none sm:col-span-4"
          />
          <button
            type="button"
            onClick={handleAddWallet}
            className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl bg-[#F0B90B] px-3 text-xs font-semibold text-[#0B0E11] hover:bg-[#F0B90B]/90 sm:col-span-2"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Ikuti</span>
          </button>
        </div>
      </section>

      {/* Whale Wallets Live Positions List */}
      <section className="space-y-3">
        {snapshots.map((snap) => {
          const isExpanded = expandedAddress === snap.address;
          return (
            <article key={snap.address} className="cp-card overflow-hidden">
              {/* Wallet Header */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#2B3139] bg-[#0B0E11]/70 px-4 py-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-sm font-bold text-[#EAECEF]">{snap.label}</h3>
                    {snap.isCustom && (
                      <span className="rounded bg-[#38BDF8]/15 px-1.5 py-0.5 text-[10px] font-bold text-[#38BDF8]">
                        DIIKUTI
                      </span>
                    )}
                    <code className="font-mono text-[11px] text-[#848E9C]">
                      {snap.address.slice(0, 8)}...{snap.address.slice(-6)}
                    </code>
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-3 font-mono tabular-nums text-[11px]">
                    <span className="text-[#848E9C]">
                      Saldo Akun: <strong className="text-[#EAECEF]">{formatCompactUsd(snap.accountValueUsd)}</strong>
                    </span>
                    <span className="text-[#848E9C]">
                      Total Posisi: <strong className="text-[#F0B90B]">{formatCompactUsd(snap.totalNotionalUsd)}</strong>
                    </span>
                    <span className="text-[#848E9C]">
                      Untung/Rugi:{' '}
                      <strong className={snap.totalUnrealizedPnl >= 0 ? 'text-[#00C087]' : 'text-[#F6465D]'}>
                        {snap.totalUnrealizedPnl >= 0 ? '+' : '-'}
                        {formatCompactUsd(Math.abs(snap.totalUnrealizedPnl))}
                      </strong>
                    </span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <a
                    href={`https://hypurrscan.io/address/${snap.address}`}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-[#2B3139] bg-[#161A1E] px-2.5 text-[11px] text-[#848E9C] hover:text-[#EAECEF]"
                  >
                    <ExternalLink className="h-3 w-3" />
                    Hypurrscan
                  </a>
                  <button
                    type="button"
                    onClick={() => setExpandedAddress(isExpanded ? null : snap.address)}
                    className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-[#2B3139] bg-[#161A1E] px-2.5 text-[11px] font-semibold text-[#EAECEF] hover:border-[#F0B90B]/60"
                  >
                    <span>Antrean &amp; Riwayat</span>
                    {isExpanded ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                  </button>
                  {snap.isCustom && (
                    <button
                      type="button"
                      onClick={() => removeTrackedWhaleWallet(snap.address, 'HYPERLIQUID')}
                      title="Berhenti ikuti"
                      className="inline-flex min-h-[34px] items-center justify-center rounded-lg border border-[#F6465D]/40 bg-[#F6465D]/10 px-2 text-[#F6465D] hover:bg-[#F6465D] hover:text-white"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>

              {/* Active Positions Table */}
              <div className="overflow-x-auto p-3">
                {snap.positions.length === 0 ? (
                  <p className="py-3 text-center text-xs text-[#848E9C]">
                    Dompet ini sedang tidak membuka posisi Futures ≥ $10K.
                  </p>
                ) : (
                  <table className="w-full min-w-[660px] text-left text-xs">
                    <thead>
                      <tr className="border-b border-[#2B3139] text-[10px] uppercase text-[#848E9C]">
                        <th className="py-1.5 pr-2">Koin</th>
                        <th className="py-1.5 pr-2">Arah Taruhan</th>
                        <th className="py-1.5 pr-2 text-right">Nilai Posisi</th>
                        <th className="py-1.5 pr-2 text-right">Harga Masuk</th>
                        <th className="py-1.5 pr-2 text-right">Batas Hangus (Liq)</th>
                        <th className="py-1.5 pr-2 text-right">Untung / Rugi</th>
                        <th className="py-1.5 text-right">Aksi</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#1E2329]">
                      {snap.positions.slice(0, 6).map((pos) => {
                        const hasCoin = Boolean(coinsMap[pos.symbol]);
                        const hasFut = Boolean(coinsMap[pos.symbol]?.hasFutures);
                        return (
                          <tr key={`${snap.address}-${pos.coin}`} className="text-[#EAECEF]">
                            <td className="py-2 pr-2 font-bold">
                              {pos.coin}{' '}
                              <span className="font-mono text-[10px] text-[#F0B90B]">
                                {pos.leverage}x
                              </span>
                            </td>
                            <td className="py-2 pr-2">
                              <span
                                className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                                  pos.direction === 'LONG'
                                    ? 'bg-[#00C087]/15 text-[#00C087]'
                                    : 'bg-[#F6465D]/15 text-[#F6465D]'
                                }`}
                              >
                                {pos.direction === 'LONG' ? 'LONG (NAIK)' : 'SHORT (TURUN)'}
                              </span>
                            </td>
                            <td className="font-mono tabular-nums py-2 pr-2 text-right font-semibold">
                              {formatCompactUsd(pos.positionValueUsd)}
                            </td>
                            <td className="font-mono tabular-nums py-2 pr-2 text-right text-[#848E9C]">
                              {formatPrice(pos.entryPx)}
                            </td>
                            <td className="font-mono tabular-nums py-2 pr-2 text-right text-[#F6465D]">
                              {pos.liquidationPx ? formatPrice(pos.liquidationPx) : '—'}
                            </td>
                            <td
                              className={`font-mono tabular-nums py-2 pr-2 text-right font-bold ${
                                pos.unrealizedPnl >= 0 ? 'text-[#00C087]' : 'text-[#F6465D]'
                              }`}
                            >
                              {pos.unrealizedPnl >= 0 ? '+' : '-'}
                              {formatCompactUsd(Math.abs(pos.unrealizedPnl))} (
                              {pos.returnOnEquityPct >= 0 ? '+' : ''}
                              {pos.returnOnEquityPct}%)
                            </td>
                            <td className="py-2 text-right">
                              <div className="inline-flex items-center gap-1">
                                {hasCoin && (
                                  <button
                                    type="button"
                                    onClick={() => openAnalysis(pos.symbol)}
                                    className="rounded-md border border-[#2B3139] bg-[#0B0E11] px-2 py-1 text-[10px] font-semibold text-[#EAECEF] hover:border-[#F0B90B]/60"
                                  >
                                    Chart
                                  </button>
                                )}
                                {hasFut && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      openSetupForCoin(pos.symbol, 'FUTURES', {
                                        direction: pos.direction,
                                        notes: `Ikuti ${snap.label}: ${pos.direction} ${pos.coin} ${formatCompactUsd(pos.positionValueUsd)} @ ${formatPrice(pos.entryPx)} (${pos.leverage}x)`,
                                      })
                                    }
                                    className="inline-flex items-center gap-1 rounded-md bg-[#F0B90B] px-2 py-1 text-[10px] font-bold text-[#0B0E11]"
                                  >
                                    <ShieldCheck className="h-3 w-3" />
                                    Ikuti Setup
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                )}
              </div>

              {/* Expandable Open Limit Orders & Recent Fills */}
              {isExpanded && (
                <div className="grid grid-cols-1 gap-3 border-t border-[#2B3139] bg-[#0B0E11]/60 p-3.5 lg:grid-cols-2">
                  <div>
                    <h4 className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-[#F0B90B]">
                      Antrean Order Menunggu ({detailQuery.data?.openOrders.length ?? 0})
                    </h4>
                    {detailQuery.isLoading ? (
                      <p className="text-xs text-[#848E9C]">Memuat antrean order...</p>
                    ) : (detailQuery.data?.openOrders ?? []).length === 0 ? (
                      <p className="text-xs text-[#5E6673]">Tidak ada antrean order yang menunggu.</p>
                    ) : (
                      <div className="space-y-1.5">
                        {(detailQuery.data?.openOrders ?? []).map((o, idx) => (
                          <div
                            key={`${o.coin}-${idx}`}
                            className="flex items-center justify-between rounded-lg border border-[#1E2329] bg-[#161A1E] px-2.5 py-1.5 text-[11px]"
                          >
                            <div className="flex items-center gap-1.5">
                              <span
                                className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                                  o.side === 'BUY'
                                    ? 'bg-[#00C087]/15 text-[#00C087]'
                                    : 'bg-[#F6465D]/15 text-[#F6465D]'
                                }`}
                              >
                                {o.side === 'BUY' ? 'ANTRE BELI' : 'ANTRE JUAL'}
                              </span>
                              <span className="font-bold text-[#EAECEF]">{o.coin}</span>
                              <span className="font-mono tabular-nums text-[#848E9C]">
                                @ {formatPrice(o.limitPx)}
                              </span>
                            </div>
                            <span className="font-mono tabular-nums font-semibold text-[#EAECEF]">
                              {formatCompactUsd(o.notionalUsd)}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div>
                    <h4 className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-[#38BDF8]">
                      Transaksi Terbaru ({detailQuery.data?.recentFills.length ?? 0})
                    </h4>
                    {detailQuery.isLoading ? (
                      <p className="text-xs text-[#848E9C]">Memuat riwayat transaksi...</p>
                    ) : (detailQuery.data?.recentFills ?? []).length === 0 ? (
                      <p className="text-xs text-[#5E6673]">Belum ada riwayat transaksi terbaru.</p>
                    ) : (
                      <div className="space-y-1.5">
                        {(detailQuery.data?.recentFills ?? []).map((f, idx) => (
                          <div
                            key={`${f.coin}-${f.timestamp}-${idx}`}
                            className="flex items-center justify-between rounded-lg border border-[#1E2329] bg-[#161A1E] px-2.5 py-1.5 text-[11px]"
                          >
                            <div className="flex items-center gap-1.5">
                              <span
                                className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                                  f.side === 'BUY'
                                    ? 'bg-[#00C087]/15 text-[#00C087]'
                                    : 'bg-[#F6465D]/15 text-[#F6465D]'
                                }`}
                              >
                                {formatFillDirectionId(f.dir, f.side)}
                              </span>
                              <span className="font-bold text-[#EAECEF]">{f.coin}</span>
                              <span className="font-mono tabular-nums text-[#848E9C]">
                                @ {formatPrice(f.price)}
                              </span>
                            </div>
                            <div className="flex items-center gap-2 font-mono tabular-nums">
                              <span className="font-semibold text-[#EAECEF]">
                                {formatCompactUsd(f.notionalUsd)}
                              </span>
                              <span className="text-[10px] text-[#5E6673]">
                                {formatShortTime(f.timestamp)}
                              </span>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </article>
          );
        })}
      </section>
    </div>
  );
}
