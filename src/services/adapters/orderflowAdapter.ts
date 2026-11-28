const BINANCE_REST_BASE =
  (import.meta.env.VITE_BINANCE_REST_URL as string | undefined)?.trim() ||
  'https://data-api.binance.vision';

export interface OrderbookWall {
  price: number;
  notionalUsd: number;
  distancePct: number;
}

export interface OrderbookCvdSnapshot {
  symbol: string;
  midPrice: number;
  bidDepthUsd: number; // Total bid liquidity within -2%
  askDepthUsd: number; // Total ask liquidity within +2%
  bidImbalancePct: number; // 0..100 (>55% = buyers dominating orderbook)
  topBidWall: OrderbookWall | null;
  topAskWall: OrderbookWall | null;
  cvdBuyUsd: number; // Recent 500 aggTrades taker buy USD
  cvdSellUsd: number; // Recent 500 aggTrades taker sell USD
  cvdDeltaUsd: number;
  cvdBuyPct: number; // 0..100
  verdict: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  verdictLabel: string;
  fetchedAt: number;
}

interface DepthResponseRaw {
  bids?: Array<[string, string]>;
  asks?: Array<[string, string]>;
}

interface AggTradeRaw {
  p: string;
  q: string;
  m: boolean; // true = buyer is maker -> taker SELL; false -> taker BUY
}

async function fetchJson<T>(url: string, timeoutMs = 6000): Promise<T | null> {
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

/**
 * Mengambil live Orderbook Depth Imbalance (±2% Bid Wall vs Ask Wall) dan CVD
 * (Cumulative Volume Delta dari 500 aggTrades terakhir) langsung dari Binance REST API.
 */
export async function fetchOrderbookAndCvd(symbol: string): Promise<OrderbookCvdSnapshot | null> {
  const sym = symbol.trim().toUpperCase();
  const [depth, trades] = await Promise.all([
    fetchJson<DepthResponseRaw>(
      `${BINANCE_REST_BASE}/api/v3/depth?symbol=${encodeURIComponent(sym)}&limit=100`,
    ),
    fetchJson<AggTradeRaw[]>(
      `${BINANCE_REST_BASE}/api/v3/aggTrades?symbol=${encodeURIComponent(sym)}&limit=500`,
    ),
  ]);

  if (!depth?.bids?.length || !depth?.asks?.length) return null;

  const bestBid = Number.parseFloat(depth.bids[0][0]);
  const bestAsk = Number.parseFloat(depth.asks[0][0]);
  const midPrice = (bestBid + bestAsk) / 2;
  if (!Number.isFinite(midPrice) || midPrice <= 0) return null;

  let bidDepthUsd = 0;
  let topBidWall: OrderbookWall | null = null;
  for (const [pStr, qStr] of depth.bids) {
    const p = Number.parseFloat(pStr);
    const q = Number.parseFloat(qStr);
    if (!Number.isFinite(p) || !Number.isFinite(q)) continue;
    const distPct = ((p - midPrice) / midPrice) * 100;
    if (distPct < -2.2) continue;
    const usd = p * q;
    bidDepthUsd += usd;
    if (!topBidWall || usd > topBidWall.notionalUsd) {
      topBidWall = { price: p, notionalUsd: Math.round(usd), distancePct: Number(distPct.toFixed(2)) };
    }
  }

  let askDepthUsd = 0;
  let topAskWall: OrderbookWall | null = null;
  for (const [pStr, qStr] of depth.asks) {
    const p = Number.parseFloat(pStr);
    const q = Number.parseFloat(qStr);
    if (!Number.isFinite(p) || !Number.isFinite(q)) continue;
    const distPct = ((p - midPrice) / midPrice) * 100;
    if (distPct > 2.2) continue;
    const usd = p * q;
    askDepthUsd += usd;
    if (!topAskWall || usd > topAskWall.notionalUsd) {
      topAskWall = { price: p, notionalUsd: Math.round(usd), distancePct: Number(distPct.toFixed(2)) };
    }
  }

  const totalDepth = bidDepthUsd + askDepthUsd;
  const bidImbalancePct = totalDepth > 0 ? Number(((bidDepthUsd / totalDepth) * 100).toFixed(1)) : 50;

  let cvdBuyUsd = 0;
  let cvdSellUsd = 0;
  for (const t of Array.isArray(trades) ? trades : []) {
    const p = Number.parseFloat(t.p);
    const q = Number.parseFloat(t.q);
    if (!Number.isFinite(p) || !Number.isFinite(q)) continue;
    const usd = p * q;
    if (t.m) cvdSellUsd += usd;
    else cvdBuyUsd += usd;
  }

  const totalCvd = cvdBuyUsd + cvdSellUsd;
  const cvdDeltaUsd = cvdBuyUsd - cvdSellUsd;
  const cvdBuyPct = totalCvd > 0 ? Number(((cvdBuyUsd / totalCvd) * 100).toFixed(1)) : 50;

  let verdict: OrderbookCvdSnapshot['verdict'] = 'NEUTRAL';
  let verdictLabel = 'Seimbang — antrean beli & jual masih berimbang di orderbook.';
  if (bidImbalancePct >= 56 && cvdBuyPct >= 53) {
    verdict = 'BULLISH';
    verdictLabel = 'Orderbook & Tape Didominasi Pembeli — mendukung skenario pantulan/naik.';
  } else if (bidImbalancePct <= 44 && cvdBuyPct <= 47) {
    verdict = 'BEARISH';
    verdictLabel = 'Tembok Jual & Tekanan Buang Dominan — waspada penolakan/turun.';
  } else if (bidImbalancePct >= 60) {
    verdict = 'BULLISH';
    verdictLabel = 'Tembok Beli (Bid Wall) cukup tebal menahan harga di bawah.';
  } else if (bidImbalancePct <= 40) {
    verdict = 'BEARISH';
    verdictLabel = 'Tembok Jual (Ask Wall) tebal menahan kenaikan di atas.';
  }

  return {
    symbol: sym,
    midPrice,
    bidDepthUsd: Math.round(bidDepthUsd),
    askDepthUsd: Math.round(askDepthUsd),
    bidImbalancePct,
    topBidWall,
    topAskWall,
    cvdBuyUsd: Math.round(cvdBuyUsd),
    cvdSellUsd: Math.round(cvdSellUsd),
    cvdDeltaUsd: Math.round(cvdDeltaUsd),
    cvdBuyPct,
    verdict,
    verdictLabel,
    fetchedAt: Date.now(),
  };
}
