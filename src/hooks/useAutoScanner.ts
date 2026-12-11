import { useCallback, useEffect } from 'react';
import type { AutoSignalLog, SpotFunnelCandidate, SpotSetup } from '../types';
import { runAiScreenerRanking } from '../services/adapters/aiCopilotAdapter';
import { fetchBinanceKlines } from '../services/adapters/binanceAdapter';
import { type CryptoNewsItem, fetchLiveCryptoNews } from '../services/adapters/newsAdapter';
import { sendTelegramHtmlMessage } from '../services/adapters/telegramAdapter';
import { detectSupportResistance } from '../services/indicators';
import {
  applyAiRankingToFuturesScan,
  applyAiRankingToSpotScan,
  buildFuturesAiCandidates,
  buildSpotAiCandidates,
  isScannerAiReady,
} from '../services/scannerAiGate';
import { runFuturesProScan, runSpot100FunnelScan } from '../services/scannerEngine';
import { computeSpotPortfolioAllocation, generateSpotDcaPlan } from '../services/spotScoring';
import { useAppStore } from '../store/useAppStore';
import { usePortfolioStore } from '../store/usePortfolioStore';
import { useSettingsStore } from '../store/useSettingsStore';
import { useTradingStore } from '../store/useTradingStore';
import { generateId } from '../utils/format';
import { buildSignalDedupeKey, getDuplicateBlockReason } from '../utils/telegramDedupe';
import {
  formatAutoScannerDigestTelegram,
  formatAutoScannerTelegram,
} from '../utils/telegramFormatters';

let scanInFlight = false;

/**
 * Shared singleton scanner execution runner (safe across tabs & manual clicks).
 */
export async function executeScannerCycle(manual = false): Promise<void> {
  if (scanInFlight) return;
  scanInFlight = true;

  const setRuntime = useAppStore.getState().setScannerRuntime;
  setRuntime({
    scannerRunning: true,
    scannerProgressText: 'Memulai pemindaian...',
    scannerProgressPct: 5,
  });

  try {
    const appState = useAppStore.getState();
    const tradingState = useTradingStore.getState();
    const settingsState = useSettingsStore.getState();
    const config = tradingState.scannerConfig;
    const now = Date.now();

    const shouldAutoSend =
      (config.autoSendTelegram ||
        (settingsState.telegramConfig.enabled && settingsState.telegramConfig.autoSendScanner)) &&
      Boolean(settingsState.telegramConfig.botToken && settingsState.telegramConfig.chatId);

    const onProgress = (label: string, pct: number) => {
      useAppStore.getState().setScannerRuntime({
        scannerProgressText: label,
        scannerProgressPct: pct,
      });
    };

    const runFutures = config.mode === 'FUTURES' || config.mode === 'BOTH';
    const runSpot = config.mode === 'SPOT_DCA' || config.mode === 'BOTH';
    const aiReady = isScannerAiReady(config, settingsState.aiNewsConfig);
    let cachedCycleNews: CryptoNewsItem[] | null = null;
    const loadCycleNewsOnce = async (): Promise<CryptoNewsItem[]> => {
      if (cachedCycleNews !== null) return cachedCycleNews;
      try {
        cachedCycleNews = await fetchLiveCryptoNews(false);
      } catch {
        cachedCycleNews = [];
      }
      return cachedCycleNews;
    };

    let futuresSignalsCount = 0;
    let futuresEvaluated = 0;
    let futuresTierAPlus = 0;
    let futuresTierA = 0;
    let futuresTierB = 0;
    let futuresAiPicksCount = 0;
    let spotSignalsCount = 0;
    let spotWatchlistReady = 0;
    let spotAiPicksCount = 0;
    let aiGatedOutTotal = 0;
    let skippedDuplicateCount = 0;
    const digestLogsToSend: AutoSignalLog[] = [];

    if (runFutures) {
      const scanRes = await runFuturesProScan(
        appState.coins,
        appState.coinsMap,
        tradingState.watchlist,
        tradingState.scannerCooldowns,
        config,
        (label, pct) => {
          const scaled = aiReady ? Math.round(pct * 0.88) : pct;
          onProgress(
            runSpot ? `[Futures] ${label}` : label,
            runSpot ? Math.round(scaled * 0.5) : scaled,
          );
        },
      );

      let report = scanRes.report;
      let signals = scanRes.signals;

      // Stage 2: Optional AI Auto-Rank + Live News + Soft Gate (max 1 AI call per Futures scan)
      if (aiReady && report.audits.some((a) => a.tier !== 'REJECTED')) {
        onProgress(
          runSpot
            ? '[Futures] ✨ AI memvalidasi kandidat + berita & memilih Top 3...'
            : '✨ AI memvalidasi kandidat + berita & memilih Top 3...',
          runSpot ? 46 : 92,
        );
        const newsItems = await loadCycleNewsOnce();
        const aiCandidates = buildFuturesAiCandidates(report, newsItems, appState.coinsMap, now);
        if (aiCandidates.length > 0) {
          const aiRes = await runAiScreenerRanking({
            config: settingsState.aiNewsConfig,
            scopeLabel: `Futures Pro Scanner (${report.timeframe.toUpperCase()} · ${report.sensitivity})`,
            btcContext: `BTC HTF ${report.btcHtfTrend}`,
            candidates: aiCandidates,
            forceRefresh: manual,
          });
          if (aiRes.ok) {
            const ranked = applyAiRankingToFuturesScan({
              report,
              signals,
              aiResult: aiRes.result,
              aiGateEnabled: Boolean(config.aiGateEnabled),
            });
            report = ranked.report;
            signals = ranked.signals;
            futuresAiPicksCount = report.aiSummary?.picks.length ?? 0;
            aiGatedOutTotal += ranked.gatedOutCount;
          } else if (manual) {
            appState.pushToast(
              'AI Auto-Rank Dilewati (Fallback Engine)',
              `${aiRes.error} — Sinyal matematis tetap digunakan.`,
              'warning',
            );
          }
        }
      }

      futuresEvaluated = report.evaluatedCount;
      futuresTierAPlus = report.tierAPlusCount;
      futuresTierA = report.tierACount;
      futuresTierB = report.tierBCount;
      const minFutCdSec = Math.max(3600, config.cooldownSeconds);

      for (const item of signals) {
        const { log, setup } = item;
        const freshState = useTradingStore.getState();
        const blockReason = getDuplicateBlockReason(log, {
          cooldowns: freshState.scannerCooldowns,
          futuresSetups: freshState.futuresSetups,
          spotSetups: freshState.spotSetups,
          scannerLogs: freshState.scannerLogs,
          minCooldownSeconds: minFutCdSec,
          closedCooloffHours: 24,
          nowMs: now,
        });

        if (blockReason) {
          skippedDuplicateCount += 1;
          continue;
        }

        futuresSignalsCount += 1;
        if (config.autoSaveJournal) {
          useTradingStore.getState().addFuturesSetup(setup);
          log.savedToJournal = true;
        }
        if (shouldAutoSend) {
          digestLogsToSend.push(log);
        }
        useTradingStore.getState().setSymbolCooldown(log.symbol, now);
        useTradingStore.getState().setSymbolCooldown(buildSignalDedupeKey(log), now);
        useTradingStore.getState().addScannerLog(log);
      }

      setRuntime({
        lastScanAt: now,
        lastFuturesReport: report,
      });
    }

    if (runSpot) {
      // Build dedicated Spot cooldown map so Futures cooldowns never block Spot DCA signals
      const rawCooldowns = useTradingStore.getState().scannerCooldowns;
      const spotCooldowns: Record<string, number> = {};
      for (const [k, ts] of Object.entries(rawCooldowns)) {
        if (k.startsWith('SPOT:')) {
          spotCooldowns[k.slice(5)] = ts;
        }
      }

      const spotRes = await runSpot100FunnelScan(
        appState.coins,
        appState.coinsMap,
        spotCooldowns,
        config,
        manual,
        (label, pct) => {
          const scaled = aiReady ? Math.round(pct * 0.88) : pct;
          onProgress(
            runFutures ? `[Spot 100] ${label}` : label,
            runFutures ? 50 + Math.round(scaled * 0.5) : scaled,
          );
        },
      );

      let report = spotRes.report;
      let signals = spotRes.signals;

      // Stage 2: Optional AI Auto-Rank + Live News + Soft Gate (max 1 AI call per Spot scan)
      if (aiReady && report.candidates.some((c) => c.passedTrend || c.finalScore >= 60)) {
        onProgress(
          runFutures
            ? '[Spot 100] ✨ AI memvalidasi kandidat + berita & memilih Top 3...'
            : '✨ AI memvalidasi kandidat Spot + berita & memilih Top 3...',
          94,
        );
        const newsItems = await loadCycleNewsOnce();
        const aiCandidates = buildSpotAiCandidates(report, newsItems, appState.coinsMap, now);
        if (aiCandidates.length > 0) {
          const aiRes = await runAiScreenerRanking({
            config: settingsState.aiNewsConfig,
            scopeLabel: 'Spot 100 Coin Funnel',
            btcContext: `BTC 7d ${report.btcBench7d.toFixed(1)}% / 30d ${report.btcBench30d.toFixed(1)}%`,
            candidates: aiCandidates,
            forceRefresh: manual,
          });
          if (aiRes.ok) {
            const ranked = applyAiRankingToSpotScan({
              report,
              signals,
              aiResult: aiRes.result,
              aiGateEnabled: Boolean(config.aiGateEnabled),
            });
            report = ranked.report;
            signals = ranked.signals;
            spotAiPicksCount = report.aiSummary?.picks.length ?? 0;
            aiGatedOutTotal += ranked.gatedOutCount;
          } else if (manual && !runFutures) {
            appState.pushToast(
              'AI Auto-Rank Spot Dilewati (Fallback Engine)',
              `${aiRes.error} — Hasil Funnel tetap digunakan.`,
              'warning',
            );
          }
        }
      }

      spotWatchlistReady = report.watchlistReady;

      if (config.autoAddWatchlist) {
        const readySymbols = report.candidates
          .filter((c) => c.stageReached === 'WATCHLIST_READY')
          .map((c) => c.symbol);
        if (readySymbols.length > 0) {
          useTradingStore.getState().addToWatchlistBatch(readySymbols);
        }
      }

      const minSpotCdSec = Math.max(14_400, config.cooldownSeconds);
      const portfolioState = usePortfolioStore.getState();
      for (const item of signals) {
        const { log, spotSetup } = item;
        const freshState = useTradingStore.getState();
        const blockReason = getDuplicateBlockReason(log, {
          cooldowns: freshState.scannerCooldowns,
          futuresSetups: freshState.futuresSetups,
          spotSetups: freshState.spotSetups,
          scannerLogs: freshState.scannerLogs,
          minCooldownSeconds: minSpotCdSec,
          closedCooloffHours: 24,
          nowMs: now,
        });

        if (blockReason) {
          skippedDuplicateCount += 1;
          continue;
        }

        const coinInfo = appState.coinsMap[log.symbol];
        if (coinInfo) {
          const allocRec = computeSpotPortfolioAllocation({
            coin: coinInfo,
            qualityScore: spotSetup.qualityScore,
            tier: spotSetup.tier,
            mcapFdvRatio:
              log.mcapFdvPercent !== undefined ? log.mcapFdvPercent / 100 : undefined,
            holdings: portfolioState.holdings,
            usdtBalance: portfolioState.usdtBalance,
            coinsMap: appState.coinsMap,
          });
          const pctVal =
            allocRec.recommendedNewPercent > 0
              ? allocRec.recommendedNewPercent
              : allocRec.targetTotalPercent;
          log.recommendedAllocNote =
            allocRec.recommendedBudgetUsdt >= 20
              ? `Saran ${pctVal}% Porto ($${allocRec.recommendedBudgetUsdt})`
              : `Saran ${pctVal}% Porto`;
        }

        spotSignalsCount += 1;
        if (config.autoSaveJournal) {
          useTradingStore.getState().addSpotSetup(spotSetup);
          log.savedToJournal = true;
        }
        if (shouldAutoSend) {
          digestLogsToSend.push(log);
        }
        useTradingStore.getState().setSymbolCooldown(`SPOT:${log.symbol}`, now);
        useTradingStore.getState().setSymbolCooldown(buildSignalDedupeKey(log), now);
        useTradingStore.getState().addScannerLog(log);
      }

      setRuntime({
        lastScanAt: now,
        lastSpotFunnelReport: report,
      });
    }

    // Send at most 1 clean bundled Telegram message per scan cycle (never multi-ping spam!)
    if (shouldAutoSend && digestLogsToSend.length > 0) {
      const res = await sendTelegramHtmlMessage(
        settingsState.telegramConfig,
        formatAutoScannerDigestTelegram(digestLogsToSend),
      );
      if (res.ok) {
        for (const sentLog of digestLogsToSend) {
          useTradingStore.getState().markScannerLogTelegramSent(sentLog.id);
        }
      } else {
        appState.pushToast('Auto-Kirim Telegram Gagal', res.message, 'error');
      }
    }

    if (skippedDuplicateCount > 0 && manual && digestLogsToSend.length === 0) {
      appState.pushToast(
        'Anti-Spam Aktif',
        `${skippedDuplicateCount} sinyal dilewati karena sudah ada di Jurnal (Aktif/baru TP) atau sudah pernah terkirim ke Telegram.`,
        'info',
      );
    }

    const aiSuffix =
      futuresAiPicksCount + spotAiPicksCount > 0
        ? ` · ✨ AI Top ${futuresAiPicksCount + spotAiPicksCount}${aiGatedOutTotal > 0 ? ` (${aiGatedOutTotal} ditahan AI Gate)` : ''}`
        : '';

    if (runFutures && runSpot) {
      if (manual || futuresSignalsCount > 0 || spotSignalsCount > 0) {
        appState.pushToast(
          `Scan Futures + Spot Selesai`,
          `Futures: ${futuresTierAPlus} A+ · ${futuresTierA} A · ${futuresTierB} Watch B (dari ${futuresEvaluated}) · Spot: ${spotWatchlistReady} layak Watchlist${aiSuffix}.`,
          futuresSignalsCount > 0 || spotSignalsCount > 0 ? 'success' : 'info',
        );
      }
    } else if (runFutures) {
      if (futuresSignalsCount > 0) {
        appState.pushToast(
          `Scanner Pro Futures: ${futuresTierAPlus} Tier A+ · ${futuresTierA} Tier A`,
          `${futuresSignalsCount} sinyal eksekusi baru (+${futuresTierB} Watchlist B) dari ${futuresEvaluated} pair di TF ${config.timeframe.toUpperCase()}${aiSuffix}.`,
          'success',
        );
      } else if (manual) {
        appState.pushToast(
          futuresTierB > 0
            ? `Scan Selesai — ${futuresTierB} Koin di Watchlist B`
            : 'Scan Selesai — Belum Ada Setup Tier A/A+',
          `Diperiksa ${futuresEvaluated} pair (${config.sensitivity ?? 'BALANCED'} · ${config.timeframe.toUpperCase()}). ${futuresTierB > 0 ? `${futuresTierB} koin mendekati POI di Watchlist B.` : 'Coba ubah sensitivitas atau arah scan.'}${aiSuffix}`,
          'info',
        );
      }
    } else if (runSpot && (manual || spotWatchlistReady > 0)) {
      appState.pushToast(
        `Spot Funnel 100 Coin: ${spotWatchlistReady} Layak Watchlist`,
        `${spotWatchlistReady} koin lolos 4 tahap (Outperformance → Tokenomic → Trend 1D/4H → Watchlist)${aiSuffix}.`,
        spotWatchlistReady > 0 ? 'success' : 'info',
      );
    }
  } finally {
    scanInFlight = false;
    useAppStore.getState().setScannerRuntime({
      scannerRunning: false,
      scannerProgressText: '',
      scannerProgressPct: 0,
    });
  }
}

/**
 * Mounted ONCE globally in App.tsx so Auto-Scan continues running seamlessly
 * even when the user switches away from the Screener tab.
 */
export function useGlobalAutoScanner(): void {
  const enabled = useTradingStore((s) => s.scannerConfig.enabled);
  const intervalSeconds = useTradingStore((s) => s.scannerConfig.intervalSeconds);

  useEffect(() => {
    if (!enabled) return;
    const intervalMs = Math.max(30, intervalSeconds) * 1000;
    const timer = window.setInterval(() => {
      void executeScannerCycle(false);
    }, intervalMs);

    return () => window.clearInterval(timer);
  }, [enabled, intervalSeconds]);
}

/**
 * UI hook consumed by AutoSignalBotPanel & SpotFunnelPanel.
 */
export function useAutoScanner() {
  const scannerConfig = useTradingStore((s) => s.scannerConfig);
  const scannerLogs = useTradingStore((s) => s.scannerLogs);
  const updateScannerConfig = useTradingStore((s) => s.updateScannerConfig);

  const isScanning = useAppStore((s) => s.scannerRunning);
  const progressText = useAppStore((s) => s.scannerProgressText);
  const progressPct = useAppStore((s) => s.scannerProgressPct);
  const lastScanAt = useAppStore((s) => s.lastScanAt);
  const lastFuturesReport = useAppStore((s) => s.lastFuturesReport);
  const lastSpotFunnelReport = useAppStore((s) => s.lastSpotFunnelReport);

  const scanNow = useCallback(async (manual = true) => {
    await executeScannerCycle(manual);
  }, []);

  const resendSignalToTelegram = useCallback(async (log: AutoSignalLog) => {
    const { telegramConfig } = useSettingsStore.getState();
    const { pushToast, openSettingsModal } = useAppStore.getState();

    if (!telegramConfig.botToken || !telegramConfig.chatId) {
      pushToast(
        'Telegram Belum Dikonfigurasi',
        'Isi Bot Token & Chat ID di Settings & Backup untuk mengirim sinyal.',
        'warning',
      );
      openSettingsModal();
      return;
    }

    const res = await sendTelegramHtmlMessage(telegramConfig, formatAutoScannerTelegram(log));
    if (res.ok) {
      useTradingStore.getState().markScannerLogTelegramSent(log.id);
      pushToast(
        'Sinyal Terkirim ke Telegram',
        `${log.symbol} (${log.direction}) berhasil diteruskan.`,
        'success',
      );
    } else {
      pushToast('Gagal Kirim Telegram', res.message, 'error');
    }
  }, []);

  const saveSpotCandidateToJournal = useCallback(async (cand: SpotFunnelCandidate) => {
    const { scannerConfig: cfg, addSpotSetup } = useTradingStore.getState();
    const { pushToast } = useAppStore.getState();
    const { candles } = await fetchBinanceKlines(cand.symbol, '1d', 160, cand.price);
    const { supports } = detectSupportResistance(candles);
    const plan = generateSpotDcaPlan(cand.price, cfg.defaultSpotBudget, supports);
    const now = Date.now();

    const setup: SpotSetup = {
      id: generateId('spot'),
      symbol: cand.symbol,
      baseAsset: cand.baseAsset,
      budgetUsdt: cfg.defaultSpotBudget,
      qualityScore: cand.finalScore,
      tier: cand.tier ?? 'Growth',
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
      notes: `Spot Funnel 100→Watchlist: ${cand.highlights.join(' | ')}`,
      status: 'Waiting',
      source: 'AutoBot',
      createdAt: now,
      updatedAt: now,
    };

    addSpotSetup(setup);
    pushToast(
      `Setup DCA ${cand.baseAsset} Disimpan`,
      `3-Layer DCA (Avg ${plan.projectedAvgEntry.toPrecision(5)}) tersimpan di Tab Setup & Risk.`,
      'success',
    );
  }, []);

  return {
    scannerConfig,
    scannerLogs,
    isScanning,
    progressText,
    progressPct,
    lastScanAt,
    lastFuturesReport,
    lastSpotFunnelReport,
    updateScannerConfig,
    scanNow,
    resendSignalToTelegram,
    saveSpotCandidateToJournal,
  };
}
