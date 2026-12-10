export type NewsSentiment = 'POSITIF' | 'WASPADA' | 'NETRAL';

export type NewsSeverity = 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';

export type NewsCategory =
  | 'EXPLOIT_HACK'
  | 'DELIST_RISK'
  | 'REGULATION_LEGAL'
  | 'MACRO_FED'
  | 'ETF_FLOW'
  | 'LISTING_PARTNERSHIP'
  | 'UPGRADE_PRODUCT'
  | 'MARKET_MOVE';

export type NewsFeedSource = 'Cointelegraph' | 'CoinDesk' | 'Decrypt' | 'The Block';

export interface CryptoNewsItem {
  id: string;
  title: string;
  link: string;
  source: NewsFeedSource;
  publishedAt: number;
  sentiment: NewsSentiment;
  mentionedCoins: string[];
  severity?: NewsSeverity;
  category?: NewsCategory;
  isMacro?: boolean;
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

const NEWS_FEEDS: Array<{ source: NewsFeedSource; rssUrl: string }> = [
  { source: 'Cointelegraph', rssUrl: 'https://cointelegraph.com/rss' },
  { source: 'CoinDesk', rssUrl: 'https://www.coindesk.com/arc/outboundfeeds/rss/' },
  { source: 'Decrypt', rssUrl: 'https://decrypt.co/feed' },
  { source: 'The Block', rssUrl: 'https://www.theblock.co/rss.xml' },
];

const CRITICAL_RISK_KEYWORDS = [
  'hack',
  'hacked',
  'exploit',
  'exploited',
  'drain',
  'drained',
  'stolen',
  'delist',
  'delisting',
  'bankrupt',
  'bankruptcy',
  'insolvent',
  'rug pull',
  'ponzi',
  'fraud',
  'scam',
  'sec sues',
  'indicted',
  'arrested',
  'halted',
  'withdrawals suspended',
  'emergency halt',
  'freeze',
];

const RISK_KEYWORDS = [
  ...CRITICAL_RISK_KEYWORDS,
  'lawsuit',
  'sues',
  'sec ',
  'crash',
  'plunge',
  'dump',
  'ban',
  'liquidation',
  'outflow',
  'push back',
  'warning',
  'investigation',
  'drop',
  'tariff',
  'sell-off',
  'selloff',
  'slump',
  'tumble',
  'rate hike',
  'hawkish',
  'crackdown',
  'subpoena',
  'delay',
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
  'mainnet',
  'adoption',
  'accumulate',
  'buys ',
  'bullish',
  'soar',
  'integration',
  'institutional',
  'reserve',
  'listing',
  'rate cut',
  'dovish',
  'treasury buys',
  'buyback',
];

const MACRO_KEYWORDS = [
  'fed ',
  'federal reserve',
  'fomc',
  'powell',
  'cpi',
  'pce',
  'inflation',
  'interest rate',
  'rate cut',
  'rate hike',
  'tariff',
  'recession',
  'us treasury',
  'wall street',
  'macro',
  'bitcoin etf',
  'spot etf',
  'crypto market',
  'digital asset',
  'sec ',
  'cftc',
  'congress',
  'senate',
  'white house',
  'geopolit',
  'sanction',
];

const COIN_PATTERNS: Array<{ asset: string; regex: RegExp }> = [
  { asset: 'BTC', regex: /\b(bitcoin|btc)\b/i },
  { asset: 'ETH', regex: /\b(ethereum|ether|eth)\b/i },
  { asset: 'SOL', regex: /\b(solana|sol)\b/i },
  { asset: 'XRP', regex: /\b(ripple|xrp)\b/i },
  { asset: 'BNB', regex: /\b(binance coin|bnb chain|bnb)\b/i },
  { asset: 'DOGE', regex: /\b(dogecoin|doge)\b/i },
  { asset: 'ADA', regex: /\b(cardano|ada)\b/i },
  { asset: 'AVAX', regex: /\b(avalanche|avax)\b/i },
  { asset: 'LINK', regex: /\b(chainlink|link)\b/i },
  { asset: 'ARB', regex: /\b(arbitrum|arb)\b/i },
  { asset: 'OP', regex: /\b(optimism)\b|\$OP\b/i },
  { asset: 'SUI', regex: /\b(sui network|sui)\b/i },
  { asset: 'TON', regex: /\b(toncoin|the open network|ton)\b/i },
  { asset: 'UNI', regex: /\b(uniswap|uni)\b/i },
  { asset: 'AAVE', regex: /\b(aave)\b/i },
  { asset: 'PEPE', regex: /\b(pepe)\b/i },
  { asset: 'ENA', regex: /\b(ethena|ena)\b/i },
  { asset: 'HYPE', regex: /\b(hyperliquid|hype)\b/i },
  { asset: 'NEAR', regex: /\b(near protocol|\$near)\b|\bNEAR\b/ },
  { asset: 'FIL', regex: /\b(filecoin|fil)\b/i },
  { asset: 'TAO', regex: /\b(bittensor|tao)\b/i },
  { asset: 'ZRO', regex: /\b(layerzero|zro)\b/i },
  { asset: 'STRK', regex: /\b(starknet|strk)\b/i },
  { asset: 'APT', regex: /\b(aptos|apt)\b/i },
  { asset: 'TIA', regex: /\b(celestia|tia)\b/i },
  { asset: 'SEI', regex: /\b(sei network|\$sei)\b|\bSEI\b/ },
  { asset: 'INJ', regex: /\b(injective|inj)\b/i },
  { asset: 'RENDER', regex: /\b(render network|rndr|\$render)\b|\bRENDER\b/ },
  { asset: 'FET', regex: /\b(fetch\.ai|artificial superintelligence|fet)\b/i },
  { asset: 'ONDO', regex: /\b(ondo finance|ondo)\b/i },
  { asset: 'PENDLE', regex: /\b(pendle)\b/i },
  { asset: 'JUP', regex: /\b(jupiter exchange|\$jup)\b|\bJUP\b/ },
  { asset: 'PYTH', regex: /\b(pyth network|pyth)\b/i },
  { asset: 'WLD', regex: /\b(worldcoin|world network|wld)\b/i },
  { asset: 'TRX', regex: /\b(tron|trx)\b/i },
  { asset: 'LTC', regex: /\b(litecoin|ltc)\b/i },
  { asset: 'BCH', regex: /\b(bitcoin cash|bch)\b/i },
  { asset: 'DOT', regex: /\b(polkadot|\$dot)\b|\bDOT\b/ },
  { asset: 'ATOM', regex: /\b(cosmos hub|\$atom)\b|\bATOM\b/ },
  { asset: 'SHIB', regex: /\b(shiba inu|shib)\b/i },
  { asset: 'WIF', regex: /\b(dogwifhat|wif)\b/i },
  { asset: 'BONK', regex: /\b(bonk)\b/i },
  { asset: 'XLM', regex: /\b(stellar|xlm)\b/i },
  { asset: 'ALGO', regex: /\b(algorand|algo)\b/i },
  { asset: 'KAS', regex: /\b(kaspa|kas)\b/i },
  { asset: 'ICP', regex: /\b(internet computer|icp)\b/i },
  { asset: 'STX', regex: /\b(stacks|stx)\b/i },
  { asset: 'LDO', regex: /\b(lido dao|lido|ldo)\b/i },
  { asset: 'CRV', regex: /\b(curve finance|curve dao|crv)\b/i },
  { asset: 'MKR', regex: /\b(makerdao|mkr)\b/i },
  { asset: 'DYDX', regex: /\b(dydx)\b/i },
];

const AMBIGUOUS_SHORT_TICKERS = new Set([
  'AI',
  'OP',
  'ON',
  'ID',
  'IN',
  'DO',
  'OR',
  'GO',
  'IS',
  'US',
  'AT',
  'BE',
  'BY',
  'TO',
  'UP',
  'SO',
  'NO',
  'AN',
  'AS',
  'IT',
  'ALL',
  'ONE',
  'GAS',
  'SUN',
  'WIN',
  'KEY',
  'HOT',
  'FUN',
  'PRO',
  'RUN',
  'SKY',
  'CAT',
  'DOG',
]);

function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function classifyNewsSentiment(title: string): NewsSentiment {
  const lower = title.toLowerCase();
  if (RISK_KEYWORDS.some((kw) => lower.includes(kw))) return 'WASPADA';
  if (POSITIVE_KEYWORDS.some((kw) => lower.includes(kw))) return 'POSITIF';
  return 'NETRAL';
}

export function classifyNewsDetails(title: string): {
  sentiment: NewsSentiment;
  severity: NewsSeverity;
  category: NewsCategory;
  isMacro: boolean;
} {
  const lower = title.toLowerCase();
  const sentiment = classifyNewsSentiment(title);
  const isMacro = MACRO_KEYWORDS.some((kw) => lower.includes(kw));

  let category: NewsCategory = 'MARKET_MOVE';
  if (
    ['hack', 'hacked', 'exploit', 'exploited', 'drain', 'drained', 'stolen', 'rug pull', 'fraud'].some(
      (kw) => lower.includes(kw),
    )
  ) {
    category = 'EXPLOIT_HACK';
  } else if (['delist', 'delisting', 'halted', 'withdrawals suspended', 'bankrupt', 'insolvent'].some((kw) => lower.includes(kw))) {
    category = 'DELIST_RISK';
  } else if (['lawsuit', 'sues', 'sec ', 'crackdown', 'subpoena', 'ban', 'investigation', 'indicted', 'arrested'].some((kw) => lower.includes(kw))) {
    category = 'REGULATION_LEGAL';
  } else if (['etf', 'inflow', 'outflow', 'institutional', 'reserve', 'treasury buys'].some((kw) => lower.includes(kw))) {
    category = 'ETF_FLOW';
  } else if (['fed ', 'federal reserve', 'fomc', 'powell', 'cpi', 'pce', 'inflation', 'interest rate', 'rate cut', 'rate hike', 'tariff', 'recession'].some((kw) => lower.includes(kw))) {
    category = 'MACRO_FED';
  } else if (['listing', 'partnership', 'integration', 'adoption', 'approval', 'approved'].some((kw) => lower.includes(kw))) {
    category = 'LISTING_PARTNERSHIP';
  } else if (['upgrade', 'mainnet', 'launch', 'buyback'].some((kw) => lower.includes(kw))) {
    category = 'UPGRADE_PRODUCT';
  }

  let severity: NewsSeverity = 'LOW';
  if (CRITICAL_RISK_KEYWORDS.some((kw) => lower.includes(kw))) {
    severity = 'CRITICAL';
  } else if (
    sentiment === 'WASPADA' ||
    category === 'ETF_FLOW' ||
    category === 'MACRO_FED' ||
    category === 'LISTING_PARTNERSHIP'
  ) {
    severity = 'HIGH';
  } else if (sentiment === 'POSITIF') {
    severity = 'MEDIUM';
  }

  return { sentiment, severity, category, isMacro };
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

/**
 * Mencocokkan berita dengan koin manapun di terminal secara dinamis (termasuk koin di luar
 * daftar kurasi COIN_PATTERNS), sambil mencegah false-positive pada ticker pendek umum.
 */
export function doesNewsMatchCoin(
  item: CryptoNewsItem,
  coin: { baseAsset: string; name?: string },
): boolean {
  const asset = coin.baseAsset.trim().toUpperCase();
  if (!asset) return false;
  if (item.mentionedCoins.includes(asset)) return true;

  const title = item.title;
  const cleanName = (coin.name ?? '').trim();
  if (cleanName.length >= 4 && cleanName.toUpperCase() !== asset) {
    const nameRegex = new RegExp(`\\b${escapeRegex(cleanName)}\\b`, 'i');
    if (nameRegex.test(title)) return true;
  }

  // Always allow explicit $TICKER notation
  if (new RegExp(`\\$${escapeRegex(asset)}\\b`, 'i').test(title)) return true;

  // For non-ambiguous tickers (>= 3 chars), require exact uppercase ticker boundary
  if (asset.length >= 3 && !AMBIGUOUS_SHORT_TICKERS.has(asset)) {
    if (new RegExp(`\\b${escapeRegex(asset)}\\b`).test(title)) return true;
  }

  return false;
}

let cachedNews: { fetchedAt: number; items: CryptoNewsItem[] } | null = null;

/**
 * Mengambil berita kripto real-time (Cointelegraph + CoinDesk + Decrypt + The Block)
 * 100% gratis, CORS aktif, tanpa API key.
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
            const details = classifyNewsDetails(title);
            return {
              id: `${feed.source}-${idx}-${title.slice(0, 20)}`,
              title,
              link: item.link ?? '#',
              source: feed.source,
              publishedAt: Number.isFinite(parsedTime) ? parsedTime : now,
              sentiment: details.sentiment,
              severity: details.severity,
              category: details.category,
              isMacro: details.isMacro,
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
  const finalItems = merged.slice(0, 36);
  if (finalItems.length > 0) {
    cachedNews = { fetchedAt: now, items: finalItems };
  }
  return finalItems;
}
