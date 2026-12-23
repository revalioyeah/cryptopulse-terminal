import type { Candle, Coin, CoinTokenomicsRecord, DcaLayer, SpotQualityScore } from '../types';
import { getMacroAndUnlockEvents } from './adapters/calendarAdapter';
import {
  buildTechnicalSummary,
  calculateATR,
  detectMarketStructure,
  detectPoiZones,
  evaluateSingleTimeframeTrend,
} from './indicators';

export type SpotDcaProfileId = 'CONSERVATIVE' | 'BALANCED' | 'BREAKOUT';

export const SPOT_DCA_PROFILES: Record<
  SpotDcaProfileId,
  { label: string; desc: string; weights: [number, number, number] }
> = {
  CONSERVATIVE: {
    label: 'Konservatif (20/30/50)',
    desc: 'Porsi terbesar di support dalam untuk average terbaik saat koreksi.',
    weights: [20, 30, 50],
  },
  BALANCED: {
    label: 'Seimbang (30/35/35)',
    desc: 'Distribusi merata antara support awal dan zona akumulasi utama.',
    weights: [30, 35, 35],
  },
  BREAKOUT: {
    label: 'Trend Leader (50/30/20)',
    desc: 'Masuk lebih awal untuk koin outperformer agar tidak tertinggal reli.',
    weights: [50, 30, 20],
  },
};

export interface SpotQualityExtraContext {
  tokenomics?: CoinTokenomicsRecord;
  btcBench7d?: number;
  btcBench30d?: number;
  h4Candles?: Candle[];
}

export function evaluateSpotQuality(
  coin: Coin,
  candles: Candle[],
  extra?: SpotQualityExtraContext,
): SpotQualityScore {
  const closed1d = candles.length > 35 ? candles.slice(0, -1) : candles;
  const summary = buildTechnicalSummary(closed1d);
  const mtf1d = evaluateSingleTimeframeTrend(closed1d, '1d');
  const struct1d = detectMarketStructure(closed1d);
  const mtf4h =
    extra?.h4Candles && extra.h4Candles.length > 30
      ? evaluateSingleTimeframeTrend(extra.h4Candles.slice(0, -1), '4h')
      : null;

  const tok = extra?.tokenomics;
  const now = Date.now();
  const upcomingUnlocks = getMacroAndUnlockEvents(now);
  const heavyUnlock = upcomingUnlocks.find(
    (ev) =>
      ev.category === 'Token Unlock' &&
      ev.symbol === coin.symbol &&
      (ev.unlockSupplyPercent ?? 0) >= 1.0 &&
      ev.timestamp - now <= 14 * 24 * 3600 * 1000,
  );

  // Pillar 1: Tokenomics & FDV (uses REAL CoinGecko MCap/FDV + Max Supply + Unlock calendar when available)
  let p1 = 12;
  let p1Note = '';
  if (tok && !tok.isFallback) {
    const floatPct = Math.round(tok.mcapToFdvRatio * 100);
    p1 =
      tok.mcapToFdvRatio >= 0.85
        ? 21
        : tok.mcapToFdvRatio >= 0.7
          ? 18
          : tok.mcapToFdvRatio >= 0.55
            ? 15
            : tok.mcapToFdvRatio >= 0.4
              ? 11
              : 7;
    if (tok.maxSupply && tok.maxSupply > 0) p1 += 2;
    if (tok.marketCapRank <= 20) p1 += 2;
    else if (tok.marketCapRank <= 60) p1 += 1;
    if (heavyUnlock) p1 -= 4;
    p1 = Math.max(5, Math.min(25, p1));
    p1Note = `MCap/FDV ${floatPct}%${tok.maxSupply ? ' · Max Supply Cap' : ''}${
      heavyUnlock ? ` · Waspada unlock ${heavyUnlock.unlockSupplyPercent}%` : ' · Dilusi terkendali'
    }.`;
  } else {
    const rankScore =
      coin.marketCapRank <= 10
        ? 22
        : coin.marketCapRank <= 25
          ? 19
          : coin.marketCapRank <= 50
            ? 15
            : 12;
    const sectorBonus =
      coin.sector === 'Layer 1' || coin.sector === 'DeFi' ? 2 : coin.sector === 'Meme' ? -3 : 0;
    p1 = Math.max(6, Math.min(25, rankScore + sectorBonus - (heavyUnlock ? 3 : 0)));
    p1Note =
      coin.marketCapRank <= 15
        ? 'Kapitalisasi besar & sirkulasi matang.'
        : 'Cek rasio FDV & jadwal cliff unlock sebelum akumulasi besar.';
  }

  // Pillar 2: Struktur 1D / 4H Real (EMA 20/50/200 + Market Structure + RSI)
  let p2 = 9;
  const lastClose = closed1d[closed1d.length - 1]?.close ?? coin.price;
  if (lastClose > summary.ema20) p2 += 4;
  if (lastClose > summary.ema50) p2 += 4;
  if (summary.ema20 > summary.ema50) p2 += 3;
  if (lastClose > summary.ema200) p2 += 2;
  if (mtf4h?.trend === 'Bullish') p2 += 3;
  else if (mtf4h?.trend === 'Bearish') p2 -= 2;
  if (struct1d.structure === 'UPTREND_HH_HL' || struct1d.bosBullish) p2 += 2;
  if (summary.rsi14 >= 40 && summary.rsi14 <= 66) p2 += 2;
  else if (summary.rsi14 > 75) p2 -= 4; // Overextended FOMO warning
  p2 = Math.max(4, Math.min(25, p2));

  const p2Note = `1D ${mtf1d.trend}${mtf4h ? ` · 4H ${mtf4h.trend}` : ''} · RSI(14) ${summary.rsi14.toFixed(1)} (${
    summary.rsi14 > 74 ? 'Overextended' : mtf1d.emaAlignment
  }).`;

  // Pillar 3: Outperformance vs BTC & Likuiditas
  const volScore =
    coin.quoteVolume24h >= 500_000_000
      ? 14
      : coin.quoteVolume24h >= 100_000_000
        ? 12
        : coin.quoteVolume24h >= 20_000_000
          ? 10
          : coin.quoteVolume24h >= 5_000_000
            ? 7
            : 4;
  let rsBonus = 5;
  let rsText = `Sektor ${coin.sector} · Likuiditas orderbook ${coin.quoteVolume24h >= 20_000_000 ? 'kuat' : 'menengah'}.`;
  if (tok && extra?.btcBench7d !== undefined && extra?.btcBench30d !== undefined) {
    const rs7 = tok.change7dPercent - extra.btcBench7d;
    const rs30 = tok.change30dPercent - extra.btcBench30d;
    rsBonus = rs7 > 3 && rs30 > 0 ? 11 : rs7 > 0 || rs30 > 0 ? 8 : 3;
    rsText = `RS vs BTC: 7D ${rs7 >= 0 ? '+' : ''}${rs7.toFixed(1)}% · 30D ${rs30 >= 0 ? '+' : ''}${rs30.toFixed(1)}% (${coin.sector}).`;
  } else {
    const hotSector = coin.sector === 'AI' || coin.sector === 'Layer 1' || coin.sector === 'RWA' ? 8 : 5;
    rsBonus = hotSector;
  }
  const p3 = Math.max(5, Math.min(25, volScore + rsBonus));

  // Pillar 4: Momentum & Akumulasi (Volume & Demand)
  let p4 = 13;
  if (coin.oiChange24h > 3) p4 += 5;
  else if (coin.oiChange24h < -3) p4 -= 3;
  if (coin.volumeSpikeRatio >= 1.35) p4 += 4;
  if (coin.fundingRate > 0 && coin.fundingRate < 0.03) p4 += 3;
  p4 = Math.max(5, Math.min(25, p4));

  const totalScore = Math.min(100, Math.max(0, p1 + p2 + p3 + p4));

  const tier: SpotQualityScore['tier'] =
    totalScore >= 76 && (!tok || tok.mcapToFdvRatio >= 0.65)
      ? 'Core'
      : totalScore >= 60
        ? 'Growth'
        : 'High-Risk';

  const verdict =
    tier === 'Core'
      ? 'Layak sebagai aset inti (Core Holding) untuk akumulasi bertahap jangka menengah-panjang.'
      : tier === 'Growth'
        ? 'Potensi pertumbuhan kuat; ideal dengan strategi 3-Layer DCA & disiplin ambil modal di TP2.'
        : 'Risiko dilusi atau struktur trend masih lemah; batasi alokasi ≤ 3–5% portofolio & tunggu konfirmasi support.';

  return {
    totalScore,
    tier,
    verdict,
    pillars: [
      {
        name: 'Tokenomics & FDV',
        score: p1,
        maxScore: 25,
        note: p1Note,
      },
      {
        name: 'Struktur 1D / 4H',
        score: p2,
        maxScore: 25,
        note: p2Note,
      },
      {
        name: 'Outperf & Likuiditas',
        score: p3,
        maxScore: 25,
        note: rsText,
      },
      {
        name: 'Flow & Demand',
        score: p4,
        maxScore: 25,
        note:
          coin.oiChange24h >= 0
            ? 'Aliran modal & minat beli mendukung fase akumulasi.'
            : 'Arus beli melambat; sabar antre di Layer 2–3 Support.',
      },
    ],
  };
}

export type SpotEntryRegimeId =
  | 'AKUMULASI_IDEAL'
  | 'TUNGGU_KOREKSI'
  | 'MODE_BERTAHAN'
  | 'SIDEWAYS_RANGE';

export interface SpotEntryRegimeAssessment {
  regime: SpotEntryRegimeId;
  badgeLabel: string;
  headline: string;
  recommendedProfile: SpotDcaProfileId;
  budgetMultiplier: number;
  demandPoiPrice: number;
  demandPoiLabel: string;
  trend1d: 'Bullish' | 'Bearish' | 'Sideways';
  trend4h: 'Bullish' | 'Bearish' | 'Sideways';
  btcTrend1d: 'Bullish' | 'Bearish' | 'Sideways';
  rsi1d: number;
  distFromEma20Atr: number;
  actionSteps: string[];
}

/**
 * Regime-Aware Spot Strategy Gate:
 * Mencegah beli di pucuk (overextended) maupun tangkap pisau jatuh (1D+4H downtrend),
 * serta mengunci zona antrean DCA pada Demand POI & Support 1D yang terukur.
 */
export function evaluateSpotEntryRegime(
  livePrice: number,
  candles1d: Candle[],
  candles4h: Candle[] = [],
  btc1dCandles: Candle[] = [],
): SpotEntryRegimeAssessment {
  const safePrice = Math.max(livePrice, 1e-8);
  const closed1d = candles1d.length > 35 ? candles1d.slice(0, -1) : candles1d;
  const closed4h = candles4h.length > 35 ? candles4h.slice(0, -1) : candles4h;
  const closedBtc1d = btc1dCandles.length > 35 ? btc1dCandles.slice(0, -1) : btc1dCandles;

  const summary1d = buildTechnicalSummary(closed1d);
  const trend1d = evaluateSingleTimeframeTrend(closed1d, '1d').trend;
  const trend4h = closed4h.length > 25 ? evaluateSingleTimeframeTrend(closed4h, '4h').trend : trend1d;
  const btcTrend1d =
    closedBtc1d.length > 25 ? evaluateSingleTimeframeTrend(closedBtc1d, '1d').trend : 'Sideways';

  const atr1dArr = calculateATR(closed1d, 14);
  const atr1d = atr1dArr[atr1dArr.length - 1]?.value ?? safePrice * 0.04;
  const distFromEma20Atr = Number(
    ((safePrice - summary1d.ema20) / Math.max(atr1d, 1e-9)).toFixed(2),
  );
  const poi1d = detectPoiZones(closed1d, safePrice);
  const demandPoiPrice = poi1d.bestLongPoi.entryPrice;
  const demandPoiLabel = poi1d.bestLongPoi.label;
  const rsi1d = Number(summary1d.rsi14.toFixed(1));

  // 1) Overextended / Parabolic Top Gate -> Prevent buying the top!
  if (rsi1d >= 69 || distFromEma20Atr >= 1.85) {
    return {
      regime: 'TUNGGU_KOREKSI',
      badgeLabel: 'TUNGGU KOREKSI · JANGAN FOMO',
      headline: `Harga terlalu jauh di atas EMA20 1D (RSI ${rsi1d} · +${distFromEma20Atr}× ATR) — antre Limit di bawah, jangan beli Market.`,
      recommendedProfile: 'CONSERVATIVE',
      budgetMultiplier: 0.85,
      demandPoiPrice,
      demandPoiLabel,
      trend1d,
      trend4h,
      btcTrend1d,
      rsi1d,
      distFromEma20Atr,
      actionSteps: [
        `Tahan pembelian Market; pasang Layer 1 lebih dalam di area ${demandPoiLabel} (sekitar -4% s/d -6%).`,
        'Gunakan profil Konservatif (20/30/50) agar porsi terbesar terisi saat pullback sehat.',
        'Amankan 30% di TP1 lalu tarik 100% modal awal di TP2 supaya sisa koin jadi Moonbag gratis.',
      ],
    };
  }

  // 2) Falling Knife Gate -> 1D Bearish must NEVER receive AKUMULASI_IDEAL or SIDEWAYS_RANGE
  if (trend1d === 'Bearish') {
    return {
      regime: 'MODE_BERTAHAN',
      badgeLabel: 'MODE BERTAHAN · HINDARI PISAU JATUH',
      headline: `Tren 1D (${trend1d}) masih turun (4H ${trend4h} · BTC 1D ${btcTrend1d}) — pangkas budget 40% & antre hanya di Support dalam.`,
      recommendedProfile: 'CONSERVATIVE',
      budgetMultiplier: 0.6,
      demandPoiPrice,
      demandPoiLabel,
      trend1d,
      trend4h,
      btcTrend1d,
      rsi1d,
      distFromEma20Atr,
      actionSteps: [
        'Jangan masuk sekaligus; lebarkan antrean 3-Layer lebih dalam (-5% / -12% / -20%) dengan bobot 20/30/50.',
        'Tunggu candle 1D tutup kembali di atas EMA20/EMA50 sebelum menambah porsi penuh.',
        'Wajib patuhi Batas Invalidasi 1D Close agar tidak nyangkut terlalu dalam.',
      ],
    };
  }

  // 3) Ideal Accumulation Gate -> 1D non-Bearish & BTC 1D non-Bearish with healthy RSI
  if (
    (trend1d === 'Bullish' && rsi1d >= 36 && rsi1d <= 65 && btcTrend1d !== 'Bearish') ||
    (trend1d === 'Sideways' &&
      trend4h === 'Bullish' &&
      rsi1d >= 35 &&
      rsi1d <= 62 &&
      btcTrend1d !== 'Bearish')
  ) {
    return {
      regime: 'AKUMULASI_IDEAL',
      badgeLabel: 'ZONA AKUMULASI IDEAL',
      headline: `Struktur ${trend1d === 'Bullish' ? 'Uptrend 1D sehat' : 'Reversal awal 4H'} (RSI ${rsi1d}) — cocok cicil 3-Layer DCA di Demand POI.`,
      recommendedProfile: trend1d === 'Bullish' && trend4h === 'Bullish' ? 'BALANCED' : 'CONSERVATIVE',
      budgetMultiplier: 1.0,
      demandPoiPrice,
      demandPoiLabel,
      trend1d,
      trend4h,
      btcTrend1d,
      rsi1d,
      distFromEma20Atr,
      actionSteps: [
        `Mulai cicil Layer 1 di dekat ${demandPoiLabel}, sisakan 65–80% dana di Layer 2 & 3 untuk average terbaik.`,
        'Ambil profit 30% di TP1, lalu jual porsi balik modal di TP2 supaya sisa koin 100% bebas risiko.',
        'Pertahankan minimal 20% kas USDT cadangan untuk peluang crash mendadak.',
      ],
    };
  }

  // 4) Sideways / Range-Bound Market
  return {
    regime: 'SIDEWAYS_RANGE',
    badgeLabel: 'SIDEWAYS · BELI DI SUPPORT RANGE',
    headline: `Market konsolidasi (1D ${trend1d} · 4H ${trend4h} · RSI ${rsi1d}) — beli disiplin di dekat Support bawah saja.`,
    recommendedProfile: 'CONSERVATIVE',
    budgetMultiplier: 0.85,
    demandPoiPrice,
    demandPoiLabel,
    trend1d,
    trend4h,
    btcTrend1d,
    rsi1d,
    distFromEma20Atr,
    actionSteps: [
      `Hindari beli di tengah-tengah range; antre Layer 1 di ${demandPoiLabel} & Layer 2–3 di Support 1D.`,
      'Pakai bobot 20/30/50 dan realisasikan profit parsial lebih cepat di TP1 saat menyentuh Resistance range.',
      'Hentikan DCA tambahan jika candle 1D jebol tutup di bawah Batas Invalidasi.',
    ],
  };
}

export interface SpotDcaPlan {
  layers: DcaLayer[];
  projectedAvgEntry: number;
  totalEstimatedQty: number;
  invalidationPrice: number;
  maxInvalidationLossUsdt: number;
  maxInvalidationLossPct: number;
  tp1: number;
  tp2: number;
  tp3: number;
  roiTp1Percent: number;
  roiTp2Percent: number;
  roiTp3Percent: number;
  profitTp1Usdt: number;
  profitTp2Usdt: number;
  profitTp3Usdt: number;
  sellPercentAtTp2ForBreakEven: number;
  qtySoldAtTp2: number;
  moonbagQty: number;
  moonbagValueAtTp3Usdt: number;
}

export interface SpotDcaPlanOptions {
  regime?: SpotEntryRegimeId;
  demandPoiPrice?: number;
}

export function generateSpotDcaPlan(
  currentPrice: number,
  budgetUsdt: number,
  supports: number[],
  resistances: number[] = [],
  weights: [number, number, number] = [20, 30, 50],
  options?: SpotDcaPlanOptions,
): SpotDcaPlan {
  const safePrice = Math.max(currentPrice, 1e-8);
  const safeBudget = Math.max(10, budgetUsdt);
  const regime = options?.regime;
  const poiPrice = options?.demandPoiPrice;

  // Regime-aware fallback discounts so users never catch falling knives or buy parabolic tops
  const d1 =
    regime === 'MODE_BERTAHAN' ? 0.945 : regime === 'TUNGGU_KOREKSI' ? 0.955 : 0.975;
  const d2 =
    regime === 'MODE_BERTAHAN' ? 0.875 : regime === 'TUNGGU_KOREKSI' ? 0.895 : 0.91;
  const d3 =
    regime === 'MODE_BERTAHAN' ? 0.79 : regime === 'TUNGGU_KOREKSI' ? 0.815 : 0.83;

  const maxL1Ratio = regime === 'MODE_BERTAHAN' ? 0.965 : regime === 'TUNGGU_KOREKSI' ? 0.97 : 0.995;

  // Derive 3 layered support entry prices anchored to 1D Demand POI & structural supports
  let s1 =
    supports[0] && supports[0] < safePrice * maxL1Ratio && supports[0] > safePrice * 0.88
      ? supports[0]
      : safePrice * d1;
  if (poiPrice && poiPrice < safePrice * maxL1Ratio && poiPrice > safePrice * 0.88) {
    s1 = Math.min(s1, poiPrice);
  }
  const s2 =
    supports[1] && supports[1] < s1 * 0.965 && supports[1] > safePrice * 0.76
      ? supports[1]
      : Math.min(s1 * 0.935, safePrice * d2);
  const s3 =
    supports[2] && supports[2] < s2 * 0.955 && supports[2] > safePrice * 0.62
      ? supports[2]
      : Math.min(s2 * 0.91, safePrice * d3);

  const specs: Array<{ layer: 1 | 2 | 3; label: string; pct: number; price: number }> = [
    { layer: 1, label: 'Layer 1 (Demand / Awal)', pct: weights[0], price: s1 },
    { layer: 2, label: 'Layer 2 (Support Utama)', pct: weights[1], price: s2 },
    { layer: 3, label: 'Layer 3 (Deep Value)', pct: weights[2], price: s3 },
  ];

  const layers: DcaLayer[] = specs.map((w) => {
    const budget = (safeBudget * w.pct) / 100;
    const qty = budget / Math.max(w.price, 1e-10);
    return {
      layer: w.layer,
      label: w.label,
      price: Number(w.price.toPrecision(6)),
      allocationPercent: w.pct,
      budgetUsdt: Number(budget.toFixed(2)),
      estimatedQty: qty,
    };
  });

  const totalEstimatedQty = layers.reduce((acc, l) => acc + l.estimatedQty, 0);
  const projectedAvgEntry = safeBudget / Math.max(totalEstimatedQty, 1e-10);

  // Anchor TP1 & TP2 to real Daily Resistance clusters if they offer solid Spot ROI, else clean structural targets
  const r1 = resistances[0];
  const r2 = resistances[1];
  const tp1Raw =
    r1 && r1 >= projectedAvgEntry * 1.18 && r1 <= projectedAvgEntry * 1.45
      ? r1 * 0.995
      : projectedAvgEntry * 1.25;
  const tp2Raw =
    r2 && r2 >= Math.max(tp1Raw * 1.2, projectedAvgEntry * 1.5) && r2 <= projectedAvgEntry * 2.1
      ? r2 * 0.995
      : Math.max(tp1Raw * 1.32, projectedAvgEntry * 1.65);
  const tp3Raw = Math.max(tp2Raw * 1.45, projectedAvgEntry * 2.45);

  const tp1 = Number(tp1Raw.toPrecision(6));
  const tp2 = Number(tp2Raw.toPrecision(6));
  const tp3 = Number(tp3Raw.toPrecision(6));

  return computeSpotTargetsAndMoonbag(layers, safeBudget, tp1, tp2, tp3);
}

export function computeSpotTargetsAndMoonbag(
  layers: DcaLayer[],
  budgetUsdt: number,
  tp1: number,
  tp2: number,
  tp3: number,
): SpotDcaPlan {
  const totalEstimatedQty = layers.reduce((acc, l) => acc + l.estimatedQty, 0);
  const projectedAvgEntry =
    totalEstimatedQty > 0 ? budgetUsdt / totalEstimatedQty : layers[0]?.price ?? 1;

  const lowestLayerPrice = Math.min(...layers.map((l) => l.price).filter((p) => p > 0));
  const invalidationPrice = Number(
    (Number.isFinite(lowestLayerPrice) ? lowestLayerPrice * 0.94 : projectedAvgEntry * 0.82).toPrecision(6),
  );
  const valueAtInvalidation = totalEstimatedQty * invalidationPrice;
  const maxInvalidationLossUsdt = Number(Math.max(0, budgetUsdt - valueAtInvalidation).toFixed(2));
  const maxInvalidationLossPct = Number(
    (budgetUsdt > 0 ? (maxInvalidationLossUsdt / budgetUsdt) * 100 : 0).toFixed(1),
  );

  const roiTp1Percent = ((tp1 - projectedAvgEntry) / projectedAvgEntry) * 100;
  const roiTp2Percent = ((tp2 - projectedAvgEntry) / projectedAvgEntry) * 100;
  const roiTp3Percent = ((tp3 - projectedAvgEntry) / projectedAvgEntry) * 100;

  const profitTp1Usdt = Number((totalEstimatedQty * tp1 - budgetUsdt).toFixed(2));
  const profitTp2Usdt = Number((totalEstimatedQty * tp2 - budgetUsdt).toFixed(2));
  const profitTp3Usdt = Number((totalEstimatedQty * tp3 - budgetUsdt).toFixed(2));

  // Sell % at TP2 needed so 100% of initial capital (budgetUsdt) returns to USDT:
  const totalValAtTp2 = totalEstimatedQty * Math.max(tp2, 1e-10);
  const rawSellPct = totalValAtTp2 > 0 ? (budgetUsdt / totalValAtTp2) * 100 : 100;
  const sellPercentAtTp2ForBreakEven = Math.min(100, Math.max(1, Number(rawSellPct.toFixed(1))));
  const qtySoldAtTp2 = totalEstimatedQty * (sellPercentAtTp2ForBreakEven / 100);
  const moonbagQty = Math.max(0, totalEstimatedQty - qtySoldAtTp2);
  const moonbagValueAtTp3Usdt = Number((moonbagQty * tp3).toFixed(2));

  return {
    layers,
    projectedAvgEntry,
    totalEstimatedQty,
    invalidationPrice,
    maxInvalidationLossUsdt,
    maxInvalidationLossPct,
    tp1,
    tp2,
    tp3,
    roiTp1Percent,
    roiTp2Percent,
    roiTp3Percent,
    profitTp1Usdt,
    profitTp2Usdt,
    profitTp3Usdt,
    sellPercentAtTp2ForBreakEven,
    qtySoldAtTp2,
    moonbagQty,
    moonbagValueAtTp3Usdt,
  };
}

export interface SpotAllocationInput {
  coin: {
    symbol: string;
    baseAsset: string;
    sector: string;
    marketCapRank: number;
  };
  qualityScore: number;
  tier: 'Core' | 'Growth' | 'High-Risk';
  mcapFdvRatio?: number;
  holdings: Array<{ symbol: string; quantity: number; avgBuyPrice: number }>;
  usdtBalance: number;
  coinsMap: Record<string, Pick<Coin, 'price' | 'sector'>>;
  nowMs?: number;
}

export interface SpotAllocationRecommendation {
  /** Target total porsi koin ini terhadap total portofolio (%) berdasarkan fundamental & tokenomic */
  targetTotalPercent: number;
  /** Batas maksimal aman koin ini di portofolio (%) */
  maxCapPercent: number;
  /** Porsi koin ini yang sudah dimiliki user saat ini (%) */
  currentCoinPercent: number;
  /** Porsi sektor koin ini yang sudah ada di portofolio saat ini (%) */
  currentSectorPercent: number;
  /** Persentase kas USDT saat ini (%) */
  currentCashPercent: number;
  /** Tambahan porsi yang disarankan untuk masuk baru saat ini (%) setelah cek porto & cadangan kas 20% */
  recommendedNewPercent: number;
  /** Nominal USDT yang disarankan untuk DCA (mempertahankan minimal 20% kas USDT cadangan) */
  recommendedBudgetUsdt: number;
  /** Total nilai portofolio Spot saat ini (Coin + Kas USDT) */
  totalPortfolioUsdt: number;
  /** Kas USDT yang boleh dipakai tanpa melanggar cadangan 20% dry powder */
  deployableCashUsdt: number;
  status: 'IDEAL' | 'TERBATAS_KAS' | 'SUDAH_CUKUP' | 'HATI_HATI';
  headline: string;
  reasons: string[];
}

/**
 * Menghitung rekomendasi alokasi % portofolio & budget USDT untuk sinyal Spot
 * berdasarkan kombinasi:
 * 1) Fundamental & Tier kualitas (Core / Growth / High-Risk + Market Cap Rank + Sektor)
 * 2) Tokenomics (MCap/FDV circulating float + jadwal Cliff Token Unlock <14 hari)
 * 3) Kondisi Portofolio Live (kepemilikan koin saat ini, konsentrasi sektor, & cadangan minimal 20% Kas USDT).
 */
export function computeSpotPortfolioAllocation(
  input: SpotAllocationInput,
): SpotAllocationRecommendation {
  const { coin, qualityScore, tier, mcapFdvRatio, holdings, usdtBalance, coinsMap } = input;
  const nowMs = input.nowMs ?? Date.now();
  const reasons: string[] = [];

  // 1) Base Target & Cap from Fundamental Tier
  const isBlueChipAnchor = coin.symbol === 'BTCUSDT' || coin.symbol === 'ETHUSDT';
  let targetPct = 8;
  let maxCapPct = 12;

  if (isBlueChipAnchor) {
    targetPct = qualityScore >= 75 ? 24 : 20;
    maxCapPct = 30;
    reasons.push(`Aset jangkar utama (${coin.baseAsset}) layak porsi inti besar (20–30%).`);
  } else if (tier === 'Core') {
    targetPct = qualityScore >= 85 ? 15 : 12;
    maxCapPct = 18;
    reasons.push(`Fundamental Tier Core (Skor ${qualityScore}/100) cocok untuk porsi utama 12–15%.`);
  } else if (tier === 'Growth') {
    targetPct = qualityScore >= 70 ? 9 : 7;
    maxCapPct = 12;
    reasons.push(`Fundamental Tier Growth (Skor ${qualityScore}/100) ideal di porsi menengah 7–10%.`);
  } else {
    targetPct = 3.5;
    maxCapPct = 5;
    reasons.push(`Tier High-Risk (Skor ${qualityScore}/100) dibatasi ketat maksimal 5% modal.`);
  }

  // 2) Tokenomics Adjustment (MCap/FDV Float + Cliff Unlock)
  if (typeof mcapFdvRatio === 'number' && Number.isFinite(mcapFdvRatio) && mcapFdvRatio > 0) {
    const floatPct = Math.round(mcapFdvRatio * 100);
    if (mcapFdvRatio < 0.45) {
      targetPct *= 0.65;
      maxCapPct = Math.min(maxCapPct, 8);
      reasons.push(`Tokenomic dilusi tinggi (Float ${floatPct}%) → porsi dipangkas 35% agar aman.`);
    } else if (mcapFdvRatio >= 0.8) {
      targetPct = Math.min(maxCapPct, targetPct + 1.5);
      reasons.push(`Tokenomic sehat (Float ${floatPct}% beredar) → minim tekanan jual unlock.`);
    } else {
      reasons.push(`Tokenomic cukup terjaga (Float ${floatPct}% beredar).`);
    }
  }

  const upcomingUnlocks = getMacroAndUnlockEvents(nowMs);
  const heavyUnlock = upcomingUnlocks.find(
    (ev) =>
      ev.category === 'Token Unlock' &&
      ev.symbol === coin.symbol &&
      (ev.unlockSupplyPercent ?? 0) >= 1.0 &&
      ev.timestamp - nowMs > 0 &&
      ev.timestamp - nowMs <= 14 * 24 * 3600 * 1000,
  );
  if (heavyUnlock) {
    targetPct *= 0.75;
    reasons.push(
      `Ada Cliff Unlock ${heavyUnlock.unlockSupplyPercent}% dalam <14 hari → tahan ukuran masuk lebih kecil.`,
    );
  }

  // 3) Sector & Liquidity Rank Risk Guard
  if (coin.sector === 'Meme') {
    targetPct = Math.min(targetPct, 4);
    maxCapPct = Math.min(maxCapPct, 5);
    reasons.push('Sektor Meme volatilitas ekstrem → dibatasi maksimal 4–5% portofolio.');
  } else if (coin.marketCapRank > 80) {
    targetPct *= 0.8;
    reasons.push(`Peringkat #${coin.marketCapRank} (mid/small cap) → porsi diperkecil 20%.`);
  }

  targetPct = Number(Math.max(2, Math.min(maxCapPct, targetPct)).toFixed(1));

  // 4) Live Portfolio Condition Analysis
  let coinValueUsdt = 0;
  let existingCoinUsd = 0;
  let existingSectorUsd = 0;

  for (const h of holdings) {
    const liveInfo = coinsMap[h.symbol];
    const px = liveInfo?.price ?? h.avgBuyPrice;
    const val = Math.max(0, h.quantity * px);
    coinValueUsdt += val;
    if (h.symbol === coin.symbol) {
      existingCoinUsd += val;
    }
    const hSector = liveInfo?.sector ?? 'Altcoin';
    if (hSector === coin.sector) {
      existingSectorUsd += val;
    }
  }

  const safeUsdt = Math.max(0, usdtBalance);
  const totalPortfolioUsdt = coinValueUsdt + safeUsdt;
  const currentCoinPercent =
    totalPortfolioUsdt > 0 ? Number(((existingCoinUsd / totalPortfolioUsdt) * 100).toFixed(1)) : 0;
  const currentSectorPercent =
    totalPortfolioUsdt > 0 ? Number(((existingSectorUsd / totalPortfolioUsdt) * 100).toFixed(1)) : 0;
  const currentCashPercent =
    totalPortfolioUsdt > 0 ? Number(((safeUsdt / totalPortfolioUsdt) * 100).toFixed(1)) : 0;

  // Keep >= 20% USDT dry powder reserve at all times
  const reserveUsdt = totalPortfolioUsdt * 0.2;
  const deployableCashUsdt = Math.max(0, safeUsdt - reserveUsdt);

  const sectorCapPct = coin.sector === 'Layer 1' ? 60 : 45;
  let remainingCoinPct = Math.max(0, targetPct - currentCoinPercent);
  let sectorTrimmed = false;

  if (totalPortfolioUsdt > 0 && currentSectorPercent >= sectorCapPct && remainingCoinPct > 0) {
    remainingCoinPct = Number((remainingCoinPct * 0.5).toFixed(1));
    sectorTrimmed = true;
    reasons.push(
      `Sektor ${coin.sector} di porto sudah ${currentSectorPercent.toFixed(0)}% (batas ${sectorCapPct}%) → porsi baru dikurangi setengah.`,
    );
  }

  let recommendedNewPercent = targetPct;
  let recommendedBudgetUsdt = 0;
  let status: SpotAllocationRecommendation['status'] = 'IDEAL';
  let headline = `Alokasi ideal ${targetPct}% portofolio di ${coin.baseAsset}`;

  if (totalPortfolioUsdt <= 0) {
    recommendedNewPercent = targetPct;
    recommendedBudgetUsdt = 0;
    status = tier === 'High-Risk' || coin.sector === 'Meme' ? 'HATI_HATI' : 'IDEAL';
    headline = `Saran porsi ${targetPct}% dari total modal Spot (maks ${maxCapPct}%)`;
    reasons.push(
      'Saldo portofolio masih $0 — isi Kas USDT di Tab Portofolio agar nominal budget USDT otomatis terhitung.',
    );
  } else if (remainingCoinPct < 0.8) {
    recommendedNewPercent = 0;
    recommendedBudgetUsdt = 0;
    status = 'SUDAH_CUKUP';
    headline = `Porsi ${coin.baseAsset} sudah penuh (${currentCoinPercent}% ≥ target ${targetPct}%)`;
    reasons.push(
      `Anda sudah memegang ${currentCoinPercent}% di ${coin.baseAsset}. Tidak perlu tambah besar dulu kecuali terjadi koreksi dalam.`,
    );
  } else {
    const idealNewUsd = (remainingCoinPct / 100) * totalPortfolioUsdt;
    if (deployableCashUsdt < 15) {
      recommendedNewPercent = 0;
      recommendedBudgetUsdt = 0;
      status = 'TERBATAS_KAS';
      headline = `Kas USDT tersisa ${currentCashPercent}% — tahan dulu agar cadangan ≥20% aman`;
      reasons.push(
        `Kas USDT saat ini ${currentCashPercent}% dari porto. Disarankan menjaga minimal 20% kas (dry powder) untuk antisipasi market turun.`,
      );
    } else if (deployableCashUsdt < idealNewUsd) {
      recommendedBudgetUsdt = Math.floor(deployableCashUsdt);
      recommendedNewPercent = Number(
        ((recommendedBudgetUsdt / totalPortfolioUsdt) * 100).toFixed(1),
      );
      status = 'TERBATAS_KAS';
      headline = `Saran masuk +${recommendedNewPercent}% ($${recommendedBudgetUsdt}) agar Kas USDT tetap ≥20%`;
      reasons.push(
        `Target ruang +${remainingCoinPct.toFixed(1)}% disesuaikan ke +${recommendedNewPercent}% agar cadangan kas 20% tetap terjaga.`,
      );
    } else {
      recommendedBudgetUsdt = Math.floor(idealNewUsd);
      recommendedNewPercent = Number(remainingCoinPct.toFixed(1));
      status =
        tier === 'High-Risk' || coin.sector === 'Meme' || sectorTrimmed ? 'HATI_HATI' : 'IDEAL';
      headline = `Saran masuk +${recommendedNewPercent}% porto ($${recommendedBudgetUsdt}) · Target total ${targetPct}%`;
    }
  }

  return {
    targetTotalPercent: targetPct,
    maxCapPercent: maxCapPct,
    currentCoinPercent,
    currentSectorPercent,
    currentCashPercent,
    recommendedNewPercent,
    recommendedBudgetUsdt,
    totalPortfolioUsdt,
    deployableCashUsdt,
    status,
    headline,
    reasons,
  };
}
