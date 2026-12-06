import { useMemo, useState } from 'react';
import {
  BookOpen,
  BrainCircuit,
  CandlestickChart,
  CheckCircle2,
  Download,
  Lock,
  Pencil,
  Play,
  Send,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react';
import type { SetupStatus, SpotSetup, TradeSetup } from '../../types';
import { sendTelegramHtmlMessage } from '../../services/adapters/telegramAdapter';
import { useAppStore } from '../../store/useAppStore';
import { usePortfolioStore } from '../../store/usePortfolioStore';
import { useSettingsStore } from '../../store/useSettingsStore';
import { useTradingStore } from '../../store/useTradingStore';
import { exportTradingJournalCsv } from '../../utils/csvExport';
import { formatDateTime, formatPercent, formatPrice, formatUsd } from '../../utils/format';
import { computeFuturesOutcomePnl } from '../../utils/riskCalc';
import { formatFuturesSetupTelegram, formatSpotSetupTelegram } from '../../utils/telegramFormatters';
import { ConfirmModal } from '../ui/ConfirmModal';
import { CoinLogo } from '../ui/CoinLogo';

const STATUS_OPTIONS: SetupStatus[] = ['Waiting', 'Running', 'Hit TP', 'Breakeven', 'Hit SL'];
const SPOT_STATUS_OPTIONS: SetupStatus[] = ['Waiting', 'Running', 'Hit TP', 'Hit SL'];
type JournalStatusFilter = 'ALL' | 'RUNNING' | 'WAITING' | 'CLOSED';

const STATUS_SORT_ORDER: Record<SetupStatus, number> = {
  Running: 0,
  Waiting: 1,
  'Hit TP': 2,
  Breakeven: 3,
  'Hit SL': 4,
};

function isClosedStatus(status: SetupStatus): boolean {
  return status === 'Hit TP' || status === 'Breakeven' || status === 'Hit SL';
}

function matchesStatusFilter(status: SetupStatus, filter: JournalStatusFilter): boolean {
  if (filter === 'ALL') return true;
  if (filter === 'RUNNING') return status === 'Running';
  if (filter === 'WAITING') return status === 'Waiting';
  return isClosedStatus(status);
}

function getFuturesLiveTriggerBadge(
  item: TradeSetup,
  livePrice: number | undefined,
): { label: string; className: string } | null {
  if (!livePrice || livePrice <= 0) return null;
  const isLong = item.direction === 'LONG';
  const entry1 = item.entries[0]?.price ?? item.avgEntry;
  const tp1 = item.takeProfits[0]?.price ?? 0;
  const tp2 = item.takeProfits[1]?.price ?? 0;
  const tp3 = item.takeProfits[2]?.price ?? 0;

  if (item.status === 'Waiting') {
    const slHit = isLong ? livePrice <= item.stopLoss : livePrice >= item.stopLoss;
    if (slHit) {
      return {
        label: '⚠️ Tembus SL (Batal Entry)',
        className: 'bg-[#F6465D]/15 text-[#F6465D]',
      };
    }
    const inEntryZone = isLong ? livePrice <= entry1 * 1.003 : livePrice >= entry1 * 0.997;
    if (inEntryZone) {
      return {
        label: '🎯 Masuk Zona Entry',
        className: 'bg-[#38BDF8]/15 text-[#38BDF8]',
      };
    }
    return null;
  }

  if (item.status === 'Running') {
    const slHit = isLong ? livePrice <= item.stopLoss : livePrice >= item.stopLoss;
    if (slHit) {
      return { label: '🚨 Sentuh SL', className: 'bg-[#F6465D]/20 text-[#F6465D]' };
    }
    if (tp3 > 0 && (isLong ? livePrice >= tp3 : livePrice <= tp3)) {
      return { label: '🔔 Sentuh TP3', className: 'bg-[#00C087]/20 text-[#00C087]' };
    }
    if (tp2 > 0 && (isLong ? livePrice >= tp2 : livePrice <= tp2)) {
      return { label: '🔔 Sentuh TP2', className: 'bg-[#00C087]/20 text-[#00C087]' };
    }
    if (tp1 > 0 && (isLong ? livePrice >= tp1 : livePrice <= tp1)) {
      return { label: '🔔 Sentuh TP1', className: 'bg-[#00C087]/15 text-[#00C087]' };
    }
  }
  return null;
}

function getSpotLiveTriggerBadge(
  item: SpotSetup,
  livePrice: number | undefined,
): { label: string; className: string } | null {
  if (!livePrice || livePrice <= 0) return null;
  if (item.status !== 'Waiting' && item.status !== 'Running') return null;

  if (item.tp2 > 0 && livePrice >= item.tp2) {
    return { label: '🔔 Sentuh TP2 (BEP)', className: 'bg-[#00C087]/20 text-[#00C087]' };
  }
  if (item.tp1 > 0 && livePrice >= item.tp1) {
    return { label: '🔔 Sentuh TP1', className: 'bg-[#00C087]/15 text-[#00C087]' };
  }
  const hitLayer = [...item.layers]
    .reverse()
    .find((l) => l.price > 0 && livePrice <= l.price * 1.005);
  if (hitLayer) {
    return {
      label: `🎯 Zona Beli L${hitLayer.layer}`,
      className: 'bg-[#38BDF8]/15 text-[#38BDF8]',
    };
  }
  return null;
}

export function ActiveSetupJournal() {
  const futuresSetups = useTradingStore((s) => s.futuresSetups);
  const spotSetups = useTradingStore((s) => s.spotSetups);
  const updateFuturesSetupStatus = useTradingStore((s) => s.updateFuturesSetupStatus);
  const deleteFuturesSetup = useTradingStore((s) => s.deleteFuturesSetup);
  const updateSpotSetupStatus = useTradingStore((s) => s.updateSpotSetupStatus);
  const deleteSpotSetup = useTradingStore((s) => s.deleteSpotSetup);

  const coinsMap = useAppStore((s) => s.coinsMap);
  const openAnalysis = useAppStore((s) => s.openAnalysis);
  const openSetupForCoin = useAppStore((s) => s.openSetupForCoin);
  const pushToast = useAppStore((s) => s.pushToast);
  const openSettingsModal = useAppStore((s) => s.openSettingsModal);

  const upsertFuturesActivityLog = usePortfolioStore((s) => s.upsertFuturesActivityLog);
  const removeFuturesActivityLogBySetupId = usePortfolioStore(
    (s) => s.removeFuturesActivityLogBySetupId,
  );
  const buyOrDcaSpot = usePortfolioStore((s) => s.buyOrDcaSpot);
  const activityLogs = usePortfolioStore((s) => s.activityLogs);
  const telegramConfig = useSettingsStore((s) => s.telegramConfig);

  const [journalTab, setJournalTab] = useState<'FUTURES' | 'SPOT'>('FUTURES');
  const [statusFilter, setStatusFilter] = useState<JournalStatusFilter>('ALL');
  const [customPnlId, setCustomPnlId] = useState<string | null>(null);
  const [customPnlInput, setCustomPnlInput] = useState<string>('');
  const [editingClosedId, setEditingClosedId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<{
    type: 'FUTURES' | 'SPOT';
    id: string;
    label: string;
  } | null>(null);

  const activeTabList = journalTab === 'FUTURES' ? futuresSetups : spotSetups;

  const statusCounts = useMemo(() => {
    let running = 0;
    let waiting = 0;
    let closed = 0;
    for (const s of activeTabList) {
      if (s.status === 'Running') running += 1;
      else if (s.status === 'Waiting') waiting += 1;
      else closed += 1;
    }
    return {
      all: activeTabList.length,
      running,
      waiting,
      closed,
    };
  }, [activeTabList]);

  const filteredFutures = useMemo(() => {
    return futuresSetups
      .filter((s) => matchesStatusFilter(s.status, statusFilter))
      .sort(
        (a, b) =>
          STATUS_SORT_ORDER[a.status] - STATUS_SORT_ORDER[b.status] ||
          (b.updatedAt || b.createdAt) - (a.updatedAt || a.createdAt),
      );
  }, [futuresSetups, statusFilter]);

  const filteredSpots = useMemo(() => {
    return spotSetups
      .filter((s) => matchesStatusFilter(s.status, statusFilter))
      .sort(
        (a, b) =>
          STATUS_SORT_ORDER[a.status] - STATUS_SORT_ORDER[b.status] ||
          (b.updatedAt || b.createdAt) - (a.updatedAt || a.createdAt),
      );
  }, [spotSetups, statusFilter]);

  // Upgraded Summary Statistics + Strategy Optimizer (True Win vs Breakeven vs Loss, Payoff Ratio, Avg SL%, Leak Detector)
  const stats = useMemo(() => {
    const closed = futuresSetups.filter((s) => isClosedStatus(s.status));
    const beps = closed.filter(
      (s) => s.status === 'Breakeven' || (s.realizedPnlUsdt ?? 0) === 0,
    );
    const wins = closed.filter(
      (s) => s.status !== 'Breakeven' && (s.realizedPnlUsdt ?? 0) > 0,
    );
    const losses = closed.filter(
      (s) => s.status !== 'Breakeven' && (s.realizedPnlUsdt ?? 0) < 0,
    );

    const winRate = closed.length > 0 ? (wins.length / closed.length) * 100 : 0;
    const decidedCount = wins.length + losses.length;
    const decidedWinRate = decidedCount > 0 ? (wins.length / decidedCount) * 100 : 0;
    const nonLossRate = closed.length > 0 ? ((wins.length + beps.length) / closed.length) * 100 : 0;
    const activeRiskUsdt = futuresSetups
      .filter((s) => s.status === 'Waiting' || s.status === 'Running')
      .reduce((acc, s) => acc + s.riskAmountUsdt, 0);

    const grossProfit = wins.reduce((acc, s) => acc + (s.realizedPnlUsdt ?? 0), 0);
    const grossLoss = Math.abs(losses.reduce((acc, s) => acc + (s.realizedPnlUsdt ?? 0), 0));
    const profitFactor = grossLoss > 0 ? grossProfit / grossLoss : grossProfit > 0 ? 3.5 : 0;
    const totalRealizedPnl = closed.reduce((acc, s) => acc + (s.realizedPnlUsdt ?? 0), 0);

    const avgWinUsdt = wins.length > 0 ? grossProfit / wins.length : 0;
    const avgLossUsdt = losses.length > 0 ? grossLoss / losses.length : 0;
    const payoffRatio = avgLossUsdt > 0 ? avgWinUsdt / avgLossUsdt : avgWinUsdt > 0 ? 3.0 : 0;

    const avgSlPct =
      closed.length > 0
        ? closed.reduce((acc, s) => {
            const pct = s.avgEntry > 0 ? (Math.abs(s.avgEntry - s.stopLoss) / s.avgEntry) * 100 : 0;
            return acc + pct;
          }, 0) / closed.length
        : 0;

    const tightSlLosses = losses.filter((s) => {
      const pct = s.avgEntry > 0 ? (Math.abs(s.avgEntry - s.stopLoss) / s.avgEntry) * 100 : 0;
      const isMajor = s.symbol === 'BTCUSDT' || s.symbol === 'ETHUSDT';
      return pct < (isMajor ? 1.3 : 1.7);
    }).length;

    const totalR = closed.reduce((acc, s) => {
      const r = s.riskAmountUsdt > 0 ? (s.realizedPnlUsdt ?? 0) / s.riskAmountUsdt : 0;
      return acc + r;
    }, 0);
    const expectancyR = closed.length > 0 ? totalR / closed.length : 0;

    const longs = closed.filter((s) => s.direction === 'LONG');
    const shorts = closed.filter((s) => s.direction === 'SHORT');
    const longWr =
      longs.length > 0
        ? (longs.filter((s) => (s.realizedPnlUsdt ?? 0) > 0).length / longs.length) * 100
        : 0;
    const shortWr =
      shorts.length > 0
        ? (shorts.filter((s) => (s.realizedPnlUsdt ?? 0) > 0).length / shorts.length) * 100
        : 0;
    const longPnl = longs.reduce((acc, s) => acc + (s.realizedPnlUsdt ?? 0), 0);
    const shortPnl = shorts.reduce((acc, s) => acc + (s.realizedPnlUsdt ?? 0), 0);
    const counterTrendLosses = closed.filter(
      (s) => !s.btcBetaAligned && (s.realizedPnlUsdt ?? 0) < 0,
    ).length;

    // Detect correlated same-direction clustering (>=3 active setups now OR >=3 opened within 30m historically)
    const activeLongCount = futuresSetups.filter(
      (s) => (s.status === 'Waiting' || s.status === 'Running') && s.direction === 'LONG',
    ).length;
    const activeShortCount = futuresSetups.filter(
      (s) => (s.status === 'Waiting' || s.status === 'Running') && s.direction === 'SHORT',
    ).length;
    let correlatedClusters = activeLongCount >= 3 || activeShortCount >= 3 ? 1 : 0;
    if (correlatedClusters === 0) {
      for (const dir of ['LONG', 'SHORT'] as const) {
        const dirTimes = futuresSetups
          .filter((s) => s.direction === dir)
          .map((s) => s.createdAt)
          .sort((a, b) => a - b);
        for (let i = 0; i <= dirTimes.length - 3; i++) {
          if (dirTimes[i + 2] - dirTimes[i] <= 30 * 60 * 1000) {
            correlatedClusters += 1;
            break;
          }
        }
      }
    }

    // Best Timeframe & Source breakdown
    const tfPerfMap = new Map<string, { trades: number; wins: number; pnl: number }>();
    for (const s of closed) {
      const tfKey = s.timeframe.toUpperCase();
      const cur = tfPerfMap.get(tfKey) ?? { trades: 0, wins: 0, pnl: 0 };
      cur.trades += 1;
      if ((s.realizedPnlUsdt ?? 0) > 0) cur.wins += 1;
      cur.pnl += s.realizedPnlUsdt ?? 0;
      tfPerfMap.set(tfKey, cur);
    }
    const bestTfEntry = Array.from(tfPerfMap.entries())
      .filter(([, v]) => v.trades >= 2)
      .sort((a, b) => b[1].pnl - a[1].pnl)[0];

    const leaks: string[] = [];
    if (closed.length >= 2) {
      if (tightSlLosses >= 2) {
        leaks.push(
          `${tightSlLosses}x kena SL sempit (<1.7% di altcoin) — pakai TF 4H & SL Anti-Wick 1.85× ATR agar tidak gampang tersapu ekor candle.`,
        );
      }
      if (beps.length >= 2) {
        leaks.push(
          `${beps.length}x close Breakeven ($0) — ambil profit 40% dulu di TP1 (≥1.5R) sebelum geser SL ke BEP supaya tetap cetak +0.6R.`,
        );
      }
      if (correlatedClusters > 0) {
        leaks.push(
          `Terdeteksi buka ≥3 posisi searah bersamaan — batasi maksimal 2 posisi searah agar tidak kena SL serentak saat BTC mantul.`,
        );
      }
      if (counterTrendLosses > 0) {
        leaks.push(
          `${counterTrendLosses}x rugi pada setup melawan tren BTC — wajib searah tren HTF BTC.`,
        );
      }
    } else if (correlatedClusters > 0) {
      leaks.push(
        `Sedang aktif ≥3 posisi searah bersamaan — kurangi eksposur atau jaga maksimal 2 posisi searah agar aman dari korelasi BTC.`,
      );
    }

    let recommendation =
      'Catat minimal 3–5 trade selesai agar Strategy Optimizer memetakan pola edge & kebocoran PnL Anda.';
    if (closed.length >= 2) {
      if (leaks.length > 0) {
        recommendation = leaks[0];
      } else if (expectancyR < 0) {
        recommendation = `Expectancy ${expectancyR.toFixed(2)}R (negatif). Seleksi ketat hanya Grade A / A+ (PF ≥ 1.40, OOS ROBUST) & minimal TP1 ≥ 1.5R.`;
      } else if (longWr > shortWr + 15) {
        recommendation = `Edge LONG (${longWr.toFixed(0)}% WR, ${formatUsd(longPnl, true)}) unggul atas SHORT (${shortWr.toFixed(0)}% WR). Fokus risiko utama di LONG searah HTF.`;
      } else if (shortWr > longWr + 15) {
        recommendation = `Eksekusi SHORT (${shortWr.toFixed(0)}% WR, ${formatUsd(shortPnl, true)}) lebih tajam. Perketat konfirmasi sebelum masuk LONG.`;
      } else {
        recommendation = `Konsistensi solid (PF ${profitFactor.toFixed(2)} · Payoff ${payoffRatio.toFixed(1)}x · Expectancy ${expectancyR >= 0 ? '+' : ''}${expectancyR.toFixed(2)}R). Pertahankan TP1 40%+BE & disiplin risiko.`;
      }
    }

    return {
      totalCount: futuresSetups.length + spotSetups.length,
      winCount: wins.length,
      bepCount: beps.length,
      lossCount: losses.length,
      winRate,
      decidedWinRate,
      nonLossRate,
      profitFactor,
      payoffRatio,
      avgSlPct,
      expectancyR,
      totalRealizedPnl,
      activeRiskUsdt,
      longWr,
      shortWr,
      longPnl,
      shortPnl,
      bestTfSummary: bestTfEntry
        ? `${bestTfEntry[0]} (${Math.round((bestTfEntry[1].wins / bestTfEntry[1].trades) * 100)}% WR · ${formatUsd(bestTfEntry[1].pnl, true)})`
        : null,
      leaks,
      recommendation,
    };
  }, [futuresSetups, spotSetups]);

  const closeFuturesWithOutcome = (
    setup: TradeSetup,
    nextStatus: SetupStatus,
    customPnlUsdt?: number,
    outcomeLabel?: string,
    allowLockedOverride = false,
  ) => {
    const prev = setup.status;
    const prevClosed = isClosedStatus(prev);
    const nextClosed = isClosedStatus(nextStatus);

    // Status-lock idempotency guard: prevent accidental duplicate triggers on already-closed setups
    if (prevClosed && !allowLockedOverride) {
      pushToast(
        `Status ${setup.baseAsset} Terkunci`,
        'Klik tombol "Koreksi Hasil" terlebih dahulu untuk mengubah hasil trade tanpa menduplikasi log.',
        'info',
      );
      return;
    }

    // Normalize explicit Breakeven status whenever realized PnL === 0
    const effectiveStatus: SetupStatus =
      nextClosed && customPnlUsdt === 0 ? 'Breakeven' : nextStatus;

    updateFuturesSetupStatus(setup.id, effectiveStatus, customPnlUsdt);

    if (effectiveStatus === 'Waiting' || effectiveStatus === 'Running') {
      removeFuturesActivityLogBySetupId(setup.id);
      pushToast(
        `${setup.baseAsset} Dibuka Kembali (${effectiveStatus})`,
        'Log hasil penutupan sebelumnya dibersihkan agar tidak terjadi duplikasi.',
        'info',
      );
    } else if (isClosedStatus(effectiveStatus)) {
      const pnl =
        effectiveStatus === 'Breakeven'
          ? 0
          : customPnlUsdt !== undefined
            ? customPnlUsdt
            : effectiveStatus === 'Hit TP'
              ? computeFuturesOutcomePnl(setup, 'BLENDED_TP')
              : computeFuturesOutcomePnl(setup, 'SL');

      const action =
        effectiveStatus === 'Hit TP'
          ? 'FUTURES_HIT_TP'
          : effectiveStatus === 'Breakeven'
            ? 'FUTURES_BREAKEVEN'
            : 'FUTURES_HIT_SL';
      const exitRefPrice =
        effectiveStatus === 'Hit TP'
          ? setup.takeProfits[1]?.price
          : effectiveStatus === 'Breakeven'
            ? setup.avgEntry
            : setup.stopLoss;
      const finalLabel = outcomeLabel ?? effectiveStatus;
      const signedPnlNote = pnl >= 0 ? `+${formatUsd(pnl)}` : formatUsd(pnl);

      // Idempotent upsert: strictly 1 LOG_FUTURES entry per setupId (never duplicates!)
      upsertFuturesActivityLog(setup.id, {
        setupId: setup.id,
        category: 'FUTURES',
        action,
        symbol: setup.symbol,
        baseAsset: setup.baseAsset,
        price: exitRefPrice,
        amountUsdt: setup.positionSizeUsdt,
        pnlUsdt: pnl,
        note: `Futures ${setup.direction} ${setup.symbol} ${finalLabel} (${signedPnlNote})`,
        timestamp: Date.now(),
      });

      pushToast(
        prevClosed
          ? `Hasil ${setup.baseAsset} Dikoreksi (${finalLabel})`
          : `${setup.baseAsset} ditutup (${finalLabel})`,
        prevClosed
          ? `Log tunggal diperbarui ke ${formatUsd(pnl, true)} (anti-duplikat aktif).`
          : `Hasil PnL ${formatUsd(pnl, true)} tercatat otomatis di Rekap Historis.`,
        pnl > 0 ? 'success' : pnl === 0 ? 'info' : 'warning',
      );
    }

    setCustomPnlId(null);
    setCustomPnlInput('');
    setEditingClosedId(null);
  };

  const handleSendTelegram = async (item: TradeSetup | SpotSetup, type: 'FUTURES' | 'SPOT') => {
    if (!telegramConfig.botToken || !telegramConfig.chatId) {
      pushToast('Telegram Belum Diatur', 'Isi Bot Token & Chat ID di Settings & Backup.', 'warning');
      openSettingsModal();
      return;
    }
    const html =
      type === 'FUTURES'
        ? formatFuturesSetupTelegram(item as TradeSetup)
        : formatSpotSetupTelegram(item as SpotSetup);
    const res = await sendTelegramHtmlMessage(telegramConfig, html);
    pushToast(
      res.ok ? 'Terkirim ke Telegram' : 'Gagal Kirim Telegram',
      res.message,
      res.ok ? 'success' : 'error',
    );
  };

  const confirmDelete = () => {
    if (!deleteTarget) return;
    if (deleteTarget.type === 'FUTURES') {
      deleteFuturesSetup(deleteTarget.id);
    } else {
      deleteSpotSetup(deleteTarget.id);
    }
    pushToast('Setup Dihapus', `${deleteTarget.label} dihapus dari jurnal.`, 'info');
    setDeleteTarget(null);
  };

  const handleExportCsv = () => {
    const count = exportTradingJournalCsv({ futuresSetups, spotSetups, activityLogs });
    pushToast(
      'CSV Jurnal Berhasil Diunduh',
      `${count} baris data Futures, Spot DCA, & Riwayat siap dibuka di Excel.`,
      'success',
    );
  };

  return (
    <section aria-label="Active Setup Tracker dan Mini Journal" className="space-y-4">
      {/* KPI + AI Strategy Optimizer */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 xl:col-span-6">
          <div className="cp-card p-3.5">
            <span className="text-[11px] text-[#848E9C]">Total Setup</span>
            <p className="font-mono tabular-nums mt-1 text-xl font-bold text-[#EAECEF]">
              {stats.totalCount}
            </p>
            <span className="font-mono tabular-nums text-[10px] text-[#5E6673]">
              {stats.winCount}W · {stats.bepCount}BE · {stats.lossCount}L
            </span>
          </div>
          <div className="cp-card p-3.5">
            <span className="text-[11px] text-[#848E9C]">Win Rate Murni</span>
            <p className="font-mono tabular-nums mt-1 text-xl font-bold text-[#00C087]">
              {stats.winRate.toFixed(1)}%
            </p>
            <span
              title="W/(W+L) mengabaikan Breakeven; Win Rate Murni = W/(W+BE+L)"
              className="font-mono tabular-nums text-[10px] text-[#5E6673]"
            >
              PF {stats.profitFactor.toFixed(2)} · Excl.BE {stats.decidedWinRate.toFixed(0)}%
            </span>
          </div>
          <div className="cp-card p-3.5">
            <span className="text-[11px] text-[#848E9C]">Expectancy</span>
            <p
              className={`font-mono tabular-nums mt-1 text-xl font-bold ${
                stats.expectancyR >= 0 ? 'text-[#00C087]' : 'text-[#F6465D]'
              }`}
            >
              {stats.expectancyR >= 0 ? '+' : ''}
              {stats.expectancyR.toFixed(2)}R
            </p>
            <span className="font-mono tabular-nums text-[10px] text-[#5E6673]">
              Net {formatUsd(stats.totalRealizedPnl, true)} · SL Ø{stats.avgSlPct.toFixed(1)}%
            </span>
          </div>
          <div className="cp-card p-3.5">
            <span className="text-[11px] text-[#848E9C]">Active Risk</span>
            <p className="font-mono tabular-nums mt-1 text-xl font-bold text-[#F0B90B]">
              {formatUsd(stats.activeRiskUsdt)}
            </p>
            <span className="text-[10px] text-[#5E6673]">Waiting + Running</span>
          </div>
        </div>

        <div className="cp-card p-4 xl:col-span-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <BrainCircuit className="h-4 w-4 text-[#F0B90B]" />
              <h3 className="text-sm font-semibold text-[#EAECEF]">AI Strategy Optimizer</h3>
            </div>
            <div className="flex flex-wrap items-center gap-3 text-xs">
              {stats.bestTfSummary && (
                <span className="font-mono tabular-nums rounded bg-[#0B0E11] px-2 py-0.5 text-[11px] text-[#38BDF8]">
                  Top TF: {stats.bestTfSummary}
                </span>
              )}
              <span className="font-mono tabular-nums text-[#00C087]">
                LONG: {stats.longWr.toFixed(0)}% ({formatUsd(stats.longPnl, true)})
              </span>
              <span className="font-mono tabular-nums text-[#F6465D]">
                SHORT: {stats.shortWr.toFixed(0)}% ({formatUsd(stats.shortPnl, true)})
              </span>
            </div>
          </div>
          {stats.leaks.length > 0 ? (
            <ul className="mt-2 list-disc space-y-1 pl-4 text-xs leading-relaxed text-[#EAECEF]/90">
              {stats.leaks.slice(0, 3).map((leak) => (
                <li key={leak}>{leak}</li>
              ))}
            </ul>
          ) : (
            <p className="mt-2 text-xs leading-relaxed text-[#848E9C]">{stats.recommendation}</p>
          )}
        </div>
      </div>

      {/* Journal List */}
      <div className="cp-card p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <BookOpen className="h-4 w-4 text-[#F0B90B]" />
            <h2 className="text-sm font-semibold text-[#EAECEF]">
              Active Setup Tracker &amp; Mini Journal
            </h2>
            <span
              title="Whale Setup Guard aktif otomatis (Live 2m + Cloud 24/7): memberi alert Toast & Telegram jika Whale Futures Hyperliquid Open, Close, Flip, atau Pangkas ≥60% posisi pada koin yang sama dengan setup aktif Anda."
              className="inline-flex items-center gap-1 rounded-full border border-[#38BDF8]/35 bg-[#38BDF8]/10 px-2 py-0.5 text-[10px] font-semibold text-[#38BDF8]"
            >
              <span>🛡️ Whale Guard Aktif (Open/Close/Flip)</span>
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleExportCsv}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-[#2B3139] bg-[#0B0E11] px-3 text-xs font-semibold text-[#EAECEF] transition hover:border-[#F0B90B]/60 hover:text-[#F0B90B]"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Export CSV</span>
            </button>

            <div className="grid grid-cols-2 gap-1 rounded-xl border border-[#2B3139] bg-[#0B0E11] p-1">
              <button
                type="button"
                onClick={() => setJournalTab('FUTURES')}
                className={`min-h-[36px] rounded-lg px-3 text-xs font-semibold transition ${
                  journalTab === 'FUTURES' ? 'bg-[#F0B90B] text-[#0B0E11]' : 'text-[#848E9C]'
                }`}
              >
                Futures ({futuresSetups.length})
              </button>
              <button
                type="button"
                onClick={() => setJournalTab('SPOT')}
                className={`min-h-[36px] rounded-lg px-3 text-xs font-semibold transition ${
                  journalTab === 'SPOT' ? 'bg-[#F0B90B] text-[#0B0E11]' : 'text-[#848E9C]'
                }`}
              >
                Spot DCA ({spotSetups.length})
              </button>
            </div>
          </div>
        </div>

        {/* Status Filter Pills: Running / Waiting / Close (TP & SL) / Semua */}
        <div
          role="tablist"
          aria-label="Filter status setup"
          className="cp-scroll-x cp-scroll-x-sm-wrap mb-3 items-center gap-1.5 pb-0.5 sm:pb-0"
        >
          {(
            [
              {
                id: 'ALL',
                label: 'Semua',
                count: statusCounts.all,
                activeClass: 'border-[#F0B90B]/60 bg-[#F0B90B]/15 text-[#F0B90B]',
                dotClass: 'bg-[#EAECEF]',
              },
              {
                id: 'RUNNING',
                label: 'Running',
                count: statusCounts.running,
                activeClass: 'border-[#00C087]/60 bg-[#00C087]/15 text-[#00C087]',
                dotClass: 'bg-[#00C087]',
              },
              {
                id: 'WAITING',
                label: 'Waiting',
                count: statusCounts.waiting,
                activeClass: 'border-[#F0B90B]/60 bg-[#F0B90B]/15 text-[#F0B90B]',
                dotClass: 'bg-[#F0B90B]',
              },
              {
                id: 'CLOSED',
                label: 'Close (TP/BE/SL)',
                count: statusCounts.closed,
                activeClass: 'border-[#848E9C]/60 bg-[#1E2329] text-[#EAECEF]',
                dotClass: 'bg-[#848E9C]',
              },
            ] as const
          ).map((btn) => {
            const active = statusFilter === btn.id;
            return (
              <button
                key={btn.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setStatusFilter(btn.id)}
                className={`inline-flex min-h-[34px] shrink-0 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-semibold transition active:scale-95 ${
                  active
                    ? btn.activeClass
                    : 'border-white/[0.08] bg-[#0B0E11] text-[#8B949E] hover:border-white/20 hover:text-[#EAECEF]'
                }`}
              >
                <span className={`h-1.5 w-1.5 rounded-full ${btn.dotClass}`} />
                <span>{btn.label}</span>
                <span className="font-mono tabular-nums rounded bg-[#161A1E] px-1.5 py-0.5 text-[10px]">
                  {btn.count}
                </span>
              </button>
            );
          })}
        </div>

        {journalTab === 'FUTURES' ? (
          futuresSetups.length === 0 ? (
            <p className="py-6 text-center text-xs text-[#5E6673]">
              Belum ada setup Futures tersimpan.
            </p>
          ) : filteredFutures.length === 0 ? (
            <div className="flex flex-col items-center gap-2 py-6 text-center">
              <p className="text-xs text-[#5E6673]">
                Tidak ada setup Futures pada filter status ini.
              </p>
              <button
                type="button"
                onClick={() => setStatusFilter('ALL')}
                className="rounded-lg border border-[#2B3139] bg-[#0B0E11] px-3 py-1.5 text-xs font-semibold text-[#F0B90B] hover:border-[#F0B90B]/60"
              >
                Tampilkan Semua ({futuresSetups.length})
              </button>
            </div>
          ) : (
            <div className="space-y-2.5">
              {filteredFutures.map((item) => {
                const livePrice = coinsMap[item.symbol]?.price;
                const isOpen = item.status === 'Waiting' || item.status === 'Running';
                const livePnlUsdt =
                  livePrice && item.positionQty > 0
                    ? item.direction === 'LONG'
                      ? (livePrice - item.avgEntry) * item.positionQty
                      : (item.avgEntry - livePrice) * item.positionQty
                    : null;
                const liveR =
                  livePnlUsdt !== null && item.riskAmountUsdt > 0
                    ? livePnlUsdt / item.riskAmountUsdt
                    : null;
                const distToEntryPct =
                  livePrice && item.avgEntry > 0
                    ? ((livePrice - item.avgEntry) / item.avgEntry) * 100
                    : null;
                const liveTrigger = getFuturesLiveTriggerBadge(item, livePrice);
                const tp1NetPnl = computeFuturesOutcomePnl(item, 'TP1');
                const tp2NetPnl = computeFuturesOutcomePnl(item, 'TP2');
                const tp3NetPnl = computeFuturesOutcomePnl(item, 'TP3');
                const blendedNetPnl = computeFuturesOutcomePnl(item, 'BLENDED_TP');
                const tp1BeNetPnl = computeFuturesOutcomePnl(item, 'TP1_BE');
                const slNetPnl = computeFuturesOutcomePnl(item, 'SL');
                const baseRisk = Math.max(item.riskAmountUsdt, 1e-8);

                return (
                  <div
                    key={item.id}
                    className="flex flex-col gap-3 rounded-xl border border-[#2B3139] bg-[#0B0E11] p-3.5 lg:flex-row lg:items-center lg:justify-between"
                  >
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <CoinLogo symbol={item.baseAsset} size={22} />
                        <span className="text-sm font-bold text-[#EAECEF]">
                          {item.baseAsset}/USDT
                        </span>
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                            item.direction === 'LONG'
                              ? 'bg-[#00C087]/15 text-[#00C087]'
                              : 'bg-[#F6465D]/15 text-[#F6465D]'
                          }`}
                        >
                          {item.direction} {item.leverage}x
                        </span>
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                            item.status === 'Running'
                              ? 'bg-[#00C087]/15 text-[#00C087]'
                              : item.status === 'Waiting'
                                ? 'bg-[#F0B90B]/15 text-[#F0B90B]'
                                : item.status === 'Hit TP'
                                  ? 'bg-[#00C087]/10 text-[#00C087]'
                                  : item.status === 'Breakeven'
                                    ? 'bg-[#F0B90B]/15 text-[#F0B90B]'
                                    : 'bg-[#F6465D]/10 text-[#F6465D]'
                          }`}
                        >
                          {item.status}
                        </span>
                        <span className="rounded bg-[#1E2329] px-1.5 py-0.5 text-[10px] text-[#848E9C]">
                          {item.timeframe.toUpperCase()} · {item.source}
                        </span>
                        {livePrice && isOpen && (
                          <span className="font-mono tabular-nums rounded bg-[#161A1E] px-1.5 py-0.5 text-[10px] text-[#EAECEF]">
                            Live {formatPrice(livePrice)}
                          </span>
                        )}
                        {item.status === 'Running' && livePnlUsdt !== null && liveR !== null && (
                          <span
                            className={`font-mono tabular-nums rounded px-1.5 py-0.5 text-[10px] font-bold ${
                              livePnlUsdt >= 0
                                ? 'bg-[#00C087]/15 text-[#00C087]'
                                : 'bg-[#F6465D]/15 text-[#F6465D]'
                            }`}
                          >
                            Unrealized {formatUsd(livePnlUsdt, true)} ({liveR >= 0 ? '+' : ''}
                            {liveR.toFixed(2)}R)
                          </span>
                        )}
                        {item.status === 'Waiting' && distToEntryPct !== null && (
                          <span className="font-mono tabular-nums rounded bg-[#F0B90B]/15 px-1.5 py-0.5 text-[10px] font-semibold text-[#F0B90B]">
                            Jarak Entry {formatPercent(distToEntryPct, 1)}
                          </span>
                        )}
                        {liveTrigger && (
                          <span
                            className={`font-mono tabular-nums rounded px-1.5 py-0.5 text-[10px] font-bold ${liveTrigger.className}`}
                          >
                            {liveTrigger.label}
                          </span>
                        )}
                        <span className="font-mono tabular-nums text-[10px] text-[#5E6673]">
                          {formatDateTime(item.createdAt)}
                        </span>
                      </div>

                      <div className="font-mono tabular-nums flex flex-wrap gap-x-4 gap-y-1 text-xs">
                        <span className="text-[#EAECEF]">Entry: {formatPrice(item.avgEntry)}</span>
                        <span className="text-[#F6465D]">SL: {formatPrice(item.stopLoss)}</span>
                        <span className="text-[#00C087]">
                          TP2: {formatPrice(item.takeProfits[1]?.price ?? 0)} (1:
                          {item.rrTp2.toFixed(2)})
                        </span>
                        <span className="text-[#F0B90B]">
                          Risk: {formatUsd(item.riskAmountUsdt)}
                        </span>
                        {item.realizedPnlUsdt !== undefined && (
                          <span
                            className={
                              item.realizedPnlUsdt >= 0
                                ? 'font-bold text-[#00C087]'
                                : 'font-bold text-[#F6465D]'
                            }
                          >
                            Realized: {formatUsd(item.realizedPnlUsdt, true)}
                          </span>
                        )}
                      </div>

                      {/* Quick Waiting -> Running Button */}
                      {item.status === 'Waiting' && (
                        <div className="flex flex-wrap items-center gap-1.5 pt-1">
                          <button
                            type="button"
                            onClick={() => {
                              updateFuturesSetupStatus(item.id, 'Running');
                              pushToast(
                                `${item.baseAsset} Masuk Posisi (Running)`,
                                `Limit Entry @ ${formatPrice(item.avgEntry)} diaktifkan.`,
                                'info',
                              );
                            }}
                            className="inline-flex min-h-[30px] items-center gap-1 rounded-md border border-[#00C087]/50 bg-[#00C087]/12 px-2.5 text-[10px] font-bold text-[#00C087] transition hover:bg-[#00C087] hover:text-[#0B0E11]"
                          >
                            <Play className="h-3 w-3" />
                            Entry Terisi → Running
                          </button>
                        </div>
                      )}

                      {/* Quick Exact-Outcome Buttons when Running OR explicitly unlocked for Correction */}
                      {(item.status === 'Running' || editingClosedId === item.id) && (
                        <div className="space-y-1.5 pt-1">
                          {editingClosedId === item.id && (
                            <p className="text-[10px] font-medium text-[#F0B90B]">
                              Mode Koreksi Hasil (anti-duplikat: menimpa log lama untuk setup ini):
                            </p>
                          )}
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-[10px] text-[#848E9C]">
                              {editingClosedId === item.id ? 'Pilih hasil benar:' : 'Tutup cepat:'}
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                closeFuturesWithOutcome(
                                  item,
                                  'Hit TP',
                                  tp1NetPnl,
                                  'Hit TP1',
                                  editingClosedId === item.id,
                                )
                              }
                              className="font-mono tabular-nums min-h-[30px] rounded-md border border-[#00C087]/40 bg-[#00C087]/10 px-2 text-[10px] font-semibold text-[#00C087] hover:bg-[#00C087] hover:text-[#0B0E11]"
                            >
                              TP1 (+{(tp1NetPnl / baseRisk).toFixed(1)}R)
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                closeFuturesWithOutcome(
                                  item,
                                  'Hit TP',
                                  tp2NetPnl,
                                  'Hit TP2',
                                  editingClosedId === item.id,
                                )
                              }
                              className="font-mono tabular-nums min-h-[30px] rounded-md border border-[#00C087]/40 bg-[#00C087]/10 px-2 text-[10px] font-semibold text-[#00C087] hover:bg-[#00C087] hover:text-[#0B0E11]"
                            >
                              TP2 (+{(tp2NetPnl / baseRisk).toFixed(1)}R)
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                closeFuturesWithOutcome(
                                  item,
                                  'Hit TP',
                                  tp3NetPnl,
                                  'Hit TP3',
                                  editingClosedId === item.id,
                                )
                              }
                              className="font-mono tabular-nums min-h-[30px] rounded-md border border-[#00C087]/40 bg-[#00C087]/10 px-2 text-[10px] font-semibold text-[#00C087] hover:bg-[#00C087] hover:text-[#0B0E11]"
                            >
                              TP3 (+{(tp3NetPnl / baseRisk).toFixed(1)}R)
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                closeFuturesWithOutcome(
                                  item,
                                  'Hit TP',
                                  blendedNetPnl,
                                  'Split TP Blended',
                                  editingClosedId === item.id,
                                )
                              }
                              title="Tutup sesuai bobot split TP1/TP2/TP3"
                              className="font-mono tabular-nums min-h-[30px] rounded-md border border-[#00C087]/60 bg-[#00C087]/18 px-2 text-[10px] font-bold text-[#00C087] hover:bg-[#00C087] hover:text-[#0B0E11]"
                            >
                              Split TP (+{(blendedNetPnl / baseRisk).toFixed(1)}R)
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                closeFuturesWithOutcome(
                                  item,
                                  'Hit TP',
                                  tp1BeNetPnl,
                                  `TP1 ${item.takeProfits[0]?.allocationPercent ?? 40}%+BE`,
                                  editingClosedId === item.id,
                                )
                              }
                              title="Ambil profit sebagian di TP1 lalu sisa posisi kena Stop Loss Breakeven"
                              className="font-mono tabular-nums min-h-[30px] rounded-md border border-[#38BDF8]/50 bg-[#38BDF8]/12 px-2 text-[10px] font-semibold text-[#38BDF8] hover:bg-[#38BDF8] hover:text-[#0B0E11]"
                            >
                              TP1+BE ({tp1BeNetPnl >= 0 ? '+' : ''}
                              {(tp1BeNetPnl / baseRisk).toFixed(2)}R)
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                closeFuturesWithOutcome(
                                  item,
                                  'Breakeven',
                                  0,
                                  'Breakeven',
                                  editingClosedId === item.id,
                                )
                              }
                              className="font-mono tabular-nums min-h-[30px] rounded-md border border-[#F0B90B]/40 bg-[#F0B90B]/10 px-2 text-[10px] font-semibold text-[#F0B90B] hover:bg-[#F0B90B] hover:text-[#0B0E11]"
                            >
                              BE (0R)
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                closeFuturesWithOutcome(
                                  item,
                                  'Hit SL',
                                  slNetPnl,
                                  'Hit SL',
                                  editingClosedId === item.id,
                                )
                              }
                              className="font-mono tabular-nums min-h-[30px] rounded-md border border-[#F6465D]/40 bg-[#F6465D]/10 px-2 text-[10px] font-semibold text-[#F6465D] hover:bg-[#F6465D] hover:text-white"
                            >
                              SL ({formatUsd(slNetPnl)})
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                if (customPnlId === item.id) {
                                  setCustomPnlId(null);
                                } else {
                                  setCustomPnlId(item.id);
                                  setCustomPnlInput(
                                    item.realizedPnlUsdt !== undefined
                                      ? item.realizedPnlUsdt.toFixed(2)
                                      : livePnlUsdt !== null
                                        ? livePnlUsdt.toFixed(2)
                                        : '0',
                                  );
                                }
                              }}
                              className="min-h-[30px] rounded-md border border-[#F0B90B]/40 bg-[#F0B90B]/10 px-2 text-[10px] font-semibold text-[#F0B90B] hover:bg-[#F0B90B] hover:text-[#0B0E11]"
                            >
                              PnL Custom
                            </button>
                            {editingClosedId === item.id && (
                              <button
                                type="button"
                                onClick={() =>
                                  closeFuturesWithOutcome(item, 'Running', undefined, undefined, true)
                                }
                                className="min-h-[30px] rounded-md border border-[#2B3139] bg-[#161A1E] px-2 text-[10px] font-semibold text-[#EAECEF] hover:border-[#38BDF8]"
                              >
                                Buka ke Running
                              </button>
                            )}
                          </div>

                          {customPnlId === item.id && (
                            <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-[#F0B90B]/30 bg-[#161A1E] p-2">
                              <span className="text-[10px] text-[#848E9C]">PnL Bersih (USDT):</span>
                              <input
                                type="number"
                                step="any"
                                value={customPnlInput}
                                onChange={(e) => setCustomPnlInput(e.target.value)}
                                className="font-mono tabular-nums min-h-[32px] w-28 rounded-md border border-[#2B3139] bg-[#0B0E11] px-2 text-xs font-bold text-[#EAECEF]"
                              />
                              <button
                                type="button"
                                onClick={() => {
                                  const val = Number.parseFloat(customPnlInput);
                                  if (!Number.isFinite(val)) {
                                    pushToast('Nominal PnL Tidak Valid', 'Masukkan angka USDT.', 'error');
                                    return;
                                  }
                                  const rounded = Number(val.toFixed(2));
                                  const nextSt: SetupStatus =
                                    rounded > 0 ? 'Hit TP' : rounded < 0 ? 'Hit SL' : 'Breakeven';
                                  closeFuturesWithOutcome(
                                    item,
                                    nextSt,
                                    rounded,
                                    rounded === 0 ? 'Breakeven' : 'Manual Close',
                                    editingClosedId === item.id,
                                  );
                                }}
                                className="inline-flex min-h-[32px] items-center gap-1 rounded-md bg-[#F0B90B] px-2.5 text-[11px] font-bold text-[#0B0E11]"
                              >
                                <CheckCircle2 className="h-3.5 w-3.5" />
                                Simpan Hasil
                              </button>
                            </div>
                          )}
                        </div>
                      )}

                      {item.notes && <p className="text-[11px] text-[#848E9C]">{item.notes}</p>}
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      {isClosedStatus(item.status) ? (
                        <div className="flex items-center gap-1">
                          <span
                            title="Status terkunci untuk mencegah pencatatan ganda di LOG_FUTURES"
                            className="inline-flex min-h-[40px] items-center gap-1 rounded-lg border border-[#2B3139] bg-[#161A1E] px-2.5 text-xs font-semibold text-[#848E9C]"
                          >
                            <Lock className="h-3 w-3" />
                            {item.status}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              setEditingClosedId((cur) => (cur === item.id ? null : item.id))
                            }
                            title="Koreksi hasil trade ini (menimpa log tunggal tanpa duplikat)"
                            className={`inline-flex min-h-[40px] items-center gap-1 rounded-lg border px-2.5 text-[11px] font-semibold transition ${
                              editingClosedId === item.id
                                ? 'border-[#F0B90B] bg-[#F0B90B]/15 text-[#F0B90B]'
                                : 'border-[#2B3139] bg-[#161A1E] text-[#EAECEF] hover:border-[#F0B90B]/60 hover:text-[#F0B90B]'
                            }`}
                          >
                            <Pencil className="h-3 w-3" />
                            <span>{editingClosedId === item.id ? 'Batal' : 'Koreksi'}</span>
                          </button>
                        </div>
                      ) : (
                        <select
                          aria-label={`Status setup ${item.symbol}`}
                          value={item.status}
                          onChange={(e) =>
                            closeFuturesWithOutcome(item, e.target.value as SetupStatus)
                          }
                          className="min-h-[40px] rounded-lg border border-[#2B3139] bg-[#161A1E] px-2.5 text-xs font-semibold text-[#EAECEF]"
                        >
                          {STATUS_OPTIONS.map((st) => (
                            <option key={st} value={st}>
                              {st}
                            </option>
                          ))}
                        </select>
                      )}

                      <button
                        type="button"
                        onClick={() => openAnalysis(item.symbol)}
                        aria-label="Buka Chart"
                        title="Buka Chart Analisa"
                        className="flex h-10 w-10 items-center justify-center rounded-lg border border-[#2B3139] bg-[#161A1E] text-[#EAECEF] hover:border-[#F0B90B]/60 hover:text-[#F0B90B]"
                      >
                        <CandlestickChart className="h-4 w-4" />
                      </button>

                      <button
                        type="button"
                        onClick={() =>
                          openSetupForCoin(item.symbol, 'FUTURES', {
                            direction: item.direction,
                            timeframe: item.timeframe,
                            entryMode: item.entryMode,
                            entryPrice: item.entries[0]?.price ?? item.avgEntry,
                            entry2: item.entries[1]?.price,
                            entry3: item.entries[2]?.price,
                            stopLoss: item.stopLoss,
                            tp1: item.takeProfits[0]?.price,
                            tp2: item.takeProfits[1]?.price,
                            tp3: item.takeProfits[2]?.price,
                            notes: item.notes,
                          })
                        }
                        aria-label="Muat ke Kalkulator"
                        title="Muat ke Kalkulator"
                        className="flex h-10 w-10 items-center justify-center rounded-lg border border-[#2B3139] bg-[#161A1E] text-[#EAECEF] hover:border-[#00C087]/60 hover:text-[#00C087]"
                      >
                        <SlidersHorizontal className="h-4 w-4" />
                      </button>

                      <button
                        type="button"
                        onClick={() => void handleSendTelegram(item, 'FUTURES')}
                        aria-label="Kirim ke Telegram"
                        className="flex h-10 w-10 items-center justify-center rounded-lg border border-[#2B3139] bg-[#161A1E] text-[#F0B90B] hover:border-[#F0B90B]/60"
                      >
                        <Send className="h-4 w-4" />
                      </button>

                      <button
                        type="button"
                        onClick={() =>
                          setDeleteTarget({
                            type: 'FUTURES',
                            id: item.id,
                            label: `Futures ${item.direction} ${item.symbol}`,
                          })
                        }
                        aria-label="Hapus setup"
                        className="flex h-10 w-10 items-center justify-center rounded-lg border border-[#2B3139] bg-[#161A1E] text-[#848E9C] hover:border-[#F6465D]/60 hover:text-[#F6465D]"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )
        ) : spotSetups.length === 0 ? (
          <p className="py-6 text-center text-xs text-[#5E6673]">
            Belum ada setup Spot DCA tersimpan. Beralih ke mode Spot (DCA &amp; Moonbag) untuk membuat rencana.
          </p>
        ) : filteredSpots.length === 0 ? (
          <div className="flex flex-col items-center gap-2 py-6 text-center">
            <p className="text-xs text-[#5E6673]">
              Tidak ada setup Spot DCA pada filter status ini.
            </p>
            <button
              type="button"
              onClick={() => setStatusFilter('ALL')}
              className="rounded-lg border border-[#2B3139] bg-[#0B0E11] px-3 py-1.5 text-xs font-semibold text-[#F0B90B] hover:border-[#F0B90B]/60"
            >
              Tampilkan Semua ({spotSetups.length})
            </button>
          </div>
        ) : (
          <div className="space-y-2.5">
            {filteredSpots.map((item) => {
              const livePrice = coinsMap[item.symbol]?.price;
              const liveRoiPct =
                livePrice && item.projectedAvgEntry > 0
                  ? ((livePrice - item.projectedAvgEntry) / item.projectedAvgEntry) * 100
                  : null;
              const spotTrigger = getSpotLiveTriggerBadge(item, livePrice);
              return (
                <div
                  key={item.id}
                  className="flex flex-col gap-3 rounded-xl border border-[#2B3139] bg-[#0B0E11] p-3.5 lg:flex-row lg:items-center lg:justify-between"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <CoinLogo symbol={item.baseAsset} size={22} />
                      <span className="text-sm font-bold text-[#EAECEF]">
                        {item.baseAsset}/USDT
                      </span>
                      <span className="rounded bg-[#F0B90B]/15 px-1.5 py-0.5 text-[10px] font-bold text-[#F0B90B]">
                        Spot {item.tier} ({item.qualityScore}/100)
                      </span>
                      <span
                        className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                          item.status === 'Running'
                            ? 'bg-[#00C087]/15 text-[#00C087]'
                            : item.status === 'Waiting'
                              ? 'bg-[#F0B90B]/15 text-[#F0B90B]'
                              : item.status === 'Hit TP'
                                ? 'bg-[#00C087]/10 text-[#00C087]'
                                : 'bg-[#F6465D]/10 text-[#F6465D]'
                        }`}
                      >
                        {item.status}
                      </span>
                      {livePrice && liveRoiPct !== null && (
                        <span
                          className={`font-mono tabular-nums rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                            liveRoiPct >= 0
                              ? 'bg-[#00C087]/15 text-[#00C087]'
                              : 'bg-[#1E2329] text-[#EAECEF]'
                          }`}
                        >
                          Live {formatPrice(livePrice)} ({formatPercent(liveRoiPct, 1)} vs Avg)
                        </span>
                      )}
                      {spotTrigger && (
                        <span
                          className={`font-mono tabular-nums rounded px-1.5 py-0.5 text-[10px] font-bold ${spotTrigger.className}`}
                        >
                          {spotTrigger.label}
                        </span>
                      )}
                      <span className="font-mono tabular-nums text-[10px] text-[#5E6673]">
                        {formatDateTime(item.createdAt)}
                      </span>
                    </div>
                    <div className="font-mono tabular-nums flex flex-wrap gap-x-4 gap-y-1 text-xs">
                      <span className="text-[#EAECEF]">Budget: {formatUsd(item.budgetUsdt)}</span>
                      <span className="text-[#00C087]">
                        Avg: {formatPrice(item.projectedAvgEntry)}
                      </span>
                      <span className="text-[#00C087]">
                        TP2: {formatPrice(item.tp2)} ({formatPercent(item.roiTp2Percent, 0)})
                      </span>
                      <span className="text-[#F0B90B]">
                        Moonbag @TP3: {formatUsd(item.moonbagValueAtTp3Usdt)}
                      </span>
                    </div>
                    {(item.status === 'Waiting' || item.status === 'Running') &&
                      item.layers.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5 pt-1">
                          <span className="text-[10px] text-[#848E9C]">Catat ke Porto Spot:</span>
                          {item.layers.map((layer) => (
                            <button
                              key={layer.layer}
                              type="button"
                              onClick={() => {
                                const coinInfo = coinsMap[item.symbol];
                                const buyPx = layer.price > 0 ? layer.price : livePrice ?? item.projectedAvgEntry;
                                const qty = layer.budgetUsdt / Math.max(buyPx, 1e-10);
                                const res = buyOrDcaSpot({
                                  symbol: item.symbol,
                                  baseAsset: item.baseAsset,
                                  name: coinInfo?.name ?? item.baseAsset,
                                  quantity: qty,
                                  buyPrice: buyPx,
                                  targetSellPrice: item.tp2,
                                  note: `Sync 1-Klik Jurnal Spot DCA Layer ${layer.layer} (${layer.allocationPercent}%)`,
                                });
                                if (!res.ok) {
                                  pushToast('Gagal Catat ke Portofolio', res.error, 'error');
                                  return;
                                }
                                if (item.status === 'Waiting') {
                                  updateSpotSetupStatus(item.id, 'Running');
                                }
                                pushToast(
                                  `Layer ${layer.layer} ${item.baseAsset} Masuk Portofolio`,
                                  `${formatUsd(layer.budgetUsdt)} @ ${formatPrice(buyPx)} · Status otomatis Running.`,
                                  'success',
                                );
                              }}
                              className="font-mono tabular-nums min-h-[30px] rounded-md border border-[#38BDF8]/40 bg-[#38BDF8]/10 px-2 text-[10px] font-semibold text-[#38BDF8] transition hover:bg-[#38BDF8] hover:text-[#0B0E11]"
                            >
                              +L{layer.layer} ({formatUsd(layer.budgetUsdt)})
                            </button>
                          ))}
                        </div>
                      )}
                    {item.notes && <p className="text-[11px] text-[#848E9C]">{item.notes}</p>}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <select
                      value={item.status}
                      onChange={(e) =>
                        updateSpotSetupStatus(item.id, e.target.value as SetupStatus)
                      }
                      className="min-h-[40px] rounded-lg border border-[#2B3139] bg-[#161A1E] px-2.5 text-xs font-semibold text-[#EAECEF]"
                    >
                      {SPOT_STATUS_OPTIONS.map((st) => (
                        <option key={st} value={st}>
                          {st}
                        </option>
                      ))}
                    </select>

                    <button
                      type="button"
                      onClick={() => openAnalysis(item.symbol)}
                      aria-label="Buka Chart"
                      title="Buka Chart Analisa"
                      className="flex h-10 w-10 items-center justify-center rounded-lg border border-[#2B3139] bg-[#161A1E] text-[#EAECEF] hover:border-[#F0B90B]/60 hover:text-[#F0B90B]"
                    >
                      <CandlestickChart className="h-4 w-4" />
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        openSetupForCoin(item.symbol, 'SPOT', {
                          budgetUsdt: item.budgetUsdt,
                          layerPrices:
                            item.layers.length >= 3
                              ? [item.layers[0].price, item.layers[1].price, item.layers[2].price]
                              : undefined,
                          tp1: item.tp1,
                          tp2: item.tp2,
                          tp3: item.tp3,
                          notes: item.notes,
                        })
                      }
                      aria-label="Muat ke Kalkulator Spot"
                      title="Muat ke Kalkulator Spot"
                      className="flex h-10 w-10 items-center justify-center rounded-lg border border-[#2B3139] bg-[#161A1E] text-[#EAECEF] hover:border-[#00C087]/60 hover:text-[#00C087]"
                    >
                      <SlidersHorizontal className="h-4 w-4" />
                    </button>

                    <button
                      type="button"
                      onClick={() => void handleSendTelegram(item, 'SPOT')}
                      aria-label="Kirim ke Telegram"
                      className="flex h-10 w-10 items-center justify-center rounded-lg border border-[#2B3139] bg-[#161A1E] text-[#F0B90B]"
                    >
                      <Send className="h-4 w-4" />
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        setDeleteTarget({
                          type: 'SPOT',
                          id: item.id,
                          label: `Spot DCA ${item.symbol}`,
                        })
                      }
                      aria-label="Hapus setup spot"
                      className="flex h-10 w-10 items-center justify-center rounded-lg border border-[#2B3139] bg-[#161A1E] text-[#848E9C] hover:text-[#F6465D]"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <ConfirmModal
        open={Boolean(deleteTarget)}
        title="Hapus Setup dari Jurnal?"
        description={`Anda yakin ingin menghapus ${deleteTarget?.label ?? ''}? Tindakan ini tidak dapat dibatalkan.`}
        confirmLabel="Hapus"
        danger
        onConfirm={confirmDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </section>
  );
}
