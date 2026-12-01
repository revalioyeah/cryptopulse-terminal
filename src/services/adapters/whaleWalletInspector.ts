import type { Coin } from '../../types';

/**
 * Whale Wallet Inspector (Ethereum Mainnet, 100% gratis via Blockscout v2 + Binance public klines).
 *
 * Berbeda dengan feed "Akumulasi Bandar" (yang hanya memindai ±50 transfer terbaru dari dompet bursa
 * & 10 kontrak token), inspector ini membaca langsung riwayat dompet yang dicari user:
 * - Saldo koin saat ini (yang tradable di Binance Spot)
 * - Hingga 200 transfer ERC-20 terakhir, diklasifikasikan relatif terhadap dompet tsb (masuk/keluar,
 *   dari/ke bursa atau dompet lain)
 * - Ringkasan per koin: total masuk, keluar, net akumulasi, jumlah sumber berbeda
 * - Perkiraan harga modal berdasarkan harga candle Binance pada jam transfer terjadi
 */

const BLOCKSCOUT_ETH_API = 'https://eth.blockscout.com/api/v2';
const binanceEnv = (import.meta as unknown as { env?: Record<string, string | undefined> }).env;
const BINANCE_DATA_API = binanceEnv?.VITE_BINANCE_DATA_API_URL?.trim() || 'https://data-api.binance.vision';

const MAX_TRANSFER_PAGES = 4; // 4 × 50 = 200 transfer terakhir

/** Label dompet bursa/kustodian yang dikenal (lowercase). */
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

const EXCHANGE_NAME_HINTS = ['binance', 'coinbase', 'okx', 'okex', 'bybit', 'kraken', 'kucoin', 'gate.io', 'htx', 'huobi', 'bitget', 'mexc', 'upbit', 'bitfinex'];

const STABLE_OR_WRAPPED = new Set([
  'USDT', 'USDC', 'DAI', 'USDE', 'SUSDE', 'FDUSD', 'TUSD', 'BUSD', 'RLUSD', 'PYUSD', 'USDS', 'USDP',
  'FRAX', 'CRVUSD', 'GHO', 'LUSD', 'EURC', 'EURI', 'USD1', 'WETH', 'STETH', 'WSTETH', 'WBTC', 'CBETH',
  'RETH', 'WEETH', 'PAXG', 'XAUT',
]);

export type WalletTransferKind =
  | 'TARIK_DARI_BURSA' // masuk dari dompet bursa → indikasi beli
  | 'TERIMA_DARI_DOMPET' // masuk dari dompet lain (OTC / konsolidasi / transfer)
  | 'SETOR_KE_BURSA' // keluar ke bursa → waspada jual
  | 'KIRIM_KE_DOMPET'; // keluar ke dompet lain

export interface WalletTransfer {
  id: string;
  kind: WalletTransferKind;
  direction: 'IN' | 'OUT';
  baseAsset: string;
  symbol: string;
  tokenName: string;
  amount: number;
  /** Nilai saat ini (amount × harga live). */
  valueNowUsd: number;
  /** Harga koin (Binance) pada jam transfer terjadi, null bila tidak tersedia. */
  priceAtTime: number | null;
  valueAtTimeUsd: number | null;
  counterparty: string;
  counterpartyLabel: string;
  counterpartyIsExchange: boolean;
  timestamp: number;
  txHash: string;
}

export interface WalletCoinSummary {
  baseAsset: string;
  symbol: string;
  tokenName: string;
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
  lastActivityAt: number;
  /** Rata-rata harga perolehan (VWAP dari transfer masuk, berdasarkan candle 1 jam Binance). */
  avgInPrice: number | null;
  balanceNow: number | null;
  balanceUsdNow: number | null;
  verdict: 'AKUMULASI_KUAT' | 'AKUMULASI' | 'NETRAL' | 'DISTRIBUSI' | 'DISTRIBUSI_KUAT';
}

export interface WalletHolding {
  baseAsset: string;
  symbol: string;
  tokenName: string;
  amount: number;
  valueUsd: number;
  livePrice: number;
}

export interface WhaleWalletProfile {
  address: string;
  ensName: string | null;
  publicLabel: string | null;
  isContract: boolean;
  ethBalance: number;
  ethBalanceUsd: number;
  holdings: WalletHolding[];
  holdingsTotalUsd: number;
  transfers: WalletTransfer[];
  coins: WalletCoinSummary[];
  scannedTransfers: number;
  oldestScannedAt: number | null;
  hasMoreHistory: boolean;
  fetchedAt: number;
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

export class WalletInspectError extends Error {}

/** Ambil alamat 0x dari input bebas: alamat polos, link Arkham, Etherscan, DeBank, dsb. */
export function extractEvmAddress(input: string): string | null {
  const match = input.match(/0x[a-fA-F0-9]{40}(?![a-fA-F0-9])/);
  return match ? match[0] : null;
}

async function fetchJson<T>(url: string, timeoutMs = 9000): Promise<T> {
  const controller = new AbortController();
  const timer = globalThis.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (res.status === 429) throw new WalletInspectError('Server Blockscout sedang membatasi permintaan (429). Coba lagi 1 menit lagi.');
    if (!res.ok) throw new WalletInspectError(`Blockscout HTTP ${res.status}`);
    return (await res.json()) as T;
  } catch (err) {
    if (err instanceof WalletInspectError) throw err;
    throw new WalletInspectError('Gagal terhubung ke Blockscout (timeout/jaringan). Coba lagi.');
  } finally {
    globalThis.clearTimeout(timer);
  }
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
  return { label: ref?.is_contract ? `Kontrak ${shortAddr(addr)}` : `Dompet ${shortAddr(addr)}`, isExchange: false };
}

/** Validasi token: harus tradable di Binance Spot & harga Blockscout ≈ harga Binance (anti token palsu). */
function resolveCoin(token: BlockscoutToken | undefined, coinsMap: Record<string, Coin>): { coin: Coin; base: string } | null {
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

/** Harga candle 1 jam Binance (mid H/L) untuk setiap jam yang dibutuhkan, per simbol. */
async function fetchHourlyPrices(symbol: string, timestamps: number[]): Promise<Map<number, number>> {
  const out = new Map<number, number>();
  if (timestamps.length === 0) return out;
  const HOUR = 3_600_000;
  const hours = Array.from(new Set(timestamps.map((t) => Math.floor(t / HOUR) * HOUR))).sort((a, b) => a - b);

  // Kelompokkan jam ke dalam jendela ≤1000 candle agar tiap jendela cukup 1 request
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
          if (Number.isFinite(high) && Number.isFinite(low) && high > 0) out.set(r[0], (high + low) / 2);
        }
      } catch {
        // harga historis opsional — abaikan bila gagal
      } finally {
        globalThis.clearTimeout(timer);
      }
    }),
  );
  return out;
}

function decideVerdict(s: Omit<WalletCoinSummary, 'verdict'>): WalletCoinSummary['verdict'] {
  const gross = s.totalIn + s.totalOut;
  if (gross <= 0) return 'NETRAL';
  const netRatio = s.netAmount / gross;
  if (s.outToExchange > s.totalIn * 0.5 && netRatio < -0.2) return 'DISTRIBUSI_KUAT';
  if (netRatio <= -0.2) return 'DISTRIBUSI';
  if (netRatio >= 0.6 && (s.inCount >= 3 || s.distinctSources >= 2 || s.inFromExchange > 0)) return 'AKUMULASI_KUAT';
  if (netRatio >= 0.2) return 'AKUMULASI';
  return 'NETRAL';
}

export async function inspectWhaleWallet(
  rawInput: string,
  coinsMap: Record<string, Coin>,
): Promise<WhaleWalletProfile> {
  const address = extractEvmAddress(rawInput);
  if (!address) throw new WalletInspectError('Alamat tidak valid. Tempel alamat 0x… (42 karakter) atau link Arkham/Etherscan.');
  const lower = address.toLowerCase();

  const [info, tokenBalances] = await Promise.all([
    fetchJson<BlockscoutAddressInfo>(`${BLOCKSCOUT_ETH_API}/addresses/${address}`).catch((err: unknown) => {
      if (err instanceof WalletInspectError && err.message.includes('404')) return {} as BlockscoutAddressInfo;
      throw err;
    }),
    fetchJson<BlockscoutTokenBalance[] | { items?: BlockscoutTokenBalance[] }>(
      `${BLOCKSCOUT_ETH_API}/addresses/${address}/tokens?type=ERC-20`,
    ).catch(() => [] as BlockscoutTokenBalance[]),
  ]);

  // Riwayat transfer ERC-20 (paginasi Blockscout)
  const rawTransfers: BlockscoutTransferItem[] = [];
  let nextParams: Record<string, string | number> | null | undefined = undefined;
  let hasMoreHistory = false;
  for (let page = 0; page < MAX_TRANSFER_PAGES; page += 1) {
    const qs = new URLSearchParams({ type: 'ERC-20' });
    if (nextParams) for (const [k, v] of Object.entries(nextParams)) qs.set(k, String(v));
    let data: BlockscoutTransfersPage;
    try {
      data = await fetchJson<BlockscoutTransfersPage>(`${BLOCKSCOUT_ETH_API}/addresses/${address}/token-transfers?${qs.toString()}`);
    } catch (err) {
      if (page === 0) throw err;
      hasMoreHistory = true;
      break;
    }
    rawTransfers.push(...(data.items ?? []));
    nextParams = data.next_page_params;
    if (!nextParams) break;
    if (page === MAX_TRANSFER_PAGES - 1) hasMoreHistory = true;
  }

  // Saldo
  const balanceList = Array.isArray(tokenBalances) ? tokenBalances : (tokenBalances.items ?? []);
  const holdings: WalletHolding[] = [];
  for (const b of balanceList) {
    const resolved = resolveCoin(b.token, coinsMap);
    if (!resolved) continue;
    const amount = toAmount(b.value, b.token?.decimals);
    const valueUsd = amount * resolved.coin.price;
    if (valueUsd < 100) continue;
    holdings.push({
      baseAsset: resolved.base,
      symbol: resolved.coin.symbol,
      tokenName: b.token?.name?.trim() || resolved.coin.name,
      amount,
      valueUsd,
      livePrice: resolved.coin.price,
    });
  }
  holdings.sort((a, b) => b.valueUsd - a.valueUsd);

  const ethPrice = coinsMap.ETHUSDT?.price ?? Number.parseFloat(info.exchange_rate ?? '0');
  const ethBalance = toAmount(info.coin_balance ?? '0', '18');

  // Klasifikasi transfer relatif terhadap dompet ini
  const transfers: WalletTransfer[] = [];
  for (const item of rawTransfers) {
    const resolved = resolveCoin(item.token, coinsMap);
    if (!resolved) continue;
    const from = (item.from?.hash ?? '').toLowerCase();
    const to = (item.to?.hash ?? '').toLowerCase();
    const isIn = to === lower;
    const isOut = from === lower;
    if (isIn === isOut) continue; // self-transfer / tidak terkait
    const amount = toAmount(item.total?.value, item.total?.decimals ?? item.token?.decimals);
    if (amount <= 0) continue;
    const cpRef = isIn ? item.from : item.to;
    const cp = labelFor(cpRef);
    const ts = item.timestamp ? Date.parse(item.timestamp) : Date.now();
    const kind: WalletTransferKind = isIn
      ? cp.isExchange ? 'TARIK_DARI_BURSA' : 'TERIMA_DARI_DOMPET'
      : cp.isExchange ? 'SETOR_KE_BURSA' : 'KIRIM_KE_DOMPET';
    transfers.push({
      id: `${item.transaction_hash ?? ts}-${item.log_index ?? 0}`,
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
      txHash: item.transaction_hash ?? '',
    });
  }

  // Harga historis per koin (maks 6 koin teratas berdasarkan nilai) untuk estimasi modal
  const valueBySymbol = new Map<string, number>();
  for (const t of transfers) valueBySymbol.set(t.symbol, (valueBySymbol.get(t.symbol) ?? 0) + t.valueNowUsd);
  const topSymbols = [...valueBySymbol.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([s]) => s);
  const priceMaps = new Map<string, Map<number, number>>();
  await Promise.all(
    topSymbols.map(async (sym) => {
      const ts = transfers.filter((t) => t.symbol === sym).map((t) => t.timestamp);
      priceMaps.set(sym, await fetchHourlyPrices(sym, ts));
    }),
  );
  for (const t of transfers) {
    const pm = priceMaps.get(t.symbol);
    const p = pm?.get(Math.floor(t.timestamp / 3_600_000) * 3_600_000);
    if (p) {
      t.priceAtTime = p;
      t.valueAtTimeUsd = p * t.amount;
    }
  }

  // Ringkasan per koin
  const bySymbol = new Map<string, WalletTransfer[]>();
  for (const t of transfers) {
    const arr = bySymbol.get(t.symbol);
    if (arr) arr.push(t);
    else bySymbol.set(t.symbol, [t]);
  }
  const holdingBySymbol = new Map(holdings.map((h) => [h.symbol, h] as const));
  const coins: WalletCoinSummary[] = [];
  for (const [symbol, list] of bySymbol) {
    const first = list[0];
    const coin = coinsMap[symbol];
    const ins = list.filter((t) => t.direction === 'IN');
    const outs = list.filter((t) => t.direction === 'OUT');
    const totalIn = ins.reduce((s, t) => s + t.amount, 0);
    const totalOut = outs.reduce((s, t) => s + t.amount, 0);
    const pricedIns = ins.filter((t) => t.priceAtTime !== null);
    const pricedQty = pricedIns.reduce((s, t) => s + t.amount, 0);
    const avgInPrice = pricedQty > 0 ? pricedIns.reduce((s, t) => s + (t.priceAtTime ?? 0) * t.amount, 0) / pricedQty : null;
    const holding = holdingBySymbol.get(symbol);
    const base: Omit<WalletCoinSummary, 'verdict'> = {
      baseAsset: first.baseAsset,
      symbol,
      tokenName: first.tokenName,
      livePrice: coin?.price ?? 0,
      totalIn,
      totalOut,
      netAmount: totalIn - totalOut,
      inFromExchange: ins.filter((t) => t.kind === 'TARIK_DARI_BURSA').reduce((s, t) => s + t.amount, 0),
      outToExchange: outs.filter((t) => t.kind === 'SETOR_KE_BURSA').reduce((s, t) => s + t.amount, 0),
      inCount: ins.length,
      outCount: outs.length,
      distinctSources: new Set(ins.map((t) => t.counterparty.toLowerCase())).size,
      firstInAt: ins.length ? Math.min(...ins.map((t) => t.timestamp)) : null,
      lastActivityAt: Math.max(...list.map((t) => t.timestamp)),
      avgInPrice,
      balanceNow: holding?.amount ?? null,
      balanceUsdNow: holding?.valueUsd ?? null,
    };
    coins.push({ ...base, verdict: decideVerdict(base) });
  }
  coins.sort((a, b) => Math.abs(b.netAmount * b.livePrice) - Math.abs(a.netAmount * a.livePrice));
  transfers.sort((a, b) => b.timestamp - a.timestamp);

  const holdingsTotalUsd = holdings.reduce((s, h) => s + h.valueUsd, 0);
  const oldest = rawTransfers.length
    ? Math.min(...rawTransfers.map((t) => (t.timestamp ? Date.parse(t.timestamp) : Date.now())))
    : null;

  return {
    address,
    ensName: info.ens_domain_name ?? null,
    publicLabel: info.public_tags?.[0]?.display_name || info.name || null,
    isContract: Boolean(info.is_contract),
    ethBalance,
    ethBalanceUsd: ethBalance * (Number.isFinite(ethPrice) ? ethPrice : 0),
    holdings,
    holdingsTotalUsd,
    transfers,
    coins,
    scannedTransfers: rawTransfers.length,
    oldestScannedAt: oldest,
    hasMoreHistory,
    fetchedAt: Date.now(),
  };
}
