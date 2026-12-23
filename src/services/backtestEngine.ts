import type {
  BacktestExitMode,
  BacktestGrade,
  BacktestOosSummary,
  BacktestParams,
  BacktestResult,
  BacktestStrategyId,
  BacktestTrade,
  Candle,
  EquityPoint,
  Timeframe,
  TradeDirection,
} from '../types';
import { calculateATR, calculateEMA, calculateMACD, calculateRSI, type MacdPoint } from './indicators';
import { getMinSlPercent, getRecommendedAtrMultiplier } from '../utils/riskCalc';

function buildMapByTime(points: Array<{ time: number; value: number }>): Map<number, number> {
  return new Map(points.map((p) => [p.time, p.value]));
}

function calcProfitFactor(trades: BacktestTrade[]): number {
  const grossProfit = trades
    .filter((t) => t.netPnlPercent > 0)
    .reduce((acc, t) => acc + t.netPnlPercent, 0);
  const grossLoss = Math.abs(
    trades.filter((t) => t.netPnlPercent < 0).reduce((acc, t) => acc + t.netPnlPercent, 0),
  );
  if (grossLoss > 0) return Number((grossProfit / grossLoss).toFixed(2));
  return grossProfit > 0 ? 3.5 : 0;
}

function evaluateStrategyBarSignal(
  candles: Candle[],
  i: number,
  strategy: BacktestStrategyId,
  ema20Map: Map<number, number>,
  ema50Map: Map<number, number>,
  ema200Map: Map<number, number>,
  rsiMap: Map<number, number>,
  atrMap: Map<number, number>,
  macdMap: Map<number, MacdPoint>,
): TradeDirection | null {
  const bar = candles[i];
  const prevBar = candles[i - 1];
  if (!bar || !prevBar) return null;

  const ema20 = ema20Map.get(bar.time);
  const ema50 = ema50Map.get(bar.time);
  const ema200 = ema200Map.get(bar.time);
  const rsi = rsiMap.get(bar.time);
  const atr = atrMap.get(bar.time);
  if (ema20 === undefined || ema50 === undefined || rsi === undefined || atr === undefined) {
    return null;
  }

  // Chop / Dead-Market Filter: require meaningful EMA separation relative to ATR so sideways chop is skipped
  const emaSpreadAtr = Math.abs(ema20 - ema50) / Math.max(atr, 1e-9);
  const macroLongOk = ema200 === undefined || bar.close >= ema200 * 0.992;
  const macroShortOk = ema200 === undefined || bar.close <= ema200 * 1.008;

  if (strategy === 'high_conviction') {
    const macdCur = macdMap.get(bar.time);
    const macdPrev = macdMap.get(prevBar.time);
    const distAtr = Math.abs(bar.close - ema20) / Math.max(atr, 1e-9);
    const bullMacd = Boolean(
      macdCur && macdPrev && (macdCur.histogram > 0 || macdCur.histogram > macdPrev.histogram),
    );
    const bearMacd = Boolean(
      macdCur && macdPrev && (macdCur.histogram < 0 || macdCur.histogram < macdPrev.histogram),
    );
    if (
      emaSpreadAtr >= 0.25 &&
      macroLongOk &&
      bar.close > ema20 &&
      ema20 > ema50 &&
      rsi >= 46 &&
      rsi <= 68 &&
      distAtr <= 1.85 &&
      bullMacd &&
      bar.close >= bar.open
    ) {
      return 'LONG';
    }
    if (
      emaSpreadAtr >= 0.25 &&
      macroShortOk &&
      bar.close < ema20 &&
      ema20 < ema50 &&
      rsi >= 32 &&
      rsi <= 54 &&
      distAtr <= 1.85 &&
      bearMacd &&
      bar.close <= bar.open
    ) {
      return 'SHORT';
    }
    return null;
  }

  if (strategy === 'smc_sweep') {
    // Institutional Liquidity Sweep & Reclaim: sweeps 15-bar swing high/low with >=42% rejection wick
    // and closes back inside structure aligned with EMA50 trend bias
    const lookback = candles.slice(Math.max(0, i - 15), i);
    if (lookback.length < 10) return null;
    const prevLow = Math.min(...lookback.map((c) => c.low));
    const prevHigh = Math.max(...lookback.map((c) => c.high));
    const barRange = Math.max(bar.high - bar.low, 1e-9);
    const lowerWick = Math.min(bar.open, bar.close) - bar.low;
    const upperWick = bar.high - Math.max(bar.open, bar.close);

    if (
      bar.low < prevLow &&
      bar.close > prevLow &&
      lowerWick / barRange >= 0.42 &&
      bar.close >= ema50 * 0.992 &&
      rsi >= 30 &&
      rsi <= 62
    ) {
      return 'LONG';
    }
    if (
      bar.high > prevHigh &&
      bar.close < prevHigh &&
      upperWick / barRange >= 0.42 &&
      bar.close <= ema50 * 1.008 &&
      rsi >= 38 &&
      rsi <= 70
    ) {
      return 'SHORT';
    }
    return null;
  }

  if (strategy === 'ema_pullback') {
    if (
      emaSpreadAtr >= 0.22 &&
      macroLongOk &&
      ema20 > ema50 &&
      bar.low <= ema20 * 1.004 &&
      bar.close > ema20 &&
      rsi > 45 &&
      rsi < 66
    ) {
      return 'LONG';
    }
    if (
      emaSpreadAtr >= 0.22 &&
      macroShortOk &&
      ema20 < ema50 &&
      bar.high >= ema20 * 0.996 &&
      bar.close < ema20 &&
      rsi < 55 &&
      rsi > 34
    ) {
      return 'SHORT';
    }
    return null;
  }

  if (strategy === 'breakout_volume') {
    const lookbackBars = candles.slice(Math.max(0, i - 20), i);
    const avgVol =
      lookbackBars.reduce((acc, c) => acc + c.volume, 0) / Math.max(lookbackBars.length, 1);
    const prevHigh = Math.max(...lookbackBars.map((c) => c.high));
    const prevLow = Math.min(...lookbackBars.map((c) => c.low));
    const volSpike = bar.volume >= avgVol * 1.35;

    if (volSpike && macroLongOk && bar.close > prevHigh && bar.close > ema50) {
      return 'LONG';
    }
    if (volSpike && macroShortOk && bar.close < prevLow && bar.close < ema50) {
      return 'SHORT';
    }
    return null;
  }

  // rsi_reversal
  const prevRsi = rsiMap.get(prevBar.time) ?? rsi;
  if (prevRsi < 33 && rsi >= 33 && bar.close > bar.open) {
    return 'LONG';
  }
  if (prevRsi > 67 && rsi <= 67 && bar.close < bar.open) {
    return 'SHORT';
  }
  return null;
}

/**
 * Institutional Anti Look-Ahead Bias Backtest Engine:
 * - Sinyal dievaluasi ketat hanya pada bar tertutup `i` menggunakan data `<= i`.
 * - Eksekusi entry selalu dilakukan di harga `open` bar berikutnya `i + 1`.
 * - Mendukung mode Exit `PARTIAL_BE` (40% TP1 ≥ 1.35R + Move SL to Breakeven) & `FIXED_RR` + Time-Stop 48 bar.
 * - Dilengkapi EMA200 Macro Filter + Chop Filter + Anti-Wick SL Floor.
 * - Menyertakan Walk-Forward Out-of-Sample Validation (70% In-Sample vs 30% Out-of-Sample terbaru).
 */
export function runBacktest(candles: Candle[], params: BacktestParams): BacktestResult {
  const ema20Map = buildMapByTime(calculateEMA(candles, 20));
  const ema50Map = buildMapByTime(calculateEMA(candles, 50));
  const ema200Map = buildMapByTime(calculateEMA(candles, 200));
  const rsiMap = buildMapByTime(calculateRSI(candles, 14));
  const atrArr = calculateATR(candles, 14);
  const atrMap = buildMapByTime(atrArr);
  const macdArr = calculateMACD(candles, 12, 26, 9);
  const macdMap = new Map(macdArr.map((p) => [p.time, p]));

  const trades: BacktestTrade[] = [];
  const equityCurve: EquityPoint[] = [];
  let equity = 100; // Start normalized at 100%
  let peakEquity = 100;
  let maxDrawdownPercent = 0;

  const minSlPct = getMinSlPercent(params.symbol, params.timeframe) / 100;
  const effectiveAtrMul = Math.max(
    params.atrMultiplier,
    params.timeframe === '1h' ? 2.15 : params.timeframe === '4h' ? 1.85 : 1.5,
  );
  const riskPerTradePct = 1.0; // 1% account risk per backtest trade
  const feeRate = params.feeRate || 0.001; // 0.1%
  const slippageRate = params.slippageRate ?? 0.0004; // 0.04% realistic perp execution slippage per side
  const exitMode: BacktestExitMode = params.exitMode ?? 'PARTIAL_BE';
  const maxHoldBars = 48;
  const tp1Weight = 0.4;
  const tp1R = Number(Math.min(1.6, Math.max(1.35, params.targetRR * 0.55)).toFixed(2));

  let openPosition: {
    direction: TradeDirection;
    entryIndex: number;
    entryTime: number;
    entryPrice: number;
    stopLoss: number;
    tp1Price: number;
    takeProfit: number;
    stopDistance: number;
    stopDistPct: number;
    tp1Hit: boolean;
  } | null = null;

  const startIndex = Math.min(55, Math.max(20, Math.floor(candles.length * 0.15)));
  const oosSplitIndex = Math.floor(startIndex + (candles.length - startIndex) * 0.7);
  const oosSplitTime = candles[oosSplitIndex]?.time ?? 0;

  if (candles.length > startIndex) {
    equityCurve.push({ time: candles[startIndex].time, equity: 100 });
  }

  for (let i = startIndex; i < candles.length - 1; i++) {
    const bar = candles[i];
    const nextBar = candles[i + 1];

    // 1. Manage active position on current bar `i` (conservative SL-first check!)
    if (openPosition) {
      let exitPrice: number | null = null;
      let outcome: BacktestTrade['outcome'] | null = null;
      let rawR = 0;
      const holdBars = Math.max(1, i - openPosition.entryIndex);

      if (openPosition.direction === 'LONG') {
        const hitSl = bar.low <= openPosition.stopLoss;
        const hitTp2 = bar.high >= openPosition.takeProfit;
        const hitTp1 =
          exitMode === 'PARTIAL_BE' && !openPosition.tp1Hit && bar.high >= openPosition.tp1Price;

        if (hitSl) {
          exitPrice = openPosition.stopLoss;
          if (openPosition.tp1Hit) {
            // Remaining 60% stopped at Breakeven after 40% TP1 already banked!
            outcome = 'PARTIAL_BE';
            rawR = tp1Weight * tp1R;
          } else {
            outcome = 'LOSS';
            rawR = -1;
          }
        } else if (hitTp2) {
          exitPrice = openPosition.takeProfit;
          outcome = 'WIN';
          rawR =
            exitMode === 'PARTIAL_BE'
              ? tp1Weight * tp1R + (1 - tp1Weight) * params.targetRR
              : params.targetRR;
        } else if (hitTp1) {
          // Lock 40% at TP1 and move SL to Breakeven (+ tiny fee buffer) for remaining 60%
          openPosition.tp1Hit = true;
          openPosition.stopLoss = openPosition.entryPrice * (1 + feeRate * 0.5);
        } else if (holdBars >= maxHoldBars) {
          exitPrice = bar.close;
          const remR = (bar.close - openPosition.entryPrice) / Math.max(openPosition.stopDistance, 1e-9);
          rawR = openPosition.tp1Hit ? tp1Weight * tp1R + (1 - tp1Weight) * remR : remR;
          outcome = openPosition.tp1Hit && rawR > 0 ? 'PARTIAL_BE' : 'TIMEOUT';
        }
      } else {
        const hitSl = bar.high >= openPosition.stopLoss;
        const hitTp2 = bar.low <= openPosition.takeProfit;
        const hitTp1 =
          exitMode === 'PARTIAL_BE' && !openPosition.tp1Hit && bar.low <= openPosition.tp1Price;

        if (hitSl) {
          exitPrice = openPosition.stopLoss;
          if (openPosition.tp1Hit) {
            outcome = 'PARTIAL_BE';
            rawR = tp1Weight * tp1R;
          } else {
            outcome = 'LOSS';
            rawR = -1;
          }
        } else if (hitTp2) {
          exitPrice = openPosition.takeProfit;
          outcome = 'WIN';
          rawR =
            exitMode === 'PARTIAL_BE'
              ? tp1Weight * tp1R + (1 - tp1Weight) * params.targetRR
              : params.targetRR;
        } else if (hitTp1) {
          openPosition.tp1Hit = true;
          openPosition.stopLoss = openPosition.entryPrice * (1 - feeRate * 0.5);
        } else if (holdBars >= maxHoldBars) {
          exitPrice = bar.close;
          const remR = (openPosition.entryPrice - bar.close) / Math.max(openPosition.stopDistance, 1e-9);
          rawR = openPosition.tp1Hit ? tp1Weight * tp1R + (1 - tp1Weight) * remR : remR;
          outcome = openPosition.tp1Hit && rawR > 0 ? 'PARTIAL_BE' : 'TIMEOUT';
        }
      }

      if (exitPrice !== null && outcome !== null) {
        const totalCostPct = (feeRate + slippageRate) * 2;
        const feeInR = totalCostPct / Math.max(openPosition.stopDistPct, 0.003);
        const netR = rawR - feeInR;
        const netPnlPercent = netR * riskPerTradePct;

        equity = Number((equity * (1 + netPnlPercent / 100)).toFixed(3));
        peakEquity = Math.max(peakEquity, equity);
        const dd = ((peakEquity - equity) / peakEquity) * 100;
        if (dd > maxDrawdownPercent) maxDrawdownPercent = dd;

        trades.push({
          entryTime: openPosition.entryTime,
          exitTime: bar.time,
          direction: openPosition.direction,
          entryPrice: openPosition.entryPrice,
          exitPrice,
          stopLoss: openPosition.stopLoss,
          takeProfit: openPosition.takeProfit,
          outcome,
          netPnlPercent: Number(netPnlPercent.toFixed(2)),
          rMultiple: Number(netR.toFixed(2)),
          holdBars,
        });

        equityCurve.push({ time: bar.time, equity: Number(equity.toFixed(2)) });
        openPosition = null;
      }
      continue;
    }

    // 2. Evaluate strategy entry signal strictly on closed bar `i`, enter at `nextBar.open`
    let signal = evaluateStrategyBarSignal(
      candles,
      i,
      params.strategy,
      ema20Map,
      ema50Map,
      ema200Map,
      rsiMap,
      atrMap,
      macdMap,
    );

    if (signal && params.directionFilter && signal !== params.directionFilter) {
      signal = null;
    }

    if (signal) {
      const atr = atrMap.get(bar.time) ?? bar.close * 0.015;
      const entryPrice = nextBar.open;
      const stopDistance = Math.max(atr * effectiveAtrMul, entryPrice * minSlPct);
      const stopLoss = signal === 'LONG' ? entryPrice - stopDistance : entryPrice + stopDistance;
      const tp1Price =
        signal === 'LONG'
          ? entryPrice + stopDistance * tp1R
          : entryPrice - stopDistance * tp1R;
      const takeProfit =
        signal === 'LONG'
          ? entryPrice + stopDistance * params.targetRR
          : entryPrice - stopDistance * params.targetRR;

      openPosition = {
        direction: signal,
        entryIndex: i + 1,
        entryTime: nextBar.time,
        entryPrice,
        stopLoss,
        tp1Price,
        takeProfit,
        stopDistance,
        stopDistPct: stopDistance / entryPrice,
        tp1Hit: false,
      };
    }
  }

  const lastCandle = candles[candles.length - 1];
  if (
    lastCandle &&
    (equityCurve.length === 0 || equityCurve[equityCurve.length - 1].time < lastCandle.time)
  ) {
    equityCurve.push({ time: lastCandle.time, equity: Number(equity.toFixed(2)) });
  }

  const totalTrades = trades.length;
  const wins = trades.filter((t) => t.netPnlPercent > 0).length;
  const partialBeCount = trades.filter((t) => t.outcome === 'PARTIAL_BE').length;
  const losses = totalTrades - wins;
  const winRate = totalTrades > 0 ? (wins / totalTrades) * 100 : 0;

  const longTrades = trades.filter((t) => t.direction === 'LONG');
  const shortTrades = trades.filter((t) => t.direction === 'SHORT');
  const longWinRate =
    longTrades.length > 0
      ? (longTrades.filter((t) => t.netPnlPercent > 0).length / longTrades.length) * 100
      : 0;
  const shortWinRate =
    shortTrades.length > 0
      ? (shortTrades.filter((t) => t.netPnlPercent > 0).length / shortTrades.length) * 100
      : 0;
  const longProfitFactor = calcProfitFactor(longTrades);
  const shortProfitFactor = calcProfitFactor(shortTrades);

  const expectancyR =
    totalTrades > 0
      ? trades.reduce((acc, t) => acc + t.rMultiple, 0) / totalTrades
      : 0;

  // Trade-level Sharpe ratio (mean R / stdDev R * sqrt(N))
  let sharpeRatio = 0;
  if (totalTrades >= 3) {
    const meanR = expectancyR;
    const variance =
      trades.reduce((acc, t) => acc + (t.rMultiple - meanR) ** 2, 0) / Math.max(totalTrades - 1, 1);
    const stdR = Math.sqrt(variance);
    sharpeRatio = stdR > 0 ? Number(((meanR / stdR) * Math.sqrt(totalTrades)).toFixed(2)) : 0;
  }

  const avgHoldBars =
    totalTrades > 0
      ? Number(
          (
            trades.reduce((acc, t) => acc + (t.holdBars ?? 1), 0) / totalTrades
          ).toFixed(1),
        )
      : 0;

  let maxConsecutiveLosses = 0;
  let currentLossStreak = 0;
  for (const t of trades) {
    if (t.netPnlPercent <= 0) {
      currentLossStreak += 1;
      if (currentLossStreak > maxConsecutiveLosses) {
        maxConsecutiveLosses = currentLossStreak;
      }
    } else {
      currentLossStreak = 0;
    }
  }

  const profitFactor = calcProfitFactor(trades);
  const netPnlPercent = equity - 100;

  // Walk-Forward Out-of-Sample Validation:
  // Primary: 70% In-Sample vs 30% Recent Chronological Window.
  // Adaptive fallback: when 4H sparse strategies have >=4 total trades but <2 inside the final 30% time slice,
  // split proportionally by trade sequence (~65% older IS vs ~35% newest OOS, min 2 OOS trades) so validation stays fair.
  let isTrades = trades.filter((t) => t.entryTime < oosSplitTime);
  let oosTrades = trades.filter((t) => t.entryTime >= oosSplitTime);
  let splitMode: BacktestOosSummary['splitMode'] = 'CHRONO_70_30';

  if ((oosTrades.length < 2 || isTrades.length < 2) && trades.length >= 4) {
    const oosCount = Math.max(2, Math.round(trades.length * 0.35));
    const isCount = trades.length - oosCount;
    if (isCount >= 2) {
      isTrades = trades.slice(0, isCount);
      oosTrades = trades.slice(isCount);
      splitMode = 'TRADE_PROPORTIONAL';
    }
  }

  const isWinRate =
    isTrades.length > 0
      ? (isTrades.filter((t) => t.netPnlPercent > 0).length / isTrades.length) * 100
      : 0;
  const isExpR =
    isTrades.length > 0
      ? isTrades.reduce((acc, t) => acc + t.rMultiple, 0) / isTrades.length
      : 0;
  const oosWinRate =
    oosTrades.length > 0
      ? (oosTrades.filter((t) => t.netPnlPercent > 0).length / oosTrades.length) * 100
      : 0;
  const oosExpR =
    oosTrades.length > 0
      ? oosTrades.reduce((acc, t) => acc + t.rMultiple, 0) / oosTrades.length
      : 0;
  const oosPf = calcProfitFactor(oosTrades);

  let oosVerdict: BacktestOosSummary['verdict'] = 'INSUFFICIENT';
  if (isTrades.length >= 2 && oosTrades.length >= 2) {
    if (oosPf >= 1.25 && oosExpR > 0.08 && isExpR >= -0.05) {
      oosVerdict = 'ROBUST';
    } else if (oosPf >= 1.0 && oosExpR >= 0) {
      oosVerdict = 'MODERATE';
    } else {
      oosVerdict = 'OVERFIT';
    }
  } else if (totalTrades >= 3 && profitFactor >= 1.1 && expectancyR > 0) {
    oosVerdict = 'LIMITED';
  }

  const oos: BacktestOosSummary = {
    inSampleTrades: isTrades.length,
    inSampleWinRate: Number(isWinRate.toFixed(1)),
    inSampleExpectancyR: Number(isExpR.toFixed(2)),
    outOfSampleTrades: oosTrades.length,
    outOfSampleWinRate: Number(oosWinRate.toFixed(1)),
    outOfSampleProfitFactor: oosPf,
    outOfSampleExpectancyR: Number(oosExpR.toFixed(2)),
    verdict: oosVerdict,
    splitMode,
  };

  let grade: BacktestGrade = 'C';
  if (
    totalTrades >= 6 &&
    profitFactor >= 1.75 &&
    expectancyR >= 0.2 &&
    netPnlPercent > 6 &&
    maxDrawdownPercent < 10 &&
    oosVerdict !== 'OVERFIT'
  ) {
    grade = 'A+';
  } else if (totalTrades >= 5 && profitFactor >= 1.4 && netPnlPercent > 3) {
    grade = 'A';
  } else if (totalTrades >= 4 && profitFactor >= 1.15 && netPnlPercent > 0) {
    grade = 'B+';
  } else if (totalTrades >= 3 && profitFactor >= 0.95) {
    grade = 'B';
  }

  // Real Live Signal Audit on latest 3 closed candles (index length-1, length-2, length-3)
  const latestIdx = candles.length - 1;
  const latestSignal =
    latestIdx >= 20
      ? evaluateStrategyBarSignal(
          candles,
          latestIdx,
          params.strategy,
          ema20Map,
          ema50Map,
          ema200Map,
          rsiMap,
          atrMap,
          macdMap,
        )
      : null;

  let recentSignal: TradeDirection | null = null;
  let recentBarsAgo = 0;
  if (!latestSignal) {
    for (let offset = 1; offset <= 3; offset++) {
      const idx = latestIdx - offset;
      if (idx < 20) break;
      const sig = evaluateStrategyBarSignal(
        candles,
        idx,
        params.strategy,
        ema20Map,
        ema50Map,
        ema200Map,
        rsiMap,
        atrMap,
        macdMap,
      );
      if (sig && (!params.directionFilter || sig === params.directionFilter)) {
        recentSignal = sig;
        recentBarsAgo = offset;
        break;
      }
    }
  }

  const latestClose = lastCandle?.close ?? 100;
  const latestAtr = atrArr[atrArr.length - 1]?.value ?? latestClose * 0.015;
  const latestEma20 = ema20Map.get(lastCandle?.time ?? 0) ?? latestClose;
  const latestEma50 = ema50Map.get(lastCandle?.time ?? 0) ?? latestClose;

  const validLatestSignal =
    latestSignal && (!params.directionFilter || latestSignal === params.directionFilter)
      ? latestSignal
      : null;

  let liveSignalStatus: BacktestResult['liveSignalStatus'] = 'STANDBY';
  let liveSignalNote = 'Menunggu konfirmasi bar tertutup sesuai aturan strategi.';
  let suggestedDirection: TradeDirection =
    params.directionFilter ?? (latestEma20 >= latestEma50 ? 'LONG' : 'SHORT');

  if (validLatestSignal) {
    liveSignalStatus = 'ACTIVE_NOW';
    suggestedDirection = validLatestSignal;
    liveSignalNote = `Bar tertutup terakhir MEMICU sinyal ${validLatestSignal} (${params.strategy}) — siap pasang Limit POI.`;
  } else if (recentSignal) {
    liveSignalStatus = 'RECENT_3BARS';
    suggestedDirection = recentSignal;
    liveSignalNote = `Trigger ${recentSignal} muncul ${recentBarsAgo} bar lalu — pantau Limit Pullback POI (hindari kejar Market).`;
  } else if (!params.directionFilter) {
    // Prefer direction with stronger historical edge if EMA trend agrees
    const trendDir: TradeDirection = latestEma20 >= latestEma50 ? 'LONG' : 'SHORT';
    suggestedDirection = trendDir;
    liveSignalNote = `Trend EMA ${trendDir === 'LONG' ? 'Bullish (20>50)' : 'Bearish (20<50)'} — tunggu pullback ke zona POI.`;
  }

  const slDist = Math.max(latestAtr * effectiveAtrMul, latestClose * minSlPct);
  const suggestedStopLoss =
    suggestedDirection === 'LONG' ? latestClose - slDist : latestClose + slDist;
  const suggestedTp1 =
    suggestedDirection === 'LONG'
      ? latestClose + slDist * tp1R
      : latestClose - slDist * tp1R;
  const suggestedTp2 =
    suggestedDirection === 'LONG'
      ? latestClose + slDist * params.targetRR
      : latestClose - slDist * params.targetRR;
  const suggestedTp3 =
    suggestedDirection === 'LONG'
      ? latestClose + slDist * (params.targetRR * 1.45)
      : latestClose - slDist * (params.targetRR * 1.45);

  return {
    params: { ...params, exitMode, slippageRate },
    candleCount: candles.length,
    totalTrades,
    wins,
    losses,
    partialBeCount,
    winRate: Number(winRate.toFixed(1)),
    profitFactor,
    netPnlPercent: Number(netPnlPercent.toFixed(2)),
    maxDrawdownPercent: Number(maxDrawdownPercent.toFixed(2)),
    expectancyR: Number(expectancyR.toFixed(2)),
    sharpeRatio,
    avgHoldBars,
    maxConsecutiveLosses,
    longWinRate: Number(longWinRate.toFixed(1)),
    shortWinRate: Number(shortWinRate.toFixed(1)),
    longProfitFactor,
    shortProfitFactor,
    longTradesCount: longTrades.length,
    shortTradesCount: shortTrades.length,
    oos,
    liveSignalStatus,
    liveSignalNote,
    grade,
    equityCurve,
    trades,
    suggestedDirection,
    suggestedEntry: Number(latestClose.toPrecision(6)),
    suggestedStopLoss: Number(suggestedStopLoss.toPrecision(6)),
    suggestedTp1: Number(suggestedTp1.toPrecision(6)),
    suggestedTp2: Number(suggestedTp2.toPrecision(6)),
    suggestedTp3: Number(suggestedTp3.toPrecision(6)),
    atrValue: latestAtr,
  };
}

export interface OptimizedBacktestPick {
  strategy: BacktestStrategyId;
  targetRR: number;
  atrMultiplier: number;
  result: BacktestResult;
  robustScore: number;
}

/**
 * Anti-Overfit Grid Optimizer:
 * Scans Strategy x Target R:R x ATR Multiplier and prioritizes Walk-Forward OOS robustness
 * instead of pure curve-fitted past PnL.
 */
export function optimizeBacktestSetup(
  candles: Candle[],
  symbol: string,
  timeframe: Timeframe,
  directionFilter?: TradeDirection,
  exitMode: BacktestExitMode = 'PARTIAL_BE',
): OptimizedBacktestPick | null {
  if (candles.length < 80) return null;

  const strategies: BacktestStrategyId[] = [
    'high_conviction',
    'smc_sweep',
    'ema_pullback',
    'breakout_volume',
    'rsi_reversal',
  ];
  const rrGrid = [2.2, 2.5, 2.8, 3.2];
  const minGridAtr = getRecommendedAtrMultiplier(timeframe);
  const atrGrid = timeframe === '1h' ? [1.85, 2.0, 2.2, 2.5] : [minGridAtr, 2.1, 2.4];

  let best: OptimizedBacktestPick | null = null;

  for (const strategy of strategies) {
    for (const targetRR of rrGrid) {
      for (const atrMultiplier of atrGrid) {
        const res = runBacktest(candles, {
          symbol,
          strategy,
          timeframe,
          targetRR,
          atrMultiplier,
          feeRate: 0.001,
          slippageRate: 0.0004,
          directionFilter,
          exitMode,
        });

        const sampleWeight = res.totalTrades >= 6 ? 1.0 : res.totalTrades >= 4 ? 0.72 : 0.25;
        const oosBonus =
          res.oos.verdict === 'ROBUST'
            ? 14
            : res.oos.verdict === 'MODERATE'
              ? 6
              : res.oos.verdict === 'LIMITED'
                ? 2
                : res.oos.verdict === 'OVERFIT'
                  ? -10
                  : 0;
        const ddPenalty = Math.max(0, res.maxDrawdownPercent - 8) * 0.9;
        const robustScore =
          sampleWeight *
            (Math.min(res.profitFactor, 3.5) * 10 +
              res.expectancyR * 18 +
              res.sharpeRatio * 4 +
              res.oos.outOfSampleExpectancyR * 12) +
          oosBonus -
          ddPenalty;

        if (!best || robustScore > best.robustScore) {
          best = { strategy, targetRR, atrMultiplier, result: res, robustScore };
        }
      }
    }
  }

  return best;
}
