import type { Candle, Coin, MiniTickerPayload, Timeframe } from '../../types';
import {
  COIN_META_MAP,
  buildFallbackCoins,
  deriveTechnicalHints,
  generateFallbackCandles,
  isExcludedBinanceBase,
  resolveSectorForBase,
} from './mockData';

const envRecord = (import.meta as unknown as { env?: Record<string, string | undefined> }).env;

const BINANCE_REST_BASE =
  envRecord?.VITE_BINANCE_REST_URL?.trim() || 'https://data-api.binance.vision';

const BINANCE_WS_BASE =
  envRecord?.VITE_BINANCE_WS_URL?.trim() || 'wss://data-stream.binance.vision/ws';

interface BinanceTicker24hRaw {
  symbol: string;
  priceChange: string;
  priceChangePercent: string;
  lastPrice: string;
  highPrice: string;
  lowPrice: string;
  volume: string;
  quoteVolume: string;
}

interface BinanceExchangeInfoRaw {
  symbols?: Array<{
    symbol: string;
    status: string;
    baseAsset: string;
    quoteAsset: string;
  }>;
}

interface BinanceMiniTickerWsRaw {
  s: string; // Symbol
  c: string; // Close price
  o: string; // Open price
  h: string; // High price
  l: string; // Low price
  v: string; // Total traded base asset volume
  q: string; // Total traded quote asset volume
  E: number; // Event time
}

type BinanceKlineRaw = [
  number, // Open time (ms)
  string, // Open
  string, // High
  string, // Low
  string, // Close
  string, // Volume
  number, // Close time
  string,
  number,
  string,
  string,
  string,
];

async function fetchWithTimeout(url: string, timeoutMs = 8000): Promise<Response> {
  const controller = new AbortController();
  const timer = globalThis.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { signal: controller.signal });
  } finally {
    globalThis.clearTimeout(timer);
  }
}

interface BinanceFuturesExchangeInfoRaw {
  symbols?: Array<{
    symbol: string;
    status: string;
    quoteAsset: string;
    contractType?: string;
  }>;
}

interface CoinGeckoBinanceFuturesRaw {
  tickers?: Array<{
    symbol?: string;
    contract_type?: string;
  }>;
}

interface OkxInstrumentsRaw {
  code?: string;
  data?: Array<{
    instId?: string;
    settleCcy?: string;
    state?: string;
  }>;
}

interface BitgetFuturesContractRaw {
  symbol?: string;
  quoteCoin?: string;
  symbolStatus?: string;
}

interface BitgetSpotTickerRaw {
  symbol?: string;
  lastPr?: string;
  open?: string;
  high24h?: string;
  low24h?: string;
  baseVolume?: string;
  quoteVolume?: string;
  usdtVolume?: string;
}

const FUTURES_LIST_CACHE_KEY = 'cryptopulse-binance-futures-list-v2';
const FUTURES_LIST_TTL_MS = 6 * 60 * 60_000; // 6 hours
const LIVE_COINS_CACHE_KEY = 'cryptopulse-last-live-coins-v1';

let cachedFuturesMap: { fetchedAt: number; map: Map<string, string> } | null = null;

function readPersistedFuturesMap(): Map<string, string> | null {
  if (typeof window === 'undefined' || !window.localStorage) return null;
  try {
    const raw = window.localStorage.getItem(FUTURES_LIST_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { fetchedAt?: number; entries?: Array<[string, string]> };
    if (
      !parsed.fetchedAt ||
      Date.now() - parsed.fetchedAt > FUTURES_LIST_TTL_MS ||
      !Array.isArray(parsed.entries) ||
      parsed.entries.length < 150
    ) {
      return null;
    }
    const map = new Map<string, string>(parsed.entries);
    cachedFuturesMap = { fetchedAt: parsed.fetchedAt, map };
    return map;
  } catch {
    return null;
  }
}

function persistFuturesMap(map: Map<string, string>, fetchedAt: number): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(
      FUTURES_LIST_CACHE_KEY,
      JSON.stringify({ fetchedAt, entries: Array.from(map.entries()) }),
    );
  } catch {
    // Ignore quota errors
  }
}

export function readPersistedLiveCoins(): Coin[] | null {
  if (typeof window === 'undefined' || !window.localStorage) return null;
  try {
    const raw = window.localStorage.getItem(LIVE_COINS_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { savedAt?: number; coins?: Coin[] };
    if (
      !parsed.savedAt ||
      !Array.isArray(parsed.coins) ||
      parsed.coins.length < 80 ||
      Date.now() - parsed.savedAt > 24 * 60 * 60_000
    ) {
      return null;
    }
    return parsed.coins;
  } catch {
    return null;
  }
}

function persistLiveCoins(coins: Coin[]): void {
  if (typeof window === 'undefined' || !window.localStorage || coins.length < 80) return;
  try {
    window.localStorage.setItem(
      LIVE_COINS_CACHE_KEY,
      JSON.stringify({ savedAt: Date.now(), coins: coins.slice(0, 650) }),
    );
  } catch {
    // Ignore quota errors
  }
}

function registerFuturesContract(map: Map<string, string>, rawSymbol: string): void {
  const sym = rawSymbol.toUpperCase();
  if (!sym.endsWith('USDT')) return;
  map.set(sym, sym);
  // Map 1000-scaled Binance Futures contracts (e.g., 1000PEPEUSDT -> PEPEUSDT Spot)
  if (sym.startsWith('1000') && sym.length > 8) {
    const spotAlias = sym.slice(4);
    if (!map.has(spotAlias)) {
      map.set(spotAlias, sym);
    }
  }
}

async function fetchCgBinanceFutures(): Promise<Map<string, string> | null> {
  try {
    const res = await fetchWithTimeout(
      'https://api.coingecko.com/api/v3/derivatives/exchanges/binance_futures?include_tickers=unexpired',
      4500,
    );
    if (!res.ok) return null;
    const cg = (await res.json()) as CoinGeckoBinanceFuturesRaw;
    if (!Array.isArray(cg.tickers) || cg.tickers.length < 100) return null;
    const map = new Map<string, string>();
    for (const t of cg.tickers) {
      if (t.contract_type === 'perpetual' && t.symbol && t.symbol.endsWith('USDT')) {
        registerFuturesContract(map, t.symbol);
      }
    }
    return map.size >= 100 ? map : null;
  } catch {
    return null;
  }
}

async function fetchDirectBinanceFutures(): Promise<Map<string, string> | null> {
  try {
    const res = await fetchWithTimeout('https://fapi.binance.com/fapi/v1/exchangeInfo', 3200);
    if (!res.ok) return null;
    const info = (await res.json()) as BinanceFuturesExchangeInfoRaw;
    if (!Array.isArray(info.symbols) || info.symbols.length < 100) return null;
    const map = new Map<string, string>();
    for (const s of info.symbols) {
      if (s.quoteAsset === 'USDT' && s.status === 'TRADING' && s.contractType === 'PERPETUAL') {
        registerFuturesContract(map, s.symbol);
      }
    }
    return map.size >= 100 ? map : null;
  } catch {
    return null;
  }
}

async function fetchBitgetFutures(): Promise<Map<string, string> | null> {
  try {
    const res = await fetchWithTimeout(
      'https://api.bitget.com/api/v2/mix/market/contracts?productType=USDT-FUTURES',
      5000,
    );
    if (!res.ok) return null;
    const json = (await res.json()) as { code?: string; data?: BitgetFuturesContractRaw[] };
    if (json.code !== '00000' || !Array.isArray(json.data) || json.data.length < 100) return null;
    const map = new Map<string, string>();
    for (const item of json.data) {
      if (item.quoteCoin === 'USDT' && item.symbolStatus === 'normal' && item.symbol) {
        registerFuturesContract(map, item.symbol);
      }
    }
    return map.size >= 100 ? map : null;
  } catch {
    return null;
  }
}

/**
 * Mengambil daftar kontrak USDT-M Perpetual aktif secara real-time & cepat (<1s):
 * 1) Cache lokal 6 jam (>=150 kontrak)
 * 2) Paralel: Binance Futures API resmi + CoinGecko Binance Futures (bebas geo-block)
 * 3) Bitget USDT-FUTURES (902 kontrak, CORS *, bebas blokir ISP Indonesia)
 * 4) OKX Live USDT Perpetuals
 */
export async function fetchBinanceFuturesContractsMap(): Promise<Map<string, string>> {
  const now = Date.now();
  if (cachedFuturesMap && now - cachedFuturesMap.fetchedAt < FUTURES_LIST_TTL_MS) {
    return cachedFuturesMap.map;
  }

  const persisted = readPersistedFuturesMap();
  if (persisted) return persisted;

  // Run official Binance Futures & CoinGecko Binance Futures in parallel for speed
  const [directMap, cgMap] = await Promise.all([
    fetchDirectBinanceFutures(),
    fetchCgBinanceFutures(),
  ]);
  const primary = directMap ?? cgMap;
  if (primary) {
    cachedFuturesMap = { fetchedAt: now, map: primary };
    persistFuturesMap(primary, now);
    return primary;
  }

  // Fast CORS-friendly Bitget Futures failover (works reliably on mobile & Indonesian ISPs)
  const bitgetMap = await fetchBitgetFutures();
  if (bitgetMap) {
    cachedFuturesMap = { fetchedAt: now, map: bitgetMap };
    persistFuturesMap(bitgetMap, now);
    return bitgetMap;
  }

  // OKX live USDT SWAP contracts fallback
  try {
    const res = await fetchWithTimeout(
      'https://www.okx.com/api/v5/public/instruments?instType=SWAP',
      4500,
    );
    if (res.ok) {
      const okx = (await res.json()) as OkxInstrumentsRaw;
      if (okx.code === '0' && Array.isArray(okx.data) && okx.data.length > 50) {
        const map = new Map<string, string>();
        for (const item of okx.data) {
          if (item.settleCcy === 'USDT' && item.state === 'live' && item.instId?.endsWith('-USDT-SWAP')) {
            const base = item.instId.slice(0, -'-USDT-SWAP'.length);
            registerFuturesContract(map, `${base}USDT`);
          }
        }
        if (map.size >= 100) {
          cachedFuturesMap = { fetchedAt: now, map };
          persistFuturesMap(map, now);
          return map;
        }
      }
    }
  } catch {
    // Fallback below
  }

  const fallbackMap = new Map<string, string>();
  for (const sym of Object.keys(COIN_META_MAP)) {
    fallbackMap.set(sym, sym);
  }
  return fallbackMap;
}

export interface TickerFetchResult {
  coins: Coin[];
  isFallback: boolean;
}

async function fetchBitgetSpotTickersFallback(
  futuresMap: Map<string, string>,
): Promise<Coin[] | null> {
  try {
    const res = await fetchWithTimeout('https://api.bitget.com/api/v2/spot/market/tickers', 8500);
    if (!res.ok) return null;
    const json = (await res.json()) as { code?: string; data?: BitgetSpotTickerRaw[] };
    if (json.code !== '00000' || !Array.isArray(json.data) || json.data.length < 100) return null;

    const now = Date.now();
    const mapped: Coin[] = [];
    for (const row of json.data) {
      const sym = row.symbol?.toUpperCase() ?? '';
      if (!sym.endsWith('USDT')) continue;
      const baseAsset = sym.slice(0, -4);
      if (!baseAsset || isExcludedBinanceBase(baseAsset)) continue;

      const price = Number.parseFloat(row.lastPr ?? '0');
      const open = Number.parseFloat(row.open ?? '0') || price;
      const high24h = Number.parseFloat(row.high24h ?? '0') || price;
      const low24h = Number.parseFloat(row.low24h ?? '0') || price;
      const volume24h = Number.parseFloat(row.baseVolume ?? '0');
      const quoteVolume24h = Number.parseFloat(row.usdtVolume ?? row.quoteVolume ?? '0');

      if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(quoteVolume24h) || quoteVolume24h < 50_000) {
        continue;
      }

      const priceChange24h = price - open;
      const priceChangePercent24h = open > 0 ? (priceChange24h / open) * 100 : 0;
      const meta = COIN_META_MAP[sym];
      const hints = deriveTechnicalHints(
        sym,
        price,
        high24h,
        low24h,
        priceChangePercent24h,
        quoteVolume24h,
      );
      const futuresSymbol = futuresMap.get(sym);

      mapped.push({
        symbol: sym,
        baseAsset,
        name: meta?.name ?? baseAsset,
        sector: meta?.sector ?? resolveSectorForBase(baseAsset),
        price,
        priceChange24h,
        priceChangePercent24h,
        high24h,
        low24h,
        volume24h,
        quoteVolume24h,
        marketCapRank: meta?.marketCapRank ?? 999,
        hasFutures: Boolean(futuresSymbol),
        futuresSymbol,
        lastUpdated: now,
        ...hints,
      });
    }

    if (mapped.length < 80) return null;
    mapped.sort((a, b) => b.quoteVolume24h - a.quoteVolume24h);
    const trimmed = mapped.slice(0, 550);
    for (let i = 0; i < trimmed.length; i++) {
      if (trimmed[i].marketCapRank === 999) {
        trimmed[i].marketCapRank = Math.max(40, i + 1);
      }
    }
    return trimmed;
  } catch {
    return null;
  }
}

export async function fetchBinanceTickers24h(): Promise<TickerFetchResult> {
  const futuresMapPromise = fetchBinanceFuturesContractsMap();

  try {
    const [tickerRes, exchangeInfoRes, futuresMap] = await Promise.all([
      fetchWithTimeout(`${BINANCE_REST_BASE}/api/v3/ticker/24hr`, 12_000),
      fetchWithTimeout(`${BINANCE_REST_BASE}/api/v3/exchangeInfo?permissions=SPOT`, 5500).catch(
        () => null,
      ),
      futuresMapPromise,
    ]);

    if (!tickerRes.ok) throw new Error(`Binance REST HTTP ${tickerRes.status}`);
    const data = (await tickerRes.json()) as BinanceTicker24hRaw[];
    if (!Array.isArray(data) || data.length === 0) {
      throw new Error('Empty ticker response');
    }

    // Build authoritative set of active SPOT TRADING USDT pairs from Binance exchangeInfo
    let tradingUsdtMap: Map<string, string> | null = null;
    if (exchangeInfoRes && exchangeInfoRes.ok) {
      try {
        const info = (await exchangeInfoRes.json()) as BinanceExchangeInfoRaw;
        if (Array.isArray(info.symbols) && info.symbols.length > 0) {
          tradingUsdtMap = new Map();
          for (const s of info.symbols) {
            if (s.quoteAsset === 'USDT' && s.status === 'TRADING') {
              tradingUsdtMap.set(s.symbol, s.baseAsset);
            }
          }
        }
      } catch {
        tradingUsdtMap = null;
      }
    }

    const now = Date.now();
    const mapped: Coin[] = [];

    for (const row of data) {
      if (!row.symbol.endsWith('USDT')) continue;

      let baseAsset: string;
      if (tradingUsdtMap) {
        const verifiedBase = tradingUsdtMap.get(row.symbol);
        if (!verifiedBase) continue; // Skip delisted / BREAK / non-SPOT pairs
        baseAsset = verifiedBase;
      } else {
        baseAsset = row.symbol.slice(0, -4);
      }

      if (!baseAsset || isExcludedBinanceBase(baseAsset)) continue;

      const price = Number.parseFloat(row.lastPrice);
      const priceChange24h = Number.parseFloat(row.priceChange);
      const priceChangePercent24h = Number.parseFloat(row.priceChangePercent);
      const high24h = Number.parseFloat(row.highPrice);
      const low24h = Number.parseFloat(row.lowPrice);
      const volume24h = Number.parseFloat(row.volume);
      const quoteVolume24h = Number.parseFloat(row.quoteVolume);

      if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(quoteVolume24h) || quoteVolume24h <= 0) {
        continue;
      }

      const meta = COIN_META_MAP[row.symbol];
      const hints = deriveTechnicalHints(
        row.symbol,
        price,
        high24h,
        low24h,
        priceChangePercent24h,
        quoteVolume24h,
      );
      const futuresSymbol = futuresMap.get(row.symbol);

      mapped.push({
        symbol: row.symbol,
        baseAsset,
        name: meta?.name ?? baseAsset,
        sector: meta?.sector ?? resolveSectorForBase(baseAsset),
        price,
        priceChange24h,
        priceChangePercent24h,
        high24h,
        low24h,
        volume24h,
        quoteVolume24h,
        marketCapRank: meta?.marketCapRank ?? 999,
        hasFutures: Boolean(futuresSymbol),
        futuresSymbol,
        lastUpdated: now,
        ...hints,
      });
    }

    if (mapped.length === 0) {
      throw new Error('No active USDT pairs parsed');
    }

    // Sort by 24h USDT volume descending and assign dynamic rank for non-curated pairs
    mapped.sort((a, b) => b.quoteVolume24h - a.quoteVolume24h);
    for (let i = 0; i < mapped.length; i++) {
      if (mapped[i].marketCapRank === 999) {
        mapped[i].marketCapRank = Math.max(40, i + 1);
      }
    }

    persistLiveCoins(mapped);
    return { coins: mapped, isFallback: false };
  } catch {
    // Live Secondary Exchange Failover (Bitget Spot 500+ USDT pairs, CORS *)
    const futuresMap = await futuresMapPromise.catch(() => new Map<string, string>());
    const bitgetCoins = await fetchBitgetSpotTickersFallback(futuresMap);
    if (bitgetCoins && bitgetCoins.length >= 80) {
      persistLiveCoins(bitgetCoins);
      return { coins: bitgetCoins, isFallback: false };
    }

    // Tertiary: Use last persisted 500+ live coins before ever falling back to 30 mock coins
    const cached = readPersistedLiveCoins();
    if (cached && cached.length >= 80) {
      return { coins: cached, isFallback: true };
    }

    return { coins: buildFallbackCoins(), isFallback: true };
  }
}

export interface KlinesFetchResult {
  candles: Candle[];
  isFallback: boolean;
}

export async function fetchBinanceKlines(
  symbol: string,
  timeframe: Timeframe,
  limit = 500,
  anchorPrice?: number,
): Promise<KlinesFetchResult> {
  const clampedLimit = Math.min(1000, Math.max(50, limit));
  try {
    const url = `${BINANCE_REST_BASE}/api/v3/klines?symbol=${encodeURIComponent(
      symbol,
    )}&interval=${timeframe}&limit=${clampedLimit}`;
    const res = await fetchWithTimeout(url, 6500);
    if (!res.ok) throw new Error(`Binance Klines HTTP ${res.status}`);
    const rows = (await res.json()) as BinanceKlineRaw[];
    if (!Array.isArray(rows) || rows.length < 20) {
      throw new Error('Insufficient klines');
    }

    const candles: Candle[] = rows.map((r) => ({
      time: Math.floor(r[0] / 1000),
      open: Number.parseFloat(r[1]),
      high: Number.parseFloat(r[2]),
      low: Number.parseFloat(r[3]),
      close: Number.parseFloat(r[4]),
      volume: Number.parseFloat(r[5]),
    }));

    return { candles, isFallback: false };
  } catch {
    return {
      candles: generateFallbackCandles(symbol, timeframe, clampedLimit, anchorPrice),
      isFallback: true,
    };
  }
}

export interface MiniTickerStreamCallbacks {
  onTick: (updates: MiniTickerPayload[]) => void;
  onStatus: (status: 'connected' | 'connecting' | 'reconnecting' | 'fallback') => void;
}

/**
 * Adapter WebSocket Binance (`!miniTicker@arr`) dengan auto-reconnect dan fallback polling
 * REST Binance real-time (TIDAK pernah menyuntikkan harga simulasi palsu ke atas data live).
 */
export function createBinanceMiniTickerStream(
  callbacks: MiniTickerStreamCallbacks,
): () => void {
  let ws: WebSocket | null = null;
  let reconnectTimer: number | null = null;
  let restPollInterval: number | null = null;
  let connectTimeout: number | null = null;
  let disposed = false;
  let retryCount = 0;

  const stopRestPoll = (): void => {
    if (restPollInterval !== null) {
      window.clearInterval(restPollInterval);
      restPollInterval = null;
    }
  };

  const pollBinanceRestOnce = async (): Promise<void> => {
    if (disposed) return;
    try {
      const res = await fetchWithTimeout(`${BINANCE_REST_BASE}/api/v3/ticker/24hr`, 7500);
      if (!res.ok || disposed) return;
      const rows = (await res.json()) as BinanceTicker24hRaw[];
      if (!Array.isArray(rows) || disposed) return;
      const now = Date.now();
      const updates: MiniTickerPayload[] = [];
      for (const item of rows) {
        if (!item.symbol.endsWith('USDT')) continue;
        const close = Number.parseFloat(item.lastPrice);
        const change = Number.parseFloat(item.priceChange);
        const open = close - change;
        const high = Number.parseFloat(item.highPrice);
        const low = Number.parseFloat(item.lowPrice);
        const volume = Number.parseFloat(item.volume);
        const quoteVolume = Number.parseFloat(item.quoteVolume);
        if (!Number.isFinite(close) || close <= 0) continue;
        updates.push({
          symbol: item.symbol,
          close,
          open: Number.isFinite(open) && open > 0 ? open : close,
          high,
          low,
          volume,
          quoteVolume,
          eventTime: now,
        });
      }
      if (updates.length > 0 && !disposed) {
        callbacks.onTick(updates);
      }
    } catch {
      // Tetap tunggu reconnect WS / interval berikutnya tanpa menulis data simulasi palsu
    }
  };

  const startRestFallbackPolling = (): void => {
    if (disposed || restPollInterval !== null) return;
    callbacks.onStatus('fallback');
    void pollBinanceRestOnce();
    restPollInterval = window.setInterval(() => {
      void pollBinanceRestOnce();
    }, 10_000);
  };

  const connect = (): void => {
    if (disposed) return;
    callbacks.onStatus(retryCount === 0 ? 'connecting' : 'reconnecting');

    try {
      ws = new WebSocket(`${BINANCE_WS_BASE}/!miniTicker@arr`);
    } catch {
      startRestFallbackPolling();
      return;
    }

    connectTimeout = window.setTimeout(() => {
      if (ws && ws.readyState !== WebSocket.OPEN) {
        try {
          ws.close();
        } catch {
          // ignore close errors
        }
        startRestFallbackPolling();
      }
    }, 5500);

    ws.onopen = () => {
      if (disposed) return;
      if (connectTimeout !== null) {
        window.clearTimeout(connectTimeout);
        connectTimeout = null;
      }
      retryCount = 0;
      stopRestPoll();
      callbacks.onStatus('connected');
    };

    ws.onmessage = (event: MessageEvent<string>) => {
      if (disposed) return;
      try {
        const parsed = JSON.parse(event.data) as BinanceMiniTickerWsRaw[];
        if (!Array.isArray(parsed)) return;
        const updates: MiniTickerPayload[] = [];
        for (const item of parsed) {
          if (!item.s.endsWith('USDT')) continue;
          const close = Number.parseFloat(item.c);
          const open = Number.parseFloat(item.o);
          const high = Number.parseFloat(item.h);
          const low = Number.parseFloat(item.l);
          const volume = Number.parseFloat(item.v);
          const quoteVolume = Number.parseFloat(item.q);
          if (!Number.isFinite(close) || close <= 0) continue;
          updates.push({
            symbol: item.s,
            close,
            open,
            high,
            low,
            volume,
            quoteVolume,
            eventTime: item.E || Date.now(),
          });
        }
        if (updates.length > 0) {
          callbacks.onTick(updates);
        }
      } catch {
        // Ignore malformed frame
      }
    };

    ws.onerror = () => {
      if (disposed) return;
      startRestFallbackPolling();
    };

    ws.onclose = () => {
      if (disposed) return;
      if (connectTimeout !== null) {
        window.clearTimeout(connectTimeout);
        connectTimeout = null;
      }
      retryCount += 1;
      if (retryCount >= 2) {
        startRestFallbackPolling();
      } else {
        callbacks.onStatus('reconnecting');
      }
      const delayMs = Math.min(30_000, 3000 * retryCount);
      reconnectTimer = window.setTimeout(connect, delayMs);
    };
  };

  connect();

  return () => {
    disposed = true;
    stopRestPoll();
    if (reconnectTimer !== null) {
      window.clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    if (connectTimeout !== null) {
      window.clearTimeout(connectTimeout);
      connectTimeout = null;
    }
    if (ws) {
      ws.onopen = null;
      ws.onmessage = null;
      ws.onerror = null;
      ws.onclose = null;
      try {
        ws.close();
      } catch {
        // ignore
      }
      ws = null;
    }
  };
}
