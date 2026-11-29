import { useEffect, useMemo, useRef, useState } from 'react';
import {
  CandlestickSeries,
  ColorType,
  HistogramSeries,
  LineSeries,
  LineStyle,
  createChart,
  type IChartApi,
  type UTCTimestamp,
} from 'lightweight-charts';
import type { Candle, SpotSetup, TechnicalSummary, Timeframe, TradeSetup } from '../../types';
import { calculateEMA, calculateRSI, detectPoiZones } from '../../services/indicators';
import { formatPrice, formatRawPrice } from '../../utils/format';

interface InteractiveCandleChartProps {
  symbol: string;
  timeframe: Timeframe;
  onChangeTimeframe: (tf: Timeframe) => void;
  candles: Candle[];
  summary: TechnicalSummary;
  isLoading: boolean;
  isFallback: boolean;
  activeSetup?: TradeSetup | null;
  activeSpotSetup?: SpotSetup | null;
}

const TIMEFRAMES: Array<{ id: Timeframe; label: string }> = [
  { id: '5m', label: '5m' },
  { id: '15m', label: '15m' },
  { id: '1h', label: '1H' },
  { id: '4h', label: '4H' },
  { id: '1d', label: '1D' },
  { id: '1w', label: '1W' },
];

export function InteractiveCandleChart({
  symbol,
  timeframe,
  onChangeTimeframe,
  candles,
  summary,
  isLoading,
  isFallback,
  activeSetup,
  activeSpotSetup,
}: InteractiveCandleChartProps) {
  const mainContainerRef = useRef<HTMLDivElement | null>(null);
  const rsiContainerRef = useRef<HTMLDivElement | null>(null);

  const [showEma20, setShowEma20] = useState(true);
  const [showEma50, setShowEma50] = useState(true);
  const [showEma200, setShowEma200] = useState(false);
  const [showVwap, setShowVwap] = useState(true);
  const [showVolume, setShowVolume] = useState(true);
  const [showPoi, setShowPoi] = useState(true);
  const [showSR, setShowSR] = useState(true);
  const [showActiveSetup, setShowActiveSetup] = useState(true);
  const hasAnyActiveSetup = Boolean(activeSetup || activeSpotSetup);

  const indicatorData = useMemo(() => {
    const vwapSeries: Array<{ time: number; value: number }> = [];
    for (let i = 0; i < candles.length; i++) {
      const start = Math.max(0, i - 23);
      let pv = 0;
      let vSum = 0;
      for (let j = start; j <= i; j++) {
        const c = candles[j];
        pv += ((c.high + c.low + c.close) / 3) * c.volume;
        vSum += c.volume;
      }
      vwapSeries.push({
        time: candles[i].time,
        value: vSum > 0 ? pv / vSum : candles[i].close,
      });
    }

    const closed = candles.length > 35 ? candles.slice(0, -1) : candles;
    const livePx = candles[candles.length - 1]?.close ?? 1;
    const poi = closed.length >= 20 ? detectPoiZones(closed, livePx) : null;

    return {
      ema20: calculateEMA(candles, 20),
      ema50: calculateEMA(candles, 50),
      ema200: calculateEMA(candles, 200),
      rsi14: calculateRSI(candles, 14),
      vwap: vwapSeries,
      poi,
    };
  }, [candles]);

  useEffect(() => {
    const mainEl = mainContainerRef.current;
    const rsiEl = rsiContainerRef.current;
    if (!mainEl || !rsiEl || candles.length === 0) return;

    const lastPrice = candles[candles.length - 1]?.close ?? 1;
    const precision = lastPrice >= 100 ? 2 : lastPrice >= 1 ? 4 : lastPrice >= 0.01 ? 5 : 8;
    const minMove = Number((10 ** -precision).toFixed(precision));

    const mainChart: IChartApi = createChart(mainEl, {
      width: mainEl.clientWidth,
      height: 360,
      layout: {
        background: { type: ColorType.Solid, color: '#0B0E11' },
        textColor: '#848E9C',
        fontFamily: 'JetBrains Mono, monospace',
        fontSize: 11,
      },
      grid: {
        vertLines: { color: '#1E2329' },
        horzLines: { color: '#1E2329' },
      },
      crosshair: {
        vertLine: { color: '#474D57', style: LineStyle.Dashed },
        horzLine: { color: '#474D57', style: LineStyle.Dashed },
      },
      rightPriceScale: {
        borderColor: '#2B3139',
      },
      timeScale: {
        borderColor: '#2B3139',
        timeVisible: timeframe !== '1d' && timeframe !== '1w',
        secondsVisible: false,
      },
      handleScroll: { mouseWheel: true, pressedMouseMove: true, horzTouchDrag: true, vertTouchDrag: false },
      handleScale: { axisPressedMouseMove: true, mouseWheel: true, pinch: true },
    });

    const candleSeries = mainChart.addSeries(CandlestickSeries, {
      upColor: '#00C087',
      downColor: '#F6465D',
      borderVisible: false,
      wickUpColor: '#00C087',
      wickDownColor: '#F6465D',
      priceFormat: { type: 'price', precision, minMove },
    });

    candleSeries.setData(
      candles.map((c) => ({
        time: c.time as UTCTimestamp,
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
      })),
    );

    if (showVolume) {
      const volSeries = mainChart.addSeries(HistogramSeries, {
        priceFormat: { type: 'volume' },
        priceScaleId: 'vol',
      });
      mainChart.priceScale('vol').applyOptions({
        scaleMargins: { top: 0.8, bottom: 0 },
      });
      volSeries.setData(
        candles.map((c) => ({
          time: c.time as UTCTimestamp,
          value: c.volume,
          color: c.close >= c.open ? 'rgba(0, 192, 135, 0.25)' : 'rgba(246, 70, 93, 0.25)',
        })),
      );
    }

    if (showEma20 && indicatorData.ema20.length > 0) {
      const ema20Series = mainChart.addSeries(LineSeries, {
        color: '#F0B90B',
        lineWidth: 2,
        priceLineVisible: false,
        lastValueVisible: false,
      });
      ema20Series.setData(
        indicatorData.ema20.map((p) => ({ time: p.time as UTCTimestamp, value: p.value })),
      );
    }

    if (showEma50 && indicatorData.ema50.length > 0) {
      const ema50Series = mainChart.addSeries(LineSeries, {
        color: '#38BDF8',
        lineWidth: 2,
        priceLineVisible: false,
        lastValueVisible: false,
      });
      ema50Series.setData(
        indicatorData.ema50.map((p) => ({ time: p.time as UTCTimestamp, value: p.value })),
      );
    }

    if (showEma200 && indicatorData.ema200.length > 0) {
      const ema200Series = mainChart.addSeries(LineSeries, {
        color: '#E2E8F0',
        lineWidth: 2,
        priceLineVisible: false,
        lastValueVisible: false,
      });
      ema200Series.setData(
        indicatorData.ema200.map((p) => ({ time: p.time as UTCTimestamp, value: p.value })),
      );
    }

    if (showVwap && indicatorData.vwap.length > 0) {
      const vwapSeries = mainChart.addSeries(LineSeries, {
        color: '#A78BFA',
        lineWidth: 1,
        lineStyle: LineStyle.Dotted,
        priceLineVisible: false,
        lastValueVisible: false,
      });
      vwapSeries.setData(
        indicatorData.vwap.map((p) => ({ time: p.time as UTCTimestamp, value: p.value })),
      );
    }

    if (showPoi && indicatorData.poi) {
      const bullPoi = indicatorData.poi.bestLongPoi;
      const bearPoi = indicatorData.poi.bestShortPoi;
      if (bullPoi && bullPoi.entryPrice > 0) {
        candleSeries.createPriceLine({
          price: bullPoi.entryPrice,
          color: '#00C087',
          lineWidth: 2,
          lineStyle: LineStyle.Solid,
          axisLabelVisible: true,
          title: `POI BUY (${bullPoi.kind})`,
        });
      }
      if (bearPoi && bearPoi.entryPrice > 0) {
        candleSeries.createPriceLine({
          price: bearPoi.entryPrice,
          color: '#F6465D',
          lineWidth: 2,
          lineStyle: LineStyle.Solid,
          axisLabelVisible: true,
          title: `POI SELL (${bearPoi.kind})`,
        });
      }
    }

    if (showSR) {
      summary.resistances.slice(0, 2).forEach((res, idx) => {
        candleSeries.createPriceLine({
          price: res,
          color: '#F6465D',
          lineWidth: 1,
          lineStyle: LineStyle.Dashed,
          axisLabelVisible: true,
          title: `R${idx + 1}`,
        });
      });

      summary.supports.slice(0, 2).forEach((sup, idx) => {
        candleSeries.createPriceLine({
          price: sup,
          color: '#00C087',
          lineWidth: 1,
          lineStyle: LineStyle.Dashed,
          axisLabelVisible: true,
          title: `S${idx + 1}`,
        });
      });
    }

    if (showActiveSetup && activeSetup) {
      candleSeries.createPriceLine({
        price: activeSetup.avgEntry,
        color: '#F0B90B',
        lineWidth: 2,
        lineStyle: LineStyle.Solid,
        axisLabelVisible: true,
        title: `ENTRY ${activeSetup.direction}`,
      });
      candleSeries.createPriceLine({
        price: activeSetup.stopLoss,
        color: '#F6465D',
        lineWidth: 2,
        lineStyle: LineStyle.Solid,
        axisLabelVisible: true,
        title: 'STOP LOSS',
      });
      activeSetup.takeProfits.forEach((tp) => {
        if (tp.price > 0) {
          candleSeries.createPriceLine({
            price: tp.price,
            color: '#00C087',
            lineWidth: tp.label === 'TP2' ? 2 : 1,
            lineStyle: LineStyle.Dashed,
            axisLabelVisible: true,
            title: tp.label,
          });
        }
      });
    } else if (showActiveSetup && activeSpotSetup) {
      activeSpotSetup.layers.forEach((l) => {
        candleSeries.createPriceLine({
          price: l.price,
          color: '#38BDF8',
          lineWidth: 1,
          lineStyle: LineStyle.Dashed,
          axisLabelVisible: true,
          title: `DCA L${l.layer}`,
        });
      });
      if (activeSpotSetup.tp2 > 0) {
        candleSeries.createPriceLine({
          price: activeSpotSetup.tp2,
          color: '#00C087',
          lineWidth: 2,
          lineStyle: LineStyle.Solid,
          axisLabelVisible: true,
          title: 'SPOT TP2 (BE)',
        });
      }
    }

    // Sub-pane RSI (14) Chart
    const rsiChart: IChartApi = createChart(rsiEl, {
      width: rsiEl.clientWidth,
      height: 118,
      layout: {
        background: { type: ColorType.Solid, color: '#0B0E11' },
        textColor: '#848E9C',
        fontFamily: 'JetBrains Mono, monospace',
        fontSize: 10,
      },
      grid: {
        vertLines: { color: '#1E2329' },
        horzLines: { color: '#1E2329' },
      },
      rightPriceScale: {
        borderColor: '#2B3139',
      },
      timeScale: {
        borderColor: '#2B3139',
        timeVisible: timeframe !== '1d' && timeframe !== '1w',
        secondsVisible: false,
      },
      handleScroll: { mouseWheel: true, pressedMouseMove: true, horzTouchDrag: true, vertTouchDrag: false },
      handleScale: { axisPressedMouseMove: true, mouseWheel: true, pinch: true },
    });

    const rsiSeries = rsiChart.addSeries(LineSeries, {
      color: '#F0B90B',
      lineWidth: 2,
      priceLineVisible: false,
      autoscaleInfoProvider: () => ({
        priceRange: { minValue: 10, maxValue: 90 },
      }),
    });

    rsiSeries.setData(
      indicatorData.rsi14.map((p) => ({ time: p.time as UTCTimestamp, value: p.value })),
    );

    rsiSeries.createPriceLine({
      price: 70,
      color: '#F6465D',
      lineWidth: 1,
      lineStyle: LineStyle.Dotted,
      axisLabelVisible: true,
      title: 'OB',
    });
    rsiSeries.createPriceLine({
      price: 30,
      color: '#00C087',
      lineWidth: 1,
      lineStyle: LineStyle.Dotted,
      axisLabelVisible: true,
      title: 'OS',
    });

    // Show comfortable zoom window (~110 latest candles)
    const totalBars = candles.length;
    if (totalBars > 100) {
      const range = { from: totalBars - 105, to: totalBars + 4 };
      mainChart.timeScale().setVisibleLogicalRange(range);
      rsiChart.timeScale().setVisibleLogicalRange(range);
    } else {
      mainChart.timeScale().fitContent();
      rsiChart.timeScale().fitContent();
    }

    // Sync timeScale between main candlestick chart and RSI sub-pane
    let syncing = false;
    const syncMainToRsi = () => {
      if (syncing) return;
      const range = mainChart.timeScale().getVisibleLogicalRange();
      if (!range) return;
      syncing = true;
      rsiChart.timeScale().setVisibleLogicalRange(range);
      syncing = false;
    };
    const syncRsiToMain = () => {
      if (syncing) return;
      const range = rsiChart.timeScale().getVisibleLogicalRange();
      if (!range) return;
      syncing = true;
      mainChart.timeScale().setVisibleLogicalRange(range);
      syncing = false;
    };

    mainChart.timeScale().subscribeVisibleLogicalRangeChange(syncMainToRsi);
    rsiChart.timeScale().subscribeVisibleLogicalRangeChange(syncRsiToMain);

    const resizeObserver = new ResizeObserver(() => {
      if (mainEl.clientWidth > 0) {
        mainChart.applyOptions({ width: mainEl.clientWidth });
      }
      if (rsiEl.clientWidth > 0) {
        rsiChart.applyOptions({ width: rsiEl.clientWidth });
      }
    });
    resizeObserver.observe(mainEl);
    resizeObserver.observe(rsiEl);

    return () => {
      resizeObserver.disconnect();
      mainChart.timeScale().unsubscribeVisibleLogicalRangeChange(syncMainToRsi);
      rsiChart.timeScale().unsubscribeVisibleLogicalRangeChange(syncRsiToMain);
      mainChart.remove();
      rsiChart.remove();
    };
  }, [
    candles,
    timeframe,
    showEma20,
    showEma50,
    showEma200,
    showVwap,
    showVolume,
    showPoi,
    showSR,
    showActiveSetup,
    activeSetup,
    activeSpotSetup,
    indicatorData,
    summary.resistances,
    summary.supports,
  ]);

  const liveLastPrice = candles[candles.length - 1]?.close ?? 0;

  return (
    <section aria-label="Grafik Candlestick Interaktif" className="cp-card p-3.5 sm:p-4">
      {/* Chart Toolbar */}
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1">
          {TIMEFRAMES.map((tf) => {
            const active = timeframe === tf.id;
            return (
              <button
                key={tf.id}
                type="button"
                onClick={() => onChangeTimeframe(tf.id)}
                className={`font-mono tabular-nums min-h-[34px] min-w-[38px] shrink-0 rounded-lg px-2 text-xs font-semibold transition active:scale-95 sm:min-h-[38px] sm:min-w-[42px] sm:px-2.5 ${
                  active
                    ? 'bg-[#F0B90B] text-[#0B0E11]'
                    : 'border border-white/[0.08] bg-[#0B0E11] text-[#8B949E] hover:text-[#EAECEF]'
                }`}
              >
                {tf.label}
              </button>
            );
          })}
        </div>

        <div className="cp-scroll-x cp-scroll-x-sm-wrap items-center gap-1.5 pb-0.5 sm:pb-0">
          {hasAnyActiveSetup && (
            <button
              type="button"
              onClick={() => setShowActiveSetup((v) => !v)}
              className={`min-h-[34px] shrink-0 rounded-lg border px-2 text-[11px] font-semibold transition active:scale-95 ${
                showActiveSetup
                  ? 'border-[#F0B90B] bg-[#F0B90B]/20 text-[#F0B90B]'
                  : 'border-white/[0.08] bg-[#0B0E11] text-[#5E6673]'
              }`}
            >
              Setup Aktif
            </button>
          )}
          <button
            type="button"
            onClick={() => setShowEma20((v) => !v)}
            className={`min-h-[34px] shrink-0 rounded-lg border px-2 text-[11px] font-medium transition active:scale-95 ${
              showEma20
                ? 'border-[#F0B90B]/60 bg-[#F0B90B]/15 text-[#F0B90B]'
                : 'border-white/[0.08] bg-[#0B0E11] text-[#5E6673]'
            }`}
          >
            EMA 20
          </button>
          <button
            type="button"
            onClick={() => setShowEma50((v) => !v)}
            className={`min-h-[34px] shrink-0 rounded-lg border px-2 text-[11px] font-medium transition active:scale-95 ${
              showEma50
                ? 'border-[#38BDF8]/60 bg-[#38BDF8]/15 text-[#38BDF8]'
                : 'border-white/[0.08] bg-[#0B0E11] text-[#5E6673]'
            }`}
          >
            EMA 50
          </button>
          <button
            type="button"
            onClick={() => setShowEma200((v) => !v)}
            className={`min-h-[34px] shrink-0 rounded-lg border px-2 text-[11px] font-medium transition active:scale-95 ${
              showEma200
                ? 'border-[#E2E8F0]/50 bg-[#E2E8F0]/15 text-[#EAECEF]'
                : 'border-white/[0.08] bg-[#0B0E11] text-[#5E6673]'
            }`}
          >
            EMA 200
          </button>
          <button
            type="button"
            onClick={() => setShowVwap((v) => !v)}
            className={`min-h-[34px] shrink-0 rounded-lg border px-2 text-[11px] font-medium transition active:scale-95 ${
              showVwap
                ? 'border-[#38BDF8]/60 bg-[#38BDF8]/15 text-[#38BDF8]'
                : 'border-white/[0.08] bg-[#0B0E11] text-[#5E6673]'
            }`}
          >
            VWAP
          </button>
          <button
            type="button"
            onClick={() => setShowVolume((v) => !v)}
            className={`min-h-[34px] shrink-0 rounded-lg border px-2 text-[11px] font-medium transition active:scale-95 ${
              showVolume
                ? 'border-[#00C087]/50 bg-[#00C087]/10 text-[#EAECEF]'
                : 'border-white/[0.08] bg-[#0B0E11] text-[#5E6673]'
            }`}
          >
            Vol
          </button>
          <button
            type="button"
            onClick={() => setShowPoi((v) => !v)}
            className={`min-h-[34px] shrink-0 rounded-lg border px-2 text-[11px] font-medium transition active:scale-95 ${
              showPoi
                ? 'border-[#F0B90B]/60 bg-[#F0B90B]/15 text-[#F0B90B]'
                : 'border-white/[0.08] bg-[#0B0E11] text-[#5E6673]'
            }`}
          >
            Zona POI
          </button>
          <button
            type="button"
            onClick={() => setShowSR((v) => !v)}
            className={`min-h-[34px] shrink-0 rounded-lg border px-2 text-[11px] font-medium transition active:scale-95 ${
              showSR
                ? 'border-[#00C087]/50 bg-[#00C087]/15 text-[#00C087]'
                : 'border-white/[0.08] bg-[#0B0E11] text-[#5E6673]'
            }`}
          >
            Auto S/R
          </button>
        </div>
      </div>

      {/* Active Journal Setup Distance Banner */}
      {showActiveSetup && activeSetup && liveLastPrice > 0 && (
        <div className="mb-2 flex flex-wrap items-center gap-2 rounded-xl border border-[#F0B90B]/35 bg-[#F0B90B]/8 px-3 py-1.5 text-[11px]">
          <span className="font-bold text-[#F0B90B]">
            📌 Setup Aktif ({activeSetup.direction} · {activeSetup.status}):
          </span>
          <span className="font-mono tabular-nums text-[#EAECEF]">
            Entry {formatPrice(activeSetup.avgEntry)} (
            {(((activeSetup.avgEntry - liveLastPrice) / liveLastPrice) * 100).toFixed(1)}%)
          </span>
          <span className="font-mono tabular-nums text-[#F6465D]">
            SL {formatPrice(activeSetup.stopLoss)} (
            {(((activeSetup.stopLoss - liveLastPrice) / liveLastPrice) * 100).toFixed(1)}%)
          </span>
          {activeSetup.takeProfits[1] && (
            <span className="font-mono tabular-nums text-[#00C087]">
              TP2 {formatPrice(activeSetup.takeProfits[1].price)} (
              {(((activeSetup.takeProfits[1].price - liveLastPrice) / liveLastPrice) * 100).toFixed(1)}
              %)
            </span>
          )}
        </div>
      )}

      {showActiveSetup && !activeSetup && activeSpotSetup && liveLastPrice > 0 && (
        <div className="mb-2 flex flex-wrap items-center gap-2 rounded-xl border border-[#38BDF8]/35 bg-[#38BDF8]/8 px-3 py-1.5 text-[11px]">
          <span className="font-bold text-[#38BDF8]">
            📌 Rencana Spot DCA ({activeSpotSetup.status}):
          </span>
          <span className="font-mono tabular-nums text-[#EAECEF]">
            Avg {formatPrice(activeSpotSetup.projectedAvgEntry)}
          </span>
          <span className="font-mono tabular-nums text-[#00C087]">
            TP2 Balik Modal {formatPrice(activeSpotSetup.tp2)} (
            {(((activeSpotSetup.tp2 - liveLastPrice) / liveLastPrice) * 100).toFixed(1)}%)
          </span>
        </div>
      )}

      {/* Live EMA Readout Strip */}
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <div className="flex flex-wrap items-center gap-3">
          <span className="font-mono tabular-nums text-[#F0B90B]">
            EMA20: {formatRawPrice(summary.ema20)}
          </span>
          <span className="font-mono tabular-nums text-[#38BDF8]">
            EMA50: {formatRawPrice(summary.ema50)}
          </span>
          <span className="font-mono tabular-nums text-[#EAECEF]">
            EMA200: {formatRawPrice(summary.ema200)}
          </span>
        </div>
        <span className="text-[#5E6673]">
          {symbol} · {isFallback ? 'Simulated OHLCV' : 'Binance Live Klines'}
        </span>
      </div>

      {/* Main Candlestick Pane */}
      <div className="relative overflow-hidden rounded-xl border border-[#2B3139] bg-[#0B0E11]">
        {isLoading && candles.length === 0 ? (
          <div className="flex h-[360px] items-center justify-center text-xs text-[#848E9C]">
            Memuat data candle {symbol}...
          </div>
        ) : (
          <div ref={mainContainerRef} className="w-full" />
        )}
      </div>

      {/* RSI (14) Sub-Pane */}
      <div className="mt-2 overflow-hidden rounded-xl border border-[#2B3139] bg-[#0B0E11]">
        <div className="flex items-center justify-between border-b border-[#1E2329] px-3 py-1.5 text-[11px]">
          <span className="font-semibold text-[#848E9C]">RSI (14)</span>
          <span
            className={`font-mono tabular-nums font-bold ${
              summary.rsi14 < 30
                ? 'text-[#00C087]'
                : summary.rsi14 > 70
                  ? 'text-[#F6465D]'
                  : 'text-[#F0B90B]'
            }`}
          >
            {summary.rsi14.toFixed(2)}
          </span>
        </div>
        <div ref={rsiContainerRef} className="w-full" />
      </div>
    </section>
  );
}
