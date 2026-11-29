export type NewsSentiment = 'POSITIF' | 'WASPADA' | 'NETRAL';

export interface CryptoNewsItem {
  id: string;
  title: string;
  link: string;
  source: 'Cointelegraph' | 'CoinDesk';
  publishedAt: number;
  sentiment: NewsSentiment;
  mentionedCoins: string[];
}

interface Rss2JsonItemRaw {
  title?: string;
  pubDate?: string;
  link?: string;
  guid?: string;
}

interface Rss2JsonResponse {
  status?: string;
  items?: Rss2JsonItemRaw[];
}

const NEWS_FEEDS: Array<{ source: CryptoNewsItem['source']; rssUrl: string }> = [
  { source: 'Cointelegraph', rssUrl: 'https://cointelegraph.com/rss' },
  { source: 'CoinDesk', rssUrl: 'https://www.coindesk.com/arc/outboundfeeds/rss/' },
];

const RISK_KEYWORDS = [
  'hack',
  'hacked',
  'exploit',
  'drain',
  'stolen',
  'lawsuit',
  'sues',
  'sec ',
  'delist',
  'bankrupt',
  'insolvent',
  'crash',
  'plunge',
  'dump',
  'ban',
  'freeze',
  'liquidation',
  'outflow',
  'push back',
  'warning',
  'fraud',
  'scam',
  'investigation',
  'drop',
];

const POSITIVE_KEYWORDS = [
  'etf inflow',
  'inflow',
  'approval',
  'approved',
  'surge',
  'rally',
  'breakout',
  'all-time high',
  'record high',
  'partnership',
  'launch',
  'upgrade',
  'adoption',
  'accumulate',
  'buys ',
  'bullish',
  'soar',
  'integration',
  'institutional',
  'reserve',
];

const COIN_PATTERNS: Array<{ asset: string; regex: RegExp }> = [
  { asset: 'BTC', regex: /\b(bitcoin|btc)\b/i },
  { asset: 'ETH', regex: /\b(ethereum|ether|eth)\b/i },
  { asset: 'SOL', regex: /\b(solana|sol)\b/i },
  { asset: 'XRP', regex: /\b(ripple|xrp)\b/i },
  { asset: 'BNB', regex: /\b(binance coin|bnb)\b/i },
  { asset: 'DOGE', regex: /\b(dogecoin|doge)\b/i },
  { asset: 'ADA', regex: /\b(cardano|ada)\b/i },
  { asset: 'AVAX', regex: /\b(avalanche|avax)\b/i },
  { asset: 'LINK', regex: /\b(chainlink|link)\b/i },
  { asset: 'ARB', regex: /\b(arbitrum|arb)\b/i },
  { asset: 'OP', regex: /\b(optimism)\b/i },
  { asset: 'SUI', regex: /\b(sui)\b/i },
  { asset: 'TON', regex: /\b(toncoin|ton)\b/i },
  { asset: 'UNI', regex: /\b(uniswap|uni)\b/i },
  { asset: 'AAVE', regex: /\b(aave)\b/i },
  { asset: 'PEPE', regex: /\b(pepe)\b/i },
  { asset: 'ENA', regex: /\b(ethena|ena)\b/i },
  { asset: 'HYPE', regex: /\b(hyperliquid|hype)\b/i },
];

export function classifyNewsSentiment(title: string): NewsSentiment {
  const lower = title.toLowerCase();
  if (RISK_KEYWORDS.some((kw) => lower.includes(kw))) return 'WASPADA';
  if (POSITIVE_KEYWORDS.some((kw) => lower.includes(kw))) return 'POSITIF';
  return 'NETRAL';
}

export function extractMentionedCoins(title: string): string[] {
  const found: string[] = [];
  for (const p of COIN_PATTERNS) {
    if (p.regex.test(title)) {
      found.push(p.asset);
    }
  }
  return found;
}

let cachedNews: { fetchedAt: number; items: CryptoNewsItem[] } | null = null;

/**
 * Mengambil berita kripto real-time (Cointelegraph + CoinDesk) 100% gratis, CORS aktif, tanpa API key.
 */
export async function fetchLiveCryptoNews(forceRefresh = false): Promise<CryptoNewsItem[]> {
  const now = Date.now();
  if (!forceRefresh && cachedNews && now - cachedNews.fetchedAt < 300_000) {
    return cachedNews.items;
  }

  const settled = await Promise.all(
    NEWS_FEEDS.map(async (feed) => {
      const controller = new AbortController();
      const timer = globalThis.setTimeout(() => controller.abort(), 7000);
      try {
        const url = `https://api.rss2json.com/v1/api.json?rss_url=${encodeURIComponent(feed.rssUrl)}`;
        const res = await fetch(url, { signal: controller.signal });
        if (!res.ok) return [] as CryptoNewsItem[];
        const json = (await res.json()) as Rss2JsonResponse;
        if (json.status !== 'ok' || !Array.isArray(json.items)) return [] as CryptoNewsItem[];

        return json.items
          .filter((item) => Boolean(item.title && item.link))
          .map((item, idx) => {
            const title = (item.title ?? '').trim();
            const parsedTime = item.pubDate ? Date.parse(item.pubDate.replace(' ', 'T') + 'Z') : now;
            return {
              id: `${feed.source}-${idx}-${title.slice(0, 20)}`,
              title,
              link: item.link ?? '#',
              source: feed.source,
              publishedAt: Number.isFinite(parsedTime) ? parsedTime : now,
              sentiment: classifyNewsSentiment(title),
              mentionedCoins: extractMentionedCoins(title),
            };
          });
      } catch {
        return [] as CryptoNewsItem[];
      } finally {
        globalThis.clearTimeout(timer);
      }
    }),
  );

  const seenTitles = new Set<string>();
  const merged: CryptoNewsItem[] = [];
  for (const list of settled) {
    for (const item of list) {
      const norm = item.title.toLowerCase();
      if (seenTitles.has(norm)) continue;
      seenTitles.add(norm);
      merged.push(item);
    }
  }

  merged.sort((a, b) => b.publishedAt - a.publishedAt);
  const finalItems = merged.slice(0, 20);
  if (finalItems.length > 0) {
    cachedNews = { fetchedAt: now, items: finalItems };
  }
  return finalItems;
}
