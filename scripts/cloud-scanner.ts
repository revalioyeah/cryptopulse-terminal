import { appendFileSync } from 'node:fs';
import { fetchBinanceTickers24h } from '../src/services/adapters/binanceAdapter';
import { getMacroAndUnlockEvents } from '../src/services/adapters/calendarAdapter';
import {
  computeHyperliquidConsensus,
  fetchHyperliquidWhaleSnapshots,
} from '../src/services/adapters/hyperliquidWhaleAdapter';
import { fetchStablecoinLiquidity } from '../src/services/adapters/macroLiquidityAdapter';
import { fetchOnChainSpotWhaleAccumulations } from '../src/services/adapters/onChainSpotWhaleAdapter';
import { sendTelegramHtmlMessage } from '../src/services/adapters/telegramAdapter';
import { runFuturesProScan, runSpot100FunnelScan } from '../src/services/scannerEngine';
import { computeSpotPortfolioAllocation } from '../src/services/spotScoring';
import { buildHlPositionsCache, detectWhaleSetupMoves } from '../src/services/whaleSetupGuard';
import type {
  AutoSignalConfig,
  AutoSignalLog,
  AutoSignalMode,
  Coin,
  FuturesScanReport,
  HlCachedPosition,
  PriceAlert,
  SpotFunnelReport,
  SpotHolding,
  SpotSetup,
  TrackedWhaleWallet,
  TradeSetup,
} from '../src/types';
import { formatCompactUsd, formatPrice } from '../src/utils/format';
import {
  buildSignalDedupeKey,
  buildWhaleCoinDedupeKey,
  getDuplicateBlockReason,
} from '../src/utils/telegramDedupe';
import {
  formatAutoScannerDigestTelegram,
  formatGeneralHlWhaleMovesTelegram,
  formatPriceAlertTelegram,
  formatSpotWhaleAccumulationTelegram,
  formatWhaleSetupGuardTelegram,
} from '../src/utils/telegramFormatters';

const GIST_API_BASE = 'https://api.github.com/gists';
const GIST_FILENAME = 'cryptopulse-sync.json';

interface GistStateFile {
  app: 'CryptoPulse Terminal';
  schemaVersion: 1;
  exportedAt: number;
  trading: {
    watchlist: string[];
    futuresSetups: TradeSetup[];
    spotSetups: SpotSetup[];
    maxDailySlHits: number;
    scannerConfig: Partial<AutoSignalConfig>;
    scannerLogs: Array<Record<string, unknown>>;
    scannerCooldowns: Record<string, number>;
    trackedWhaleWallets?: TrackedWhaleWallet[];
    hlWhalePositionsCache?: Record<string, HlCachedPosition>;
  };
  portfolio: Record<string, unknown> & { holdings?: SpotHolding[] };
  settings: {
    priceAlerts: PriceAlert[];
    telegramConfig: {
      botToken: string;
      chatId: string;
      enabled: boolean;
      autoSendFutures: boolean;
      autoSendSpot: boolean;
      autoSendScanner: boolean;
      autoSendAlerts: boolean;
    };
  };
}

interface GitHubGistRaw {
  id?: string;
  updated_at?: string;
  files?: Record<string, { content?: string; truncated?: boolean; raw_url?: string }>;
}

const DEFAULT_CLOUD_SCANNER_CONFIG: AutoSignalConfig = {
  enabled: true,
  intervalSeconds: 1800,
  mode: 'BOTH',
  rule: 'HIGH_CONVICTION',
  sensitivity: 'BALANCED',
  timeframe: '4h',
  directionFilter: 'BOTH',
  universeScope: 'TOP_100',
  minVolume24hUsd: 10_000_000,
  minBacktestGrade: 'B+',
  minProfitFactor: 1.05,
  minConfluenceScore: 65,
  requireBtcAlignment: true,
  defaultLeverage: 5,
  minSpotScore: 68,
  minMcapFdvRatio: 0.55,
  autoAddWatchlist: false,
  cooldownSeconds: 21_600, // 6 hours anti-spam default for Futures 24/7 cloud runs
  autoSendTelegram: true,
  autoSaveJournal: false,
  defaultFuturesEquity: 5000,
  defaultRiskPercent: 1.0,
  defaultSpotBudget: 1000,
};

function resolveCloudScanMode(raw?: string): AutoSignalMode {
  const normalized = raw?.trim().toUpperCase();
  if (normalized === 'FUTURES' || normalized === 'SPOT_DCA' || normalized === 'BOTH') {
    return normalized;
  }
  return 'BOTH';
}

async function loadCloudGist(
  gistToken: string,
  explicitGistId?: string,
): Promise<{ gistId: string; state: GistStateFile } | null> {
  const token = gistToken.trim();
  if (!token) return null;

  let gistId = explicitGistId?.trim() || '';

  // Auto-discover CryptoPulse Private Gist if Gist ID not explicitly provided
  if (!gistId) {
    const listRes = await fetch(`${GIST_API_BASE}?per_page=100&_t=${Date.now()}`, {
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${token}`,
      },
    });
    if (!listRes.ok) {
      console.warn(`[CloudScanner] Gagal daftar Gist (HTTP ${listRes.status})`);
      return null;
    }
    const list = (await listRes.json()) as GitHubGistRaw[];
    const match = list
      .filter((g) => Boolean(g.id && g.files && g.files[GIST_FILENAME]))
      .sort((a, b) => (Date.parse(b.updated_at ?? '') || 0) - (Date.parse(a.updated_at ?? '') || 0))[0];
    if (!match?.id) {
      console.warn(`[CloudScanner] File ${GIST_FILENAME} belum ditemukan di Gist akun ini.`);
      return null;
    }
    gistId = match.id;
  }

  const res = await fetch(`${GIST_API_BASE}/${encodeURIComponent(gistId)}?_t=${Date.now()}`, {
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
    },
  });
  if (!res.ok) {
    console.warn(`[CloudScanner] Gagal membaca Gist ${gistId} (HTTP ${res.status})`);
    return null;
  }

  const data = (await res.json()) as GitHubGistRaw;
  const file = data.files?.[GIST_FILENAME];
  if (!file) return null;

  let raw = file.content ?? '';
  if (file.truncated && file.raw_url) {
    const rawRes = await fetch(file.raw_url);
    if (rawRes.ok) raw = await rawRes.text();
  }

  const parsed = JSON.parse(raw) as Partial<GistStateFile>;
  if (parsed.app !== 'CryptoPulse Terminal' || !parsed.trading || !parsed.settings) {
    console.warn('[CloudScanner] Format Gist bukan backup CryptoPulse v1.');
    return null;
  }

  return { gistId, state: parsed as GistStateFile };
}

async function saveCloudGist(
  gistToken: string,
  gistId: string,
  state: GistStateFile,
): Promise<boolean> {
  const res = await fetch(`${GIST_API_BASE}/${encodeURIComponent(gistId)}`, {
    method: 'PATCH',
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${gistToken.trim()}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      files: {
        [GIST_FILENAME]: {
          content: JSON.stringify({ ...state, exportedAt: Date.now() }, null, 2),
        },
      },
    }),
  });
  return res.ok;
}

function writeStepSummary(markdown: string): void {
  const summaryPath = process.env.GITHUB_STEP_SUMMARY;
  if (!summaryPath) return;
  try {
    appendFileSync(summaryPath, `${markdown}\n`, 'utf8');
  } catch {
    // Ignore outside Actions
  }
}

export async function main(): Promise<void> {
  const startedAt = Date.now();
  const dryRun = process.env.DRY_RUN === 'true';
  const forceSummary = process.env.FORCE_SUMMARY === 'true';
  const effectiveMode = resolveCloudScanMode(process.env.SCAN_MODE);
  const syncGistToken = process.env.SYNC_GIST_TOKEN?.trim() || '';
  const syncGistIdEnv = process.env.SYNC_GIST_ID?.trim() || '';

  console.log('=== CryptoPulse Terminal — 24/7 Cloud Auto-Scanner (30m Cron) ===');
  console.log(
    `UTC Time: ${new Date().toISOString()} | Mode: ${effectiveMode} | DryRun: ${dryRun} | ForceSummary: ${forceSummary}`,
  );

  // 1) Load live Binance Spot + Verified Binance Futures Perpetual list
  const tickerRes = await fetchBinanceTickers24h();
  if (tickerRes.isFallback || tickerRes.coins.length === 0) {
    console.error('[CloudScanner] Gagal mengambil data Binance live — membatalkan scan agar tidak mengirim sinyal palsu.');
    process.exitCode = 1;
    return;
  }

  const coins = tickerRes.coins;
  const coinsMap: Record<string, Coin> = Object.fromEntries(coins.map((c) => [c.symbol, c]));
  const futuresCount = coins.filter((c) => c.hasFutures).length;
  console.log(`[Market] Loaded ${coins.length} Binance Spot pairs (${futuresCount} verified Futures Perpetuals).`);

  // 2) Load user's Private GitHub Gist state if SYNC_GIST_TOKEN is configured
  const cloudGist = syncGistToken ? await loadCloudGist(syncGistToken, syncGistIdEnv) : null;
  if (cloudGist) {
    console.log(`[Gist] Terhubung ke Private Gist ${cloudGist.gistId.slice(0, 8)}...`);
  } else {
    console.log('[Gist] Tidak terhubung (mode standalone menggunakan GitHub Secrets).');
  }

  // Resolve Telegram credentials (automatically skip invalid bot self-ID and fallback to verified Private Gist chatId!)
  const botToken =
    process.env.TELEGRAM_BOT_TOKEN?.trim() ||
    cloudGist?.state.settings.telegramConfig?.botToken?.trim() ||
    '';
  const botSelfId = botToken.split(':')[0]?.trim() || '';
  const envChatId = process.env.TELEGRAM_CHAT_ID?.trim() || '';
  const gistChatId = cloudGist?.state.settings.telegramConfig?.chatId?.trim() || '';
  const envChatValid = Boolean(envChatId && envChatId !== botSelfId && !/^@.+bot$/i.test(envChatId));
  const gistChatValid = Boolean(gistChatId && gistChatId !== botSelfId && !/^@.+bot$/i.test(gistChatId));
  const chatId = envChatValid ? envChatId : gistChatValid ? gistChatId : envChatId || gistChatId;
  const telegramReady = Boolean(botToken && chatId && chatId !== botSelfId);

  if (!envChatValid && gistChatValid) {
    console.log(
      '[Telegram] Secret TELEGRAM_CHAT_ID terdeteksi berisi ID Bot sendiri — otomatis memakai Chat ID valid dari Private Gist!',
    );
  }

  if (!telegramReady && !dryRun) {
    console.warn(
      '[Telegram] TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID belum diset di GitHub Secrets maupun di Private Gist. Scan tetap berjalan (log only).',
    );
  }

  let gistDirty = false;
  let alertsTriggeredCount = 0;

  // 3) Evaluate Active Price Alerts from Private Gist against live Binance prices
  if (cloudGist && Array.isArray(cloudGist.state.settings.priceAlerts)) {
    const alerts = cloudGist.state.settings.priceAlerts;
    for (const alert of alerts) {
      if (!alert.active || alert.triggered) continue;
      const liveCoin = coinsMap[alert.symbol];
      if (!liveCoin || liveCoin.price <= 0) continue;

      const hit =
        alert.condition === 'ABOVE'
          ? liveCoin.price >= alert.targetPrice
          : liveCoin.price <= alert.targetPrice;
      if (!hit) continue;

      alert.active = false;
      alert.triggered = true;
      alert.triggeredAt = Date.now();
      alert.triggeredPrice = liveCoin.price;
      gistDirty = true;
      alertsTriggeredCount += 1;

      console.log(
        `[Alert] TRIGGERED ${alert.symbol} (${alert.condition} ${formatPrice(alert.targetPrice)}) @ live ${formatPrice(liveCoin.price)}`,
      );

      if (telegramReady && !dryRun) {
        const res = await sendTelegramHtmlMessage(
          { botToken, chatId },
          formatPriceAlertTelegram(alert, liveCoin.price),
        );
        console.log(`[Telegram Alert] ${alert.symbol}: ${res.ok ? 'SENT' : `FAILED (${res.message})`}`);
      }
    }
  }

  // 3B) Auto-Monitor Active Futures Setups (Entry Trigger, TP1 -> Move SL to BE, TP2 Hit, SL Hit)
  let setupEventsCount = 0;
  if (cloudGist && Array.isArray(cloudGist.state.trading.futuresSetups)) {
    const cooldownsRef = cloudGist.state.trading.scannerCooldowns ?? {};
    for (const setup of cloudGist.state.trading.futuresSetups) {
      if (setup.status !== 'Waiting' && setup.status !== 'Running') continue;
      const liveCoin = coinsMap[setup.symbol];
      if (!liveCoin || liveCoin.price <= 0) continue;

      const px = liveCoin.price;
      const isLong = setup.direction === 'LONG';
      const firstEntry = setup.entries?.[0]?.price ?? setup.avgEntry;
      const tp1 = setup.takeProfits?.find((t) => t.label === 'TP1')?.price;
      const tp2 = setup.takeProfits?.find((t) => t.label === 'TP2')?.price;

      // Case 1: Waiting -> Running when live price touches Limit Entry 1
      if (setup.status === 'Waiting') {
        const hitEntry = isLong ? px <= firstEntry * 1.0015 : px >= firstEntry * 0.9985;
        if (hitEntry) {
          setup.status = 'Running';
          setup.updatedAt = Date.now();
          gistDirty = true;
          setupEventsCount += 1;
          console.log(`[Setup Monitor] ENTRY FILLED ${setup.direction} ${setup.symbol} @ live ${formatPrice(px)}`);

          if (telegramReady && !dryRun) {
            const msg = [
              `⚡ <b>ENTRY AKTIF · ${setup.baseAsset}/USDT (${setup.direction} ${setup.leverage}x)</b>`,
              `Entry: <code>${formatPrice(firstEntry)}</code> · SL: <code>${formatPrice(setup.stopLoss)}</code>${tp1 ? ` · TP1: <code>${formatPrice(tp1)}</code>` : ''}`,
              '<i>Status Jurnal otomatis berubah ke Running.</i>',
            ].join('\n');
            await sendTelegramHtmlMessage({ botToken, chatId }, msg);
          }
        }
        continue;
      }

      // Case 2: Running -> Check SL Hit, TP2 Hit, or TP1 Hit (Move SL to BE reminder)
      const hitSl = isLong ? px <= setup.stopLoss : px >= setup.stopLoss;
      const hitTp2 = tp2 ? (isLong ? px >= tp2 : px <= tp2) : false;
      const hitTp1 = tp1 ? (isLong ? px >= tp1 : px <= tp1) : false;

      if (hitSl) {
        setup.status = 'Hit SL';
        setup.realizedPnlUsdt = -Math.abs(setup.riskAmountUsdt);
        setup.closedAt = Date.now();
        setup.updatedAt = Date.now();
        gistDirty = true;
        setupEventsCount += 1;
        console.log(`[Setup Monitor] HIT SL ${setup.direction} ${setup.symbol} @ ${formatPrice(px)}`);

        if (telegramReady && !dryRun) {
          const msg = [
            `🛑 <b>HIT SL · ${setup.baseAsset}/USDT (${setup.direction})</b>`,
            `SL <code>${formatPrice(setup.stopLoss)}</code> · Est. PnL <code>-$${setup.riskAmountUsdt.toFixed(2)}</code>`,
          ].join('\n');
          await sendTelegramHtmlMessage({ botToken, chatId }, msg);
        }
      } else if (hitTp2 && tp2) {
        setup.status = 'Hit TP';
        setup.realizedPnlUsdt = Number((setup.riskAmountUsdt * setup.rrTp2).toFixed(2));
        setup.closedAt = Date.now();
        setup.updatedAt = Date.now();
        gistDirty = true;
        setupEventsCount += 1;
        console.log(`[Setup Monitor] HIT TP2 ${setup.direction} ${setup.symbol} @ ${formatPrice(px)}`);

        if (telegramReady && !dryRun) {
          const msg = [
            `🎯 <b>HIT TP2 · ${setup.baseAsset}/USDT (${setup.direction})</b>`,
            `TP2 <code>${formatPrice(tp2)}</code> · Est. Profit <code>+$${(setup.riskAmountUsdt * setup.rrTp2).toFixed(2)}</code> (1:${setup.rrTp2.toFixed(1)})`,
          ].join('\n');
          await sendTelegramHtmlMessage({ botToken, chatId }, msg);
        }
      } else if (hitTp1 && tp1 && !cooldownsRef[`SETUP_TP1:${setup.id}`]) {
        cloudGist.state.trading.scannerCooldowns = {
          ...cooldownsRef,
          [`SETUP_TP1:${setup.id}`]: Date.now(),
        };
        gistDirty = true;
        setupEventsCount += 1;
        console.log(`[Setup Monitor] HIT TP1 (BE REMINDER) ${setup.direction} ${setup.symbol} @ ${formatPrice(px)}`);

        if (telegramReady && !dryRun) {
          const msg = [
            `✅ <b>HIT TP1 · ${setup.baseAsset}/USDT (${setup.direction})</b>`,
            `TP1 <code>${formatPrice(tp1)}</code> · Ambil 40% &amp; geser SL ke BE <code>${formatPrice(setup.avgEntry)}</code>`,
          ].join('\n');
          await sendTelegramHtmlMessage({ botToken, chatId }, msg);
        }
      }
    }
    if (setupEventsCount > 0) {
      console.log(`[Setup Monitor] ${setupEventsCount} perubahan status setup Futures diproses.`);
    }
  }

  // 3C) Auto-Monitor Active Spot DCA Setups (Layer 1-3 Buy Zones & TP1 / TP2 Balik Modal / TP3 Moonbag)
  let spotSetupEventsCount = 0;
  if (cloudGist && Array.isArray(cloudGist.state.trading.spotSetups)) {
    for (const setup of cloudGist.state.trading.spotSetups) {
      if (setup.status !== 'Waiting' && setup.status !== 'Running') continue;
      const liveCoin = coinsMap[setup.symbol];
      if (!liveCoin || liveCoin.price <= 0) continue;

      const px = liveCoin.price;
      const cd = cloudGist.state.trading.scannerCooldowns ?? {};

      // Check DCA Layer 1, 2, 3 buy zones touched (within +0.3% tolerance)
      for (const layer of setup.layers ?? []) {
        const layerKey = `SPOT_LAYER:${setup.id}:L${layer.layer}`;
        if (cd[layerKey]) continue;
        if (px <= layer.price * 1.003) {
          if (setup.status === 'Waiting') {
            setup.status = 'Running';
          }
          setup.updatedAt = Date.now();
          cloudGist.state.trading.scannerCooldowns = {
            ...(cloudGist.state.trading.scannerCooldowns ?? {}),
            [layerKey]: Date.now(),
          };
          gistDirty = true;
          spotSetupEventsCount += 1;
          console.log(
            `[Spot DCA Monitor] LAYER ${layer.layer} HIT ${setup.symbol} @ live ${formatPrice(px)} (target ${formatPrice(layer.price)})`,
          );

          if (telegramReady && !dryRun) {
            const msg = [
              `🟢 <b>SPOT DCA LAYER ${layer.layer} · ${setup.baseAsset}/USDT</b>`,
              `Target <code>${formatPrice(layer.price)}</code> (${layer.allocationPercent}% = $${layer.budgetUsdt.toFixed(0)}) · Live <code>${formatPrice(px)}</code>`,
              `TP2 Balik Modal: <code>${formatPrice(setup.tp2)}</code>`,
            ].join('\n');
            await sendTelegramHtmlMessage({ botToken, chatId }, msg);
          }
        }
      }

      // Check Spot TP3 (Moonbag), TP2 (Balik Modal), TP1 when Running
      if (setup.status === 'Running') {
        const cdNow = cloudGist.state.trading.scannerCooldowns ?? {};
        if (setup.tp3 > 0 && px >= setup.tp3) {
          setup.status = 'Hit TP';
          setup.updatedAt = Date.now();
          gistDirty = true;
          spotSetupEventsCount += 1;
          console.log(`[Spot DCA Monitor] HIT TP3 MOONBAG ${setup.symbol} @ ${formatPrice(px)}`);

          if (telegramReady && !dryRun) {
            const msg = [
              `🚀 <b>SPOT TP3 MOONBAG · ${setup.baseAsset}/USDT</b>`,
              `TP3 <code>${formatPrice(setup.tp3)}</code> (+${setup.roiTp3Percent.toFixed(0)}%) · Moonbag <code>$${setup.moonbagValueAtTp3Usdt.toFixed(0)}</code>`,
            ].join('\n');
            await sendTelegramHtmlMessage({ botToken, chatId }, msg);
          }
        } else if (setup.tp2 > 0 && px >= setup.tp2 && !cdNow[`SPOT_TP2:${setup.id}`]) {
          cloudGist.state.trading.scannerCooldowns = {
            ...cdNow,
            [`SPOT_TP2:${setup.id}`]: Date.now(),
          };
          gistDirty = true;
          spotSetupEventsCount += 1;
          console.log(`[Spot DCA Monitor] HIT TP2 BALIK MODAL ${setup.symbol} @ ${formatPrice(px)}`);

          if (telegramReady && !dryRun) {
            const msg = [
              `🎯 <b>SPOT TP2 BALIK MODAL · ${setup.baseAsset}/USDT</b>`,
              `TP2 <code>${formatPrice(setup.tp2)}</code> · Jual <b>${setup.sellPercentAtTp2ForBreakEven.toFixed(0)}%</b> agar modal kembali 100%, sisanya Moonbag ke <code>${formatPrice(setup.tp3)}</code>`,
            ].join('\n');
            await sendTelegramHtmlMessage({ botToken, chatId }, msg);
          }
        } else if (setup.tp1 > 0 && px >= setup.tp1 && !cdNow[`SPOT_TP1:${setup.id}`]) {
          cloudGist.state.trading.scannerCooldowns = {
            ...cdNow,
            [`SPOT_TP1:${setup.id}`]: Date.now(),
          };
          gistDirty = true;
          spotSetupEventsCount += 1;
          console.log(`[Spot DCA Monitor] HIT TP1 ${setup.symbol} @ ${formatPrice(px)}`);

          if (telegramReady && !dryRun) {
            const msg = [
              `✅ <b>SPOT TP1 · ${setup.baseAsset}/USDT</b>`,
              `TP1 <code>${formatPrice(setup.tp1)}</code> (+${setup.roiTp1Percent.toFixed(0)}%) · Target TP2: <code>${formatPrice(setup.tp2)}</code>`,
            ].join('\n');
            await sendTelegramHtmlMessage({ botToken, chatId }, msg);
          }
        }
      }
    }
    if (spotSetupEventsCount > 0) {
      console.log(`[Spot DCA Monitor] ${spotSetupEventsCount} event Spot DCA diproses.`);
    }
  }

  // Build merged scanner config (Cloud always runs BOTH Futures + Spot by default unless SCAN_MODE overrides)
  const mergedConfig: AutoSignalConfig = {
    ...DEFAULT_CLOUD_SCANNER_CONFIG,
    ...(cloudGist?.state.trading.scannerConfig ?? {}),
    mode: effectiveMode,
    cooldownSeconds: Math.max(
      1800,
      cloudGist?.state.trading.scannerConfig?.cooldownSeconds ??
        DEFAULT_CLOUD_SCANNER_CONFIG.cooldownSeconds,
    ),
  };

  const watchlist = cloudGist?.state.trading.watchlist ?? [
    'BTCUSDT',
    'ETHUSDT',
    'SOLUSDT',
    'BNBUSDT',
    'XRPUSDT',
    'SUIUSDT',
  ];
  const rawCooldowns = { ...(cloudGist?.state.trading.scannerCooldowns ?? {}) };

  const shouldRunFutures = effectiveMode === 'BOTH' || effectiveMode === 'FUTURES';
  const shouldRunSpot = effectiveMode === 'BOTH' || effectiveMode === 'SPOT_DCA';

  let futuresReport: FuturesScanReport | null = null;
  let futuresSignalsCount = 0;
  let futuresSentCount = 0;
  const cloudDigestLogs: AutoSignalLog[] = [];

  // 4A) Run Institutional 8-Layer Futures Pro Scanner (LONG & SHORT + SMC Limit Pullback POI)
  if (shouldRunFutures) {
    const futuresOutput = await runFuturesProScan(
      coins,
      coinsMap,
      watchlist,
      rawCooldowns,
      mergedConfig,
      (label, pct) => {
        console.log(`[Futures ${pct}%] ${label}`);
      },
    );

    futuresReport = futuresOutput.report;
    futuresSignalsCount = futuresOutput.signals.length;

    console.log(
      `[Futures Complete] Mode ${futuresReport.sensitivity} (${futuresReport.timeframe.toUpperCase()}) | BTC HTF (${futuresReport.htfTimeframe.toUpperCase()}): ${futuresReport.btcHtfTrend} | Funnel: ${futuresReport.evaluatedCount} -> ${futuresReport.funnel.structureValid} Struct -> ${futuresReport.funnel.poiReady} POI | Tier A+: ${futuresReport.tierAPlusCount} · Tier A: ${futuresReport.tierACount} · Watchlist B: ${futuresReport.tierBCount}`,
    );

    const minFutCdSec = Math.max(21_600, mergedConfig.cooldownSeconds); // >= 6 hours per direction
    for (const item of futuresOutput.signals) {
      const currentCd = cloudGist?.state.trading.scannerCooldowns ?? rawCooldowns;
      const blockReason = getDuplicateBlockReason(item.log, {
        cooldowns: currentCd,
        futuresSetups: cloudGist?.state.trading.futuresSetups ?? [],
        spotSetups: cloudGist?.state.trading.spotSetups ?? [],
        scannerLogs: (cloudGist?.state.trading.scannerLogs ?? []) as Array<Partial<AutoSignalLog>>,
        minCooldownSeconds: minFutCdSec,
        closedCooloffHours: 24,
      });
      if (blockReason) {
        console.log(`[Skip Duplicate Futures] ${item.log.direction} ${item.log.symbol}: ${blockReason}`);
        continue;
      }

      cloudDigestLogs.push(item.log);
      if (cloudGist) {
        const tsNow = Date.now();
        cloudGist.state.trading.scannerCooldowns = {
          ...(cloudGist.state.trading.scannerCooldowns ?? {}),
          [item.log.symbol]: tsNow,
          [buildSignalDedupeKey(item.log)]: tsNow,
        };
        cloudGist.state.trading.scannerLogs = [
          item.log as unknown as Record<string, unknown>,
          ...(cloudGist.state.trading.scannerLogs ?? []),
        ].slice(0, 60);

        if (mergedConfig.autoSaveJournal) {
          cloudGist.state.trading.futuresSetups = [
            item.setup,
            ...(cloudGist.state.trading.futuresSetups ?? []),
          ];
          item.log.savedToJournal = true;
        }
        gistDirty = true;
      }
    }
  }

  let spotReport: SpotFunnelReport | null = null;
  let spotSignalsCount = 0;
  let spotSentCount = 0;

  // 4B) Run 100-Coin Institutional Spot Accumulation Funnel (Outperformance → Tokenomics → Trend 1D/4H → Watchlist + 3-Layer DCA)
  if (shouldRunSpot) {
    // Dedicated Spot cooldown namespace (SPOT:<symbol>) with >= 12h cooldown to prevent Spot DCA spam
    const spotCooldowns: Record<string, number> = {};
    for (const [key, ts] of Object.entries(rawCooldowns)) {
      if (key.startsWith('SPOT:')) {
        spotCooldowns[key.slice(5)] = ts;
      }
    }

    const spotConfig: AutoSignalConfig = {
      ...mergedConfig,
      cooldownSeconds: Math.max(43_200, mergedConfig.cooldownSeconds), // >= 12 hours
    };

    const spotOutput = await runSpot100FunnelScan(
      coins,
      coinsMap,
      spotCooldowns,
      spotConfig,
      false,
      (label, pct) => {
        console.log(`[Spot 100 ${pct}%] ${label}`);
      },
    );

    spotReport = spotOutput.report;
    spotSignalsCount = spotOutput.signals.length;

    console.log(
      `[Spot Complete] Top ${spotReport.initialCount} → Outperf: ${spotReport.afterOutperformance} → Tokenomic: ${spotReport.afterTokenomics} → Trend 1D/4H: ${spotReport.afterTrend} → Watchlist Ready: ${spotReport.watchlistReady} | New Signals: ${spotSignalsCount}`,
    );

    if (cloudGist && mergedConfig.autoAddWatchlist) {
      const readySymbols = spotReport.candidates
        .filter((c) => c.stageReached === 'WATCHLIST_READY')
        .map((c) => c.symbol);
      if (readySymbols.length > 0) {
        const mergedWl = Array.from(
          new Set([...(cloudGist.state.trading.watchlist ?? []), ...readySymbols]),
        );
        if (mergedWl.length !== (cloudGist.state.trading.watchlist ?? []).length) {
          cloudGist.state.trading.watchlist = mergedWl;
          gistDirty = true;
        }
      }
    }

    const minSpotCdSec = Math.max(43_200, mergedConfig.cooldownSeconds); // >= 12 hours
    const gistPortfolio = (cloudGist?.state.portfolio ?? {}) as {
      holdings?: Array<{ symbol: string; quantity: number; avgBuyPrice: number }>;
      usdtBalance?: number;
    };
    const gistHoldings = Array.isArray(gistPortfolio.holdings) ? gistPortfolio.holdings : [];
    const gistUsdtBalance = typeof gistPortfolio.usdtBalance === 'number' ? gistPortfolio.usdtBalance : 0;

    for (const item of spotOutput.signals) {
      const currentCd = cloudGist?.state.trading.scannerCooldowns ?? rawCooldowns;
      const blockReason = getDuplicateBlockReason(item.log, {
        cooldowns: currentCd,
        futuresSetups: cloudGist?.state.trading.futuresSetups ?? [],
        spotSetups: cloudGist?.state.trading.spotSetups ?? [],
        scannerLogs: (cloudGist?.state.trading.scannerLogs ?? []) as Array<Partial<AutoSignalLog>>,
        minCooldownSeconds: minSpotCdSec,
        closedCooloffHours: 24,
      });
      if (blockReason) {
        console.log(`[Skip Duplicate Spot] ${item.log.symbol}: ${blockReason}`);
        continue;
      }

      const coinInfo = coinsMap[item.log.symbol];
      if (coinInfo) {
        const allocRec = computeSpotPortfolioAllocation({
          coin: coinInfo,
          qualityScore: item.spotSetup.qualityScore,
          tier: item.spotSetup.tier,
          mcapFdvRatio:
            item.log.mcapFdvPercent !== undefined ? item.log.mcapFdvPercent / 100 : undefined,
          holdings: gistHoldings,
          usdtBalance: gistUsdtBalance,
          coinsMap,
        });
        const pctVal =
          allocRec.recommendedNewPercent > 0
            ? allocRec.recommendedNewPercent
            : allocRec.targetTotalPercent;
        item.log.recommendedAllocNote =
          allocRec.recommendedBudgetUsdt >= 20
            ? `Saran ${pctVal}% Porto ($${allocRec.recommendedBudgetUsdt})`
            : `Saran ${pctVal}% Porto`;
      }

      cloudDigestLogs.push(item.log);
      if (cloudGist) {
        const tsNow = Date.now();
        cloudGist.state.trading.scannerCooldowns = {
          ...(cloudGist.state.trading.scannerCooldowns ?? {}),
          [`SPOT:${item.log.symbol}`]: tsNow,
          [buildSignalDedupeKey(item.log)]: tsNow,
        };
        cloudGist.state.trading.scannerLogs = [
          item.log as unknown as Record<string, unknown>,
          ...(cloudGist.state.trading.scannerLogs ?? []),
        ].slice(0, 60);

        if (mergedConfig.autoSaveJournal) {
          cloudGist.state.trading.spotSetups = [
            item.spotSetup,
            ...(cloudGist.state.trading.spotSetups ?? []),
          ];
          item.log.savedToJournal = true;
        }
        gistDirty = true;
      }
    }
  }

  // Send AT MOST 1 clean bundled digest message for all new Futures + Spot signals in this cycle!
  if (cloudDigestLogs.length > 0) {
    const digestText = formatAutoScannerDigestTelegram(cloudDigestLogs);
    const futInDigest = cloudDigestLogs.filter((l) => l.mode === 'FUTURES').length;
    const spotInDigest = cloudDigestLogs.filter((l) => l.mode === 'SPOT_DCA').length;

    if (telegramReady && !dryRun) {
      const res = await sendTelegramHtmlMessage({ botToken, chatId }, digestText);
      if (res.ok) {
        futuresSentCount = futInDigest;
        spotSentCount = spotInDigest;
        for (const l of cloudDigestLogs) l.telegramSent = true;
      }
      console.log(
        `[Telegram Signal Digest] ${futInDigest} Futures + ${spotInDigest} Spot: ${res.ok ? 'SENT (1 pesan rapi)' : `FAILED (${res.message})`}`,
      );
      if (!res.ok && res.message.includes('bot')) {
        console.warn(
          '[Hint] TELEGRAM_CHAT_ID di GitHub Secrets tampaknya berisi ID Bot, bukan Chat ID akun Telegram pribadi Anda. Ambil Chat ID pribadi via @userinfobot.',
        );
      }
    } else {
      console.log(`[DryRun/NoTelegram Signal Digest]\n${digestText}`);
    }
  }

  // 4C) On-Chain Spot Whale Accumulation (>= $350K within 24h) + Hyperliquid Whale Consensus
  let spotWhalesSentCount = 0;
  const [spotWhaleEvents, hlSnapshots] = await Promise.all([
    fetchOnChainSpotWhaleAccumulations(coinsMap, 150_000, true).catch(() => []),
    fetchHyperliquidWhaleSnapshots(cloudGist?.state.trading.trackedWhaleWallets ?? []).catch(() => []),
  ]);
  const hlConsensus = computeHyperliquidConsensus(hlSnapshots);

  const recentSpotAccumulations = spotWhaleEvents.filter(
    (ev) =>
      ev.flow === 'ACCUMULATION' &&
      ev.amountUsd >= 350_000 &&
      Date.now() - ev.timestamp <= 24 * 3600 * 1000,
  );

  // Max 1 Spot Whale alert per 30m cycle + strict 24h dedupe per txHash AND per whale+coin
  const WHALE_DEDUPE_MS = 24 * 3600 * 1000;
  for (const ev of recentSpotAccumulations) {
    if (spotWhalesSentCount >= 1) break;
    const txKey = `WHALE_SPOT:${ev.txHash}`;
    const coinKey = buildWhaleCoinDedupeKey(ev);
    const cdNow = cloudGist?.state.trading.scannerCooldowns ?? rawCooldowns;
    if (cdNow[txKey] || (cdNow[coinKey] && Date.now() - cdNow[coinKey] < WHALE_DEDUPE_MS)) {
      continue;
    }

    if (telegramReady && !dryRun) {
      const res = await sendTelegramHtmlMessage(
        { botToken, chatId },
        formatSpotWhaleAccumulationTelegram(ev),
      );
      if (res.ok) spotWhalesSentCount += 1;
      console.log(
        `[Telegram Spot Whale] ${ev.baseAsset} ${formatCompactUsd(ev.amountUsd)} via ${ev.exchangeLabel}: ${res.ok ? 'SENT' : `FAILED (${res.message})`}`,
      );
    } else {
      console.log(
        `[DryRun/NoTelegram Spot Whale] ${ev.baseAsset} ${formatCompactUsd(ev.amountUsd)} via ${ev.exchangeLabel} -> ${ev.whaleAddress}`,
      );
      spotWhalesSentCount += 1;
    }

    if (cloudGist) {
      const tsNow = Date.now();
      cloudGist.state.trading.scannerCooldowns = {
        ...(cloudGist.state.trading.scannerCooldowns ?? {}),
        [txKey]: tsNow,
        [coinKey]: tsNow,
      };
      gistDirty = true;
    }
  }

  // 4C-2) Whale Setup Guard (OPEN / CLOSE / FLIP / TRIM >=60% on coins matching user's active setups & Spot holdings)
  //       + General Mega Hyperliquid Whale Moves (non-setup coins)
  let hlWhaleMovesSentCount = 0;
  const prevHlPosMap = cloudGist?.state.trading.hlWhalePositionsCache;
  const currentHlPosMap = buildHlPositionsCache(hlSnapshots, prevHlPosMap);
  const { setupAlerts: whaleSetupAlerts, generalMoves: generalHlMoves } = detectWhaleSetupMoves({
    prevCache: prevHlPosMap,
    currentSnapshots: hlSnapshots,
    futuresSetups: cloudGist?.state.trading.futuresSetups ?? [],
    spotSetups: cloudGist?.state.trading.spotSetups ?? [],
    spotHoldings: Array.isArray(cloudGist?.state.portfolio?.holdings)
      ? cloudGist.state.portfolio.holdings
      : [],
    cooldowns: cloudGist?.state.trading.scannerCooldowns ?? rawCooldowns,
  });

  // High-priority Setup-Matched Whale Guard Alert (1 bundled concise message)
  if (whaleSetupAlerts.length > 0) {
    const guardMsg = formatWhaleSetupGuardTelegram(whaleSetupAlerts);
    if (telegramReady && !dryRun) {
      const res = await sendTelegramHtmlMessage({ botToken, chatId }, guardMsg);
      if (res.ok) hlWhaleMovesSentCount += 1;
      console.log(
        `[Telegram Whale Setup Guard] ${whaleSetupAlerts.length} alert: ${res.ok ? 'SENT (1 pesan)' : `FAILED (${res.message})`}`,
      );
    } else {
      console.log(`[DryRun/NoTelegram Whale Setup Guard]\n${guardMsg}`);
    }

    if (cloudGist) {
      const tsNow = Date.now();
      const cdUpdate: Record<string, number> = {
        ...(cloudGist.state.trading.scannerCooldowns ?? {}),
      };
      for (const a of whaleSetupAlerts) {
        cdUpdate[a.dedupeKey] = tsNow;
      }
      cloudGist.state.trading.scannerCooldowns = cdUpdate;
      gistDirty = true;
    }
  }

  // Bundle general non-setup HL Whale moves into 1 single concise message (max 1 ping!)
  if (generalHlMoves.length > 0) {
    const hlMsg = formatGeneralHlWhaleMovesTelegram(generalHlMoves);
    if (telegramReady && !dryRun) {
      const res = await sendTelegramHtmlMessage({ botToken, chatId }, hlMsg);
      if (res.ok) hlWhaleMovesSentCount += 1;
      console.log(`[Telegram HL Whale Move] ${res.ok ? 'SENT (1 pesan)' : `FAILED (${res.message})`}`);
    } else {
      console.log(`[DryRun/NoTelegram HL Whale Move]\n${hlMsg}`);
    }

    if (cloudGist) {
      const tsNow = Date.now();
      const cdUpdate: Record<string, number> = {
        ...(cloudGist.state.trading.scannerCooldowns ?? {}),
      };
      for (const m of generalHlMoves) {
        cdUpdate[m.dedupeKey] = tsNow;
      }
      cloudGist.state.trading.scannerCooldowns = cdUpdate;
      gistDirty = true;
    }
  }

  if (cloudGist && Object.keys(currentHlPosMap).length > 0) {
    const prevSerialized = JSON.stringify(prevHlPosMap ?? {});
    const nextSerialized = JSON.stringify(currentHlPosMap);
    if (prevSerialized !== nextSerialized) {
      cloudGist.state.trading.hlWhalePositionsCache = currentHlPosMap;
      gistDirty = true;
    }
  }

  console.log(
    `[Whale Intel] On-Chain Spot Events (>= $150K): ${spotWhaleEvents.length} (Fresh >= $350K Acc: ${recentSpotAccumulations.length}) | Hyperliquid Whales Active: ${hlSnapshots.length} (Setup Guard: ${whaleSetupAlerts.length} · General Moves: ${generalHlMoves.length})`,
  );

  // 4D) Daily Morning & Evening Executive Telegram Briefing (07:00 WIB = 00:xx UTC & 19:00 WIB = 12:xx UTC)
  const forceBriefing = process.env.FORCE_BRIEFING === 'true';
  const wibDate = new Date(Date.now() + 7 * 3600 * 1000);
  const wibHour = wibDate.getUTCHours();
  const wibDayKey = wibDate.toISOString().slice(0, 10);
  const briefingSlot =
    wibHour === 7 ? 'PAGI' : wibHour === 19 ? 'MALAM' : forceBriefing ? 'MANUAL' : null;
  const briefingDedupeKey = briefingSlot ? `BRIEFING:${wibDayKey}:${briefingSlot}` : '';
  const alreadySentBriefing = Boolean(
    briefingDedupeKey && cloudGist?.state.trading.scannerCooldowns?.[briefingDedupeKey],
  );
  let briefingSent = false;

  if (briefingSlot && (!alreadySentBriefing || forceBriefing)) {
    const liquidCoins = coins.filter((c) => c.quoteVolume24h >= 1_000_000);
    const advancers = liquidCoins.filter((c) => c.priceChangePercent24h > 0).length;
    const greenPct = liquidCoins.length > 0 ? Math.round((advancers / liquidCoins.length) * 100) : 50;
    const regimeLabel =
      greenPct >= 62
        ? '🟢 RISK-ON'
        : greenPct <= 38
          ? '🔴 RISK-OFF'
          : '🟡 NETRAL';

    const stableSummary = await fetchStablecoinLiquidity().catch(() => null);
    const stableLine = stableSummary
      ? `Stablecoin 7D: <b>${stableSummary.change7dUsd >= 0 ? '+' : ''}${formatCompactUsd(stableSummary.change7dUsd)}</b> (${stableSummary.verdict})`
      : '';

    const btcCoin = coinsMap.BTCUSDT;
    const btcLine = btcCoin
      ? `BTC: <code>${formatPrice(btcCoin.price)}</code> (${btcCoin.priceChangePercent24h >= 0 ? '+' : ''}${btcCoin.priceChangePercent24h.toFixed(1)}%)`
      : '';

    const hlInline =
      hlConsensus.length > 0
        ? `Whale HL: ${hlConsensus
            .slice(0, 3)
            .map((h) => `${h.coin} ${h.dominantSide} ${h.dominancePct}%`)
            .join(' · ')}`
        : '';

    const activeFuturesCount = (cloudGist?.state.trading.futuresSetups ?? []).filter(
      (s) => s.status === 'Waiting' || s.status === 'Running',
    ).length;
    const activeSpotCount = (cloudGist?.state.trading.spotSetups ?? []).filter(
      (s) => s.status === 'Waiting' || s.status === 'Running',
    ).length;

    const upcomingMacro = getMacroAndUnlockEvents().find((e) => e.impact === 'High');
    const macroLine = upcomingMacro
      ? `Makro: ${upcomingMacro.title} (${new Date(upcomingMacro.timestamp).toISOString().slice(5, 10)})`
      : '';

    const slotTitle =
      briefingSlot === 'PAGI'
        ? '☀️ BRIEFING PAGI (07:00 WIB)'
        : briefingSlot === 'MALAM'
          ? '🌙 BRIEFING MALAM (19:00 WIB)'
          : '📋 BRIEFING MARKET';

    const briefingMsg = [
      `<b>${slotTitle}</b>`,
      `Market: <b>${regimeLabel}</b> (${greenPct}% hijau) · ${btcLine}`,
      stableLine,
      hlInline,
      `Jurnal Aktif: ${activeFuturesCount} Futures · ${activeSpotCount} Spot`,
      macroLine,
    ]
      .filter(Boolean)
      .join('\n');

    if (telegramReady && !dryRun) {
      const res = await sendTelegramHtmlMessage({ botToken, chatId }, briefingMsg);
      briefingSent = res.ok;
      console.log(`[Telegram Daily Briefing ${briefingSlot}] ${res.ok ? 'SENT' : `FAILED (${res.message})`}`);
    } else {
      console.log(`[DryRun/NoTelegram Daily Briefing ${briefingSlot}]\n${briefingMsg}`);
    }

    if (cloudGist && briefingSlot !== 'MANUAL') {
      cloudGist.state.trading.scannerCooldowns = {
        ...(cloudGist.state.trading.scannerCooldowns ?? {}),
        [briefingDedupeKey]: Date.now(),
      };
      gistDirty = true;
    }
  }

  const totalSentCount =
    futuresSentCount +
    spotSentCount +
    spotWhalesSentCount +
    hlWhaleMovesSentCount +
    (briefingSent ? 1 : 0);

  // Optional manual test digest when user runs workflow manually with force_summary=true
  if (forceSummary && totalSentCount === 0 && telegramReady && !dryRun) {
    const btcPrice = coinsMap.BTCUSDT?.price ?? 0;
    const digestLines: string[] = [
      '<b>🛰️ CryptoPulse Cloud Scanner 24/7 — Laporan Test (Futures + Spot + Whale)</b>',
      '────────────────────',
      `BTC Live: <code>${formatPrice(btcPrice)}</code> · Mode: <b>${effectiveMode}</b>`,
    ];

    if (futuresReport) {
      const topAudits = futuresReport.audits
        .slice(0, 4)
        .map(
          (a) =>
            `• <b>${a.baseAsset}</b> (${a.direction}) — Skor ${a.confluenceScore}/100 · Grade ${a.backtestGrade} · ${a.passed ? '✅ LOLOS' : `⛔ ${a.rejectReason ?? 'Belum penuh'}`}`,
        )
        .join('\n');

      digestLines.push(
        '',
        `<b>⚡ Futures Pro 8-Layer (${futuresReport.htfTimeframe.toUpperCase()} BTC: ${futuresReport.btcHtfTrend})</b>`,
        `Pair Dipindai: <code>${futuresReport.universeCount}</code> (Evaluasi: ${futuresReport.evaluatedCount}) · Lolos: <code>${futuresSignalsCount}</code>`,
        topAudits || '• Tidak ada kandidat lolos filter likuiditas.',
      );
    }

    if (spotReport) {
      const topSpot = spotReport.candidates
        .filter((c) => c.stageReached === 'WATCHLIST_READY')
        .slice(0, 4)
        .map(
          (c) =>
            `• <b>${c.baseAsset}</b> (${c.tier ?? 'Growth'}) — Skor ${c.finalScore}/100 · RS 7D ${c.rsVsBtc7d >= 0 ? '+' : ''}${c.rsVsBtc7d}% · Float ${Math.round(c.mcapFdvRatio * 100)}%`,
        )
        .join('\n');

      digestLines.push(
        '',
        '<b>🎯 Spot 100-Coin 4-Stage Funnel</b>',
        `<code>${spotReport.initialCount}</code> → Outperf <code>${spotReport.afterOutperformance}</code> → Tokenomic <code>${spotReport.afterTokenomics}</code> → Trend <code>${spotReport.afterTrend}</code> → Layak Watchlist <code>${spotReport.watchlistReady}</code>`,
        topSpot || '• Belum ada koin Spot yang memenuhi seluruh 4 tahap saat ini.',
      );
    }

    if (hlConsensus.length > 0) {
      const hlTop = hlConsensus
        .slice(0, 3)
        .map(
          (h) =>
            `• <b>${h.coin}</b>: ${h.dominantSide} <code>${h.dominancePct}%</code> (L ${formatCompactUsd(h.longUsd)} / S ${formatCompactUsd(h.shortUsd)})`,
        )
        .join('\n');
      digestLines.push('', '<b>🐋 Konsensus Top Whale Hyperliquid</b>', hlTop);
    }

    digestLines.push(
      '',
      `Price Alerts Terpicu: <code>${alertsTriggeredCount}</code>`,
      '<i>Bot 24/7 aktif otomatis tiap 30 menit — memindai Futures Pro 8-Layer, Spot 100-Coin Funnel, & On-Chain Whale sekaligus.</i>',
    );

    const res = await sendTelegramHtmlMessage({ botToken, chatId }, digestLines.join('\n'));
    console.log(`[Telegram Test Digest] ${res.ok ? 'SENT' : `FAILED (${res.message})`}`);
  }

  // 5) Persist updated logs, cooldowns, setups, and triggered alerts back to Private Gist
  if (cloudGist && gistDirty && !dryRun) {
    const saved = await saveCloudGist(syncGistToken, cloudGist.gistId, cloudGist.state);
    console.log(`[Gist Sync] Update Private Gist: ${saved ? 'SUCCESS' : 'FAILED'}`);
  }

  // 6) Write GitHub Actions Job Summary
  const elapsedSec = ((Date.now() - startedAt) / 1000).toFixed(1);
  const summaryParts: string[] = [
    `## ⚡ CryptoPulse 24/7 Cloud Auto-Scanner Report`,
    `- **UTC:** \`${new Date().toISOString()}\` (${elapsedSec}s) | **Mode:** \`${effectiveMode}\``,
    `- **BTC Live:** \`${formatPrice(coinsMap.BTCUSDT?.price ?? 0)}\` | **Price Alerts Triggered:** **${alertsTriggeredCount}** | **Spot Whale Alerts:** **${spotWhalesSentCount}**`,
  ];

  if (futuresReport) {
    const futRows = futuresReport.audits
      .map(
        (a) =>
          `| **${a.baseAsset}** | ${a.direction} | ${a.confluenceScore}/100 | ${a.backtestGrade} (PF ${a.profitFactor.toFixed(2)}) | ${a.fundingRate8h !== undefined ? `${a.fundingRate8h >= 0 ? '+' : ''}${a.fundingRate8h.toFixed(3)}%` : '-'} | ${a.rsVsBtc24h !== undefined ? `${a.rsVsBtc24h >= 0 ? '+' : ''}${a.rsVsBtc24h}%` : '-'} | ${a.rsi14}/${a.adx14} | ${a.passed ? '✅ LOLOS' : `⛔ ${a.rejectReason ?? '-'}`} |`,
      )
      .join('\n');

    summaryParts.push(
      '',
      `### Futures Pro 8-Layer (BTC HTF ${futuresReport.htfTimeframe.toUpperCase()}: \`${futuresReport.btcHtfTrend}\`)`,
      `- **Universe:** ${futuresReport.universeCount} Binance Futures Perpetual pairs | **Evaluated:** ${futuresReport.evaluatedCount} | **Passed:** **${futuresSignalsCount}** (Telegram sent: **${futuresSentCount}**)`,
      '',
      '| Coin | Bias | Skor | Directional BT | Fund 8h | RS vs BTC | RSI/ADX | Status |',
      '| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :--- |',
      futRows,
    );
  }

  if (spotReport) {
    const spotRows = spotReport.candidates
      .slice(0, 12)
      .map(
        (c) =>
          `| **${c.baseAsset}** | #${c.marketCapRank} | ${c.rsVsBtc7d >= 0 ? '+' : ''}${c.rsVsBtc7d}% | ${Math.round(c.mcapFdvRatio * 100)}% | ${c.trend1d ?? '-'} / ${c.trend4h ?? '-'} | ${c.finalScore}/100 | ${c.stageReached === 'WATCHLIST_READY' ? `✅ ${c.tier ?? 'Watchlist'}` : `⛔ ${c.rejectReason ?? c.stageReached}`} |`,
      )
      .join('\n');

    summaryParts.push(
      '',
      `### Spot 100-Coin 4-Stage Accumulation Funnel`,
      `- **Pipeline:** ${spotReport.initialCount} → Outperformance: **${spotReport.afterOutperformance}** → Tokenomic: **${spotReport.afterTokenomics}** → Trend 1D/4H: **${spotReport.afterTrend}** → Layak Watchlist: **${spotReport.watchlistReady}** | **New Signals:** **${spotSignalsCount}** (Telegram sent: **${spotSentCount}**)`,
      '',
      '| Coin | Rank | RS 7D vs BTC | MCap/FDV | 1D / 4H | Skor | Status |',
      '| :--- | :---: | :---: | :---: | :---: | :---: | :--- |',
      spotRows,
    );
  }

  if (hlConsensus.length > 0) {
    const hlRows = hlConsensus
      .slice(0, 6)
      .map(
        (h) =>
          `| **${h.coin}** | ${h.dominantSide} (${h.dominancePct}%) | ${formatCompactUsd(h.longUsd)} (${h.longCount}) | ${formatCompactUsd(h.shortUsd)} (${h.shortCount}) |`,
      )
      .join('\n');

    summaryParts.push(
      '',
      `### Hyperliquid Top Whale Smart-Money Consensus (${hlSnapshots.length} Wallets)`,
      '| Coin | Dominasi | Total LONG | Total SHORT |',
      '| :--- | :---: | :---: | :---: |',
      hlRows,
    );
  }

  if (spotWhaleEvents.length > 0) {
    const swRows = spotWhaleEvents
      .slice(0, 8)
      .map(
        (ev) =>
          `| **${ev.baseAsset}** | ${ev.flow === 'ACCUMULATION' ? '🟢 Akumulasi' : '🔴 Deposit'} | ${formatCompactUsd(ev.amountUsd)} | ${ev.exchangeLabel} | \`${ev.whaleAddress.slice(0, 10)}...\` | ${formatPrice(ev.estimatedPriceLow)}-${formatPrice(ev.estimatedPriceHigh)} |`,
      )
      .join('\n');

    summaryParts.push(
      '',
      `### On-Chain Spot Whale Flows (Ethereum ERC-20)`,
      '| Token | Arus | Nilai USD | Bursa | Dompet Whale | Est. Area Beli |',
      '| :--- | :---: | :---: | :---: | :---: | :---: |',
      swRows,
    );
  }

  writeStepSummary(summaryParts.join('\n'));
}

main().catch((err) => {
  console.error('[CloudScanner] Fatal error:', err);
  process.exitCode = 1;
});
