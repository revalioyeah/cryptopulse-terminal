import type {
  HyperliquidConsensusRow,
  HyperliquidFill,
  HyperliquidOpenOrder,
  HyperliquidWhalePosition,
  HyperliquidWhaleSnapshot,
  TrackedWhaleWallet,
} from '../../types';

const HYPERLIQUID_INFO_URL = 'https://api.hyperliquid.xyz/info';

/**
 * Curated verified high-capital active Hyperliquid Perpetual Whale wallets ($10M–$90M accounts
 * from Hyperliquid Mainnet Leaderboard). Users can also follow any custom 0x... wallet.
 */
export const DEFAULT_HYPERLIQUID_WHALES: Array<{ address: string; label: string }> = [
  { address: '0x7fdafde5cfb5465924316eced2d3715494c517d1', label: 'BobbyBigSize ($29M)' },
  { address: '0xecb63caa47c7c4e77f60f1ce858cf28dc2b82b00', label: 'HL Mega Whale #1 ($86M)' },
  { address: '0xdf954bbe619273a56e0cfa90dad8382195dc7d72', label: 'HL Smart Money #2 ($55M)' },
  { address: '0x45d26f28196d226497130c4bac709d808fed4029', label: 'HL Macro Whale #3 ($50M)' },
  { address: '0xfc27136e42af1732ddc9ce2605ea9bff1b9d9d', label: 'HL Perp Whale #4 ($40M)' },
  { address: '0x3dc908374e11623d8eb9f07dfc7a2e5e803a54b0', label: 'HL Swing Whale #5 ($30M)' },
  { address: '0x218a65e21eddeece7a9df38c6bbdd89f692b7da2', label: 'HL BTC Whale #6 ($13M)' },
  { address: '0xb695651daa495f59dd2725c6fe98322d8b51a92d', label: 'HL Alpha Whale #7 ($11M)' },
];

interface HlClearinghouseRaw {
  marginSummary?: {
    accountValue?: string;
    totalNtlPos?: string;
  };
  assetPositions?: Array<{
    position?: {
      coin?: string;
      szi?: string;
      entryPx?: string;
      positionValue?: string;
      unrealizedPnl?: string;
      returnOnEquity?: string;
      liquidationPx?: string | null;
      leverage?: { value?: number };
    };
  }>;
}

interface HlOpenOrderRaw {
  coin?: string;
  side?: string; // 'B' | 'A'
  limitPx?: string;
  sz?: string;
  timestamp?: number;
}

interface HlFillRaw {
  coin?: string;
  side?: string; // 'B' | 'A'
  dir?: string;
  px?: string;
  sz?: string;
  closedPnl?: string;
  time?: number;
}

async function postHlInfo<T>(body: Record<string, unknown>, timeoutMs = 6500): Promise<T | null> {
  const controller = new AbortController();
  const timer = globalThis.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(HYPERLIQUID_INFO_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  } finally {
    globalThis.clearTimeout(timer);
  }
}

function normalizeCoinToUsdtSymbol(coin: string): string {
  const clean = coin.trim().toUpperCase();
  if (clean.startsWith('K') && clean.length > 4) {
    return `${clean.slice(1)}USDT`;
  }
  return `${clean}USDT`;
}

/**
 * Mengambil posisi perpetual LIVE (Coin, LONG/SHORT, Size USD, Entry, Leverage, Liq, Unrealized PnL)
 * untuk seluruh dompet Hyperliquid Whale (default + custom user) — 100% gratis, CORS *, tanpa API key.
 */
export async function fetchHyperliquidWhaleSnapshots(
  customWallets: TrackedWhaleWallet[] = [],
): Promise<HyperliquidWhaleSnapshot[]> {
  const mergedWallets: Array<{ address: string; label: string; isCustom: boolean }> = [];
  const seen = new Set<string>();

  for (const w of customWallets) {
    if (w.kind !== 'HYPERLIQUID') continue;
    const addr = w.address.trim().toLowerCase();
    if (!/^0x[a-f0-9]{40}$/.test(addr) || seen.has(addr)) continue;
    seen.add(addr);
    mergedWallets.push({ address: addr, label: w.label || `${addr.slice(0, 8)}...`, isCustom: true });
  }

  for (const w of DEFAULT_HYPERLIQUID_WHALES) {
    const addr = w.address.trim().toLowerCase();
    if (!/^0x[a-f0-9]{40}$/.test(addr) || seen.has(addr)) continue;
    seen.add(addr);
    mergedWallets.push({ address: addr, label: w.label, isCustom: false });
  }

  const results: HyperliquidWhaleSnapshot[] = [];
  // Fetch in batches of 4 to stay snappy and polite to Hyperliquid public node
  for (let i = 0; i < mergedWallets.length; i += 4) {
    const batch = mergedWallets.slice(i, i + 4);
    const settled = await Promise.all(
      batch.map(async (wallet) => {
        const raw = await postHlInfo<HlClearinghouseRaw>({
          type: 'clearinghouseState',
          user: wallet.address,
        });
        if (!raw) return null;

        const accountValueUsd = Number.parseFloat(raw.marginSummary?.accountValue ?? '0') || 0;
        const positions: HyperliquidWhalePosition[] = [];

        for (const item of raw.assetPositions ?? []) {
          const p = item.position;
          if (!p?.coin) continue;
          const szi = Number.parseFloat(p.szi ?? '0');
          const posVal = Math.abs(Number.parseFloat(p.positionValue ?? '0'));
          if (!Number.isFinite(szi) || szi === 0 || !Number.isFinite(posVal) || posVal < 10_000) {
            continue;
          }
          const entryPx = Number.parseFloat(p.entryPx ?? '0') || 0;
          const upnl = Number.parseFloat(p.unrealizedPnl ?? '0') || 0;
          const roe = (Number.parseFloat(p.returnOnEquity ?? '0') || 0) * 100;
          const liqRaw = p.liquidationPx ? Number.parseFloat(p.liquidationPx) : Number.NaN;

          positions.push({
            coin: p.coin.toUpperCase(),
            symbol: normalizeCoinToUsdtSymbol(p.coin),
            direction: szi > 0 ? 'LONG' : 'SHORT',
            size: Math.abs(szi),
            positionValueUsd: Math.round(posVal),
            entryPx,
            leverage: p.leverage?.value ?? 1,
            liquidationPx: Number.isFinite(liqRaw) && liqRaw > 0 ? liqRaw : null,
            unrealizedPnl: Math.round(upnl),
            returnOnEquityPct: Number(roe.toFixed(1)),
          });
        }

        positions.sort((a, b) => b.positionValueUsd - a.positionValueUsd);
        const totalNotionalUsd = positions.reduce((acc, p) => acc + p.positionValueUsd, 0);
        const totalUnrealizedPnl = positions.reduce((acc, p) => acc + p.unrealizedPnl, 0);

        return {
          address: wallet.address,
          label: wallet.label,
          isCustom: wallet.isCustom,
          accountValueUsd: Math.round(accountValueUsd),
          totalNotionalUsd,
          totalUnrealizedPnl,
          positions,
        } satisfies HyperliquidWhaleSnapshot;
      }),
    );

    for (const item of settled) {
      if (item && (item.isCustom || item.positions.length > 0)) {
        results.push(item);
      }
    }
  }

  return results.sort((a, b) => {
    if (Boolean(a.isCustom) !== Boolean(b.isCustom)) return a.isCustom ? -1 : 1;
    return b.totalNotionalUsd - a.totalNotionalUsd;
  });
}

/**
 * Mengambil Open Limit Orders & Riwayat Eksekusi Terbaru (`userFills`) untuk 1 dompet whale Hyperliquid.
 */
export async function fetchHyperliquidWalletDetail(address: string): Promise<{
  openOrders: HyperliquidOpenOrder[];
  recentFills: HyperliquidFill[];
}> {
  const clean = address.trim().toLowerCase();
  if (!/^0x[a-f0-9]{40}$/.test(clean)) {
    return { openOrders: [], recentFills: [] };
  }

  const [ordersRaw, fillsRaw] = await Promise.all([
    postHlInfo<HlOpenOrderRaw[]>({ type: 'openOrders', user: clean }),
    postHlInfo<HlFillRaw[]>({ type: 'userFills', user: clean }),
  ]);

  const openOrders: HyperliquidOpenOrder[] = (Array.isArray(ordersRaw) ? ordersRaw : [])
    .map((o) => {
      const limitPx = Number.parseFloat(o.limitPx ?? '0') || 0;
      const size = Number.parseFloat(o.sz ?? '0') || 0;
      return {
        coin: (o.coin ?? '').toUpperCase(),
        side: (o.side === 'B' ? 'BUY' : 'SELL') as 'BUY' | 'SELL',
        limitPx,
        size,
        notionalUsd: Math.round(limitPx * size),
        timestamp: o.timestamp ?? Date.now(),
      };
    })
    .filter((o) => o.coin && o.notionalUsd >= 1_000)
    .sort((a, b) => b.notionalUsd - a.notionalUsd)
    .slice(0, 12);

  const recentFills: HyperliquidFill[] = (Array.isArray(fillsRaw) ? fillsRaw : [])
    .slice(0, 25)
    .map((f) => {
      const price = Number.parseFloat(f.px ?? '0') || 0;
      const size = Number.parseFloat(f.sz ?? '0') || 0;
      return {
        coin: (f.coin ?? '').toUpperCase(),
        side: (f.side === 'B' ? 'BUY' : 'SELL') as 'BUY' | 'SELL',
        dir: f.dir ?? '',
        price,
        size,
        notionalUsd: Math.round(price * size),
        closedPnl: Math.round(Number.parseFloat(f.closedPnl ?? '0') || 0),
        timestamp: f.time ?? Date.now(),
      };
    })
    .filter((f) => f.coin && f.notionalUsd >= 1_000)
    .slice(0, 12);

  return { openOrders, recentFills };
}

/**
 * Mengagregasi konsensus eksposur LONG vs SHORT ($) dari seluruh dompet whale Hyperliquid per koin.
 */
export function computeHyperliquidConsensus(
  snapshots: HyperliquidWhaleSnapshot[],
): HyperliquidConsensusRow[] {
  const map = new Map<
    string,
    { coin: string; symbol: string; longUsd: number; shortUsd: number; longCount: number; shortCount: number }
  >();

  for (const snap of snapshots) {
    for (const pos of snap.positions) {
      const cur = map.get(pos.coin) ?? {
        coin: pos.coin,
        symbol: pos.symbol,
        longUsd: 0,
        shortUsd: 0,
        longCount: 0,
        shortCount: 0,
      };
      if (pos.direction === 'LONG') {
        cur.longUsd += pos.positionValueUsd;
        cur.longCount += 1;
      } else {
        cur.shortUsd += pos.positionValueUsd;
        cur.shortCount += 1;
      }
      map.set(pos.coin, cur);
    }
  }

  return Array.from(map.values())
    .map((row) => {
      const total = row.longUsd + row.shortUsd;
      const dominantSide: 'LONG' | 'SHORT' = row.longUsd >= row.shortUsd ? 'LONG' : 'SHORT';
      const dominantVal = dominantSide === 'LONG' ? row.longUsd : row.shortUsd;
      return {
        ...row,
        dominantSide,
        dominancePct: total > 0 ? Number(((dominantVal / total) * 100).toFixed(1)) : 50,
      };
    })
    .sort((a, b) => b.longUsd + b.shortUsd - (a.longUsd + a.shortUsd))
    .slice(0, 10);
}

/**
 * Mencari agregasi konsensus Hyperliquid Whale khusus untuk satu symbol (mis. BTCUSDT / FILUSDT)
 * tanpa dibatasi top-10 global, sehingga halaman Analisa selalu menampilkan data whale koin aktif.
 */
export function findHyperliquidConsensusForSymbol(
  snapshots: HyperliquidWhaleSnapshot[],
  symbol: string,
): HyperliquidConsensusRow | null {
  const target = symbol.trim().toUpperCase();
  let coin = '';
  let longUsd = 0;
  let shortUsd = 0;
  let longCount = 0;
  let shortCount = 0;

  for (const snap of snapshots) {
    for (const pos of snap.positions) {
      if (pos.symbol.toUpperCase() !== target) continue;
      if (!coin) coin = pos.coin;
      if (pos.direction === 'LONG') {
        longUsd += pos.positionValueUsd;
        longCount += 1;
      } else {
        shortUsd += pos.positionValueUsd;
        shortCount += 1;
      }
    }
  }

  const total = longUsd + shortUsd;
  if (total <= 0) return null;
  const dominantSide: 'LONG' | 'SHORT' = longUsd >= shortUsd ? 'LONG' : 'SHORT';
  const dominantVal = dominantSide === 'LONG' ? longUsd : shortUsd;
  return {
    coin: coin || target.replace(/USDT$/, ''),
    symbol: target,
    longUsd,
    shortUsd,
    longCount,
    shortCount,
    dominantSide,
    dominancePct: Number(((dominantVal / total) * 100).toFixed(1)),
  };
}
