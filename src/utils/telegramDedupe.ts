import type { AutoSignalLog, OnChainSpotWhaleEvent } from '../types';

/**
 * Menghasilkan key dedupe unik berdasarkan mode + symbol + arah
 * agar koin yang sama dengan arah yang sama tidak dikirim berulang-ulang (anti-spam).
 */
export function buildSignalDedupeKey(log: Pick<AutoSignalLog, 'mode' | 'symbol' | 'direction'>): string {
  return `FP:${log.mode}:${log.symbol}:${log.direction}`;
}

export function buildWhaleCoinDedupeKey(ev: Pick<OnChainSpotWhaleEvent, 'baseAsset' | 'whaleAddress'>): string {
  return `WHALE_COIN:${ev.baseAsset}:${ev.whaleAddress.slice(0, 10).toLowerCase()}`;
}

/**
 * Mengecek apakah sinyal boleh dikirim ke Telegram berdasarkan cooldown per-arah & per-symbol.
 */
export function isSignalAllowedByCooldown(
  cooldowns: Record<string, number>,
  log: Pick<AutoSignalLog, 'mode' | 'symbol' | 'direction'>,
  minCooldownSeconds: number,
  nowMs = Date.now(),
): boolean {
  const minMs = Math.max(60, minCooldownSeconds) * 1000;
  const fpKey = buildSignalDedupeKey(log);
  const symbolKey = log.mode === 'SPOT_DCA' ? `SPOT:${log.symbol}` : log.symbol;

  const lastFp = cooldowns[fpKey] ?? 0;
  const lastSym = cooldowns[symbolKey] ?? 0;
  const lastSent = Math.max(lastFp, lastSym);

  return nowMs - lastSent >= minMs;
}
