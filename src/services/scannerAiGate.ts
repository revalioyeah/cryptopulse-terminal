import type {
  AiNewsConfig,
  AutoSignalConfig,
  AutoSignalLog,
  Coin,
  FuturesScanCandidateAudit,
  FuturesScanReport,
  ScannerAiSummary,
  SpotFunnelCandidate,
  SpotFunnelReport,
  SpotSetup,
  TradeSetup,
} from '../types';
import type { AiCopilotResponse, AiScreenerCandidate } from './adapters/aiCopilotAdapter';
import type { CryptoNewsItem } from './adapters/newsAdapter';
import { evaluateCoinNewsCondition } from './newsIntelligence';

export interface FuturesSignalItem {
  log: AutoSignalLog;
  setup: TradeSetup;
}

export interface SpotSignalItem {
  log: AutoSignalLog;
  spotSetup: SpotSetup;
}

/**
 * Checks whether Stage-2 AI Auto-Rank is enabled in scanner config AND has an active API key.
 */
export function isScannerAiReady(config: AutoSignalConfig, aiConfig: AiNewsConfig): boolean {
  if (config.aiAutoRank === false) return false;
  if (!aiConfig.enabled) return false;
  const activeKey = (aiConfig.apiKey || aiConfig.apiKeys?.[aiConfig.provider] || '').trim();
  return activeKey.length > 0;
}

function normalizeSymbolKey(raw: string): string {
  return raw
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
}

/**
 * Resolves an AI-returned pick symbol (e.g., "SOLUSDT", "SOL/USDT", or "SOL") against known candidates.
 */
function resolveMatchedSymbol(
  rawPickSymbol: string,
  candidates: Array<{ symbol: string; baseAsset: string }>,
): string | null {
  const norm = normalizeSymbolKey(rawPickSymbol);
  if (!norm) return null;

  const exact = candidates.find((c) => normalizeSymbolKey(c.symbol) === norm);
  if (exact) return exact.symbol;

  const byBase = candidates.find(
    (c) =>
      normalizeSymbolKey(c.baseAsset) === norm ||
      `${normalizeSymbolKey(c.baseAsset)}USDT` === norm,
  );
  return byBase ? byBase.symbol : null;
}

/**
 * Builds concise, news-enriched candidate rows for Stage-2 AI Futures validation.
 */
export function buildFuturesAiCandidates(
  report: FuturesScanReport,
  newsItems: CryptoNewsItem[],
  coinsMap: Record<string, Coin>,
  nowMs = Date.now(),
): AiScreenerCandidate[] {
  return report.audits
    .filter((a) => a.tier !== 'REJECTED')
    .slice(0, 12)
    .map((a) => {
      const coin = coinsMap[a.symbol] ?? {
        symbol: a.symbol,
        baseAsset: a.baseAsset,
        name: a.baseAsset,
      };
      const newsCond =
        newsItems.length > 0
          ? evaluateCoinNewsCondition({ coin, newsItems, nowMs })
          : null;
      const newsTag =
        newsCond && newsCond.regime !== 'NEUTRAL'
          ? ` | News ${newsCond.badgeLabel}`
          : '';
      const bounceTag = a.bounceBadge ? ` | ${a.bounceBadge}` : '';

      return {
        symbol: a.symbol,
        baseAsset: a.baseAsset,
        directionOrTier: `${a.direction} · Tier ${a.tier}`,
        score: a.confluenceScore,
        detail: `POI ${a.poiLabel ?? a.poiKind ?? 'N/A'}${bounceTag} | SL ${a.slPercent ?? 0}% | R:R 1:${a.rrToResistance.toFixed(1)} | BT ${a.backtestGrade} (OOS ${a.oosVerdict ?? 'N/A'}, PF ${a.profitFactor}) | HTF ${a.htfTrend} | BTC ${a.btcAligned ? 'Searah' : 'Lawan'}${a.whaleNote ? ` | ${a.whaleNote}` : ''}${newsTag}${a.regimeWarning ? ` | Warn: ${a.regimeWarning}` : ''}`,
      };
    });
}

/**
 * Builds concise, news-enriched candidate rows for Stage-2 AI Spot Funnel validation.
 */
export function buildSpotAiCandidates(
  report: SpotFunnelReport,
  newsItems: CryptoNewsItem[],
  coinsMap: Record<string, Coin>,
  nowMs = Date.now(),
): AiScreenerCandidate[] {
  return report.candidates
    .filter((c) => c.passedTrend || c.finalScore >= 60)
    .slice(0, 12)
    .map((c) => {
      const coin = coinsMap[c.symbol] ?? {
        symbol: c.symbol,
        baseAsset: c.baseAsset,
        name: c.name,
      };
      const newsCond =
        newsItems.length > 0
          ? evaluateCoinNewsCondition({ coin, newsItems, nowMs })
          : null;
      const newsTag =
        newsCond && newsCond.regime !== 'NEUTRAL'
          ? ` | News ${newsCond.badgeLabel}`
          : '';

      return {
        symbol: c.symbol,
        baseAsset: c.baseAsset,
        directionOrTier: `SPOT · ${c.tier ?? c.stageReached}`,
        score: c.finalScore,
        detail: `Sektor ${c.sector} | 7d ${c.change7d.toFixed(1)}% (RS ${c.rsVsBtc7d >= 0 ? '+' : ''}${c.rsVsBtc7d.toFixed(1)}%) | MCap/FDV ${(c.mcapFdvRatio * 100).toFixed(0)}% | 1D ${c.trend1d ?? '-'} / 4H ${c.trend4h ?? '-'}${c.whaleAccumulationUsd ? ` | Bandar +$${Math.round(c.whaleAccumulationUsd / 1000)}K` : ''}${newsTag}`,
      };
    });
}

const TIER_ORDER: Record<FuturesScanCandidateAudit['tier'], number> = {
  'A+': 0,
  A: 1,
  B: 2,
  REJECTED: 3,
};

/**
 * Applies Stage-2 AI ranking tags and optional Soft Gate to a Futures Pro scan output.
 */
export function applyAiRankingToFuturesScan(input: {
  report: FuturesScanReport;
  signals: FuturesSignalItem[];
  aiResult: AiCopilotResponse;
  aiGateEnabled: boolean;
}): {
  report: FuturesScanReport;
  signals: FuturesSignalItem[];
  gatedOutCount: number;
} {
  const { report, signals, aiResult, aiGateEnabled } = input;
  const rawPicks = (aiResult.picks ?? []).slice(0, 3);

  const pickMap = new Map<string, { rank: 1 | 2 | 3; label: string; reason: string }>();
  const normalizedPicks: ScannerAiSummary['picks'] = [];

  for (const p of rawPicks) {
    const matchedSymbol = resolveMatchedSymbol(p.symbol, report.audits);
    if (!matchedSymbol || pickMap.has(matchedSymbol)) continue;
    const rank = (pickMap.size + 1) as 1 | 2 | 3;
    pickMap.set(matchedSymbol, {
      rank,
      label: p.label,
      reason: p.reason,
    });
    normalizedPicks.push({
      symbol: matchedSymbol,
      label: p.label,
      reason: p.reason,
    });
    if (pickMap.size >= 3) break;
  }

  const taggedAudits = report.audits.map((a) => {
    const pick = pickMap.get(a.symbol);
    if (!pick) return a;
    return {
      ...a,
      aiTopPickRank: pick.rank,
      aiNote: pick.reason,
    };
  });

  // Float AI Top Picks to the top within each tier while preserving tier & score order
  taggedAudits.sort((a, b) => {
    const tierDiff = TIER_ORDER[a.tier] - TIER_ORDER[b.tier];
    if (tierDiff !== 0) return tierDiff;
    const rankA = a.aiTopPickRank ?? 99;
    const rankB = b.aiTopPickRank ?? 99;
    if (rankA !== rankB) return rankA - rankB;
    return b.confluenceScore - a.confluenceScore;
  });

  const taggedSignals: FuturesSignalItem[] = signals.map((item) => {
    const pick = pickMap.get(item.log.symbol);
    if (!pick) return item;
    const trimmedReason = pick.reason.slice(0, 140);
    return {
      log: {
        ...item.log,
        aiTopPick: true,
        aiTopPickRank: pick.rank,
        aiReason: trimmedReason,
      },
      setup: {
        ...item.setup,
        notes: item.setup.notes
          ? `${item.setup.notes} · ✨ AI #${pick.rank}: ${trimmedReason}`
          : `✨ AI #${pick.rank}: ${trimmedReason}`,
      },
    };
  });

  // Sort signals so AI Top Picks appear first in Telegram digest & logs
  taggedSignals.sort((a, b) => {
    const rankA = a.log.aiTopPickRank ?? 99;
    const rankB = b.log.aiTopPickRank ?? 99;
    if (rankA !== rankB) return rankA - rankB;
    return (b.log.confluenceScore ?? 0) - (a.log.confluenceScore ?? 0);
  });

  // Soft Gate: only filter outgoing signals if AI returned at least 1 valid pick
  let finalSignals = taggedSignals;
  let gatedOutCount = 0;
  if (aiGateEnabled && pickMap.size > 0) {
    finalSignals = taggedSignals.filter((item) => Boolean(item.log.aiTopPick));
    gatedOutCount = taggedSignals.length - finalSignals.length;
  }

  const aiSummary: ScannerAiSummary = {
    providerLabel: aiResult.providerLabel,
    headline: aiResult.headline,
    actionPlan: aiResult.actionPlan,
    picks: normalizedPicks,
    gatedOutCount: gatedOutCount > 0 ? gatedOutCount : undefined,
    generatedAt: aiResult.generatedAt,
  };

  return {
    report: {
      ...report,
      audits: taggedAudits,
      aiSummary,
    },
    signals: finalSignals,
    gatedOutCount,
  };
}

const SPOT_STAGE_ORDER: Record<SpotFunnelCandidate['stageReached'], number> = {
  WATCHLIST_READY: 0,
  FAILED_TREND: 1,
  FAILED_TOKENOMICS: 2,
  FAILED_OUTPERFORMANCE: 3,
};

/**
 * Applies Stage-2 AI ranking tags and optional Soft Gate to a Spot 100 Funnel scan output.
 */
export function applyAiRankingToSpotScan(input: {
  report: SpotFunnelReport;
  signals: SpotSignalItem[];
  aiResult: AiCopilotResponse;
  aiGateEnabled: boolean;
}): {
  report: SpotFunnelReport;
  signals: SpotSignalItem[];
  gatedOutCount: number;
} {
  const { report, signals, aiResult, aiGateEnabled } = input;
  const rawPicks = (aiResult.picks ?? []).slice(0, 3);

  const pickMap = new Map<string, { rank: 1 | 2 | 3; label: string; reason: string }>();
  const normalizedPicks: ScannerAiSummary['picks'] = [];

  for (const p of rawPicks) {
    const matchedSymbol = resolveMatchedSymbol(p.symbol, report.candidates);
    if (!matchedSymbol || pickMap.has(matchedSymbol)) continue;
    const rank = (pickMap.size + 1) as 1 | 2 | 3;
    pickMap.set(matchedSymbol, {
      rank,
      label: p.label,
      reason: p.reason,
    });
    normalizedPicks.push({
      symbol: matchedSymbol,
      label: p.label,
      reason: p.reason,
    });
    if (pickMap.size >= 3) break;
  }

  const taggedCandidates = report.candidates.map((c) => {
    const pick = pickMap.get(c.symbol);
    if (!pick) return c;
    return {
      ...c,
      aiTopPickRank: pick.rank,
      aiNote: pick.reason,
    };
  });

  taggedCandidates.sort((a, b) => {
    const stageDiff = SPOT_STAGE_ORDER[a.stageReached] - SPOT_STAGE_ORDER[b.stageReached];
    if (stageDiff !== 0) return stageDiff;
    const rankA = a.aiTopPickRank ?? 99;
    const rankB = b.aiTopPickRank ?? 99;
    if (rankA !== rankB) return rankA - rankB;
    return b.finalScore - a.finalScore;
  });

  const taggedSignals: SpotSignalItem[] = signals.map((item) => {
    const pick = pickMap.get(item.log.symbol);
    if (!pick) return item;
    const trimmedReason = pick.reason.slice(0, 140);
    return {
      log: {
        ...item.log,
        aiTopPick: true,
        aiTopPickRank: pick.rank,
        aiReason: trimmedReason,
      },
      spotSetup: {
        ...item.spotSetup,
        notes: item.spotSetup.notes
          ? `${item.spotSetup.notes} · ✨ AI #${pick.rank}: ${trimmedReason}`
          : `✨ AI #${pick.rank}: ${trimmedReason}`,
      },
    };
  });

  taggedSignals.sort((a, b) => {
    const rankA = a.log.aiTopPickRank ?? 99;
    const rankB = b.log.aiTopPickRank ?? 99;
    if (rankA !== rankB) return rankA - rankB;
    return b.spotSetup.qualityScore - a.spotSetup.qualityScore;
  });

  let finalSignals = taggedSignals;
  let gatedOutCount = 0;
  if (aiGateEnabled && pickMap.size > 0) {
    finalSignals = taggedSignals.filter((item) => Boolean(item.log.aiTopPick));
    gatedOutCount = taggedSignals.length - finalSignals.length;
  }

  const aiSummary: ScannerAiSummary = {
    providerLabel: aiResult.providerLabel,
    headline: aiResult.headline,
    actionPlan: aiResult.actionPlan,
    picks: normalizedPicks,
    gatedOutCount: gatedOutCount > 0 ? gatedOutCount : undefined,
    generatedAt: aiResult.generatedAt,
  };

  return {
    report: {
      ...report,
      candidates: taggedCandidates,
      aiSummary,
    },
    signals: finalSignals,
    gatedOutCount,
  };
}
