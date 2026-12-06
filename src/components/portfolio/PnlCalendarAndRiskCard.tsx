import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Download,
  ShieldCheck,
  X,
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

type PnlCalendarMode = 'FUTURES' | 'SPOT' | 'ALL';

interface DailyTradeItem {
  id: string;
  market: 'FUTURES' | 'SPOT';
  label: string;
  detail: string;
  pnl: number;
  timestamp: number;
}

interface DailyBucket {
  pnl: number;
  trades: number;
  wins: number;
  losses: number;
  futuresTrades: number;
  spotTrades: number;
  items: DailyTradeItem[];
}

interface CalendarCell {
  day: number | null;
  dateKey: string;
  pnl: number;
  trades: number;
  futuresTrades: number;
  spotTrades: number;
  items: DailyTradeItem[];
}

interface MonthCalendarSummary {
  cells: CalendarCell[];
  monthNetPnl: number;
  totalTrades: number;
  winTrades: number;
  lossTrades: number;
  winRatePct: number;
  winDays: number;
  lossDays: number;
  bestDay: { day: number; pnl: number } | null;
  worstDay: { day: number; pnl: number } | null;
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

function formatCompactCellUsd(pnl: number): string {
  const sign = pnl > 0 ? '+' : pnl < 0 ? '-' : '';
  const abs = Math.abs(pnl);
  if (abs >= 1000) return `${sign}$${(abs / 1000).toFixed(1)}K`;
  if (abs >= 100) return `${sign}$${abs.toFixed(0)}`;
  if (abs >= 10) return `${sign}$${abs.toFixed(1).replace(/\.0$/, '')}`;
  return `${sign}$${abs.toFixed(2).replace(/\.00$/, '')}`;
}

function summarizeMonth(
  viewYear: number,
  viewMonth: number,
  dailyMap: Map<string, DailyBucket>,
): MonthCalendarSummary {
  const firstDay = new Date(viewYear, viewMonth, 1);
  const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
  // Convert JS Sunday=0..Saturday=6 to Monday=0..Sunday=6
  const startOffset = (firstDay.getDay() + 6) % 7;

  const cells: CalendarCell[] = [];
  for (let i = 0; i < startOffset; i += 1) {
    cells.push({
      day: null,
      dateKey: `empty-${i}`,
      pnl: 0,
      trades: 0,
      futuresTrades: 0,
      spotTrades: 0,
      items: [],
    });
  }

  let monthNetPnl = 0;
  let totalTrades = 0;
  let winTrades = 0;
  let lossTrades = 0;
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

    if (trades > 0 && info) {
      monthNetPnl += pnl;
      totalTrades += trades;
      winTrades += info.wins;
      lossTrades += info.losses;
      if (pnl > 0) winDays += 1;
      else if (pnl < 0) lossDays += 1;
      if (!bestDay || pnl > bestDay.pnl) bestDay = { day, pnl };
      if (!worstDay || pnl < worstDay.pnl) worstDay = { day, pnl };
    }

    cells.push({
      day,
      dateKey,
      pnl,
      trades,
      futuresTrades: info?.futuresTrades ?? 0,
      spotTrades: info?.spotTrades ?? 0,
      items: info?.items ?? [],
    });
  }

  const decidedTrades = winTrades + lossTrades;
  const winRatePct = decidedTrades > 0 ? (winTrades / decidedTrades) * 100 : 0;

  return {
    cells,
    monthNetPnl,
    totalTrades,
    winTrades,
    lossTrades,
    winRatePct,
    winDays,
    lossDays,
    bestDay,
    worstDay,
  };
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
  const [calendarMode, setCalendarMode] = useState<PnlCalendarMode>('FUTURES');
  const [selectedDateKey, setSelectedDateKey] = useState<string | null>(null);

  // Separate daily realized PnL maps: Futures vs Spot vs Combined (avoid double-counting)
  const dailyByMarket = useMemo(() => {
    const futures = new Map<string, DailyBucket>();
    const spot = new Map<string, DailyBucket>();
    const all = new Map<string, DailyBucket>();

    const pushToBucket = (target: Map<string, DailyBucket>, key: string, item: DailyTradeItem) => {
      const cur = target.get(key) ?? {
        pnl: 0,
        trades: 0,
        wins: 0,
        losses: 0,
        futuresTrades: 0,
        spotTrades: 0,
        items: [],
      };
      cur.pnl += item.pnl;
      cur.trades += 1;
      if (item.pnl > 0) cur.wins += 1;
      else if (item.pnl < 0) cur.losses += 1;
      if (item.market === 'FUTURES') cur.futuresTrades += 1;
      else cur.spotTrades += 1;
      cur.items.push(item);
      target.set(key, cur);
    };

    for (const s of futuresSetups) {
      if (
        (s.status === 'Hit TP' || s.status === 'Breakeven' || s.status === 'Hit SL') &&
        s.realizedPnlUsdt !== undefined &&
        Number.isFinite(s.realizedPnlUsdt)
      ) {
        const ts = s.closedAt ?? s.updatedAt ?? s.createdAt;
        const key = toDateKey(ts);
        const item: DailyTradeItem = {
          id: s.id,
          market: 'FUTURES',
          label: `${s.baseAsset} ${s.direction}`,
          detail: `${s.status} · ${s.leverage}x`,
          pnl: s.realizedPnlUsdt,
          timestamp: ts,
        };
        pushToBucket(futures, key, item);
        pushToBucket(all, key, item);
      }
    }

    for (const l of activityLogs) {
      if (
        (l.action === 'SPOT_SELL_TP' || l.action === 'SPOT_CUT_LOSS') &&
        l.pnlUsdt !== undefined &&
        Number.isFinite(l.pnlUsdt)
      ) {
        const key = toDateKey(l.timestamp);
        const isCutLoss = l.action === 'SPOT_CUT_LOSS' || l.pnlUsdt < 0;
        const item: DailyTradeItem = {
          id: l.id,
          market: 'SPOT',
          label: l.baseAsset ? `${l.baseAsset} Spot (${isCutLoss ? 'Cut Loss' : 'TP'})` : 'Spot Exit',
          detail: l.note,
          pnl: l.pnlUsdt,
          timestamp: l.timestamp,
        };
        pushToBucket(spot, key, item);
        pushToBucket(all, key, item);
      }
    }

    return { futures, spot, all };
  }, [futuresSetups, activityLogs]);

  // Build Mon-Sun calendar grid separately for Futures, Spot, and Combined
  const { futuresCalendar, spotCalendar, allCalendar } = useMemo(() => {
    return {
      futuresCalendar: summarizeMonth(viewYear, viewMonth, dailyByMarket.futures),
      spotCalendar: summarizeMonth(viewYear, viewMonth, dailyByMarket.spot),
      allCalendar: summarizeMonth(viewYear, viewMonth, dailyByMarket.all),
    };
  }, [viewYear, viewMonth, dailyByMarket]);

  const calendarData =
    calendarMode === 'FUTURES'
      ? futuresCalendar
      : calendarMode === 'SPOT'
        ? spotCalendar
        : allCalendar;

  const selectedCell = useMemo(() => {
    if (!selectedDateKey) return null;
    const found = calendarData.cells.find((c) => c.dateKey === selectedDateKey);
    return found && found.trades > 0 ? found : null;
  }, [calendarData.cells, selectedDateKey]);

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
    setSelectedDateKey(null);
    if (viewMonth === 0) {
      setViewYear((y) => y - 1);
      setViewMonth(11);
    } else {
      setViewMonth((m) => m - 1);
    }
  };

  const handleNextMonth = () => {
    setSelectedDateKey(null);
    if (viewMonth === 11) {
      setViewYear((y) => y + 1);
      setViewMonth(0);
    } else {
      setViewMonth((m) => m + 1);
    }
  };

  const handleModeChange = (mode: PnlCalendarMode) => {
    setCalendarMode(mode);
    setSelectedDateKey(null);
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

  const modeMeta =
    calendarMode === 'FUTURES'
      ? {
          badge: 'FUTURES',
          badgeClass: 'bg-[#F0B90B]/15 text-[#F0B90B] border-[#F0B90B]/30',
          subtitle: 'Khusus posisi Futures yang sudah ditutup (Hit TP / Hit SL).',
          netLabel: 'Net Futures Bulan Ini',
          emptyHint: 'Belum ada posisi Futures yang ditutup (Hit TP / Hit SL) di bulan ini.',
        }
      : calendarMode === 'SPOT'
        ? {
            badge: 'SPOT',
            badgeClass: 'bg-[#38BDF8]/15 text-[#38BDF8] border-[#38BDF8]/30',
            subtitle: 'Khusus realisasi jual / Take Profit aset Spot dari Portofolio.',
            netLabel: 'Net Spot Bulan Ini',
            emptyHint:
              'Belum ada transaksi jual/TP Spot di bulan ini. Catat lewat tombol Jual / TP pada tab Aset Spot.',
          }
        : {
            badge: 'GABUNGAN',
            badgeClass: 'bg-[#00C087]/15 text-[#00C087] border-[#00C087]/30',
            subtitle: 'Total gabungan profit/loss terealisasi Futures dan Spot.',
            netLabel: 'Net Gabungan Bulan Ini',
            emptyHint: 'Belum ada posisi Futures maupun jual/TP Spot yang ditutup di bulan ini.',
          };

  return (
    <section className="grid grid-cols-1 gap-4 xl:grid-cols-12">
      {/* Monthly PnL Calendar (Separated Futures vs Spot) */}
      <div className="cp-card p-4 xl:col-span-7">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <CalendarDays className="h-4 w-4 shrink-0 text-[#F0B90B]" />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <h2 className="text-sm font-semibold text-[#EAECEF]">Kalender PnL Bulanan</h2>
                <span
                  className={`rounded border px-1.5 py-0.5 text-[10px] font-bold tracking-wide ${modeMeta.badgeClass}`}
                >
                  {modeMeta.badge}
                </span>
              </div>
              <p className="text-[11px] text-[#848E9C]">{modeMeta.subtitle}</p>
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
            <span className="min-w-[120px] text-center text-xs font-bold text-[#EAECEF]">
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

        {/* Mode Switcher: Futures vs Spot vs Gabungan */}
        <div
          role="tablist"
          aria-label="Filter Kalender PnL Futures dan Spot"
          className="mb-3 grid grid-cols-3 gap-1 rounded-xl border border-[#2B3139] bg-[#0B0E11] p-1"
        >
          {(
            [
              {
                id: 'FUTURES',
                label: 'Futures',
                count: futuresCalendar.totalTrades,
                activeClass: 'bg-[#F0B90B] text-[#0B0E11]',
              },
              {
                id: 'SPOT',
                label: 'Spot',
                count: spotCalendar.totalTrades,
                activeClass: 'bg-[#38BDF8] text-[#0B0E11]',
              },
              {
                id: 'ALL',
                label: 'Gabungan',
                count: allCalendar.totalTrades,
                activeClass: 'bg-[#00C087] text-[#0B0E11]',
              },
            ] as const
          ).map((tab) => {
            const isActive = calendarMode === tab.id;
            return (
              <button
                key={tab.id}
                id={`tab-pnl-calendar-${tab.id.toLowerCase()}`}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => handleModeChange(tab.id)}
                className={`inline-flex min-h-[36px] items-center justify-center gap-1 rounded-lg px-2 text-xs font-semibold transition ${
                  isActive ? tab.activeClass : 'text-[#848E9C] hover:text-[#EAECEF]'
                }`}
              >
                <span className="truncate">{tab.label}</span>
                <span
                  className={`font-mono tabular-nums rounded px-1 py-0.5 text-[10px] ${
                    isActive ? 'bg-black/15 text-[#0B0E11]' : 'bg-[#161A1E] text-[#848E9C]'
                  }`}
                >
                  {tab.count}
                </span>
              </button>
            );
          })}
        </div>

        {/* Side-by-Side Monthly Comparison: Futures vs Spot (Clickable Quick Focus) */}
        <div className="mb-3 grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => handleModeChange('FUTURES')}
            className={`rounded-xl border p-2.5 text-left transition ${
              calendarMode === 'FUTURES'
                ? 'border-[#F0B90B]/70 bg-[#F0B90B]/10'
                : 'border-[#2B3139] bg-[#0B0E11] hover:border-[#F0B90B]/40'
            }`}
          >
            <div className="flex items-center justify-between gap-1">
              <span className="text-[10px] font-semibold uppercase tracking-wide text-[#F0B90B]">
                Posisi Futures
              </span>
              <span className="font-mono tabular-nums text-[10px] text-[#848E9C]">
                {futuresCalendar.totalTrades} trade
              </span>
            </div>
            <p
              className={`font-mono tabular-nums mt-0.5 text-sm font-bold ${
                futuresCalendar.monthNetPnl >= 0 ? 'text-[#00C087]' : 'text-[#F6465D]'
              }`}
            >
              {maskUsd(futuresCalendar.monthNetPnl, true)}
            </p>
            <p className="font-mono tabular-nums mt-0.5 text-[10px] text-[#848E9C]">
              <span className="text-[#00C087]">{futuresCalendar.winDays}H</span> /{' '}
              <span className="text-[#F6465D]">{futuresCalendar.lossDays}M</span>
              {futuresCalendar.totalTrades > 0
                ? ` · WR ${futuresCalendar.winRatePct.toFixed(0)}%`
                : ' · Belum ada trade'}
            </p>
          </button>

          <button
            type="button"
            onClick={() => handleModeChange('SPOT')}
            className={`rounded-xl border p-2.5 text-left transition ${
              calendarMode === 'SPOT'
                ? 'border-[#38BDF8]/70 bg-[#38BDF8]/10'
                : 'border-[#2B3139] bg-[#0B0E11] hover:border-[#38BDF8]/40'
            }`}
          >
            <div className="flex items-center justify-between gap-1">
              <span className="text-[10px] font-semibold uppercase tracking-wide text-[#38BDF8]">
                Posisi Spot (TP)
              </span>
              <span className="font-mono tabular-nums text-[10px] text-[#848E9C]">
                {spotCalendar.totalTrades} jual
              </span>
            </div>
            <p
              className={`font-mono tabular-nums mt-0.5 text-sm font-bold ${
                spotCalendar.monthNetPnl >= 0 ? 'text-[#00C087]' : 'text-[#F6465D]'
              }`}
            >
              {maskUsd(spotCalendar.monthNetPnl, true)}
            </p>
            <p className="font-mono tabular-nums mt-0.5 text-[10px] text-[#848E9C]">
              <span className="text-[#00C087]">{spotCalendar.winDays}H</span> /{' '}
              <span className="text-[#F6465D]">{spotCalendar.lossDays}M</span>
              {spotCalendar.totalTrades > 0
                ? ` · WR ${spotCalendar.winRatePct.toFixed(0)}%`
                : ' · Belum ada jual TP'}
            </p>
          </button>
        </div>

        {/* Active Mode Monthly Summary Strip */}
        <div className="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
          <div className="rounded-xl border border-[#2B3139] bg-[#0B0E11] p-2.5">
            <span className="text-[10px] text-[#848E9C]">{modeMeta.netLabel}</span>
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
            const isSelected = selectedDateKey === cell.dateKey;
            const hasTrades = cell.trades > 0;
            const isProfit = cell.pnl > 0;
            const isLoss = cell.pnl < 0;

            const cellClass = `flex h-14 w-full flex-col justify-between rounded-lg border p-1.5 text-left transition ${
              isProfit
                ? 'border-[#00C087]/40 bg-[#00C087]/12'
                : isLoss
                  ? 'border-[#F6465D]/40 bg-[#F6465D]/12'
                  : 'border-[#2B3139] bg-[#0B0E11]'
            } ${
              isSelected
                ? 'ring-2 ring-[#EAECEF]'
                : isToday
                  ? 'ring-1 ring-[#F0B90B]'
                  : ''
            } ${hasTrades ? 'cursor-pointer hover:brightness-110 active:scale-[0.98]' : ''}`;

            const cellInner = (
              <>
                <div className="flex items-center justify-between gap-0.5">
                  <span
                    className={`font-mono tabular-nums text-[10px] font-semibold ${
                      isToday ? 'text-[#F0B90B]' : 'text-[#848E9C]'
                    }`}
                  >
                    {cell.day}
                  </span>
                  {hasTrades && (
                    <span className="inline-flex items-center gap-0.5">
                      {calendarMode === 'ALL' && cell.futuresTrades > 0 && (
                        <span
                          className="h-1.5 w-1.5 rounded-full bg-[#F0B90B]"
                          title="Ada transaksi Futures"
                        />
                      )}
                      {calendarMode === 'ALL' && cell.spotTrades > 0 && (
                        <span
                          className="h-1.5 w-1.5 rounded-full bg-[#38BDF8]"
                          title="Ada transaksi Spot"
                        />
                      )}
                      <span className="font-mono tabular-nums text-[9px] text-[#848E9C]">
                        {cell.trades}x
                      </span>
                    </span>
                  )}
                </div>

                {hasTrades ? (
                  <p
                    className={`font-mono tabular-nums truncate text-[10px] font-bold ${
                      isProfit ? 'text-[#00C087]' : isLoss ? 'text-[#F6465D]' : 'text-[#EAECEF]'
                    }`}
                  >
                    {privacyMode ? '••••' : formatCompactCellUsd(cell.pnl)}
                  </p>
                ) : (
                  <span className="text-[9px] text-[#2B3139]">—</span>
                )}
              </>
            );

            if (hasTrades) {
              return (
                <button
                  key={cell.dateKey}
                  type="button"
                  onClick={() =>
                    setSelectedDateKey((cur) => (cur === cell.dateKey ? null : cell.dateKey))
                  }
                  title={`Tanggal ${cell.day} (${modeMeta.badge}): ${
                    privacyMode ? 'Tersembunyi' : formatUsd(cell.pnl, true)
                  } · ${cell.trades} transaksi (klik untuk detail)`}
                  className={cellClass}
                >
                  {cellInner}
                </button>
              );
            }

            return (
              <div
                key={cell.dateKey}
                title={`Tanggal ${cell.day}: Belum ada transaksi ${modeMeta.badge}`}
                className={cellClass}
              >
                {cellInner}
              </div>
            );
          })}
        </div>

        {/* Selected Day Breakdown (Mobile-Friendly Detail Drawer) */}
        {selectedCell && (
          <div className="mt-3 rounded-xl border border-[#2B3139] bg-[#0B0E11] p-3">
            <div className="mb-2 flex items-center justify-between gap-2 border-b border-[#2B3139] pb-2">
              <div className="min-w-0">
                <p className="text-xs font-bold text-[#EAECEF]">
                  Rincian {selectedCell.day} {MONTH_NAMES_ID[viewMonth]} {viewYear} ({modeMeta.badge})
                </p>
                <p className="font-mono tabular-nums text-[11px] text-[#848E9C]">
                  {selectedCell.trades} transaksi · Net{' '}
                  <span
                    className={
                      selectedCell.pnl >= 0 ? 'font-bold text-[#00C087]' : 'font-bold text-[#F6465D]'
                    }
                  >
                    {maskUsd(selectedCell.pnl, true)}
                  </span>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedDateKey(null)}
                aria-label="Tutup rincian tanggal"
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-[#2B3139] bg-[#161A1E] text-[#848E9C] hover:text-[#EAECEF]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>

            <div className="space-y-1.5">
              {selectedCell.items.map((item) => (
                <div
                  key={item.id}
                  className="flex items-center justify-between gap-2 rounded-lg border border-white/[0.05] bg-[#14181E] px-2.5 py-1.5 text-xs"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`shrink-0 rounded px-1.5 py-0.5 text-[9px] font-bold ${
                          item.market === 'FUTURES'
                            ? 'bg-[#F0B90B]/15 text-[#F0B90B]'
                            : 'bg-[#38BDF8]/15 text-[#38BDF8]'
                        }`}
                      >
                        {item.market}
                      </span>
                      <span className="truncate font-semibold text-[#EAECEF]">{item.label}</span>
                    </div>
                    <p className="mt-0.5 truncate text-[10px] text-[#848E9C]">{item.detail}</p>
                  </div>
                  <span
                    className={`font-mono tabular-nums shrink-0 text-xs font-bold ${
                      item.pnl >= 0 ? 'text-[#00C087]' : 'text-[#F6465D]'
                    }`}
                  >
                    {maskUsd(item.pnl, true)}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Helpful Footer Legend / Empty Hint */}
        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#848E9C]">
          {calendarData.totalTrades === 0 ? (
            <span>{modeMeta.emptyHint}</span>
          ) : (
            <span>Ketuk tanggal berisi transaksi untuk melihat rincian koin.</span>
          )}
          {calendarMode === 'ALL' && (
            <span className="inline-flex items-center gap-2.5 text-[10px]">
              <span className="inline-flex items-center gap-1">
                <span className="h-2 w-2 rounded-full bg-[#F0B90B]" /> Futures
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-2 w-2 rounded-full bg-[#38BDF8]" /> Spot
              </span>
            </span>
          )}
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
