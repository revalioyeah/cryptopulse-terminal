import type {
  BacktestResult,
  BacktestStrategyId,
  Candle,
  EntryMode,
  Timeframe,
  TradeDirection,
} from '../types';
import { runBacktest } from './backtestEngine';
import {
  type HtfRegimeAnalysis,
  type PoiAnalysisResult,
  type PoiZone,
  type ZoneReactionAnalysis,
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
import { getMinSlPercent, getRecommendedAtrMultiplier } from '../utils/riskCalc';
import type { CoinNewsCondition } from './newsIntelligence';

export type EntryExecutionStyle = 'POI_LIMIT' | 'MARKET';

export function getHigherTimeframeForSetup(tf: Timeframe): '15m' | '1h' | '4h' | '1d' {
  if (tf === '5m') return '15m';
  if (tf === '15m') return '1h';
  if (tf === '1h') return '4h';
  return '1d';
}

export interface SmartFuturesLevels {
  direction: TradeDirection;
  entryStyle: EntryExecutionStyle;
  recommendedEntryMode: EntryMode;
  poiKind: PoiZone['kind'];
  poiLabel: string;
  poiDistancePercent: number;
  poiZoneLow: number;
  poiZoneHigh: number;
  entry1: number;
  entry2: number;
  entry3: number;
  avgEntry: number;
  stopLoss: number;
  tp1: number;
  tp2: number;
  tp3: number;
  recommendedLeverage: number;
  atrValue: number;
  slPercent: number;
  slBasisLabel: string;
  hasFvgConfluence: boolean;
}

export interface DirectionReadinessSnapshot {
  direction: TradeDirection;
  score: number;
  grade: 'A+' | 'A' | 'B' | 'C' | 'D';
  autoChecklist: string[];
  strengths: string[];
  warnings: string[];
}

export interface FuturesSetupReadiness {
  readinessScore: number; // Score for currently selected direction
  readinessGrade: 'A+' | 'A' | 'B' | 'C' | 'D';
  recommendedDirection: TradeDirection;
  longReadiness: DirectionReadinessSnapshot;
  shortReadiness: DirectionReadinessSnapshot;
  htfTrend: 'Bullish' | 'Bearish' | 'Sideways';
  htfRegime: HtfRegimeAnalysis;
  btcHtfTrend: 'Bullish' | 'Bearish' | 'Sideways';
  rsi14: number;
  adx14: number;
  volumeRatio: number;
  atr14: number;
  ema20: number;
  ema50: number;
  vwap: number;
  divergence: 'BULLISH' | 'BEARISH' | 'NONE';
  structureLabel: string;
  poiAnalysis: PoiAnalysisResult;
  zoneReaction: ZoneReactionAnalysis;
  autoChecklist: string[];
  strengths: string[];
  warnings: string[];
  smartLevels: SmartFuturesLevels;
  smartLongLevels: SmartFuturesLevels;
  smartShortLevels: SmartFuturesLevels;
}

function roundPrice(p: number): number {
  if (!Number.isFinite(p) || p <= 0) return 0;
  return Number(p.toPrecision(6));
}

function scoreToGrade(score: number): 'A+' | 'A' | 'B' | 'C' | 'D' {
  if (score >= 82) return 'A+';
  if (score >= 70) return 'A';
  if (score >= 56) return 'B';
  if (score >= 42) return 'C';
  return 'D';
}

/**
 * Builds institutional Limit Pullback (OB / FVG / OTE / S-R Flip / EMA-VWAP) or Market Futures levels.
 * Default `POI_LIMIT` places limit orders inside the nearest unmitigated POI zone instead of chasing live price.
 */
export function buildSmartFuturesLevels(
  closedCandles: Candle[],
  livePrice: number,
  direction: TradeDirection,
  atrMultiplier?: number,
  entryStyle: EntryExecutionStyle = 'POI_LIMIT',
  customPoi?: PoiZone,
  symbol?: string,
  timeframe: Timeframe = '4h',
  newsOptions?: {
    slBufferMultiplier?: number;
    maxLeverageCap?: number;
    isCounterTrendBounce?: boolean;
  },
): SmartFuturesLevels {
  const safePrice = Math.max(livePrice, 1e-8);
  const isMajor = symbol === 'BTCUSDT' || symbol === 'ETHUSDT';
  const newsSlMul = Math.max(1, Math.min(1.4, newsOptions?.slBufferMultiplier ?? 1));
  const effectiveAtrMul =
    Math.max(
      atrMultiplier ?? getRecommendedAtrMultiplier(timeframe),
      timeframe === '1h' ? 2.15 : 1.75,
    ) * newsSlMul;
  const minSlPct = (getMinSlPercent(symbol, timeframe) / 100) * newsSlMul;
  const maxSlPct =
    (timeframe === '4h' || timeframe === '1d' ? 0.068 : 0.055) *
    (newsSlMul > 1 ? Math.min(1.2, newsSlMul) : 1);

  const atrArr = calculateATR(closedCandles, 14);
  const { supports, resistances } = detectSupportResistance(closedCandles);
  const poiAnalysis = detectPoiZones(closedCandles, safePrice);

  const atr = atrArr[atrArr.length - 1]?.value ?? safePrice * 0.018;
  const isLong = direction === 'LONG';
  const targetPoi = customPoi ?? (isLong ? poiAnalysis.bestLongPoi : poiAnalysis.bestShortPoi);

  let entry1 = safePrice;
  let entry2 = isLong ? safePrice - atr * 0.55 : safePrice + atr * 0.55;
  let entry3 = isLong ? safePrice - atr * 1.1 : safePrice + atr * 1.1;
  let slBasisLabel = `${effectiveAtrMul.toFixed(2)}× ATR (Anti-Wick ${timeframe.toUpperCase()})`;
  let poiLabel = 'Market Execution';

  if (entryStyle === 'POI_LIMIT') {
    poiLabel = targetPoi.label;
    const zLow = targetPoi.zoneLow;
    const zHigh = targetPoi.zoneHigh;
    const zMid = (zLow + zHigh) / 2;

    if (isLong) {
      // Layer inside Bullish POI: top edge (40%), mid/equilibrium (35%), bottom edge (25%)
      entry1 = Math.min(targetPoi.entryPrice, safePrice);
      entry2 = Math.min(zMid, entry1 * 0.997);
      entry3 = Math.min(zLow, entry2 * 0.996);
    } else {
      // Layer inside Bearish POI: bottom edge (40%), mid/equilibrium (35%), top edge (25%)
      entry1 = Math.max(targetPoi.entryPrice, safePrice);
      entry2 = Math.max(zMid, entry1 * 1.003);
      entry3 = Math.max(zHigh, entry2 * 1.004);
    }
  }

  // Ensure entry2/entry3 span never forces SL past maxSlPct (compress layers if POI zone is very wide)
  const maxLayerSpan = entry1 * Math.max(maxSlPct - 0.012, 0.02);
  if (entryStyle === 'POI_LIMIT') {
    if (isLong && entry1 - entry3 > maxLayerSpan) {
      entry3 = entry1 - maxLayerSpan;
      entry2 = entry1 - maxLayerSpan * 0.5;
    } else if (!isLong && entry3 - entry1 > maxLayerSpan) {
      entry3 = entry1 + maxLayerSpan;
      entry2 = entry1 + maxLayerSpan * 0.5;
    }
  }

  const avgEntry =
    entryStyle === 'POI_LIMIT'
      ? entry1 * 0.4 + entry2 * 0.35 + entry3 * 0.25
      : entry1;

  // Stop Loss: anchored beyond POI invalidation with anti-wick ATR buffer & timeframe-aware minSLPercent floor
  const rawAtrDist = Math.max(atr * effectiveAtrMul, avgEntry * minSlPct);
  let slDist = rawAtrDist;

  if (entryStyle === 'POI_LIMIT' && targetPoi.invalidationPrice > 0) {
    const basePoiSlDist = isLong
      ? avgEntry - targetPoi.invalidationPrice
      : targetPoi.invalidationPrice - avgEntry;
    const bufferedPoiSlDist = basePoiSlDist + atr * 0.45;
    if (bufferedPoiSlDist >= avgEntry * minSlPct && bufferedPoiSlDist <= avgEntry * maxSlPct) {
      slDist = Math.max(bufferedPoiSlDist, rawAtrDist * 0.95);
      slBasisLabel = `Invalidasi ${targetPoi.kind} + Buffer Wick ATR`;
    } else if (bufferedPoiSlDist < avgEntry * minSlPct) {
      slDist = rawAtrDist;
      slBasisLabel = `Guardrail Min SL ${(minSlPct * 100).toFixed(1)}% (${timeframe.toUpperCase()})`;
    }
  } else if (isLong && supports[0] && supports[0] < avgEntry) {
    const structDist = avgEntry - supports[0] + atr * 0.45;
    if (structDist >= avgEntry * minSlPct && structDist <= rawAtrDist * 1.55) {
      slDist = structDist;
      slBasisLabel = 'Swing Support + Buffer Wick ATR';
    }
  } else if (!isLong && resistances[0] && resistances[0] > avgEntry) {
    const structDist = resistances[0] - avgEntry + atr * 0.45;
    if (structDist >= avgEntry * minSlPct && structDist <= rawAtrDist * 1.55) {
      slDist = structDist;
      slBasisLabel = 'Swing Resistance + Buffer Wick ATR';
    }
  }

  // Ensure SL strictly clears entry3 with wick buffer and respects asset + timeframe floor/cap
  const minClearanceFromLeg3 = isLong
    ? Math.max(0, avgEntry - entry3) + atr * 0.45
    : Math.max(0, entry3 - avgEntry) + atr * 0.45;
  slDist = Math.max(
    Math.min(Math.max(slDist, avgEntry * minSlPct), avgEntry * maxSlPct),
    minClearanceFromLeg3,
  );

  const stopLoss = isLong ? Math.max(avgEntry - slDist, avgEntry * 0.5) : avgEntry + slDist;

  // Final effective SL distance after floor guard so TP1/TP2/TP3 always match exact R:R
  const effSlDist = Math.max(Math.abs(avgEntry - stopLoss), avgEntry * minSlPct);
  // Fee-aware TP1 multiplier: ensure Net R:R at TP1 stays >= 1.45 even on tight altcoin stops (0.1% round-trip fee)
  const feeRoundTripOnStop = (avgEntry * 0.001) / effSlDist;
  const minGrossRrTp1 = Math.max(1.5, 1.45 * (1 + feeRoundTripOnStop) + feeRoundTripOnStop);

  // Smart TP1/TP2/TP3: guarantee clean monotonic fee-adjusted R:R ladder
  const isCounterTrendBounce = Boolean(newsOptions?.isCounterTrendBounce);
  const ema20ArrForTp = isCounterTrendBounce ? calculateEMA(closedCandles, 20) : [];
  const ema20ForTp = ema20ArrForTp[ema20ArrForTp.length - 1]?.value ?? avgEntry;
  const opposingPoi = isLong ? poiAnalysis.bestShortPoi : poiAnalysis.bestLongPoi;

  let tp1 = isLong
    ? avgEntry + effSlDist * Math.max(isCounterTrendBounce ? 1.3 : 1.6, minGrossRrTp1)
    : avgEntry - effSlDist * Math.max(isCounterTrendBounce ? 1.3 : 1.6, minGrossRrTp1);
  let tp2 = isLong
    ? avgEntry + effSlDist * (isCounterTrendBounce ? 2.0 : 2.6)
    : avgEntry - effSlDist * (isCounterTrendBounce ? 2.0 : 2.6);
  let tp3 = isLong
    ? avgEntry + effSlDist * (isCounterTrendBounce ? 2.6 : 3.9)
    : avgEntry - effSlDist * (isCounterTrendBounce ? 2.6 : 3.9);

  if (isCounterTrendBounce) {
    const minBounceTp1R = 1.05;
    const maxBounceTp1R = 1.85;
    if (isLong) {
      const candidates = [ema20ForTp, opposingPoi.entryPrice, resistances[0]]
        .filter(
          (v): v is number =>
            typeof v === 'number' &&
            v >= avgEntry + effSlDist * minBounceTp1R &&
            v <= avgEntry + effSlDist * maxBounceTp1R,
        )
        .sort((a, b) => a - b);
      tp1 = candidates[0] ? candidates[0] * 0.998 : avgEntry + effSlDist * 1.3;
      const minTp1 = avgEntry + effSlDist * minBounceTp1R;
      const maxTp1 = avgEntry + effSlDist * maxBounceTp1R;
      tp1 = Math.min(Math.max(tp1, minTp1), maxTp1);

      const minTp2 = Math.max(tp1 + effSlDist * 0.35, avgEntry + effSlDist * 1.7);
      const maxTp2 = avgEntry + effSlDist * 2.3;
      const supResTp2 = [opposingPoi.entryPrice, resistances[0], resistances[1]]
        .filter((v): v is number => typeof v === 'number' && v >= avgEntry + effSlDist * 1.6 && v <= maxTp2)
        .sort((a, b) => a - b)[0];
      tp2 = supResTp2 ? Math.max(supResTp2 * 0.998, minTp2) : avgEntry + effSlDist * 2.0;
      tp2 = Math.min(Math.max(tp2, Math.max(tp1 + effSlDist * 0.25, avgEntry + effSlDist * 1.6)), maxTp2);

      const maxTp3Cap = avgEntry + effSlDist * 2.8;
      tp3 = Math.min(Math.max(tp2 + effSlDist * 0.35, avgEntry + effSlDist * 2.4), maxTp3Cap);
    } else {
      const candidates = [ema20ForTp, opposingPoi.entryPrice, supports[0]]
        .filter(
          (v): v is number =>
            typeof v === 'number' &&
            v <= avgEntry - effSlDist * minBounceTp1R &&
            v >= avgEntry - effSlDist * maxBounceTp1R,
        )
        .sort((a, b) => b - a);
      tp1 = candidates[0] ? candidates[0] * 1.002 : avgEntry - effSlDist * 1.3;
      const maxTp1 = avgEntry - effSlDist * minBounceTp1R;
      const minTp1 = avgEntry - effSlDist * maxBounceTp1R;
      tp1 = Math.max(Math.min(tp1, maxTp1), minTp1);

      const maxTp2 = Math.min(tp1 - effSlDist * 0.35, avgEntry - effSlDist * 1.7);
      const minTp2 = avgEntry - effSlDist * 2.3;
      const supResTp2 = [opposingPoi.entryPrice, supports[0], supports[1]]
        .filter((v): v is number => typeof v === 'number' && v <= avgEntry - effSlDist * 1.6 && v >= minTp2)
        .sort((a, b) => b - a)[0];
      tp2 = supResTp2 ? Math.min(supResTp2 * 1.002, maxTp2) : avgEntry - effSlDist * 2.0;
      tp2 = Math.max(Math.min(tp2, Math.min(tp1 - effSlDist * 0.25, avgEntry - effSlDist * 1.6)), minTp2);

      const minTp3Cap = avgEntry - effSlDist * 2.8;
      tp3 = Math.max(Math.min(tp2 - effSlDist * 0.35, avgEntry - effSlDist * 2.4), minTp3Cap);
    }
  } else if (isLong) {
    if (
      opposingPoi.entryPrice >= avgEntry + effSlDist * minGrossRrTp1 &&
      opposingPoi.entryPrice <= avgEntry + effSlDist * 1.95
    ) {
      tp1 = opposingPoi.entryPrice * 0.998;
    } else if (
      resistances[0] &&
      resistances[0] >= avgEntry + effSlDist * minGrossRrTp1 &&
      resistances[0] <= avgEntry + effSlDist * 1.95
    ) {
      tp1 = resistances[0] * 0.998;
    }
    const minTp1 = avgEntry + effSlDist * minGrossRrTp1;
    if (tp1 < minTp1) tp1 = minTp1;

    const minTp2 = Math.max(tp1 + effSlDist * 0.85, avgEntry + effSlDist * 2.5);
    if (
      resistances[1] &&
      resistances[1] >= minTp2 &&
      resistances[1] <= avgEntry + effSlDist * 3.4
    ) {
      tp2 = resistances[1] * 0.998;
    }
    if (tp2 < minTp2) tp2 = minTp2;

    const minTp3 = Math.max(tp2 + effSlDist * 1.1, avgEntry + effSlDist * 3.6);
    const maxTp3Cap = avgEntry + effSlDist * 5.8;
    if (tp3 < minTp3) tp3 = minTp3;
    if (tp3 > maxTp3Cap) tp3 = maxTp3Cap;
  } else {
    if (
      opposingPoi.entryPrice <= avgEntry - effSlDist * minGrossRrTp1 &&
      opposingPoi.entryPrice >= avgEntry - effSlDist * 1.95
    ) {
      tp1 = opposingPoi.entryPrice * 1.002;
    } else if (
      supports[0] &&
      supports[0] <= avgEntry - effSlDist * minGrossRrTp1 &&
      supports[0] >= avgEntry - effSlDist * 1.95
    ) {
      tp1 = supports[0] * 1.002;
    }
    const maxTp1 = avgEntry - effSlDist * minGrossRrTp1;
    if (tp1 > maxTp1) tp1 = maxTp1;

    const maxTp2 = Math.min(tp1 - effSlDist * 0.85, avgEntry - effSlDist * 2.5);
    if (
      supports[1] &&
      supports[1] <= maxTp2 &&
      supports[1] >= avgEntry - effSlDist * 3.4
    ) {
      tp2 = supports[1] * 1.002;
    }
    if (tp2 > maxTp2) tp2 = maxTp2;

    const maxTp3 = Math.min(tp2 - effSlDist * 1.1, avgEntry - effSlDist * 3.6);
    const minTp3Cap = avgEntry - effSlDist * 5.8;
    if (tp3 > maxTp3) tp3 = maxTp3;
    if (tp3 < minTp3Cap) tp3 = minTp3Cap;
  }

  if (newsSlMul > 1.02) {
    slBasisLabel = `${slBasisLabel} + News +${Math.round((newsSlMul - 1) * 100)}%`;
  }

  const slPct = effSlDist / avgEntry;
  const maxSafeLev = Math.min(isMajor ? 10 : 7, newsOptions?.maxLeverageCap ?? 10);
  const recommendedLeverage = Math.max(
    2,
    Math.min(maxSafeLev, Math.floor(1 / Math.max(slPct * 2.1 + 0.01, 0.08))),
  );

  return {
    direction,
    entryStyle,
    recommendedEntryMode: entryStyle === 'POI_LIMIT' ? 'LAYERING' : 'SINGLE',
    poiKind: targetPoi.kind,
    poiLabel,
    poiDistancePercent: entryStyle === 'POI_LIMIT' ? targetPoi.distancePercent : 0,
    poiZoneLow: targetPoi.zoneLow,
    poiZoneHigh: targetPoi.zoneHigh,
    entry1: roundPrice(entry1),
    entry2: roundPrice(entry2),
    entry3: roundPrice(entry3),
    avgEntry: roundPrice(avgEntry),
    stopLoss: roundPrice(stopLoss),
    tp1: roundPrice(Math.max(tp1, safePrice * 0.1)),
    tp2: roundPrice(Math.max(tp2, safePrice * 0.08)),
    tp3: roundPrice(Math.max(tp3, safePrice * 0.05)),
    recommendedLeverage,
    atrValue: atr,
    slPercent: Number((slPct * 100).toFixed(2)),
    slBasisLabel,
    hasFvgConfluence: Boolean(targetPoi.hasFvgConfluence),
  };
}

function evaluateSingleDirectionReadiness(params: {
  direction: TradeDirection;
  symbol: string;
  timeframe?: Timeframe;
  livePrice: number;
  htfTf: string;
  htfTrend: 'Bullish' | 'Bearish' | 'Sideways';
  htfRegime: HtfRegimeAnalysis;
  btcHtfTrend: 'Bullish' | 'Bearish' | 'Sideways';
  d1Trend?: 'Bullish' | 'Bearish' | 'Sideways';
  btc1dTrend?: 'Bullish' | 'Bearish' | 'Sideways';
  lastClose: number;
  ema20: number;
  ema50: number;
  vwap: number;
  rsi14: number;
  atr14: number;
  adx: number;
  plusDI: number;
  minusDI: number;
  volumeRatio: number;
  percentB: number;
  structure: ReturnType<typeof detectMarketStructure>;
  divergence: 'BULLISH' | 'BEARISH' | 'NONE';
  macdBull: boolean;
  macdBear: boolean;
  poiAnalysis: PoiAnalysisResult;
  zoneReaction: ZoneReactionAnalysis;
  isLiquidationBeforeSl: boolean;
  blendedNetRR: number;
  newsCondition?: CoinNewsCondition;
}): DirectionReadinessSnapshot {
  const {
    direction,
    symbol,
    timeframe = '4h',
    livePrice,
    htfTf,
    htfTrend,
    htfRegime,
    btcHtfTrend,
    d1Trend,
    btc1dTrend,
    lastClose,
    ema20,
    ema50,
    vwap,
    rsi14,
    atr14,
    adx,
    plusDI,
    minusDI,
    volumeRatio,
    percentB,
    structure,
    divergence,
    macdBull,
    macdBear,
    poiAnalysis,
    zoneReaction,
    isLiquidationBeforeSl,
    blendedNetRR,
    newsCondition,
  } = params;

  const isLong = direction === 'LONG';
  const bestPoi = isLong ? poiAnalysis.bestLongPoi : poiAnalysis.bestShortPoi;
  let score = 0;
  const autoChecklist: string[] = [];
  const strengths: string[] = [];
  const warnings: string[] = [];

  // 1. HTF Trend Alignment & Sideways Mode Range Guard (20 pts)
  const htfAligned = (isLong && htfTrend === 'Bullish') || (!isLong && htfTrend === 'Bearish');
  const atRangeExtreme =
    (isLong && htfRegime.isAtRangeBottom) || (!isLong && htfRegime.isAtRangeTop);
  if (htfAligned) {
    score += 20;
    autoChecklist.push('Struktur HTF Searah');
    strengths.push(`HTF ${htfTf.toUpperCase()} ${htfTrend} searah ${direction}`);
  } else if (htfRegime.isSideways) {
    if (atRangeExtreme) {
      score += 12;
      strengths.push(
        `Mode Range: Ekstrem ${isLong ? 'Support' : 'Resistance'} HTF (${htfRegime.rangePositionPct}%)`,
      );
      warnings.push(
        `HTF ${htfTf.toUpperCase()} Sideways (ADX ${htfRegime.adx}) — Mode Range: ambil cepat di ekstrem S/R saja.`,
      );
    } else {
      score += 2;
      warnings.push(
        `HTF ${htfTf.toUpperCase()} Sideways — Mode Range: harga di tengah range (${htfRegime.rangePositionPct}%), hindari trend-following.`,
      );
    }
  } else {
    warnings.push(
      `Arah ${direction} melawan HTF ${htfTf.toUpperCase()} (${htfTrend}) — gunakan Limit POI di zona ekstrem saja.`,
    );
  }

  // 2. Institutional POI Quality: OB+FVG > OB > SR_FLIP > OTE > EMA_VWAP > FVG Only (20 pts)
  const hasSweepConfirm =
    (isLong && poiAnalysis.liquiditySweep === 'BULLISH_SWEEP') ||
    (!isLong && poiAnalysis.liquiditySweep === 'BEARISH_SWEEP');
  const hasDivConfirm =
    (isLong && divergence === 'BULLISH') || (!isLong && divergence === 'BEARISH');

  if (bestPoi.kind === 'OB') {
    score += bestPoi.hasFvgConfluence ? 18 : 15;
    autoChecklist.push('Harga di Key Support / Resistance');
    strengths.push(
      `${bestPoi.label} (${bestPoi.distancePercent >= 0 ? '+' : ''}${bestPoi.distancePercent}% dari live)`,
    );
  } else if (bestPoi.kind === 'SR_FLIP') {
    score += 14;
    autoChecklist.push('Harga di Key Support / Resistance');
    strengths.push(`${bestPoi.label} terdeteksi`);
  } else if (bestPoi.kind === 'OTE') {
    score += 12;
    autoChecklist.push('Harga di Key Support / Resistance');
    strengths.push(`${bestPoi.label} terdeteksi`);
  } else if (bestPoi.kind === 'EMA_VWAP') {
    score += 10;
    strengths.push('Pullback Dinamis EMA20 / VWAP');
  } else if (bestPoi.kind === 'FVG') {
    if (hasSweepConfirm || hasDivConfirm) {
      score += 11;
      autoChecklist.push('Harga di Key Support / Resistance');
      strengths.push(`${bestPoi.label} + Konfirmasi ${hasSweepConfirm ? 'Sweep' : 'RSI Div'}`);
    } else {
      score = Math.max(0, score - 10);
      warnings.push(
        'FVG Only tanpa konfluensi OB / S-R Flip (penalti -10) — tunggu konfirmasi Liquidity Sweep atau RSI Divergence.',
      );
    }
  }

  if (hasSweepConfirm) {
    score += 4;
    strengths.push(isLong ? 'Bullish Liquidity Sweep Reclaim' : 'Bearish Liquidity Sweep Reclaim');
  }

  // 3. EMA 20/50 + Market Structure (16 pts)
  const emaAligned = isLong
    ? lastClose > ema20 && ema20 > ema50
    : lastClose < ema20 && ema20 < ema50;
  if (emaAligned) {
    score += 12;
    autoChecklist.push('Konfirmasi EMA 20/50');
    strengths.push(isLong ? 'EMA 20 > EMA 50 Bullish' : 'EMA 20 < EMA 50 Bearish');
  } else if ((isLong && lastClose > ema20) || (!isLong && lastClose < ema20)) {
    score += 6;
  } else {
    warnings.push('Harga belum searah EMA 20/50 — tunggu limit pullback / retest.');
  }
  if (
    (isLong && (structure.structure === 'UPTREND_HH_HL' || structure.bosBullish)) ||
    (!isLong && (structure.structure === 'DOWNTREND_LH_LL' || structure.bosBearish))
  ) {
    score += 4;
  }

  // 4. Volume, VWAP & MACD Momentum (14 pts)
  const vwapOk = isLong ? lastClose >= vwap * 0.998 : lastClose <= vwap * 1.002;
  const macdOk = isLong ? macdBull : macdBear;
  if (volumeRatio >= 1.15 && vwapOk) {
    score += 9;
    autoChecklist.push('Volume Spike / Orderflow Kuat');
    strengths.push(`Vol candle ${volumeRatio.toFixed(1)}x & searah VWAP`);
  } else if (vwapOk || volumeRatio >= 1.1) {
    score += 5;
  }
  if (macdOk) score += 5;

  // 5. RSI Health, Divergence & Anti-Chasing (15 pts)
  const distAtr = atr14 > 0 ? Math.abs(livePrice - ema20) / atr14 : 0;
  const overextended =
    (isLong && (rsi14 > 73 || distAtr > 2.5 || percentB > 1.02)) ||
    (!isLong && (rsi14 < 27 || distAtr > 2.5 || percentB < -0.02));
  if (!overextended) {
    score += 11;
    autoChecklist.push('RSI Tidak Overextended');
  } else {
    warnings.push(
      `Harga live overextended (RSI ${rsi14.toFixed(1)}, ${distAtr.toFixed(1)} ATR dari EMA20) — WAJIB pakai Limit Pullback POI, jangan entry Market!`,
    );
  }
  if ((isLong && divergence === 'BULLISH') || (!isLong && divergence === 'BEARISH')) {
    score += 4;
    strengths.push(isLong ? 'Bullish RSI Divergence' : 'Bearish RSI Divergence');
  }

  // 6. BTC Macro Alignment + ADX + Risk Health (15 pts)
  const btcAligned =
    symbol === 'BTCUSDT' ||
    btcHtfTrend === 'Sideways' ||
    (isLong && btcHtfTrend === 'Bullish') ||
    (!isLong && btcHtfTrend === 'Bearish');

  if (btcAligned) score += 6;
  else warnings.push(`Melawan HTF BTC (${btcHtfTrend}) — kurangi risk ke 0.5%.`);

  if (adx >= 20 && (isLong ? plusDI > minusDI : minusDI > plusDI)) {
    score += 4;
    strengths.push(`ADX ${adx} tren solid`);
  } else if (adx < 15) {
    warnings.push(`ADX ${adx} rendah (sideways / rawan whipsaw).`);
  }

  if (!isLiquidationBeforeSl && blendedNetRR >= 1.5) {
    score += 5;
    autoChecklist.push('Funding & Risk Management Sehat');
  } else if (isLiquidationBeforeSl) {
    score = Math.max(0, score - 25);
  }

  // 7. Defense-First News & Macro Catalyst Adjustment
  if (newsCondition && newsCondition.regime !== 'NEUTRAL') {
    const newsDelta = isLong ? newsCondition.scoreDeltaLong : newsCondition.scoreDeltaShort;
    score += newsDelta;

    if (newsCondition.regime === 'CRITICAL_RISK' && isLong) {
      warnings.unshift(`BAHAYA NEWS: ${newsCondition.headline}`);
    } else if (newsCondition.regime === 'EVENT_VOLATILITY') {
      warnings.unshift(`${newsCondition.badgeLabel}: ${newsCondition.futuresAdjustment.summaryTag}`);
    } else if (newsCondition.regime === 'CAUTION_NEWS') {
      if (isLong || newsDelta < 0) {
        warnings.unshift(`${newsCondition.badgeLabel}: ${newsCondition.futuresAdjustment.summaryTag}`);
      } else {
        strengths.push(`Sentimen News Negatif mendukung arah SHORT`);
      }
    } else if (newsCondition.regime === 'POSITIVE_CATALYST') {
      if (isLong) {
        strengths.unshift(`${newsCondition.badgeLabel} (+${newsDelta} skor)`);
      } else {
        warnings.unshift(`Melawan ${newsCondition.badgeLabel} — hati-hati Short Squeeze`);
      }
    }
  }

  // 8. Demand Bounce Opportunity & Opposing-Zone Crowding Guard (synced with Scanner & Analysis)
  const isBounce = isLong ? zoneReaction.isDemandBounce : zoneReaction.isSupplyRejection;
  const isStrongBounce = isLong
    ? zoneReaction.isStrongDemandBounce
    : zoneReaction.isStrongSupplyRejection;
  const proofs = isLong ? zoneReaction.demandRejectionProofs : zoneReaction.supplyRejectionProofs;

  if (isBounce) {
    score += isStrongBounce ? 16 : 11;
    strengths.unshift(
      `${isLong ? 'DEMAND BOUNCE' : 'SUPPLY REJECT'}: ${proofs.slice(0, 2).join(' + ')}`,
    );
    if (!htfAligned && !htfRegime.isSideways) {
      warnings.unshift(
        `Counter-Trend Bounce: saran Risk ${isStrongBounce ? '1%' : '0.5%'} & target realistis TP1/TP2 di EMA20/${isLong ? 'Supply' : 'Demand'}`,
      );
    }
  } else if (!isLong && zoneReaction.atDemandZone) {
    score -= 18;
    warnings.unshift(
      `JANGAN SHORT DI DEMAND: Harga sudah dekat/di dalam Demand (${zoneReaction.distToDemandPct}%) — rawan mantul naik!`,
    );
  } else if (isLong && zoneReaction.atSupplyZone) {
    score -= 18;
    warnings.unshift(
      `JANGAN LONG DI SUPPLY: Harga sudah dekat/di dalam Supply (${zoneReaction.distToSupplyPct}%) — sisa ruang naik sempit!`,
    );
  }

  // 1H Execution Guardrail: live journal shows 1H suffers heavy fakeouts & tight-wick stops.
  // Require extra confirmation (Liquidity Sweep or RSI Divergence + HTF & BTC alignment) for Grade A/A+.
  let cappedScore = Math.max(0, Math.min(100, Math.round(score)));
  if (timeframe === '1h') {
    const btcAligned1h =
      (isLong && btcHtfTrend === 'Bullish') || (!isLong && btcHtfTrend === 'Bearish');
    const hasExtra1hConfirm = hasSweepConfirm || hasDivConfirm;
    const counter1dOn1h =
      (isLong && (d1Trend === 'Bearish' || btc1dTrend === 'Bearish')) ||
      (!isLong && (d1Trend === 'Bullish' || btc1dTrend === 'Bullish'));
    cappedScore = Math.max(0, cappedScore - 10);
    if (!hasExtra1hConfirm) {
      cappedScore = Math.max(0, cappedScore - 6);
      warnings.unshift(
        `TF 1H wajib konfirmasi ekstra (Liquidity Sweep / RSI Divergence) — tanpa itu skor ditahan agar tidak fakeout.`,
      );
    } else {
      warnings.unshift(
        `TF 1H rawan noise (WR historis rendah) — gunakan SL 2.15× ATR (min 2.2% altcoin) & pertimbangkan risiko 0.5%.`,
      );
    }
    if (counter1dOn1h) {
      cappedScore = Math.max(0, cappedScore - 8);
      const macro1d = d1Trend === 'Bearish' || d1Trend === 'Bullish' ? d1Trend : btc1dTrend;
      warnings.unshift(
        `Melawan tren makro 1D (${macro1d}) — 1H rawan jebakan dead-cat bounce.`,
      );
    }
    if (counter1dOn1h || (!(htfAligned && btcAligned1h && hasExtra1hConfirm) && cappedScore >= 70)) {
      cappedScore = Math.min(cappedScore, 69);
      warnings.push(
        `Grade 1H dibatasi maks. B karena belum lengkap (HTF 4H + BTC + 1D searah + Sweep/Divergence).`,
      );
    }
  }

  const finalScore = Math.max(0, Math.min(100, cappedScore));
  return {
    direction,
    score: finalScore,
    grade: scoreToGrade(finalScore),
    autoChecklist,
    strengths: strengths.slice(0, 4),
    warnings: warnings.slice(0, 4),
  };
}

/**
 * Evaluates BOTH LONG and SHORT setup readiness objectively on closed Binance candles,
 * detects institutional POI zones (OB / FVG / OTE / S-R Flip), and generates Limit Pullback levels.
 */
export function analyzeFuturesSetupReadiness(params: {
  symbol: string;
  livePrice: number;
  direction: TradeDirection;
  timeframe: Timeframe;
  primaryCandles: Candle[];
  htfCandles: Candle[];
  btcHtfCandles: Candle[];
  d1Trend?: 'Bullish' | 'Bearish' | 'Sideways';
  btc1dTrend?: 'Bullish' | 'Bearish' | 'Sideways';
  isLiquidationBeforeSl: boolean;
  blendedNetRR: number;
  newsCondition?: CoinNewsCondition;
}): FuturesSetupReadiness {
  const {
    symbol,
    livePrice,
    direction,
    timeframe,
    primaryCandles,
    htfCandles,
    btcHtfCandles,
    d1Trend,
    btc1dTrend,
    isLiquidationBeforeSl,
    blendedNetRR,
    newsCondition,
  } = params;

  const htfTf = getHigherTimeframeForSetup(timeframe);
  const closed = primaryCandles.length > 60 ? primaryCandles.slice(0, -1) : primaryCandles;
  const htfClosed = htfCandles.length > 35 ? htfCandles.slice(0, -1) : htfCandles;
  const btcClosed = btcHtfCandles.length > 35 ? btcHtfCandles.slice(0, -1) : btcHtfCandles;

  const htfRegime = evaluateHtfRegime(htfClosed, htfTf);
  const htfTrend = htfRegime.trend;
  const btcHtfTrend = evaluateSingleTimeframeTrend(btcClosed, htfTf).trend;
  const poiAnalysis = detectPoiZones(closed, livePrice);
  const zoneReaction = evaluateZoneReaction(closed, livePrice, poiAnalysis);

  const newsLevelOpts = newsCondition
    ? {
        slBufferMultiplier: newsCondition.futuresAdjustment.slBufferMultiplier,
        maxLeverageCap: newsCondition.futuresAdjustment.maxLeverageCap,
      }
    : undefined;

  const smartLongLevels = buildSmartFuturesLevels(
    closed,
    livePrice,
    'LONG',
    undefined,
    'POI_LIMIT',
    undefined,
    symbol,
    timeframe,
    newsLevelOpts,
  );
  const smartShortLevels = buildSmartFuturesLevels(
    closed,
    livePrice,
    'SHORT',
    undefined,
    'POI_LIMIT',
    undefined,
    symbol,
    timeframe,
    newsLevelOpts,
  );

  if (closed.length < 35) {
    const emptySnap = (dir: TradeDirection): DirectionReadinessSnapshot => ({
      direction: dir,
      score: 50,
      grade: 'C',
      autoChecklist: [],
      strengths: [],
      warnings: ['Memuat data candle historis...'],
    });
    return {
      readinessScore: 50,
      readinessGrade: 'C',
      recommendedDirection: direction,
      longReadiness: emptySnap('LONG'),
      shortReadiness: emptySnap('SHORT'),
      htfTrend,
      htfRegime,
      btcHtfTrend,
      rsi14: 50,
      adx14: 18,
      volumeRatio: 1,
      atr14: livePrice * 0.015,
      ema20: livePrice,
      ema50: livePrice,
      vwap: livePrice,
      divergence: 'NONE',
      structureLabel: 'Memuat data candle...',
      poiAnalysis,
      zoneReaction,
      autoChecklist: [],
      strengths: [],
      warnings: ['Data candle historis belum cukup untuk audit penuh.'],
      smartLevels: direction === 'LONG' ? smartLongLevels : smartShortLevels,
      smartLongLevels,
      smartShortLevels,
    };
  }

  const lastClose = closed[closed.length - 1].close;
  const ema20Arr = calculateEMA(closed, 20);
  const ema50Arr = calculateEMA(closed, 50);
  const rsiArr = calculateRSI(closed, 14);
  const atrArr = calculateATR(closed, 14);
  const macdArr = calculateMACD(closed, 12, 26, 9);
  const adxRes = calculateADX(closed, 14);
  const vwap = calculateRollingVWAP(closed, 24);
  const bb = calculateBollingerBands(closed, 20, 2);
  const volumeRatio = calculateCandleVolumeRatio(closed, 20);
  const structure = detectMarketStructure(closed);
  const divergence = detectRsiDivergence(closed, rsiArr);

  const ema20 = ema20Arr[ema20Arr.length - 1]?.value ?? lastClose;
  const ema50 = ema50Arr[ema50Arr.length - 1]?.value ?? lastClose;
  const rsi14 = rsiArr[rsiArr.length - 1]?.value ?? 50;
  const atr14 = atrArr[atrArr.length - 1]?.value ?? lastClose * 0.015;
  const macdCur = macdArr[macdArr.length - 1];
  const macdPrev = macdArr[macdArr.length - 2];

  const macdBull = Boolean(
    macdCur && macdPrev && (macdCur.histogram > 0 || macdCur.histogram > macdPrev.histogram),
  );
  const macdBear = Boolean(
    macdCur && macdPrev && (macdCur.histogram < 0 || macdCur.histogram < macdPrev.histogram),
  );

  const common = {
    symbol,
    timeframe,
    livePrice,
    htfTf,
    htfTrend,
    htfRegime,
    btcHtfTrend,
    d1Trend,
    btc1dTrend,
    lastClose,
    ema20,
    ema50,
    vwap,
    rsi14,
    atr14,
    adx: adxRes.adx,
    plusDI: adxRes.plusDI,
    minusDI: adxRes.minusDI,
    volumeRatio,
    percentB: bb.percentB,
    structure,
    divergence,
    macdBull,
    macdBear,
    poiAnalysis,
    zoneReaction,
    isLiquidationBeforeSl,
    blendedNetRR,
    newsCondition,
  };

  const longReadiness = evaluateSingleDirectionReadiness({ ...common, direction: 'LONG' });
  const shortReadiness = evaluateSingleDirectionReadiness({ ...common, direction: 'SHORT' });

  const recommendedDirection: TradeDirection =
    shortReadiness.score > longReadiness.score ? 'SHORT' : 'LONG';

  const activeSnap = direction === 'LONG' ? longReadiness : shortReadiness;

  const structureLabelMap: Record<typeof structure.structure, string> = {
    UPTREND_HH_HL: 'Uptrend (HH/HL)',
    DOWNTREND_LH_LL: 'Downtrend (LH/LL)',
    SQUEEZE: 'Volatility Squeeze',
    RANGE: 'Konsolidasi Range',
  };

  return {
    readinessScore: activeSnap.score,
    readinessGrade: activeSnap.grade,
    recommendedDirection,
    longReadiness,
    shortReadiness,
    htfTrend,
    htfRegime,
    btcHtfTrend,
    rsi14: Number(rsi14.toFixed(1)),
    adx14: adxRes.adx,
    volumeRatio,
    atr14,
    ema20,
    ema50,
    vwap,
    divergence,
    structureLabel: structureLabelMap[structure.structure],
    poiAnalysis,
    zoneReaction,
    autoChecklist: activeSnap.autoChecklist,
    strengths: activeSnap.strengths,
    warnings: activeSnap.warnings,
    smartLevels: recommendedDirection === 'SHORT' ? smartShortLevels : smartLongLevels,
    smartLongLevels,
    smartShortLevels,
  };
}

export interface StrategyComparisonItem {
  strategy: BacktestStrategyId;
  label: string;
  result: BacktestResult;
}

export function compareBacktestStrategies(
  candles: Candle[],
  symbol: string,
  timeframe: Timeframe,
  targetRR: number,
  atrMultiplier: number,
  directionFilter?: TradeDirection,
  exitMode: 'PARTIAL_BE' | 'FIXED_RR' = 'PARTIAL_BE',
): StrategyComparisonItem[] {
  const defs: Array<{ id: BacktestStrategyId; label: string }> = [
    { id: 'high_conviction', label: 'High-Conviction' },
    { id: 'smc_sweep', label: 'SMC Sweep' },
    { id: 'ema_pullback', label: 'EMA Pullback' },
    { id: 'breakout_volume', label: 'Breakout + Vol' },
    { id: 'rsi_reversal', label: 'RSI Reversal' },
  ];

  return defs
    .map((d) => ({
      strategy: d.id,
      label: d.label,
      result: runBacktest(candles, {
        symbol,
        strategy: d.id,
        timeframe,
        targetRR,
        atrMultiplier,
        feeRate: 0.001,
        slippageRate: 0.0004,
        directionFilter,
        exitMode,
      }),
    }))
    .sort((a, b) => {
      const score = (r: BacktestResult) => {
        const oosAdj =
          r.oos.verdict === 'ROBUST'
            ? 8
            : r.oos.verdict === 'MODERATE'
              ? 3
              : r.oos.verdict === 'OVERFIT'
                ? -6
                : 0;
        return (
          (r.totalTrades >= 4 ? 1 : r.totalTrades >= 3 ? 0.65 : 0.25) *
            (Math.min(r.profitFactor, 3.5) * 10 + r.expectancyR * 16 + r.netPnlPercent * 0.35) +
          oosAdj
        );
      };
      return score(b.result) - score(a.result);
    });
}
