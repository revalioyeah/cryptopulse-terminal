import { describe, expect, it } from 'vitest';
import type { AutoSignalLog, Candle } from '../../types';
import { classifyNewsSentiment, extractMentionedCoins } from '../adapters/newsAdapter';
import { runBacktest } from '../backtestEngine';
import { generateSpotDcaPlan } from '../spotScoring';
import {
  buildSignalDedupeKey,
  buildWhaleCoinDedupeKey,
  isSignalAllowedByCooldown,
} from '../../utils/telegramDedupe';
import {
  formatAutoScannerDigestTelegram,
  formatAutoScannerTelegram,
} from '../../utils/telegramFormatters';

function buildSyntheticCandles(count: number): Candle[] {
  const candles: Candle[] = [];
  let price = 100;
  const startTime = 1_700_000_000;
  for (let i = 0; i < count; i += 1) {
    // Smooth trend + periodic pullbacks so strategies trigger realistic entries & exits
    const wave = Math.sin(i / 8) * 2.2 + (i > count * 0.5 ? 0.15 : -0.05);
    const open = price;
    const close = Math.max(20, open + wave * 0.6);
    const high = Math.max(open, close) * 1.012;
    const low = Math.min(open, close) * 0.988;
    candles.push({
      time: startTime + i * 3600,
      open,
      high,
      low,
      close,
      volume: 1000 + (i % 7 === 0 ? 2400 : 300),
    });
    price = close;
  }
  return candles;
}

describe('Spot DCA & Moonbag Math', () => {
  it('computes 3-layer average entry and exact 100% break-even sell percentage at TP2', () => {
    const plan = generateSpotDcaPlan(100, 1000, [95, 88, 80], [125, 165], [20, 30, 50]);
    expect(plan.layers).toHaveLength(3);
    expect(plan.layers.reduce((a, l) => a + l.allocationPercent, 0)).toBe(100);
    expect(plan.projectedAvgEntry).toBeLessThan(100);
    expect(plan.tp2).toBeGreaterThan(plan.tp1);
    expect(plan.tp3).toBeGreaterThan(plan.tp2);

    // Selling sellPercentAtTp2ForBreakEven% at TP2 should recover ~100% of initial $1000 budget
    const recoveredUsd = plan.qtySoldAtTp2 * plan.tp2;
    expect(recoveredUsd).toBeGreaterThanOrEqual(990);
    expect(recoveredUsd).toBeLessThanOrEqual(1015);
    expect(plan.moonbagQty).toBeGreaterThan(0);
    expect(plan.moonbagValueAtTp3Usdt).toBeGreaterThan(0);
  });
});

describe('Backtest Engine (PARTIAL_BE & FIXED_RR + OOS)', () => {
  const candles = buildSyntheticCandles(320);

  it('produces valid finite metrics without NaN in PARTIAL_BE mode', () => {
    const res = runBacktest(candles, {
      symbol: 'BTCUSDT',
      strategy: 'high_conviction',
      timeframe: '1h',
      targetRR: 2.0,
      atrMultiplier: 1.5,
      feeRate: 0.001,
      exitMode: 'PARTIAL_BE',
    });

    expect(Number.isFinite(res.winRate)).toBe(true);
    expect(Number.isFinite(res.profitFactor)).toBe(true);
    expect(Number.isFinite(res.maxDrawdownPercent)).toBe(true);
    expect(res.equityCurve.length).toBeGreaterThan(0);
    expect(res.oos).toBeDefined();
  });

  it('supports FIXED_RR directional filtering cleanly', () => {
    const res = runBacktest(candles, {
      symbol: 'ETHUSDT',
      strategy: 'ema_pullback',
      timeframe: '1h',
      targetRR: 2.2,
      atrMultiplier: 1.4,
      feeRate: 0.001,
      directionFilter: 'LONG',
      exitMode: 'FIXED_RR',
    });

    for (const trade of res.trades) {
      expect(trade.direction).toBe('LONG');
    }
    expect(Number.isFinite(res.netPnlPercent)).toBe(true);
  });
});

describe('Telegram Anti-Spam Dedupe & Clean Digest Formatter', () => {
  const sampleLog: AutoSignalLog = {
    id: 'sig-1',
    mode: 'FUTURES',
    symbol: 'BTCUSDT',
    baseAsset: 'BTC',
    direction: 'SHORT',
    rule: 'HIGH_CONVICTION',
    timeframe: '1h',
    entryPrice: 60000,
    stopLoss: 60800,
    takeProfit: 58200,
    rrRatio: 2.25,
    scoreOrGrade: 'Skor 91 · BT A+',
    whaleAligned: 'ALIGNED',
    whaleNote: '🐋 Searah Whale HL',
    summary: 'Breakdown EMA20/50 + searah BTC 4H',
    reasons: ['HTF 4H Bearish', 'Volume 2.1x'],
    telegramSent: false,
    savedToJournal: false,
    createdAt: Date.now(),
  };

  it('blocks duplicate same-direction signals within cooldown window and allows flipped direction', () => {
    const now = 1_800_000_000_000;
    const fpKey = buildSignalDedupeKey(sampleLog);
    const cooldowns: Record<string, number> = {
      [fpKey]: now - 1800 * 1000, // 30m ago
    };

    // Same direction within 6h cooldown -> BLOCKED
    expect(isSignalAllowedByCooldown(cooldowns, sampleLog, 21_600, now)).toBe(false);
    // After 7h -> ALLOWED
    expect(isSignalAllowedByCooldown(cooldowns, sampleLog, 21_600, now + 7 * 3600 * 1000)).toBe(
      true,
    );
    // Whale coin dedupe key is lowercase & deterministic
    expect(
      buildWhaleCoinDedupeKey({ baseAsset: 'ENA', whaleAddress: '0xABCDEF1234567890' }),
    ).toBe('WHALE_COIN:ENA:0xabcdef12');
  });

  it('formats single and bundled digest messages concisely without clutter', () => {
    const single = formatAutoScannerTelegram(sampleLog);
    expect(single.split('\n').length).toBeLessThanOrEqual(6);
    expect(single).toContain('BTC/USDT');
    expect(single).toContain('Searah Whale HL');

    const spotLog: AutoSignalLog = {
      ...sampleLog,
      id: 'sig-2',
      mode: 'SPOT_DCA',
      symbol: 'LTCUSDT',
      baseAsset: 'LTC',
      direction: 'ACCUMULATE',
      entryPrice: 36.6,
      takeProfit: 60.4,
      scoreOrGrade: '73/100 (Growth)',
      whaleNote: '💰 Bandar +$450K',
    };
    const digest = formatAutoScannerDigestTelegram([sampleLog, spotLog]);
    expect(digest).toContain('SINYAL BARU CRYPTOPULSE (2)');
    expect(digest).toContain('BTC SHORT');
    expect(digest).toContain('LTC');
  });
});

describe('Crypto News Sentiment & Coin Tag Extraction', () => {
  it('detects WASPADA / POSITIF sentiment and extracts mentioned coins accurately', () => {
    expect(classifyNewsSentiment('Major DeFi protocol hit by $40M hack exploit')).toBe('WASPADA');
    expect(classifyNewsSentiment('Spot Bitcoin ETF sees record $900M inflow rally')).toBe(
      'POSITIF',
    );
    expect(extractMentionedCoins('Bitcoin and Solana outperform Ethereum as Arbitrum rises')).toEqual(
      ['BTC', 'ETH', 'SOL', 'ARB'],
    );
  });
});
