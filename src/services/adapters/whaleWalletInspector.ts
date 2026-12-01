import type { Coin } from '../../types';

/**
 * Multi-Chain Whale Wallet Tracker & Inspector (100% gratis, tanpa API key, CORS-verified).
 *
 * Jaringan yang dipindai otomatis untuk alamat EVM (`0x…`):
 * - Ethereum Mainnet (Blockscout v2): saldo ETH + ERC-20 + hingga 200 transfer ERC-20
 * - Avalanche C-Chain (Avalanche RPC + Routescan): saldo AVAX + riwayat transfer AVAX & ERC-20
 * - Hyperliquid HyperEVM (RPC resmi): saldo native HYPE
 * - Hyperliquid HyperCore (API resmi): saldo Spot, Staking HYPE, & ekuitas Perps
 * - Optimism (Blockscout v2): saldo ETH + ERC-20 + transfer ERC-20
 * - Arbitrum, Base, BNB Chain, Polygon (RPC publik resmi): saldo aset native
 *
 * Estimasi harga modal dihitung dari candle 1 jam Binance pada saat tiap transfer masuk terjadi.
 */

const BLOCKSCOUT_ETH_API = 'https://eth.blockscout.com/api/v2';
const BLOCKSCOUT_OP_API = 'https://explorer.optimism.io/api/v2';
const ROUTESCAN_AVAX_API = 'https://api.routescan.io/v2/network/mainnet/evm/43114/etherscan/api';
const HYPERLIQUID_INFO_API = 'https://api.hyperliquid.xyz/info';

const NATIVE_RPC_ENDPOINTS = {
  AVAX: { url: 'https://api.avax.network/ext/bc/C/rpc', asset: 'AVAX', name: 'Avalanche' },
  HYPEREVM: { url: 'https://rpc.hyperliquid.xyz/evm', asset: 'HYPE', name: 'Hyperliquid' },
  ARB: { url: 'https://arb1.arbitrum.io/rpc', asset: 'ETH', name: 'Ethereum' },
  BASE: { url: 'https://mainnet.base.org', asset: 'ETH', name: 'Ethereum' },
  OP: { url: 'https://mainnet.optimism.io', asset: 'ETH', name: 'Ethereum' },
  BSC: { url: 'https://bsc-dataseed.binance.org', asset: 'BNB', name: 'BNB' },
  POL: { url: 'https://polygon-bor-rpc.publicnode.com', asset: 'POL', name: 'Polygon' },
} as const;

const binanceEnv = (import.meta as unknown as { env?: Record<string, string | undefined> }).env;
const BINANCE_DATA_API =
  binanceEnv?.VITE_BINANCE_DATA_API_URL?.trim() || 'https://data-api.binance.vision';

const MAX_TRANSFER_PAGES = 4; // 4 × 50 = 200 transfer terakhir

export type ChainId =
  | 'ETH'
  | 'AVAX'
  | 'HYPEREVM'
  | 'HYPERCORE'
  | 'OP'
  | 'ARB'
  | 'BASE'
  | 'BSC'
  | 'POL';

export const CHAIN_LABELS: Record<ChainId, string> = {
  ETH: 'Ethereum',
  AVAX: 'Avalanche',
  HYPEREVM: 'HyperEVM',
  HYPERCORE: 'HyperCore',
  OP: 'Optimism',
  ARB: 'Arbitrum',
  BASE: 'Base',
  BSC: 'BNB Chain',
  POL: 'Polygon',
};

const KNOWN_EXCHANGE_LABELS = new Map<string, string>([
  ['0xcd531ae9efcce479654c4926dec5f6209531ca7b', 'Coinbase Prime'],
  ['0xa9d1e08c7793af67e9d92fe308d5697fb81d3e43', 'Coinbase'],
  ['0x71660c4005ba85c37ccec55d0c4493e66fe775d3', 'Coinbase'],
  ['0x503828976d22510aad0201ac7ec88293211d23da', 'Coinbase'],
  ['0xddfabcdc4d8ffc6d5beaf154f18b778f892a0740', 'Coinbase'],
  ['0x3cd751e6b0078be393132286c442345e5dc49699', 'Coinbase'],
  ['0xb5d85cbf7cb3ee0d56b3bb207d5fc4b82f43f511', 'Coinbase'],
  ['0xeb2629a2734e272bcc07bda959863f316f4bd4cf', 'Coinbase'],
  ['0x28c6c06298d514db089934071355e5743bf21d60', 'Binance'],
  ['0xdfd5293d8e347dfe59e90efd55b2956a1343963d', 'Binance'],
  ['0x21a31ee1afc51d94c2efccaa2092ad1028285549', 'Binance'],
  ['0x56eddb7aa87536c09ccc2793473599fd21a8b17f', 'Binance'],
  ['0x9696f59e4d72e237be84ffd425dcad154bf96976', 'Binance'],
  ['0x5a52e96bacdabb82fd05763e25335261b270efcb', 'Binance'],
  ['0x690c3eebf6ee237f00fc96f9766282f096c191cc', 'Binance'],
  ['0xf977814e90da44bfa03b6295a0616a897441acec', 'Binance'],
  ['0x47ac0fb4f2d84898e4d9e7b4dab3c24507a6d503', 'Binance'],
  ['0x6cc5f688a315f3dc28a7781717a9a798a59fda7b', 'OKX'],
  ['0x5041ed759dd4afc3a72b8192c143f72f4724081a', 'OKX'],
  ['0x236f9f97e0e62388479bf9e5ba4889e46b0273c3', 'OKX'],
  ['0xf89d7b9c864f589bbf53a82105107622b35eaa40', 'Bybit'],
  ['0x1db92e2eebc8e0c075a02bea49a2935bcd2dfcf4', 'Bybit'],
  ['0x2910543af39aba0cd09dbb2d50200b3e800a63d2', 'Kraken'],
  ['0x0a869d79a7052c7f1b55a8ebabbea3420f0d1e13', 'Kraken'],
  ['0xe853c56864a2ebe4576a807d26fdc4a0ada51919', 'Kraken'],
]);

const EXCHANGE_NAME_HINTS = [
  'binance',
  'coinbase',
  'okx',
  'okex',
  'bybit',
  'kraken',
  'kucoin',
  'gate.io',
  'htx',
  'huobi',
  'bitget',
  'mexc',
  'upbit',
  'bitfinex',
];

const STABLE_OR_WRAPPED = new Set([
  'USDT', 'USDC', 'DAI', 'USDE', 'SUSDE', 'FDUSD', 'TUSD', 'BUSD', 'RLUSD', 'PYUSD', 'USDS', 'USDP',
  'FRAX', 'CRVUSD', 'GHO', 'LUSD', 'EURC', 'EURI', 'USD1', 'WETH', 'STETH', 'WSTETH', 'WBTC', 'CBETH',
  'RETH', 'WEETH', 'PAXG', 'XAUT',
]);

export type WalletTransferKind =
  | 'TARIK_DARI_BURSA'
  | 'TERIMA_DARI_DOMPET'
  | 'SETOR_KE_BURSA'
  | 'KIRIM_KE_DOMPET';

export interface WalletTransfer {
  id: string;
  chain: ChainId;
  chainLabel: string;
  kind: WalletTransferKind;
  direction: 'IN' | 'OUT';
  baseAsset: string;
  symbol: string;
  tokenName: string;
  amount: number;
  valueNowUsd: number;
  priceAtTime: number | null;
  valueAtTimeUsd: number | null;
  counterparty: string;
  counterpartyLabel: string;
  counterpartyIsExchange: boolean;
  timestamp: number;
  txHash: string;
  explorerTxUrl: string;
}

export interface WalletHolding {
  baseAsset: string;
  symbol: string;
  tokenName: string;
  chain: ChainId;
  chainLabel: string;
  detail?: string;
  amount: number;
  valueUsd: number;
  livePrice: number;
}

export interface WalletCoinSummary {
  baseAsset: string;
  symbol: string;
  tokenName: string;
  chains: ChainId[];
  livePrice: number;
  totalIn: number;
  totalOut: number;
  netAmount: number;
  inFromExchange: number;
  outToExchange: number;
  inCount: number;
  outCount: number;
  distinctSources: number;
  firstInAt: number | null;
  lastActivityAt: number | null;
  avgInPrice: number | null;
  balanceNow: number | null;
  balanceUsdNow: number | null;
  verdict:
    | 'AKUMULASI_KUAT'
    | 'AKUMULASI'
    | 'HOLDING_ONCHAIN'
    | 'NETRAL'
    | 'DISTRIBUSI'
    | 'DISTRIBUSI_KUAT';
}

export interface WhaleWalletSnapshot {
  address: string;
  holdings: WalletHolding[];
  holdingsTotalUsd: number;
  perpAccountUsd: number;
  activeChains: ChainId[];
  fetchedAt: number;
}

export interface WhaleWalletProfile extends WhaleWalletSnapshot {
  ensName: string | null;
  publicLabel: string | null;
  isContract: boolean;
  transfers: WalletTransfer[];
  coins: WalletCoinSummary[];
  scannedTransfers: number;
  oldestScannedAt: number | null;
  hasMoreHistory: boolean;
}

interface BlockscoutAddressRef {
  hash?: string;
  name?: string | null;
  is_contract?: boolean;
  public_tags?: Array<{ display_name?: string }>;
}

interface BlockscoutToken {
  symbol?: string | null;
  name?: string | null;
  exchange_rate?: string | null;
  decimals?: string | null;
}

interface BlockscoutTransferItem {
  transaction_hash?: string;
  log_index?: number;
  timestamp?: string;
  from?: BlockscoutAddressRef;
  to?: BlockscoutAddressRef;
  token?: BlockscoutToken;
  total?: { value?: string; decimals?: string | null };
}

interface BlockscoutTransfersPage {
  items?: BlockscoutTransferItem[];
  next_page_params?: Record<string, string | number> | null;
}

interface BlockscoutAddressInfo {
  hash?: string;
  coin_balance?: string | null;
  exchange_rate?: string | null;
  ens_domain_name?: string | null;
  name?: string | null;
  is_contract?: boolean;
  public_tags?: Array<{ display_name?: string }>;
}

interface BlockscoutTokenBalance {
  value?: string;
  token?: BlockscoutToken;
}

interface RoutescanTxItem {
  hash?: string;
  timeStamp?: string;
  from?: string;
  to?: string;
  value?: string;
  isError?: string;
  tokenSymbol?: string;
  tokenName?: string;
  tokenDecimal?: string;
}

interface RoutescanResponse {
  status?: string;
  result?: RoutescanTxItem[] | string | null;
}

interface HyperliquidSpotState {
  balances?: Array<{ coin?: string; total?: string; hold?: string }>;
}

interface HyperliquidDelegatorSummary {
  delegated?: string;
  undelegated?: string;
}

interface HyperliquidPerpState {
  marginSummary?: { accountValue?: string };
}

export class WalletInspectError extends Error {}

/** Ambil alamat 0x dari input bebas: alamat polos, link Arkham, Etherscan, Snowtrace, DeBank, dsb. */
export function extractEvmAddress(input: string): string | null {
  const match = input.match(/0x[a-fA-F0-9]{40}(?![a-fA-F0-9])/);
  return match ? match[0] : null;
}

function txExplorerUrl(chain: ChainId, txHash: string): string {
  if (!txHash) return '';
  switch (chain) {
    case 'AVAX':
      return `https://snowtrace.io/tx/${txHash}`;
    case 'OP':
      return `https://optimistic.etherscan.io/tx/${txHash}`;
    case 'ARB':
      return `https://arbiscan.io/tx/${txHash}`;
    case 'BASE':
      return `https://basescan.org/tx/${txHash}`;
    case 'BSC':
      return `https://bscscan.com/tx/${txHash}`;
    case 'POL':
      return `https://polygonscan.com/tx/${txHash}`;
    default:
      return `https://etherscan.io/tx/${txHash}`;
  }
}

async function fetchJson<T>(url: string, timeoutMs = 8500): Promise<T> {
  const controller = new AbortController();
  const timer = globalThis.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (res.status === 429) {
      throw new WalletInspectError('Rate limit explorer (429). Coba lagi sebentar.');
    }
    if (!res.ok) throw new WalletInspectError(`Explorer HTTP ${res.status}`);
    return (await res.json()) as T;
  } catch (err) {
    if (err instanceof WalletInspectError) throw err;
    throw new WalletInspectError('Gagal terhubung ke explorer on-chain (timeout/jaringan).');
  } finally {
    globalThis.clearTimeout(timer);
  }
}

async function postJson<T>(url: string, body: unknown, timeoutMs = 7000): Promise<T | null> {
  const controller = new AbortController();
  const timer = globalThis.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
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

async function fetchNativeRpcBalance(rpcUrl: string, address: string): Promise<number> {
  const payload = await postJson<{ result?: string }>(rpcUrl, {
    jsonrpc: '2.0',
    method: 'eth_getBalance',
    params: [address, 'latest'],
    id: 1,
  });
  const hex = payload?.result;
  if (!hex || !hex.startsWith('0x')) return 0;
  try {
    const wei = BigInt(hex);
    // Presisi aman sampai 6 desimal
    const whole = wei / 10n ** 18n;
    const frac = (wei % 10n ** 18n) / 10n ** 12n;
    return Number(whole) + Number(frac) / 1e6;
  } catch {
    return 0;
  }
}

let cachedHlMids: { fetchedAt: number; mids: Record<string, number> } | null = null;

async function fetchHyperliquidMids(): Promise<Record<string, number>> {
  const now = Date.now();
  if (cachedHlMids && now - cachedHlMids.fetchedAt < 60_000) return cachedHlMids.mids;
  const raw = await postJson<Record<string, string>>(HYPERLIQUID_INFO_API, { type: 'allMids' }, 5000);
  const mids: Record<string, number> = {};
  if (raw && typeof raw === 'object') {
    for (const [k, v] of Object.entries(raw)) {
      const p = Number.parseFloat(v);
      if (Number.isFinite(p) && p > 0) mids[k.toUpperCase()] = p;
    }
  }
  cachedHlMids = { fetchedAt: now, mids };
  return mids;
}

function getAssetPrice(
  baseAsset: string,
  coinsMap: Record<string, Coin>,
  hlMids: Record<string, number>,
): { price: number; symbol: string; name: string } | null {
  const upper = baseAsset.trim().toUpperCase();
  const coin = coinsMap[`${upper}USDT`];
  if (coin && coin.price > 0) {
    return { price: coin.price, symbol: coin.symbol, name: coin.name };
  }
  const hlPrice = hlMids[upper];
  if (hlPrice && hlPrice > 0) {
    return { price: hlPrice, symbol: `${upper}USDT`, name: upper };
  }
  return null;
}

function toAmount(raw: string | undefined, decimalsRaw: string | null | undefined): number {
  const decimals = Number.parseInt(decimalsRaw ?? '18', 10);
  const value = Number.parseFloat(raw ?? '0');
  if (!Number.isFinite(value) || !Number.isFinite(decimals)) return 0;
  return value / 10 ** Math.min(Math.max(decimals, 0), 30);
}

function shortAddr(addr: string): string {
  return `${addr.slice(0, 6)}…${addr.slice(-4)}`;
}

function labelFor(ref: BlockscoutAddressRef | undefined): { label: string; isExchange: boolean } {
  const addr = (ref?.hash ?? '').toLowerCase();
  const known = KNOWN_EXCHANGE_LABELS.get(addr);
  if (known) return { label: known, isExchange: true };
  const tag = ref?.public_tags?.[0]?.display_name;
  const name = tag || ref?.name || '';
  const lower = name.toLowerCase();
  const isExchange = EXCHANGE_NAME_HINTS.some((h) => lower.includes(h));
  if (name) return { label: name, isExchange };
  return {
    label: ref?.is_contract ? `Kontrak ${shortAddr(addr)}` : `Dompet ${shortAddr(addr)}`,
    isExchange: false,
  };
}

function resolveErc20Coin(
  token: BlockscoutToken | undefined,
  coinsMap: Record<string, Coin>,
): { coin: Coin; base: string } | null {
  const base = (token?.symbol ?? '').trim().toUpperCase();
  if (!base || !/^[A-Z0-9]{2,12}$/.test(base) || STABLE_OR_WRAPPED.has(base)) return null;
  const coin = coinsMap[`${base}USDT`];
  if (!coin || coin.price <= 0) return null;
  const rate = Number.parseFloat(token?.exchange_rate ?? '0');
  if (!Number.isFinite(rate) || rate <= 0) return null;
  const ratio = rate / coin.price;
  if (ratio < 0.45 || ratio > 2.2) return null;
  return { coin, base };
}

/** Harga candle 1 jam Binance (mid H/L) untuk estimasi modal pada jam transfer terjadi. */
async function fetchHourlyPrices(symbol: string, timestamps: number[]): Promise<Map<number, number>> {
  const out = new Map<number, number>();
  if (timestamps.length === 0) return out;
  const HOUR = 3_600_000;
  const hours = Array.from(new Set(timestamps.map((t) => Math.floor(t / HOUR) * HOUR))).sort(
    (a, b) => a - b,
  );

  const windows: number[][] = [];
  for (const h of hours) {
    const last = windows[windows.length - 1];
    if (last && h - last[0] < 999 * HOUR) last.push(h);
    else windows.push([h]);
  }

  await Promise.all(
    windows.slice(0, 6).map(async (win) => {
      const start = win[0];
      const end = win[win.length - 1] + HOUR;
      const controller = new AbortController();
      const timer = globalThis.setTimeout(() => controller.abort(), 7000);
      try {
        const url = `${BINANCE_DATA_API}/api/v3/klines?symbol=${symbol}&interval=1h&startTime=${start}&endTime=${end}&limit=1000`;
        const res = await fetch(url, { signal: controller.signal });
        if (!res.ok) return;
        const rows = (await res.json()) as Array<[number, string, string, string, string]>;
        if (!Array.isArray(rows)) return;
        for (const r of rows) {
          const high = Number.parseFloat(r[2]);
          const low = Number.parseFloat(r[3]);
          if (Number.isFinite(high) && Number.isFinite(low) && high > 0) {
            out.set(r[0], (high + low) / 2);
          }
        }
      } catch {
        // harga historis opsional
      } finally {
        globalThis.clearTimeout(timer);
      }
    }),
  );
  return out;
}

function decideVerdict(s: Omit<WalletCoinSummary, 'verdict'>): WalletCoinSummary['verdict'] {
  const gross = s.totalIn + s.totalOut;
  if (gross <= 0) return (s.balanceUsdNow ?? 0) >= 100 ? 'HOLDING_ONCHAIN' : 'NETRAL';
  const netRatio = s.netAmount / gross;
  if (s.outToExchange > s.totalIn * 0.5 && netRatio < -0.2) return 'DISTRIBUSI_KUAT';
  if (netRatio <= -0.2) return 'DISTRIBUSI';
  if (netRatio >= 0.6 && (s.inCount >= 3 || s.distinctSources >= 2 || s.inFromExchange > 0)) {
    return 'AKUMULASI_KUAT';
  }
  if (netRatio >= 0.2) return 'AKUMULASI';
  return 'NETRAL';
}

/**
 * Snapshot multi-chain cepat (tanpa paginasi riwayat transfer) untuk Radar Dompet Bandar Pantauan.
 * Memindai Ethereum, Avalanche, HyperEVM, HyperCore, Optimism, Arbitrum, Base, BNB Chain, Polygon.
 */
export async function fetchWalletMultiChainSnapshot(
  rawInput: string,
  coinsMap: Record<string, Coin>,
): Promise<WhaleWalletSnapshot> {
  const address = extractEvmAddress(rawInput);
  if (!address) throw new WalletInspectError('Alamat dompet tidak valid.');

  const [
    hlMids,
    ethInfo,
    ethTokens,
    opTokens,
    hlSpot,
    hlStake,
    hlPerp,
    avaxBal,
    hyperEvmBal,
    arbBal,
    baseBal,
    opBal,
    bscBal,
    polBal,
  ] = await Promise.all([
    fetchHyperliquidMids(),
    fetchJson<BlockscoutAddressInfo>(`${BLOCKSCOUT_ETH_API}/addresses/${address}`, 7000).catch(
      () => null,
    ),
    fetchJson<BlockscoutTokenBalance[] | { items?: BlockscoutTokenBalance[] }>(
      `${BLOCKSCOUT_ETH_API}/addresses/${address}/tokens?type=ERC-20`,
      7000,
    ).catch(() => null),
    fetchJson<BlockscoutTokenBalance[] | { items?: BlockscoutTokenBalance[] }>(
      `${BLOCKSCOUT_OP_API}/addresses/${address}/tokens?type=ERC-20`,
      6000,
    ).catch(() => null),
    postJson<HyperliquidSpotState>(HYPERLIQUID_INFO_API, {
      type: 'spotClearinghouseState',
      user: address,
    }),
    postJson<HyperliquidDelegatorSummary>(HYPERLIQUID_INFO_API, {
      type: 'delegatorSummary',
      user: address,
    }),
    postJson<HyperliquidPerpState>(HYPERLIQUID_INFO_API, {
      type: 'clearinghouseState',
      user: address,
    }),
    fetchNativeRpcBalance(NATIVE_RPC_ENDPOINTS.AVAX.url, address),
    fetchNativeRpcBalance(NATIVE_RPC_ENDPOINTS.HYPEREVM.url, address),
    fetchNativeRpcBalance(NATIVE_RPC_ENDPOINTS.ARB.url, address),
    fetchNativeRpcBalance(NATIVE_RPC_ENDPOINTS.BASE.url, address),
    fetchNativeRpcBalance(NATIVE_RPC_ENDPOINTS.OP.url, address),
    fetchNativeRpcBalance(NATIVE_RPC_ENDPOINTS.BSC.url, address),
    fetchNativeRpcBalance(NATIVE_RPC_ENDPOINTS.POL.url, address),
  ]);

  const holdings: WalletHolding[] = [];
  const activeChains = new Set<ChainId>();

  const pushHolding = (h: WalletHolding) => {
    if (!Number.isFinite(h.valueUsd) || h.valueUsd < 100) return;
    holdings.push(h);
    activeChains.add(h.chain);
  };

  // 1. Ethereum native ETH + ERC-20
  if (ethInfo?.coin_balance) {
    const ethAmt = toAmount(ethInfo.coin_balance, '18');
    const px = getAssetPrice('ETH', coinsMap, hlMids);
    if (px && ethAmt > 0) {
      pushHolding({
        baseAsset: 'ETH',
        symbol: px.symbol,
        tokenName: px.name,
        chain: 'ETH',
        chainLabel: CHAIN_LABELS.ETH,
        detail: 'Native',
        amount: ethAmt,
        valueUsd: ethAmt * px.price,
        livePrice: px.price,
      });
    }
  }
  const collectBlockscoutTokens = (
    raw: BlockscoutTokenBalance[] | { items?: BlockscoutTokenBalance[] } | null,
    chain: ChainId,
  ) => {
    if (!raw) return;
    const list = Array.isArray(raw) ? raw : (raw.items ?? []);
    for (const b of list) {
      const resolved = resolveErc20Coin(b.token, coinsMap);
      if (!resolved) continue;
      const amt = toAmount(b.value, b.token?.decimals);
      pushHolding({
        baseAsset: resolved.base,
        symbol: resolved.coin.symbol,
        tokenName: b.token?.name?.trim() || resolved.coin.name,
        chain,
        chainLabel: CHAIN_LABELS[chain],
        detail: 'ERC-20',
        amount: amt,
        valueUsd: amt * resolved.coin.price,
        livePrice: resolved.coin.price,
      });
    }
  };
  collectBlockscoutTokens(ethTokens, 'ETH');
  collectBlockscoutTokens(opTokens, 'OP');

  // 2. Native balances via public RPCs (AVAX, HyperEVM HYPE, ARB, BASE, OP, BSC, POL)
  const nativeEntries: Array<{ chain: keyof typeof NATIVE_RPC_ENDPOINTS; amount: number }> = [
    { chain: 'AVAX', amount: avaxBal },
    { chain: 'HYPEREVM', amount: hyperEvmBal },
    { chain: 'ARB', amount: arbBal },
    { chain: 'BASE', amount: baseBal },
    { chain: 'OP', amount: opBal },
    { chain: 'BSC', amount: bscBal },
    { chain: 'POL', amount: polBal },
  ];
  for (const entry of nativeEntries) {
    if (entry.amount <= 0) continue;
    const cfg = NATIVE_RPC_ENDPOINTS[entry.chain];
    const px = getAssetPrice(cfg.asset, coinsMap, hlMids);
    if (!px) continue;
    pushHolding({
      baseAsset: cfg.asset,
      symbol: px.symbol,
      tokenName: px.name,
      chain: entry.chain,
      chainLabel: CHAIN_LABELS[entry.chain],
      detail: 'Native',
      amount: entry.amount,
      valueUsd: entry.amount * px.price,
      livePrice: px.price,
    });
  }

  // 3. Hyperliquid HyperCore Spot + Staked HYPE
  const hypePrice = getAssetPrice('HYPE', coinsMap, hlMids);
  if (hlSpot?.balances && Array.isArray(hlSpot.balances)) {
    for (const b of hlSpot.balances) {
      const rawCoin = (b.coin ?? '').trim().toUpperCase();
      const amount = Number.parseFloat(b.total ?? '0');
      if (!rawCoin || !Number.isFinite(amount) || amount <= 0) continue;
      if (STABLE_OR_WRAPPED.has(rawCoin)) continue;
      // Normalisasi UBTC/UETH/USOL di HyperCore Spot
      const norm =
        rawCoin === 'UBTC' ? 'BTC' : rawCoin === 'UETH' ? 'ETH' : rawCoin === 'USOL' ? 'SOL' : rawCoin;
      const px = getAssetPrice(norm, coinsMap, hlMids);
      if (!px) continue;
      pushHolding({
        baseAsset: norm,
        symbol: px.symbol,
        tokenName: px.name,
        chain: 'HYPERCORE',
        chainLabel: CHAIN_LABELS.HYPERCORE,
        detail: 'Spot',
        amount,
        valueUsd: amount * px.price,
        livePrice: px.price,
      });
    }
  }
  const stakedHype =
    Number.parseFloat(hlStake?.delegated ?? '0') + Number.parseFloat(hlStake?.undelegated ?? '0');
  if (hypePrice && Number.isFinite(stakedHype) && stakedHype > 0) {
    pushHolding({
      baseAsset: 'HYPE',
      symbol: hypePrice.symbol,
      tokenName: hypePrice.name,
      chain: 'HYPERCORE',
      chainLabel: CHAIN_LABELS.HYPERCORE,
      detail: 'Staking',
      amount: stakedHype,
      valueUsd: stakedHype * hypePrice.price,
      livePrice: hypePrice.price,
    });
  }

  const perpAccountUsd = Number.parseFloat(hlPerp?.marginSummary?.accountValue ?? '0') || 0;
  if (perpAccountUsd >= 100) activeChains.add('HYPERCORE');

  holdings.sort((a, b) => b.valueUsd - a.valueUsd);
  const holdingsTotalUsd = holdings.reduce((sum, h) => sum + h.valueUsd, 0);

  return {
    address,
    holdings,
    holdingsTotalUsd,
    perpAccountUsd,
    activeChains: Array.from(activeChains),
    fetchedAt: Date.now(),
  };
}

/**
 * Inspeksi mendalam Multi-Chain untuk 1 alamat dompet whale:
 * - Saldo multi-chain (Ethereum, Avalanche, HyperEVM, HyperCore, Optimism, Arbitrum, Base, BSC, Polygon)
 * - Riwayat transfer ERC-20 Ethereum (hingga 200 tx) + transfer native/ERC-20 Avalanche + ERC-20 Optimism
 * - Estimasi modal rata-rata per koin dari candle 1H Binance
 */
export async function inspectWhaleWallet(
  rawInput: string,
  coinsMap: Record<string, Coin>,
): Promise<WhaleWalletProfile> {
  const address = extractEvmAddress(rawInput);
  if (!address) {
    throw new WalletInspectError(
      'Alamat tidak valid. Tempel alamat 0x… (42 karakter) atau link Arkham/Etherscan.',
    );
  }
  const lower = address.toLowerCase();

  // Jalankan snapshot multi-chain, info metadata Ethereum, Avalanche txlist, dan Optimism transfers secara paralel
  const [snapshot, ethInfo, avaxNativeRes, avaxTokenRes, opTransfersRes] = await Promise.all([
    fetchWalletMultiChainSnapshot(address, coinsMap),
    fetchJson<BlockscoutAddressInfo>(`${BLOCKSCOUT_ETH_API}/addresses/${address}`, 8000).catch(
      () => ({}) as BlockscoutAddressInfo,
    ),
    fetchJson<RoutescanResponse>(
      `${ROUTESCAN_AVAX_API}?module=account&action=txlist&address=${address}&sort=desc&page=1&offset=60`,
      8000,
    ).catch(() => null),
    fetchJson<RoutescanResponse>(
      `${ROUTESCAN_AVAX_API}?module=account&action=tokentx&address=${address}&sort=desc&page=1&offset=40`,
      8000,
    ).catch(() => null),
    fetchJson<BlockscoutTransfersPage>(
      `${BLOCKSCOUT_OP_API}/addresses/${address}/token-transfers?type=ERC-20`,
      6500,
    ).catch(() => null),
  ]);

  // Paginasi transfer ERC-20 Ethereum
  const rawEthTransfers: BlockscoutTransferItem[] = [];
  let nextParams: Record<string, string | number> | null | undefined = undefined;
  let hasMoreHistory = false;
  for (let page = 0; page < MAX_TRANSFER_PAGES; page += 1) {
    const qs = new URLSearchParams({ type: 'ERC-20' });
    if (nextParams) for (const [k, v] of Object.entries(nextParams)) qs.set(k, String(v));
    try {
      const data = await fetchJson<BlockscoutTransfersPage>(
        `${BLOCKSCOUT_ETH_API}/addresses/${address}/token-transfers?${qs.toString()}`,
        8500,
      );
      rawEthTransfers.push(...(data.items ?? []));
      nextParams = data.next_page_params;
      if (!nextParams) break;
      if (page === MAX_TRANSFER_PAGES - 1) hasMoreHistory = true;
    } catch {
      if (page > 0) hasMoreHistory = true;
      break;
    }
  }

  const transfers: WalletTransfer[] = [];
  const activeChains = new Set<ChainId>(snapshot.activeChains);

  // 1. Proses transfer ERC-20 dari Blockscout (Ethereum & Optimism)
  const processBlockscoutTransfers = (items: BlockscoutTransferItem[], chain: ChainId) => {
    for (const item of items) {
      const resolved = resolveErc20Coin(item.token, coinsMap);
      if (!resolved) continue;
      const from = (item.from?.hash ?? '').toLowerCase();
      const to = (item.to?.hash ?? '').toLowerCase();
      const isIn = to === lower;
      const isOut = from === lower;
      if (isIn === isOut) continue;
      const amount = toAmount(item.total?.value, item.total?.decimals ?? item.token?.decimals);
      if (amount <= 0) continue;
      const cpRef = isIn ? item.from : item.to;
      const cp = labelFor(cpRef);
      const ts = item.timestamp ? Date.parse(item.timestamp) : Date.now();
      const txHash = item.transaction_hash ?? '';
      const kind: WalletTransferKind = isIn
        ? cp.isExchange
          ? 'TARIK_DARI_BURSA'
          : 'TERIMA_DARI_DOMPET'
        : cp.isExchange
          ? 'SETOR_KE_BURSA'
          : 'KIRIM_KE_DOMPET';
      activeChains.add(chain);
      transfers.push({
        id: `${chain}-${txHash || ts}-${item.log_index ?? 0}`,
        chain,
        chainLabel: CHAIN_LABELS[chain],
        kind,
        direction: isIn ? 'IN' : 'OUT',
        baseAsset: resolved.base,
        symbol: resolved.coin.symbol,
        tokenName: item.token?.name?.trim() || resolved.coin.name,
        amount,
        valueNowUsd: amount * resolved.coin.price,
        priceAtTime: null,
        valueAtTimeUsd: null,
        counterparty: cpRef?.hash ?? '',
        counterpartyLabel: cp.label,
        counterpartyIsExchange: cp.isExchange,
        timestamp: Number.isFinite(ts) ? ts : Date.now(),
        txHash,
        explorerTxUrl: txExplorerUrl(chain, txHash),
      });
    }
  };

  processBlockscoutTransfers(rawEthTransfers, 'ETH');
  if (opTransfersRes?.items) processBlockscoutTransfers(opTransfersRes.items, 'OP');

  // 2. Proses transfer native AVAX (Avalanche C-Chain via Routescan)
  const avaxCoin = coinsMap.AVAXUSDT;
  const avaxNativeItems = Array.isArray(avaxNativeRes?.result) ? avaxNativeRes.result : [];
  if (avaxCoin && avaxCoin.price > 0) {
    for (const tx of avaxNativeItems) {
      if (tx.isError === '1') continue;
      const from = (tx.from ?? '').toLowerCase();
      const to = (tx.to ?? '').toLowerCase();
      const isIn = to === lower;
      const isOut = from === lower;
      if (isIn === isOut) continue;
      const amount = toAmount(tx.value, '18');
      if (amount * avaxCoin.price < 50) continue; // abaikan dust gas fee
      const cpAddr = isIn ? (tx.from ?? '') : (tx.to ?? '');
      const cp = labelFor({ hash: cpAddr });
      const tsSec = Number.parseInt(tx.timeStamp ?? '0', 10);
      const ts = Number.isFinite(tsSec) && tsSec > 0 ? tsSec * 1000 : Date.now();
      const txHash = tx.hash ?? '';
      const kind: WalletTransferKind = isIn
        ? cp.isExchange
          ? 'TARIK_DARI_BURSA'
          : 'TERIMA_DARI_DOMPET'
        : cp.isExchange
          ? 'SETOR_KE_BURSA'
          : 'KIRIM_KE_DOMPET';
      activeChains.add('AVAX');
      transfers.push({
        id: `AVAX-${txHash || ts}`,
        chain: 'AVAX',
        chainLabel: CHAIN_LABELS.AVAX,
        kind,
        direction: isIn ? 'IN' : 'OUT',
        baseAsset: 'AVAX',
        symbol: avaxCoin.symbol,
        tokenName: avaxCoin.name,
        amount,
        valueNowUsd: amount * avaxCoin.price,
        priceAtTime: null,
        valueAtTimeUsd: null,
        counterparty: cpAddr,
        counterpartyLabel: cp.label,
        counterpartyIsExchange: cp.isExchange,
        timestamp: ts,
        txHash,
        explorerTxUrl: txExplorerUrl('AVAX', txHash),
      });
    }
  }

  // 3. Proses transfer ERC-20 Avalanche (jika ada)
  const avaxTokenItems = Array.isArray(avaxTokenRes?.result) ? avaxTokenRes.result : [];
  for (const tx of avaxTokenItems) {
    const base = (tx.tokenSymbol ?? '').trim().toUpperCase();
    if (!base || STABLE_OR_WRAPPED.has(base)) continue;
    const coin = coinsMap[`${base}USDT`];
    if (!coin || coin.price <= 0) continue;
    const from = (tx.from ?? '').toLowerCase();
    const to = (tx.to ?? '').toLowerCase();
    const isIn = to === lower;
    const isOut = from === lower;
    if (isIn === isOut) continue;
    const amount = toAmount(tx.value, tx.tokenDecimal);
    if (amount * coin.price < 100) continue;
    const cpAddr = isIn ? (tx.from ?? '') : (tx.to ?? '');
    const cp = labelFor({ hash: cpAddr });
    const tsSec = Number.parseInt(tx.timeStamp ?? '0', 10);
    const ts = Number.isFinite(tsSec) && tsSec > 0 ? tsSec * 1000 : Date.now();
    const txHash = tx.hash ?? '';
    activeChains.add('AVAX');
    transfers.push({
      id: `AVAX-TOK-${txHash || ts}-${base}`,
      chain: 'AVAX',
      chainLabel: CHAIN_LABELS.AVAX,
      kind: isIn
        ? cp.isExchange
          ? 'TARIK_DARI_BURSA'
          : 'TERIMA_DARI_DOMPET'
        : cp.isExchange
          ? 'SETOR_KE_BURSA'
          : 'KIRIM_KE_DOMPET',
      direction: isIn ? 'IN' : 'OUT',
      baseAsset: base,
      symbol: coin.symbol,
      tokenName: tx.tokenName?.trim() || coin.name,
      amount,
      valueNowUsd: amount * coin.price,
      priceAtTime: null,
      valueAtTimeUsd: null,
      counterparty: cpAddr,
      counterpartyLabel: cp.label,
      counterpartyIsExchange: cp.isExchange,
      timestamp: ts,
      txHash,
      explorerTxUrl: txExplorerUrl('AVAX', txHash),
    });
  }

  // Harga historis per koin (maks 6 koin terbesar) dari candle 1H Binance
  const valueBySymbol = new Map<string, number>();
  for (const t of transfers) {
    valueBySymbol.set(t.symbol, (valueBySymbol.get(t.symbol) ?? 0) + t.valueNowUsd);
  }
  const topSymbols = [...valueBySymbol.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([s]) => s);
  const priceMaps = new Map<string, Map<number, number>>();
  await Promise.all(
    topSymbols.map(async (sym) => {
      const ts = transfers.filter((t) => t.symbol === sym).map((t) => t.timestamp);
      priceMaps.set(sym, await fetchHourlyPrices(sym, ts));
    }),
  );
  for (const t of transfers) {
    const p = priceMaps.get(t.symbol)?.get(Math.floor(t.timestamp / 3_600_000) * 3_600_000);
    if (p) {
      t.priceAtTime = p;
      t.valueAtTimeUsd = p * t.amount;
    }
  }

  // Ringkasan per koin (gabungkan dari transfers + holdings agar koin seperti HyperEVM HYPE juga tampil!)
  const allSymbols = new Set<string>([
    ...transfers.map((t) => t.symbol),
    ...snapshot.holdings.map((h) => h.symbol),
  ]);
  const coins: WalletCoinSummary[] = [];

  for (const symbol of allSymbols) {
    const list = transfers.filter((t) => t.symbol === symbol);
    const heldList = snapshot.holdings.filter((h) => h.symbol === symbol);
    const refTransfer = list[0];
    const refHolding = heldList[0];
    const baseAsset = refTransfer?.baseAsset ?? refHolding?.baseAsset ?? symbol.replace(/USDT$/, '');
    const tokenName = refTransfer?.tokenName ?? refHolding?.tokenName ?? baseAsset;
    const livePrice = coinsMap[symbol]?.price ?? refHolding?.livePrice ?? 0;

    const ins = list.filter((t) => t.direction === 'IN');
    const outs = list.filter((t) => t.direction === 'OUT');
    const totalIn = ins.reduce((s, t) => s + t.amount, 0);
    const totalOut = outs.reduce((s, t) => s + t.amount, 0);
    const pricedIns = ins.filter((t) => t.priceAtTime !== null);
    const pricedQty = pricedIns.reduce((s, t) => s + t.amount, 0);
    const avgInPrice =
      pricedQty > 0
        ? pricedIns.reduce((s, t) => s + (t.priceAtTime ?? 0) * t.amount, 0) / pricedQty
        : null;

    const balanceNow = heldList.length > 0 ? heldList.reduce((s, h) => s + h.amount, 0) : null;
    const balanceUsdNow = heldList.length > 0 ? heldList.reduce((s, h) => s + h.valueUsd, 0) : null;
    const chains = Array.from(
      new Set<ChainId>([...list.map((t) => t.chain), ...heldList.map((h) => h.chain)]),
    );

    const baseSummary: Omit<WalletCoinSummary, 'verdict'> = {
      baseAsset,
      symbol,
      tokenName,
      chains,
      livePrice,
      totalIn,
      totalOut,
      netAmount: totalIn - totalOut,
      inFromExchange: ins
        .filter((t) => t.kind === 'TARIK_DARI_BURSA')
        .reduce((s, t) => s + t.amount, 0),
      outToExchange: outs
        .filter((t) => t.kind === 'SETOR_KE_BURSA')
        .reduce((s, t) => s + t.amount, 0),
      inCount: ins.length,
      outCount: outs.length,
      distinctSources: new Set(ins.map((t) => t.counterparty.toLowerCase())).size,
      firstInAt: ins.length ? Math.min(...ins.map((t) => t.timestamp)) : null,
      lastActivityAt: list.length ? Math.max(...list.map((t) => t.timestamp)) : null,
      avgInPrice,
      balanceNow,
      balanceUsdNow,
    };

    coins.push({ ...baseSummary, verdict: decideVerdict(baseSummary) });
  }

  coins.sort((a, b) => {
    const aVal = Math.max(a.balanceUsdNow ?? 0, Math.abs(a.netAmount * a.livePrice));
    const bVal = Math.max(b.balanceUsdNow ?? 0, Math.abs(b.netAmount * b.livePrice));
    return bVal - aVal;
  });
  transfers.sort((a, b) => b.timestamp - a.timestamp);

  const scannedTransfers =
    rawEthTransfers.length +
    avaxNativeItems.length +
    avaxTokenItems.length +
    (opTransfersRes?.items?.length ?? 0);
  const oldestScannedAt =
    transfers.length > 0 ? Math.min(...transfers.map((t) => t.timestamp)) : null;

  return {
    ...snapshot,
    activeChains: Array.from(activeChains),
    ensName: ethInfo.ens_domain_name ?? null,
    publicLabel: ethInfo.public_tags?.[0]?.display_name || ethInfo.name || null,
    isContract: Boolean(ethInfo.is_contract),
    transfers,
    coins,
    scannedTransfers,
    oldestScannedAt,
    hasMoreHistory,
  };
}
