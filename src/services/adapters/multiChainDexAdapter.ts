export type MultiChainId = 'arbitrum' | 'base' | 'solana' | 'optimism';

export interface MultiChainDexTokenFlow {
  chainId: MultiChainId;
  chainLabel: string;
  baseAsset: string;
  symbol: string;
  tokenName: string;
  dexId: string;
  priceUsd: number;
  liquidityUsd: number;
  volume24hUsd: number;
  buys1h: number;
  sells1h: number;
  buys24h: number;
  sells24h: number;
  buyPressurePct: number; // 0-100
  priceChange24h: number;
  verdict: 'AKUMULASI' | 'DISTRIBUSI' | 'SEIMBANG';
  dexUrl: string;
}

interface DexPairRaw {
  chainId?: string;
  dexId?: string;
  url?: string;
  baseToken?: { address?: string; name?: string; symbol?: string };
  priceUsd?: string;
  txns?: {
    h1?: { buys?: number; sells?: number };
    h24?: { buys?: number; sells?: number };
  };
  volume?: { h24?: number };
  priceChange?: { h24?: number };
  liquidity?: { usd?: number };
}

interface DexResponseRaw {
  pairs?: DexPairRaw[];
}

const CHAIN_META: Record<MultiChainId, { label: string }> = {
  arbitrum: { label: 'Arbitrum' },
  base: { label: 'Base' },
  solana: { label: 'Solana' },
  optimism: { label: 'Optimism' },
};

/**
 * Curated top liquid L2 & Solana ecosystem token contracts monitored on DEX (zero API key, CORS *).
 */
const WATCHED_MULTICHAIN_TOKENS: Array<{
  chainId: MultiChainId;
  address: string;
  baseAsset: string;
}> = [
  // Arbitrum
  { chainId: 'arbitrum', address: '0x912CE59144191C1204E64559FE8253a0e49E6548', baseAsset: 'ARB' },
  { chainId: 'arbitrum', address: '0x0c880f6761F1af8d9Aa9C466984b80DAb9a8c9e8', baseAsset: 'PENDLE' },
  { chainId: 'arbitrum', address: '0xfc5A1A6EB076a2C7aD06eD22C90d7E710E35ad0a', baseAsset: 'GMX' },
  // Base
  { chainId: 'base', address: '0x940181a94A35A4569E4529A3CDfB74e38FD98631', baseAsset: 'AERO' },
  { chainId: 'base', address: '0x0b3e328455c4059EEb9e3f84b5543F74E24e7E1b', baseAsset: 'VIRTUAL' },
  { chainId: 'base', address: '0x532f27101965dd16442E59d40670FaF5eBB142E4', baseAsset: 'BRETT' },
  // Optimism
  { chainId: 'optimism', address: '0x4200000000000000000000000000000000000042', baseAsset: 'OP' },
  // Solana
  { chainId: 'solana', address: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN', baseAsset: 'JUP' },
  { chainId: 'solana', address: '4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R', baseAsset: 'RAY' },
  { chainId: 'solana', address: 'EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm', baseAsset: 'WIF' },
  { chainId: 'solana', address: 'HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3', baseAsset: 'PYTH' },
  { chainId: 'solana', address: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263', baseAsset: 'BONK' },
];

let cachedFlows: { fetchedAt: number; items: MultiChainDexTokenFlow[] } | null = null;

/**
 * Mengambil arus beli/jual DEX real-time untuk token-token unggulan Arbitrum, Base, Optimism, & Solana
 * langsung dari DexScreener Public API (gratis, CORS *, tanpa API key).
 */
export async function fetchMultiChainDexFlows(
  forceRefresh = false,
): Promise<MultiChainDexTokenFlow[]> {
  const now = Date.now();
  if (!forceRefresh && cachedFlows && now - cachedFlows.fetchedAt < 120_000) {
    return cachedFlows.items;
  }

  const addresses = WATCHED_MULTICHAIN_TOKENS.map((t) => t.address).join(',');
  const controller = new AbortController();
  const timer = globalThis.setTimeout(() => controller.abort(), 8000);

  try {
    const res = await fetch(`https://api.dexscreener.com/latest/dex/tokens/${addresses}`, {
      signal: controller.signal,
    });
    if (!res.ok) return cachedFlows?.items ?? [];
    const data = (await res.json()) as DexResponseRaw;
    const pairs = Array.isArray(data.pairs) ? data.pairs : [];

    // Pick the deepest-liquidity pair per watched token on its native chain
    const bestByKey = new Map<string, DexPairRaw>();
    const watchLookup = new Map(
      WATCHED_MULTICHAIN_TOKENS.map((w) => [`${w.chainId}:${w.address.toLowerCase()}`, w]),
    );

    for (const p of pairs) {
      const chain = p.chainId as MultiChainId | undefined;
      const addr = p.baseToken?.address?.toLowerCase();
      if (!chain || !addr) continue;
      const key = `${chain}:${addr}`;
      if (!watchLookup.has(key)) continue;

      const liq = p.liquidity?.usd ?? 0;
      const prev = bestByKey.get(key);
      if (!prev || liq > (prev.liquidity?.usd ?? 0)) {
        bestByKey.set(key, p);
      }
    }

    const items: MultiChainDexTokenFlow[] = [];
    for (const [key, pair] of bestByKey.entries()) {
      const meta = watchLookup.get(key);
      if (!meta) continue;
      const buys1h = pair.txns?.h1?.buys ?? 0;
      const sells1h = pair.txns?.h1?.sells ?? 0;
      const buys24h = pair.txns?.h24?.buys ?? 0;
      const sells24h = pair.txns?.h24?.sells ?? 0;
      const total24 = buys24h + sells24h;
      const buyPressurePct = total24 > 0 ? Math.round((buys24h / total24) * 100) : 50;

      const verdict: MultiChainDexTokenFlow['verdict'] =
        buyPressurePct >= 55 ? 'AKUMULASI' : buyPressurePct <= 45 ? 'DISTRIBUSI' : 'SEIMBANG';

      items.push({
        chainId: meta.chainId,
        chainLabel: CHAIN_META[meta.chainId].label,
        baseAsset: meta.baseAsset,
        symbol: `${meta.baseAsset}USDT`,
        tokenName: pair.baseToken?.name || meta.baseAsset,
        dexId: pair.dexId || 'DEX',
        priceUsd: Number.parseFloat(pair.priceUsd ?? '0') || 0,
        liquidityUsd: pair.liquidity?.usd ?? 0,
        volume24hUsd: pair.volume?.h24 ?? 0,
        buys1h,
        sells1h,
        buys24h,
        sells24h,
        buyPressurePct,
        priceChange24h: pair.priceChange?.h24 ?? 0,
        verdict,
        dexUrl: pair.url || `https://dexscreener.com/${meta.chainId}/${meta.address}`,
      });
    }

    items.sort((a, b) => b.volume24hUsd - a.volume24hUsd);
    if (items.length > 0) {
      cachedFlows = { fetchedAt: now, items };
    }
    return items;
  } catch {
    return cachedFlows?.items ?? [];
  } finally {
    globalThis.clearTimeout(timer);
  }
}
