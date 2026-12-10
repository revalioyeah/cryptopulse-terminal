import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, ExternalLink, Newspaper, RefreshCw, TrendingUp } from 'lucide-react';
import {
  doesNewsMatchCoin,
  fetchLiveCryptoNews,
  type NewsSentiment,
} from '../../services/adapters/newsAdapter';

interface CryptoNewsFeedProps {
  /** Optional baseAsset filter (e.g. 'BTC' or 'SOL') to prioritize news about a specific coin */
  filterBaseAsset?: string;
  compact?: boolean;
}

function formatRelativeAge(ts: number): string {
  const diffMin = Math.max(1, Math.round((Date.now() - ts) / 60_000));
  if (diffMin < 60) return `${diffMin}m lalu`;
  const diffHr = Math.round(diffMin / 60);
  if (diffHr < 24) return `${diffHr}j lalu`;
  return `${Math.round(diffHr / 24)}h lalu`;
}

export function CryptoNewsFeed({ filterBaseAsset, compact = false }: CryptoNewsFeedProps) {
  const [sentimentFilter, setSentimentFilter] = useState<NewsSentiment | 'ALL'>('ALL');
  const [coinOnly, setCoinOnly] = useState<boolean>(false);

  const newsQuery = useQuery({
    queryKey: ['crypto-news-live'],
    queryFn: () => fetchLiveCryptoNews(false),
    staleTime: 240_000,
    refetchInterval: 300_000,
  });

  const allItems = useMemo(() => newsQuery.data ?? [], [newsQuery.data]);
  const assetUpper = filterBaseAsset?.toUpperCase();

  const visibleItems = useMemo(() => {
    let list = allItems;
    if (sentimentFilter !== 'ALL') {
      list = list.filter((i) => i.sentiment === sentimentFilter);
    }
    if (assetUpper) {
      const matching = list.filter((i) => doesNewsMatchCoin(i, { baseAsset: assetUpper }));
      if (coinOnly) {
        return matching.slice(0, compact ? 6 : 12);
      }
      const others = list.filter((i) => !doesNewsMatchCoin(i, { baseAsset: assetUpper }));
      return [...matching, ...others].slice(0, compact ? 6 : 10);
    }
    return list.slice(0, compact ? 6 : 10);
  }, [allItems, sentimentFilter, assetUpper, coinOnly, compact]);

  const warningCount = useMemo(
    () => allItems.filter((i) => i.sentiment === 'WASPADA').length,
    [allItems],
  );
  const coinMatchCount = useMemo(
    () => (assetUpper ? allItems.filter((i) => doesNewsMatchCoin(i, { baseAsset: assetUpper })).length : 0),
    [allItems, assetUpper],
  );

  return (
    <section aria-label="Berita Kripto Live dan Sentimen" className="cp-card p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Newspaper className="h-4 w-4 text-[#F0B90B]" />
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-semibold text-[#EAECEF]">
                Berita Kripto Live &amp; Sentimen
              </h2>
              {warningCount > 0 && (
                <span className="inline-flex items-center gap-1 rounded bg-[#F6465D]/15 px-1.5 py-0.5 text-[10px] font-bold text-[#F6465D]">
                  <AlertTriangle className="h-3 w-3" />
                  {warningCount} Waspada
                </span>
              )}
            </div>
            <p className="text-[11px] text-[#848E9C]">
              Cointelegraph, CoinDesk, Decrypt &amp; The Block real-time — terhubung otomatis ke Analisa &amp; Setup.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {assetUpper && coinMatchCount > 0 && (
            <button
              type="button"
              onClick={() => setCoinOnly((v) => !v)}
              className={`min-h-[34px] rounded-lg border px-2.5 text-[11px] font-semibold transition ${
                coinOnly
                  ? 'border-[#F0B90B] bg-[#F0B90B] text-[#0B0E11]'
                  : 'border-[#F0B90B]/40 bg-[#F0B90B]/10 text-[#F0B90B]'
              }`}
            >
              Khusus {assetUpper} ({coinMatchCount})
            </button>
          )}

          {(
            [
              { id: 'ALL', label: 'Semua' },
              { id: 'WASPADA', label: 'Waspada' },
              { id: 'POSITIF', label: 'Positif' },
            ] as const
          ).map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setSentimentFilter(f.id)}
              className={`min-h-[34px] rounded-lg border px-2.5 text-[11px] font-semibold transition ${
                sentimentFilter === f.id
                  ? f.id === 'WASPADA'
                    ? 'border-[#F6465D] bg-[#F6465D]/15 text-[#F6465D]'
                    : f.id === 'POSITIF'
                      ? 'border-[#00C087] bg-[#00C087]/15 text-[#00C087]'
                      : 'border-[#F0B90B] bg-[#F0B90B]/15 text-[#F0B90B]'
                  : 'border-[#2B3139] bg-[#0B0E11] text-[#848E9C] hover:text-[#EAECEF]'
              }`}
            >
              {f.label}
            </button>
          ))}

          <button
            type="button"
            onClick={() => void newsQuery.refetch()}
            aria-label="Segarkan Berita"
            className="flex h-[34px] w-[34px] items-center justify-center rounded-lg border border-[#2B3139] bg-[#0B0E11] text-[#848E9C] hover:border-[#F0B90B]/60 hover:text-[#F0B90B]"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${newsQuery.isFetching ? 'animate-spin text-[#F0B90B]' : ''}`} />
          </button>
        </div>
      </div>

      {newsQuery.isLoading && allItems.length === 0 ? (
        <div className="space-y-2">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-14 animate-pulse rounded-xl bg-[#0B0E11]" />
          ))}
        </div>
      ) : visibleItems.length === 0 ? (
        <p className="py-5 text-center text-xs text-[#5E6673]">
          Tidak ada berita pada filter ini saat ini.
        </p>
      ) : (
        <div className={`grid grid-cols-1 gap-2 ${compact ? '' : 'md:grid-cols-2'}`}>
          {visibleItems.map((item) => {
            const isCoinHit = Boolean(assetUpper && item.mentionedCoins.includes(assetUpper));
            const sentimentBadge =
              item.sentiment === 'WASPADA'
                ? 'bg-[#F6465D]/15 text-[#F6465D]'
                : item.sentiment === 'POSITIF'
                  ? 'bg-[#00C087]/15 text-[#00C087]'
                  : 'bg-[#1E2329] text-[#848E9C]';

            return (
              <a
                key={item.id}
                href={item.link}
                target="_blank"
                rel="noopener noreferrer"
                className={`group flex flex-col justify-between gap-2 rounded-xl border p-3 transition hover:border-[#F0B90B]/50 ${
                  isCoinHit
                    ? 'border-[#F0B90B]/40 bg-[#F0B90B]/5'
                    : 'border-[#2B3139] bg-[#0B0E11]'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <p className="line-clamp-2 text-xs font-medium leading-snug text-[#EAECEF] group-hover:text-[#F0B90B]">
                    {item.title}
                  </p>
                  <ExternalLink className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#5E6673] group-hover:text-[#F0B90B]" />
                </div>

                <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                  <span className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-bold ${sentimentBadge}`}>
                    {item.sentiment === 'POSITIF' && <TrendingUp className="h-2.5 w-2.5" />}
                    {item.sentiment === 'WASPADA' && <AlertTriangle className="h-2.5 w-2.5" />}
                    {item.sentiment}
                  </span>
                  <span className="rounded bg-[#161A1E] px-1.5 py-0.5 text-[#848E9C]">
                    {item.source}
                  </span>
                  <span className="font-mono tabular-nums text-[#5E6673]">
                    {formatRelativeAge(item.publishedAt)}
                  </span>
                  {item.mentionedCoins.slice(0, 3).map((c) => (
                    <span
                      key={c}
                      className={`font-mono tabular-nums rounded px-1.5 py-0.5 font-semibold ${
                        c === assetUpper
                          ? 'bg-[#F0B90B]/20 text-[#F0B90B]'
                          : 'bg-[#1E2329] text-[#EAECEF]'
                      }`}
                    >
                      ${c}
                    </span>
                  ))}
                </div>
              </a>
            );
          })}
        </div>
      )}
    </section>
  );
}
