import type { Coin, OnChainSpotWhaleEvent } from '../../types';
import type { ChainId } from './whaleWalletInspector';

/**
 * Multi-Chain Whale & Fresh-Wallet Auto-Discovery Engine (100% gratis, CORS *).
 *
 * Dirancang khusus untuk mendeteksi dompet bandar "diam-diam" seperti:
 * 1. Fresh Wallet / Insider / Cold Storage (nonce rendah ≤ 15, baru diisi dana besar tanpa setor balik ke bursa)
 * 2. Multi-Chain Whale (terdeteksi akumulasi di 1 jaringan & ternyata juga memegang aset di ETH/AVAX/BSC/HyperEVM)
 * 3. BNB Chain (BSC) DEX / Alpha Whale (pembeli net besar di pool tren BSC, bebas bot arbitrase lewat filter EOA + net-buy)
 * 4. Repeat Accumulator di Ethereum + Avalanche + BNB Chain (Binance Hot Outflow)
 */

const NODEREAL_BSC_API = 'https://bsc-mainnet.nodereal.io/v1/64a9df0874fb4a93b9d0a3849de012d3';
const GECKOTERMINAL_API = 'https://api.geckoterminal.com/api/v2';

const RPC_BY_CHAIN = {
  ETH: 'https://ethereum-rpc.publicnode.com',
  AVAX: 'https://api.avax.network/ext/bc/C/rpc',
  BSC: NODEREAL_BSC_API,
  HYPEREVM: 'https://rpc.hyperliquid.xyz/evm',
} as const;

const STABLE_OR_NATIVE_SKIP = new Set([
  'USDT', 'USDC', 'WBNB', 'BNB', 'BUSD', 'FDUSD', 'USD1', 'USDE', 'SUSDE', 'DAI',
  'WETH', 'ETH', 'BTCB', 'WBTC', 'STETH', 'WSTETH', 'BSC-USD', 'TUSD', 'EURC',
]);

const BSC_BINANCE_HOT_WALLETS = [
  { label: 'Binance BSC Hot 6', address: '0x8894e0a0c962cb723c1976a4421c95949be2d4e3' },
  { label: 'Binance BSC Hot 16', address: '0x5a52e96bacdabb82fd05763e25335261b270efcb' },
];

export interface DiscoveredWhaleCoin {
  baseAsset: string;
  symbol: string;
  totalUsd: number;
  isBinanceTradable: boolean;
  contractAddress?: string;
  logoUrl?: string;
}

export interface DiscoveredWhaleAccount {
  address: string;
  primaryChain: 'ETH' | 'AVAX' | 'BSC';
  activeChains: ChainId[];
  totalUsd: number;
  txCount: number;
  coins: DiscoveredWhaleCoin[];
  sources: string[];
  latestAt: number;
  nonce: number | null;
  isFreshWallet: boolean;
  isUltraFresh: boolean;
  isMultiChain: boolean;
  isDexAlpha: boolean;
  alphaScore: number;
  tags: string[];
}

interface GeckoPoolItem {
  attributes?: {
    address?: string;
    name?: string;
    reserve_in_usd?: string;
    volume_usd?: { h24?: string };
    base_token_price_usd?: string;
  };
  relationships?: {
    base_token?: { data?: { id?: string } };
  };
}

interface GeckoIncludedToken {
  id?: string;
  attributes?: {
    address?: string;
    symbol?: string;
    name?: string;
    image_url?: string | null;
  };
}

interface GeckoPoolsResponse {
  data?: GeckoPoolItem[];
  included?: GeckoIncludedToken[];
}

interface GeckoTradeItem {
  attributes?: {
    kind?: string; // 'buy' | 'sell'
    volume_in_usd?: string;
    tx_from_address?: string;
    block_timestamp?: string;
  };
}

interface GeckoTradesResponse {
  data?: GeckoTradeItem[];
}

interface NodeRealTransfer {
  to?: string;
  value?: string;
  asset?: string;
  contractAddress?: string;
  decimal?: string;
  blockTimeStamp?: number;
}

async function fetchJsonSafe<T>(url: string, timeoutMs = 6000): Promise<T | null> {
  const controller = new AbortController();
  const timer = globalThis.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  } finally {
    globalThis.clearTimeout(timer);
  }
}

async function postRpc<T>(rpcUrl: string, body: unknown, timeoutMs = 5000): Promise<T | null> {
  const controller = new AbortController();
  const timer = globalThis.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(rpcUrl, {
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

function parseHexOrDecInt(raw: string | undefined, fallback = 18): number {
  if (!raw) return fallback;
  const s = raw.trim();
  const n = s.startsWith('0x') || s.startsWith('0X')
    ? Number.parseInt(s, 16)
    : Number.parseInt(s, 10);
  return Number.isFinite(n) ? n : fallback;
}

function hexWeiToFloat(hexOrDec: string | undefined, decimals: number): number {
  if (!hexOrDec) return 0;
  try {
    const raw = BigInt(hexOrDec);
    const d = Math.min(Math.max(decimals, 0), 30);
    if (d <= 6) return Number(raw) / 10 ** d;
    const base = 10n ** BigInt(d);
    const scale = 10n ** BigInt(d - 6);
    return Number(raw / base) + Number((raw % base) / scale) / 1e6;
  } catch {
    return 0;
  }
}

async function profileCandidateRpc(
  address: string,
  primaryChain: 'ETH' | 'AVAX' | 'BSC',
): Promise<{ isEoa: boolean; nonce: number | null; extraChains: ChainId[] }> {
  const primaryRpc = RPC_BY_CHAIN[primaryChain];
  const [codeRes, nonceRes, ethBal, avaxBal, bscBal, hlEvmBal] = await Promise.all([
    postRpc<{ result?: string }>(primaryRpc, {
      jsonrpc: '2.0',
      method: 'eth_getCode',
      params: [address, 'latest'],
      id: 1,
    }),
    postRpc<{ result?: string }>(primaryRpc, {
      jsonrpc: '2.0',
      method: 'eth_getTransactionCount',
      params: [address, 'latest'],
      id: 2,
    }),
    primaryChain === 'ETH'
      ? Promise.resolve(null)
      : postRpc<{ result?: string }>(RPC_BY_CHAIN.ETH, {
          jsonrpc: '2.0',
          method: 'eth_getBalance',
          params: [address, 'latest'],
          id: 3,
        }),
    primaryChain === 'AVAX'
      ? Promise.resolve(null)
      : postRpc<{ result?: string }>(RPC_BY_CHAIN.AVAX, {
          jsonrpc: '2.0',
          method: 'eth_getBalance',
          params: [address, 'latest'],
          id: 4,
        }),
    primaryChain === 'BSC'
      ? Promise.resolve(null)
      : postRpc<{ result?: string }>(RPC_BY_CHAIN.BSC, {
          jsonrpc: '2.0',
          method: 'eth_getBalance',
          params: [address, 'latest'],
          id: 5,
        }),
    postRpc<{ result?: string }>(RPC_BY_CHAIN.HYPEREVM, {
      jsonrpc: '2.0',
      method: 'eth_getBalance',
      params: [address, 'latest'],
      id: 6,
    }),
  ]);

  // If RPC failed to return code, don't reject blindly for ETH/AVAX exchange withdrawals
  const isEoa = codeRes?.result ? codeRes.result === '0x' : true;
  const nonce =
    nonceRes?.result && nonceRes.result.startsWith('0x')
      ? Number.parseInt(nonceRes.result, 16)
      : null;

  const extraChains: ChainId[] = [];
  if (hexWeiToFloat(ethBal?.result, 18) >= 0.05) extraChains.push('ETH');
  if (hexWeiToFloat(avaxBal?.result, 18) >= 15) extraChains.push('AVAX');
  if (hexWeiToFloat(bscBal?.result, 18) >= 0.15) extraChains.push('BSC');
  if (hexWeiToFloat(hlEvmBal?.result, 18) >= 2) extraChains.push('HYPEREVM');

  return { isEoa, nonce, extraChains };
}

interface RawCandidate {
  address: string;
  primaryChain: 'ETH' | 'AVAX' | 'BSC';
  totalUsd: number;
  txCount: number;
  coins: Map<string, DiscoveredWhaleCoin>;
  sources: Set<string>;
  latestAt: number;
  isDexAlpha: boolean;
}

/**
 * Memindai pembeli NET besar di pool tren & volume tinggi BNB Chain (BSC) via GeckoTerminal,
 * sekaligus penarikan BEP-20 besar dari Binance BSC Hot Wallets via NodeReal.
 */
async function scanBscWhaleCandidates(
  coinsMap: Record<string, Coin>,
): Promise<RawCandidate[]> {
  const byAddr = new Map<string, RawCandidate>();

  const upsert = (
    address: string,
    coin: DiscoveredWhaleCoin,
    usd: number,
    source: string,
    ts: number,
    isDexAlpha: boolean,
  ) => {
    if (!/^0x[a-fA-F0-9]{40}$/.test(address)) return;
    const key = address.toLowerCase();
    let cur = byAddr.get(key);
    if (!cur) {
      cur = {
        address,
        primaryChain: 'BSC',
        totalUsd: 0,
        txCount: 0,
        coins: new Map(),
        sources: new Set(),
        latestAt: ts,
        isDexAlpha,
      };
      byAddr.set(key, cur);
    }
    cur.totalUsd += usd;
    cur.txCount += 1;
    cur.sources.add(source);
    cur.latestAt = Math.max(cur.latestAt, ts);
    if (isDexAlpha) cur.isDexAlpha = true;

    const cKey = coin.baseAsset.toUpperCase();
    const prevCoin = cur.coins.get(cKey);
    if (!prevCoin) cur.coins.set(cKey, { ...coin, totalUsd: usd });
    else prevCoin.totalUsd += usd;
  };

  // 1) GeckoTerminal BSC Trending + Top Volume Pools -> Net Whale Buyers
  const [trendingRes, topVolRes, ...hotWalletRes] = await Promise.all([
    fetchJsonSafe<GeckoPoolsResponse>(
      `${GECKOTERMINAL_API}/networks/bsc/trending_pools?include=base_token`,
      6500,
    ),
    fetchJsonSafe<GeckoPoolsResponse>(
      `${GECKOTERMINAL_API}/networks/bsc/pools?sort=h24_volume_usd_desc&include=base_token&page=1`,
      6500,
    ),
    ...BSC_BINANCE_HOT_WALLETS.map((hw) =>
      postRpc<{ result?: { transfers?: NodeRealTransfer[] } }>(
        NODEREAL_BSC_API,
        {
          jsonrpc: '2.0',
          method: 'nr_getAssetTransfers',
          params: [{ fromAddress: hw.address, category: ['20'], maxCount: '0x20', order: 'desc' }],
          id: 1,
        },
        6500,
      ).then((res) => ({ label: hw.label, transfers: res?.result?.transfers ?? [] })),
    ),
  ]);

  // Process Binance BSC Hot Wallet BEP-20 withdrawals (strict Binance-listed tokens only)
  for (const hw of hotWalletRes) {
    for (const tx of hw.transfers) {
      const sym = (tx.asset ?? '').trim().toUpperCase();
      if (!sym || !/^[A-Z0-9]{2,10}$/.test(sym) || STABLE_OR_NATIVE_SKIP.has(sym)) continue;
      const coin = coinsMap[`${sym}USDT`];
      if (!coin || coin.price <= 0) continue;
      const dec = parseHexOrDecInt(tx.decimal, 18);
      const amt = hexWeiToFloat(tx.value, dec);
      const usd = amt * coin.price;
      if (!Number.isFinite(usd) || usd < 50_000 || usd > 80_000_000) continue;
      if (!tx.to) continue;
      upsert(
        tx.to,
        {
          baseAsset: sym,
          symbol: coin.symbol,
          totalUsd: usd,
          isBinanceTradable: true,
          contractAddress: tx.contractAddress,
        },
        usd,
        hw.label,
        tx.blockTimeStamp ? tx.blockTimeStamp * 1000 : Date.now(),
        false,
      );
    }
  }

  // Pick top 4 unique deep-liquid non-stable BSC DEX pools (combining trending + high volume)
  const includedTokens = new Map<string, GeckoIncludedToken['attributes']>();
  for (const inc of [...(trendingRes?.included ?? []), ...(topVolRes?.included ?? [])]) {
    if (inc.id && inc.attributes) includedTokens.set(inc.id, inc.attributes);
  }

  const candidatePools: Array<{
    poolAddr: string;
    sym: string;
    contractAddr?: string;
    logoUrl?: string;
  }> = [];
  const seenBase = new Set<string>();

  for (const pool of [...(trendingRes?.data ?? []), ...(topVolRes?.data ?? [])]) {
    const poolAddr = pool.attributes?.address;
    const liq = Number(pool.attributes?.reserve_in_usd ?? 0);
    const vol = Number(pool.attributes?.volume_usd?.h24 ?? 0);
    const baseId = pool.relationships?.base_token?.data?.id;
    const tok = baseId ? includedTokens.get(baseId) : undefined;
    const sym = (tok?.symbol ?? '').trim();
    const upper = sym.toUpperCase();
    if (!poolAddr || !sym || sym.length > 18 || STABLE_OR_NATIVE_SKIP.has(upper)) continue;
    if (seenBase.has(upper) || liq < 100_000 || vol < 250_000) continue;
    seenBase.add(upper);
    candidatePools.push({
      poolAddr,
      sym,
      contractAddr: tok?.address,
      logoUrl: tok?.image_url ?? undefined,
    });
    if (candidatePools.length >= 4) break;
  }

  // Fetch large DEX trades (>= $10K) sequentially with polite 260ms spacing (avoids GeckoTerminal 429)
  for (let i = 0; i < candidatePools.length; i += 1) {
    if (i > 0) await new Promise((r) => globalThis.setTimeout(r, 260));
    const p = candidatePools[i];
    const tr = await fetchJsonSafe<GeckoTradesResponse>(
      `${GECKOTERMINAL_API}/networks/bsc/pools/${p.poolAddr}/trades?trade_volume_in_usd_greater_than=10000`,
      5500,
    );
    const trades = tr?.data ?? [];
    if (trades.length === 0) continue;

    // Aggregate buy vs sell per wallet to eliminate wash-traders & arb bots!
    const flowByWallet = new Map<
      string,
      { wallet: string; buyUsd: number; sellUsd: number; buyCount: number; latestAt: number }
    >();
    for (const item of trades) {
      const a = item.attributes;
      const w = a?.tx_from_address;
      const usd = Number(a?.volume_in_usd ?? 0);
      if (!w || !/^0x[a-fA-F0-9]{40}$/.test(w) || !Number.isFinite(usd) || usd < 10_000) continue;
      const key = w.toLowerCase();
      const ts = a?.block_timestamp ? Date.parse(a.block_timestamp) : Date.now();
      let rec = flowByWallet.get(key);
      if (!rec) {
        rec = { wallet: w, buyUsd: 0, sellUsd: 0, buyCount: 0, latestAt: ts };
        flowByWallet.set(key, rec);
      }
      if (a?.kind === 'buy') {
        rec.buyUsd += usd;
        rec.buyCount += 1;
        rec.latestAt = Math.max(rec.latestAt, ts);
      } else if (a?.kind === 'sell') {
        rec.sellUsd += usd;
      }
    }

    const binanceCoin = coinsMap[`${p.sym.toUpperCase()}USDT`];
    const isBinanceTradable = Boolean(binanceCoin && binanceCoin.price > 0);

    for (const rec of flowByWallet.values()) {
      // Strictly keep high-conviction NET ACCUMULATORS (buy >= $15K & buy >= 3x sell)
      if (rec.buyUsd < 15_000 || rec.buyUsd < rec.sellUsd * 3) continue;
      upsert(
        rec.wallet,
        {
          baseAsset: isBinanceTradable ? p.sym.toUpperCase() : p.sym,
          symbol: isBinanceTradable ? binanceCoin.symbol : `${p.sym.toUpperCase()}USDT`,
          totalUsd: rec.buyUsd,
          isBinanceTradable,
          contractAddress: p.contractAddr,
          logoUrl: p.logoUrl,
        },
        rec.buyUsd,
        `BSC DEX (${p.sym})`,
        rec.latestAt,
        true,
      );
    }
  }

  return Array.from(byAddr.values())
    .sort((a, b) => b.totalUsd - a.totalUsd)
    .slice(0, 8);
}

let cachedDiscovery: { fetchedAt: number; accounts: DiscoveredWhaleAccount[] } | null = null;
const DISCOVERY_TTL_MS = 120_000;

/**
 * Menggabungkan & memverifikasi dompet akumulator BESAR terbaik dari Ethereum, Avalanche, dan BNB Chain (BSC):
 * - Memfilter kontrak/bot (hanya EOA dompet pribadi, nonce ≤ 10.000)
 * - Hanya meloloskan akumulasi besar: ETH/AVAX ≥ $150K (atau ≥ $100K Fresh/Repeat), BSC DEX ≥ $25K (atau ≥ $15K Ultra-Fresh), BSC Hot Wallet ≥ $50K
 * - Mengembalikan maksimal 8 dompet paling meyakinkan agar tampilan rapi dan bebas noise
 */
export async function discoverMultiChainWhales(
  ethAvaxEvents: OnChainSpotWhaleEvent[],
  coinsMap: Record<string, Coin>,
  forceRefresh = false,
): Promise<DiscoveredWhaleAccount[]> {
  const now = Date.now();
  if (!forceRefresh && cachedDiscovery && now - cachedDiscovery.fetchedAt < DISCOVERY_TTL_MS) {
    return cachedDiscovery.accounts;
  }

  // 1) Aggregate Ethereum + Avalanche accumulators from live feed (excluding distributors)
  const distributing = new Set<string>();
  for (const ev of ethAvaxEvents) {
    if (ev.flow === 'DISTRIBUTION' && ev.whaleAddress) {
      distributing.add(ev.whaleAddress.toLowerCase());
    }
  }

  const ethAvaxMap = new Map<string, RawCandidate>();
  for (const ev of ethAvaxEvents) {
    if (ev.flow !== 'ACCUMULATION' || !/^0x[a-fA-F0-9]{40}$/.test(ev.whaleAddress)) continue;
    const key = ev.whaleAddress.toLowerCase();
    if (distributing.has(key)) continue;
    const chain: 'ETH' | 'AVAX' = ev.etherscanTxUrl.includes('snowtrace.io') ? 'AVAX' : 'ETH';
    let cur = ethAvaxMap.get(key);
    if (!cur) {
      cur = {
        address: ev.whaleAddress,
        primaryChain: chain,
        totalUsd: 0,
        txCount: 0,
        coins: new Map(),
        sources: new Set(),
        latestAt: ev.timestamp,
        isDexAlpha: false,
      };
      ethAvaxMap.set(key, cur);
    }
    cur.totalUsd += ev.amountUsd;
    cur.txCount += 1;
    cur.sources.add(ev.exchangeLabel);
    cur.latestAt = Math.max(cur.latestAt, ev.timestamp);

    const cKey = ev.baseAsset.toUpperCase();
    const prev = cur.coins.get(cKey);
    if (!prev) {
      cur.coins.set(cKey, {
        baseAsset: ev.baseAsset,
        symbol: ev.symbol,
        totalUsd: ev.amountUsd,
        isBinanceTradable: Boolean(coinsMap[ev.symbol]),
      });
    } else {
      prev.totalUsd += ev.amountUsd;
    }
  }

  const topEthAvax = Array.from(ethAvaxMap.values())
    .filter((w) => w.totalUsd >= 100_000)
    .sort((a, b) => {
      const as = (a.txCount >= 2 ? 500_000 : 0) + a.totalUsd;
      const bs = (b.txCount >= 2 ? 500_000 : 0) + b.totalUsd;
      return bs - as;
    })
    .slice(0, 10);

  // 2) Scan BSC DEX + Binance BSC Hot Wallet candidates in parallel
  const bscCandidates = await scanBscWhaleCandidates(coinsMap);

  const combinedCandidates = [...topEthAvax, ...bscCandidates];

  // 3) Enrich candidates in parallel with live RPC EOA + Fresh-Wallet (nonce) + Cross-Chain detection
  const enriched = await Promise.all(
    combinedCandidates.map(async (cand): Promise<DiscoveredWhaleAccount | null> => {
      const rpc = await profileCandidateRpc(cand.address, cand.primaryChain);
      // Exclude smart-contract routers/arb bots and high-frequency bots/exchange hot wallets (nonce > 10,000)
      if (!rpc.isEoa) return null;
      if (rpc.nonce !== null && rpc.nonce > 10_000) return null;

      const isUltraFresh = rpc.nonce !== null && rpc.nonce <= 10;
      const isFreshWallet = rpc.nonce !== null && rpc.nonce <= 20;

      // Strict "Akumulasi Besar" size gate per chain
      if (cand.primaryChain === 'BSC') {
        const minBscUsd = cand.isDexAlpha ? (isUltraFresh ? 15_000 : 25_000) : 50_000;
        if (cand.totalUsd < minBscUsd) return null;
      } else {
        const minMajorUsd = isFreshWallet || cand.txCount >= 2 ? 100_000 : 150_000;
        if (cand.totalUsd < minMajorUsd) return null;
      }

      const activeChains = Array.from(new Set<ChainId>([cand.primaryChain, ...rpc.extraChains]));
      const isMultiChain = activeChains.length >= 2;

      const coins = Array.from(cand.coins.values()).sort((a, b) => b.totalUsd - a.totalUsd);
      const rawTags: string[] = [];
      if (isUltraFresh) rawTags.push('🆕 Fresh Wallet');
      else if (isFreshWallet) rawTags.push('🆕 Dompet Baru');
      if (isMultiChain) rawTags.push('🌐 Multi-Chain');
      if (cand.txCount >= 2) rawTags.push(`🔁 Akumulasi ${cand.txCount}×`);
      if (cand.isDexAlpha) rawTags.push('🔥 BSC DEX');
      if (rawTags.length === 0) rawTags.push('💰 Akumulasi Besar');
      const tags = rawTags.slice(0, 2);

      let alphaScore = 45;
      if (isUltraFresh) alphaScore += 22;
      else if (isFreshWallet) alphaScore += 12;
      if (isMultiChain) alphaScore += 14;
      if (cand.txCount >= 2) alphaScore += 12;
      if (cand.totalUsd >= 1_000_000) alphaScore += 25;
      else if (cand.totalUsd >= 350_000) alphaScore += 18;
      else if (cand.totalUsd >= 150_000) alphaScore += 10;
      else if (cand.totalUsd >= 50_000) alphaScore += 5;
      alphaScore = Math.min(100, alphaScore);

      return {
        address: cand.address,
        primaryChain: cand.primaryChain,
        activeChains,
        totalUsd: Math.round(cand.totalUsd),
        txCount: cand.txCount,
        coins,
        sources: Array.from(cand.sources),
        latestAt: cand.latestAt,
        nonce: rpc.nonce,
        isFreshWallet,
        isUltraFresh,
        isMultiChain,
        isDexAlpha: cand.isDexAlpha,
        alphaScore,
        tags,
      };
    }),
  );

  // Deduplicate by address across pipelines
  const byAddr = new Map<string, DiscoveredWhaleAccount>();
  for (const item of enriched) {
    if (!item) continue;
    const key = item.address.toLowerCase();
    const prev = byAddr.get(key);
    if (!prev || item.totalUsd > prev.totalUsd) byAddr.set(key, item);
  }

  const accounts = Array.from(byAddr.values())
    .sort((a, b) => b.totalUsd - a.totalUsd || b.alphaScore - a.alphaScore)
    .slice(0, 8);

  cachedDiscovery = { fetchedAt: now, accounts };
  return accounts;
}
