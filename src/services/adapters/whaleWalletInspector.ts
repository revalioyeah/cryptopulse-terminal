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
 * - BNB Chain (BSC), Arbitrum, Base, Polygon, Mantle, Sonic, Linea, zkSync, Blast, Gnosis
 *   (RPC publik + Rabby Multi-Chain Token API dengan antrean sopan & cache 5 menit):
 *   saldo native + seluruh token ERC-20/BEP-20 terverifikasi — termasuk token DEX / non-Binance!
 *
 * Estimasi harga modal dihitung dari candle 1 jam Binance pada saat tiap transfer masuk terjadi.
 */

const BLOCKSCOUT_ETH_API = 'https://eth.blockscout.com/api/v2';
const BLOCKSCOUT_OP_API = 'https://explorer.optimism.io/api/v2';
const ROUTESCAN_AVAX_API = 'https://api.routescan.io/v2/network/mainnet/evm/43114/etherscan/api';
const HYPERLIQUID_INFO_API = 'https://api.hyperliquid.xyz/info';
const RABBY_API = 'https://api.rabby.io/v1/user';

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
  | 'POL'
  | 'MNT'
  | 'SONIC'
  | 'LINEA'
  | 'ZKSYNC'
  | 'OTHER';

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
  MNT: 'Mantle',
  SONIC: 'Sonic',
  LINEA: 'Linea',
  ZKSYNC: 'zkSync',
  OTHER: 'EVM Lain',
};

const RABBY_CHAIN_TO_ID: Record<string, ChainId> = {
  eth: 'ETH',
  bsc: 'BSC',
  arb: 'ARB',
  base: 'BASE',
  op: 'OP',
  matic: 'POL',
  avax: 'AVAX',
  hyper: 'HYPEREVM',
  mnt: 'MNT',
  sonic: 'SONIC',
  linea: 'LINEA',
  era: 'ZKSYNC',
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

const STABLECOINS = new Set([
  'USDT', 'USDC', 'DAI', 'USDE', 'SUSDE', 'FDUSD', 'TUSD', 'BUSD', 'RLUSD', 'PYUSD', 'USDS', 'USDP',
  'FRAX', 'CRVUSD', 'GHO', 'LUSD', 'EURC', 'EURI', 'USD1', 'BSC-USD',
]);

const TRANSFER_SKIP_STABLES = new Set([
  ...STABLECOINS,
  'WETH', 'STETH', 'WSTETH', 'WBTC', 'CBETH', 'RETH', 'WEETH', 'PAXG', 'XAUT',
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
  isBinanceTradable: boolean;
  isStable?: boolean;
  contractAddress?: string;
  logoUrl?: string;
}

export interface WalletCoinSummary {
  baseAsset: string;
  symbol: string;
  tokenName: string;
  chains: ChainId[];
  livePrice: number;
  isBinanceTradable: boolean;
  isStable?: boolean;
  contractAddress?: string;
  logoUrl?: string;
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
  address_hash?: string;
  address?: string;
  symbol?: string | null;
  name?: string | null;
  exchange_rate?: string | null;
  decimals?: string | null;
  icon_url?: string | null;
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

interface RabbyUsedChain {
  id?: string;
  name?: string;
}

interface RabbyTokenItem {
  id?: string;
  chain?: string;
  name?: string;
  symbol?: string;
  optimized_symbol?: string | null;
  display_symbol?: string | null;
  decimals?: number;
  amount?: number;
  price?: number;
  is_verified?: boolean | null;
  is_core?: boolean | null;
  logo_url?: string | null;
}

export class WalletInspectError extends Error {}

/** Ambil alamat 0x dari input bebas: alamat polos, link Arkham, Etherscan, BscScan, Snowtrace, DeBank, dsb. */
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

const NODEREAL_BSC_API = 'https://bsc-mainnet.nodereal.io/v1/64a9df0874fb4a93b9d0a3849de012d3';
const DEXSCREENER_TOKENS_API = 'https://api.dexscreener.com/tokens/v1';

interface NodeRealTokenHolding {
  tokenAddress?: string;
  tokenBalance?: string;
  tokenName?: string;
  tokenSymbol?: string;
  tokenDecimals?: string;
}

interface NodeRealAssetTransfer {
  from?: string;
  to?: string;
  value?: string;
  asset?: string;
  name?: string;
  hash?: string;
  contractAddress?: string;
  decimal?: string;
  blockTimeStamp?: number;
  logIndex?: number;
}

interface DexScreenerPair {
  baseToken?: { address?: string; symbol?: string; name?: string };
  priceUsd?: string;
  liquidity?: { usd?: number };
  info?: { imageUrl?: string };
}

function hexWeiToFloat(hexOrDec: string | undefined, decimals: number): number {
  if (!hexOrDec) return 0;
  try {
    const raw = hexOrDec.startsWith('0x') ? BigInt(hexOrDec) : BigInt(hexOrDec);
    const d = Math.min(Math.max(decimals, 0), 30);
    if (d <= 6) return Number(raw) / 10 ** d;
    const base = 10n ** BigInt(d);
    const scale = 10n ** BigInt(d - 6);
    const whole = raw / base;
    const frac = (raw % base) / scale;
    return Number(whole) + Number(frac) / 1e6;
  } catch {
    return 0;
  }
}

function parseHexOrDecInt(raw: string | undefined, fallback = 18): number {
  if (!raw) return fallback;
  const trimmed = raw.trim();
  const n = trimmed.startsWith('0x') || trimmed.startsWith('0X')
    ? Number.parseInt(trimmed, 16)
    : Number.parseInt(trimmed, 10);
  return Number.isFinite(n) ? n : fallback;
}

/**
 * Mengambil seluruh saldo BEP-20 di BNB Chain (BSC) via NodeReal Enhanced API + harga live
 * Binance/DexScreener (100% gratis, CORS *, tanpa API key, tahan spam lewat filter likuiditas ≥ $5K).
 */
async function fetchBscTokenHoldings(
  address: string,
  coinsMap: Record<string, Coin>,
): Promise<WalletHolding[]> {
  const payload = await postJson<{
    result?: { details?: NodeRealTokenHolding[] };
  }>(
    NODEREAL_BSC_API,
    {
      jsonrpc: '2.0',
      method: 'nr_getTokenHoldings',
      params: [address, '0x1', '0x28'],
      id: 1,
    },
    7000,
  );
  const details = payload?.result?.details;
  if (!Array.isArray(details) || details.length === 0) return [];

  // Kumpulkan alamat kontrak untuk cek harga & likuiditas serentak di DexScreener (maks 30 kontrak/call)
  const validRows = details
    .map((d) => {
      const addr = (d.tokenAddress ?? '').trim();
      const dec = parseHexOrDecInt(d.tokenDecimals, 18);
      const amount = hexWeiToFloat(d.tokenBalance, dec);
      return { d, addr, lowerAddr: addr.toLowerCase(), amount };
    })
    .filter((r) => /^0x[a-fA-F0-9]{40}$/.test(r.addr) && r.amount > 0);

  if (validRows.length === 0) return [];

  const priceByAddr = new Map<string, { px: number; liq: number; logo?: string }>();
  const addrsParam = validRows
    .slice(0, 28)
    .map((r) => r.addr)
    .join(',');
  try {
    const pairs = await fetchJson<DexScreenerPair[]>(
      `${DEXSCREENER_TOKENS_API}/bsc/${addrsParam}`,
      7000,
    );
    if (Array.isArray(pairs)) {
      for (const p of pairs) {
        const a = p.baseToken?.address?.toLowerCase();
        const liq = Number(p.liquidity?.usd ?? 0);
        const px = Number.parseFloat(p.priceUsd ?? '0');
        if (!a || !Number.isFinite(px) || px <= 0 || liq < 5_000) continue;
        const prev = priceByAddr.get(a);
        if (!prev || liq > prev.liq) {
          priceByAddr.set(a, { px, liq, logo: p.info?.imageUrl });
        }
      }
    }
  } catch {
    // fallback tetap cek stablecoin USDT/USDC/BNB terkenal di bawah
  }

  const BSC_KNOWN_STABLES: Record<string, string> = {
    '0x55d398326f99059ff775485246999027b3197955': 'USDT',
    '0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d': 'USDC',
    '0xc5f0f7b66764f6ec8c8dff7ba683102295e16409': 'FDUSD',
  };

  const out: WalletHolding[] = [];
  for (const row of validRows) {
    const knownStable = BSC_KNOWN_STABLES[row.lowerAddr];
    const rawSym = (knownStable || row.d.tokenSymbol || '').trim();
    if (!rawSym || rawSym.length > 24) continue;
    const upper = rawSym.toUpperCase();
    const ds = priceByAddr.get(row.lowerAddr);

    let livePrice = ds?.px ?? (knownStable ? 1 : 0);
    let isBinanceTradable = false;

    const binanceCoin = coinsMap[`${upper}USDT`];
    if (
      binanceCoin &&
      binanceCoin.price > 0 &&
      ds &&
      ds.px / binanceCoin.price >= 0.45 &&
      ds.px / binanceCoin.price <= 2.2
    ) {
      livePrice = binanceCoin.price;
      isBinanceTradable = true;
    }

    if (livePrice <= 0) continue;
    const valueUsd = row.amount * livePrice;
    if (!Number.isFinite(valueUsd) || valueUsd < 100 || valueUsd > 2_000_000_000) continue;

    out.push({
      baseAsset: isBinanceTradable || knownStable ? upper : rawSym,
      symbol: isBinanceTradable ? binanceCoin.symbol : `${upper}USDT`,
      tokenName: row.d.tokenName?.trim() || rawSym,
      chain: 'BSC',
      chainLabel: CHAIN_LABELS.BSC,
      detail: 'BEP-20',
      amount: row.amount,
      valueUsd,
      livePrice,
      isBinanceTradable,
      isStable: STABLECOINS.has(upper),
      contractAddress: row.addr,
      logoUrl: ds?.logo,
    });
  }

  return out;
}

/** Mengambil riwayat transfer BEP-20 terbaru di BNB Chain (untuk token bernilai yang dimiliki dompet). */
async function fetchBscTokenTransfers(
  address: string,
  bscHoldings: WalletHolding[],
): Promise<WalletTransfer[]> {
  if (bscHoldings.length === 0) return [];
  const lower = address.toLowerCase();
  const holdingByContract = new Map<string, WalletHolding>();
  for (const h of bscHoldings) {
    if (h.contractAddress && !h.isStable) {
      holdingByContract.set(h.contractAddress.toLowerCase(), h);
    }
  }
  if (holdingByContract.size === 0) return [];

  const [inRes, outRes] = await Promise.all([
    postJson<{ result?: { transfers?: NodeRealAssetTransfer[] } }>(
      NODEREAL_BSC_API,
      {
        jsonrpc: '2.0',
        method: 'nr_getAssetTransfers',
        params: [{ toAddress: address, category: ['20'], maxCount: '0x28', order: 'desc' }],
        id: 2,
      },
      7000,
    ),
    postJson<{ result?: { transfers?: NodeRealAssetTransfer[] } }>(
      NODEREAL_BSC_API,
      {
        jsonrpc: '2.0',
        method: 'nr_getAssetTransfers',
        params: [{ fromAddress: address, category: ['20'], maxCount: '0x28', order: 'desc' }],
        id: 3,
      },
      7000,
    ),
  ]);

  const rawList = [
    ...(inRes?.result?.transfers ?? []),
    ...(outRes?.result?.transfers ?? []),
  ];
  const seen = new Set<string>();
  const out: WalletTransfer[] = [];

  for (const tx of rawList) {
    const cAddr = (tx.contractAddress ?? '').toLowerCase();
    const held = holdingByContract.get(cAddr);
    if (!held) continue;
    const from = (tx.from ?? '').toLowerCase();
    const to = (tx.to ?? '').toLowerCase();
    const isIn = to === lower;
    const isOut = from === lower;
    if (isIn === isOut) continue;

    const dec = parseHexOrDecInt(tx.decimal, 18);
    const amount = hexWeiToFloat(tx.value, dec);
    if (amount <= 0) continue;
    const valueNowUsd = amount * held.livePrice;
    if (valueNowUsd < 50) continue;

    const txHash = tx.hash ?? '';
    const id = `BSC-${txHash}-${tx.logIndex ?? 0}-${cAddr}`;
    if (seen.has(id)) continue;
    seen.add(id);

    const cpAddr = isIn ? (tx.from ?? '') : (tx.to ?? '');
    const cp = labelFor({ hash: cpAddr });
    const ts = tx.blockTimeStamp ? tx.blockTimeStamp * 1000 : Date.now();
    const kind: WalletTransferKind = isIn
      ? cp.isExchange
        ? 'TARIK_DARI_BURSA'
        : 'TERIMA_DARI_DOMPET'
      : cp.isExchange
        ? 'SETOR_KE_BURSA'
        : 'KIRIM_KE_DOMPET';

    out.push({
      id,
      chain: 'BSC',
      chainLabel: CHAIN_LABELS.BSC,
      kind,
      direction: isIn ? 'IN' : 'OUT',
      baseAsset: held.baseAsset,
      symbol: held.symbol,
      tokenName: held.tokenName,
      amount,
      valueNowUsd,
      priceAtTime: null,
      valueAtTimeUsd: null,
      counterparty: cpAddr,
      counterpartyLabel: cp.label,
      counterpartyIsExchange: cp.isExchange,
      timestamp: ts,
      txHash,
      explorerTxUrl: txExplorerUrl('BSC', txHash),
    });
  }

  return out;
}

// --- Polite global serialized queue & cache for Rabby Multi-Chain Token API (for Arb/Base/Pol/Mantle/Sonic/etc.) ---
let rabbyQueue: Promise<unknown> = Promise.resolve();
let rabbyLastCallAt = 0;
let rabbyBlockedUntil = 0;
const rabbyTokensCache = new Map<string, { fetchedAt: number; holdings: WalletHolding[] }>();
const RABBY_CACHE_TTL_MS = 5 * 60 * 1000;
const NATIVELY_COVERED_RABBY_CHAINS = new Set(['eth', 'bsc', 'op', 'avax', 'hyper']);

function enqueueRabby<T>(fn: () => Promise<T>): Promise<T> {
  const run = rabbyQueue.then(async () => {
    const wait = Math.max(0, 600 - (Date.now() - rabbyLastCallAt));
    if (wait > 0) await new Promise((r) => globalThis.setTimeout(r, wait));
    rabbyLastCallAt = Date.now();
    return fn();
  });
  rabbyQueue = run.catch(() => undefined);
  return run;
}

async function fetchRabbyJson<T>(pathAndQuery: string): Promise<{ data: T | null; rateLimited: boolean }> {
  if (Date.now() < rabbyBlockedUntil) return { data: null, rateLimited: true };
  return enqueueRabby(async () => {
    if (Date.now() < rabbyBlockedUntil) return { data: null, rateLimited: true };
    const controller = new AbortController();
    const timer = globalThis.setTimeout(() => controller.abort(), 7000);
    try {
      const res = await fetch(`${RABBY_API}${pathAndQuery}`, { signal: controller.signal });
      if (res.status === 429) {
        rabbyBlockedUntil = Date.now() + 60_000;
        return { data: null, rateLimited: true };
      }
      if (!res.ok) return { data: null, rateLimited: false };
      return { data: (await res.json()) as T, rateLimited: false };
    } catch {
      return { data: null, rateLimited: false };
    } finally {
      globalThis.clearTimeout(timer);
    }
  });
}

/**
 * Menemukan saldo token ERC-20 terverifikasi di jaringan L2 tambahan (Arbitrum, Base, Polygon,
 * Mantle, Sonic, Linea, zkSync, dll.) melalui Rabby API. Jaringan ETH/BSC/OP/AVAX/Hyper sudah
 * ditangani langsung oleh Blockscout/NodeReal/RPC sehingga kuota Rabby sangat hemat.
 */
async function fetchRabbyExtraL2Tokens(
  address: string,
  coinsMap: Record<string, Coin>,
): Promise<WalletHolding[]> {
  const key = address.toLowerCase();
  const cached = rabbyTokensCache.get(key);
  if (cached && Date.now() - cached.fetchedAt < RABBY_CACHE_TTL_MS) {
    return cached.holdings;
  }

  const usedRes = await fetchRabbyJson<RabbyUsedChain[]>(`/used_chain_list?id=${address}`);
  if (usedRes.rateLimited) return [];
  const usedChains = usedRes.data;
  if (!Array.isArray(usedChains) || usedChains.length === 0) {
    rabbyTokensCache.set(key, { fetchedAt: Date.now(), holdings: [] });
    return [];
  }

  const extraChains = usedChains
    .map((c) => (c.id ?? '').toLowerCase())
    .filter((id) => Boolean(id) && !NATIVELY_COVERED_RABBY_CHAINS.has(id))
    .slice(0, 3);

  if (extraChains.length === 0) {
    rabbyTokensCache.set(key, { fetchedAt: Date.now(), holdings: [] });
    return [];
  }

  const holdings: WalletHolding[] = [];
  let hitRateLimit = false;

  for (const rabbyChain of extraChains) {
    const tokRes = await fetchRabbyJson<RabbyTokenItem[]>(
      `/token_list?id=${address}&chain_id=${encodeURIComponent(rabbyChain)}&is_all=false`,
    );
    if (tokRes.rateLimited) {
      hitRateLimit = true;
      break;
    }
    const tokens = tokRes.data;
    if (!Array.isArray(tokens)) continue;

    const mappedChain: ChainId = RABBY_CHAIN_TO_ID[rabbyChain] ?? 'OTHER';
    const fallbackLabel =
      usedChains.find((c) => c.id?.toLowerCase() === rabbyChain)?.name || CHAIN_LABELS[mappedChain];

    for (const t of tokens) {
      if (!t.is_verified && !t.is_core) continue;
      const rawSym = (t.optimized_symbol || t.display_symbol || t.symbol || '').trim();
      if (!rawSym || rawSym.length > 20) continue;
      const upper = rawSym.toUpperCase();
      const amount = Number(t.amount ?? 0);
      const rabbyPrice = Number(t.price ?? 0);
      if (!Number.isFinite(amount) || amount <= 0 || !Number.isFinite(rabbyPrice) || rabbyPrice <= 0) {
        continue;
      }

      const binanceCoin = coinsMap[`${upper}USDT`];
      const priceMatch =
        binanceCoin &&
        binanceCoin.price > 0 &&
        rabbyPrice / binanceCoin.price >= 0.45 &&
        rabbyPrice / binanceCoin.price <= 2.2;

      const livePrice = priceMatch ? binanceCoin.price : rabbyPrice;
      const valueUsd = amount * livePrice;
      if (!Number.isFinite(valueUsd) || valueUsd < 100 || valueUsd > 2_000_000_000) continue;

      const isContract = Boolean(t.id && /^0x[a-fA-F0-9]{40}$/.test(t.id));

      holdings.push({
        baseAsset: priceMatch ? upper : rawSym,
        symbol: priceMatch ? binanceCoin.symbol : `${upper}USDT`,
        tokenName: t.name?.trim() || rawSym,
        chain: mappedChain,
        chainLabel: mappedChain === 'OTHER' ? fallbackLabel : CHAIN_LABELS[mappedChain],
        detail: isContract ? 'ERC-20' : 'Native',
        amount,
        valueUsd,
        livePrice,
        isBinanceTradable: Boolean(priceMatch),
        isStable: STABLECOINS.has(upper),
        contractAddress: isContract ? t.id : undefined,
        logoUrl: t.logo_url ?? undefined,
      });
    }
  }

  if (!hitRateLimit) {
    rabbyTokensCache.set(key, { fetchedAt: Date.now(), holdings });
  }
  return holdings;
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
): { price: number; symbol: string; name: string; isBinanceTradable: boolean } | null {
  const upper = baseAsset.trim().toUpperCase();
  const coin = coinsMap[`${upper}USDT`];
  if (coin && coin.price > 0) {
    return { price: coin.price, symbol: coin.symbol, name: coin.name, isBinanceTradable: true };
  }
  const hlPrice = hlMids[upper];
  if (hlPrice && hlPrice > 0) {
    return { price: hlPrice, symbol: `${upper}USDT`, name: upper, isBinanceTradable: false };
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

/** Resolve ERC-20 token for holdings (accepts Binance coins, blue-chip wrapped/stables, and priced DEX tokens). */
function resolveHoldingToken(
  token: BlockscoutToken | undefined,
  coinsMap: Record<string, Coin>,
): {
  base: string;
  symbol: string;
  name: string;
  price: number;
  isBinanceTradable: boolean;
  isStable: boolean;
} | null {
  const rawSym = (token?.symbol ?? '').trim();
  if (!rawSym || rawSym.length > 20 || !/^[A-Za-z0-9._-]+$/.test(rawSym)) return null;
  const upper = rawSym.toUpperCase();
  const rate = Number.parseFloat(token?.exchange_rate ?? '0');
  if (!Number.isFinite(rate) || rate <= 0) return null;

  const coin = coinsMap[`${upper}USDT`];
  if (coin && coin.price > 0) {
    const ratio = rate / coin.price;
    if (ratio < 0.45 || ratio > 2.2) return null; // blokir token palsu/spoof
    return {
      base: upper,
      symbol: coin.symbol,
      name: token?.name?.trim() || coin.name,
      price: coin.price,
      isBinanceTradable: true,
      isStable: STABLECOINS.has(upper),
    };
  }

  return {
    base: rawSym,
    symbol: `${upper}USDT`,
    name: token?.name?.trim() || rawSym,
    price: rate,
    isBinanceTradable: false,
    isStable: STABLECOINS.has(upper),
  };
}

/** Strict Binance Spot ERC-20 filter for transfer history & cost-basis VWAP. */
function resolveTransferErc20Coin(
  token: BlockscoutToken | undefined,
  coinsMap: Record<string, Coin>,
): { coin: Coin; base: string } | null {
  const base = (token?.symbol ?? '').trim().toUpperCase();
  if (!base || !/^[A-Z0-9]{2,12}$/.test(base) || TRANSFER_SKIP_STABLES.has(base)) return null;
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
 * Snapshot multi-chain cepat untuk Radar Dompet Bandar Pantauan.
 * Memindai Ethereum, Avalanche, HyperEVM, HyperCore, Optimism, BNB Chain (BSC), Arbitrum,
 * Base, Polygon, Mantle, Sonic, Linea, zkSync — termasuk token ERC-20/BEP-20 & DEX!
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
    bscHoldings,
    rabbyHoldings,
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
    fetchBscTokenHoldings(address, coinsMap),
    fetchRabbyExtraL2Tokens(address, coinsMap),
  ]);

  const holdingsByKey = new Map<string, WalletHolding>();
  const activeChains = new Set<ChainId>();

  const pushHolding = (h: WalletHolding) => {
    if (!Number.isFinite(h.valueUsd) || h.valueUsd < 100 || h.valueUsd > 2_000_000_000) return;
    const dedupKey = `${h.chain}:${h.baseAsset.toUpperCase()}:${h.detail === 'Staking' ? 'STAKE' : 'BAL'}`;
    const existing = holdingsByKey.get(dedupKey);
    if (!existing) {
      holdingsByKey.set(dedupKey, h);
    } else if (h.logoUrl && !existing.logoUrl) {
      holdingsByKey.set(dedupKey, {
        ...existing,
        logoUrl: h.logoUrl,
        contractAddress: existing.contractAddress ?? h.contractAddress,
      });
    }
    activeChains.add(h.chain);
  };

  // 1. Ethereum native ETH + ERC-20 (Blockscout)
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
        isBinanceTradable: px.isBinanceTradable,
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
      const resolved = resolveHoldingToken(b.token, coinsMap);
      if (!resolved) continue;
      const amt = toAmount(b.value, b.token?.decimals);
      pushHolding({
        baseAsset: resolved.base,
        symbol: resolved.symbol,
        tokenName: resolved.name,
        chain,
        chainLabel: CHAIN_LABELS[chain],
        detail: 'ERC-20',
        amount: amt,
        valueUsd: amt * resolved.price,
        livePrice: resolved.price,
        isBinanceTradable: resolved.isBinanceTradable,
        isStable: resolved.isStable,
        contractAddress: b.token?.address_hash ?? b.token?.address,
        logoUrl: b.token?.icon_url ?? undefined,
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
      isBinanceTradable: px.isBinanceTradable,
    });
  }

  // 3. Hyperliquid HyperCore Spot + Staked HYPE
  const hypePrice = getAssetPrice('HYPE', coinsMap, hlMids);
  if (hlSpot?.balances && Array.isArray(hlSpot.balances)) {
    for (const b of hlSpot.balances) {
      const rawCoin = (b.coin ?? '').trim().toUpperCase();
      const amount = Number.parseFloat(b.total ?? '0');
      if (!rawCoin || !Number.isFinite(amount) || amount <= 0) continue;
      if (STABLECOINS.has(rawCoin)) continue;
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
        isBinanceTradable: px.isBinanceTradable,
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
      isBinanceTradable: hypePrice.isBinanceTradable,
    });
  }

  // 4. NodeReal BSC BEP-20 + Rabby Extra L2 Verified Tokens
  for (const h of bscHoldings) {
    pushHolding(h);
  }
  for (const h of rabbyHoldings) {
    pushHolding(h);
  }

  const perpAccountUsd = Number.parseFloat(hlPerp?.marginSummary?.accountValue ?? '0') || 0;
  if (perpAccountUsd >= 100) activeChains.add('HYPERCORE');

  const holdings = Array.from(holdingsByKey.values()).sort((a, b) => b.valueUsd - a.valueUsd);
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
 * - Saldo multi-chain lintas seluruh jaringan EVM utama + Hyperliquid (termasuk token DEX/BEP-20)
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
      'Alamat tidak valid. Tempel alamat 0x… (42 karakter) atau link Arkham/Etherscan/BscScan.',
    );
  }
  const lower = address.toLowerCase();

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

  const processBlockscoutTransfers = (items: BlockscoutTransferItem[], chain: ChainId) => {
    for (const item of items) {
      const resolved = resolveTransferErc20Coin(item.token, coinsMap);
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
      if (amount * avaxCoin.price < 50) continue;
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

  const avaxTokenItems = Array.isArray(avaxTokenRes?.result) ? avaxTokenRes.result : [];
  for (const tx of avaxTokenItems) {
    const base = (tx.tokenSymbol ?? '').trim().toUpperCase();
    if (!base || TRANSFER_SKIP_STABLES.has(base)) continue;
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

  // 4. Proses riwayat transfer BEP-20 di BNB Chain (untuk token bernilai yang dimiliki dompet)
  const bscHoldingsForTx = snapshot.holdings.filter((h) => h.chain === 'BSC');
  const bscTransfers = await fetchBscTokenTransfers(address, bscHoldingsForTx);
  for (const t of bscTransfers) {
    activeChains.add('BSC');
    transfers.push(t);
  }

  // Harga historis per koin (maks 6 koin Binance terbesar) dari candle 1H Binance
  const valueBySymbol = new Map<string, number>();
  for (const t of transfers) {
    if (!coinsMap[t.symbol]) continue;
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

  // Ringkasan per koin (gabungkan transfers + seluruh holdings termasuk token DEX/BEP-20/HyperEVM)
  const keys = new Set<string>([
    ...transfers.map((t) => t.symbol.toUpperCase()),
    ...snapshot.holdings.map((h) => h.symbol.toUpperCase()),
  ]);

  const coins: WalletCoinSummary[] = [];

  for (const key of keys) {
    const list = transfers.filter((t) => t.symbol.toUpperCase() === key);
    const heldList = snapshot.holdings.filter((h) => h.symbol.toUpperCase() === key);
    const refTransfer = list[0];
    const refHolding = heldList[0];
    const symbol = refTransfer?.symbol ?? refHolding?.symbol ?? key;
    const baseAsset = refTransfer?.baseAsset ?? refHolding?.baseAsset ?? symbol.replace(/USDT$/, '');
    const tokenName = refTransfer?.tokenName ?? refHolding?.tokenName ?? baseAsset;
    const isBinanceTradable = refHolding
      ? refHolding.isBinanceTradable
      : Boolean(coinsMap[symbol]);
    const livePrice = (isBinanceTradable ? coinsMap[symbol]?.price : undefined) ?? refHolding?.livePrice ?? 0;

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
      isBinanceTradable,
      isStable: refHolding?.isStable,
      contractAddress: refHolding?.contractAddress,
      logoUrl: refHolding?.logoUrl,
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
