import type {
  AutoSignalConfig,
  AutoSignalLog,
  BacktestGrade,
  BacktestResult,
  BacktestStrategyId,
  Candle,
  Coin,
  FuturesScanCandidateAudit,
  FuturesScanFunnel,
  FuturesScanReport,
  FuturesSetupPattern,
  FuturesSignalTier,
  ScannerSensitivity,
  SpotFunnelCandidate,
  SpotFunnelReport,
  SpotSetup,
  TradeDirection,
  TradeSetup,
} from '../types';
import { fetchBinanceKlines } from './adapters/binanceAdapter';
import { getMacroAndUnlockEvents } from './adapters/calendarAdapter';
import { fetchTop100Tokenomics } from './adapters/coinGeckoAdapter';
import {
  fetchBulkPerpMetricsMap,
  fetchDerivativesSnapshot,
} from './adapters/derivativesAdapter';
import {
  computeHyperliquidConsensus,
  fetchHyperliquidWhaleSnapshots,
} from './adapters/hyperliquidWhaleAdapter';
import { fetchOnChainSpotWhaleAccumulations } from './adapters/onChainSpotWhaleAdapter';
import { runBacktest } from './backtestEngine';
import {
  type HtfRegimeAnalysis,
  type PoiAnalysisResult,
  type PoiZone,
  type ZoneReactionAnalysis,
  buildTechnicalSummary,
  calculateADX,
  calculateATR,
  calculateBollingerBands,
  calculateCandleVolumeRatio,
  calculateEMA,
  calculateMACD,
  calculateRSI,
  calculateRollingVWAP,
  detectMarketStructure,
  detectPoiZones,
  detectRsiDivergence,
  detectSupportResistance,
  evaluateHtfRegime,
  evaluateSingleTimeframeTrend,
  evaluateZoneReaction,
} from './indicators';
import { buildSmartFuturesLevels } from './setupAdvisor';
import {
  SPOT_DCA_PROFILES,
  evaluateSpotEntryRegime,
  evaluateSpotQuality,
  generateSpotDcaPlan,
} from './spotScoring';
import { formatCompactUsd, generateId } from '../utils/format';
import {
  calculateFuturesRisk,
  getRecommendedAtrMultiplier,
} from '../utils/riskCalc';

const GRADE_RANK: Record<BacktestGrade, number> = {
  C: 1,
  B: 2,
  'B+': 3,
  A: 4,
  'A+': 5,
};

function getHigherTimeframe(tf: '15m' | '1h' | '4h'): '1h' | '4h' | '1d' {
  if (tf === '15m') return '1h';
  if (tf === '1h') return '4h';
  return '1d';
}

function mapRuleToStrategy(rule: AutoSignalConfig['rule']): BacktestStrategyId {
  if (rule === 'MOMENTUM_BREAKOUT') return 'breakout_volume';
  if (rule === 'RSI_OVERSOLD_BOUNCE') return 'rsi_reversal';
  if (rule === 'EMA_PULLBACK') return 'ema_pullback';
  return 'high_conviction';
}

async function runInBatches<T, R>(
  items: T[],
  batchSize: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results: R[] = [];
  for (let i = 0; i < items.length; i += batchSize) {
    const chunk = items.slice(i, i + batchSize);
    const chunkResults = await Promise.all(chunk.map((item, idx) => worker(item, i + idx)));
    results.push(...chunkResults);
  }
  return results;
}

export interface FuturesProScanOutput {
  report: FuturesScanReport;
  signals: Array<{
    log: AutoSignalLog;
    setup: TradeSetup;
  }>;
}

interface SensitivityThresholds {
  tierAPlusMinScore: number;
  tierAMinScore: number;
  tierBMinScore: number;
  maxPoiDistAPlus: number;
  maxPoiDistA: number;
  maxPoiDistB: number;
  minRrToOppA: number;
  minBtTradesA: number;
  minBtPfA: number;
  allowLimitedOosInA: boolean;
  hardRejectCounterBtc: boolean;
}

export function getSensitivityThresholds(
  sensitivity: ScannerSensitivity = 'BALANCED',
  timeframe: '15m' | '1h' | '4h' = '4h',
): SensitivityThresholds {
  const is4h = timeframe === '4h';
  if (sensitivity === 'STRICT') {
    return {
      tierAPlusMinScore: 82,
      tierAMinScore: 72,
      tierBMinScore: 62,
      maxPoiDistAPlus: is4h ? 3.5 : 2.8,
      maxPoiDistA: is4h ? 4.0 : 3.2,
      maxPoiDistB: is4h ? 5.2 : 4.2,
      minRrToOppA: 1.25,
      minBtTradesA: 4,
      minBtPfA: 1.2,
      allowLimitedOosInA: false,
      hardRejectCounterBtc: true,
    };
  }
  if (sensitivity === 'AGGRESSIVE') {
    return {
      tierAPlusMinScore: 74,
      tierAMinScore: 60,
      tierBMinScore: 50,
      maxPoiDistAPlus: is4h ? 4.6 : 3.8,
      maxPoiDistA: is4h ? 5.6 : 4.6,
      maxPoiDistB: is4h ? 7.0 : 5.8,
      minRrToOppA: 0.95,
      minBtTradesA: 2,
      minBtPfA: 0.95,
      allowLimitedOosInA: true,
      hardRejectCounterBtc: false,
    };
  }
  // BALANCED (Default)
  return {
    tierAPlusMinScore: 78,
    tierAMinScore: 65,
    tierBMinScore: 55,
    maxPoiDistAPlus: is4h ? 4.0 : 3.2,
    maxPoiDistA: is4h ? 4.8 : 3.8,
    maxPoiDistB: is4h ? 6.2 : 5.0,
    minRrToOppA: 1.05,
    minBtTradesA: 3,
    minBtPfA: 1.05,
    allowLimitedOosInA: true,
    hardRejectCounterBtc: false,
  };
}

function classifyPoiPattern(zone: PoiZone): FuturesSetupPattern {
  if (zone.kind === 'OB') {
    return zone.hasFvgConfluence ? 'OB_FVG' : 'OB';
  }
  if (zone.kind === 'SR_FLIP') return 'SR_FLIP';
  if (zone.kind === 'EMA_VWAP') return 'EMA_VWAP_PULLBACK';
  if (zone.kind === 'OTE') return 'OTE';
  return 'FVG_ONLY';
}

function selectMultiRegimePoi(
  poiAnalysis: PoiAnalysisResult,
  direction: TradeDirection,
  adx: number,
  emaTrendAligned: boolean,
  hasSweepOrDiv: boolean,
  maxPoiDistB: number,
): { zone: PoiZone; pattern: FuturesSetupPattern } {
  const zones = direction === 'LONG' ? poiAnalysis.bullishZones : poiAnalysis.bearishZones;
  const fallback = direction === 'LONG' ? poiAnalysis.bestLongPoi : poiAnalysis.bestShortPoi;

  // Score each candidate across 3 proven regimes: (1) OB+FVG/OB, (2) S-R Flip, (3) EMA20/VWAP Pullback
  const scoreZone = (z: PoiZone): number => {
    const absDist = Math.abs(z.distancePercent);
    const distPenalty = absDist > maxPoiDistB ? (absDist - maxPoiDistB) * 6 : absDist * 1.4;
    if (z.kind === 'OB' && z.hasFvgConfluence) return 100 - distPenalty;
    if (z.kind === 'OB') return 88 - distPenalty;
    if (z.kind === 'SR_FLIP') return 86 - distPenalty;
    if (z.kind === 'EMA_VWAP') {
      // Dynamic EMA20/VWAP pullback shines when trend is strong
      return (emaTrendAligned && adx >= 18 ? 83 : 72) - distPenalty;
    }
    if (z.kind === 'OTE') return 78 - distPenalty;
    // FVG Only penalized unless Sweep/Div confirms it
    return (hasSweepOrDiv ? 76 : 56) - distPenalty;
  };

  const best = [...zones].sort((a, b) => scoreZone(b) - scoreZone(a))[0] ?? fallback;
  return {
    zone: best,
    pattern: classifyPoiPattern(best),
  };
}

function evaluateFuturesDirectionScore(
  direction: TradeDirection,
  closed: Candle[],
  htfRegime: HtfRegimeAnalysis,
  btcHtfTrend: 'Bullish' | 'Bearish' | 'Sideways',
  rule: AutoSignalConfig['rule'],
  timeframe: '15m' | '1h' | '4h',
  symbol: string,
  rsVsBtc24h: number,
  poiAnalysis: PoiAnalysisResult,
  zoneReaction: ZoneReactionAnalysis,
  maxPoiDistB: number,
  fundingRate8h?: number,
  btc1dTrend?: 'Bullish' | 'Bearish' | 'Sideways',
): {
  score: number;
  rsi14: number;
  adx14: number;
  volumeRatio: number;
  atr14: number;
  atrPercent: number;
  ema20: number;
  ema50: number;
  supports: number[];
  resistances: number[];
  btcAligned: boolean;
  htfAligned: boolean;
  structureValid: boolean;
  volatilityOk: boolean;
  selectedPoi: PoiZone;
  patternType: FuturesSetupPattern;
  hasSweepOrDiv: boolean;
  isBounceSetup: boolean;
  isStrongBounce: boolean;
  bounceBadge?: string;
  recommendedRiskPct: number;
  rejectionProofs: string[];
  regimeWarning?: string;
  reasons: string[];
  warnings: string[];
  fatalReject?: string;
} {
  const lastBar = closed[closed.length - 1];
  const prevBar = closed[closed.length - 2] ?? lastBar;
  const close = lastBar.close;

  const ema20Arr = calculateEMA(closed, 20);
  const ema50Arr = calculateEMA(closed, 50);
  const ema200Arr = calculateEMA(closed, Math.min(200, closed.length - 1));
  const rsiArr = calculateRSI(closed, 14);
  const atrArr = calculateATR(closed, 14);
  const macdArr = calculateMACD(closed, 12, 26, 9);
  const adxRes = calculateADX(closed, 14);
  const vwap = calculateRollingVWAP(closed, 24);
  const bb = calculateBollingerBands(closed, 20, 2);
  const volumeRatio = calculateCandleVolumeRatio(closed, 20);
  const structure = detectMarketStructure(closed);
  const divergence = detectRsiDivergence(closed, rsiArr);
  const { supports, resistances } = detectSupportResistance(closed);

  const ema20 = ema20Arr[ema20Arr.length - 1]?.value ?? close;
  const ema50 = ema50Arr[ema50Arr.length - 1]?.value ?? close;
  const ema200 = ema200Arr[ema200Arr.length - 1]?.value ?? ema50;
  const rsi14 = rsiArr[rsiArr.length - 1]?.value ?? 50;
  const prevRsi = rsiArr[rsiArr.length - 2]?.value ?? rsi14;
  const atr14 = atrArr[atrArr.length - 1]?.value ?? close * 0.015;
  const atrPercent = Number(((atr14 / Math.max(close, 1e-9)) * 100).toFixed(2));
  const macdCur = macdArr[macdArr.length - 1];
  const macdPrev = macdArr[macdArr.length - 2];

  const isLong = direction === 'LONG';
  const htfTrend = htfRegime.trend;
  const reasons: string[] = [];
  const warnings: string[] = [];
  let score = 0;

  const btcAligned =
    symbol === 'BTCUSDT' ||
    btcHtfTrend === 'Sideways' ||
    (isLong && btcHtfTrend === 'Bullish') ||
    (!isLong && btcHtfTrend === 'Bearish');

  const htfAligned = (isLong && htfTrend === 'Bullish') || (!isLong && htfTrend === 'Bearish');
  const atHtfRangeExtreme =
    (isLong && htfRegime.isAtRangeBottom) || (!isLong && htfRegime.isAtRangeTop);

  const hasSweep =
    (isLong && poiAnalysis.liquiditySweep === 'BULLISH_SWEEP') ||
    (!isLong && poiAnalysis.liquiditySweep === 'BEARISH_SWEEP');
  const matchingDiv =
    (isLong && divergence === 'BULLISH') || (!isLong && divergence === 'BEARISH');
  const hasSweepOrDiv = hasSweep || matchingDiv;

  // EMA trend alignment: allow healthy pullback between EMA20 and EMA50 (fixes old hard-reject contradiction!)
  const emaRibbonAligned = isLong ? ema20 > ema50 : ema20 < ema50;
  const emaFullBull = close > ema20 && ema20 > ema50;
  const emaFullBear = close < ema20 && ema20 < ema50;
  const healthyPullbackZone = isLong
    ? ema20 > ema50 && close >= ema50 * 0.992
    : ema20 < ema50 && close <= ema50 * 1.008;

  const { zone: baseSelectedPoi, pattern: basePatternType } = selectMultiRegimePoi(
    poiAnalysis,
    direction,
    adxRes.adx,
    emaRibbonAligned,
    hasSweepOrDiv,
    maxPoiDistB,
  );

  // Detect active Demand Bounce (LONG) or Supply Rejection (SHORT) with concrete proof
  const isBounceSetup = isLong ? zoneReaction.isDemandBounce : zoneReaction.isSupplyRejection;
  const isStrongBounce = isLong
    ? zoneReaction.isStrongDemandBounce
    : zoneReaction.isStrongSupplyRejection;
  const rejectionProofs = isLong
    ? zoneReaction.demandRejectionProofs
    : zoneReaction.supplyRejectionProofs;

  const selectedPoi = isBounceSetup
    ? isLong
      ? zoneReaction.demandZone
      : zoneReaction.supplyZone
    : baseSelectedPoi;
  const patternType: FuturesSetupPattern = isBounceSetup
    ? isLong
      ? 'DEMAND_BOUNCE'
      : 'SUPPLY_REJECTION'
    : basePatternType;

  const recommendedRiskPct = isBounceSetup
    ? isStrongBounce || htfAligned || atHtfRangeExtreme
      ? 1.0
      : 0.5
    : 1.0;

  const bounceBadge = isBounceSetup
    ? isLong
      ? isStrongBounce
        ? 'DEMAND BOUNCE (KUAT · 1%)'
        : 'DEMAND BOUNCE (0.5%)'
      : isStrongBounce
        ? 'SUPPLY REJECT (KUAT · 1%)'
        : 'SUPPLY REJECT (0.5%)'
    : undefined;

  let regimeWarning: string | undefined;

  // 1. HTF Trend / Sideways Range Alignment (max 18 pts)
  if (htfAligned) {
    score += 18;
    reasons.push(`HTF ${htfRegime.timeframe.toUpperCase()} ${htfTrend}`);
  } else if (htfRegime.isSideways) {
    regimeWarning = `HTF ${htfRegime.timeframe.toUpperCase()} Sideways (ADX ${htfRegime.adx}) — Mode Range`;
    if (atHtfRangeExtreme) {
      score += 10;
      reasons.push(`Mode Range Ekstrem ${isLong ? 'Support' : 'Resistance'} (${htfRegime.rangePositionPct}%)`);
      warnings.push(regimeWarning);
    } else {
      warnings.push(`${regimeWarning} · tengah range (${htfRegime.rangePositionPct}%)`);
    }
  } else if (rule === 'RSI_OVERSOLD_BOUNCE' && hasSweepOrDiv) {
    score += 7;
    warnings.push(`Counter-HTF ${htfTrend} (reversal)`);
  } else {
    warnings.push(`Melawan HTF ${htfRegime.timeframe.toUpperCase()} (${htfTrend})`);
  }

  // 2. Multi-Regime POI Pattern Quality (max 16 pts + 3 sweep; FVG Only penalized -10 unless Sweep/Div)
  if (patternType === 'DEMAND_BOUNCE' || patternType === 'SUPPLY_REJECTION') {
    score += isStrongBounce ? 16 : 11;
    reasons.push(
      `${isLong ? 'Demand Bounce' : 'Supply Reject'} (${rejectionProofs.slice(0, 2).join(' + ')})`,
    );
    // Only give reversal credit when BTC is aligned (never over-boost counter-BTC bounces)
    if (!htfAligned && !htfRegime.isSideways) {
      if (btcAligned) {
        score += isStrongBounce ? 6 : 3;
      }
      warnings.push(
        `Counter-Trend ${isLong ? 'Demand Bounce' : 'Supply Reject'} — ambil TP1/TP2 realistis di EMA20/${isLong ? 'Supply' : 'Demand'} terdekat (Risk ${recommendedRiskPct}%)`,
      );
    } else {
      score += 6;
    }
  } else if (patternType === 'OB_FVG') {
    score += 16;
    reasons.push('OB + FVG Confluence');
  } else if (patternType === 'SR_FLIP') {
    score += 13;
    reasons.push('S-R Flip Retest');
  } else if (patternType === 'OB') {
    score += 12;
    reasons.push('Order Block (OB)');
  } else if (patternType === 'EMA_VWAP_PULLBACK') {
    score += emaRibbonAligned && adxRes.adx >= 20 ? 9 : 5;
    reasons.push('Pullback EMA20/VWAP');
  } else if (patternType === 'OTE') {
    score += 9;
    reasons.push('Fibonacci OTE');
  } else if (patternType === 'FVG_ONLY') {
    if (hasSweepOrDiv) {
      score += 6;
      reasons.push(`FVG + ${hasSweep ? 'Liquidity Sweep' : 'RSI Div'}`);
    } else {
      score -= 10;
      warnings.push('FVG Only tanpa OB/S-R Flip (-10 poin)');
    }
  }

  if (hasSweep) {
    score += 3;
    reasons.push(isLong ? 'Bullish Sweep' : 'Bearish Sweep');
  }

  // 3. EMA Ribbon + Market Structure + ADX (max 16 pts)
  if ((isLong && emaFullBull) || (!isLong && emaFullBear)) {
    score += 7;
    if ((isLong && close > ema200) || (!isLong && close < ema200)) {
      score += 2;
    }
  } else if (healthyPullbackZone) {
    // Healthy pullback toward EMA20/EMA50 inside active trend gets solid credit (not rejected!)
    score += 6;
    reasons.push('Pullback Sehat EMA20/50');
  } else if (rule === 'RSI_OVERSOLD_BOUNCE' || atHtfRangeExtreme) {
    score += 3;
  }

  const structureAligned =
    (isLong && (structure.structure === 'UPTREND_HH_HL' || structure.bosBullish)) ||
    (!isLong && (structure.structure === 'DOWNTREND_LH_LL' || structure.bosBearish));
  if (structureAligned) {
    score += 3;
    if (structure.bosBullish || structure.bosBearish) {
      reasons.push(isLong ? 'Bullish BOS' : 'Bearish BOS');
    }
  }

  const diAligned = isLong ? adxRes.plusDI > adxRes.minusDI : adxRes.minusDI > adxRes.plusDI;
  if (adxRes.adx >= 22 && diAligned) {
    score += 4;
    reasons.push(`ADX ${adxRes.adx}`);
  } else if (adxRes.adx >= 16 && diAligned) {
    score += 2;
  } else if ((rule === 'RSI_OVERSOLD_BOUNCE' || atHtfRangeExtreme) && adxRes.adx < 24) {
    score += 2;
  }

  // 4. Momentum (RSI + Divergence + MACD) & Volume/VWAP (max 15 pts)
  if (rule === 'RSI_OVERSOLD_BOUNCE') {
    if (isLong && (rsi14 <= 38 || (prevRsi < 35 && rsi14 > prevRsi))) {
      score += 5;
      reasons.push(`RSI Oversold ${rsi14.toFixed(0)}`);
    } else if (!isLong && (rsi14 >= 62 || (prevRsi > 65 && rsi14 < prevRsi))) {
      score += 5;
      reasons.push(`RSI Overbought ${rsi14.toFixed(0)}`);
    }
  } else {
    if (isLong && rsi14 >= 44 && rsi14 <= 69) {
      score += 4;
    } else if (!isLong && rsi14 >= 31 && rsi14 <= 56) {
      score += 4;
    } else if (isLong && rsi14 >= 36 && rsi14 < 44 && rsi14 >= prevRsi) {
      score += 2;
    } else if (!isLong && rsi14 > 56 && rsi14 <= 64 && rsi14 <= prevRsi) {
      score += 2;
    }
  }
  if (matchingDiv) {
    score += 3;
    reasons.push(isLong ? 'Bullish RSI Div' : 'Bearish RSI Div');
  }

  if (macdCur && macdPrev) {
    const macdExpand = isLong
      ? macdCur.histogram > 0 && macdCur.histogram >= macdPrev.histogram
      : macdCur.histogram < 0 && macdCur.histogram <= macdPrev.histogram;
    const macdTurn = isLong
      ? macdCur.histogram > macdPrev.histogram
      : macdCur.histogram < macdPrev.histogram;
    if (macdExpand) score += 4;
    else if (macdTurn) score += 2;
  }

  const vwapAligned = isLong ? close >= vwap * 0.996 : close <= vwap * 1.004;
  if (vwapAligned) score += 2;
  if (volumeRatio >= 1.3) {
    score += 2;
    reasons.push(`Vol ${volumeRatio.toFixed(1)}x`);
  } else if (volumeRatio >= 1.0) {
    score += 1;
  }

  // Soft penalties (instead of fatal hard-rejects!) for chasing / opposite wick
  const distFromEma20Atr = atr14 > 0 ? Math.abs(close - ema20) / atr14 : 0;
  if (
    (isLong && (distFromEma20Atr > 2.4 || rsi14 > 74 || bb.percentB > 1.03)) ||
    (!isLong && (distFromEma20Atr > 2.4 || rsi14 < 26 || bb.percentB < -0.03))
  ) {
    score -= 6;
    warnings.push('Harga jauh dari EMA20 — wajib Limit POI');
  }

  const barRange = Math.max(lastBar.high - lastBar.low, 1e-9);
  const upperWickRatio = (lastBar.high - Math.max(lastBar.open, lastBar.close)) / barRange;
  const lowerWickRatio = (Math.min(lastBar.open, lastBar.close) - lastBar.low) / barRange;
  if (barRange >= atr14 * 1.1) {
    if (isLong && upperWickRatio >= 0.62 && lastBar.close < lastBar.open) {
      score -= 5;
      warnings.push('Wick atas bar terakhir panjang');
    } else if (!isLong && lowerWickRatio >= 0.62 && lastBar.close > lastBar.open) {
      score -= 5;
      warnings.push('Wick bawah bar terakhir panjang');
    }
  }

  // Rule alignment bonuses (weighted instead of hard-kill!)
  if (rule === 'MOMENTUM_BREAKOUT') {
    const breakOk = isLong
      ? (structure.bosBullish || lastBar.close > prevBar.high) && volumeRatio >= 1.1
      : (structure.bosBearish || lastBar.close < prevBar.low) && volumeRatio >= 1.1;
    if (breakOk) {
      score += 4;
      reasons.push('Konfirmasi Breakout + Vol');
    } else {
      score -= 5;
    }
  } else if (rule === 'EMA_PULLBACK') {
    const pullbackOk = isLong
      ? ema20 > ema50 && lastBar.low <= ema20 * 1.015 && lastBar.close >= ema50
      : ema20 < ema50 && lastBar.high >= ema20 * 0.985 && lastBar.close <= ema50;
    if (pullbackOk) score += 4;
    else score -= 4;
  }

  // 5. BTC Macro + Relative Strength vs BTC + Funding Rate (max 13 pts)
  if (btcAligned) {
    score += symbol !== 'BTCUSDT' && btcHtfTrend === 'Sideways' ? 2 : 4;
  }
  if (symbol === 'BTCUSDT') {
    score += 2;
  } else if (isLong) {
    if (rsVsBtc24h >= 1.5) {
      score += 5;
      reasons.push(`RS +${rsVsBtc24h.toFixed(1)}% vs BTC`);
    } else if (rsVsBtc24h >= 0) {
      score += 2;
    } else if (rsVsBtc24h <= -3.0) {
      score -= 4;
    }
  } else {
    if (rsVsBtc24h <= -1.5) {
      score += 5;
      reasons.push(`RS ${rsVsBtc24h.toFixed(1)}% vs BTC`);
    } else if (rsVsBtc24h <= 0) {
      score += 2;
    } else if (rsVsBtc24h >= 3.0) {
      score -= 4;
    }
  }

  if (fundingRate8h !== undefined && Number.isFinite(fundingRate8h)) {
    if (isLong && fundingRate8h <= 0.015 && fundingRate8h >= -0.04) {
      score += 4;
    } else if (!isLong && fundingRate8h >= -0.015 && fundingRate8h <= 0.04) {
      score += 4;
    } else if ((isLong && fundingRate8h >= 0.035) || (!isLong && fundingRate8h <= -0.035)) {
      score -= 4;
      warnings.push(`Funding agak panas (${fundingRate8h.toFixed(3)}%)`);
    }
  }

  // === OPPOSING-ZONE CROWDING GUARD (Prevent Shorting into Demand or Longing into Supply!) ===
  let fatalReject: string | undefined;
  if (!isLong && zoneReaction.atDemandZone) {
    if (zoneReaction.isDemandBounce) {
      fatalReject = `Harga sedang reject di Area Demand (${zoneReaction.demandRejectionProofs[0]}) — jangan Short di dasar!`;
    } else if (zoneReaction.distToDemandPct <= 1.2 && Math.abs(selectedPoi.distancePercent) >= 2.0) {
      score -= 18;
      warnings.unshift(
        `Harga sudah menyentuh Area Demand (jarak ${zoneReaction.distToDemandPct}%) — sisa ruang turun sempit, hindari kejar Short!`,
      );
    }
  } else if (isLong && zoneReaction.atSupplyZone) {
    if (zoneReaction.isSupplyRejection) {
      fatalReject = `Harga sedang reject di Area Supply (${zoneReaction.supplyRejectionProofs[0]}) — jangan Long di pucuk!`;
    } else if (zoneReaction.distToSupplyPct <= 1.2 && Math.abs(selectedPoi.distancePercent) >= 2.0) {
      score -= 18;
      warnings.unshift(
        `Harga sudah menyentuh Area Supply (jarak ${zoneReaction.distToSupplyPct}%) — sisa ruang naik sempit`,
      );
    }
  }

  // === ONLY FATAL SAFETY HARD-REJECTS ===
  const maxAtrPct = timeframe === '4h' ? 8.5 : 5.5;
  const volatilityOk = atrPercent >= 0.35 && atrPercent <= maxAtrPct;
  if (!fatalReject && !volatilityOk) {
    fatalReject =
      atrPercent < 0.35
        ? `Volatilitas terlalu mati (ATR ${atrPercent}% < 0.35%)`
        : `Volatilitas anomali ekstrem (ATR ${atrPercent}% > ${maxAtrPct}%)`;
  }

  if (!fatalReject && fundingRate8h !== undefined && Number.isFinite(fundingRate8h)) {
    if (isLong && fundingRate8h >= 0.06) {
      fatalReject = `Funding ekstrem (+${fundingRate8h.toFixed(3)}%/8h — rawan Long Squeeze)`;
    } else if (!isLong && fundingRate8h <= -0.06) {
      fatalReject = `Funding ekstrem (${fundingRate8h.toFixed(3)}%/8h — rawan Short Squeeze)`;
    }
  }

  // Block trend-following strictly in the middle 50% of an HTF Sideways range (allow extremes <=25% / >=75% or confirmed Demand/Supply Bounce)
  if (!fatalReject && htfRegime.isSideways && !atHtfRangeExtreme && !isBounceSetup) {
    fatalReject = `HTF ${htfRegime.timeframe.toUpperCase()} Sideways (ADX ${htfRegime.adx}) — harga di tengah range (${htfRegime.rangePositionPct}%), tunggu ekstrem Support/Resistance`;
  }

  const structureValid =
    !fatalReject &&
    (htfAligned || (htfRegime.isSideways && atHtfRangeExtreme) || hasSweepOrDiv || isBounceSetup) &&
    (emaRibbonAligned ||
      structureAligned ||
      patternType === 'OB_FVG' ||
      patternType === 'SR_FLIP' ||
      isBounceSetup ||
      hasSweepOrDiv);

  // 1H Execution Guardrail: mirror setupAdvisor penalties so Scanner Pro doesn't over-score 1H noise
  if (timeframe === '1h') {
    score -= 10;
    if (!hasSweepOrDiv) {
      score -= 6;
      warnings.unshift('TF 1H wajib konfirmasi Sweep/RSI Divergence agar tidak fakeout');
    }
    if (
      btc1dTrend &&
      ((isLong && btc1dTrend === 'Bearish') || (!isLong && btc1dTrend === 'Bullish'))
    ) {
      score -= 8;
      warnings.unshift(`TF 1H melawan tren BTC 1D (${btc1dTrend}) — risiko fakeout tinggi`);
    }
  }

  return {
    score: Math.max(0, Math.min(100, Math.round(score))),
    rsi14: Number(rsi14.toFixed(1)),
    adx14: adxRes.adx,
    volumeRatio,
    atr14,
    atrPercent,
    ema20,
    ema50,
    supports,
    resistances,
    btcAligned,
    htfAligned,
    structureValid,
    volatilityOk,
    selectedPoi,
    patternType,
    hasSweepOrDiv,
    isBounceSetup,
    isStrongBounce,
    bounceBadge,
    recommendedRiskPct,
    rejectionProofs,
    regimeWarning,
    reasons: reasons.slice(0, 5),
    warnings,
    fatalReject,
  };
}

/**
 * Multi-Regime Tiered Weighted Futures Pro Scanner (LONG & SHORT):
 * 1) Liquid Futures Universe (Top 40 pairs, batch 6) + 1000 candles on 4H (750 on 1H/15m)
 * 2) HTF Regime Guard (Sideways ADX < 19 -> Mode Range Extremes only) + Funding/OI + Whale HL
 * 3) Multi-Regime Pattern Detection: OB+FVG Confluence, S-R Flip Retest, EMA20/VWAP Dynamic Pullback (+ FVG Only penalty)
 * 4) Weighted 0–100 Scoring with 3 Clear Output Tiers:
 *    - Tier A+ (>=78 Balanced): High Conviction -> Telegram + Auto-Save + UI
 *    - Tier A  (65-77 Balanced): Executable Setup (allows LIMITED OOS w/ warning) -> Telegram + Auto-Save + UI
 *    - Tier B  (55-64 Balanced): Watchlist / Developing -> UI Scanner ONLY
 * 5) Transparent Filter Funnel Counter + Sensitivity Presets (Strict / Balanced / Aggressive)
 */
export async function runFuturesProScan(
  coins: Coin[],
  coinsMap: Record<string, Coin>,
  watchlist: string[],
  cooldowns: Record<string, number>,
  config: AutoSignalConfig,
  onProgress?: (label: string, pct: number) => void,
): Promise<FuturesProScanOutput> {
  const now = Date.now();
  const cooldownMs = config.cooldownSeconds * 1000;
  const htfTimeframe = getHigherTimeframe(config.timeframe);
  const sensitivity: ScannerSensitivity = config.sensitivity ?? 'BALANCED';
  const preset = getSensitivityThresholds(sensitivity, config.timeframe);
  const watchSet = new Set(watchlist);
  const klineLimit = config.timeframe === '4h' ? 1000 : 750;
  const atrMul = getRecommendedAtrMultiplier(config.timeframe);

  onProgress?.(`Menyaring likuiditas Futures (Mode ${sensitivity} · TF ${config.timeframe.toUpperCase()})...`, 8);

  // Exclude tokenized equity/ETF, commodity gold, and wrapped staking derivatives
  const EXCLUDED_FUTURES_BASES = new Set([
    'NVDAB', 'TSLAB', 'AAPLB', 'AMZNB', 'MSFTB', 'METAB', 'GOOGLB', 'MSTRB', 'COINB',
    'SOXLB', 'SOXSB', 'SKHYB', 'KORUB', 'QQQB', 'SPYB', 'SLVB', 'GLDB', 'INTCB', 'AMDB', 'PLTRB',
    'PAXG', 'XAUT', 'WBTC', 'WBETH', 'BETH', 'STETH',
  ]);

  let universe = coins.filter((c) => {
    if (!c.hasFutures) return false;
    if (EXCLUDED_FUTURES_BASES.has(c.baseAsset)) return false;
    if (config.universeScope === 'WATCHLIST') {
      return watchSet.has(c.symbol);
    }
    return c.quoteVolume24h >= config.minVolume24hUsd;
  });

  if (config.universeScope === 'TOP_100') {
    universe = [...universe].sort((a, b) => b.quoteVolume24h - a.quoteVolume24h).slice(0, 100);
  }

  const offCooldown = universe.filter((c) => now - (cooldowns[c.symbol] ?? 0) >= cooldownMs);
  const btcCoin = coinsMap.BTCUSDT;
  const btcChange24h = btcCoin?.priceChangePercent24h ?? 0;

  const longPreScore = (c: Coin): number => {
    const volLog = Math.log10(Math.max(c.quoteVolume24h, 100_000));
    const range = Math.max(c.high24h - c.low24h, c.price * 0.005);
    const pos = (c.price - c.low24h) / range;
    const rs = c.priceChangePercent24h - btcChange24h;
    if (config.rule === 'RSI_OVERSOLD_BOUNCE') {
      const dipSweetSpot =
        c.priceChangePercent24h <= -1.5 && c.priceChangePercent24h >= -9 ? 10 : 2;
      return dipSweetSpot + (pos <= 0.35 ? 6 : 0) + volLog * 4;
    }
    const chg = c.priceChangePercent24h;
    const momScore =
      chg >= 0.5 && chg <= 8.5
        ? 12 - Math.abs(chg - 4.0) * 0.7
        : chg > 8.5 && chg <= 14
          ? 6
          : chg > 14
            ? -4
            : chg >= -2.0
              ? 5
              : -2;
    const healthyPullbackPos = pos >= 0.35 && pos <= 0.88 ? 6 : pos > 0.95 ? -2 : 2;
    const rsBonus = Math.max(-4, Math.min(6, rs * 0.9));
    return momScore + healthyPullbackPos + rsBonus + volLog * 4.2;
  };

  const shortPreScore = (c: Coin): number => {
    const volLog = Math.log10(Math.max(c.quoteVolume24h, 100_000));
    const range = Math.max(c.high24h - c.low24h, c.price * 0.005);
    const pos = (c.price - c.low24h) / range;
    const rs = c.priceChangePercent24h - btcChange24h;
    if (config.rule === 'RSI_OVERSOLD_BOUNCE') {
      const pumpSweetSpot =
        c.priceChangePercent24h >= 1.5 && c.priceChangePercent24h <= 9 ? 10 : 2;
      return pumpSweetSpot + (pos >= 0.65 ? 6 : 0) + volLog * 4;
    }
    const chg = c.priceChangePercent24h;
    const momScore =
      chg <= -0.5 && chg >= -8.5
        ? 12 - Math.abs(chg + 4.0) * 0.7
        : chg < -8.5 && chg >= -14
          ? 6
          : chg < -14
            ? -4
            : chg <= 2.0
              ? 5
              : -2;
    const healthyPullbackPos = pos >= 0.12 && pos <= 0.65 ? 6 : pos < 0.05 ? -2 : 2;
    const rsBonus = Math.max(-4, Math.min(6, -rs * 0.9));
    return momScore + healthyPullbackPos + rsBonus + volLog * 4.2;
  };

  // Expanded coverage: up to 40 liquid USDT-M pairs (Top 10 liquid majors + Watchlist + best LONG/SHORT candidates)
  const MAX_CANDIDATES = 40;
  const candidateMap = new Map<string, Coin>();
  const addCandidates = (list: Coin[], maxAdd: number) => {
    let added = 0;
    for (const c of list) {
      if (added >= maxAdd || candidateMap.size >= MAX_CANDIDATES) break;
      if (!candidateMap.has(c.symbol)) {
        candidateMap.set(c.symbol, c);
        added += 1;
      }
    }
  };

  if (config.universeScope === 'WATCHLIST') {
    addCandidates(
      [...offCooldown].sort((a, b) => b.quoteVolume24h - a.quoteVolume24h),
      MAX_CANDIDATES,
    );
  } else {
    const topLiquidMajors = [...offCooldown]
      .sort((a, b) => b.quoteVolume24h - a.quoteVolume24h)
      .slice(0, 10);
    const watchLiquid = offCooldown
      .filter((c) => watchSet.has(c.symbol))
      .sort((a, b) => b.quoteVolume24h - a.quoteVolume24h)
      .slice(0, 6);

    addCandidates(topLiquidMajors, 10);
    addCandidates(watchLiquid, 6);

    // Reserve dedicated slots for liquid coins currently testing 24h low / Demand zones (e.g., NEAR, ALGO)
    const demandDipPreScore = (c: Coin): number => {
      const volLog = Math.log10(Math.max(c.quoteVolume24h, 100_000));
      const range = Math.max(c.high24h - c.low24h, c.price * 0.005);
      const pos = (c.price - c.low24h) / range;
      const nearLowBonus = pos <= 0.32 ? 12 : pos <= 0.45 ? 6 : 0;
      const dipBonus = c.priceChangePercent24h <= -1.0 && c.priceChangePercent24h >= -12 ? 8 : 0;
      return nearLowBonus + dipBonus + volLog * 3.8;
    };

    if (config.directionFilter === 'LONG_ONLY') {
      addCandidates([...offCooldown].sort((a, b) => demandDipPreScore(b) - demandDipPreScore(a)), 10);
      addCandidates([...offCooldown].sort((a, b) => longPreScore(b) - longPreScore(a)), 14);
    } else if (config.directionFilter === 'SHORT_ONLY') {
      addCandidates([...offCooldown].sort((a, b) => shortPreScore(b) - shortPreScore(a)), 24);
    } else {
      addCandidates([...offCooldown].sort((a, b) => demandDipPreScore(b) - demandDipPreScore(a)), 8);
      addCandidates([...offCooldown].sort((a, b) => longPreScore(b) - longPreScore(a)), 8);
      addCandidates([...offCooldown].sort((a, b) => shortPreScore(b) - shortPreScore(a)), 8);
    }
    // Fill any remaining slots up to 40 with highest-volume pairs
    addCandidates([...offCooldown].sort((a, b) => b.quoteVolume24h - a.quoteVolume24h), MAX_CANDIDATES);
  }

  const rankedCandidates = Array.from(candidateMap.values()).slice(0, MAX_CANDIDATES);

  onProgress?.(`Cek HTF BTC (${htfTimeframe.toUpperCase()}), Funding & Konsensus Whale HL...`, 14);
  const [{ candles: btcHtfRaw }, bulkPerpMap, hlSnaps, btc1dExtra] = await Promise.all([
    fetchBinanceKlines('BTCUSDT', htfTimeframe, 120, btcCoin?.price),
    fetchBulkPerpMetricsMap(),
    fetchHyperliquidWhaleSnapshots().catch(() => []),
    config.timeframe === '1h'
      ? fetchBinanceKlines('BTCUSDT', '1d', 120, btcCoin?.price)
      : Promise.resolve(null),
  ]);
  const hlConsensusMap = new Map(
    computeHyperliquidConsensus(hlSnaps).map((row) => [row.symbol, row]),
  );
  const btcHtfClosed = btcHtfRaw.length > 2 ? btcHtfRaw.slice(0, -1) : btcHtfRaw;
  const btcHtfTrend = evaluateSingleTimeframeTrend(btcHtfClosed, htfTimeframe).trend;
  const btc1dTrend: 'Bullish' | 'Bearish' | 'Sideways' | undefined =
    config.timeframe === '1h'
      ? btc1dExtra && btc1dExtra.candles.length > 2
        ? evaluateSingleTimeframeTrend(btc1dExtra.candles.slice(0, -1), '1d').trend
        : undefined
      : htfTimeframe === '1d'
        ? btcHtfTrend
        : undefined;

  const calEvents = getMacroAndUnlockEvents(now);
  const imminentUnlockSymbols = new Set(
    calEvents
      .filter(
        (ev) =>
          ev.category === 'Token Unlock' &&
          ev.symbol &&
          (ev.unlockSupplyPercent ?? 0) >= 1.0 &&
          ev.timestamp >= now &&
          ev.timestamp - now <= 72 * 3600 * 1000,
      )
      .map((ev) => ev.symbol!),
  );
  const imminentHighMacro = calEvents.find(
    (ev) =>
      ev.category !== 'Token Unlock' &&
      ev.impact === 'High' &&
      ev.timestamp >= now &&
      ev.timestamp - now <= 4 * 3600 * 1000,
  );

  const emptyFunnel: FuturesScanFunnel = {
    universeLiquid: universe.length,
    evaluated: 0,
    volatilityOk: 0,
    structureValid: 0,
    poiReady: 0,
    tierAPlus: 0,
    tierA: 0,
    tierBWatchlist: 0,
  };

  if (rankedCandidates.length === 0) {
    return {
      report: {
        scannedAt: now,
        timeframe: config.timeframe,
        htfTimeframe,
        rule: config.rule,
        sensitivity,
        universeCount: universe.length,
        evaluatedCount: 0,
        passedCount: 0,
        tierAPlusCount: 0,
        tierACount: 0,
        tierBCount: 0,
        funnel: emptyFunnel,
        btcHtfTrend,
        audits: [],
      },
      signals: [],
    };
  }

  const primaryStrategy = mapRuleToStrategy(config.rule);
  let doneCount = 0;

  interface CandidateResult {
    audit: FuturesScanCandidateAudit;
    signal?: { log: AutoSignalLog; setup: TradeSetup };
    volatilityOk: boolean;
    structureValid: boolean;
    poiReady: boolean;
    rankWeight: number;
  }

  const evaluated = await runInBatches<Coin, CandidateResult>(
    rankedCandidates,
    6,
    async (coin) => {
      const [{ candles: primaryRaw }, { candles: htfRaw }] = await Promise.all([
        fetchBinanceKlines(coin.symbol, config.timeframe, klineLimit, coin.price),
        fetchBinanceKlines(coin.symbol, htfTimeframe, 120, coin.price),
      ]);

      doneCount += 1;
      onProgress?.(
        `Evaluasi Tiered ${klineLimit}b + Multi-Regime POI (${doneCount}/${rankedCandidates.length}: ${coin.baseAsset})...`,
        18 + Math.round((doneCount / rankedCandidates.length) * 76),
      );

      const closed = primaryRaw.length > 60 ? primaryRaw.slice(0, -1) : primaryRaw;
      const htfClosed = htfRaw.length > 35 ? htfRaw.slice(0, -1) : htfRaw;
      const htfRegime = evaluateHtfRegime(htfClosed, htfTimeframe);
      const htfTrend = htfRegime.trend;
      const poiAnalysis = detectPoiZones(closed, coin.price);
      const zoneReaction = evaluateZoneReaction(closed, coin.price, poiAnalysis);
      const rsVsBtc24h = Number((coin.priceChangePercent24h - btcChange24h).toFixed(2));
      const bulkMetric = bulkPerpMap.get(coin.symbol);
      let fundingRate8h = bulkMetric?.fundingRate8h;

      const longEval = evaluateFuturesDirectionScore(
        'LONG',
        closed,
        htfRegime,
        btcHtfTrend,
        config.rule,
        config.timeframe,
        coin.symbol,
        rsVsBtc24h,
        poiAnalysis,
        zoneReaction,
        preset.maxPoiDistB,
        fundingRate8h,
        btc1dTrend,
      );
      const shortEval = evaluateFuturesDirectionScore(
        'SHORT',
        closed,
        htfRegime,
        btcHtfTrend,
        config.rule,
        config.timeframe,
        coin.symbol,
        rsVsBtc24h,
        poiAnalysis,
        zoneReaction,
        preset.maxPoiDistB,
        fundingRate8h,
        btc1dTrend,
      );

      let chosenDir: TradeDirection = 'LONG';
      let chosenEval = longEval;

      if (config.directionFilter === 'SHORT_ONLY') {
        chosenDir = 'SHORT';
        chosenEval = shortEval;
      } else if (config.directionFilter === 'BOTH') {
        const longValid = !longEval.fatalReject;
        const shortValid = !shortEval.fatalReject;
        if (shortValid && !longValid) {
          chosenDir = 'SHORT';
          chosenEval = shortEval;
        } else if (longValid && !shortValid) {
          chosenDir = 'LONG';
          chosenEval = longEval;
        } else if (shortEval.score > longEval.score) {
          chosenDir = 'SHORT';
          chosenEval = shortEval;
        }
      }

      // Build Timeframe-Aware Anti-Wick POI Levels using the selected multi-regime POI zone
      const smartPoi = buildSmartFuturesLevels(
        closed,
        coin.price,
        chosenDir,
        atrMul,
        'POI_LIMIT',
        chosenEval.selectedPoi,
        coin.symbol,
        config.timeframe,
        {
          isCounterTrendBounce: chosenEval.isBounceSetup && !chosenEval.htfAligned,
        },
      );

      // Run Multi-Strategy Best-Fit Directional Backtest on 1000 (4H) / 750 (1H) bars
      const strategiesToCheck: BacktestStrategyId[] =
        config.rule === 'HIGH_CONVICTION'
          ? ['high_conviction', 'ema_pullback', 'smc_sweep']
          : [primaryStrategy];

      const btCandidates: BacktestResult[] = strategiesToCheck.map((st) =>
        runBacktest(closed, {
          symbol: coin.symbol,
          strategy: st,
          timeframe: config.timeframe,
          targetRR: 2.5,
          atrMultiplier: atrMul,
          feeRate: 0.001,
          slippageRate: 0.0004,
          directionFilter: chosenDir,
          exitMode: 'PARTIAL_BE',
        }),
      );

      const rankBt = (r: BacktestResult): number => {
        const oosAdj =
          r.oos.verdict === 'ROBUST'
            ? 12
            : r.oos.verdict === 'MODERATE'
              ? 6
              : r.oos.verdict === 'LIMITED'
                ? 2
                : r.oos.verdict === 'OVERFIT'
                  ? -10
                  : -4;
        return GRADE_RANK[r.grade] * 6 + Math.min(r.profitFactor, 3.5) * 8 + r.expectancyR * 12 + oosAdj;
      };
      const bt = [...btCandidates].sort((a, b) => rankBt(b) - rankBt(a))[0];

      // Start from technical + pattern score, then add weighted Backtest & OOS edge (max +14 pts)
      let adjustedScore = chosenEval.score;
      const warnings = [...chosenEval.warnings];
      const extraReasons: string[] = [];

      if (bt.grade === 'A+') adjustedScore += 10;
      else if (bt.grade === 'A') adjustedScore += 8;
      else if (bt.grade === 'B+') adjustedScore += 6;
      else if (bt.grade === 'B') adjustedScore += 3;
      else if (bt.totalTrades >= 4 && bt.profitFactor < 0.85) {
        adjustedScore -= 6;
        warnings.push(`BT ${chosenDir} lemah (PF ${bt.profitFactor})`);
      }

      if (bt.oos.verdict === 'ROBUST') {
        adjustedScore += 4;
        extraReasons.push(`OOS Robust (PF ${bt.oos.outOfSampleProfitFactor})`);
      } else if (bt.oos.verdict === 'MODERATE') {
        adjustedScore += 2;
        extraReasons.push(`OOS Moderat (${bt.oos.outOfSampleTrades}t)`);
      } else if (bt.oos.verdict === 'LIMITED') {
        warnings.push(`OOS Terbatas (${bt.totalTrades}t) — kurangi risiko ke 0.5%`);
      } else if (bt.oos.verdict === 'OVERFIT') {
        adjustedScore -= 10;
        warnings.push(`OOS Overfit (PF OOS ${bt.oos.outOfSampleProfitFactor})`);
      } else if (bt.totalTrades < 3) {
        adjustedScore -= 3;
        warnings.push(`Sampel BT minim (${bt.totalTrades}t)`);
      }

      // Hyperliquid Whale Consensus Confluence
      let whaleAligned: 'ALIGNED' | 'CONFLICT' | undefined;
      let whaleNote: string | undefined;
      const hlRow = hlConsensusMap.get(coin.symbol);
      if (hlRow && hlRow.longUsd + hlRow.shortUsd >= 5_000_000 && hlRow.dominancePct >= 70) {
        if (hlRow.dominantSide === chosenDir) {
          whaleAligned = 'ALIGNED';
          whaleNote = `🐋 Searah Whale HL (${hlRow.dominantSide} ${hlRow.dominancePct}%)`;
          adjustedScore += 3;
          extraReasons.push(whaleNote);
        } else {
          whaleAligned = 'CONFLICT';
          whaleNote = `⚠️ Lawan Whale HL (${hlRow.dominantSide} ${hlRow.dominancePct}%)`;
          adjustedScore -= 4;
          warnings.push(whaleNote);
        }
      }

      // BTC Alignment weighted guard
      const counterBtcBlocked =
        config.requireBtcAlignment &&
        !chosenEval.btcAligned &&
        (preset.hardRejectCounterBtc ||
          (chosenDir === 'LONG' ? rsVsBtc24h < 2.5 : rsVsBtc24h > -2.5));
      if (config.requireBtcAlignment && !chosenEval.btcAligned) {
        adjustedScore -= 10;
        warnings.push(`Melawan HTF BTC (${btcHtfTrend})`);
      }

      const slDist = Math.abs(smartPoi.avgEntry - smartPoi.stopLoss);
      const nearestSup = chosenEval.supports[0];
      const nearestRes = chosenEval.resistances[0];
      const opposingDist =
        chosenDir === 'LONG'
          ? nearestRes && nearestRes > smartPoi.avgEntry
            ? nearestRes - smartPoi.avgEntry
            : slDist * 2.5
          : nearestSup && nearestSup < smartPoi.avgEntry
            ? smartPoi.avgEntry - nearestSup
            : slDist * 2.5;
      const rrToResistance = Number((opposingDist / Math.max(slDist, 1e-9)).toFixed(2));
      const absPoiDist = Math.abs(smartPoi.poiDistancePercent);

      let fatalReject = chosenEval.fatalReject;
      if (!fatalReject && chosenDir === 'LONG' && imminentUnlockSymbols.has(coin.symbol)) {
        fatalReject = 'Waspada Cliff Token Unlock besar < 72 jam — hindari LONG';
      }
      if (!fatalReject && counterBtcBlocked && preset.hardRejectCounterBtc) {
        fatalReject = `Melawan trend HTF BTC (${btcHtfTrend})`;
      }

      // Deep per-coin Live Derivatives check for viable candidates (score >= tierBMinScore - 4)
      let openInterestChange24h: number | undefined;
      if (!fatalReject && adjustedScore >= preset.tierBMinScore - 4) {
        try {
          const deriv = await fetchDerivativesSnapshot(coin);
          if (!deriv.isMock) {
            fundingRate8h = deriv.fundingRate8h;
            if (chosenDir === 'LONG' && deriv.fundingRate8h >= 0.06) {
              fatalReject = `Funding live ekstrem (+${deriv.fundingRate8h.toFixed(3)}%/8h — rawan Long Squeeze)`;
            } else if (chosenDir === 'SHORT' && deriv.fundingRate8h <= -0.06) {
              fatalReject = `Funding live ekstrem (${deriv.fundingRate8h.toFixed(3)}%/8h — rawan Short Squeeze)`;
            }
            if (!fatalReject && deriv.oiChangeAvailable) {
              openInterestChange24h = deriv.openInterestChange24h;
              if (deriv.openInterestChange24h >= 2.0) {
                adjustedScore += 2;
                extraReasons.push(`OI 24h +${deriv.openInterestChange24h.toFixed(1)}%`);
              } else if (deriv.openInterestChange24h <= -6.0) {
                adjustedScore -= 3;
              }
            }
            if (!fatalReject && deriv.longShortAvailable) {
              if (
                (chosenDir === 'LONG' && deriv.longRatioPercent >= 74) ||
                (chosenDir === 'SHORT' && deriv.shortRatioPercent >= 74)
              ) {
                adjustedScore -= 4;
                warnings.push('Crowded L/S Ratio ≥74%');
              }
            }
          }
        } catch {
          // Non-fatal
        }
      }

      let effectiveRiskPct = chosenEval.recommendedRiskPct;
      if (imminentHighMacro) {
        adjustedScore -= 8;
        effectiveRiskPct = Math.min(effectiveRiskPct, 0.5);
        warnings.push(`Event Makro ${imminentHighMacro.title} <4j (-8 skor · Risk max 0.5%)`);
      }

      adjustedScore = Math.max(0, Math.min(100, Math.round(adjustedScore)));
      const poiReady = !fatalReject && absPoiDist <= preset.maxPoiDistB;

      // === TIERED CLASSIFICATION (A+ / A / B / REJECTED) ===
      let tier: FuturesSignalTier = 'REJECTED';
      let rejectReason = fatalReject;

      const isUnconfirmedFvgOnly =
        chosenEval.patternType === 'FVG_ONLY' && !chosenEval.hasSweepOrDiv;
      const isStrongPattern =
        chosenEval.patternType === 'OB_FVG' ||
        chosenEval.patternType === 'OB' ||
        chosenEval.patternType === 'SR_FLIP' ||
        chosenEval.isStrongBounce;
      const oosAcceptableForA =
        bt.oos.verdict === 'ROBUST' ||
        bt.oos.verdict === 'MODERATE' ||
        (preset.allowLimitedOosInA &&
          (bt.oos.verdict === 'LIMITED' ||
            (bt.oos.verdict === 'INSUFFICIENT' && bt.totalTrades >= preset.minBtTradesA && bt.profitFactor >= preset.minBtPfA)));
      const counter1dOn1h =
        config.timeframe === '1h' &&
        Boolean(
          btc1dTrend &&
            ((chosenDir === 'LONG' && btc1dTrend === 'Bearish') ||
              (chosenDir === 'SHORT' && btc1dTrend === 'Bullish')),
        );
      const blocked1hExecutable =
        config.timeframe === '1h' && (!chosenEval.hasSweepOrDiv || counter1dOn1h);

      if (!fatalReject) {
        const meetsAPlus =
          adjustedScore >= preset.tierAPlusMinScore &&
          isStrongPattern &&
          chosenEval.htfAligned &&
          !counterBtcBlocked &&
          !blocked1hExecutable &&
          absPoiDist <= preset.maxPoiDistAPlus &&
          rrToResistance >= preset.minRrToOppA &&
          GRADE_RANK[bt.grade] >= GRADE_RANK.A &&
          bt.oos.verdict !== 'OVERFIT' &&
          bt.oos.verdict !== 'INSUFFICIENT';

        const meetsA =
          adjustedScore >= preset.tierAMinScore &&
          !isUnconfirmedFvgOnly &&
          !counterBtcBlocked &&
          !blocked1hExecutable &&
          absPoiDist <= preset.maxPoiDistA &&
          rrToResistance >= preset.minRrToOppA &&
          bt.oos.verdict !== 'OVERFIT' &&
          oosAcceptableForA &&
          bt.totalTrades >= preset.minBtTradesA &&
          bt.profitFactor >= preset.minBtPfA;

        const meetsB =
          adjustedScore >= preset.tierBMinScore &&
          absPoiDist <= preset.maxPoiDistB &&
          bt.oos.verdict !== 'OVERFIT';

        if (meetsAPlus) {
          tier = 'A+';
        } else if (meetsA) {
          tier = 'A';
        } else if (meetsB) {
          tier = 'B';
          if (absPoiDist > preset.maxPoiDistA) {
            warnings.push(`Menunggu pullback POI (${smartPoi.poiDistancePercent}%)`);
          } else if (isUnconfirmedFvgOnly) {
            warnings.push('FVG Only — tunggu Sweep/Div sebelum eksekusi');
          } else if (counterBtcBlocked) {
            warnings.push(`Watchlist saja (lawan HTF BTC ${btcHtfTrend})`);
          }
        } else {
          if (bt.oos.verdict === 'OVERFIT') {
            rejectReason = `Walk-Forward OOS Overfit (PF OOS ${bt.oos.outOfSampleProfitFactor})`;
          } else if (absPoiDist > preset.maxPoiDistB) {
            rejectReason = `Zona POI terlalu jauh (${smartPoi.poiDistancePercent}% > ${preset.maxPoiDistB}%)`;
          } else if (isUnconfirmedFvgOnly && adjustedScore < preset.tierBMinScore) {
            rejectReason = `FVG Only tanpa konfirmasi Sweep/Div (Skor ${adjustedScore}/100)`;
          } else {
            rejectReason = `Skor ${adjustedScore}/100 < batas Watchlist ${preset.tierBMinScore} (${warnings[0] ?? 'konfluensi kurang'})`;
          }
        }
      }

      // Passed (Executable) = Tier A+ or Tier A (triggers Telegram & Auto-Save per design decision #1)
      const passed = tier === 'A+' || tier === 'A';
      const mergedReasons = [
        `Limit ${smartPoi.poiLabel} (${smartPoi.poiDistancePercent >= 0 ? '+' : ''}${smartPoi.poiDistancePercent}%)`,
        ...extraReasons,
        ...chosenEval.reasons,
      ].slice(0, 5);

      const audit: FuturesScanCandidateAudit = {
        symbol: coin.symbol,
        baseAsset: coin.baseAsset,
        direction: chosenDir,
        passed,
        tier,
        patternType: chosenEval.patternType,
        oosVerdict: bt.oos.verdict,
        regimeWarning: chosenEval.regimeWarning,
        slPercent: smartPoi.slPercent,
        confluenceScore: adjustedScore,
        backtestGrade: bt.grade,
        profitFactor: bt.profitFactor,
        winRate: bt.winRate,
        backtestTrades: bt.totalTrades,
        rsi14: chosenEval.rsi14,
        adx14: chosenEval.adx14,
        volumeRatio: chosenEval.volumeRatio,
        htfTrend,
        btcAligned: chosenEval.btcAligned,
        rrToResistance,
        poiLabel: smartPoi.poiLabel,
        poiKind: smartPoi.poiKind,
        poiEntryPrice: smartPoi.entry1,
        poiDistancePercent: smartPoi.poiDistancePercent,
        fundingRate8h,
        openInterestChange24h,
        rsVsBtc24h,
        atrPercent: chosenEval.atrPercent,
        whaleAligned,
        whaleNote,
        isBounceSetup: chosenEval.isBounceSetup || undefined,
        bounceBadge: chosenEval.bounceBadge,
        recommendedRiskPct: chosenEval.recommendedRiskPct,
        rejectionProofs: chosenEval.rejectionProofs.length > 0 ? chosenEval.rejectionProofs : undefined,
        reasons: mergedReasons,
        warnings: warnings.slice(0, 3),
        rejectReason,
      };

      const tierWeight = tier === 'A+' ? 300 : tier === 'A' ? 200 : tier === 'B' ? 100 : 0;
      const rankWeight = tierWeight + adjustedScore + Math.min(bt.profitFactor, 3) * 4;

      if (!passed) {
        return {
          audit,
          volatilityOk: chosenEval.volatilityOk,
          structureValid: chosenEval.structureValid,
          poiReady,
          rankWeight,
        };
      }

      const signalTier: 'A+' | 'A' = tier === 'A+' ? 'A+' : 'A';

      // Build Production Futures Limit POI Layering Setup & Signal Log (Tier A+ & A only)
      const risk = calculateFuturesRisk({
        direction: chosenDir,
        entries: [
          { price: smartPoi.entry1, weightPercent: 40 },
          { price: smartPoi.entry2, weightPercent: 35 },
          { price: smartPoi.entry3, weightPercent: 25 },
        ],
        stopLoss: smartPoi.stopLoss,
        takeProfits: [
          { label: 'TP1', price: smartPoi.tp1, allocationPercent: 40 },
          { label: 'TP2', price: smartPoi.tp2, allocationPercent: 35 },
          { label: 'TP3', price: smartPoi.tp3, allocationPercent: 25 },
        ],
        accountEquity: config.defaultFuturesEquity,
        riskPercent: Math.min(config.defaultRiskPercent, effectiveRiskPct),
        leverage: Math.min(config.defaultLeverage, smartPoi.recommendedLeverage),
        symbol: coin.symbol,
        timeframe: config.timeframe,
      });

      const fundingTag =
        fundingRate8h !== undefined
          ? ` | Fund ${fundingRate8h >= 0 ? '+' : ''}${fundingRate8h.toFixed(3)}%`
          : '';
      const oiTag =
        openInterestChange24h !== undefined
          ? ` | OI ${openInterestChange24h >= 0 ? '+' : ''}${openInterestChange24h.toFixed(1)}%`
          : '';
      const whaleTag = whaleNote ? ` | ${whaleNote}` : '';
      const oosTag = bt.oos.verdict === 'LIMITED' ? ' · OOS Terbatas ⚠️' : ` · OOS ${bt.oos.verdict}`;
      const regimeTag = chosenEval.regimeWarning ? ` | ${chosenEval.regimeWarning}` : '';
      const summary = `[Tier ${tier}] Limit ${smartPoi.poiLabel} (${smartPoi.poiDistancePercent >= 0 ? '+' : ''}${smartPoi.poiDistancePercent}%) | Skor ${adjustedScore} · SL ${smartPoi.slPercent}% · BT ${chosenDir} ${bt.grade} (PF ${bt.profitFactor}, ${bt.totalTrades}t${oosTag})${fundingTag}${oiTag}${whaleTag}${regimeTag} | RS ${rsVsBtc24h >= 0 ? '+' : ''}${rsVsBtc24h}% vs BTC`;

      const log: AutoSignalLog = {
        id: generateId('sig'),
        symbol: coin.symbol,
        baseAsset: coin.baseAsset,
        mode: 'FUTURES',
        rule: config.rule,
        direction: chosenDir,
        timeframe: config.timeframe,
        entryPrice: smartPoi.entry1,
        entry2: smartPoi.entry2,
        entry3: smartPoi.entry3,
        avgEntry: risk.avgEntry,
        poiLabel: smartPoi.poiLabel,
        stopLoss: smartPoi.stopLoss,
        tp1: smartPoi.tp1,
        takeProfit: smartPoi.tp2,
        tp3: smartPoi.tp3,
        rrTp1: risk.netRrTp1,
        rrRatio: risk.netRrTp2,
        tier: signalTier,
        patternType: chosenEval.patternType,
        oosVerdict: bt.oos.verdict,
        regimeWarning: chosenEval.regimeWarning,
        confluenceScore: adjustedScore,
        rsiReal: chosenEval.rsi14,
        adxReal: chosenEval.adx14,
        fundingRate8h,
        openInterestChange24h,
        rsVsBtc24h,
        atrPercent: chosenEval.atrPercent,
        whaleAligned,
        whaleNote,
        reasons: mergedReasons,
        scoreOrGrade: `Tier ${tier} · Skor ${adjustedScore} · BT ${bt.grade}`,
        summary,
        telegramSent: false,
        savedToJournal: false,
        createdAt: now,
      };

      const setup: TradeSetup = {
        id: generateId('fut'),
        symbol: coin.symbol,
        baseAsset: coin.baseAsset,
        direction: chosenDir,
        timeframe: config.timeframe,
        entryMode: 'LAYERING',
        entries: [
          { price: smartPoi.entry1, weightPercent: 40 },
          { price: smartPoi.entry2, weightPercent: 35 },
          { price: smartPoi.entry3, weightPercent: 25 },
        ],
        avgEntry: risk.avgEntry,
        stopLoss: smartPoi.stopLoss,
        takeProfits: [
          { label: 'TP1', price: smartPoi.tp1, allocationPercent: 40 },
          { label: 'TP2', price: smartPoi.tp2, allocationPercent: 35 },
          { label: 'TP3', price: smartPoi.tp3, allocationPercent: 25 },
        ],
        accountEquity: config.defaultFuturesEquity,
        riskPercent: Math.min(config.defaultRiskPercent, effectiveRiskPct),
        leverage: Math.min(config.defaultLeverage, smartPoi.recommendedLeverage),
        riskAmountUsdt: risk.riskAmountUsdt,
        positionSizeUsdt: risk.positionSizeUsdt,
        positionQty: risk.positionQty,
        marginRequiredUsdt: risk.marginRequiredUsdt,
        estimatedLiquidation: risk.estimatedLiquidation,
        rrTp1: risk.netRrTp1,
        rrTp2: risk.netRrTp2,
        rrTp3: risk.netRrTp3,
        btcBetaAligned: chosenEval.btcAligned,
        confluenceChecks: [
          `Tier ${tier} · ${smartPoi.poiLabel}`,
          `Directional BT ${chosenDir}: Grade ${bt.grade} · PF ${bt.profitFactor} (${bt.totalTrades}t · OOS ${bt.oos.verdict})`,
          ...(chosenEval.regimeWarning ? [chosenEval.regimeWarning] : []),
          ...(fundingRate8h !== undefined
            ? [`Funding 8h: ${fundingRate8h >= 0 ? '+' : ''}${fundingRate8h.toFixed(4)}%`]
            : []),
          ...chosenEval.reasons,
        ],
        notes: summary,
        status: 'Waiting',
        source: 'AutoBot',
        createdAt: now,
        updatedAt: now,
      };

      return {
        audit,
        signal: { log, setup },
        volatilityOk: chosenEval.volatilityOk,
        structureValid: chosenEval.structureValid,
        poiReady,
        rankWeight,
      };
    },
  );

  const sorted = [...evaluated].sort((a, b) => b.rankWeight - a.rankWeight);

  const tierAPlusCount = sorted.filter((x) => x.audit.tier === 'A+').length;
  const tierACount = sorted.filter((x) => x.audit.tier === 'A').length;
  const tierBCount = sorted.filter((x) => x.audit.tier === 'B').length;

  const funnel: FuturesScanFunnel = {
    universeLiquid: universe.length,
    evaluated: sorted.length,
    volatilityOk: sorted.filter((x) => x.volatilityOk).length,
    structureValid: sorted.filter((x) => x.structureValid).length,
    poiReady: sorted.filter((x) => x.poiReady).length,
    tierAPlus: tierAPlusCount,
    tierA: tierACount,
    tierBWatchlist: tierBCount,
  };

  // Emit up to Top 4 executable signals (Tier A+ prioritized, then Tier A); Tier B stays in UI Watchlist only
  const topSignals = sorted
    .filter((item): item is CandidateResult & { signal: { log: AutoSignalLog; setup: TradeSetup } } =>
      Boolean(item.signal),
    )
    .slice(0, 4)
    .map((item) => item.signal);

  onProgress?.(
    `Selesai: ${tierAPlusCount} Tier A+ · ${tierACount} Tier A · ${tierBCount} Watchlist B.`,
    100,
  );

  return {
    report: {
      scannedAt: now,
      timeframe: config.timeframe,
      htfTimeframe,
      rule: config.rule,
      sensitivity,
      universeCount: universe.length,
      evaluatedCount: sorted.length,
      passedCount: tierAPlusCount + tierACount,
      tierAPlusCount,
      tierACount,
      tierBCount,
      funnel,
      btcHtfTrend,
      audits: sorted.map((x) => x.audit),
    },
    signals: topSignals,
  };
}

export interface SpotFunnelScanOutput {
  report: SpotFunnelReport;
  signals: Array<{
    log: AutoSignalLog;
    spotSetup: SpotSetup;
  }>;
}

/**
 * 100-Coin Institutional Spot Accumulation Funnel:
 * Top 100 Coins -> Stage 1: Outperformance vs BTC -> Stage 2: Tokenomics (MCap/FDV & Unlock) ->
 * Stage 3: Real Binance 1D + 4H Trend Structure -> Stage 4: Layak Watchlist + 3-Layer DCA Plan.
 */
export async function runSpot100FunnelScan(
  coins: Coin[],
  coinsMap: Record<string, Coin>,
  cooldowns: Record<string, number>,
  config: AutoSignalConfig,
  forceRefreshTokenomics = false,
  onProgress?: (label: string, pct: number) => void,
): Promise<SpotFunnelScanOutput> {
  const now = Date.now();
  const cooldownMs = config.cooldownSeconds * 1000;

  onProgress?.('Mengambil data Top 100 Market Cap, Tokenomics & Arus Bandar On-Chain...', 12);
  const [{ records: top100, isFallback: isTokenomicsFallback }, spotWhaleEvents] = await Promise.all([
    fetchTop100Tokenomics(coins, forceRefreshTokenomics),
    fetchOnChainSpotWhaleAccumulations(coinsMap, 100_000, false).catch(() => []),
  ]);
  const top100BySym = new Map(top100.map((r) => [r.symbol, r]));

  const spotWhaleAccBySym = new Map<string, number>();
  for (const ev of spotWhaleEvents) {
    if (ev.flow !== 'ACCUMULATION') continue;
    spotWhaleAccBySym.set(ev.symbol, (spotWhaleAccBySym.get(ev.symbol) ?? 0) + ev.amountUsd);
  }

  // BTC benchmark performance across 24h, 7d, 30d
  const btcRec = top100.find((r) => r.symbol === 'BTCUSDT');
  const btcCoin = coinsMap.BTCUSDT;
  const btcBench24h = btcRec?.change24hPercent ?? btcCoin?.priceChangePercent24h ?? 0;
  const btcBench7d = btcRec?.change7dPercent ?? 0;
  const btcBench30d = btcRec?.change30dPercent ?? 0;

  // Cross-reference upcoming high-impact cliff token unlocks within 14 days
  const upcomingUnlocks = getMacroAndUnlockEvents(now);
  const heavyUnlockSymbols = new Set(
    upcomingUnlocks
      .filter(
        (ev) =>
          ev.category === 'Token Unlock' &&
          ev.symbol &&
          (ev.unlockSupplyPercent ?? 0) >= 1.0 &&
          ev.timestamp - now <= 14 * 24 * 3600 * 1000,
      )
      .map((ev) => ev.symbol!),
  );

  onProgress?.('Tahap 1/4: Menyaring Outperformance vs BTC dari 100 coin...', 28);

  // === STAGE 1 & STAGE 2 (fast, synchronous over all 100 coins) ===
  const candidates: SpotFunnelCandidate[] = top100.map((rec) => {
    const liveCoin = coinsMap[rec.symbol];
    const price = liveCoin?.price ?? 0;
    const quoteVolume24h = liveCoin?.quoteVolume24h ?? 0;
    const change24h = liveCoin?.priceChangePercent24h ?? rec.change24hPercent;

    // Stage 1: Relative Strength vs BTC
    const rsVsBtc24h = Number((change24h - btcBench24h).toFixed(2));
    const rsVsBtc7d = Number((rec.change7dPercent - btcBench7d).toFixed(2));
    const rsVsBtc30d = Number((rec.change30dPercent - btcBench30d).toFixed(2));
    const compositeAlpha = 0.25 * rsVsBtc24h + 0.4 * rsVsBtc7d + 0.35 * rsVsBtc30d;

    const beatWindows =
      (rsVsBtc24h > 0 ? 1 : 0) + (rsVsBtc7d > 0 ? 1 : 0) + (rsVsBtc30d > 0 ? 1 : 0);

    const rawOutperf = 50 + compositeAlpha * 2.2 + (beatWindows - 1.5) * 8;
    const outperformanceScore = Math.max(0, Math.min(100, Math.round(rawOutperf)));

    const isBtcAnchor = rec.symbol === 'BTCUSDT';
    const isAbsoluteFreefall =
      !isBtcAnchor && rec.change7dPercent < -12 && rec.change30dPercent < -18;
    const passedOutperformance =
      quoteVolume24h >= 2_000_000 &&
      !isAbsoluteFreefall &&
      (isBtcAnchor
        ? rec.change7dPercent >= -3 || change24h >= 0
        : compositeAlpha > 0.3 || beatWindows >= 2);

    // Stage 2: Tokenomics Health (MCap/FDV Float, Supply Cap, Unlock Overhang, Liquidity)
    const floatPct = Math.round(rec.mcapToFdvRatio * 100);
    const hasMaxSupply = rec.maxSupply !== null && rec.maxSupply > 0;
    const hasUpcomingHeavyUnlock = heavyUnlockSymbols.has(rec.symbol);

    let tokScore = 30;
    if (rec.mcapToFdvRatio >= 0.85) tokScore += 42;
    else if (rec.mcapToFdvRatio >= 0.7) tokScore += 34;
    else if (rec.mcapToFdvRatio >= config.minMcapFdvRatio) tokScore += 24;
    else tokScore += Math.round(rec.mcapToFdvRatio * 22);

    if (hasMaxSupply) tokScore += 10;
    else if (rec.mcapToFdvRatio >= 0.9) tokScore += 6;

    if (rec.marketCapRank <= 25) tokScore += 10;
    else if (rec.marketCapRank <= 60) tokScore += 6;
    else tokScore += 3;

    if (quoteVolume24h >= 50_000_000) tokScore += 8;
    else if (quoteVolume24h >= 10_000_000) tokScore += 5;

    if (hasUpcomingHeavyUnlock) tokScore -= 14;
    const tokenomicsScore = Math.max(0, Math.min(100, Math.round(tokScore)));

    const tokParts = [`Float ${floatPct}%`];
    if (hasMaxSupply) tokParts.push('Max Supply Cap');
    if (hasUpcomingHeavyUnlock) tokParts.push('Waspada Cliff Unlock <14h');
    const tokenomicsNote = tokParts.join(' · ');

    const minSpotVol = Math.max(config.minVolume24hUsd * 0.5, 3_000_000);
    const passedTokenomics =
      passedOutperformance &&
      rec.mcapToFdvRatio >= config.minMcapFdvRatio &&
      quoteVolume24h >= minSpotVol &&
      tokenomicsScore >= 55;

    let rejectReason: string | undefined;
    if (!passedOutperformance) {
      rejectReason =
        quoteVolume24h < 2_000_000
          ? 'Likuiditas Binance < $2M'
          : isAbsoluteFreefall
            ? `Sedang jatuh bebas (7D ${rec.change7dPercent.toFixed(1)}%, 30D ${rec.change30dPercent.toFixed(1)}%) — hindari tangkap pisau jatuh`
            : `Underperform BTC (7D ${rsVsBtc7d >= 0 ? '+' : ''}${rsVsBtc7d}%, 30D ${rsVsBtc30d >= 0 ? '+' : ''}${rsVsBtc30d}%)`;
    } else if (!passedTokenomics) {
      if (rec.mcapToFdvRatio < config.minMcapFdvRatio) {
        rejectReason = `Float MCap/FDV ${floatPct}% < batas ${Math.round(config.minMcapFdvRatio * 100)}% (risiko dilusi)`;
      } else if (quoteVolume24h < minSpotVol) {
        rejectReason = `Volume 24h terlalu tipis untuk akumulasi Spot`;
      } else {
        rejectReason = `Skor Tokenomic ${tokenomicsScore}/100 belum lolos`;
      }
    }

    return {
      symbol: rec.symbol,
      baseAsset: rec.baseAsset,
      name: rec.name,
      sector: liveCoin?.sector ?? 'Altcoin',
      price,
      marketCapRank: rec.marketCapRank,
      marketCapUsd: rec.marketCapUsd,
      fdvUsd: rec.fdvUsd,
      quoteVolume24h,
      change24h,
      change7d: rec.change7dPercent,
      change30d: rec.change30dPercent,
      rsVsBtc24h,
      rsVsBtc7d,
      rsVsBtc30d,
      outperformanceScore,
      passedOutperformance,
      mcapFdvRatio: rec.mcapToFdvRatio,
      hasMaxSupply,
      hasUpcomingHeavyUnlock,
      tokenomicsScore,
      tokenomicsNote,
      passedTokenomics,
      passedTrend: false,
      finalScore: Math.round(outperformanceScore * 0.45 + tokenomicsScore * 0.55),
      stageReached: !passedOutperformance
        ? 'FAILED_OUTPERFORMANCE'
        : !passedTokenomics
          ? 'FAILED_TOKENOMICS'
          : 'FAILED_TREND',
      rejectReason,
      highlights: [],
    };
  });

  const stage1Count = candidates.filter((c) => c.passedOutperformance).length;
  const stage2Survivors = candidates
    .filter((c) => c.passedTokenomics)
    .sort(
      (a, b) =>
        b.outperformanceScore * 0.5 +
        b.tokenomicsScore * 0.5 -
        (a.outperformanceScore * 0.5 + a.tokenomicsScore * 0.5),
    );
  const stage2Count = stage2Survivors.length;

  // Evaluate up to Top 25 Stage 2 survivors with REAL Binance 1D & 4H Klines for Stage 3 (Trend) & Stage 4 (Layak Watchlist)
  const trendEvalPool = stage2Survivors.slice(0, 25);
  const skippedFromPool = stage2Survivors.slice(25);
  for (const s of skippedFromPool) {
    s.rejectReason = 'Peringkat Outperformance+Tokenomic di luar Top 25 kandidat Trend';
  }

  onProgress?.(
    `Tahap 3/4: Analisa Trend 1D + 4H real (${trendEvalPool.length} kandidat lolos Tokenomic)...`,
    45,
  );

  const { candles: btc1dRaw } = await fetchBinanceKlines('BTCUSDT', '1d', 200, btcCoin?.price);
  const btc1dClosed = btc1dRaw.length > 35 ? btc1dRaw.slice(0, -1) : btc1dRaw;
  const btcTrend1d = evaluateSingleTimeframeTrend(btc1dClosed, '1d').trend;

  let trendDone = 0;
  const signals: Array<{ log: AutoSignalLog; spotSetup: SpotSetup }> = [];

  await runInBatches(trendEvalPool, 5, async (cand) => {
    const liveCoin = coinsMap[cand.symbol];
    const [{ candles: d1Raw }, { candles: h4Raw }] = await Promise.all([
      fetchBinanceKlines(cand.symbol, '1d', 200, cand.price),
      fetchBinanceKlines(cand.symbol, '4h', 120, cand.price),
    ]);

    trendDone += 1;
    onProgress?.(
      `Tahap 3/4: Validasi Trend 1D/4H (${trendDone}/${trendEvalPool.length}: ${cand.baseAsset})...`,
      45 + Math.round((trendDone / Math.max(trendEvalPool.length, 1)) * 48),
    );

    const d1Closed = d1Raw.length > 35 ? d1Raw.slice(0, -1) : d1Raw;
    const h4Closed = h4Raw.length > 35 ? h4Raw.slice(0, -1) : h4Raw;

    const sum1d = buildTechnicalSummary(d1Closed);
    const mtf1d = evaluateSingleTimeframeTrend(d1Closed, '1d');
    const mtf4h = evaluateSingleTimeframeTrend(h4Closed, '4h');
    const struct1d = detectMarketStructure(d1Closed);
    const struct4h = detectMarketStructure(h4Closed);
    const adx1d = calculateADX(d1Closed, 14);
    const lastClose1d = d1Closed[d1Closed.length - 1]?.close ?? cand.price;
    const distAboveEma20Pct =
      sum1d.ema20 > 0 ? ((lastClose1d - sum1d.ema20) / sum1d.ema20) * 100 : 0;

    // Score Daily + 4H Accumulation Trend (0-100)
    let trendScore = 30;
    if (lastClose1d > sum1d.ema20) trendScore += 14;
    else if (lastClose1d >= sum1d.ema20 * 0.96) trendScore += 7;
    if (lastClose1d > sum1d.ema50) trendScore += 16;
    if (sum1d.ema20 > sum1d.ema50) trendScore += 12;
    if (lastClose1d > sum1d.ema200) trendScore += 10;

    if (mtf4h.trend === 'Bullish') trendScore += 14;
    else if (mtf4h.trend === 'Sideways') trendScore += 5;
    else trendScore -= 10;

    if (struct1d.structure === 'UPTREND_HH_HL' || struct1d.bosBullish) trendScore += 8;
    else if (struct4h.structure === 'UPTREND_HH_HL' || struct4h.bosBullish) trendScore += 6;
    else if (struct1d.structure === 'DOWNTREND_LH_LL') trendScore -= 8;

    if (sum1d.rsi14 >= 42 && sum1d.rsi14 <= 68) trendScore += 8;
    else if (sum1d.rsi14 >= 36 && sum1d.rsi14 < 42 && mtf4h.trend === 'Bullish') trendScore += 6;
    else if (sum1d.rsi14 > 75) trendScore -= 14; // Overextended FOMO

    if (adx1d.adx >= 18 && adx1d.plusDI > adx1d.minusDI) trendScore += 6;
    trendScore = Math.max(0, Math.min(100, Math.round(trendScore)));

    cand.trend1d = mtf1d.trend;
    cand.trend4h = mtf4h.trend;
    cand.rsi1d = Number(sum1d.rsi14.toFixed(1));
    cand.rsi4h = mtf4h.rsi;
    cand.emaStructure1d = mtf1d.emaAlignment;
    cand.trendScore = trendScore;

    // Stage 3 Gate:
    // Block 1D Bearish falling knives; tighten requirement when BTC 1D is Bearish.
    const isOverextended = sum1d.rsi14 > 75 || distAboveEma20Pct > 22;
    const isUptrendPass =
      btcTrend1d === 'Bearish'
        ? mtf1d.trend === 'Bullish' && mtf4h.trend === 'Bullish' && trendScore >= 66
        : mtf1d.trend !== 'Bearish' &&
          mtf4h.trend !== 'Bearish' &&
          !(lastClose1d < sum1d.ema50 && struct1d.structure === 'DOWNTREND_LH_LL') &&
          trendScore >= 56;

    cand.passedTrend = !isOverextended && isUptrendPass;

    if (!cand.passedTrend) {
      cand.stageReached = 'FAILED_TREND';
      cand.rejectReason = isOverextended
        ? `Terlalu tinggi / FOMO (RSI 1D ${cand.rsi1d}, +${distAboveEma20Pct.toFixed(1)}% dari EMA20)`
        : mtf1d.trend === 'Bearish'
          ? `Struktur 1D Bearish (${mtf1d.emaAlignment}) — hindari tangkap pisau jatuh`
          : btcTrend1d === 'Bearish'
            ? `BTC 1D Bearish — wajib 1D & 4H Bullish (Skor Trend ${trendScore}/100 < 66)`
            : `Skor Trend 1D/4H ${trendScore}/100 belum cukup kuat`;
      cand.finalScore = Math.round(
        cand.outperformanceScore * 0.25 + cand.tokenomicsScore * 0.25 + trendScore * 0.5,
      );
      return;
    }

    // Stage 4: Layak Watchlist + Real 1D Regime-Aware 3-Layer DCA & Moonbag Plan
    const spotRegime = evaluateSpotEntryRegime(cand.price, d1Closed, h4Closed, btc1dClosed);
    if (spotRegime.regime === 'MODE_BERTAHAN') {
      cand.passedTrend = false;
      cand.stageReached = 'FAILED_TREND';
      cand.rejectReason = spotRegime.headline;
      cand.finalScore = Math.round(
        cand.outperformanceScore * 0.25 + cand.tokenomicsScore * 0.25 + trendScore * 0.5,
      );
      return;
    }

    const spotQuality = liveCoin
      ? evaluateSpotQuality(liveCoin, d1Closed, {
          tokenomics: top100BySym.get(cand.symbol),
          btcBench7d,
          btcBench30d,
          h4Candles: h4Closed,
        })
      : { totalScore: 68, tier: 'Growth' as const, verdict: '', pillars: [] };

    const whaleAccUsd = spotWhaleAccBySym.get(cand.symbol) ?? 0;
    const whaleBonus = whaleAccUsd >= 150_000 ? 4 : 0;
    if (whaleAccUsd >= 150_000) {
      cand.whaleAccumulationUsd = whaleAccUsd;
    }

    const finalScore = Math.min(
      100,
      Math.round(
        cand.outperformanceScore * 0.25 +
          cand.tokenomicsScore * 0.25 +
          trendScore * 0.3 +
          spotQuality.totalScore * 0.2 +
          whaleBonus,
      ),
    );
    cand.finalScore = finalScore;

    const tier: 'Core' | 'Growth' | 'High-Risk' =
      finalScore >= 78 && cand.mcapFdvRatio >= 0.72 && mtf1d.trend !== 'Bearish'
        ? 'Core'
        : finalScore >= 65
          ? 'Growth'
          : 'High-Risk';
    cand.tier = tier;

    const { supports, resistances } = detectSupportResistance(d1Closed);
    const regimeBudget = Math.max(
      25,
      Math.round(config.defaultSpotBudget * spotRegime.budgetMultiplier),
    );
    const regimeWeights = SPOT_DCA_PROFILES[spotRegime.recommendedProfile].weights;
    const plan = generateSpotDcaPlan(
      cand.price,
      regimeBudget,
      supports,
      resistances,
      regimeWeights,
      {
        regime: spotRegime.regime,
        demandPoiPrice: spotRegime.demandPoiPrice,
      },
    );
    cand.projectedAvgEntry = plan.projectedAvgEntry;
    cand.tp1 = plan.tp1;
    cand.tp2 = plan.tp2;
    cand.tp3 = plan.tp3;
    cand.sellPercentAtTp2 = plan.sellPercentAtTp2ForBreakEven;

    const trendTag = `1D ${mtf1d.trend} · 4H ${mtf4h.trend} · RSI ${cand.rsi1d}`;

    const highlights = [
      ...(whaleAccUsd >= 150_000
        ? [`💰 Bandar Akumulasi +${formatCompactUsd(whaleAccUsd)} On-Chain`]
        : []),
      spotRegime.badgeLabel,
      `Outperform BTC 7D ${cand.rsVsBtc7d >= 0 ? '+' : ''}${cand.rsVsBtc7d}%`,
      `Float ${Math.round(cand.mcapFdvRatio * 100)}% MCap/FDV`,
      trendTag,
    ];
    cand.highlights = highlights;

    if (finalScore >= config.minSpotScore) {
      cand.stageReached = 'WATCHLIST_READY';
      cand.rejectReason = undefined;

      // Emit log/Telegram/Journal for qualified winners not in cooldown
      const offCooldown = now - (cooldowns[cand.symbol] ?? 0) >= cooldownMs;
      if (offCooldown) {
        const summary = `Funnel 100→Watchlist | ${spotRegime.badgeLabel} | RS 7D ${cand.rsVsBtc7d >= 0 ? '+' : ''}${cand.rsVsBtc7d}% vs BTC | Float ${Math.round(cand.mcapFdvRatio * 100)}% | 1D ${mtf1d.trend} (RSI ${cand.rsi1d}) | DCA Avg ${plan.projectedAvgEntry.toPrecision(5)}`;

        const log: AutoSignalLog = {
          id: generateId('sig'),
          symbol: cand.symbol,
          baseAsset: cand.baseAsset,
          mode: 'SPOT_DCA',
          rule: config.rule,
          direction: 'ACCUMULATE',
          timeframe: '1d',
          entryPrice: Number(plan.projectedAvgEntry.toPrecision(6)),
          takeProfit: plan.tp2,
          confluenceScore: finalScore,
          rsiReal: cand.rsi1d,
          whaleAligned: whaleAccUsd >= 150_000 ? 'ALIGNED' : undefined,
          whaleNote:
            whaleAccUsd >= 150_000
              ? `💰 Bandar +${formatCompactUsd(whaleAccUsd)}`
              : undefined,
          mcapFdvPercent: Math.round(cand.mcapFdvRatio * 100),
          rsVsBtc7d: cand.rsVsBtc7d,
          reasons: highlights,
          scoreOrGrade: `${finalScore}/100 (${tier})`,
          summary,
          telegramSent: false,
          savedToJournal: false,
          createdAt: now,
        };

        const spotSetup: SpotSetup = {
          id: generateId('spot'),
          symbol: cand.symbol,
          baseAsset: cand.baseAsset,
          budgetUsdt: regimeBudget,
          qualityScore: finalScore,
          tier,
          layers: plan.layers,
          projectedAvgEntry: plan.projectedAvgEntry,
          tp1: plan.tp1,
          tp2: plan.tp2,
          tp3: plan.tp3,
          roiTp1Percent: plan.roiTp1Percent,
          roiTp2Percent: plan.roiTp2Percent,
          roiTp3Percent: plan.roiTp3Percent,
          sellPercentAtTp2ForBreakEven: plan.sellPercentAtTp2ForBreakEven,
          moonbagQty: plan.moonbagQty,
          moonbagValueAtTp3Usdt: plan.moonbagValueAtTp3Usdt,
          notes: `Spot Funnel 100→Watchlist: ${highlights.join(' | ')}`,
          status: 'Waiting',
          source: 'AutoBot',
          createdAt: now,
          updatedAt: now,
        };

        signals.push({ log, spotSetup });
      }
    } else {
      cand.stageReached = 'FAILED_TREND';
      cand.rejectReason = `Skor akhir ${finalScore}/100 < batas Layak Watchlist (${config.minSpotScore})`;
    }
  });

  const stage3Count = candidates.filter((c) => c.passedTrend).length;
  const watchlistReadyCount = candidates.filter((c) => c.stageReached === 'WATCHLIST_READY').length;

  // Order candidates: Watchlist Ready first (by finalScore), then Stage 3, Stage 2, Stage 1
  const stagePriority: Record<SpotFunnelCandidate['stageReached'], number> = {
    WATCHLIST_READY: 4,
    FAILED_TREND: 3,
    FAILED_TOKENOMICS: 2,
    FAILED_OUTPERFORMANCE: 1,
  };
  candidates.sort((a, b) => {
    const pDiff = stagePriority[b.stageReached] - stagePriority[a.stageReached];
    if (pDiff !== 0) return pDiff;
    return b.finalScore - a.finalScore;
  });

  // Sort emitted signals by final score and cap at top 3 highest-conviction coins per cycle
  signals.sort((a, b) => (b.log.confluenceScore ?? 0) - (a.log.confluenceScore ?? 0));

  onProgress?.('Funnel Spot 100 Coin selesai!', 100);

  return {
    report: {
      scannedAt: now,
      initialCount: top100.length,
      afterOutperformance: stage1Count,
      afterTokenomics: stage2Count,
      afterTrend: stage3Count,
      watchlistReady: watchlistReadyCount,
      btcBench24h: Number(btcBench24h.toFixed(2)),
      btcBench7d: Number(btcBench7d.toFixed(2)),
      btcBench30d: Number(btcBench30d.toFixed(2)),
      isTokenomicsFallback,
      candidates,
    },
    signals: signals.slice(0, 3),
  };
}
