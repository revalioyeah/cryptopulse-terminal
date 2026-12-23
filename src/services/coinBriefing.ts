import type {
  Candle,
  Coin,
  DerivativesSnapshot,
  HyperliquidConsensusRow,
  LiquidationCluster,
  MtfTrendItem,
  TechnicalSummary,
  Timeframe,
  TradeDirection,
} from '../types';
import type { CryptoNewsItem } from './adapters/newsAdapter';
import {
  type HtfRegimeAnalysis,
  type PoiZone,
  type ZoneReactionAnalysis,
  calculateADX,
  calculateCandleVolumeRatio,
  calculateRSI,
  detectMarketStructure,
  detectPoiZones,
  detectRsiDivergence,
  evaluateHtfRegime,
  evaluateSingleTimeframeTrend,
  evaluateZoneReaction,
} from './indicators';
import { type CoinNewsCondition, evaluateCoinNewsCondition } from './newsIntelligence';
import {
  type SmartFuturesLevels,
  buildSmartFuturesLevels,
  getHigherTimeframeForSetup,
} from './setupAdvisor';
import { type SpotEntryRegimeAssessment, evaluateSpotEntryRegime } from './spotScoring';
import { formatCompactUsd, formatPrice } from '../utils/format';
import { getMinSlPercent } from '../utils/riskCalc';

export type WatchpointTone = 'good' | 'warn' | 'danger';

export interface CoinWatchpoint {
  id: string;
  tone: WatchpointTone;
  category: string;
  title: string;
  detail: string;
}

export interface PriceLadderItem {
  id: string;
  label: string;
  sublabel: string;
  price: number;
  distancePct: number; // signed % vs livePrice
  kind: 'RESISTANCE' | 'LIQ_SHORT' | 'TP' | 'LIVE' | 'POI' | 'SUPPORT' | 'LIQ_LONG' | 'SL';
}

export interface CoinMarketBriefing {
  assetLabel: string;
  timeframe: Timeframe;
  htfTimeframe: '15m' | '1h' | '4h' | '1d';
  livePrice: number;
  leanDirection: TradeDirection;
  marketStateBadge: string;
  marketStateTone: 'bull' | 'bear' | 'warn';
  actionBadge: string;
  actionTone: 'bull' | 'bear' | 'warn';
  actionHeadline: string;
  actionOneLiner: string;
  futuresGate: 'LAYAK_LIMIT' | 'MODE_RANGE' | 'TUNGGU_PULLBACK' | 'SKIP';
  futuresGateLabel: string;
  structureLabel: string;
  structureTone: string;
  adxValue: number;
  adxLabel: string;
  adxTone: string;
  atrPct: number;
  volRatio: number;
  volTone: string;
  divergence: 'BULLISH' | 'BEARISH' | 'NONE';
  htfRegime: HtfRegimeAnalysis;
  zoneReaction: ZoneReactionAnalysis;
  bounceBadge?: string;
  recommendedRiskPct: number;
  minSafeSlPct: number;
  smartFutures: SmartFuturesLevels;
  bestLongPoi: PoiZone;
  bestShortPoi: PoiZone;
  spotRegime: SpotEntryRegimeAssessment;
  newsCondition: CoinNewsCondition;
  watchpoints: CoinWatchpoint[];
  topBadges: Array<{ tone: WatchpointTone; label: string }>;
  keyLevels: PriceLadderItem[];
  scenarios: {
    primaryTitle: string;
    primaryText: string;
    invalidationTitle: string;
    invalidationText: string;
  };
  plainSummaries: {
    derivatives: string;
    mtf: string;
    liquidation: string;
    whale: string | null;
  };
}

export interface BuildCoinBriefingInput {
  coin: Coin;
  timeframe: Timeframe;
  candles: Candle[];
  htfCandles: Candle[];
  candles1d?: Candle[];
  candles4h?: Candle[];
  btcHtfTrend: 'Bullish' | 'Bearish' | 'Sideways';
  btc1dCandles?: Candle[];
  mtfItems: MtfTrendItem[];
  summary: TechnicalSummary;
  rsVsBtc24h: number | null;
  derivatives?: DerivativesSnapshot;
  liqClusters: LiquidationCluster[];
  hlConsensus?: HyperliquidConsensusRow | null;
  newsItems?: CryptoNewsItem[];
  newsCondition?: CoinNewsCondition;
  nowMs?: number;
}

function signedPct(target: number, live: number): number {
  if (live <= 0 || target <= 0) return 0;
  return Number((((target - live) / live) * 100).toFixed(2));
}

function formatPoiQualityName(poi: PoiZone): string {
  if (poi.kind === 'OB' && poi.hasFvgConfluence) return 'OB + FVG Confluence';
  if (poi.kind === 'OB') return 'Order Block (OB)';
  if (poi.kind === 'SR_FLIP') return 'S-R Flip Retest';
  if (poi.kind === 'OTE') return 'Fibonacci OTE';
  if (poi.kind === 'EMA_VWAP') return 'Pullback EMA20/VWAP';
  return 'FVG Only';
}

export function buildCoinMarketBriefing(input: BuildCoinBriefingInput): CoinMarketBriefing | null {
  const {
    coin,
    timeframe,
    candles,
    htfCandles,
    candles1d,
    candles4h,
    btcHtfTrend,
    btc1dCandles,
    mtfItems,
    summary,
    rsVsBtc24h,
    derivatives,
    liqClusters,
    hlConsensus,
    newsItems,
    newsCondition: precomputedNewsCondition,
    nowMs = Date.now(),
  } = input;

  if (!candles || candles.length < 32) return null;
  const closed = candles.slice(0, -1);
  const livePrice = coin.price > 0 ? coin.price : (candles[candles.length - 1]?.close ?? 0);
  if (closed.length < 30 || livePrice <= 0) return null;

  const htfTimeframe = getHigherTimeframeForSetup(timeframe);
  const htfClosed = htfCandles.length > 32 ? htfCandles.slice(0, -1) : closed;
  const htfRegime = evaluateHtfRegime(htfClosed, htfTimeframe);
  const d1Trend =
    candles1d && candles1d.length > 35
      ? evaluateSingleTimeframeTrend(candles1d.slice(0, -1), '1d').trend
      : mtfItems.find((m) => m.timeframe === '1d')?.trend;
  const btc1dTrend =
    btc1dCandles && btc1dCandles.length > 35
      ? evaluateSingleTimeframeTrend(btc1dCandles.slice(0, -1), '1d').trend
      : undefined;

  const structure = detectMarketStructure(closed);
  const adxRes = calculateADX(closed, 14);
  const volRatio = calculateCandleVolumeRatio(closed, 20);
  const rsiSeries = calculateRSI(closed, 14);
  const divergence = detectRsiDivergence(closed, rsiSeries);
  const poi = detectPoiZones(closed, livePrice);
  const zoneReaction = evaluateZoneReaction(closed, livePrice, poi, rsiSeries);

  const atrPct = Number(((summary.atr14 / livePrice) * 100).toFixed(2));
  const distFromEma20Atr =
    summary.atr14 > 0 ? Math.abs(livePrice - summary.ema20) / summary.atr14 : 0;
  const minSafeSlPct = getMinSlPercent(coin.symbol, timeframe);

  const bullMtf = mtfItems.filter((m) => m.trend === 'Bullish').length;
  const bearMtf = mtfItems.filter((m) => m.trend === 'Bearish').length;

  // Determine lean direction objectively:
  // 1) Active Demand Bounce with concrete rejection proof flips bearish drift -> LONG bounce opportunity!
  // 2) Active Supply Rejection flips bullish drift -> SHORT rejection opportunity!
  // 3) HTF Sideways extreme overrides weak score in Mode Range.
  let leanDirection: TradeDirection = summary.score >= 0 ? 'LONG' : 'SHORT';
  if (zoneReaction.isDemandBounce && !zoneReaction.isSupplyRejection) {
    leanDirection = 'LONG';
  } else if (zoneReaction.isSupplyRejection && !zoneReaction.isDemandBounce) {
    leanDirection = 'SHORT';
  } else if (htfRegime.isSideways) {
    if (htfRegime.isAtRangeBottom) leanDirection = 'LONG';
    else if (htfRegime.isAtRangeTop) leanDirection = 'SHORT';
  }
  const isLong = leanDirection === 'LONG';
  const isActiveBounce = isLong ? zoneReaction.isDemandBounce : zoneReaction.isSupplyRejection;
  const isStrongBounce = isLong
    ? zoneReaction.isStrongDemandBounce
    : zoneReaction.isStrongSupplyRejection;
  const bounceProofs = isLong
    ? zoneReaction.demandRejectionProofs
    : zoneReaction.supplyRejectionProofs;

  const newsCondition =
    precomputedNewsCondition ??
    evaluateCoinNewsCondition({
      coin,
      newsItems: newsItems ?? [],
      nowMs,
    });

  const htfAligned =
    (isLong && htfRegime.trend === 'Bullish') || (!isLong && htfRegime.trend === 'Bearish');
  const counter1dOn1h =
    timeframe === '1h' &&
    ((isLong && (d1Trend === 'Bearish' || btc1dTrend === 'Bearish')) ||
      (!isLong && (d1Trend === 'Bullish' || btc1dTrend === 'Bullish')));

  const smartFutures = buildSmartFuturesLevels(
    closed,
    livePrice,
    leanDirection,
    undefined,
    'POI_LIMIT',
    undefined,
    coin.symbol,
    timeframe,
    {
      slBufferMultiplier: newsCondition.futuresAdjustment.slBufferMultiplier,
      maxLeverageCap: newsCondition.futuresAdjustment.maxLeverageCap,
      isCounterTrendBounce: isActiveBounce && !htfAligned,
    },
  );
  const activePoi = isLong ? poi.bestLongPoi : poi.bestShortPoi;
  const poiQualityName = formatPoiQualityName(activePoi);

  const hasSweepConfirm =
    (isLong && poi.liquiditySweep === 'BULLISH_SWEEP') ||
    (!isLong && poi.liquiditySweep === 'BEARISH_SWEEP');
  const hasDivConfirm =
    (isLong && divergence === 'BULLISH') || (!isLong && divergence === 'BEARISH');
  const isUnconfirmedFvgOnly = activePoi.kind === 'FVG' && !hasSweepConfirm && !hasDivConfirm;

  const atRangeExtreme =
    (isLong && htfRegime.isAtRangeBottom) || (!isLong && htfRegime.isAtRangeTop);
  const htfMiddleChop = htfRegime.isSideways && !atRangeExtreme;
  const isLocalChop = adxRes.adx < 18 && !structure.bosBullish && !structure.bosBearish;
  const isOverextended =
    distFromEma20Atr >= 1.85 ||
    (isLong && summary.rsi14 > 72) ||
    (!isLong && summary.rsi14 < 28);
  const counterBtc =
    coin.symbol !== 'BTCUSDT' &&
    ((isLong && btcHtfTrend === 'Bearish') || (!isLong && btcHtfTrend === 'Bullish'));
  const fundingPct = derivatives && !derivatives.isMock ? derivatives.fundingRate8h : 0;
  const fundingCrowded =
    derivatives &&
    !derivatives.isMock &&
    ((isLong && fundingPct >= 0.04) || (!isLong && fundingPct <= -0.03));

  // Hyperliquid Whale check for this coin
  const hlTotalUsd = hlConsensus ? hlConsensus.longUsd + hlConsensus.shortUsd : 0;
  const hlMeaningful = Boolean(hlConsensus && hlTotalUsd >= 3_000_000 && hlConsensus.dominancePct >= 62);
  const hlAligned = hlMeaningful && hlConsensus?.dominantSide === leanDirection;
  const hlConflict = hlMeaningful && hlConsensus?.dominantSide !== leanDirection;

  // Build color-coded Watchpoints ("Hal yang Perlu Diperhatikan")
  const watchpoints: CoinWatchpoint[] = [];

  // 1. HTF Regime & Sideways Mode Range
  if (htfMiddleChop) {
    watchpoints.push({
      id: 'htf-sideways-mid',
      tone: 'danger',
      category: 'Arah Besar HTF',
      title: `HTF ${htfTimeframe.toUpperCase()} Sideways — Posisi Tengah Range (${htfRegime.rangePositionPct}%)`,
      detail: `ADX HTF hanya ${htfRegime.adx} (<19). Hindari buka Futures trend-following di tengah range; tunggu harga ke pinggir Support (${formatPrice(htfRegime.rangeLow)}) atau Resistance (${formatPrice(htfRegime.rangeHigh)}).`,
    });
  } else if (htfRegime.isSideways && atRangeExtreme) {
    watchpoints.push({
      id: 'htf-sideways-ext',
      tone: 'warn',
      category: 'Arah Besar HTF',
      title: `HTF ${htfTimeframe.toUpperCase()} Sideways — Mode Range (Ekstrem ${isLong ? 'Bawah' : 'Atas'} ${htfRegime.rangePositionPct}%)`,
      detail: `Harga berada di pinggir rentang. Boleh pantau pantulan cepat ${leanDirection} dengan target realistis TP1/TP2, jangan tahan terlalu jauh.`,
    });
  } else if (htfAligned) {
    watchpoints.push({
      id: 'htf-aligned',
      tone: 'good',
      category: 'Arah Besar HTF',
      title: `Tren Besar ${htfTimeframe.toUpperCase()} ${htfRegime.trend} Searah ${leanDirection} (ADX ${htfRegime.adx})`,
      detail: `Struktur timeframe besar searah dengan rencana ${leanDirection}. Probabilitas follow-through lebih tinggi.`,
    });
  } else {
    watchpoints.push({
      id: 'htf-counter',
      tone: 'warn',
      category: 'Arah Besar HTF',
      title: `Berlawanan dengan HTF ${htfTimeframe.toUpperCase()} (${htfRegime.trend})`,
      detail: `Setup ${leanDirection} bersifat counter-trend terhadap ${htfTimeframe.toUpperCase()}. Kurangi risiko ke 0.5% atau tunggu struktur sejajar.`,
    });
  }

  // 2. BTC Macro Alignment & Relative Strength
  if (coin.symbol !== 'BTCUSDT') {
    if (counterBtc) {
      watchpoints.push({
        id: 'btc-counter',
        tone: 'danger',
        category: 'Arah BTC',
        title: `Melawan Tren Besar BTC (${btcHtfTrend})`,
        detail: `Saat BTC ${btcHtfTrend}, altcoin yang mengambil ${leanDirection} rawan terseret balik. Prioritaskan posisi searah BTC atau pangkas risiko 0.5%.`,
      });
    } else if (rsVsBtc24h !== null && ((isLong && rsVsBtc24h >= 1.0) || (!isLong && rsVsBtc24h <= -1.0))) {
      watchpoints.push({
        id: 'btc-rs-strong',
        tone: 'good',
        category: 'Arah BTC',
        title: `Searah BTC (${btcHtfTrend}) · RS ${rsVsBtc24h >= 0 ? '+' : ''}${rsVsBtc24h}% vs BTC`,
        detail: isLong
          ? `${coin.baseAsset} bergerak lebih kuat dari BTC dalam 24 jam terakhir (leader).`
          : `${coin.baseAsset} melemah lebih cepat dari BTC (laggard ideal untuk SHORT).`,
      });
    } else {
      watchpoints.push({
        id: 'btc-aligned',
        tone: 'good',
        category: 'Arah BTC',
        title: `Searah Tren HTF BTC (${btcHtfTrend})`,
        detail: `Tidak bertabrakan dengan arah utama Bitcoin pada timeframe ${htfTimeframe.toUpperCase()}.`,
      });
    }
  }

  // 3. POI Zone Quality (OB+FVG / S-R Flip vs FVG Only Penalty)
  if (activePoi.kind === 'OB' || activePoi.kind === 'SR_FLIP') {
    watchpoints.push({
      id: 'poi-strong',
      tone: 'good',
      category: 'Zona Entry (POI)',
      title: `Zona Kuat: ${poiQualityName} (${activePoi.distancePercent >= 0 ? '+' : ''}${activePoi.distancePercent}% dari Live)`,
      detail: `Area ${formatPrice(activePoi.entryPrice)} termasuk pola win-rate tertinggi (OB+FVG / S-R Flip). Gunakan Limit Order, bukan kejar Market.`,
    });
  } else if (isUnconfirmedFvgOnly) {
    watchpoints.push({
      id: 'poi-fvg-only',
      tone: 'danger',
      category: 'Zona Entry (POI)',
      title: 'Pola FVG Only Tanpa OB / S-R Flip (Penalti -10)',
      detail: 'Data historis menunjukkan FVG tunggal sering ditembus. Tunggu konfirmasi Liquidity Sweep atau RSI Divergence sebelum masuk.',
    });
  } else if (activePoi.kind === 'FVG') {
    watchpoints.push({
      id: 'poi-fvg-confirm',
      tone: 'warn',
      category: 'Zona Entry (POI)',
      title: `FVG Terkonfirmasi ${hasSweepConfirm ? 'Liquidity Sweep' : 'RSI Divergence'}`,
      detail: `Ada sinyal konfirmasi tambahan di sekitar ${formatPrice(activePoi.entryPrice)}, tetap gunakan manajemen risiko ketat.`,
    });
  } else {
    watchpoints.push({
      id: 'poi-dynamic',
      tone: adxRes.adx >= 20 ? 'good' : 'warn',
      category: 'Zona Entry (POI)',
      title: `${poiQualityName} @ ${formatPrice(activePoi.entryPrice)} (${activePoi.distancePercent >= 0 ? '+' : ''}${activePoi.distancePercent}%)`,
      detail:
        adxRes.adx >= 20
          ? 'Cocok untuk pullback dinamis saat tren sedang kuat (ADX ≥ 20).'
          : 'Tren belum terlalu kuat — sebaiknya tunggu harga menyentuh Support/Resistance mayor.',
    });
  }

  // 3b. Zone Reaction Guard (Demand Bounce Opportunity / Anti-Short at Demand)
  if (isActiveBounce) {
    watchpoints.push({
      id: 'zone-bounce-active',
      tone: isStrongBounce ? 'good' : 'warn',
      category: isLong ? 'Demand Bounce' : 'Supply Reject',
      title: `${isLong ? 'Peluang DEMAND BOUNCE' : 'Peluang SUPPLY REJECT'} (${bounceProofs.slice(0, 2).join(' + ')})`,
      detail: isStrongBounce
        ? `Harga merespons kuat di zona ${isLong ? 'Demand' : 'Supply'} (${formatPrice(isLong ? zoneReaction.demandZone.entryPrice : zoneReaction.supplyZone.entryPrice)}). Layak pantau ${leanDirection} (Risk 1%) dengan target realistis TP1/TP2 di EMA20/${isLong ? 'Supply' : 'Demand'}.`
        : `Muncul bukti penolakan di zona ${isLong ? 'Demand' : 'Supply'}. Gunakan Risk 0.5% jika melawan tren besar HTF dan ambil profit bertahap di TP1/TP2.`,
    });
  } else if (!isLong && zoneReaction.atDemandZone) {
    watchpoints.push({
      id: 'short-at-demand-warn',
      tone: 'danger',
      category: 'Zona Lawan',
      title: `Jangan Short di Area Demand (Jarak ${zoneReaction.distToDemandPct}%)`,
      detail: `Harga live sudah menyentuh/dekat Demand kuat (${formatPrice(zoneReaction.demandZone.zoneHigh)}). Tunggu pantulan retest ke Supply POI di atas atau pantau bukti reject untuk LONG.`,
    });
  } else if (isLong && zoneReaction.atSupplyZone) {
    watchpoints.push({
      id: 'long-at-supply-warn',
      tone: 'danger',
      category: 'Zona Lawan',
      title: `Jangan Long di Area Supply (Jarak ${zoneReaction.distToSupplyPct}%)`,
      detail: `Harga live sudah menyentuh/dekat Supply kuat (${formatPrice(zoneReaction.supplyZone.zoneLow)}). Tunggu koreksi sehat ke Demand POI di bawah sebelum masuk LONG.`,
    });
  }

  // 4. Anti-FOMO / Overextended & Anti-Wick SL Guardrail
  if (isOverextended) {
    watchpoints.push({
      id: 'anti-fomo',
      tone: 'warn',
      category: 'Posisi Harga',
      title: `Harga Jauh dari EMA20 (${distFromEma20Atr.toFixed(1)}× ATR · RSI ${summary.rsi14.toFixed(0)})`,
      detail: `Jangan kejar harga Market sekarang. Pasang antrean Limit menunggu pullback ke ${formatPrice(smartFutures.entry1)}.`,
    });
  }
  if (atrPct >= 5.0) {
    watchpoints.push({
      id: 'high-vol',
      tone: 'warn',
      category: 'Volatilitas & SL',
      title: `Volatilitas Tinggi (ATR ${atrPct}%/candle ${timeframe.toUpperCase()})`,
      detail: `Gunakan SL minimal ${minSafeSlPct.toFixed(1)}% (rekomendasi ${smartFutures.slPercent}% @ ${formatPrice(smartFutures.stopLoss)}) & leverage rendah (≤ ${smartFutures.recommendedLeverage}x) agar tidak kena ekor candle.`,
    });
  }

  // 5. Funding Rate & Open Interest Squeeze
  if (derivatives && !derivatives.isMock) {
    if (fundingCrowded) {
      watchpoints.push({
        id: 'funding-squeeze',
        tone: 'danger',
        category: 'Derivatif',
        title: `Funding Ekstrem (${fundingPct >= 0 ? '+' : ''}${fundingPct.toFixed(3)}%/8j) — Rawan Squeeze`,
        detail: isLong
          ? 'Terlalu banyak posisi Long menumpuk — rawan bantingan cepat (Long Squeeze).'
          : 'Terlalu banyak posisi Short menumpuk — rawan pantulan tajam (Short Squeeze).',
      });
    } else if (derivatives.oiChangeAvailable && derivatives.openInterestChange24h >= 2.5) {
      watchpoints.push({
        id: 'oi-fresh',
        tone: 'good',
        category: 'Derivatif',
        title: `Funding Sehat & Open Interest Naik +${derivatives.openInterestChange24h.toFixed(1)}%`,
        detail: 'Ada aliran modal baru masuk ke kontrak Futures yang memperkuat kelanjutan pergerakan.',
      });
    }
  }

  // 6. Hyperliquid Whale Consensus
  let whalePlain: string | null = null;
  if (hlConsensus && hlTotalUsd > 0) {
    const dirLabel = hlConsensus.dominantSide === 'LONG' ? 'LONG' : 'SHORT';
    const whaleCount = hlConsensus.longCount + hlConsensus.shortCount;
    whalePlain = `Whale Hyperliquid pada ${coin.baseAsset} condong ${dirLabel} ${hlConsensus.dominancePct}% (${formatCompactUsd(hlTotalUsd)} total notional, ${whaleCount} whale aktif).`;
    if (hlConflict) {
      watchpoints.push({
        id: 'whale-conflict',
        tone: 'danger',
        category: 'Whale Futures',
        title: `Berlawanan dengan Whale HL (${dirLabel} ${hlConsensus.dominancePct}% · ${formatCompactUsd(hlTotalUsd)})`,
        detail: 'Smart money Hyperliquid sedang dominan di sisi berlawanan — ekstra hati-hati sebelum masuk.',
      });
    } else if (hlAligned) {
      watchpoints.push({
        id: 'whale-aligned',
        tone: 'good',
        category: 'Whale Futures',
        title: `Searah Whale HL (${dirLabel} ${hlConsensus.dominancePct}% · ${formatCompactUsd(hlTotalUsd)})`,
        detail: `Posisi besar whale Hyperliquid mendukung skenario ${leanDirection}.`,
      });
    }
  }

  // 7. Live News, Token Unlock & High-Impact Macro Intelligence (Defense First)
  if (newsCondition.regime === 'CRITICAL_RISK') {
    watchpoints.push({
      id: 'news-critical',
      tone: 'danger',
      category: 'Berita & Event',
      title: `${newsCondition.badgeLabel}: ${newsCondition.triggerHeadlines[0]?.title ?? newsCondition.headline}`,
      detail: newsCondition.actionAdvice,
    });
  } else if (newsCondition.regime === 'EVENT_VOLATILITY') {
    watchpoints.push({
      id: 'news-macro-event',
      tone: 'danger',
      category: 'Event Makro',
      title: newsCondition.headline,
      detail: newsCondition.actionAdvice,
    });
  } else if (newsCondition.regime === 'CAUTION_NEWS') {
    watchpoints.push({
      id: 'news-caution',
      tone: 'warn',
      category: 'Berita & Sentimen',
      title: `${newsCondition.badgeLabel}: ${newsCondition.triggerHeadlines[0]?.title ?? newsCondition.headline}`,
      detail: newsCondition.actionAdvice,
    });
  } else if (newsCondition.regime === 'POSITIVE_CATALYST') {
    watchpoints.push({
      id: 'news-positive',
      tone: 'good',
      category: 'Katalis Berita',
      title: `${newsCondition.badgeLabel}: ${newsCondition.triggerHeadlines[0]?.title ?? newsCondition.headline}`,
      detail: newsCondition.actionAdvice,
    });
  } else if (newsCondition.upcomingMacroEvent) {
    watchpoints.push({
      id: 'news-macro-upcoming',
      tone: 'warn',
      category: 'Jadwal Makro',
      title: `Jadwal Makro <24 Jam: ${newsCondition.upcomingMacroEvent.title}`,
      detail: newsCondition.actionAdvice,
    });
  }

  // Sort watchpoints: danger first, then warn, then good so trader never misses critical warnings
  const toneOrder: Record<WatchpointTone, number> = { danger: 0, warn: 1, good: 2 };
  watchpoints.sort((a, b) => toneOrder[a.tone] - toneOrder[b.tone]);

  // Decision Gate & Market Direction Headline (Bahasa Gampang)
  const assetLabel = coin.baseAsset;
  let futuresGate: CoinMarketBriefing['futuresGate'] = 'TUNGGU_PULLBACK';
  let futuresGateLabel = `TUNGGU LIMIT ${leanDirection}`;
  let actionBadge = 'TUNGGU PULLBACK';
  let actionTone: 'bull' | 'bear' | 'warn' = 'warn';
  let actionHeadline = `Tunggu Pullback ke Zona Limit ${leanDirection}`;
  let actionOneLiner = `Struktur condong ${leanDirection}, tapi harga belum ideal untuk masuk langsung. Pasang antrean Limit di ${formatPrice(smartFutures.entry1)} (${poiQualityName}).`;

  const recommendedRiskPct = Math.min(
    newsCondition.futuresAdjustment.recommendedRiskCap,
    isActiveBounce
      ? isStrongBounce || htfAligned || atRangeExtreme
        ? 1.0
        : 0.5
      : 1.0,
  );
  const bounceBadge = isActiveBounce
    ? isLong
      ? isStrongBounce
        ? 'DEMAND BOUNCE (KUAT · 1%)'
        : 'DEMAND BOUNCE (0.5%)'
      : isStrongBounce
        ? 'SUPPLY REJECT (KUAT · 1%)'
        : 'SUPPLY REJECT (0.5%)'
    : undefined;

  if (newsCondition.regime === 'CRITICAL_RISK' && isLong) {
    futuresGate = 'SKIP';
    futuresGateLabel = 'SKIP · BAHAYA NEWS';
    actionBadge = 'BAHAYA NEWS · SKIP LONG';
    actionTone = 'warn';
    actionHeadline = newsCondition.headline;
    actionOneLiner = newsCondition.actionAdvice;
  } else if (counter1dOn1h) {
    const macroLabel = d1Trend === 'Bearish' || d1Trend === 'Bullish' ? d1Trend : btc1dTrend;
    futuresGate = 'SKIP';
    futuresGateLabel = 'SKIP · 1H LAWAN 1D';
    actionBadge = '1H LAWAN TREN 1D';
    actionTone = 'warn';
    actionHeadline = `1H ${leanDirection} Melawan Tren Besar 1D (${macroLabel}) — Hindari Jebakan`;
    actionOneLiner = `Arah ${leanDirection} di 1H bertabrakan dengan tren makro 1D (${macroLabel}). Pindah analisa ke 4H atau tunggu struktur 1D searah sebelum masuk.`;
  } else if (counterBtc) {
    futuresGate = 'SKIP';
    futuresGateLabel = 'SKIP · LAWAN BTC';
    actionBadge = 'WASPADA LAWAN BTC';
    actionTone = 'warn';
    actionHeadline = `Hati-hati: ${assetLabel} Melawan Tren BTC (${btcHtfTrend})`;
    actionOneLiner = `Arah ${leanDirection} berlawanan dengan tren besar BTC (${btcHtfTrend}). Lebih aman tunggu setup searah BTC atau pangkas risiko ke 0.5%.`;
  } else if (
    isActiveBounce &&
    !fundingCrowded &&
    (timeframe !== '1h' || isStrongBounce)
  ) {
    futuresGate = 'LAYAK_LIMIT';
    futuresGateLabel = bounceBadge ?? `DEMAND BOUNCE · ${leanDirection}`;
    actionBadge = isLong ? 'DEMAND BOUNCE (LONG)' : 'SUPPLY REJECT (SHORT)';
    actionTone = isLong ? 'bull' : 'bear';
    actionHeadline = isLong
      ? `Peluang Pantulan Demand: ${bounceProofs.slice(0, 2).join(' + ')}`
      : `Peluang Penolakan Supply: ${bounceProofs.slice(0, 2).join(' + ')}`;
    actionOneLiner = `Harga bereaksi di zona ${isLong ? 'Demand' : 'Supply'} (${formatPrice(smartFutures.entry1)}). Risk disarankan ${recommendedRiskPct}%, SL aman ${formatPrice(smartFutures.stopLoss)} (${smartFutures.slPercent}%), target realistis TP1 ${formatPrice(smartFutures.tp1)} & TP2 ${formatPrice(smartFutures.tp2)}.`;
  } else if (!isLong && zoneReaction.atDemandZone) {
    futuresGate = 'SKIP';
    futuresGateLabel = 'SKIP · SUDAH DI DEMAND';
    actionBadge = 'JANGAN SHORT DI DEMAND';
    actionTone = 'warn';
    actionHeadline = `Harga Sudah Menyentuh Area Demand — Jangan Kejar SHORT`;
    actionOneLiner = `Sisa ruang turun sempit (jarak ke Demand ${zoneReaction.distToDemandPct}%). Tunggu pantulan naik ke Supply POI ${formatPrice(smartFutures.entry1)} untuk SHORT, atau tunggu bukti penolakan Demand untuk LONG.`;
  } else if (isLong && zoneReaction.atSupplyZone) {
    futuresGate = 'SKIP';
    futuresGateLabel = 'SKIP · SUDAH DI SUPPLY';
    actionBadge = 'JANGAN LONG DI SUPPLY';
    actionTone = 'warn';
    actionHeadline = `Harga Sudah Menyentuh Area Supply — Jangan Kejar LONG`;
    actionOneLiner = `Sisa ruang naik sempit (jarak ke Supply ${zoneReaction.distToSupplyPct}%). Tunggu koreksi sehat ke Demand POI ${formatPrice(smartFutures.entry1)} sebelum masuk LONG.`;
  } else if (htfMiddleChop || isLocalChop) {
    futuresGate = 'SKIP';
    futuresGateLabel = 'SKIP · SIDEWAYS';
    actionBadge = 'SKIP / TUNGGU';
    actionTone = 'warn';
    actionHeadline = `Market Sideways — Hindari Paksa Entry Futures`;
    actionOneLiner = `Tren belum kuat (ADX ${adxRes.adx}, HTF ${htfRegime.trend}). Tunggu harga mencapai pinggir Support ${formatPrice(summary.supports[0] ?? htfRegime.rangeLow)} atau Resistance ${formatPrice(summary.resistances[0] ?? htfRegime.rangeHigh)}.`;
  } else if (isUnconfirmedFvgOnly) {
    futuresGate = 'TUNGGU_PULLBACK';
    futuresGateLabel = 'TUNGGU KONFIRMASI';
    actionBadge = 'TUNGGU KONFIRMASI';
    actionTone = 'warn';
    actionHeadline = `Hanya Ada FVG Tunggal — Tunggu Sweep / Reaksi Harga`;
    actionOneLiner = `Zona terdekat hanyalah FVG Only (win rate historis rendah). Tunggu konfirmasi Liquidity Sweep atau pantulan bersih sebelum pasang order.`;
  } else if (htfRegime.isSideways && atRangeExtreme) {
    futuresGate = 'MODE_RANGE';
    futuresGateLabel = `MODE RANGE · ${leanDirection}`;
    actionBadge = `MODE RANGE (${leanDirection})`;
    actionTone = isLong ? 'bull' : 'bear';
    actionHeadline = `Mode Range: Pantau Pantulan ${leanDirection} di Ekstrem ${isLong ? 'Support' : 'Resistance'}`;
    actionOneLiner = `HTF ${htfTimeframe.toUpperCase()} sedang sideways, namun harga sudah di pinggir range (${htfRegime.rangePositionPct}%). Antre Limit ${formatPrice(smartFutures.entry1)} dengan target cepat TP1 ${formatPrice(smartFutures.tp1)}.`;
  } else if (
    Math.abs(summary.score) >= 20 &&
    htfAligned &&
    !isOverextended &&
    !fundingCrowded
  ) {
    if (timeframe === '1h' && !(hasSweepConfirm || hasDivConfirm)) {
      futuresGate = 'TUNGGU_PULLBACK';
      futuresGateLabel = '1H TUNGGU SWEEP/DIV';
      actionBadge = '1H WAJIB KONFIRMASI';
      actionTone = 'warn';
      actionHeadline = `TF 1H Belum Ada Sweep / RSI Divergence — Tahan Entry`;
      actionOneLiner = `TF 1H rawan fakeout tanpa konfirmasi ekstra. Tunggu Liquidity Sweep atau RSI Divergence di ${poiQualityName} (${formatPrice(smartFutures.entry1)}), atau pindah ke 4H.`;
    } else {
      futuresGate = 'LAYAK_LIMIT';
      futuresGateLabel = `LAYAK ${leanDirection} (LIMIT POI)`;
      actionBadge = `FOKUS ${leanDirection} LIMIT`;
      actionTone = isLong ? 'bull' : 'bear';
      actionHeadline = isLong
        ? `Arahan: Fokus Antre LONG di ${poiQualityName}`
        : `Arahan: Fokus Antre SHORT saat Retest ${poiQualityName}`;
      actionOneLiner = `Tren ${htfTimeframe.toUpperCase()} & ${timeframe.toUpperCase()} searah (ADX ${adxRes.adx}). Antre Limit di ${formatPrice(smartFutures.entry1)}, SL aman ${formatPrice(smartFutures.stopLoss)} (${smartFutures.slPercent}%), ambil 40% di TP1 lalu geser SL ke BEP.`;
    }
  } else if (isLong) {
    actionTone = 'bull';
    actionBadge = isOverextended ? 'BULLISH · JANGAN FOMO' : 'CONDONG LONG';
    actionHeadline = isOverextended
      ? `Tren Naik — Harga Terlanjur Tinggi, Wajib Tunggu Pullback`
      : `Bias Condong Naik — Pantau Area Limit LONG`;
    actionOneLiner = `Jangan beli di pucuk. Tunggu koreksi sehat ke ${poiQualityName} di ${formatPrice(smartFutures.entry1)} dengan SL aman ${formatPrice(smartFutures.stopLoss)} (${smartFutures.slPercent}%).`;
  } else {
    actionTone = 'bear';
    actionBadge = isOverextended ? 'BEARISH · TUNGGU PANTULAN' : 'CONDONG SHORT';
    actionHeadline = isOverextended
      ? `Tekanan Turun Dalam — Tunggu Pantulan Naik untuk SHORT`
      : `Bias Condong Turun — Pantau Area Limit SHORT`;
    actionOneLiner = `Jangan kejar Short di dasar. Tunggu pantulan retest ke ${poiQualityName} di ${formatPrice(smartFutures.entry1)} dengan SL aman ${formatPrice(smartFutures.stopLoss)} (${smartFutures.slPercent}%).`;
  }

  if (newsCondition.regime === 'EVENT_VOLATILITY' && futuresGate !== 'SKIP') {
    actionOneLiner = `${actionOneLiner} [${newsCondition.futuresAdjustment.summaryTag}]`;
  }

  const marketStateBadge = htfRegime.isSideways
    ? `SIDEWAYS · MODE RANGE (${htfRegime.rangePositionPct}%)`
    : htfRegime.trend === 'Bullish'
      ? `TREN NAIK (HTF ${htfTimeframe.toUpperCase()})`
      : `TREN TURUN (HTF ${htfTimeframe.toUpperCase()})`;
  const marketStateTone: 'bull' | 'bear' | 'warn' = htfRegime.isSideways
    ? 'warn'
    : htfRegime.trend === 'Bullish'
      ? 'bull'
      : 'bear';

  const structureLabel =
    structure.structure === 'UPTREND_HH_HL'
      ? structure.bosBullish
        ? 'Struktur Naik (HH/HL + BOS ↑)'
        : 'Struktur Naik (HH/HL)'
      : structure.structure === 'DOWNTREND_LH_LL'
        ? structure.bosBearish
          ? 'Struktur Turun (LH/LL + BOS ↓)'
          : 'Struktur Turun (LH/LL)'
        : structure.structure === 'SQUEEZE'
          ? 'Menyempit (Siap Breakout)'
          : 'Mendatar / Konsolidasi';

  const structureTone =
    structure.structure === 'UPTREND_HH_HL'
      ? 'text-[#00C087] bg-[#00C087]/10 border-[#00C087]/30'
      : structure.structure === 'DOWNTREND_LH_LL'
        ? 'text-[#F6465D] bg-[#F6465D]/10 border-[#F6465D]/30'
        : 'text-[#F0B90B] bg-[#F0B90B]/10 border-[#F0B90B]/30';

  const adxLabel =
    adxRes.adx >= 25
      ? `Kuat (${adxRes.adx})`
      : adxRes.adx >= 18
        ? `Sedang (${adxRes.adx})`
        : `Lemah (${adxRes.adx})`;
  const adxTone =
    adxRes.adx >= 25
      ? 'text-[#00C087]'
      : adxRes.adx >= 18
        ? 'text-[#F0B90B]'
        : 'text-[#848E9C]';
  const volTone =
    volRatio >= 1.4 ? 'text-[#00C087]' : volRatio >= 0.8 ? 'text-[#EAECEF]' : 'text-[#848E9C]';

  // Ordered Key Price Ladder (High -> Low) with signed % distance from livePrice
  const rawLadder: PriceLadderItem[] = [
    {
      id: 'live',
      label: 'Harga Live Sekarang',
      sublabel: `${assetLabel}/USDT`,
      price: livePrice,
      distancePct: 0,
      kind: 'LIVE',
    },
    {
      id: 'poi-entry',
      label: `Zona Limit POI (${leanDirection})`,
      sublabel: poiQualityName,
      price: smartFutures.entry1,
      distancePct: signedPct(smartFutures.entry1, livePrice),
      kind: 'POI',
    },
    {
      id: 'sl-invalidation',
      label: `Batas Invalidasi / SL (${smartFutures.slPercent}%)`,
      sublabel: smartFutures.slBasisLabel,
      price: smartFutures.stopLoss,
      distancePct: signedPct(smartFutures.stopLoss, livePrice),
      kind: 'SL',
    },
    {
      id: 'tp1-target',
      label: 'Target Awal TP1 (Ambil 40% + BE)',
      sublabel: `Rencana ${leanDirection}`,
      price: smartFutures.tp1,
      distancePct: signedPct(smartFutures.tp1, livePrice),
      kind: 'TP',
    },
  ];

  if (summary.resistances[0] && summary.resistances[0] > livePrice) {
    rawLadder.push({
      id: 'res-1',
      label: 'Resistance Terdekat (R1)',
      sublabel: 'Area rawan penolakan naik',
      price: summary.resistances[0],
      distancePct: signedPct(summary.resistances[0], livePrice),
      kind: 'RESISTANCE',
    });
  }
  if (summary.supports[0] && summary.supports[0] < livePrice) {
    rawLadder.push({
      id: 'sup-1',
      label: 'Support Terdekat (S1)',
      sublabel: 'Area penahan penurunan',
      price: summary.supports[0],
      distancePct: signedPct(summary.supports[0], livePrice),
      kind: 'SUPPORT',
    });
  }

  const nearShortLiq = liqClusters.find((c) => c.side === 'SHORT_LIQ' && c.leverage === '25x');
  const nearLongLiq = liqClusters.find((c) => c.side === 'LONG_LIQ' && c.leverage === '25x');
  if (nearShortLiq && nearShortLiq.price > livePrice) {
    rawLadder.push({
      id: 'liq-short',
      label: 'Magnet Stop-Hunt Short (25x)',
      sublabel: `Est. ${formatCompactUsd(nearShortLiq.estimatedVolumeUsd)}`,
      price: nearShortLiq.price,
      distancePct: signedPct(nearShortLiq.price, livePrice),
      kind: 'LIQ_SHORT',
    });
  }
  if (nearLongLiq && nearLongLiq.price < livePrice) {
    rawLadder.push({
      id: 'liq-long',
      label: 'Magnet Stop-Hunt Long (25x)',
      sublabel: `Est. ${formatCompactUsd(nearLongLiq.estimatedVolumeUsd)}`,
      price: nearLongLiq.price,
      distancePct: signedPct(nearLongLiq.price, livePrice),
      kind: 'LIQ_LONG',
    });
  }

  const keyLevels = rawLadder
    .filter((l) => Number.isFinite(l.price) && l.price > 0)
    .sort((a, b) => b.price - a.price);

  // Plain-Indonesian Scenarios ("Skenario Utama" vs "Batal Jika...")
  const scenarios = {
    primaryTitle: `Skenario Utama (${leanDirection} · ${timeframe.toUpperCase()})`,
    primaryText: isLong
      ? `Tunggu harga turun menguji ${poiQualityName} di sekitar ${formatPrice(smartFutures.entry1)} (${signedPct(smartFutures.entry1, livePrice)}%). Jika bertahan, target kenaikan awal ke TP1 ${formatPrice(smartFutures.tp1)} (ambil 40% & geser SL ke BEP) lalu TP2 ${formatPrice(smartFutures.tp2)}.`
      : `Tunggu harga memantul naik menguji ${poiQualityName} di sekitar ${formatPrice(smartFutures.entry1)} (+${Math.abs(signedPct(smartFutures.entry1, livePrice))}%). Jika tertahan, target penurunan awal ke TP1 ${formatPrice(smartFutures.tp1)} (ambil 40% & geser SL ke BEP) lalu TP2 ${formatPrice(smartFutures.tp2)}.`,
    invalidationTitle: `Skenario Batal Jika Tembus ${formatPrice(smartFutures.stopLoss)}`,
    invalidationText: isLong
      ? `Jika candle ${timeframe.toUpperCase()} ditutup di bawah ${formatPrice(smartFutures.stopLoss)} (${signedPct(smartFutures.stopLoss, livePrice)}%), struktur naik batal — disiplin cut loss & jangan averaging melawan arah.`
      : `Jika candle ${timeframe.toUpperCase()} ditutup di atas ${formatPrice(smartFutures.stopLoss)} (+${Math.abs(signedPct(smartFutures.stopLoss, livePrice))}%), tekanan turun batal — disiplin cut loss & hindari tahan posisi Short.`,
  };

  // Spot Regime Strategy
  const spotRegime = evaluateSpotEntryRegime(
    livePrice,
    candles1d && candles1d.length > 35 ? candles1d : candles,
    candles4h && candles4h.length > 35 ? candles4h : candles,
    btc1dCandles ?? [],
  );

  // Plain-language 1-sentence summaries for supporting cards
  let derivativesPlain = 'Data derivatif live tidak tersedia untuk pair ini.';
  if (derivatives && !derivatives.isMock) {
    if (fundingCrowded) {
      derivativesPlain = isLong
        ? `Funding +${derivatives.fundingRate8h.toFixed(3)}% terlalu panas (Long menumpuk) — waspada bantingan Long Squeeze sebelum naik lanjut.`
        : `Funding ${derivatives.fundingRate8h.toFixed(3)}% sangat negatif (Short menumpuk) — waspada pantulan Short Squeeze tiba-tiba.`;
    } else if (derivatives.oiChangeAvailable && derivatives.openInterestChange24h >= 2) {
      derivativesPlain = `Funding netral-sehat (${derivatives.fundingRate8h >= 0 ? '+' : ''}${derivatives.fundingRate8h.toFixed(3)}%) didukung Open Interest naik +${derivatives.openInterestChange24h.toFixed(1)}% (ada uang baru masuk ke tren).`;
    } else if (derivatives.oiChangeAvailable && derivatives.openInterestChange24h <= -4) {
      derivativesPlain = `Open Interest turun ${derivatives.openInterestChange24h.toFixed(1)}% (banyak posisi ditutup/de-leveraging) — tren rawan melambat atau konsolidasi.`;
    } else {
      derivativesPlain = `Funding (${derivatives.fundingRate8h >= 0 ? '+' : ''}${derivatives.fundingRate8h.toFixed(3)}%) dalam batas normal tanpa indikasi squeeze ekstrem.`;
    }
  }

  const mtfPlain =
    bullMtf >= 3
      ? `${bullMtf} dari 4 timeframe kompak Bullish — tren naik terkonfirmasi lintas waktu, prioritas cari pullback LONG.`
      : bearMtf >= 3
        ? `${bearMtf} dari 4 timeframe kompak Bearish — tekanan jual kuat lintas waktu, hindari tangkap pisau jatuh.`
        : `Timeframe kecil dan besar belum kompak (${bullMtf} Bullish · ${bearMtf} Bearish) — pasar sedang transisi/range, utamakan kesabaran.`;

  const closestLiq = [...liqClusters].sort(
    (a, b) => Math.abs(a.distancePercent) - Math.abs(b.distancePercent),
  )[0];
  const liquidationPlain = closestLiq
    ? closestLiq.side === 'SHORT_LIQ'
      ? `Klaster likuidasi terdekat ada di atas (${formatPrice(closestLiq.price)}, ${closestLiq.distancePercent >= 0 ? '+' : ''}${closestLiq.distancePercent.toFixed(1)}%) — harga sering ditarik naik dulu menyapu Short sebelum menentukan arah.`
      : `Klaster likuidasi terdekat ada di bawah (${formatPrice(closestLiq.price)}, ${closestLiq.distancePercent.toFixed(1)}%) — waspada ekor candle menyapu Long sebelum memantul.`
    : 'Belum ada estimasi klaster likuidasi signifikan.';

  const topBadges = watchpoints.slice(0, 3).map((w) => ({
    tone: w.tone,
    label: w.title,
  }));

  return {
    assetLabel,
    timeframe,
    htfTimeframe,
    livePrice,
    leanDirection,
    marketStateBadge,
    marketStateTone,
    actionBadge,
    actionTone,
    actionHeadline,
    actionOneLiner,
    futuresGate,
    futuresGateLabel,
    structureLabel,
    structureTone,
    adxValue: adxRes.adx,
    adxLabel,
    adxTone,
    atrPct,
    volRatio,
    volTone,
    divergence,
    htfRegime,
    zoneReaction,
    bounceBadge,
    recommendedRiskPct,
    minSafeSlPct,
    smartFutures,
    bestLongPoi: poi.bestLongPoi,
    bestShortPoi: poi.bestShortPoi,
    spotRegime,
    newsCondition,
    watchpoints,
    topBadges,
    keyLevels,
    scenarios,
    plainSummaries: {
      derivatives: derivativesPlain,
      mtf: mtfPlain,
      liquidation: liquidationPlain,
      whale: whalePlain,
    },
  };
}
