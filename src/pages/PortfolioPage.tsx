import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownCircle,
  ArrowUpCircle,
  Eye,
  EyeOff,
  History,
  Pencil,
  PieChart,
  Plus,
  RotateCcw,
  TrendingUp,
  Wallet,
} from 'lucide-react';
import type { SpotHolding } from '../types';
import { runAiPortfolioAudit } from '../services/adapters/aiCopilotAdapter';
import { useAppStore } from '../store/useAppStore';
import { usePortfolioStore } from '../store/usePortfolioStore';
import { useSettingsStore } from '../store/useSettingsStore';
import { useTradingStore } from '../store/useTradingStore';
import {
  formatDateTime,
  formatPercent,
  formatPrice,
  formatQty,
  formatRawPrice,
  formatUsd,
} from '../utils/format';
import { AllocationDonutChart } from '../components/portfolio/AllocationDonutChart';
import { EditHoldingModal } from '../components/portfolio/EditHoldingModal';
import { PnlCalendarAndRiskCard } from '../components/portfolio/PnlCalendarAndRiskCard';
import { PortfolioPerfChart } from '../components/portfolio/PortfolioPerfChart';
import { PartialSellModal } from '../components/portfolio/PartialSellModal';
import { AiCopilotCard } from '../components/shared/AiCopilotCard';
import { CoinSearchSelect } from '../components/ui/CoinSearchSelect';
import { Modal } from '../components/ui/Modal';
import { SimpleGuideBanner } from '../components/ui/SimpleGuideBanner';
import { CoinLogo } from '../components/ui/CoinLogo';

const ALLOC_COLORS = ['#F0B90B', '#00C087', '#38BDF8', '#FB923C', '#EC4899', '#94A3B8'];

export function PortfolioPage() {
  const coins = useAppStore((s) => s.coins);
  const coinsMap = useAppStore((s) => s.coinsMap);
  const pushToast = useAppStore((s) => s.pushToast);

  const privacyMode = useSettingsStore((s) => s.privacyMode);
  const togglePrivacyMode = useSettingsStore((s) => s.togglePrivacyMode);
  const aiNewsConfig = useSettingsStore((s) => s.aiNewsConfig);
  const futuresSetups = useTradingStore((s) => s.futuresSetups);

  const maskUsd = (val: number, signed = false) => (privacyMode ? '••••••' : formatUsd(val, signed));
  const maskQty = (val: number) => (privacyMode ? '••••' : formatQty(val));

  const usdtBalance = usePortfolioStore((s) => s.usdtBalance);
  const autoDeductUsdtOnBuy = usePortfolioStore((s) => s.autoDeductUsdtOnBuy);
  const autoCreditUsdtOnSell = usePortfolioStore((s) => s.autoCreditUsdtOnSell);
  const holdings = usePortfolioStore((s) => s.holdings);
  const activityLogs = usePortfolioStore((s) => s.activityLogs);
  const snapshots = usePortfolioStore((s) => s.snapshots);

  const setUsdtBalance = usePortfolioStore((s) => s.setUsdtBalance);
  const depositUsdt = usePortfolioStore((s) => s.depositUsdt);
  const withdrawUsdt = usePortfolioStore((s) => s.withdrawUsdt);
  const setAutoDeductUsdtOnBuy = usePortfolioStore((s) => s.setAutoDeductUsdtOnBuy);
  const setAutoCreditUsdtOnSell = usePortfolioStore((s) => s.setAutoCreditUsdtOnSell);
  const buyOrDcaSpot = usePortfolioStore((s) => s.buyOrDcaSpot);
  const editHolding = usePortfolioStore((s) => s.editHolding);
  const partialSellSpot = usePortfolioStore((s) => s.partialSellSpot);
  const deleteHolding = usePortfolioStore((s) => s.deleteHolding);
  const recordSnapshot = usePortfolioStore((s) => s.recordSnapshot);
  const resetPortfolio = usePortfolioStore((s) => s.resetPortfolio);

  // USDT Cash Form State
  const [cashAmount, setCashAmount] = useState<string>('500');

  // Spot Buy / DCA Form State
  const [buySymbol, setBuySymbol] = useState<string>('BTCUSDT');
  const [buyInputMode, setBuyInputMode] = useState<'USDT' | 'COIN'>('USDT');
  const [buyUsdtInput, setBuyUsdtInput] = useState<string>('250');
  const [buyQtyInput, setBuyQtyInput] = useState<string>('0.005');
  const [buyPriceInput, setBuyPriceInput] = useState<string>(() =>
    formatRawPrice(coinsMap.BTCUSDT?.price ?? 60000),
  );
  const [targetSellInput, setTargetSellInput] = useState<string>(() =>
    formatRawPrice((coinsMap.BTCUSDT?.price ?? 60000) * 1.4),
  );
  const [buyPriceEdited, setBuyPriceEdited] = useState(false);
  const [targetSellEdited, setTargetSellEdited] = useState(false);
  const [buyNote, setBuyNote] = useState('');

  // Sell Modal, Edit Modal, Reset Modal, Workspace Tab & History Filter
  const [portfolioTab, setPortfolioTab] = useState<'OVERVIEW' | 'TRANSACT' | 'CALENDAR' | 'HISTORY'>('OVERVIEW');
  const [sellTarget, setSellTarget] = useState<SpotHolding | null>(null);
  const [editTarget, setEditTarget] = useState<SpotHolding | null>(null);
  const [resetModalOpen, setResetModalOpen] = useState(false);
  const [resetStartUsdt, setResetStartUsdt] = useState<string>('0');
  const [resetClearFutures, setResetClearFutures] = useState<boolean>(true);
  const [historyFilter, setHistoryFilter] = useState<'ALL' | 'SPOT' | 'FUTURES'>('ALL');

  const selectedBuyCoin = coinsMap[buySymbol] ?? coins[0];

  const effectiveBuyPriceInput =
    !buyPriceEdited && selectedBuyCoin && selectedBuyCoin.price > 0
      ? formatRawPrice(selectedBuyCoin.price)
      : buyPriceInput;

  const effectiveTargetSellInput =
    !buyPriceEdited && !targetSellEdited && selectedBuyCoin && selectedBuyCoin.price > 0
      ? formatRawPrice(
          holdings.find((h) => h.symbol === buySymbol)?.targetSellPrice ??
            selectedBuyCoin.price * 1.4,
        )
      : targetSellInput;

  // Live portfolio valuation metrics
  const metrics = useMemo(() => {
    const enriched = holdings.map((h) => {
      const livePrice = coinsMap[h.symbol]?.price ?? h.avgBuyPrice;
      const currentValue = h.quantity * livePrice;
      const unrealizedPnl = currentValue - h.totalCostUsdt;
      const roiPct = h.totalCostUsdt > 0 ? (unrealizedPnl / h.totalCostUsdt) * 100 : 0;
      const targetProgress =
        h.targetSellPrice > h.avgBuyPrice
          ? Math.min(100, Math.max(0, ((livePrice - h.avgBuyPrice) / (h.targetSellPrice - h.avgBuyPrice)) * 100))
          : 0;

      return { ...h, livePrice, currentValue, unrealizedPnl, roiPct, targetProgress };
    });

    const coinValueUsdt = enriched.reduce((acc, item) => acc + item.currentValue, 0);
    const totalCostBasis = enriched.reduce((acc, item) => acc + item.totalCostUsdt, 0);
    const totalRealizedSpot = enriched.reduce((acc, item) => acc + item.realizedPnlUsdt, 0);

    // Use SPOT_SELL_TP + SPOT_CUT_LOSS ledger as source of truth so 100%-closed coins & negative cut-losses are never dropped
    const spotSellLogs = activityLogs.filter(
      (l) =>
        (l.action === 'SPOT_SELL_TP' || l.action === 'SPOT_CUT_LOSS') &&
        l.pnlUsdt !== undefined &&
        Number.isFinite(l.pnlUsdt),
    );
    const closedSpotRealized = spotSellLogs.reduce((acc, l) => acc + (l.pnlUsdt ?? 0), 0);
    const realizedTp = spotSellLogs.length > 0 ? closedSpotRealized : totalRealizedSpot;
    const spotSellCount = spotSellLogs.length;

    const totalPortfolioUsdt = coinValueUsdt + usdtBalance;
    const usdtSharePct = totalPortfolioUsdt > 0 ? (usdtBalance / totalPortfolioUsdt) * 100 : 0;
    const unrealizedPnl = coinValueUsdt - totalCostBasis;
    const unrealizedPnlPct = totalCostBasis > 0 ? (unrealizedPnl / totalCostBasis) * 100 : 0;
    const bestPerformer = [...enriched].sort((a, b) => b.roiPct - a.roiPct)[0] ?? null;

    const allocationItems = [
      ...enriched.map((item, idx) => ({
        label: item.baseAsset,
        valueUsd: item.currentValue,
        percent: totalPortfolioUsdt > 0 ? (item.currentValue / totalPortfolioUsdt) * 100 : 0,
        color: ALLOC_COLORS[idx % ALLOC_COLORS.length],
      })),
      {
        label: 'Kas USDT',
        valueUsd: usdtBalance,
        percent: usdtSharePct,
        color: '#64748B',
      },
    ].sort((a, b) => b.valueUsd - a.valueUsd);

    return {
      enriched,
      coinValueUsdt,
      totalPortfolioUsdt,
      usdtSharePct,
      unrealizedPnl,
      unrealizedPnlPct,
      bestPerformer,
      realizedTp,
      spotSellCount,
      allocationItems,
    };
  }, [holdings, coinsMap, usdtBalance, activityLogs]);

  // Keep latest portfolio snapshot updated
  useEffect(() => {
    if (metrics.coinValueUsdt > 0 || usdtBalance > 0) {
      recordSnapshot(metrics.coinValueUsdt);
    }
  }, [Math.round(metrics.coinValueUsdt / 50), usdtBalance, recordSnapshot]); // eslint-disable-line react-hooks/exhaustive-deps

  // DCA Live Preview
  const dcaPreview = useMemo(() => {
    const price = Math.max(0, Number.parseFloat(effectiveBuyPriceInput) || 0);
    const qty =
      buyInputMode === 'USDT'
        ? price > 0
          ? (Number.parseFloat(buyUsdtInput) || 0) / price
          : 0
        : Number.parseFloat(buyQtyInput) || 0;
    const cost = qty * price;
    const existing = holdings.find((h) => h.symbol === buySymbol);

    const newTotalQty = (existing?.quantity ?? 0) + qty;
    const newTotalCost = (existing?.totalCostUsdt ?? 0) + cost;
    const newAvgPrice = newTotalQty > 0 ? newTotalCost / newTotalQty : price;

    return { price, qty, cost, existing, newTotalQty, newAvgPrice };
  }, [buyInputMode, buyUsdtInput, buyQtyInput, effectiveBuyPriceInput, holdings, buySymbol]);

  const handleSelectBuyCoin = (symbol: string) => {
    setBuySymbol(symbol);
    setBuyPriceEdited(false);
    setTargetSellEdited(false);
    const c = coinsMap[symbol];
    if (c) {
      setBuyPriceInput(formatRawPrice(c.price));
      const existing = holdings.find((h) => h.symbol === symbol);
      setTargetSellInput(formatRawPrice(existing?.targetSellPrice ?? c.price * 1.4));
    }
  };

  const handleCashAction = (type: 'SET' | 'DEPOSIT' | 'WITHDRAW') => {
    const val = Number.parseFloat(cashAmount);
    if (!Number.isFinite(val) || val < 0 || (type !== 'SET' && val <= 0)) {
      pushToast('Nominal Tidak Valid', 'Masukkan nominal USDT yang valid.', 'error');
      return;
    }
    if (type === 'SET') {
      setUsdtBalance(val);
      pushToast('Saldo USDT Diatur', `Saldo kas USDT menjadi ${formatUsd(val)}.`, 'success');
    } else if (type === 'DEPOSIT') {
      depositUsdt(val);
      pushToast('Deposit USDT Berhasil', `+${formatUsd(val)} ditambahkan ke kas exchange.`, 'success');
    } else {
      const ok = withdrawUsdt(val);
      if (ok) {
        pushToast('Penarikan USDT Berhasil', `-${formatUsd(val)} ditarik dari kas exchange.`, 'info');
      } else {
        pushToast('Saldo Tidak Mencukupi', `Saldo tersedia hanya ${formatUsd(usdtBalance)}.`, 'error');
      }
    }
  };

  const handleBuySubmit = () => {
    const targetSell = Number.parseFloat(effectiveTargetSellInput) || dcaPreview.price * 1.35;
    const res = buyOrDcaSpot({
      symbol: selectedBuyCoin.symbol,
      baseAsset: selectedBuyCoin.baseAsset,
      name: selectedBuyCoin.name,
      quantity: dcaPreview.qty,
      buyPrice: dcaPreview.price,
      targetSellPrice: targetSell,
      note: buyNote,
    });

    if (!res.ok) {
      pushToast('Pembelian Gagal', res.error, 'error');
      return;
    }

    pushToast(
      `${dcaPreview.existing ? 'DCA' : 'Beli'} ${selectedBuyCoin.baseAsset} Tercatat`,
      `${formatQty(dcaPreview.qty)} ${selectedBuyCoin.baseAsset} @ ${formatPrice(dcaPreview.price)} · Avg baru ${formatPrice(dcaPreview.newAvgPrice)}`,
      'success',
    );
    setBuyNote('');
  };

  const handleConfirmSell = (sellPercent: number, sellPrice: number, note: string) => {
    if (!sellTarget) return;
    const res = partialSellSpot({
      holdingId: sellTarget.id,
      sellPercent,
      sellPrice,
      note,
    });
    if (!res.ok) {
      pushToast('Gagal Jual / TP', res.error, 'error');
      return;
    }
    pushToast(
      `TP ${sellPercent}% ${sellTarget.baseAsset} Berhasil`,
      `Realized PnL: ${formatUsd(res.realizedPnl ?? 0, true)}`,
      (res.realizedPnl ?? 0) >= 0 ? 'success' : 'warning',
    );
    setSellTarget(null);
  };

  const filteredLogs = useMemo(() => {
    return activityLogs.filter((log) => {
      if (historyFilter === 'ALL') return true;
      if (historyFilter === 'SPOT') return log.category === 'SPOT' || log.category === 'USDT_CASH';
      return log.category === 'FUTURES';
    });
  }, [activityLogs, historyFilter]);

  const handleConfirmReset = () => {
    const startVal = Math.max(0, Number.parseFloat(resetStartUsdt) || 0);
    resetPortfolio({
      initialUsdtBalance: startVal,
      clearFuturesHistory: resetClearFutures,
    });
    setResetModalOpen(false);
    pushToast(
      'Portofolio Berhasil Direset',
      `Mulai bersih dengan saldo Kas USDT ${formatUsd(startVal)}. Grafik & Realized TP diatur ulang.`,
      'success',
    );
  };

  return (
    <div className="space-y-4 sm:space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-start sm:justify-between">
        <div className="min-w-0">
          <h1 className="text-lg font-bold tracking-tight text-[#EAECEF] sm:text-2xl">
            Portofolio Akumulasi Spot &amp; Rekap Historis
          </h1>
          <p className="mt-0.5 text-[11px] text-[#8B949E] sm:text-xs">
            Kelola aset spot, kas USDT exchange, kalkulasi DCA live, TP parsial, dan riwayat terpadu Spot + Futures.
          </p>
        </div>

        <div className="grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto sm:flex-wrap sm:items-center">
          <button
            id="btn-portfolio-privacy"
            type="button"
            onClick={togglePrivacyMode}
            title={privacyMode ? 'Tampilkan nominal saldo portofolio' : 'Sembunyikan nominal saldo (Mode Privasi)'}
            aria-pressed={privacyMode}
            className={`inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition active:scale-95 sm:min-h-[40px] sm:px-3.5 ${
              privacyMode
                ? 'border-[#F0B90B]/60 bg-[#F0B90B]/15 text-[#F0B90B]'
                : 'border-white/[0.08] bg-[#161B22] text-[#EAECEF] hover:border-[#F0B90B]/50 hover:text-[#F0B90B]'
            }`}
          >
            {privacyMode ? <EyeOff className="h-4 w-4 shrink-0" /> : <Eye className="h-4 w-4 shrink-0" />}
            <span className="truncate">{privacyMode ? 'Privasi Aktif' : 'Mode Privasi'}</span>
          </button>

          <button
            id="btn-reset-portfolio"
            type="button"
            onClick={() => {
              setResetStartUsdt('0');
              setResetModalOpen(true);
            }}
            className="inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl border border-[#F6465D]/40 bg-[#F6465D]/10 px-3 text-xs font-semibold text-[#F6465D] transition hover:bg-[#F6465D] hover:text-white active:scale-95 sm:min-h-[40px] sm:px-3.5"
          >
            <RotateCcw className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">Reset Porto</span>
          </button>
        </div>
      </div>

      <SimpleGuideBanner tab="portfolio" />

      {/* KPI Strip — Hero Total Balance (2-col on mobile) + 2x2 Sub-KPIs */}
      <section className="grid grid-cols-2 gap-2.5 sm:gap-3 xl:grid-cols-5">
        <div className="cp-card col-span-2 p-4 xl:col-span-1">
          <span className="text-[11px] font-medium text-[#8B949E] sm:text-xs">
            Total Nilai Portofolio
          </span>
          <p className="font-mono tabular-nums mt-1.5 text-2xl font-bold tracking-tight text-[#EAECEF] xl:text-xl">
            {maskUsd(metrics.totalPortfolioUsdt)}
          </p>
          <span className="font-mono tabular-nums text-[11px] text-[#5E6673]">
            Coin {maskUsd(metrics.coinValueUsdt)} + Kas
          </span>
        </div>

        <div className="cp-card p-3 sm:p-4">
          <div className="flex items-center justify-between gap-1">
            <span className="truncate text-[11px] text-[#8B949E] sm:text-xs">Saldo Kas USDT</span>
            <span className="font-mono tabular-nums shrink-0 rounded bg-white/[0.06] px-1.5 py-0.5 text-[10px] font-bold text-[#F0B90B]">
              {metrics.usdtSharePct.toFixed(1)}%
            </span>
          </div>
          <p className="font-mono tabular-nums mt-1.5 text-lg font-bold text-[#F0B90B] sm:text-xl">
            {maskUsd(usdtBalance)}
          </p>
          <span className="text-[10px] text-[#5E6673] sm:text-[11px]">Dry Powder</span>
        </div>

        <div className="cp-card p-3 sm:p-4">
          <span className="text-[11px] text-[#8B949E] sm:text-xs">Unrealized PnL</span>
          <p
            className={`font-mono tabular-nums mt-1.5 text-lg font-bold sm:text-xl ${
              metrics.unrealizedPnl >= 0 ? 'text-[#00C087]' : 'text-[#F6465D]'
            }`}
          >
            {maskUsd(metrics.unrealizedPnl, true)}
          </p>
          <span
            className={`font-mono tabular-nums text-[11px] font-semibold ${
              metrics.unrealizedPnlPct >= 0 ? 'text-[#00C087]' : 'text-[#F6465D]'
            }`}
          >
            {formatPercent(metrics.unrealizedPnlPct)}
          </span>
        </div>

        <div className="cp-card p-3 sm:p-4">
          <span className="text-[11px] text-[#8B949E] sm:text-xs">Best Performer</span>
          {metrics.bestPerformer ? (
            <>
              <p className="mt-1.5 text-lg font-bold text-[#EAECEF] sm:text-xl">
                {metrics.bestPerformer.baseAsset}
              </p>
              <span
                className={`font-mono tabular-nums text-[11px] font-semibold ${
                  metrics.bestPerformer.roiPct >= 0 ? 'text-[#00C087]' : 'text-[#F6465D]'
                }`}
              >
                {formatPercent(metrics.bestPerformer.roiPct)}
              </span>
            </>
          ) : (
            <p className="mt-1.5 text-sm text-[#5E6673]">—</p>
          )}
        </div>

        <div className="cp-card p-3 sm:p-4">
          <span className="text-[11px] text-[#8B949E] sm:text-xs">Realized PnL (Spot)</span>
          <p
            className={`font-mono tabular-nums mt-1.5 text-lg font-bold sm:text-xl ${
              metrics.realizedTp >= 0 ? 'text-[#00C087]' : 'text-[#F6465D]'
            }`}
          >
            {maskUsd(metrics.realizedTp, true)}
          </p>
          <span className="text-[10px] text-[#5E6673] sm:text-[11px]">
            {metrics.spotSellCount > 0
              ? `${metrics.spotSellCount} transaksi jual (TP / CL)`
              : metrics.realizedTp >= 0
                ? 'Profit Terealisasi'
                : 'Rugi Terealisasi'}
          </span>
        </div>
      </section>

      {/* Interactive 4-Tab Portfolio Workspace Bar */}
      <div
        role="tablist"
        aria-label="Navigasi ruang kerja portofolio"
        className="cp-scroll-x cp-scroll-x-sm-wrap items-center gap-1.5 rounded-2xl border border-white/[0.08] bg-[#0B0E11] p-1"
      >
        {(
          [
            { id: 'OVERVIEW', label: `Aset & Ringkasan (${metrics.enriched.length})` },
            { id: 'TRANSACT', label: '+ Beli / DCA & Kas' },
            { id: 'CALENDAR', label: 'Kalender PnL & Risiko' },
            { id: 'HISTORY', label: `Riwayat (${activityLogs.length})` },
          ] as const
        ).map((tab) => {
          const active = portfolioTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setPortfolioTab(tab.id)}
              className={`min-h-[36px] shrink-0 rounded-xl px-3 text-xs font-semibold transition active:scale-95 ${
                active
                  ? 'bg-[#F0B90B] text-[#0B0E11]'
                  : 'text-[#8B949E] hover:bg-white/[0.04] hover:text-[#EAECEF]'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* TAB 1: Aset & Ringkasan (Performance Chart + Donut + Spot Holdings) */}
      {portfolioTab === 'OVERVIEW' && (
        <div className="cp-fade-in space-y-4">
          {/* AI Portfolio & Journal Health Audit Co-Pilot */}
          <AiCopilotCard
            title="AI Audit Kondisi Portofolio &amp; Evaluasi Jurnal"
            subtitle="Rapor alokasi aset, konsentrasi sektor, porsi kas USDT, dan evaluasi Win/BE/Loss Jurnal"
            buttonLabel="Audit Porto AI"
            contextKey={`porto:${Math.round(metrics.totalPortfolioUsdt)}:${metrics.enriched.length}:${futuresSetups.length}`}
            compact
            onRun={(forceRefresh) => {
              const sectorTotals = new Map<string, number>();
              for (const item of metrics.enriched) {
                const sec = coinsMap[item.symbol]?.sector ?? 'Altcoin';
                sectorTotals.set(sec, (sectorTotals.get(sec) ?? 0) + item.currentValue);
              }
              const sectorSummary = Array.from(sectorTotals.entries())
                .sort((a, b) => b[1] - a[1])
                .map(([sec, val]) => {
                  const pct = metrics.coinValueUsdt > 0 ? (val / metrics.coinValueUsdt) * 100 : 0;
                  return `${sec} ${pct.toFixed(0)}%`;
                });

              const holdingsSummary = metrics.enriched
                .slice(0, 6)
                .map((h) => {
                  const pct =
                    metrics.totalPortfolioUsdt > 0
                      ? (h.currentValue / metrics.totalPortfolioUsdt) * 100
                      : 0;
                  return `${h.baseAsset} ${pct.toFixed(1)}% (ROI ${h.roiPct >= 0 ? '+' : ''}${h.roiPct.toFixed(1)}%)`;
                });

              const closedFut = futuresSetups.filter(
                (f) => f.status === 'Hit TP' || f.status === 'Hit SL' || f.status === 'Breakeven',
              );
              const winCount = closedFut.filter((f) => f.status === 'Hit TP').length;
              const beCount = closedFut.filter((f) => f.status === 'Breakeven').length;
              const lossCount = closedFut.filter((f) => f.status === 'Hit SL').length;
              const netPnlUsdt = closedFut.reduce((acc, f) => acc + (f.realizedPnlUsdt ?? 0), 0);
              const activeFut = futuresSetups.filter(
                (f) => f.status === 'Running' || f.status === 'Waiting',
              );
              const activeOpenRiskUsdt = activeFut.reduce((acc, f) => acc + f.riskAmountUsdt, 0);
              const activeOpenRiskPct =
                metrics.totalPortfolioUsdt > 0
                  ? (activeOpenRiskUsdt / metrics.totalPortfolioUsdt) * 100
                  : 0;

              return runAiPortfolioAudit({
                config: aiNewsConfig,
                totalPortfolioUsdt: metrics.totalPortfolioUsdt,
                usdtCash: usdtBalance,
                cashPct: metrics.usdtSharePct,
                unrealizedPnlUsdt: metrics.unrealizedPnl,
                realizedSpotPnlUsdt: metrics.realizedTp,
                holdingsSummary,
                sectorSummary,
                futuresStats: {
                  closedCount: closedFut.length,
                  winCount,
                  beCount,
                  lossCount,
                  netPnlUsdt,
                  activeOpenRiskPct,
                  activeCount: activeFut.length,
                },
                forceRefresh,
              });
            }}
          />

          <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
            <div className="cp-card p-4 xl:col-span-7">
              <div className="mb-3 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <TrendingUp className="h-4 w-4 text-[#00C087]" />
                  <h2 className="text-sm font-semibold text-[#EAECEF]">
                    Kinerja Historis Portofolio
                  </h2>
                </div>
                <span className="font-mono tabular-nums text-xs font-bold text-[#EAECEF]">
                  {maskUsd(metrics.totalPortfolioUsdt)}
                </span>
              </div>
              <PortfolioPerfChart snapshots={snapshots} privacyMode={privacyMode} />
            </div>

            <div className="cp-card flex flex-col justify-between p-4 xl:col-span-5">
              <div>
                <div className="mb-3 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <PieChart className="h-4 w-4 text-[#F0B90B]" />
                    <h2 className="text-sm font-semibold text-[#EAECEF]">
                      Alokasi Aset Portofolio
                    </h2>
                  </div>
                  <span className="text-[11px] text-[#8B949E]">Donat &amp; Bobot</span>
                </div>

                <AllocationDonutChart
                  items={metrics.allocationItems}
                  totalUsd={metrics.totalPortfolioUsdt}
                  privacyMode={privacyMode}
                />
              </div>
            </div>
          </div>

          {/* Daftar Aset Spot */}
          <section aria-label="Daftar Aset Spot" className="cp-card p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-semibold text-[#EAECEF]">Daftar Aset Akumulasi Spot</h2>
                <span className="font-mono tabular-nums rounded bg-white/[0.06] px-2 py-0.5 text-[11px] text-[#8B949E]">
                  {metrics.enriched.length} aset
                </span>
              </div>
              <button
                type="button"
                onClick={() => setPortfolioTab('TRANSACT')}
                className="inline-flex min-h-[34px] items-center gap-1 rounded-lg bg-[#F0B90B] px-3 text-xs font-bold text-[#0B0E11] transition hover:bg-[#F0B90B]/90 active:scale-95"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Tambah Beli / DCA</span>
              </button>
            </div>

            {metrics.enriched.length === 0 ? (
              <div className="flex flex-col items-center gap-2.5 py-8 text-center">
                <p className="text-xs text-[#5E6673]">
                  Belum ada aset spot tercatat di portofolio Anda.
                </p>
                <button
                  type="button"
                  onClick={() => setPortfolioTab('TRANSACT')}
                  className="rounded-xl border border-[#F0B90B]/50 bg-[#F0B90B]/15 px-3.5 py-2 text-xs font-semibold text-[#F0B90B]"
                >
                  + Catat Pembelian / Isi Kas USDT
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
                {metrics.enriched.map((item) => {
                  const pos = item.unrealizedPnl >= 0;
                  return (
                    <div
                      key={item.id}
                      className="rounded-xl border border-white/[0.07] bg-[#0B0E11] p-3.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-2">
                            <CoinLogo symbol={item.baseAsset} size={26} />
                            <span className="text-base font-bold text-[#EAECEF]">{item.baseAsset}</span>
                            <span className="text-xs text-[#8B949E]">{item.name}</span>
                          </div>
                          <p className="font-mono tabular-nums mt-0.5 text-xs text-[#8B949E]">
                            {maskQty(item.quantity)} {item.baseAsset} · Avg {formatPrice(item.avgBuyPrice)}
                          </p>
                        </div>

                        <div className="text-right">
                          <p className="font-mono tabular-nums text-base font-bold text-[#EAECEF]">
                            {maskUsd(item.currentValue)}
                          </p>
                          <p
                            className={`font-mono tabular-nums text-xs font-semibold ${
                              pos ? 'text-[#00C087]' : 'text-[#F6465D]'
                            }`}
                          >
                            {maskUsd(item.unrealizedPnl, true)} ({formatPercent(item.roiPct)})
                          </p>
                        </div>
                      </div>

                      {/* Progress Bar menuju Target Jual */}
                      <div className="mt-3">
                        <div className="mb-1 flex justify-between text-[11px]">
                          <span className="font-mono tabular-nums text-[#8B949E]">
                            Live: {formatPrice(item.livePrice)}
                          </span>
                          <span className="font-mono tabular-nums text-[#00C087]">
                            Target TP: {formatPrice(item.targetSellPrice)} ({item.targetProgress.toFixed(0)}%)
                          </span>
                        </div>
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#1C2128]">
                          <div
                            className="h-full rounded-full bg-[#00C087]"
                            style={{ width: `${item.targetProgress}%` }}
                          />
                        </div>
                      </div>

                      <div className="mt-3 grid grid-cols-3 gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            handleSelectBuyCoin(item.symbol);
                            setPortfolioTab('TRANSACT');
                          }}
                          className="min-h-[38px] rounded-lg border border-white/[0.08] bg-[#161B22] px-2 text-xs font-semibold text-[#F0B90B] transition hover:border-[#F0B90B]/60 active:scale-95"
                        >
                          +DCA
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditTarget(item)}
                          className="inline-flex min-h-[38px] items-center justify-center gap-1 rounded-lg border border-white/[0.08] bg-[#161B22] px-2 text-xs font-semibold text-[#EAECEF] transition hover:border-[#F0B90B]/60 hover:text-[#F0B90B] active:scale-95"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => setSellTarget(item)}
                          className="min-h-[38px] rounded-lg bg-[#00C087]/15 px-2 text-xs font-semibold text-[#00C087] transition hover:bg-[#00C087] hover:text-[#0B0E11] active:scale-95"
                        >
                          Jual / TP
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      )}

      {/* TAB 2: Manajemen Kas USDT + Form Pembelian / DCA */}
      {portfolioTab === 'TRANSACT' && (
        <div className="cp-fade-in grid grid-cols-1 gap-4 xl:grid-cols-12">
          {/* USDT Cash Management */}
          <section className="cp-card space-y-3 p-4 xl:col-span-5">
            <div className="flex items-center gap-2 border-b border-white/[0.07] pb-2.5">
              <Wallet className="h-4 w-4 text-[#F0B90B]" />
              <h2 className="text-sm font-semibold text-[#EAECEF]">Manajemen Kas USDT Exchange</h2>
            </div>

            <div>
              <label className="mb-1 block text-xs text-[#8B949E]">Nominal USDT</label>
              <input
                type="number"
                min={0}
                step={50}
                value={cashAmount}
                onChange={(e) => setCashAmount(e.target.value)}
                className="font-mono tabular-nums min-h-[42px] w-full rounded-xl border border-white/[0.08] bg-[#0B0E11] px-3 text-sm font-bold text-[#F0B90B]"
              />
            </div>

            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => handleCashAction('DEPOSIT')}
                className="inline-flex min-h-[42px] items-center justify-center gap-1 rounded-xl bg-[#00C087]/15 px-2 text-xs font-semibold text-[#00C087] transition hover:bg-[#00C087] hover:text-[#0B0E11] active:scale-95"
              >
                <ArrowDownCircle className="h-3.5 w-3.5" />
                + Deposit
              </button>
              <button
                type="button"
                onClick={() => handleCashAction('WITHDRAW')}
                className="inline-flex min-h-[42px] items-center justify-center gap-1 rounded-xl bg-[#F6465D]/15 px-2 text-xs font-semibold text-[#F6465D] transition hover:bg-[#F6465D] hover:text-white active:scale-95"
              >
                <ArrowUpCircle className="h-3.5 w-3.5" />
                - Tarik
              </button>
              <button
                type="button"
                onClick={() => handleCashAction('SET')}
                className="min-h-[42px] rounded-xl border border-white/[0.08] bg-[#1C2128] px-2 text-xs font-semibold text-[#EAECEF] hover:border-[#F0B90B]/60 active:scale-95"
              >
                Set Saldo
              </button>
            </div>

            <div className="space-y-2 rounded-xl border border-white/[0.07] bg-[#0B0E11] p-3">
              <label className="flex min-h-[32px] cursor-pointer items-center justify-between gap-2 text-xs text-[#EAECEF]">
                <span>Potong saldo USDT otomatis saat Beli/DCA</span>
                <input
                  type="checkbox"
                  checked={autoDeductUsdtOnBuy}
                  onChange={(e) => setAutoDeductUsdtOnBuy(e.target.checked)}
                  className="h-4 w-4 accent-[#F0B90B]"
                />
              </label>
              <label className="flex min-h-[32px] cursor-pointer items-center justify-between gap-2 text-xs text-[#EAECEF]">
                <span>Masukkan hasil ke saldo USDT saat Jual/TP</span>
                <input
                  type="checkbox"
                  checked={autoCreditUsdtOnSell}
                  onChange={(e) => setAutoCreditUsdtOnSell(e.target.checked)}
                  className="h-4 w-4 accent-[#00C087]"
                />
              </label>
            </div>
          </section>

          {/* Form Pembelian / DCA */}
          <section id="spot-dca-form" className="cp-card space-y-3 p-4 xl:col-span-7">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.07] pb-2.5">
              <div className="flex items-center gap-2">
                <Plus className="h-4 w-4 text-[#F0B90B]" />
                <h2 className="text-sm font-semibold text-[#EAECEF]">Form Pembelian / DCA Spot</h2>
              </div>

              <div className="grid grid-cols-2 gap-1 rounded-lg border border-white/[0.08] bg-[#0B0E11] p-0.5">
                {(['USDT', 'COIN'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setBuyInputMode(m)}
                    className={`min-h-[34px] rounded-md px-2.5 text-[11px] font-semibold ${
                      buyInputMode === m ? 'bg-[#F0B90B] text-[#0B0E11]' : 'text-[#8B949E]'
                    }`}
                  >
                    {m === 'USDT' ? 'Nominal USDT' : 'Jumlah Coin'}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <label className="mb-1 block text-[11px] text-[#8B949E]">Aset Coin</label>
                <CoinSearchSelect
                  coins={coins}
                  value={buySymbol}
                  onChange={handleSelectBuyCoin}
                />
              </div>

              <div>
                <label className="mb-1 block text-[11px] text-[#8B949E]">
                  {buyInputMode === 'USDT' ? 'Nominal Beli (USDT)' : `Jumlah (${selectedBuyCoin.baseAsset})`}
                </label>
                {buyInputMode === 'USDT' ? (
                  <input
                    type="number"
                    step="any"
                    value={buyUsdtInput}
                    onChange={(e) => setBuyUsdtInput(e.target.value)}
                    className="font-mono tabular-nums min-h-[42px] w-full rounded-xl border border-white/[0.08] bg-[#0B0E11] px-3 text-xs font-bold text-[#F0B90B]"
                  />
                ) : (
                  <input
                    type="number"
                    step="any"
                    value={buyQtyInput}
                    onChange={(e) => setBuyQtyInput(e.target.value)}
                    className="font-mono tabular-nums min-h-[42px] w-full rounded-xl border border-white/[0.08] bg-[#0B0E11] px-3 text-xs font-bold text-[#F0B90B]"
                  />
                )}
              </div>

              <div>
                <label className="mb-1 block text-[11px] text-[#8B949E]">Harga Beli</label>
                <input
                  type="number"
                  step="any"
                  value={effectiveBuyPriceInput}
                  onChange={(e) => {
                    setBuyPriceEdited(true);
                    setBuyPriceInput(e.target.value);
                  }}
                  className="font-mono tabular-nums min-h-[42px] w-full rounded-xl border border-white/[0.08] bg-[#0B0E11] px-3 text-xs font-semibold text-[#EAECEF]"
                />
              </div>

              <div>
                <label className="mb-1 block text-[11px] text-[#00C087]">Target Jual / TP</label>
                <input
                  type="number"
                  step="any"
                  value={effectiveTargetSellInput}
                  onChange={(e) => {
                    setTargetSellEdited(true);
                    setTargetSellInput(e.target.value);
                  }}
                  className="font-mono tabular-nums min-h-[42px] w-full rounded-xl border border-white/[0.08] bg-[#0B0E11] px-3 text-xs font-semibold text-[#00C087]"
                />
              </div>
            </div>

            {/* Live Avg Buy Price Preview */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/[0.07] bg-[#0B0E11] px-3.5 py-2.5 text-xs">
              <div className="font-mono tabular-nums flex flex-wrap gap-x-4 gap-y-1">
                <span className="text-[#8B949E]">
                  Est. Beli:{' '}
                  <strong className="text-[#EAECEF]">
                    {formatQty(dcaPreview.qty)} {selectedBuyCoin.baseAsset} ({formatUsd(dcaPreview.cost)})
                  </strong>
                </span>
                <span className="text-[#8B949E]">
                  Pratinjau Avg Buy Baru:{' '}
                  <strong className="text-[#00C087]">{formatPrice(dcaPreview.newAvgPrice)}</strong>
                </span>
              </div>

              <button
                type="button"
                onClick={handleBuySubmit}
                className="min-h-[40px] rounded-xl bg-[#F0B90B] px-4 text-xs font-bold text-[#0B0E11] hover:bg-[#F0B90B]/90 active:scale-95"
              >
                {dcaPreview.existing ? 'Simpan +DCA' : 'Simpan Pembelian'}
              </button>
            </div>
          </section>
        </div>
      )}

      {/* TAB 3: Monthly PnL Calendar, Sector/Risk Concentration Alerts & 1-Click CSV Export */}
      {portfolioTab === 'CALENDAR' && (
        <div className="cp-fade-in">
          <PnlCalendarAndRiskCard
            holdings={holdings}
            coinsMap={coinsMap}
            totalPortfolioUsdt={metrics.totalPortfolioUsdt}
            activityLogs={activityLogs}
            privacyMode={privacyMode}
          />
        </div>
      )}

      {/* TAB 4: Rekap Historis Terpadu Futures & Spot */}
      {portfolioTab === 'HISTORY' && (
        <section aria-label="Rekap Historis Futures dan Spot" className="cp-fade-in cp-card p-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <History className="h-4 w-4 text-[#F0B90B]" />
              <h2 className="text-sm font-semibold text-[#EAECEF]">
                Rekap Historis Futures &amp; Spot
              </h2>
            </div>

            <div className="grid grid-cols-3 gap-1 rounded-xl border border-white/[0.08] bg-[#0B0E11] p-1">
              {(
                [
                  { id: 'ALL', label: 'Semua' },
                  { id: 'SPOT', label: 'Spot' },
                  { id: 'FUTURES', label: 'Futures' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setHistoryFilter(tab.id)}
                  className={`min-h-[34px] rounded-lg px-3 text-xs font-semibold transition ${
                    historyFilter === tab.id ? 'bg-[#F0B90B] text-[#0B0E11]' : 'text-[#8B949E]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2">
            {filteredLogs.length === 0 ? (
              <p className="py-6 text-center text-xs text-[#5E6673]">
                Belum ada aktivitas pada kategori ini.
              </p>
            ) : (
              filteredLogs.slice(0, 40).map((log) => {
                const badgeColor =
                  log.category === 'FUTURES'
                    ? log.action === 'FUTURES_HIT_TP'
                      ? 'bg-[#00C087]/15 text-[#00C087]'
                      : log.action === 'FUTURES_BREAKEVEN'
                        ? 'bg-[#F0B90B]/15 text-[#F0B90B]'
                        : 'bg-[#F6465D]/15 text-[#F6465D]'
                    : log.category === 'USDT_CASH'
                      ? 'bg-[#F0B90B]/15 text-[#F0B90B]'
                      : log.action === 'SPOT_CUT_LOSS'
                        ? 'bg-[#F6465D]/15 text-[#F6465D]'
                        : log.action === 'SPOT_SELL_TP'
                          ? 'bg-[#00C087]/15 text-[#00C087]'
                          : 'bg-[#38BDF8]/15 text-[#38BDF8]';

                return (
                  <div
                    key={log.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/[0.07] bg-[#0B0E11] px-3.5 py-2.5 text-xs"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${badgeColor}`}>
                          {log.action.replaceAll('_', ' ')}
                        </span>
                        {log.baseAsset && (
                          <span className="inline-flex items-center gap-1 font-bold text-[#EAECEF]">
                            <CoinLogo symbol={log.baseAsset} size={16} />
                            {log.baseAsset}
                          </span>
                        )}
                        <span className="font-mono tabular-nums text-[10px] text-[#5E6673]">
                          {formatDateTime(log.timestamp)}
                        </span>
                      </div>
                      <p className="mt-1 text-[11px] text-[#8B949E]">{log.note}</p>
                    </div>

                    <div className="font-mono tabular-nums text-right">
                      <p className="font-semibold text-[#EAECEF]">{maskUsd(log.amountUsdt)}</p>
                      {log.pnlUsdt !== undefined && (
                        <p
                          className={`text-[11px] font-bold ${
                            log.pnlUsdt >= 0 ? 'text-[#00C087]' : 'text-[#F6465D]'
                          }`}
                        >
                          PnL {maskUsd(log.pnlUsdt, true)}
                        </p>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </section>
      )}

      <PartialSellModal
        holding={sellTarget}
        livePrice={sellTarget ? (coinsMap[sellTarget.symbol]?.price ?? sellTarget.avgBuyPrice) : 0}
        onClose={() => setSellTarget(null)}
        onConfirmSell={handleConfirmSell}
      />

      <EditHoldingModal
        holding={editTarget}
        livePrice={editTarget ? (coinsMap[editTarget.symbol]?.price ?? editTarget.avgBuyPrice) : 0}
        onClose={() => setEditTarget(null)}
        onSave={(payload) => {
          const res = editHolding(payload);
          if (!res.ok) {
            pushToast('Gagal Menyimpan Perubahan', res.error, 'error');
            return;
          }
          const label = editTarget?.baseAsset ?? 'Aset';
          setEditTarget(null);
          pushToast(
            `Data ${label} Diperbarui`,
            `Qty ${formatQty(payload.quantity)} · Avg ${formatPrice(payload.avgBuyPrice)} · TP ${formatPrice(payload.targetSellPrice)}`,
            'success',
          );
        }}
        onDelete={(holding) => {
          deleteHolding(holding.id);
          setEditTarget(null);
          pushToast('Aset Dihapus', `${holding.baseAsset} dihapus dari daftar aset Spot.`, 'info');
        }}
      />

      <Modal
        open={resetModalOpen}
        onClose={() => setResetModalOpen(false)}
        title="Reset Portofolio Spot"
        subtitle="Hapus aset demo/lama, nolkan Realized TP, dan mulai grafik historis dari awal"
        maxWidthClass="max-w-md"
      >
        <div className="space-y-4">
          <div className="flex items-start gap-2.5 rounded-xl border border-[#F6465D]/40 bg-[#F6465D]/10 p-3 text-xs text-[#EAECEF]">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#F6465D]" />
            <p className="leading-relaxed">
              Seluruh daftar aset Spot, riwayat transaksi Spot/Kas USDT, <strong>Realized TP</strong>, dan kurva historis lama akan dihapus bersih.
            </p>
          </div>

          <div>
            <label className="mb-1 block text-xs text-[#848E9C]">
              Saldo Awal Kas USDT Setelah Reset (Opsional)
            </label>
            <input
              type="number"
              min={0}
              step={100}
              value={resetStartUsdt}
              onChange={(e) => setResetStartUsdt(e.target.value)}
              className="font-mono tabular-nums min-h-[42px] w-full rounded-xl border border-[#2B3139] bg-[#0B0E11] px-3 text-sm font-bold text-[#F0B90B]"
            />
            <div className="mt-2 flex flex-wrap gap-1.5">
              {[0, 500, 1000, 5000].map((amt) => (
                <button
                  key={amt}
                  type="button"
                  onClick={() => setResetStartUsdt(String(amt))}
                  className="font-mono tabular-nums min-h-[36px] rounded-lg border border-[#2B3139] bg-[#0B0E11] px-2.5 text-xs font-medium text-[#848E9C] hover:border-[#F0B90B]/60 hover:text-[#EAECEF]"
                >
                  ${amt.toLocaleString('en-US')}
                </button>
              ))}
            </div>
          </div>

          <label className="flex min-h-[36px] cursor-pointer items-center gap-2 rounded-xl border border-[#2B3139] bg-[#0B0E11] px-3 py-2 text-xs text-[#EAECEF]">
            <input
              type="checkbox"
              checked={resetClearFutures}
              onChange={(e) => setResetClearFutures(e.target.checked)}
              className="h-4 w-4 accent-[#F6465D]"
            />
            <span>Hapus juga riwayat Hit TP / Hit SL Futures di Rekap Historis</span>
          </label>

          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setResetModalOpen(false)}
              className="min-h-[42px] rounded-xl border border-[#2B3139] bg-[#1E2329] px-4 text-xs font-medium text-[#EAECEF]"
            >
              Batal
            </button>
            <button
              id="btn-confirm-reset-portfolio"
              type="button"
              onClick={handleConfirmReset}
              className="min-h-[42px] rounded-xl bg-[#F6465D] px-4 text-xs font-bold text-white hover:bg-[#F6465D]/90"
            >
              Reset Sekarang
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
