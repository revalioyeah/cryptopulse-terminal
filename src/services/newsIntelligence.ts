import type { Coin, MacroEvent } from '../types';
import { getMacroAndUnlockEvents } from './adapters/calendarAdapter';
import {
  type CryptoNewsItem,
  type NewsSentiment,
  classifyNewsDetails,
  doesNewsMatchCoin,
} from './adapters/newsAdapter';

export type NewsRegime =
  | 'CRITICAL_RISK'
  | 'EVENT_VOLATILITY'
  | 'CAUTION_NEWS'
  | 'POSITIVE_CATALYST'
  | 'NEUTRAL';

export interface NewsTriggerHeadline {
  id: string;
  title: string;
  source: string;
  sentiment: NewsSentiment;
  ageLabel: string;
  link: string;
  scope: 'COIN' | 'MACRO' | 'EVENT';
}

export interface FuturesNewsAdjustment {
  /** Defense First: block/confirm modal before allowing LONG Futures save */
  blockLongWarning: boolean;
  /** Multiplier for SL buffer (> 1 widens SL Anti-Wick against news whipsaw) */
  slBufferMultiplier: number;
  /** Recommended maximum risk % per trade under current news regime */
  recommendedRiskCap: number;
  /** Recommended maximum leverage cap */
  maxLeverageCap: number;
  /** Strongly prefer Limit POI instead of Market entry */
  preferLimitOnly: boolean;
  /** Short Bahasa Gampang tag shown on Analysis & Setup cards */
  summaryTag: string;
}

export interface SpotNewsAdjustment {
  /** Hold aggressive market buy; wait for deep pullback / clarity */
  holdAggressiveBuy: boolean;
  /** Force conservative 20/30/50 DCA weighting when news risk is elevated */
  forceProfile?: 'CONSERVATIVE';
  /** Budget multiplier (0.5 on critical, 0.75 on caution/event, 1.0 normal) */
  budgetMultiplier: number;
  /** Short Bahasa Gampang tag shown on Spot panel */
  summaryTag: string;
}

export interface CoinNewsCondition {
  regime: NewsRegime;
  tone: 'danger' | 'warn' | 'good' | 'neutral';
  badgeLabel: string;
  headline: string;
  actionAdvice: string;
  scoreDeltaLong: number;
  scoreDeltaShort: number;
  futuresAdjustment: FuturesNewsAdjustment;
  spotAdjustment: SpotNewsAdjustment;
  coinNews: CryptoNewsItem[];
  macroNews: CryptoNewsItem[];
  triggerHeadlines: NewsTriggerHeadline[];
  imminentMacroEvent?: MacroEvent;
  upcomingMacroEvent?: MacroEvent;
  imminentUnlockEvent?: MacroEvent;
}

function formatAgeShort(ts: number, nowMs: number): string {
  const diffMin = Math.max(1, Math.round(Math.abs(nowMs - ts) / 60_000));
  if (diffMin < 60) return `${diffMin}m lalu`;
  const diffHr = Math.round(diffMin / 60);
  if (diffHr < 48) return `${diffHr}j lalu`;
  return `${Math.round(diffHr / 24)}h lalu`;
}

function formatUntilShort(ts: number, nowMs: number): string {
  const diffMin = Math.max(1, Math.round((ts - nowMs) / 60_000));
  if (diffMin < 60) return `dalam ${diffMin}m`;
  const diffHr = Math.round(diffMin / 60);
  if (diffHr < 48) return `dalam ${diffHr}j`;
  return `dalam ${Math.round(diffHr / 24)} hari`;
}

function freshnessWeight(publishedAt: number, nowMs: number): number {
  const ageHrs = Math.max(0, (nowMs - publishedAt) / 3_600_000);
  if (ageHrs <= 6) return 2.0;
  if (ageHrs <= 18) return 1.3;
  if (ageHrs <= 36) return 0.75;
  return 0;
}

/**
 * Pure Defense-First News & Macro Intelligence Engine.
 * Menggabungkan:
 * 1) Berita khusus koin (<36 jam, bobot tertinggi <6 jam)
 * 2) Sentimen berita makro pasar (<24 jam)
 * 3) Jadwal Event Makro High-Impact (FOMC/CPI/PCE <4 jam) & Token Unlock (<72 jam)
 * lalu menghasilkan parameter auto-adaptif untuk Setup Futures & Spot.
 */
export function evaluateCoinNewsCondition(input: {
  coin: Pick<Coin, 'symbol' | 'baseAsset' | 'name'>;
  newsItems: CryptoNewsItem[];
  nowMs?: number;
}): CoinNewsCondition {
  const { coin, newsItems, nowMs = Date.now() } = input;
  const asset = coin.baseAsset.toUpperCase();

  // Enrich legacy items that may lack severity/category/isMacro
  const enriched = newsItems.map((item) => {
    if (item.severity && item.category !== undefined && item.isMacro !== undefined) {
      return item;
    }
    const details = classifyNewsDetails(item.title);
    return {
      ...item,
      severity: item.severity ?? details.severity,
      category: item.category ?? details.category,
      isMacro: item.isMacro ?? details.isMacro,
    };
  });

  // 1. Fresh Coin-Specific News (<= 36h)
  const coinNews = enriched
    .filter((item) => freshnessWeight(item.publishedAt, nowMs) > 0 && doesNewsMatchCoin(item, coin))
    .sort((a, b) => b.publishedAt - a.publishedAt);

  // 2. Fresh Market-Wide Macro News (<= 24h)
  const macroNews = enriched
    .filter((item) => {
      const ageHrs = (nowMs - item.publishedAt) / 3_600_000;
      if (ageHrs < 0 || ageHrs > 24) return false;
      return Boolean(item.isMacro) && !doesNewsMatchCoin(item, coin);
    })
    .sort((a, b) => b.publishedAt - a.publishedAt);

  // 3. Calendar Events (Macro High-Impact & Coin Token Unlock)
  const calEvents = getMacroAndUnlockEvents(nowMs);
  const imminentMacroEvent = calEvents.find(
    (ev) =>
      ev.category !== 'Token Unlock' &&
      ev.impact === 'High' &&
      ev.timestamp >= nowMs &&
      ev.timestamp - nowMs <= 4 * 3_600_000,
  );
  const upcomingMacroEvent = !imminentMacroEvent
    ? calEvents.find(
        (ev) =>
          ev.category !== 'Token Unlock' &&
          ev.impact === 'High' &&
          ev.timestamp >= nowMs &&
          ev.timestamp - nowMs <= 24 * 3_600_000,
      )
    : undefined;
  const imminentUnlockEvent = calEvents.find(
    (ev) =>
      ev.category === 'Token Unlock' &&
      ev.symbol === coin.symbol &&
      (ev.unlockSupplyPercent ?? 0) >= 0.3 &&
      ev.timestamp >= nowMs &&
      ev.timestamp - nowMs <= 72 * 3_600_000,
  );

  // Weighted scoring for coin news & macro news
  const coinCriticalItem = coinNews.find(
    (item) => item.sentiment === 'WASPADA' && item.severity === 'CRITICAL',
  );
  const coinWarnScore = coinNews
    .filter((i) => i.sentiment === 'WASPADA')
    .reduce((acc, i) => acc + freshnessWeight(i.publishedAt, nowMs), 0);
  const coinPosScore = coinNews
    .filter((i) => i.sentiment === 'POSITIF')
    .reduce((acc, i) => acc + freshnessWeight(i.publishedAt, nowMs), 0);

  const macroWarnScore = macroNews
    .filter((i) => i.sentiment === 'WASPADA')
    .reduce((acc, i) => acc + freshnessWeight(i.publishedAt, nowMs), 0);
  const macroPosScore = macroNews
    .filter((i) => i.sentiment === 'POSITIF')
    .reduce((acc, i) => acc + freshnessWeight(i.publishedAt, nowMs), 0);
  const hasSevereMacroShock = macroNews.some(
    (i) =>
      i.sentiment === 'WASPADA' &&
      i.severity === 'CRITICAL' &&
      nowMs - i.publishedAt <= 12 * 3_600_000,
  );

  const isMajorUnlock = Boolean(
    imminentUnlockEvent && (imminentUnlockEvent.unlockSupplyPercent ?? 0) >= 1.0,
  );

  // Build trigger headlines (up to 3 most impactful proofs)
  const triggerHeadlines: NewsTriggerHeadline[] = [];
  if (imminentUnlockEvent) {
    triggerHeadlines.push({
      id: imminentUnlockEvent.id,
      title: `${imminentUnlockEvent.title} (${imminentUnlockEvent.unlockSupplyPercent?.toFixed(2)}% suplai)`,
      source: imminentUnlockEvent.source,
      sentiment: 'WASPADA',
      ageLabel: formatUntilShort(imminentUnlockEvent.timestamp, nowMs),
      link: '#calendar',
      scope: 'EVENT',
    });
  }
  if (imminentMacroEvent) {
    triggerHeadlines.push({
      id: imminentMacroEvent.id,
      title: `${imminentMacroEvent.title} (High Impact)`,
      source: imminentMacroEvent.source,
      sentiment: 'WASPADA',
      ageLabel: formatUntilShort(imminentMacroEvent.timestamp, nowMs),
      link: '#calendar',
      scope: 'EVENT',
    });
  }
  for (const item of coinNews.slice(0, 2)) {
    triggerHeadlines.push({
      id: item.id,
      title: item.title,
      source: item.source,
      sentiment: item.sentiment,
      ageLabel: formatAgeShort(item.publishedAt, nowMs),
      link: item.link,
      scope: 'COIN',
    });
  }
  if (triggerHeadlines.length < 3) {
    const macroCandidates = macroNews.filter((m) => m.sentiment !== 'NETRAL');
    for (const item of (macroCandidates.length > 0 ? macroCandidates : macroNews).slice(
      0,
      3 - triggerHeadlines.length,
    )) {
      triggerHeadlines.push({
        id: item.id,
        title: item.title,
        source: item.source,
        sentiment: item.sentiment,
        ageLabel: formatAgeShort(item.publishedAt, nowMs),
        link: item.link,
        scope: 'MACRO',
      });
    }
  }
  if (triggerHeadlines.length < 3 && upcomingMacroEvent) {
    triggerHeadlines.push({
      id: upcomingMacroEvent.id,
      title: `${upcomingMacroEvent.title} (<24 jam)`,
      source: upcomingMacroEvent.source,
      sentiment: 'WASPADA',
      ageLabel: formatUntilShort(upcomingMacroEvent.timestamp, nowMs),
      link: '#calendar',
      scope: 'EVENT',
    });
  }

  // DEFENSE-FIRST PRIORITY HIERARCHY:
  // 1) CRITICAL_RISK (coin hack/exploit/delist/bankrupt OR major token unlock >= 1% <72h)
  if (coinCriticalItem || isMajorUnlock) {
    const reasonText = coinCriticalItem
      ? `Berita risiko tinggi terdeteksi untuk ${asset}: "${coinCriticalItem.title}".`
      : `Token Unlock besar ${imminentUnlockEvent?.unlockSupplyPercent?.toFixed(2)}% suplai ${asset} ${formatUntilShort(imminentUnlockEvent!.timestamp, nowMs)}.`;

    return {
      regime: 'CRITICAL_RISK',
      tone: 'danger',
      badgeLabel: 'BAHAYA NEWS (KRITIS)',
      headline: `Defense First: Risiko Kritis pada ${asset} — Hindari LONG Agresif`,
      actionAdvice: `${reasonText} Sistem otomatis memangkas saran risk ke 0.5%, melebarkan SL Anti-Wick +25%, membatasi leverage ≤ 3x, dan menahan beli Spot agresif.`,
      scoreDeltaLong: -28,
      scoreDeltaShort: 6,
      futuresAdjustment: {
        blockLongWarning: true,
        slBufferMultiplier: 1.25,
        recommendedRiskCap: 0.5,
        maxLeverageCap: 3,
        preferLimitOnly: true,
        summaryTag: 'Defense Kritis: Risk 0.5% · SL +25% · Lev ≤3x · Hindari LONG',
      },
      spotAdjustment: {
        holdAggressiveBuy: true,
        forceProfile: 'CONSERVATIVE',
        budgetMultiplier: 0.5,
        summaryTag: 'Tahan Beli Agresif · DCA 20/30/50 · Budget 50%',
      },
      coinNews: coinNews.slice(0, 3),
      macroNews: macroNews.slice(0, 3),
      triggerHeadlines: triggerHeadlines.slice(0, 3),
      imminentMacroEvent,
      upcomingMacroEvent,
      imminentUnlockEvent,
    };
  }

  // 2) EVENT_VOLATILITY (FOMC / CPI / PCE High-Impact <= 4 hours)
  if (imminentMacroEvent) {
    return {
      regime: 'EVENT_VOLATILITY',
      tone: 'danger',
      badgeLabel: 'EVENT MAKRO <4 JAM',
      headline: `Waspada Volatilitas Dua Arah Menjelang ${imminentMacroEvent.title}`,
      actionAdvice: `Rilis ${imminentMacroEvent.title} ${formatUntilShort(imminentMacroEvent.timestamp, nowMs)} sering memicu wick tajam ke atas & bawah. Risk dipangkas otomatis ke 0.5%, SL dilebarkan +25%, leverage dibatasi ≤ 3x.`,
      scoreDeltaLong: -12,
      scoreDeltaShort: -12,
      futuresAdjustment: {
        blockLongWarning: false,
        slBufferMultiplier: 1.25,
        recommendedRiskCap: 0.5,
        maxLeverageCap: 3,
        preferLimitOnly: true,
        summaryTag: 'Mode Event Makro: Risk 0.5% · SL +25% · Lev ≤3x',
      },
      spotAdjustment: {
        holdAggressiveBuy: false,
        forceProfile: 'CONSERVATIVE',
        budgetMultiplier: 0.75,
        summaryTag: 'Event Makro <4j · DCA 20/30/50 · Budget 75%',
      },
      coinNews: coinNews.slice(0, 3),
      macroNews: macroNews.slice(0, 3),
      triggerHeadlines: triggerHeadlines.slice(0, 3),
      imminentMacroEvent,
      upcomingMacroEvent,
      imminentUnlockEvent,
    };
  }

  // 3) CAUTION_NEWS (Coin WASPADA news, medium Token Unlock, severe macro shock, or >=2.5 macro warn score)
  if (
    coinWarnScore >= 1.2 ||
    Boolean(imminentUnlockEvent) ||
    hasSevereMacroShock ||
    (macroWarnScore >= 2.6 && macroWarnScore > macroPosScore * 1.25)
  ) {
    const isCoinDriven = coinWarnScore >= 1.2 || Boolean(imminentUnlockEvent);
    return {
      regime: 'CAUTION_NEWS',
      tone: 'warn',
      badgeLabel: isCoinDriven ? `WASPADA NEWS ${asset}` : 'WASPADA MAKRO',
      headline: isCoinDriven
        ? `Sentimen Berita ${asset} Negatif / Waspada — Mode Proteksi Aktif`
        : 'Sentimen Berita Makro Kripto Sedang Waspada — Kurangi Agresivitas',
      actionAdvice: isCoinDriven
        ? `Ada tekanan berita negatif / unlock pada ${asset}. Otomatis pangkas risk ke 0.5%, tambah buffer SL +15%, batasi leverage ≤ 4x, dan utamakan Limit POI.`
        : 'Headline makro global sedang rawan jual. Utamakan kesabaran di Limit POI, pangkas risk ke 0.5%, dan perlebar SL +15% agar tidak kena ekor candle.',
      scoreDeltaLong: isCoinDriven ? -14 : -8,
      scoreDeltaShort: isCoinDriven ? 4 : -4,
      futuresAdjustment: {
        blockLongWarning: false,
        slBufferMultiplier: 1.15,
        recommendedRiskCap: 0.5,
        maxLeverageCap: 4,
        preferLimitOnly: true,
        summaryTag: 'News Defense: Risk 0.5% · SL +15% · Lev ≤4x',
      },
      spotAdjustment: {
        holdAggressiveBuy: false,
        forceProfile: 'CONSERVATIVE',
        budgetMultiplier: 0.75,
        summaryTag: 'News Waspada · Profil DCA 20/30/50 · Budget 75%',
      },
      coinNews: coinNews.slice(0, 3),
      macroNews: macroNews.slice(0, 3),
      triggerHeadlines: triggerHeadlines.slice(0, 3),
      imminentMacroEvent,
      upcomingMacroEvent,
      imminentUnlockEvent,
    };
  }

  // 4) POSITIVE_CATALYST (fresh positive coin news or strong macro inflow without conflict)
  if (
    (coinPosScore >= 1.3 && coinWarnScore === 0) ||
    (macroPosScore >= 2.6 && macroWarnScore === 0 && coinWarnScore === 0)
  ) {
    const isCoinCatalyst = coinPosScore >= 1.3;
    return {
      regime: 'POSITIVE_CATALYST',
      tone: 'good',
      badgeLabel: isCoinCatalyst ? `KATALIS POSITIF ${asset}` : 'SENTIMEN MAKRO POSITIF',
      headline: isCoinCatalyst
        ? `Katalis Berita Positif Mendukung ${asset} (+Konfluensi LONG)`
        : 'Berita Makro Kripto Positif (Inflow/Adopsi) — Mendukung Arah Bullish',
      actionAdvice:
        'Sentimen berita mendukung skenario kenaikan. Tetap disiplin pakai Limit Pullback POI (jangan FOMO beli pucuk) dengan risk normal 1%.',
      scoreDeltaLong: isCoinCatalyst ? 8 : 5,
      scoreDeltaShort: isCoinCatalyst ? -8 : -4,
      futuresAdjustment: {
        blockLongWarning: false,
        slBufferMultiplier: 1.0,
        recommendedRiskCap: 1.0,
        maxLeverageCap: 10,
        preferLimitOnly: false,
        summaryTag: isCoinCatalyst
          ? `Katalis Positif ${asset}: +8 Konfluensi LONG · Risk Normal`
          : 'Makro Positif: +5 Konfluensi LONG · Risk Normal',
      },
      spotAdjustment: {
        holdAggressiveBuy: false,
        budgetMultiplier: 1.0,
        summaryTag: isCoinCatalyst
          ? `Katalis Positif ${asset} · Akumulasi Normal`
          : 'Makro Positif · Akumulasi Normal',
      },
      coinNews: coinNews.slice(0, 3),
      macroNews: macroNews.slice(0, 3),
      triggerHeadlines: triggerHeadlines.slice(0, 3),
      imminentMacroEvent,
      upcomingMacroEvent,
      imminentUnlockEvent,
    };
  }

  // 5) NEUTRAL (calm news environment — optionally mention <24h upcoming macro gently)
  return {
    regime: 'NEUTRAL',
    tone: upcomingMacroEvent ? 'warn' : 'neutral',
    badgeLabel: upcomingMacroEvent ? 'MAKRO <24 JAM' : 'NEWS TENANG',
    headline: upcomingMacroEvent
      ? `Berita ${asset} Tenang · Ingat Ada ${upcomingMacroEvent.title} ${formatUntilShort(upcomingMacroEvent.timestamp, nowMs)}`
      : `Tidak Ada Berita Kritis untuk ${asset} — Fokus Penuh pada Teknikal`,
    actionAdvice: upcomingMacroEvent
      ? `Belum ada berita mendadak untuk ${asset}, tetapi perhatikan jadwal ${upcomingMacroEvent.title} dalam 24 jam ke depan.`
      : 'Kondisi berita & jadwal makro sedang tenang. Anda dapat mengeksekusi setup teknikal dengan parameter risiko standar.',
    scoreDeltaLong: 0,
    scoreDeltaShort: 0,
    futuresAdjustment: {
      blockLongWarning: false,
      slBufferMultiplier: 1.0,
      recommendedRiskCap: 1.0,
      maxLeverageCap: 10,
      preferLimitOnly: false,
      summaryTag: upcomingMacroEvent
        ? `News Tenang · Pantau ${upcomingMacroEvent.title} <24j`
        : 'News Tenang · Parameter Teknikal Standar',
    },
    spotAdjustment: {
      holdAggressiveBuy: false,
      budgetMultiplier: 1.0,
      summaryTag: 'News Tenang · Strategi DCA Standar',
    },
    coinNews: coinNews.slice(0, 3),
    macroNews: macroNews.slice(0, 3),
    triggerHeadlines: triggerHeadlines.slice(0, 3),
    imminentMacroEvent,
    upcomingMacroEvent,
    imminentUnlockEvent,
  };
}
