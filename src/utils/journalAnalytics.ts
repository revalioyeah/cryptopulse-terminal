import type { SetupStatus, TradeSetup } from '../types';
import { formatUsd } from './format';

export type JournalVerdictTone = 'good' | 'warn' | 'danger' | 'neutral';

export interface JournalBucketStats {
  key: string;
  label: string;
  trades: number;
  wins: number;
  beps: number;
  losses: number;
  winRate: number;
  pnlUsdt: number;
  profitFactor: number;
}

export interface JournalAnalyticsResult {
  closedCount: number;
  winCount: number;
  bepCount: number;
  lossCount: number;
  winRate: number;
  decidedWinRate: number;
  nonLossRate: number;
  profitFactor: number;
  payoffRatio: number;
  avgSlPct: number;
  expectancyR: number;
  totalRealizedPnl: number;
  activeRiskUsdt: number;
  longWr: number;
  shortWr: number;
  longPnl: number;
  shortPnl: number;
  currentLossStreak: number;
  maxLossStreak: number;
  tightSlLosses: number;
  counterTrendLosses: number;
  verdictLabel: string;
  verdictTone: JournalVerdictTone;
  bestTfSummary: string | null;
  worstTfSummary: string | null;
  poiBreakdown: JournalBucketStats[];
  htfBreakdown: JournalBucketStats[];
  sourceBreakdown: JournalBucketStats[];
  leaks: string[];
  recommendation: string;
}

export function isClosedSetupStatus(status: SetupStatus): boolean {
  return status === 'Hit TP' || status === 'Breakeven' || status === 'Hit SL';
}

function classifyPoiLabel(notes: string): string {
  const n = notes || '';
  if (/OB\s*\+\s*FVG/i.test(n)) return 'OB + FVG';
  if (/S-R Flip|SR_FLIP/i.test(n)) return 'S-R Flip';
  if (/FVG/i.test(n)) return 'FVG Only';
  if (/Order Block|Supply|Demand/i.test(n)) return 'OB Only';
  if (/EMA20|VWAP|Pullback/i.test(n)) return 'EMA/VWAP';
  return 'Lainnya';
}

function classifyHtfRegime(notes: string): string {
  const n = notes || '';
  if (/Sideways|Choppy/i.test(n)) return 'Sideways';
  if (/HTF\s*(?:1D|4H)\s*Bearish/i.test(n)) return 'Bearish';
  if (/HTF\s*(?:1D|4H)\s*Bullish/i.test(n)) return 'Bullish';
  return 'Tidak Tercatat';
}

function classifySourceLabel(setup: TradeSetup): string {
  const n = setup.notes || '';
  if (setup.source === 'AutoBot' || /^Scanner Pro/i.test(n)) return 'Scanner Pro';
  if (/^Backtest/i.test(n)) return 'Backtest';
  return 'Manual/Analisa';
}

function isCounterHtfDirection(setup: TradeSetup): boolean {
  const n = setup.notes || '';
  if (!setup.btcBetaAligned) return true;
  if (setup.direction === 'LONG' && /HTF\s*(?:1D|4H)\s*Bearish/i.test(n)) return true;
  if (setup.direction === 'SHORT' && /HTF\s*(?:1D|4H)\s*Bullish/i.test(n)) return true;
  return false;
}

function buildBuckets(
  closed: TradeSetup[],
  keyFn: (s: TradeSetup) => string,
): JournalBucketStats[] {
  const map = new Map<
    string,
    { trades: number; wins: number; beps: number; losses: number; pnl: number; gp: number; gl: number }
  >();
  for (const s of closed) {
    const k = keyFn(s);
    const cur = map.get(k) ?? { trades: 0, wins: 0, beps: 0, losses: 0, pnl: 0, gp: 0, gl: 0 };
    const pnl = s.realizedPnlUsdt ?? 0;
    cur.trades += 1;
    cur.pnl += pnl;
    if (s.status === 'Breakeven' || pnl === 0) {
      cur.beps += 1;
    } else if (pnl > 0) {
      cur.wins += 1;
      cur.gp += pnl;
    } else {
      cur.losses += 1;
      cur.gl += Math.abs(pnl);
    }
    map.set(k, cur);
  }
  return Array.from(map.entries())
    .map(([k, v]) => ({
      key: k,
      label: k,
      trades: v.trades,
      wins: v.wins,
      beps: v.beps,
      losses: v.losses,
      winRate: v.trades > 0 ? (v.wins / v.trades) * 100 : 0,
      pnlUsdt: v.pnl,
      profitFactor: v.gl > 0 ? v.gp / v.gl : v.gp > 0 ? 3.5 : 0,
    }))
    .sort((a, b) => a.pnlUsdt - b.pnlUsdt);
}

export function analyzeFuturesJournal(futuresSetups: TradeSetup[]): JournalAnalyticsResult {
  const closed = futuresSetups.filter((s) => isClosedSetupStatus(s.status));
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
      ? (longs.filter((s) => s.status !== 'Breakeven' && (s.realizedPnlUsdt ?? 0) > 0).length /
          longs.length) *
        100
      : 0;
  const shortWr =
    shorts.length > 0
      ? (shorts.filter((s) => s.status !== 'Breakeven' && (s.realizedPnlUsdt ?? 0) > 0).length /
          shorts.length) *
        100
      : 0;
  const longPnl = longs.reduce((acc, s) => acc + (s.realizedPnlUsdt ?? 0), 0);
  const shortPnl = shorts.reduce((acc, s) => acc + (s.realizedPnlUsdt ?? 0), 0);

  const counterTrendLosses = losses.filter(isCounterHtfDirection).length;

  // Loss streak (chronological oldest -> newest)
  const chrono = [...closed].sort((a, b) => (a.updatedAt || a.createdAt) - (b.updatedAt || b.createdAt));
  let maxLossStreak = 0;
  let runningStreak = 0;
  for (const s of chrono) {
    const pnl = s.realizedPnlUsdt ?? 0;
    if (s.status !== 'Breakeven' && pnl < 0) {
      runningStreak += 1;
      if (runningStreak > maxLossStreak) maxLossStreak = runningStreak;
    } else if (s.status !== 'Breakeven' && pnl > 0) {
      runningStreak = 0;
    }
  }
  const currentLossStreak = runningStreak;

  // Correlated same-direction clustering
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

  const tfBuckets = buildBuckets(closed, (s) => s.timeframe.toUpperCase());
  const bestTf = [...tfBuckets].filter((v) => v.trades >= 2 && v.pnlUsdt > 0).sort((a, b) => b.pnlUsdt - a.pnlUsdt)[0];
  const worstTf = tfBuckets.find((v) => v.trades >= 2 && v.pnlUsdt < 0);

  const poiBreakdown = buildBuckets(closed, (s) => classifyPoiLabel(s.notes));
  const htfBreakdown = buildBuckets(closed, (s) => classifyHtfRegime(s.notes));
  const sourceBreakdown = buildBuckets(closed, classifySourceLabel);

  const leaks: string[] = [];
  if (closed.length >= 2) {
    if (currentLossStreak >= 3) {
      leaks.push(
        `Sedang ${currentLossStreak}x SL beruntun — stop entry baru dulu, turunkan risiko ke 0.5% sampai ada 2 setup Tier A/A+ bersih.`,
      );
    } else if (maxLossStreak >= 3) {
      leaks.push(
        `Pernah ${maxLossStreak}x SL beruntun — batasi maksimal 2 SL/hari agar tidak overtrade saat market berubah.`,
      );
    }
    if (worstTf && worstTf.winRate < 40) {
      leaks.push(
        `Timeframe ${worstTf.label} bocor (${worstTf.wins}W/${worstTf.losses}L · WR ${worstTf.winRate.toFixed(0)}% · ${formatUsd(worstTf.pnlUsdt, true)}) — pindah fokus ke TF lebih tinggi (4H).`,
      );
    }
    const fvgOnly = poiBreakdown.find((b) => b.key === 'FVG Only');
    if (fvgOnly && fvgOnly.trades >= 2 && fvgOnly.pnlUsdt < 0) {
      leaks.push(
        `POI FVG Only tanpa OB/S-R Flip lemah (${fvgOnly.wins}W/${fvgOnly.losses}L · ${formatUsd(fvgOnly.pnlUsdt, true)}) — wajib tambah konfirmasi OB atau Sweep.`,
      );
    }
    const obOnly = poiBreakdown.find((b) => b.key === 'OB Only');
    if (obOnly && obOnly.trades >= 3 && obOnly.pnlUsdt < 0 && obOnly.winRate < 45) {
      leaks.push(
        `POI OB Only kurang stabil (${obOnly.wins}W/${obOnly.losses}L · ${formatUsd(obOnly.pnlUsdt, true)}) — prioritaskan OB + FVG Confluence atau S-R Flip.`,
      );
    }
    const sideways = htfBreakdown.find((b) => b.key === 'Sideways');
    if (sideways && sideways.trades >= 2 && sideways.pnlUsdt < 0) {
      leaks.push(
        `${sideways.trades}x entry saat HTF Sideways (${sideways.wins}W/${sideways.losses}L · ${formatUsd(sideways.pnlUsdt, true)}) — hindari trend-following di tengah range.`,
      );
    }
    if (tightSlLosses >= 2) {
      leaks.push(
        `${tightSlLosses}x kena SL sempit (<1.7% altcoin / <1.3% BTC-ETH) — aktifkan SL Anti-Wick 1.85× ATR.`,
      );
    }
    if (counterTrendLosses > 0) {
      leaks.push(
        `${counterTrendLosses}x rugi pada setup melawan tren BTC/HTF — wajib searah HTF kecuali setup Demand Bounce kuat.`,
      );
    }
    if (beps.length >= 2) {
      leaks.push(
        `${beps.length}x close Breakeven ($0) — amankan partial 40% di TP1 (≥1.5R) sebelum geser SL ke BE.`,
      );
    }
    if (correlatedClusters > 0) {
      leaks.push(
        `Terdeteksi buka ≥3 posisi searah bersamaan — batasi maksimal 2 posisi searah agar tidak kena SL serentak.`,
      );
    }
    if (expectancyR < 0 && profitFactor < 1) {
      leaks.push(
        `Expectancy negatif (${expectancyR.toFixed(2)}R · PF ${profitFactor.toFixed(2)}) — tahan entry setup Grade B dan hanya ambil Tier A/A+.`,
      );
    }
    const positiveRisks = closed
      .map((s) => s.riskAmountUsdt)
      .filter((r) => Number.isFinite(r) && r > 0)
      .sort((a, b) => a - b);
    if (positiveRisks.length >= 3) {
      const mid = Math.floor(positiveRisks.length / 2);
      const medianRisk =
        positiveRisks.length % 2 === 1
          ? positiveRisks[mid]
          : (positiveRisks[mid - 1] + positiveRisks[mid]) / 2;
      const outlierRiskCount = positiveRisks.filter((r) => r >= medianRisk * 2.5).length;
      if (outlierRiskCount >= 1 && medianRisk > 0) {
        leaks.push(
          `${outlierRiskCount}x trade memakai risiko melonjak ≥2.5× normal (median ${formatUsd(medianRisk)}) — jaga ukuran risiko seragam 0.5%–1%.`,
        );
      }
    }
  } else if (correlatedClusters > 0) {
    leaks.push(
      `Sedang aktif ≥3 posisi searah bersamaan — kurangi eksposur ke maksimal 2 posisi searah.`,
    );
  }

  let verdictLabel = 'DATA AWAL';
  let verdictTone: JournalVerdictTone = 'neutral';
  if (closed.length >= 3) {
    if (
      expectancyR < 0 ||
      profitFactor < 0.9 ||
      currentLossStreak >= 3 ||
      (winRate < 30 && profitFactor < 1.2)
    ) {
      verdictLabel = 'STOP & AUDIT';
      verdictTone = 'danger';
    } else if (leaks.length >= 2 || profitFactor < 1.35 || expectancyR < 0.15) {
      verdictLabel = 'PERLU SELEKSI';
      verdictTone = 'warn';
    } else {
      verdictLabel = 'EDGE SEHAT';
      verdictTone = 'good';
    }
  }

  let recommendation =
    'Catat minimal 3–5 trade selesai agar Strategy Optimizer memetakan pola edge & kebocoran PnL Anda.';
  if (closed.length >= 2) {
    if (verdictTone === 'danger') {
      recommendation = `Banyak setup bocor (WR ${winRate.toFixed(0)}% · PF ${profitFactor.toFixed(2)} · ${expectancyR >= 0 ? '+' : ''}${expectancyR.toFixed(2)}R). Pangkas ke 1–2 setup terbaik/hari (4H, OB+FVG/S-R Flip, searah HTF) dengan risiko 0.5%.`;
    } else if (expectancyR < 0) {
      recommendation = `Expectancy ${expectancyR.toFixed(2)}R (negatif). Seleksi ketat hanya Grade A / A+ (PF ≥ 1.40) & minimal TP1 ≥ 1.5R.`;
    } else if (longWr > shortWr + 15 && longPnl >= shortPnl) {
      recommendation = `Edge LONG (${longWr.toFixed(0)}% WR, ${formatUsd(longPnl, true)}) unggul atas SHORT (${shortWr.toFixed(0)}% WR). Fokus risiko utama di LONG searah HTF.`;
    } else if (shortWr > longWr + 15 && shortPnl >= longPnl) {
      recommendation = `Eksekusi SHORT (${shortWr.toFixed(0)}% WR, ${formatUsd(shortPnl, true)}) lebih tajam. Perketat konfirmasi sebelum masuk LONG.`;
    } else if (leaks.length > 0) {
      recommendation = `Profitable namun masih ada ${leaks.length} titik bocor. Tutup kebocoran teratas dulu agar expectancy makin konsisten.`;
    } else {
      recommendation = `Konsistensi solid (PF ${profitFactor.toFixed(2)} · Payoff ${payoffRatio.toFixed(1)}x · Expectancy ${expectancyR >= 0 ? '+' : ''}${expectancyR.toFixed(2)}R). Pertahankan TP1 40%+BE & disiplin risiko.`;
    }
  }

  return {
    closedCount: closed.length,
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
    currentLossStreak,
    maxLossStreak,
    tightSlLosses,
    counterTrendLosses,
    verdictLabel,
    verdictTone,
    bestTfSummary: bestTf
      ? `${bestTf.label} (${bestTf.winRate.toFixed(0)}% WR · ${formatUsd(bestTf.pnlUsdt, true)})`
      : null,
    worstTfSummary: worstTf
      ? `${worstTf.label} (${worstTf.winRate.toFixed(0)}% WR · ${formatUsd(worstTf.pnlUsdt, true)})`
      : null,
    poiBreakdown,
    htfBreakdown,
    sourceBreakdown,
    leaks,
    recommendation,
  };
}
