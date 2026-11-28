import { useQuery } from '@tanstack/react-query';
import { BookOpen, RefreshCw } from 'lucide-react';
import { fetchOrderbookAndCvd } from '../../services/adapters/orderflowAdapter';
import { formatCompactUsd, formatPrice } from '../../utils/format';

interface OrderbookCvdCardProps {
  symbol: string;
}

export function OrderbookCvdCard({ symbol }: OrderbookCvdCardProps) {
  const query = useQuery({
    queryKey: ['binance', 'orderbook-cvd', symbol],
    queryFn: () => fetchOrderbookAndCvd(symbol),
    staleTime: 15_000,
    refetchInterval: 25_000,
  });

  const data = query.data;

  return (
    <section aria-label="Orderbook Depth & CVD Live" className="cp-card p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <BookOpen className="h-4 w-4 text-[#F0B90B]" />
          <div>
            <h2 className="text-sm font-semibold text-[#EAECEF]">
              Orderbook Imbalance (±2%) &amp; CVD Live
            </h2>
            <p className="text-[11px] text-[#848E9C]">
              Tembok antrean beli vs jual (Depth) + borongan langsung pasar (500 aggTrades terakhir) untuk cegah fakeout.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => void query.refetch()}
          className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-[#2B3139] bg-[#0B0E11] px-2.5 text-[11px] text-[#848E9C] hover:border-[#F0B90B]/60 hover:text-[#EAECEF]"
        >
          <RefreshCw className={`h-3 w-3 ${query.isFetching ? 'animate-spin text-[#F0B90B]' : ''}`} />
          <span>Sync</span>
        </button>
      </div>

      {!data ? (
        <p className="py-5 text-center text-xs text-[#848E9C]">
          {query.isLoading ? `Memuat Orderbook & CVD live ${symbol}...` : 'Data orderbook sementara tidak tersedia.'}
        </p>
      ) : (
        <div className="space-y-3">
          {/* Plain-language Verdict */}
          <div
            className={`rounded-xl border px-3 py-2 text-xs font-medium ${
              data.verdict === 'BULLISH'
                ? 'border-[#00C087]/40 bg-[#00C087]/10 text-[#00C087]'
                : data.verdict === 'BEARISH'
                  ? 'border-[#F6465D]/40 bg-[#F6465D]/10 text-[#F6465D]'
                  : 'border-[#2B3139] bg-[#0B0E11] text-[#EAECEF]'
            }`}
          >
            {data.verdictLabel}
          </div>

          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {/* Orderbook Depth ±2% */}
            <div className="rounded-xl border border-[#2B3139] bg-[#0B0E11] p-3">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-semibold text-[#EAECEF]">Orderbook Depth (±2%)</span>
                <span className="font-mono tabular-nums text-[#848E9C]">
                  Bid {data.bidImbalancePct}% vs Ask {(100 - data.bidImbalancePct).toFixed(1)}%
                </span>
              </div>
              <div className="mt-2 flex h-2 w-full overflow-hidden rounded-full bg-[#1E2329]">
                <div className="h-full bg-[#00C087]" style={{ width: `${data.bidImbalancePct}%` }} />
                <div
                  className="h-full bg-[#F6465D]"
                  style={{ width: `${Math.max(0, 100 - data.bidImbalancePct)}%` }}
                />
              </div>
              <div className="mt-2 flex items-center justify-between font-mono tabular-nums text-[11px]">
                <span className="text-[#00C087]">Bid: {formatCompactUsd(data.bidDepthUsd)}</span>
                <span className="text-[#F6465D]">Ask: {formatCompactUsd(data.askDepthUsd)}</span>
              </div>
              <div className="mt-2 grid grid-cols-2 gap-1.5 border-t border-[#1E2329] pt-2 text-[10px]">
                <div>
                  <span className="text-[#848E9C]">Tembok Beli Terbesar</span>
                  <p className="font-mono tabular-nums font-semibold text-[#00C087]">
                    {data.topBidWall
                      ? `${formatPrice(data.topBidWall.price)} (${formatCompactUsd(data.topBidWall.notionalUsd)})`
                      : '—'}
                  </p>
                </div>
                <div className="text-right">
                  <span className="text-[#848E9C]">Tembok Jual Terbesar</span>
                  <p className="font-mono tabular-nums font-semibold text-[#F6465D]">
                    {data.topAskWall
                      ? `${formatPrice(data.topAskWall.price)} (${formatCompactUsd(data.topAskWall.notionalUsd)})`
                      : '—'}
                  </p>
                </div>
              </div>
            </div>

            {/* CVD Taker Buy vs Sell */}
            <div className="rounded-xl border border-[#2B3139] bg-[#0B0E11] p-3">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-semibold text-[#EAECEF]">CVD Tape (500 Trade Terakhir)</span>
                <span
                  className={`font-mono tabular-nums font-bold ${
                    data.cvdDeltaUsd >= 0 ? 'text-[#00C087]' : 'text-[#F6465D]'
                  }`}
                >
                  Delta {data.cvdDeltaUsd >= 0 ? '+' : '-'}
                  {formatCompactUsd(Math.abs(data.cvdDeltaUsd))}
                </span>
              </div>
              <div className="mt-2 flex h-2 w-full overflow-hidden rounded-full bg-[#1E2329]">
                <div className="h-full bg-[#00C087]" style={{ width: `${data.cvdBuyPct}%` }} />
                <div
                  className="h-full bg-[#F6465D]"
                  style={{ width: `${Math.max(0, 100 - data.cvdBuyPct)}%` }}
                />
              </div>
              <div className="mt-2 flex items-center justify-between font-mono tabular-nums text-[11px]">
                <span className="text-[#00C087]">
                  Borong (Buy): {formatCompactUsd(data.cvdBuyUsd)} ({data.cvdBuyPct}%)
                </span>
                <span className="text-[#F6465D]">
                  Buang (Sell): {formatCompactUsd(data.cvdSellUsd)}
                </span>
              </div>
              <p className="mt-2 border-t border-[#1E2329] pt-2 text-[10px] text-[#848E9C]">
                {data.cvdDeltaUsd >= 0
                  ? 'Pembeli agresif lebih aktif mengambil harga pasar dibanding penjual.'
                  : 'Penjual agresif lebih aktif melepas barang ke pasar dibanding pembeli.'}
              </p>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
