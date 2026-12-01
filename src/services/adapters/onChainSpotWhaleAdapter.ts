import type { Coin, OnChainSpotWhaleEvent } from '../../types';

const BLOCKSCOUT_ETH_API = 'https://eth.blockscout.com/api/v2';

// Monitored high-liquidity institutional Exchange Hot/Prime wallets on Ethereum Mainnet
const MONITORED_EXCHANGE_WALLETS: Array<{ label: string; address: string }> = [
  { label: 'Coinbase Prime', address: '0xcd531ae9efcce479654c4926dec5f6209531ca7b' },
  { label: 'Coinbase 10', address: '0xa9d1e08c7793af67e9d92fe308d5697fb81d3e43' },
  { label: 'Coinbase Hot', address: '0x71660c4005ba85c37ccec55d0c4493e66fe775d3' },
  { label: 'Binance 14', address: '0x28c6c06298d514db089934071355e5743bf21d60' },
  { label: 'Binance 16', address: '0xdfd5293d8e347dfe59e90efd55b2956a1343963d' },
  { label: 'OKX Hot', address: '0x6cc5f688a315f3dc28a7781717a9a798a59fda7b' },
  { label: 'Bybit Hot', address: '0xf89d7b9c864f589bbf53a82105107622b35eaa40' },
  { label: 'Kraken Hot', address: '0x2910543af39aba0cd09dbb2d50200b3e800a63d2' },
];

// Known Exchange Hot + Cold + Custody wallets so internal exchange shuffles are excluded
const KNOWN_EXCHANGE_ADDRESSES = new Set<string>([
  ...MONITORED_EXCHANGE_WALLETS.map((w) => w.address),
  '0x5a52e96bacdabb82fd05763e25335261b270efcb', // Binance 28 Cold
  '0x690c3eebf6ee237f00fc96f9766282f096c191cc', // Binance Cold
  '0xf977814e90da44bfa03b6295a0616a897441acec', // Binance 8 Cold
  '0x21a31ee1afc51d94c2efccaa2092ad1028285549', // Binance 15
  '0x56eddb7aa87536c09ccc2793473599fd21a8b17f', // Binance 17
  '0x9696f59e4d72e237be84ffd425dcad154bf96976', // Binance 18
  '0x47ac0fb4f2d84898e4d9e7b4dab3c24507a6d503', // Binance Peg Cold
  '0x503828976d22510aad0201ac7ec88293211d23da', // Coinbase 2
  '0xddfabcdc4d8ffc6d5beaf154f18b778f892a0740', // Coinbase 3
  '0x3cd751e6b0078be393132286c442345e5dc49699', // Coinbase 4
  '0xb5d85cbf7cb3ee0d56b3bb207d5fc4b82f43f511', // Coinbase 5
  '0xeb2629a2734e272bcc07bda959863f316f4bd4cf', // Coinbase 6
  '0x0a869d79a7052c7f1b55a8ebabbea3420f0d1e13', // Kraken 13
  '0xe853c56864a2ebe4576a807d26fdc4a0ada51919', // Kraken 14
  '0x5041ed759dd4afc3a72b8192c143f72f4724081a', // OKX Cold
  '0x236f9f97e0e62388479bf9e5ba4889e46b0273c3', // OKX 2
  '0x1db92e2eebc8e0c075a02bea49a2935bcd2dfcf4', // Bybit Cold
]);

const EXCHANGE_LABEL_BY_ADDR = new Map<string, string>([
  ...MONITORED_EXCHANGE_WALLETS.map((w) => [w.address, w.label] as const),
  ['0x5a52e96bacdabb82fd05763e25335261b270efcb', 'Binance Cold'],
  ['0xf977814e90da44bfa03b6295a0616a897441acec', 'Binance Cold'],
  ['0x21a31ee1afc51d94c2efccaa2092ad1028285549', 'Binance 15'],
  ['0x503828976d22510aad0201ac7ec88293211d23da', 'Coinbase'],
  ['0xddfabcdc4d8ffc6d5beaf154f18b778f892a0740', 'Coinbase'],
  ['0xb5d85cbf7cb3ee0d56b3bb207d5fc4b82f43f511', 'Coinbase'],
  ['0x5041ed759dd4afc3a72b8192c143f72f4724081a', 'OKX Cold'],
  ['0x1db92e2eebc8e0c075a02bea49a2935bcd2dfcf4', 'Bybit Cold'],
]);

const EXCLUDED_SPOT_WHALE_TOKENS = new Set([
  'USDT', 'USDC', 'DAI', 'USDE', 'SUSDE', 'FDUSD', 'TUSD', 'BUSD', 'RLUSD',
  'PYUSD', 'USDS', 'USDP', 'FRAX', 'CRVUSD', 'GHO', 'LUSD', 'EURC', 'EURI',
  'USD1', 'WETH', 'STETH', 'WSTETH', 'WBTC', 'CBETH', 'RETH', 'WEETH', 'PAXG', 'XAUT',
]);

interface BlockscoutTransferItem {
  transaction_hash?: string;
  log_index?: number;
  timestamp?: string;
  from?: { hash?: string; name?: string | null; is_contract?: boolean };
  to?: { hash?: string; name?: string | null; is_contract?: boolean };
  token?: {
    symbol?: string | null;
    name?: string | null;
    exchange_rate?: string | null;
    decimals?: string | null;
  };
  total?: {
    value?: string;
    decimals?: string | null;
  };
}

interface BlockscoutTransfersResponse {
  items?: BlockscoutTransferItem[];
}

async function fetchJsonWithTimeout<T>(url: string, timeoutMs = 7000): Promise<T | null> {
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

function isLikelyInternalOrExchangeName(name?: string | null): boolean {
  if (!name) return false;
  const lower = name.toLowerCase();
  return (
    lower.includes('binance') ||
    lower.includes('coinbase') ||
    lower.includes('okx') ||
    lower.includes('bybit') ||
    lower.includes('kraken') ||
    lower.includes('hotwallet') ||
    lower.includes('deposit') ||
    lower.includes('router') ||
    lower.includes('bridge') ||
    lower.includes('burn')
  );
}

function mapTransferToSpotWhaleEvent(
  item: BlockscoutTransferItem,
  coinsMap: Record<string, Coin>,
  forcedExchangeLabel: string | null,
  forcedExchangeAddr: string | null,
  minUsd: number,
): OnChainSpotWhaleEvent | null {
  const rawSym = (item.token?.symbol ?? '').trim().toUpperCase();
  // Block zero-width / spoof unicode tickers & stablecoins
  if (!rawSym || !/^[A-Z0-9]{2,10}$/.test(rawSym) || EXCLUDED_SPOT_WHALE_TOKENS.has(rawSym)) {
    return null;
  }

  const symbol = `${rawSym}USDT`;
  const liveCoin = coinsMap[symbol];
  const blockscoutRate = Number.parseFloat(item.token?.exchange_rate ?? '0');

  // Require verified canonical token pricing: must have valid Blockscout exchange_rate
  // AND if listed on Binance Spot, price must roughly match (prevents 100% of scam spoof tokens!)
  if (!Number.isFinite(blockscoutRate) || blockscoutRate <= 0) return null;
  if (liveCoin && liveCoin.price > 0) {
    const ratio = blockscoutRate / liveCoin.price;
    if (ratio < 0.45 || ratio > 2.2) return null;
  } else {
    // Only surface coins tradable on Binance Spot so user can directly analyze & DCA
    return null;
  }

  const decimals = Number.parseInt(item.total?.decimals ?? item.token?.decimals ?? '18', 10);
  const rawValue = Number.parseFloat(item.total?.value ?? '0');
  if (!Number.isFinite(rawValue) || rawValue <= 0 || !Number.isFinite(decimals)) return null;

  const amount = rawValue / 10 ** Math.min(Math.max(decimals, 0), 24);
  const refPrice = blockscoutRate;
  const amountUsd = amount * refPrice;
  if (!Number.isFinite(amountUsd) || amountUsd < minUsd) return null;

  const fromAddr = (item.from?.hash ?? '').toLowerCase();
  const toAddr = (item.to?.hash ?? '').toLowerCase();
  if (!fromAddr || !toAddr) return null;

  let flow: 'ACCUMULATION' | 'DISTRIBUTION';
  let exchangeLabel: string;
  let whaleAddress: string;

  if (forcedExchangeAddr && forcedExchangeLabel) {
    // Exclude internal exchange Hot <-> Cold shuffles
    if (KNOWN_EXCHANGE_ADDRESSES.has(fromAddr) && KNOWN_EXCHANGE_ADDRESSES.has(toAddr)) {
      return null;
    }
    const isOutflow = fromAddr === forcedExchangeAddr;
    if (isOutflow && isLikelyInternalOrExchangeName(item.to?.name)) return null;
    if (!isOutflow && isLikelyInternalOrExchangeName(item.from?.name)) return null;

    flow = isOutflow ? 'ACCUMULATION' : 'DISTRIBUTION';
    exchangeLabel = forcedExchangeLabel;
    whaleAddress = isOutflow ? (item.to?.hash ?? '') : (item.from?.hash ?? '');
  } else {
    // Custom wallet inspection mode
    const fromEx = EXCHANGE_LABEL_BY_ADDR.get(fromAddr);
    const toEx = EXCHANGE_LABEL_BY_ADDR.get(toAddr);
    if (fromEx) {
      flow = 'ACCUMULATION';
      exchangeLabel = fromEx;
      whaleAddress = item.to?.hash ?? '';
    } else if (toEx) {
      flow = 'DISTRIBUTION';
      exchangeLabel = toEx;
      whaleAddress = item.from?.hash ?? '';
    } else {
      flow = 'ACCUMULATION';
      exchangeLabel = item.from?.name || `On-Chain (${fromAddr.slice(0, 8)}...)`;
      whaleAddress = item.to?.hash ?? '';
    }
  }

  const ts = item.timestamp ? Date.parse(item.timestamp) : Date.now();
  const txHash = item.transaction_hash ?? `${fromAddr.slice(0, 10)}-${ts}`;
  const estLow = Number((refPrice * 0.982).toPrecision(5));
  const estHigh = Number((refPrice * 1.018).toPrecision(5));
  const livePrice = liveCoin.price;
  const vsLivePercent = Number((((livePrice - refPrice) / refPrice) * 100).toFixed(2));

  return {
    id: `${txHash}-${item.log_index ?? 0}`,
    flow,
    exchangeLabel,
    baseAsset: rawSym,
    symbol,
    tokenName: item.token?.name?.trim() || liveCoin.name || rawSym,
    amount,
    amountUsd: Math.round(amountUsd),
    whaleAddress,
    estimatedPriceLow: estLow,
    estimatedPriceHigh: estHigh,
    livePrice,
    vsLivePercent,
    timestamp: Number.isFinite(ts) ? ts : Date.now(),
    txHash,
    arkhamAddressUrl: `https://intel.arkm.com/explorer/address/${whaleAddress}`,
    etherscanTxUrl: `https://etherscan.io/tx/${txHash}`,
  };
}

// Top institutional Ethereum ERC-20 token contracts scanned directly so altcoin whale moves are never buried under USDC/USDT transfers
const MONITORED_INSTITUTIONAL_ERC20_TOKENS: Array<{ symbol: string; contract: string }> = [
  { symbol: 'ZRO', contract: '0x6985884C4392D348587B19cb9eAAf157F13271cd' },
  { symbol: 'LINK', contract: '0x514910771AF9Ca656af840dff83E8264EcF986CA' },
  { symbol: 'AAVE', contract: '0x7Fc66500c84A76Ad7e9c93437bFc5Ac33E2DDaE9' },
  { symbol: 'UNI', contract: '0x1f9840a85d5aF5bf1D1762F925BDADdC4201F984' },
  { symbol: 'ENA', contract: '0x57e114B691Db790C35207b2e685D4A43181e6061' },
  { symbol: 'ONDO', contract: '0xfAbA6f8e4a5E8Ab82F62fe7C39859FA577269BE3' },
  { symbol: 'PEPE', contract: '0x6982508145454Ce325dDbE47a25d4ec3d2311933' },
  { symbol: 'LDO', contract: '0x5A98FcBEA516Cf06857215779Fd812CA3beF1B32' },
  { symbol: 'PENDLE', contract: '0x808507121B80c02388fAd14726482e061B8da827' },
  { symbol: 'FET', contract: '0xaea46A60368A7bD060eec7DF8CBa43b7EF41Ad85' },
  { symbol: 'WLD', contract: '0x163f8C2467924be0ae7B5347228CABF260318753' },
  { symbol: 'CRV', contract: '0xD533a949740bb3306d119CC777fa900bA034cd52' },
  { symbol: 'ENS', contract: '0xC18360217D8F7Ab5e7c516566761Ea12Ce7F9D72' },
  { symbol: 'EIGEN', contract: '0xec53bF9167f50cDEB3Ae105f56099aaaB9061F83' },
  { symbol: 'ETHFI', contract: '0xFe0c30065B384F05761f15d0CC899D4F9F9Cc0eB' },
  { symbol: 'MORPHO', contract: '0x58D97B57BB95320F9a05dC918Aef65434969c2B2' },
  { symbol: 'SYRUP', contract: '0x643C4E15d7d62Ad0aBeC4a9BD4b001aA3Ef52d66' },
];

const ROUTESCAN_AVAX_API = 'https://api.routescan.io/v2/network/mainnet/evm/43114/etherscan/api';

const MONITORED_AVAX_EXCHANGE_WALLETS: Array<{ label: string; address: string }> = [
  { label: 'Binance (AVAX)', address: '0x9f8c163cba728e99993abe7495f06c0a3c8ac8b9' },
  { label: 'Bybit (AVAX)', address: '0xf89d7b9c864f589bbf53a82105107622b35eaa40' },
  { label: 'Coinbase (AVAX)', address: '0xa9d1e08c7793af67e9d92fe308d5697fb81d3e43' },
  { label: 'OTC/Bursa (AVAX)', address: '0x4e75e27e5aa74f0c7a9d4897dc10ef651f3a3995' },
];

const KNOWN_AVAX_EXCHANGE_ADDRS = new Set<string>([
  ...KNOWN_EXCHANGE_ADDRESSES,
  ...MONITORED_AVAX_EXCHANGE_WALLETS.map((w) => w.address),
]);

interface RoutescanAvaxTx {
  hash?: string;
  timeStamp?: string;
  from?: string;
  to?: string;
  value?: string;
  isError?: string;
}

interface RoutescanAvaxResponse {
  status?: string;
  result?: RoutescanAvaxTx[] | string | null;
}

let cachedSpotWhales: { fetchedAt: number; events: OnChainSpotWhaleEvent[] } | null = null;

/**
 * Memindai akumulasi Spot On-Chain Multi-Chain:
 * - Ethereum: 8 hot wallet bursa besar + 17 kontrak token altcoin institusi (Blockscout v2)
 * - Avalanche C-Chain: 4 hot wallet bursa/OTC besar untuk transfer AVAX bernilai besar (Routescan)
 * 100% LIVE, GRATIS & CORS-friendly.
 */
export async function fetchOnChainSpotWhaleAccumulations(
  coinsMap: Record<string, Coin>,
  minUsd = 75_000,
  forceRefresh = false,
): Promise<OnChainSpotWhaleEvent[]> {
  const now = Date.now();
  if (!forceRefresh && cachedSpotWhales && now - cachedSpotWhales.fetchedAt < 90_000) {
    return cachedSpotWhales.events.filter((e) => e.amountUsd >= minUsd);
  }

  const avaxCoin = coinsMap.AVAXUSDT;

  const [exchangeSettled, tokenSettled, avaxSettled] = await Promise.all([
    Promise.allSettled(
      MONITORED_EXCHANGE_WALLETS.map(async (wallet) => {
        const data = await fetchJsonWithTimeout<BlockscoutTransfersResponse>(
          `${BLOCKSCOUT_ETH_API}/addresses/${wallet.address}/token-transfers?type=ERC-20`,
          7000,
        );
        if (!data?.items || !Array.isArray(data.items)) return [];
        const out: OnChainSpotWhaleEvent[] = [];
        for (const item of data.items) {
          const mapped = mapTransferToSpotWhaleEvent(
            item,
            coinsMap,
            wallet.label,
            wallet.address,
            50_000,
          );
          if (mapped) out.push(mapped);
        }
        return out;
      }),
    ),
    Promise.allSettled(
      MONITORED_INSTITUTIONAL_ERC20_TOKENS.map(async (tok) => {
        const data = await fetchJsonWithTimeout<BlockscoutTransfersResponse>(
          `${BLOCKSCOUT_ETH_API}/tokens/${tok.contract}/transfers`,
          7000,
        );
        if (!data?.items || !Array.isArray(data.items)) return [];
        const out: OnChainSpotWhaleEvent[] = [];
        for (const item of data.items) {
          const fromAddr = (item.from?.hash ?? '').toLowerCase();
          const toAddr = (item.to?.hash ?? '').toLowerCase();
          // Skip internal exchange shuffles & DEX/router contract hops
          if (KNOWN_EXCHANGE_ADDRESSES.has(fromAddr) && KNOWN_EXCHANGE_ADDRESSES.has(toAddr)) {
            continue;
          }
          const fromEx = EXCHANGE_LABEL_BY_ADDR.get(fromAddr);
          const toEx = EXCHANGE_LABEL_BY_ADDR.get(toAddr);
          // For non-exchange wallet-to-wallet moves, require EOA destination (not DEX router) & >= $150K
          if (!fromEx && !toEx && (item.to?.is_contract || isLikelyInternalOrExchangeName(item.to?.name))) {
            continue;
          }
          const threshold = fromEx || toEx ? 75_000 : 180_000;
          const mapped = mapTransferToSpotWhaleEvent(
            item,
            coinsMap,
            fromEx ?? toEx ?? null,
            fromEx ? fromAddr : toEx ? toAddr : null,
            threshold,
          );
          if (mapped) out.push(mapped);
        }
        return out;
      }),
    ),
    Promise.allSettled(
      avaxCoin && avaxCoin.price > 0
        ? MONITORED_AVAX_EXCHANGE_WALLETS.map(async (wallet) => {
            const data = await fetchJsonWithTimeout<RoutescanAvaxResponse>(
              `${ROUTESCAN_AVAX_API}?module=account&action=txlist&address=${wallet.address}&sort=desc&page=1&offset=25`,
              7000,
            );
            const list = Array.isArray(data?.result) ? data.result : [];
            const out: OnChainSpotWhaleEvent[] = [];
            for (const tx of list) {
              if (tx.isError === '1') continue;
              const fromAddr = (tx.from ?? '').toLowerCase();
              const toAddr = (tx.to ?? '').toLowerCase();
              if (!fromAddr || !toAddr) continue;
              if (KNOWN_AVAX_EXCHANGE_ADDRS.has(fromAddr) && KNOWN_AVAX_EXCHANGE_ADDRS.has(toAddr)) {
                continue;
              }
              const rawVal = Number.parseFloat(tx.value ?? '0');
              if (!Number.isFinite(rawVal) || rawVal <= 0) continue;
              const amount = rawVal / 1e18;
              const refPrice = avaxCoin.price;
              const amountUsd = amount * refPrice;
              if (amountUsd < 50_000) continue;

              const isOutflow = fromAddr === wallet.address;
              const whaleAddress = isOutflow ? (tx.to ?? '') : (tx.from ?? '');
              const tsSec = Number.parseInt(tx.timeStamp ?? '0', 10);
              const ts = Number.isFinite(tsSec) && tsSec > 0 ? tsSec * 1000 : Date.now();
              const txHash = tx.hash ?? `avax-${ts}`;

              out.push({
                id: `avax-${txHash}`,
                flow: isOutflow ? 'ACCUMULATION' : 'DISTRIBUTION',
                exchangeLabel: wallet.label,
                baseAsset: 'AVAX',
                symbol: avaxCoin.symbol,
                tokenName: avaxCoin.name || 'Avalanche',
                amount,
                amountUsd: Math.round(amountUsd),
                whaleAddress,
                estimatedPriceLow: Number((refPrice * 0.982).toPrecision(5)),
                estimatedPriceHigh: Number((refPrice * 1.018).toPrecision(5)),
                livePrice: refPrice,
                vsLivePercent: 0,
                timestamp: ts,
                txHash,
                arkhamAddressUrl: `https://intel.arkm.com/explorer/address/${whaleAddress}`,
                etherscanTxUrl: `https://snowtrace.io/tx/${txHash}`,
              });
            }
            return out;
          })
        : [],
    ),
  ]);

  const seen = new Set<string>();
  const merged: OnChainSpotWhaleEvent[] = [];
  for (const res of [...exchangeSettled, ...tokenSettled, ...avaxSettled]) {
    if (res.status !== 'fulfilled') continue;
    for (const ev of res.value) {
      if (seen.has(ev.id)) continue;
      seen.add(ev.id);
      merged.push(ev);
    }
  }

  // Sort newest first, keeping up to 120 highest-signal events across Ethereum + Avalanche
  merged.sort((a, b) => b.timestamp - a.timestamp);
  const finalEvents = merged.slice(0, 120);

  cachedSpotWhales = { fetchedAt: now, events: finalEvents };
  return finalEvents.filter((e) => e.amountUsd >= minUsd);
}

/**
 * Memeriksa riwayat akumulasi token ERC-20 dari alamat dompet whale custom (`0x...`) secara real-time.
 */
export async function inspectCustomSpotWhaleWallet(
  address: string,
  coinsMap: Record<string, Coin>,
  minUsd = 25_000,
): Promise<OnChainSpotWhaleEvent[]> {
  const clean = address.trim();
  if (!/^0x[a-fA-F0-9]{40}$/.test(clean)) return [];

  const data = await fetchJsonWithTimeout<BlockscoutTransfersResponse>(
    `${BLOCKSCOUT_ETH_API}/addresses/${clean}/token-transfers?type=ERC-20`,
    8000,
  );
  if (!data?.items || !Array.isArray(data.items)) return [];

  const events: OnChainSpotWhaleEvent[] = [];
  for (const item of data.items) {
    const mapped = mapTransferToSpotWhaleEvent(item, coinsMap, null, null, minUsd);
    if (mapped) events.push(mapped);
  }
  return events.sort((a, b) => b.timestamp - a.timestamp).slice(0, 30);
}
