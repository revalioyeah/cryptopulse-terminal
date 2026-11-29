import { useEffect, useRef } from 'react';
import { fetchHyperliquidWhaleSnapshots } from '../services/adapters/hyperliquidWhaleAdapter';
import { sendTelegramHtmlMessage } from '../services/adapters/telegramAdapter';
import { buildHlPositionsCache, detectWhaleSetupMoves } from '../services/whaleSetupGuard';
import { useAppStore } from '../store/useAppStore';
import { usePortfolioStore } from '../store/usePortfolioStore';
import { useSettingsStore } from '../store/useSettingsStore';
import { useTradingStore } from '../store/useTradingStore';
import { formatCompactUsd } from '../utils/format';
import { formatWhaleSetupGuardTelegram } from '../utils/telegramFormatters';

const CHECK_INTERVAL_MS = 120_000; // Every 2 minutes while tab is active
const INITIAL_DELAY_MS = 12_000;

/**
 * Live background watcher that compares Hyperliquid Futures Whale positions against
 * user's active Futures Setups, Spot DCA Setups, and Spot Portfolio Holdings.
 * Fires instant in-app Toast + concise Telegram alert on OPEN / CLOSE / FLIP / TRIM >=60%.
 */
export function useWhaleSetupGuard(): void {
  const busyRef = useRef(false);

  useEffect(() => {
    let cancelled = false;

    const runCheck = async () => {
      if (cancelled || busyRef.current) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;

      const trading = useTradingStore.getState();
      const portfolio = usePortfolioStore.getState();
      const settings = useSettingsStore.getState();
      const app = useAppStore.getState();

      const hasActivePositions =
        trading.futuresSetups.some((s) => s.status === 'Running' || s.status === 'Waiting') ||
        trading.spotSetups.some((s) => s.status === 'Running' || s.status === 'Waiting') ||
        portfolio.holdings.some((h) => h.quantity > 0);

      if (!hasActivePositions) return;

      busyRef.current = true;
      try {
        const snapshots = await fetchHyperliquidWhaleSnapshots(trading.trackedWhaleWallets);
        if (cancelled || snapshots.length === 0) return;

        // Re-read fresh store state after async network call
        const freshTrading = useTradingStore.getState();
        const freshPortfolio = usePortfolioStore.getState();
        const prevCache = freshTrading.hlWhalePositionsCache;

        const { setupAlerts } = detectWhaleSetupMoves({
          prevCache,
          currentSnapshots: snapshots,
          futuresSetups: freshTrading.futuresSetups,
          spotSetups: freshTrading.spotSetups,
          spotHoldings: freshPortfolio.holdings,
          cooldowns: freshTrading.scannerCooldowns,
        });

        const nextCache = buildHlPositionsCache(snapshots, prevCache);
        if (JSON.stringify(nextCache) !== JSON.stringify(prevCache ?? {})) {
          freshTrading.setHlWhalePositionsCache(nextCache);
        }

        if (setupAlerts.length === 0) return;

        const nowMs = Date.now();
        for (const alert of setupAlerts) {
          freshTrading.setSymbolCooldown(alert.dedupeKey, nowMs);

          const actionVerb =
            alert.action === 'CLOSE'
              ? `tutup ${alert.whaleDirection}`
              : alert.action === 'TRIM'
                ? `pangkas ${alert.whaleDirection} ≥60%`
                : alert.action === 'FLIP'
                  ? `balik ${alert.prevDirection ?? ''}→${alert.whaleDirection}`
                  : `buka ${alert.whaleDirection}`;

          app.pushToast(
            `${alert.severity === 'HIGH' ? '🚨' : '🐋'} Whale Guard · ${alert.coin}`,
            `${alert.whaleLabel} ${actionVerb} (${formatCompactUsd(alert.notionalUsd)}). ${alert.actionAdvice}`,
            alert.severity === 'HIGH' ? 'warning' : 'info',
          );
        }

        // Send 1 bundled Telegram alert if Telegram credentials are configured
        const tg = settings.telegramConfig;
        if (tg.botToken.trim() && tg.chatId.trim()) {
          const html = formatWhaleSetupGuardTelegram(setupAlerts);
          if (html) {
            await sendTelegramHtmlMessage(tg, html);
          }
        }
      } catch {
        // Ignore transient network errors cleanly
      } finally {
        busyRef.current = false;
      }
    };

    const initialTimer = window.setTimeout(() => {
      void runCheck();
    }, INITIAL_DELAY_MS);
    const intervalId = window.setInterval(() => {
      void runCheck();
    }, CHECK_INTERVAL_MS);

    return () => {
      cancelled = true;
      window.clearTimeout(initialTimer);
      window.clearInterval(intervalId);
    };
  }, []);
}
