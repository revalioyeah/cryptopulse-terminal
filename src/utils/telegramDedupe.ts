import type { AutoSignalLog, OnChainSpotWhaleEvent, SpotSetup, TradeSetup } from '../types';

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

export interface DuplicateSignalCheckContext {
  cooldowns: Record<string, number>;
  futuresSetups: TradeSetup[];
  spotSetups: SpotSetup[];
  scannerLogs?: Array<Partial<AutoSignalLog>>;
  minCooldownSeconds: number;
  closedCooloffHours?: number; // default 24h after Hit TP / Hit SL
  nowMs?: number;
}

/**
 * 3-Layer Anti-Duplicate Guard (dipakai seragam oleh Browser Auto-Scan & 24/7 Cloud Scanner):
 * 1) Jurnal Aktif Lock: koin yang sudah berstatus Waiting/Running di Jurnal tidak pernah dikirim ulang.
 * 2) Post-TP/SL Cool-Off (24 jam): koin + arah yang baru saja Hit TP / Hit SL dalam 24 jam terakhir diblokir.
 * 3) Cooldown & Riwayat Telegram Lock: koin + arah yang sudah pernah terkirim (di cooldown map atau scannerLogs) diblokir.
 *
 * Mengembalikan `null` jika sinyal BARU & aman dikirim, atau string alasan jika harus diblokir.
 */
export function getDuplicateBlockReason(
  log: Pick<AutoSignalLog, 'mode' | 'symbol' | 'direction' | 'entryPrice'>,
  ctx: DuplicateSignalCheckContext,
): string | null {
  const nowMs = ctx.nowMs ?? Date.now();
  const closedCooloffMs = (ctx.closedCooloffHours ?? 24) * 3600 * 1000;

  // Layer 1A: Active or recently-closed Futures Journal setup
  if (log.mode === 'FUTURES') {
    const activeFut = ctx.futuresSetups.find(
      (s) => s.symbol === log.symbol && (s.status === 'Waiting' || s.status === 'Running'),
    );
    if (activeFut) {
      return `Sudah ada di Jurnal Futures (${activeFut.status} ${activeFut.direction})`;
    }

    const recentClosedFut = ctx.futuresSetups.find((s) => {
      if (s.symbol !== log.symbol) return false;
      if (s.direction !== log.direction) return false;
      if (s.status !== 'Hit TP' && s.status !== 'Breakeven' && s.status !== 'Hit SL') return false;
      const closedTime = s.closedAt ?? s.updatedAt ?? s.createdAt;
      return nowMs - closedTime < closedCooloffMs;
    });
    if (recentClosedFut) {
      return `Baru saja ${recentClosedFut.status} (${recentClosedFut.direction}) <24 jam lalu`;
    }
  }

  // Layer 1B: Active or recently-TP Spot DCA Journal setup
  if (log.mode === 'SPOT_DCA') {
    const activeSpot = ctx.spotSetups.find(
      (s) => s.symbol === log.symbol && (s.status === 'Waiting' || s.status === 'Running'),
    );
    if (activeSpot) {
      return `Sudah ada di Jurnal Spot DCA (${activeSpot.status})`;
    }

    const recentClosedSpot = ctx.spotSetups.find((s) => {
      if (s.symbol !== log.symbol) return false;
      if (s.status !== 'Hit TP' && s.status !== 'Breakeven' && s.status !== 'Hit SL') return false;
      const closedTime = s.updatedAt ?? s.createdAt;
      return nowMs - closedTime < closedCooloffMs;
    });
    if (recentClosedSpot) {
      return `Spot DCA baru saja ${recentClosedSpot.status} <24 jam lalu`;
    }
  }

  // Layer 2: Cooldown timestamp map (max-merged across devices & cloud)
  if (!isSignalAllowedByCooldown(ctx.cooldowns, log, ctx.minCooldownSeconds, nowMs)) {
    return `Masih dalam cooldown anti-spam`;
  }

  // Layer 3: Previous sent scannerLogs memory (even if cooldown expired, block identical entry zone within 24h)
  if (Array.isArray(ctx.scannerLogs)) {
    const minCdMs = Math.max(60, ctx.minCooldownSeconds) * 1000;
    const dupLog = ctx.scannerLogs.find((prev) => {
      if (!prev || prev.symbol !== log.symbol || prev.mode !== log.mode) return false;
      if (prev.direction !== log.direction) return false;
      if (!prev.telegramSent) return false;
      const ageMs = nowMs - (prev.createdAt ?? 0);
      if (ageMs < 0) return false;
      if (ageMs < minCdMs) return true;
      // Same direction & nearly identical entry price (within 1.5%) within 24h -> still same setup!
      if (ageMs < closedCooloffMs && prev.entryPrice && log.entryPrice > 0) {
        const priceDiffPct = Math.abs(log.entryPrice - prev.entryPrice) / prev.entryPrice;
        if (priceDiffPct < 0.015) return true;
      }
      return false;
    });
    if (dupLog) {
      return `Sinyal identik sudah pernah dikirim ke Telegram`;
    }
  }

  return null;
}

/**
 * MAX-MERGE untuk scannerCooldowns saat Cloud Sync Pull
 * agar cooldown lokal yang baru tercatat TIDAK PERNAH terhapus oleh snapshot Cloud lama!
 */
export function mergeCooldownMaps(
  localMap: Record<string, number>,
  remoteMap?: Record<string, number>,
): Record<string, number> {
  const merged: Record<string, number> = { ...localMap };
  if (!remoteMap) return merged;
  for (const [k, ts] of Object.entries(remoteMap)) {
    if (typeof ts !== 'number' || !Number.isFinite(ts)) continue;
    merged[k] = Math.max(merged[k] ?? 0, ts);
  }
  return merged;
}

/**
 * UNION-MERGE untuk scannerLogs saat Cloud Sync Pull (dedupe by id, preserves telegramSent=true).
 */
export function mergeScannerLogs(
  localLogs: AutoSignalLog[],
  remoteLogs?: AutoSignalLog[],
): AutoSignalLog[] {
  if (!Array.isArray(remoteLogs)) return localLogs;
  const byId = new Map<string, AutoSignalLog>();
  for (const l of remoteLogs) {
    if (l?.id) byId.set(l.id, l);
  }
  for (const l of localLogs) {
    if (!l?.id) continue;
    const existing = byId.get(l.id);
    if (!existing) {
      byId.set(l.id, l);
    } else {
      byId.set(l.id, {
        ...existing,
        ...l,
        telegramSent: Boolean(existing.telegramSent || l.telegramSent),
        savedToJournal: Boolean(existing.savedToJournal || l.savedToJournal),
      });
    }
  }
  return Array.from(byId.values())
    .sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0))
    .slice(0, 60);
}
