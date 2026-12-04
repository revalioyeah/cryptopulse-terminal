import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Download,
  ShieldCheck,
} from 'lucide-react';
import type { ActivityLog, Coin, SpotHolding } from '../../types';
import { useAppStore } from '../../store/useAppStore';
import { useTradingStore } from '../../store/useTradingStore';
import { exportTradingJournalCsv } from '../../utils/csvExport';
import { formatUsd } from '../../utils/format';

interface PnlCalendarAndRiskCardProps {
  holdings: SpotHolding[];
  coinsMap: Record<string, Coin>;
  totalPortfolioUsdt: number;
  activityLogs: ActivityLog[];
  privacyMode?: boolean;
}

const MONTH_NAMES_ID = [
  'Januari',
  'Februari',
  'Maret',
  'April',
  'Mei',
  'Juni',
  'Juli',
  'Agustus',
  'September',
  'Oktober',
  'November',
  'Desember',
];

const WEEKDAYS_ID = ['Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab', 'Min'];

function toDateKey(ts: number): string {
  const d = new Date(ts);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function PnlCalendarAndRiskCard({
  holdings,
  coinsMap,
  totalPortfolioUsdt,
  activityLogs,
  privacyMode = false,
}: PnlCalendarAndRiskCardProps) {
  const futuresSetups = useTradingStore((s) => s.futuresSetups);
  const spotSetups = useTradingStore((s) => s.spotSetups);
  const pushToast = useAppStore((s) => s.pushToast);
  const maskUsd = (val: number, signed = false) =>
    privacyMode ? '••••••' : formatUsd(val, signed);

  const [viewYear, setViewYear] = useState<number>(() => new Date().getFullYear());
  const [viewMonth, setViewMonth] = useState<number>(() => new Date().getMonth()); // 0-11

  // Aggregate daily realized PnL from closed Futures setups + closed Spot TP sales (avoid double-counting)
  const dailyMap = useMemo(() => {
    const map = new Map<string, { pnl: number; trades: number; wins: number; losses: number }>();

    const addEntry = (ts: number, pnl: number) => {
      if (!Number.isFinite(pnl)) return;
      const key = toDateKey(ts);
      const cur = map.get(key) ?? { pnl: 0, trades: 0, wins: 0, losses: 0 };
      cur.pnl += pnl;
      cur.trades += 1;
      if (pnl > 0) cur.wins += 1;
      else if (pnl < 0) cur.losses += 1;
      map.set(key, cur);
    };

    for (const s of futuresSetups) {
      if ((s.status === 'Hit TP' || s.status === 'Hit SL') && s.realizedPnlUsdt !== undefined) {
        addEntry(s.closedAt ?? s.updatedAt ?? s.createdAt, s.realizedPnlUsdt);
      }
    }

    for (const l of activityLogs) {
      if (l.action === 'SPOT_SELL_TP' && l.pnlUsdt !== undefined) {
        addEntry(l.timestamp, l.pnlUsdt);
      }
    }

    return map;
  }, [futuresSetups, activityLogs]);

  // Build Mon-Sun calendar grid for selected month
  const calendarData = useMemo(() => {
    const firstDay = new Date(viewYear, viewMonth, 1);
    const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
    // Convert JS Sunday=0..Saturday=6 to Monday=0..Sunday=6
    const startOffset = (firstDay.getDay() + 6) % 7;

    const cells: Array<{
      day: number | null;
      dateKey: string;
      pnl: number;
      trades: number;
    }> = [];

    for (let i = 0; i < startOffset; i += 1) {
      cells.push({ day: null, dateKey: `empty-${i}`, pnl: 0, trades: 0 });
    }

    let monthNetPnl = 0;
    let winDays = 0;
    let lossDays = 0;
    let bestDay: { day: number; pnl: number } | null = null;
    let worstDay: { day: number; pnl: number } | null = null;

    const mStr = String(viewMonth + 1).padStart(2, '0');
    for (let day = 1; day <= daysInMonth; day += 1) {
      const dateKey = `${viewYear}-${mStr}-${String(day).padStart(2, '0')}`;
      const info = dailyMap.get(dateKey);
      const pnl = info?.pnl ?? 0;
      const trades = info?.trades ?? 0;

      if (trades > 0) {
        monthNetPnl += pnl;
        if (pnl > 0) winDays += 1;
        else if (pnl < 0) lossDays += 1;
        if (!bestDay || pnl > bestDay.pnl) bestDay = { day, pnl };
        if (!worstDay || pnl < worstDay.pnl) worstDay = { day, pnl };
      }

      cells.push({ day, dateKey, pnl, trades });
    }

    return { cells, monthNetPnl, winDays, lossDays, bestDay, worstDay };
  }, [viewYear, viewMonth, dailyMap]);

  // Portfolio Risk Concentration & Exposure Radar
  const riskAnalysis = useMemo(() => {
    const sectorTotals = new Map<string, number>();
    let totalCoinValue = 0;
    for (const h of holdings) {
      const coin = coinsMap[h.symbol];
      const livePx = coin?.price ?? h.avgBuyPrice;
      const val = h.quantity * livePx;
      totalCoinValue += val;
      const sector = coin?.sector ?? 'Altcoin';
      sectorTotals.set(sector, (sectorTotals.get(sector) ?? 0) + val);
    }

    const sectorBreakdown = Array.from(sectorTotals.entries())
      .map(([sector, usd]) => ({
        sector,
        usd,
        pct: totalCoinValue > 0 ? (usd / totalCoinValue) * 100 : 0,
      }))
      .sort((a, b) => b.usd - a.usd);

    const topSector = sectorBreakdown[0] ?? null;

    const activeFutures = futuresSetups.filter(
      (s) => s.status === 'Waiting' || s.status === 'Running',
    );
    const activeFuturesRiskUsdt = activeFutures.reduce((acc, s) => acc + s.riskAmountUsdt, 0);
    const activeFuturesNotionalUsdt = activeFutures.reduce(
      (acc, s) => acc + s.positionSizeUsdt,
      0,
    );
    const refEquity =
      totalPortfolioUsdt > 0
        ? totalPortfolioUsdt
        : activeFutures[0]?.accountEquity ?? 5000;
    const activeRiskPct = refEquity > 0 ? (activeFuturesRiskUsdt / refEquity) * 100 : 0;

    const warnings: Array<{ level: 'danger' | 'warning'; title: string; detail: string }> = [];

    if (topSector && holdings.length >= 2 && topSector.pct > 55) {
      warnings.push({
        level: 'warning',
        title: `Konsentrasi Sektor ${topSector.sector} Terlalu Tinggi (${topSector.pct.toFixed(0)}%)`,
        detail: `Lebih dari 55% aset Spot Anda terkumpul di 1 sektor (${topSector.sector}). Jika narasi sektor ini koreksi, portofolio ikut tertekan — pertimbangkan diversifikasi ke Layer 1 / BTC / Kas USDT.`,
      });
    } else if (holdings.length === 1 && totalCoinValue > 0 && totalPortfolioUsdt > 0) {
      const singleCoinShare = (totalCoinValue / totalPortfolioUsdt) * 100;
      if (singleCoinShare > 75) {
        warnings.push({
          level: 'warning',
          title: `Portofolio Spot Bertumpu pada 1 Aset (${singleCoinShare.toFixed(0)}%)`,
          detail:
            'Sebagian besar modal berada pada 1 koin saja. Sisihkan minimal 20–30% Kas USDT untuk dry powder saat market turun.',
        });
      }
    }

    if (activeRiskPct > 5) {
      warnings.push({
        level: 'danger',
        title: `Total Risiko Futures Aktif Tinggi (${activeRiskPct.toFixed(1)}% dari Ekuitas)`,
        detail: `${activeFutures.length} setup Futures aktif menanggung total risiko ${privacyMode ? '••••••' : formatUsd(activeFuturesRiskUsdt)} (notional ${privacyMode ? '••••••' : formatUsd(activeFuturesNotionalUsdt)}). Batas sehat pro adalah ≤ 3–5% total risiko terbuka bersamaan.`,
      });
    }

    return {
      sectorBreakdown,
      activeFuturesCount: activeFutures.length,
      activeFuturesRiskUsdt,
      activeRiskPct,
      warnings,
    };
  }, [holdings, coinsMap, futuresSetups, totalPortfolioUsdt, privacyMode]);

  const handlePrevMonth = () => {
    if (viewMonth === 0) {
      setViewYear((y) => y - 1);
      setViewMonth(11);
    } else {
      setViewMonth((m) => m - 1);
    }
  };

  const handleNextMonth = () => {
    if (viewMonth === 11) {
      setViewYear((y) => y + 1);
      setViewMonth(0);
    } else {
      setViewMonth((m) => m + 1);
    }
  };

  const handleExportCsv = () => {
    const count = exportTradingJournalCsv({ futuresSetups, spotSetups, activityLogs });
    pushToast(
      'CSV Jurnal Berhasil Diunduh',
      `${count} baris data Futures, Spot DCA, & Riwayat siap dibuka di Excel.`,
      'success',
    );
  };

  const [todayKey] = useState(() => toDateKey(Date.now()));

  return (
    <section className="grid grid-cols-1 gap-4 xl:grid-cols-12">
      {/* Monthly PnL Calendar */}
      <div className="cp-card p-4 xl:col-span-7">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <CalendarDays className="h-4 w-4 text-[#F0B90B]" />
            <div>
              <h2 className="text-sm font-semibold text-[#EAECEF]">
                Kalender PnL Bulanan (Futures + Spot TP)
              </h2>
              <p className="text-[11px] text-[#848E9C]">
                Rekap profit/loss harian otomatis dari trade yang sudah ditutup.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={handlePrevMonth}
              aria-label="Bulan sebelumnya"
              className="flex h-9 w-9 items-center justify-center rounded-lg border border-[#2B3139] bg-[#0B0E11] text-[#EAECEF] hover:border-[#F0B90B]/60"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <span className="min-w-[126px] text-center text-xs font-bold text-[#EAECEF]">
              {MONTH_NAMES_ID[viewMonth]} {viewYear}
            </span>
            <button
              type="button"
              onClick={handleNextMonth}
              aria-label="Bulan berikutnya"
              className="flex h-9 w-9 items-center justify-center rounded-lg border border-[#2B3139] bg-[#0B0E11] text-[#EAECEF] hover:border-[#F0B90B]/60"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Monthly Summary Strip */}
        <div className="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
          <div className="rounded-xl border border-[#2B3139] bg-[#0B0E11] p-2.5">
            <span className="text-[10px] text-[#848E9C]">Net Bulan Ini</span>
            <p
              className={`font-mono tabular-nums mt-0.5 text-sm font-bold ${
                calendarData.monthNetPnl >= 0 ? 'text-[#00C087]' : 'text-[#F6465D]'
              }`}
            >
              {maskUsd(calendarData.monthNetPnl, true)}
            </p>
          </div>
          <div className="rounded-xl border border-[#2B3139] bg-[#0B0E11] p-2.5">
            <span className="text-[10px] text-[#848E9C]">Hari Hijau / Merah</span>
            <p className="font-mono tabular-nums mt-0.5 text-sm font-bold text-[#EAECEF]">
              <span className="text-[#00C087]">{calendarData.winDays}H</span> /{' '}
              <span className="text-[#F6465D]">{calendarData.lossDays}M</span>
            </p>
          </div>
          <div className="rounded-xl border border-[#2B3139] bg-[#0B0E11] p-2.5">
            <span className="text-[10px] text-[#848E9C]">Hari Terbaik</span>
            <p className="font-mono tabular-nums mt-0.5 text-xs font-bold text-[#00C087]">
              {calendarData.bestDay && calendarData.bestDay.pnl > 0
                ? `Tgl ${calendarData.bestDay.day}: ${maskUsd(calendarData.bestDay.pnl, true)}`
                : '—'}
            </p>
          </div>
          <div className="rounded-xl border border-[#2B3139] bg-[#0B0E11] p-2.5">
            <span className="text-[10px] text-[#848E9C]">Hari Terberat</span>
            <p className="font-mono tabular-nums mt-0.5 text-xs font-bold text-[#F6465D]">
              {calendarData.worstDay && calendarData.worstDay.pnl < 0
                ? `Tgl ${calendarData.worstDay.day}: ${maskUsd(calendarData.worstDay.pnl, true)}`
                : '—'}
            </p>
          </div>
        </div>

        {/* Weekday Header */}
        <div className="grid grid-cols-7 gap-1 text-center text-[10px] font-semibold uppercase text-[#848E9C]">
          {WEEKDAYS_ID.map((w) => (
            <div key={w} className="py-1">
              {w}
            </div>
          ))}
        </div>

        {/* Calendar Grid */}
        <div className="mt-1 grid grid-cols-7 gap-1">
          {calendarData.cells.map((cell) => {
            if (cell.day === null) {
              return <div key={cell.dateKey} className="h-14 rounded-lg bg-[#0B0E11]/40" />;
            }
            const isToday = cell.dateKey === todayKey;
            const hasTrades = cell.trades > 0;
            const isProfit = cell.pnl > 0;
            const isLoss = cell.pnl < 0;

            return (
              <div
                key={cell.dateKey}
                title={
                  hasTrades
                    ? `Tanggal ${cell.day}: ${privacyMode ? 'Tersembunyi' : formatUsd(cell.pnl, true)} (${cell.trades} transaksi)`
                    : `Tanggal ${cell.day}: Belum ada trade ditutup`
                }
                className={`flex h-14 flex-col justify-between rounded-lg border p-1.5 transition ${
                  isProfit
                    ? 'border-[#00C087]/40 bg-[#00C087]/12'
                    : isLoss
                      ? 'border-[#F6465D]/40 bg-[#F6465D]/12'
                      : 'border-[#2B3139] bg-[#0B0E11]'
                } ${isToday ? 'ring-1 ring-[#F0B90B]' : ''}`}
              >
                <div className="flex items-center justify-between">
                  <span
                    className={`font-mono tabular-nums text-[10px] font-semibold ${
                      isToday ? 'text-[#F0B90B]' : 'text-[#848E9C]'
                    }`}
                  >
                    {cell.day}
                  </span>
                  {hasTrades && (
                    <span className="font-mono tabular-nums text-[9px] text-[#5E6673]">
                      {cell.trades}x
                    </span>
                  )}
                </div>

                {hasTrades ? (
                  <p
                    className={`font-mono tabular-nums truncate text-[10px] font-bold ${
                      isProfit ? 'text-[#00C087]' : isLoss ? 'text-[#F6465D]' : 'text-[#EAECEF]'
                    }`}
                  >
                    {privacyMode
                      ? '••••'
                      : `${cell.pnl >= 0 ? '+' : ''}${
                          Math.abs(cell.pnl) >= 1000
                            ? `$${(cell.pnl / 1000).toFixed(1)}K`
                            : `$${cell.pnl.toFixed(0)}`
                        }`}
                  </p>
                ) : (
                  <span className="text-[9px] text-[#2B3139]">—</span>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Risk Concentration Alerts + 1-Click CSV Export */}
      <div className="cp-card flex flex-col justify-between gap-4 p-4 xl:col-span-5">
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-[#00C087]" />
              <h2 className="text-sm font-semibold text-[#EAECEF]">
                Radar Risiko &amp; Konsentrasi Porto
              </h2>
            </div>
            <button
              id="btn-export-journal-csv"
              type="button"
              onClick={handleExportCsv}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-[#F0B90B]/50 bg-[#F0B90B]/15 px-3 text-xs font-semibold text-[#F0B90B] transition hover:bg-[#F0B90B] hover:text-[#0B0E11]"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Export CSV (Excel)</span>
            </button>
          </div>

          {/* Risk Alerts */}
          {riskAnalysis.warnings.length > 0 ? (
            <div className="space-y-2">
              {riskAnalysis.warnings.map((w) => (
                <div
                  key={w.title}
                  className={`rounded-xl border p-3 text-xs ${
                    w.level === 'danger'
                      ? 'border-[#F6465D]/40 bg-[#F6465D]/10 text-[#EAECEF]'
                      : 'border-[#F0B90B]/40 bg-[#F0B90B]/10 text-[#EAECEF]'
                  }`}
                >
                  <div className="flex items-start gap-2">
                    <AlertTriangle
                      className={`mt-0.5 h-4 w-4 shrink-0 ${
                        w.level === 'danger' ? 'text-[#F6465D]' : 'text-[#F0B90B]'
                      }`}
                    />
                    <div>
                      <p className="font-bold">{w.title}</p>
                      <p className="mt-0.5 text-[11px] leading-relaxed text-[#B7BDC6]">
                        {w.detail}
                      </p>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="rounded-xl border border-[#00C087]/35 bg-[#00C087]/10 p-3 text-xs">
              <p className="font-semibold text-[#00C087]">
                ✅ Distribusi Risiko Portofolio Sehat
              </p>
              <p className="mt-0.5 text-[11px] text-[#B7BDC6]">
                Tidak ada konsentrasi sektor berlebihan (&gt;55%) maupun risiko Futures terbuka
                berlebih (&gt;5% ekuitas).
              </p>
            </div>
          )}

          {/* Active Futures Exposure Box */}
          <div className="rounded-xl border border-[#2B3139] bg-[#0B0E11] p-3">
            <div className="flex items-center justify-between text-xs">
              <span className="text-[#848E9C]">Risiko Futures Terbuka</span>
              <span
                className={`font-mono tabular-nums font-bold ${
                  riskAnalysis.activeRiskPct > 5
                    ? 'text-[#F6465D]'
                    : riskAnalysis.activeRiskPct > 3
                      ? 'text-[#F0B90B]'
                      : 'text-[#00C087]'
                }`}
              >
                {maskUsd(riskAnalysis.activeFuturesRiskUsdt)} (
                {riskAnalysis.activeRiskPct.toFixed(1)}%)
              </span>
            </div>
            <p className="mt-1 text-[11px] text-[#5E6673]">
              Dari {riskAnalysis.activeFuturesCount} setup Futures berstatus Waiting/Running di
              Jurnal.
            </p>
          </div>

          {/* Sector Concentration Bars */}
          <div className="space-y-2">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-[#848E9C]">
              Sebaran Sektor Aset Spot
            </p>
            {riskAnalysis.sectorBreakdown.length === 0 ? (
              <p className="text-xs text-[#5E6673]">Belum ada aset Spot untuk diukur sektornya.</p>
            ) : (
              <div className="space-y-1.5">
                {riskAnalysis.sectorBreakdown.slice(0, 5).map((s) => (
                  <div key={s.sector} className="space-y-1">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="font-medium text-[#EAECEF]">{s.sector}</span>
                      <span className="font-mono tabular-nums text-[#848E9C]">
                        {maskUsd(s.usd)} ({s.pct.toFixed(0)}%)
                      </span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#1E2329]">
                      <div
                        className={`h-full rounded-full ${
                          s.pct > 55 ? 'bg-[#F0B90B]' : 'bg-[#38BDF8]'
                        }`}
                        style={{ width: `${Math.min(100, s.pct)}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        <p className="border-t border-[#2B3139] pt-2.5 text-[11px] text-[#5E6673]">
          File CSV memakai format UTF-8 BOM sehingga rapi langsung saat dibuka di Microsoft Excel
          maupun Google Sheets untuk audit bulanan.
        </p>
      </div>
    </section>
  );
}
