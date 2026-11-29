import type {
  GeneralHlWhaleMove,
  HlCachedPosition,
  HyperliquidWhaleSnapshot,
  SpotHolding,
  SpotSetup,
  TradeDirection,
  TradeSetup,
  WhaleMoveAction,
  WhaleSetupAlert,
  WhaleSetupRelation,
} from '../types';

const SETUP_WHALE_COOLDOWN_MS = 2 * 3600 * 1000; // 2 hours per (wallet, coin, action, dir)
const GENERAL_WHALE_COOLDOWN_MS = 6 * 3600 * 1000; // 6 hours for general mega whale moves

function normalizeBaseAsset(raw: string): string {
  const clean = raw.trim().toUpperCase().replace(/USDT$/, '');
  if (clean.startsWith('1000') && clean.length > 4) return clean.slice(4);
  if (clean.startsWith('K') && clean.length > 4 && ['KPEPE', 'KSHIB', 'KBONK', 'KFLOKI', 'KLUNC'].includes(clean)) {
    return clean.slice(1);
  }
  return clean;
}

function posKey(address: string, coin: string): string {
  return `${address.trim().toLowerCase()}:${coin.trim().toUpperCase()}`;
}

/**
 * Builds an updated Hyperliquid whale positions cache.
 * Preserves cached entries for wallets that temporarily failed to fetch so a network timeout
 * NEVER triggers false "Whale CLOSE" alerts.
 */
export function buildHlPositionsCache(
  snapshots: HyperliquidWhaleSnapshot[],
  prevCache?: Record<string, HlCachedPosition>,
): Record<string, HlCachedPosition> {
  if (snapshots.length === 0) {
    return prevCache ? { ...prevCache } : {};
  }

  const fetchedAddresses = new Set(snapshots.map((s) => s.address.trim().toLowerCase()));
  const next: Record<string, HlCachedPosition> = {};

  // Keep positions of wallets that weren't in this fetch batch (timeout protection)
  if (prevCache) {
    for (const [key, val] of Object.entries(prevCache)) {
      const addr = key.split(':')[0]?.toLowerCase() ?? '';
      if (addr && !fetchedAddresses.has(addr)) {
        next[key] = val;
      }
    }
  }

  for (const snap of snapshots) {
    for (const pos of snap.positions) {
      const key = posKey(snap.address, pos.coin);
      next[key] = {
        direction: pos.direction,
        notionalUsd: pos.positionValueUsd,
        entryPx: pos.entryPx,
        label: snap.label,
        symbol: pos.symbol,
      };
    }
  }

  return next;
}

interface UserCoinExposure {
  baseAsset: string;
  symbol: string;
  direction: TradeDirection;
  contextLabel: string;
}

function collectUserExposures(
  futuresSetups: TradeSetup[],
  spotSetups: SpotSetup[],
  spotHoldings: SpotHolding[],
): Map<string, UserCoinExposure> {
  const map = new Map<string, UserCoinExposure>();

  // 1) Highest priority: Active Futures setups (Running before Waiting)
  const activeFutures = [...futuresSetups]
    .filter((s) => s.status === 'Running' || s.status === 'Waiting')
    .sort((a, b) => (a.status === 'Running' ? -1 : 1) - (b.status === 'Running' ? -1 : 1));

  for (const f of activeFutures) {
    const base = normalizeBaseAsset(f.baseAsset || f.symbol);
    if (!map.has(base)) {
      map.set(base, {
        baseAsset: base,
        symbol: f.symbol,
        direction: f.direction,
        contextLabel: `Futures ${f.direction} · ${f.status}`,
      });
    }
  }

  // 2) Active Spot DCA setups
  for (const s of spotSetups) {
    if (s.status !== 'Running' && s.status !== 'Waiting') continue;
    const base = normalizeBaseAsset(s.baseAsset || s.symbol);
    if (!map.has(base)) {
      map.set(base, {
        baseAsset: base,
        symbol: s.symbol,
        direction: 'LONG',
        contextLabel: `Spot DCA · ${s.status}`,
      });
    }
  }

  // 3) Spot Portfolio Holdings
  for (const h of spotHoldings) {
    if (h.quantity <= 0) continue;
    const base = normalizeBaseAsset(h.baseAsset || h.symbol);
    if (!map.has(base)) {
      map.set(base, {
        baseAsset: base,
        symbol: h.symbol,
        direction: 'LONG',
        contextLabel: 'Holding Spot',
      });
    }
  }

  return map;
}

function classifyRelation(
  action: WhaleMoveAction,
  whaleDirection: TradeDirection,
  userDirection: TradeDirection,
): {
  relation: WhaleSetupRelation;
  severity: 'HIGH' | 'MEDIUM' | 'INFO';
  actionAdvice: string;
} {
  const sameSide = whaleDirection === userDirection;

  if (action === 'CLOSE' || action === 'TRIM') {
    if (sameSide) {
      return {
        relation: 'CLOSE_SAME_SIDE',
        severity: 'HIGH',
        actionAdvice:
          action === 'TRIM'
            ? 'Whale pangkas ≥60% posisi searah Anda — pertimbangkan TP parsial atau geser SL ke BE.'
            : 'Whale tutup posisi searah Anda — pertimbangkan amankan profit sebagian atau geser SL ke BE.',
      };
    }
    return {
      relation: 'CLOSE_OPPOSITE_SIDE',
      severity: 'INFO',
      actionAdvice: 'Tekanan whale arah lawan mereda — pertahankan plan TP/SL sesuai skenario.',
    };
  }

  // OPEN or FLIP
  if (!sameSide) {
    return {
      relation: 'OPEN_OPPOSITE_SIDE',
      severity: 'HIGH',
      actionAdvice:
        action === 'FLIP'
          ? 'Whale balik arah melawan setup Anda — waspada pembalikan, perketat SL atau kurangi risiko.'
          : 'Whale baru buka posisi melawan setup Anda — pantau ketat & jangan geser SL lebih lebar.',
    };
  }

  return {
    relation: 'OPEN_SAME_SIDE',
    severity: 'MEDIUM',
    actionAdvice: 'Konfluensi whale searah setup Anda — ikuti plan entry/TP dengan disiplin risk.',
  };
}

export interface DetectWhaleSetupMovesInput {
  prevCache?: Record<string, HlCachedPosition>;
  currentSnapshots: HyperliquidWhaleSnapshot[];
  futuresSetups: TradeSetup[];
  spotSetups: SpotSetup[];
  spotHoldings?: SpotHolding[];
  cooldowns?: Record<string, number>;
  nowMs?: number;
  minMatchUsd?: number;
}

export interface DetectWhaleSetupMovesResult {
  setupAlerts: WhaleSetupAlert[];
  generalMoves: GeneralHlWhaleMove[];
}

/**
 * Compares live Hyperliquid Perpetual Whale snapshots against the previous cache to detect:
 * 1) Setup-Matched Alerts (OPEN / CLOSE / FLIP / TRIM >=60%) on any coin in user's active
 *    Futures Setups, Spot Setups, or Spot Portfolio Holdings (threshold default $250K).
 * 2) General Mega Whale Moves on non-setup coins (OPEN >= $1M, FLIP >= $500K, CLOSE >= $1.5M).
 */
export function detectWhaleSetupMoves({
  prevCache,
  currentSnapshots,
  futuresSetups,
  spotSetups,
  spotHoldings = [],
  cooldowns = {},
  nowMs = Date.now(),
  minMatchUsd = 250_000,
}: DetectWhaleSetupMovesInput): DetectWhaleSetupMovesResult {
  if (!prevCache || Object.keys(prevCache).length === 0 || currentSnapshots.length === 0) {
    return { setupAlerts: [], generalMoves: [] };
  }

  const exposures = collectUserExposures(futuresSetups, spotSetups, spotHoldings);
  const fetchedWallets = new Map<string, HyperliquidWhaleSnapshot>();
  const currentPosLookup = new Map<
    string,
    { snap: HyperliquidWhaleSnapshot; pos: HyperliquidWhaleSnapshot['positions'][number] }
  >();

  for (const snap of currentSnapshots) {
    const addr = snap.address.trim().toLowerCase();
    fetchedWallets.set(addr, snap);
    for (const pos of snap.positions) {
      currentPosLookup.set(posKey(addr, pos.coin), { snap, pos });
    }
  }

  const setupAlerts: WhaleSetupAlert[] = [];
  const generalMoves: GeneralHlWhaleMove[] = [];
  const alertedSetupCoins = new Set<string>();

  const isCoolingDown = (key: string, windowMs: number): boolean => {
    const lastTs = cooldowns[key];
    return typeof lastTs === 'number' && nowMs - lastTs < windowMs;
  };

  // A) Check OPEN, FLIP, and TRIM (>=60% size reduction) across currently open positions
  for (const [key, { snap, pos }] of currentPosLookup.entries()) {
    const prev = prevCache[key];
    const base = normalizeBaseAsset(pos.coin);
    const addrShort = snap.address.trim().toLowerCase().slice(0, 10);
    const exposure = exposures.get(base);

    const isFlip = Boolean(prev && prev.direction !== pos.direction);
    const isNew = !prev;
    const isMajorTrim = Boolean(
      prev &&
        prev.direction === pos.direction &&
        prev.notionalUsd >= Math.max(minMatchUsd * 2, 500_000) &&
        pos.positionValueUsd <= prev.notionalUsd * 0.4,
    );

    if (exposure) {
      let action: WhaleMoveAction | null = null;
      if (isFlip && pos.positionValueUsd >= minMatchUsd) action = 'FLIP';
      else if (isNew && pos.positionValueUsd >= minMatchUsd) action = 'OPEN';
      else if (isMajorTrim) action = 'TRIM';

      if (action) {
        const dedupeKey = `WHALE_GUARD:${addrShort}:${base}:${action}:${pos.direction}`;
        if (!isCoolingDown(dedupeKey, SETUP_WHALE_COOLDOWN_MS)) {
          const { relation, severity, actionAdvice } = classifyRelation(
            action,
            pos.direction,
            exposure.direction,
          );
          setupAlerts.push({
            dedupeKey,
            coin: base,
            symbol: exposure.symbol,
            whaleAddress: snap.address,
            whaleLabel: snap.label,
            action,
            whaleDirection: pos.direction,
            prevDirection: prev?.direction,
            notionalUsd: pos.positionValueUsd,
            prevNotionalUsd: prev?.notionalUsd,
            entryPx: pos.entryPx,
            leverage: pos.leverage,
            userContextLabel: exposure.contextLabel,
            userDirection: exposure.direction,
            relation,
            severity,
            actionAdvice,
          });
          alertedSetupCoins.add(base);
        }
      }
      continue;
    }

    // General non-setup mega whale OPEN / FLIP
    if (isFlip && pos.positionValueUsd >= 500_000) {
      const dedupeKey = `WHALE_GEN:${addrShort}:${base}:FLIP:${pos.direction}`;
      if (!isCoolingDown(dedupeKey, GENERAL_WHALE_COOLDOWN_MS)) {
        generalMoves.push({
          dedupeKey,
          coin: base,
          symbol: pos.symbol,
          whaleLabel: snap.label,
          action: 'FLIP',
          direction: pos.direction,
          prevDirection: prev?.direction,
          notionalUsd: pos.positionValueUsd,
          entryPx: pos.entryPx,
          leverage: pos.leverage,
        });
      }
    } else if (isNew && pos.positionValueUsd >= 1_000_000) {
      const dedupeKey = `WHALE_GEN:${addrShort}:${base}:OPEN:${pos.direction}`;
      if (!isCoolingDown(dedupeKey, GENERAL_WHALE_COOLDOWN_MS)) {
        generalMoves.push({
          dedupeKey,
          coin: base,
          symbol: pos.symbol,
          whaleLabel: snap.label,
          action: 'OPEN',
          direction: pos.direction,
          notionalUsd: pos.positionValueUsd,
          entryPx: pos.entryPx,
          leverage: pos.leverage,
        });
      }
    }
  }

  // B) Check FULL CLOSE (position existed in prevCache, wallet WAS fetched cleanly, position now gone)
  for (const [key, prev] of Object.entries(prevCache)) {
    if (currentPosLookup.has(key)) continue;
    const [addrRaw, coinRaw] = key.split(':');
    if (!addrRaw || !coinRaw) continue;

    // CRITICAL SAFETY: only emit CLOSE if this whale wallet responded in currentSnapshots!
    const snap = fetchedWallets.get(addrRaw.toLowerCase());
    if (!snap) continue;

    const base = normalizeBaseAsset(coinRaw);
    const addrShort = addrRaw.toLowerCase().slice(0, 10);
    const whaleLabel = snap.label || prev.label || `${addrShort}...`;
    const exposure = exposures.get(base);

    if (exposure && prev.notionalUsd >= minMatchUsd) {
      const dedupeKey = `WHALE_GUARD:${addrShort}:${base}:CLOSE:${prev.direction}`;
      if (!isCoolingDown(dedupeKey, SETUP_WHALE_COOLDOWN_MS)) {
        const { relation, severity, actionAdvice } = classifyRelation(
          'CLOSE',
          prev.direction,
          exposure.direction,
        );
        setupAlerts.push({
          dedupeKey,
          coin: base,
          symbol: exposure.symbol,
          whaleAddress: snap.address,
          whaleLabel,
          action: 'CLOSE',
          whaleDirection: prev.direction,
          prevDirection: prev.direction,
          notionalUsd: prev.notionalUsd,
          prevNotionalUsd: prev.notionalUsd,
          entryPx: prev.entryPx,
          userContextLabel: exposure.contextLabel,
          userDirection: exposure.direction,
          relation,
          severity,
          actionAdvice,
        });
        alertedSetupCoins.add(base);
      }
      continue;
    }

    // General non-setup mega whale full CLOSE (>= $1.5M)
    if (!alertedSetupCoins.has(base) && prev.notionalUsd >= 1_500_000) {
      const dedupeKey = `WHALE_GEN:${addrShort}:${base}:CLOSE:${prev.direction}`;
      if (!isCoolingDown(dedupeKey, GENERAL_WHALE_COOLDOWN_MS)) {
        generalMoves.push({
          dedupeKey,
          coin: base,
          symbol: prev.symbol || `${base}USDT`,
          whaleLabel,
          action: 'CLOSE',
          direction: prev.direction,
          notionalUsd: prev.notionalUsd,
          entryPx: prev.entryPx,
        });
      }
    }
  }

  const severityRank: Record<WhaleSetupAlert['severity'], number> = {
    HIGH: 0,
    MEDIUM: 1,
    INFO: 2,
  };

  setupAlerts.sort(
    (a, b) => severityRank[a.severity] - severityRank[b.severity] || b.notionalUsd - a.notionalUsd,
  );
  generalMoves.sort((a, b) => b.notionalUsd - a.notionalUsd);

  return {
    setupAlerts: setupAlerts.slice(0, 4),
    generalMoves: generalMoves.filter((m) => !alertedSetupCoins.has(m.coin)).slice(0, 3),
  };
}
