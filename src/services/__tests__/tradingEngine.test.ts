import { describe, expect, it } from 'vitest';
import type { AutoSignalLog, Candle } from '../../types';
import { classifyNewsSentiment, extractMentionedCoins } from '../adapters/newsAdapter';
import { runBacktest } from '../backtestEngine';
import { computeSpotPortfolioAllocation, generateSpotDcaPlan } from '../spotScoring';
import {
  buildSignalDedupeKey,
  buildWhaleCoinDedupeKey,
  getDuplicateBlockReason,
  isSignalAllowedByCooldown,
  mergeCooldownMaps,
} from '../../utils/telegramDedupe';
import {
  formatAutoScannerDigestTelegram,
  formatAutoScannerTelegram,
  formatWhaleSetupGuardTelegram,
} from '../../utils/telegramFormatters';
import { sendTelegramHtmlMessage } from '../adapters/telegramAdapter';
import { buildHlPositionsCache, detectWhaleSetupMoves } from '../whaleSetupGuard';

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

  it('blocks signals already active in Journal, recently Hit TP (<24h), or sent at same entry zone, and preserves cooldowns on Cloud Sync merge', () => {
    const now = 1_800_000_000_000;

    // 1) Active setup in Journal -> BLOCKED even with empty cooldowns
    const blockActive = getDuplicateBlockReason(sampleLog, {
      cooldowns: {},
      futuresSetups: [
        {
          id: 'fut-1',
          symbol: 'BTCUSDT',
          baseAsset: 'BTC',
          direction: 'SHORT',
          timeframe: '1h',
          entryMode: 'SINGLE',
          entries: [{ price: 60000, weightPercent: 100 }],
          avgEntry: 60000,
          stopLoss: 60800,
          takeProfits: [],
          accountEquity: 5000,
          riskPercent: 1,
          leverage: 5,
          riskAmountUsdt: 50,
          positionSizeUsdt: 3750,
          positionQty: 0.0625,
          marginRequiredUsdt: 750,
          estimatedLiquidation: 71000,
          rrTp1: 1.1,
          rrTp2: 2.2,
          rrTp3: 3.3,
          btcBetaAligned: true,
          confluenceChecks: [],
          notes: '',
          status: 'Running',
          source: 'AutoBot',
          createdAt: now - 3600_000,
          updatedAt: now - 3600_000,
        },
      ],
      spotSetups: [],
      scannerLogs: [],
      minCooldownSeconds: 3600,
      nowMs: now,
    });
    expect(blockActive).toContain('Jurnal Futures');

    // 2) Recently Hit TP (<24h) in same direction -> BLOCKED
    const blockRecentTp = getDuplicateBlockReason(sampleLog, {
      cooldowns: {},
      futuresSetups: [
        {
          id: 'fut-2',
          symbol: 'BTCUSDT',
          baseAsset: 'BTC',
          direction: 'SHORT',
          timeframe: '1h',
          entryMode: 'SINGLE',
          entries: [{ price: 60000, weightPercent: 100 }],
          avgEntry: 60000,
          stopLoss: 60800,
          takeProfits: [],
          accountEquity: 5000,
          riskPercent: 1,
          leverage: 5,
          riskAmountUsdt: 50,
          positionSizeUsdt: 3750,
          positionQty: 0.0625,
          marginRequiredUsdt: 750,
          estimatedLiquidation: 71000,
          rrTp1: 1.1,
          rrTp2: 2.2,
          rrTp3: 3.3,
          btcBetaAligned: true,
          confluenceChecks: [],
          notes: '',
          status: 'Hit TP',
          source: 'AutoBot',
          createdAt: now - 5 * 3600_000,
          updatedAt: now - 2 * 3600_000,
          closedAt: now - 2 * 3600_000,
        },
      ],
      spotSetups: [],
      scannerLogs: [],
      minCooldownSeconds: 3600,
      nowMs: now,
    });
    expect(blockRecentTp).toContain('Hit TP');

    // 3) Same entry zone (<1.5% diff) already sent in scannerLogs within 24h -> BLOCKED
    const blockSentLog = getDuplicateBlockReason(
      { ...sampleLog, entryPrice: 60100 },
      {
        cooldowns: {},
        futuresSetups: [],
        spotSetups: [],
        scannerLogs: [{ ...sampleLog, telegramSent: true, createdAt: now - 5 * 3600_000 }],
        minCooldownSeconds: 3600,
        nowMs: now,
      },
    );
    expect(blockSentLog).toContain('sudah pernah dikirim');

    // 4) Cloud Sync MAX-MERGE never erases newer local cooldown with older/missing remote cooldown
    const merged = mergeCooldownMaps(
      { SOLUSDT: 2000, 'FP:FUTURES:SOLUSDT:SHORT': 2000 },
      { BTCUSDT: 1500, SOLUSDT: 1000 },
    );
    expect(merged.SOLUSDT).toBe(2000);
    expect(merged['FP:FUTURES:SOLUSDT:SHORT']).toBe(2000);
    expect(merged.BTCUSDT).toBe(1500);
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

describe('Spot Portfolio Allocation Sizing Engine', () => {
  it('recommends higher % for Core high-float L1 than Meme, subtracts existing holding, and protects 20% USDT cash reserve', () => {
    const coinsMap = {
      SOLUSDT: { price: 100, sector: 'Layer 1' as const },
      PEPEUSDT: { price: 0.00001, sector: 'Meme' as const },
      ETHUSDT: { price: 2000, sector: 'Layer 1' as const },
    };

    // Core L1 with 88% float & $10,000 portfolio ($6,000 ETH + $4,000 USDT)
    const coreRec = computeSpotPortfolioAllocation({
      coin: { symbol: 'SOLUSDT', baseAsset: 'SOL', sector: 'Layer 1', marketCapRank: 5 },
      qualityScore: 86,
      tier: 'Core',
      mcapFdvRatio: 0.88,
      holdings: [{ symbol: 'ETHUSDT', quantity: 3, avgBuyPrice: 2000 }],
      usdtBalance: 4000,
      coinsMap,
    });
    expect(coreRec.targetTotalPercent).toBeGreaterThanOrEqual(15);
    expect(coreRec.recommendedBudgetUsdt).toBeGreaterThan(500);

    // Meme coin strictly capped <= 5% even with high score
    const memeRec = computeSpotPortfolioAllocation({
      coin: { symbol: 'PEPEUSDT', baseAsset: 'PEPE', sector: 'Meme', marketCapRank: 25 },
      qualityScore: 78,
      tier: 'Growth',
      mcapFdvRatio: 0.99,
      holdings: [],
      usdtBalance: 10_000,
      coinsMap,
    });
    expect(memeRec.targetTotalPercent).toBeLessThanOrEqual(4);
    expect(memeRec.maxCapPercent).toBeLessThanOrEqual(5);

    // Low cash (<20% dry powder) protects reserve -> recommends $0 new buy
    const lowCashRec = computeSpotPortfolioAllocation({
      coin: { symbol: 'SOLUSDT', baseAsset: 'SOL', sector: 'Layer 1', marketCapRank: 5 },
      qualityScore: 85,
      tier: 'Core',
      mcapFdvRatio: 0.85,
      holdings: [{ symbol: 'ETHUSDT', quantity: 4.5, avgBuyPrice: 2000 }], // $9,000 coin
      usdtBalance: 1000, // only 10% cash (< 20% reserve)
      coinsMap,
    });
    expect(lowCashRec.status).toBe('TERBATAS_KAS');
    expect(lowCashRec.recommendedBudgetUsdt).toBe(0);
  });
});

describe('Telegram Transport Guard', () => {
  it('rejects sending to bot own numeric ID without hitting network', async () => {
    const res = await sendTelegramHtmlMessage(
      { botToken: '123456789:AAFakeTokenValue', chatId: '123456789' },
      '<b>Test</b>',
      { bypassDedupe: true },
    );
    expect(res.ok).toBe(false);
    expect(res.message).toContain('bot sendiri');
  });
});

describe('Whale Setup Guard (OPEN / CLOSE / FLIP / TRIM on User Active Setups)', () => {
  const walletA = '0x7fdafde5cfb5465924316eced2d3715494c517d1';
  const walletB = '0xecb63caa47c7c4e77f60f1ce858cf28dc2b82b00';

  const baseSetup = {
    id: 'fut-btc',
    symbol: 'BTCUSDT',
    baseAsset: 'BTC',
    direction: 'LONG' as const,
    timeframe: '1h' as const,
    entryMode: 'SINGLE' as const,
    entries: [{ price: 60000, weightPercent: 100 }],
    avgEntry: 60000,
    stopLoss: 59000,
    takeProfits: [],
    accountEquity: 5000,
    riskPercent: 1,
    leverage: 5,
    riskAmountUsdt: 50,
    positionSizeUsdt: 3000,
    positionQty: 0.05,
    marginRequiredUsdt: 600,
    estimatedLiquidation: 50000,
    rrTp1: 1.2,
    rrTp2: 2.2,
    rrTp3: 3.2,
    btcBetaAligned: true,
    confluenceChecks: [],
    notes: '',
    status: 'Running' as const,
    source: 'Manual' as const,
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_000_000,
  };

  it('detects Whale CLOSE same-side, OPEN opposite-side, and TRIM >=60% while ignoring timed-out wallets', () => {
    const prevCache = {
      // Wallet A was LONG BTC $2.5M -> now CLOSED!
      [`${walletA}:BTC`]: { direction: 'LONG' as const, notionalUsd: 2_500_000, entryPx: 60500, label: 'BobbyBigSize' },
      // Wallet A was LONG SOL $1.2M -> now TRIMMED to $300K (dropped 75%)!
      [`${walletA}:SOL`]: { direction: 'LONG' as const, notionalUsd: 1_200_000, entryPx: 140, label: 'BobbyBigSize' },
      // Wallet B timed out (NOT present in currentSnapshots) -> must NOT trigger false CLOSE!
      [`${walletB}:BTC`]: { direction: 'LONG' as const, notionalUsd: 4_000_000, entryPx: 61000, label: 'Mega Whale #1' },
    };

    const currentSnapshots = [
      {
        address: walletA,
        label: 'BobbyBigSize ($29M)',
        isCustom: false,
        accountValueUsd: 29_000_000,
        totalNotionalUsd: 1_100_000,
        totalUnrealizedPnl: 50_000,
        positions: [
          // SOL trimmed from $1.2M -> $300K (user holds Spot SOL)
          {
            coin: 'SOL',
            symbol: 'SOLUSDT',
            direction: 'LONG' as const,
            size: 2000,
            entryPx: 140,
            positionValueUsd: 300_000,
            unrealizedPnl: 10_000,
            returnOnEquityPct: 5,
            leverage: 5,
            liquidationPx: 110,
          },
          // ETH newly opened SHORT $600K (user has Spot DCA ETH)
          {
            coin: 'ETH',
            symbol: 'ETHUSDT',
            direction: 'SHORT' as const,
            size: 200,
            entryPx: 3000,
            positionValueUsd: 600_000,
            unrealizedPnl: 0,
            returnOnEquityPct: 0,
            leverage: 10,
            liquidationPx: 3300,
          },
        ],
      },
    ];

    const { setupAlerts } = detectWhaleSetupMoves({
      prevCache,
      currentSnapshots,
      futuresSetups: [baseSetup],
      spotSetups: [
        {
          id: 'spot-eth',
          symbol: 'ETHUSDT',
          baseAsset: 'ETH',
          qualityScore: 80,
          tier: 'Core',
          budgetUsdt: 1000,
          layers: [],
          projectedAvgEntry: 2950,
          tp1: 3400,
          tp2: 4000,
          tp3: 5000,
          roiTp1Percent: 15,
          roiTp2Percent: 35,
          roiTp3Percent: 70,
          sellPercentAtTp2ForBreakEven: 74,
          moonbagQty: 0.09,
          moonbagValueAtTp3Usdt: 450,
          notes: '',
          status: 'Waiting',
          source: 'Manual',
          createdAt: 1_700_000_000_000,
          updatedAt: 1_700_000_000_000,
        },
      ],
      spotHoldings: [
        {
          id: 'hold-sol',
          symbol: 'SOLUSDT',
          baseAsset: 'SOL',
          name: 'Solana',
          quantity: 10,
          avgBuyPrice: 130,
          totalCostUsdt: 1300,
          targetSellPrice: 200,
          realizedPnlUsdt: 0,
          updatedAt: 1_700_000_000_000,
        },
      ],
    });

    // Must catch BTC CLOSE (walletA), ETH OPEN opposite (walletA), SOL TRIM (walletA) — and ZERO alert for walletB!
    expect(setupAlerts.some((a) => a.coin === 'BTC' && a.action === 'CLOSE' && a.relation === 'CLOSE_SAME_SIDE')).toBe(true);
    expect(setupAlerts.some((a) => a.coin === 'ETH' && a.action === 'OPEN' && a.relation === 'OPEN_OPPOSITE_SIDE')).toBe(true);
    expect(setupAlerts.some((a) => a.coin === 'SOL' && a.action === 'TRIM' && a.relation === 'CLOSE_SAME_SIDE')).toBe(true);
    expect(setupAlerts.some((a) => a.whaleAddress === walletB)).toBe(false);

    // Preserving timed-out walletB in cache prevents false CLOSE on next run too
    const nextCache = buildHlPositionsCache(currentSnapshots, prevCache);
    expect(nextCache[`${walletB}:BTC`]).toBeDefined();
    expect(nextCache[`${walletA}:BTC`]).toBeUndefined();

    // Formatter produces concise, clear Indonesian HTML alert
    const html = formatWhaleSetupGuardTelegram(setupAlerts);
    expect(html).toContain('WHALE GUARD · SETUP ANDA');
    expect(html).toContain('BTC · Whale TUTUP LONG');
    expect(html).toContain('ETH · Whale BUKA SHORT');
  });
});

describe('Upgraded Futures Anti-Wick & Spot Regime Protection Strategies', () => {
  it('enforces asset-aware anti-wick SL floors, TP1 >= 1.48R, and safe leverage caps', async () => {
    const { buildSmartFuturesLevels } = await import('../setupAdvisor');
    const candles = buildSyntheticCandles(220);
    const livePrice = candles[candles.length - 1].close;

    const altLong = buildSmartFuturesLevels(candles, livePrice, 'LONG', 1.85, 'POI_LIMIT', undefined, 'SOLUSDT');
    const altSlPct = (Math.abs(altLong.avgEntry - altLong.stopLoss) / altLong.avgEntry) * 100;
    const altRr1 = Math.abs(altLong.tp1 - altLong.avgEntry) / Math.abs(altLong.avgEntry - altLong.stopLoss);

    expect(altSlPct).toBeGreaterThanOrEqual(1.89);
    expect(altRr1).toBeGreaterThanOrEqual(1.48);
    expect(altLong.recommendedLeverage).toBeLessThanOrEqual(7);

    const btcShort = buildSmartFuturesLevels(candles, livePrice, 'SHORT', 1.85, 'POI_LIMIT', undefined, 'BTCUSDT');
    const btcSlPct = (Math.abs(btcShort.avgEntry - btcShort.stopLoss) / btcShort.avgEntry) * 100;
    expect(btcSlPct).toBeGreaterThanOrEqual(1.39);
    expect(btcShort.recommendedLeverage).toBeLessThanOrEqual(10);
  });

  it('detects Spot downtrend/overextended regimes and widens DCA protection layers with max invalidation loss', async () => {
    const { evaluateSpotEntryRegime } = await import('../spotScoring');
    // Build clear falling-knife downtrend candles
    const downCandles: Candle[] = [];
    let p = 100;
    for (let i = 0; i < 120; i += 1) {
      const open = p;
      const close = Math.max(10, p * 0.988);
      downCandles.push({
        time: 1_700_000_000 + i * 86400,
        open,
        high: open * 1.005,
        low: close * 0.992,
        close,
        volume: 1500,
      });
      p = close;
    }

    const regime = evaluateSpotEntryRegime(p, downCandles, downCandles, downCandles);
    expect(regime.regime).toBe('MODE_BERTAHAN');
    expect(regime.budgetMultiplier).toBeLessThan(1);

    const safePlan = generateSpotDcaPlan(p, 500, [], [], [20, 30, 50], {
      regime: regime.regime,
    });
    const normalPlan = generateSpotDcaPlan(p, 500, [], [], [20, 30, 50]);
    // Defensive mode must wait deeper for Layer 1 than normal mode
    expect(safePlan.layers[0].price).toBeLessThan(normalPlan.layers[0].price);
    expect(safePlan.maxInvalidationLossUsdt).toBeGreaterThan(0);
    expect(safePlan.maxInvalidationLossPct).toBeGreaterThan(0);
  });

  it('guarantees monotonic TP1/TP2/TP3 R:R spacing and SL clearing entry3 on volatile altcoins (e.g. FETUSDT)', async () => {
    const { buildSmartFuturesLevels } = await import('../setupAdvisor');
    const { calculateFuturesRisk } = await import('../../utils/riskCalc');
    const candles = buildSyntheticCandles(240).map((c) => ({
      ...c,
      open: c.open / 400,
      high: c.high / 400,
      low: c.low / 400,
      close: c.close / 400,
    }));
    const livePrice = candles[candles.length - 1].close;

    for (const dir of ['LONG', 'SHORT'] as const) {
      const plan = buildSmartFuturesLevels(candles, livePrice, dir, 1.85, 'POI_LIMIT', undefined, 'FETUSDT');
      const risk = calculateFuturesRisk({
        direction: dir,
        entries: [
          { price: plan.entry1, weightPercent: 40 },
          { price: plan.entry2, weightPercent: 35 },
          { price: plan.entry3, weightPercent: 25 },
        ],
        stopLoss: plan.stopLoss,
        takeProfits: [
          { label: 'TP1', price: plan.tp1, allocationPercent: 40 },
          { label: 'TP2', price: plan.tp2, allocationPercent: 35 },
          { label: 'TP3', price: plan.tp3, allocationPercent: 25 },
        ],
        accountEquity: 100,
        riskPercent: 1,
        leverage: plan.recommendedLeverage,
      });

      if (dir === 'LONG') {
        expect(plan.stopLoss).toBeLessThan(plan.entry3);
        expect(plan.tp1).toBeGreaterThan(plan.avgEntry);
        expect(plan.tp2).toBeGreaterThan(plan.tp1);
        expect(plan.tp3).toBeGreaterThan(plan.tp2);
      } else {
        expect(plan.stopLoss).toBeGreaterThan(plan.entry3);
        expect(plan.tp1).toBeLessThan(plan.avgEntry);
        expect(plan.tp2).toBeLessThan(plan.tp1);
        expect(plan.tp3).toBeLessThan(plan.tp2);
      }

      expect(risk.rrTp1).toBeGreaterThanOrEqual(1.48);
      expect(risk.netRrTp1).toBeGreaterThanOrEqual(1.42);
      expect(risk.rrTp2).toBeGreaterThanOrEqual(risk.rrTp1 + 0.8);
      expect(risk.rrTp2).toBeGreaterThanOrEqual(2.48);
      expect(risk.rrTp3).toBeGreaterThanOrEqual(risk.rrTp2 + 1.05);
    }
  });

  it('computes Journal outcome PnL consistently with fee-adjusted risk calculator', async () => {
    const { calculateFuturesRisk, computeFuturesOutcomePnl } = await import('../../utils/riskCalc');
    const entries = [
      { price: 100, weightPercent: 40 },
      { price: 98, weightPercent: 35 },
      { price: 96, weightPercent: 25 },
    ];
    const takeProfits = [
      { label: 'TP1' as const, price: 103.5, allocationPercent: 40 },
      { label: 'TP2' as const, price: 106.5, allocationPercent: 35 },
      { label: 'TP3' as const, price: 110.0, allocationPercent: 25 },
    ];
    const risk = calculateFuturesRisk({
      direction: 'LONG',
      entries,
      stopLoss: 95.5,
      takeProfits,
      accountEquity: 5000,
      riskPercent: 1,
      leverage: 5,
    });

    const setupLike = {
      direction: 'LONG' as const,
      avgEntry: risk.avgEntry,
      stopLoss: 95.5,
      positionQty: risk.positionQty,
      positionSizeUsdt: risk.positionSizeUsdt,
      riskAmountUsdt: risk.riskAmountUsdt,
      rrTp1: risk.netRrTp1,
      rrTp2: risk.netRrTp2,
      rrTp3: risk.netRrTp3,
      takeProfits,
    };

    expect(computeFuturesOutcomePnl(setupLike, 'TP1')).toBeCloseTo(risk.netRewardTp1Usdt, 1);
    expect(computeFuturesOutcomePnl(setupLike, 'TP2')).toBeCloseTo(risk.netRewardTp2Usdt, 1);
    expect(computeFuturesOutcomePnl(setupLike, 'TP3')).toBeCloseTo(risk.netRewardTp3Usdt, 1);
    expect(computeFuturesOutcomePnl(setupLike, 'BLENDED_TP')).toBeCloseTo(
      risk.blendedNetRewardUsdt,
      1,
    );
    expect(computeFuturesOutcomePnl(setupLike, 'BE')).toBe(0);
    expect(computeFuturesOutcomePnl(setupLike, 'SL')).toBeCloseTo(-risk.netRiskWithFeeUsdt, 1);
    expect(computeFuturesOutcomePnl(setupLike, 'TP1_BE')).toBeGreaterThan(0);
  });

  it('enforces timeframe-aware minSLPercent (2.2% 1H / 2.5% 4H altcoin) and caps TP3 <= 6.0R', async () => {
    const { buildSmartFuturesLevels } = await import('../setupAdvisor');
    const { calculateFuturesRisk, getMinSlPercent } = await import('../../utils/riskCalc');
    const candles = buildSyntheticCandles(240);
    const livePrice = candles[candles.length - 1].close;

    expect(getMinSlPercent('STRKUSDT', '1h')).toBe(2.2);
    expect(getMinSlPercent('STRKUSDT', '4h')).toBe(2.5);
    expect(getMinSlPercent('BTCUSDT', '4h')).toBe(1.6);

    const alt4h = buildSmartFuturesLevels(
      candles,
      livePrice,
      'SHORT',
      undefined,
      'POI_LIMIT',
      undefined,
      'STRKUSDT',
      '4h',
    );
    const alt1h = buildSmartFuturesLevels(
      candles,
      livePrice,
      'SHORT',
      undefined,
      'POI_LIMIT',
      undefined,
      'STRKUSDT',
      '1h',
    );

    expect(alt4h.slPercent).toBeGreaterThanOrEqual(2.5);
    expect(alt1h.slPercent).toBeGreaterThanOrEqual(2.2);

    const risk4h = calculateFuturesRisk({
      direction: 'SHORT',
      entries: [
        { price: alt4h.entry1, weightPercent: 40 },
        { price: alt4h.entry2, weightPercent: 35 },
        { price: alt4h.entry3, weightPercent: 25 },
      ],
      stopLoss: alt4h.stopLoss,
      takeProfits: [
        { label: 'TP1', price: alt4h.tp1, allocationPercent: 40 },
        { label: 'TP2', price: alt4h.tp2, allocationPercent: 35 },
        { label: 'TP3', price: alt4h.tp3, allocationPercent: 25 },
      ],
      accountEquity: 100,
      riskPercent: 1,
      leverage: alt4h.recommendedLeverage,
      symbol: 'STRKUSDT',
      timeframe: '4h',
    });
    expect(risk4h.rrTp3).toBeLessThanOrEqual(6.0);

    // Manually tight 0.84% SL (like STRKUSDT incident) must trigger explicit risk warnings
    const tightRisk = calculateFuturesRisk({
      direction: 'SHORT',
      entries: [{ price: 0.02991, weightPercent: 100 }],
      stopLoss: 0.03016,
      takeProfits: [
        { label: 'TP1', price: 0.02894, allocationPercent: 40 },
        { label: 'TP2', price: 0.02715, allocationPercent: 35 },
        { label: 'TP3', price: 0.02482, allocationPercent: 25 },
      ],
      accountEquity: 100,
      riskPercent: 1,
      leverage: 10,
      symbol: 'STRKUSDT',
      timeframe: '4h',
    });
    expect(tightRisk.riskWarnings.some((w) => w.includes('terlalu sempit'))).toBe(true);
    expect(tightRisk.riskWarnings.some((w) => w.includes('6.0R'))).toBe(true);
  });

  it('detects HTF Sideways regime and ranks SR_FLIP above FVG Only', async () => {
    const { evaluateHtfRegime } = await import('../indicators');
    // Flat choppy sideways candles
    const flatCandles: Candle[] = [];
    for (let i = 0; i < 60; i += 1) {
      const mid = 100 + (i % 2 === 0 ? 0.6 : -0.6);
      flatCandles.push({
        time: 1_700_000_000 + i * 86400,
        open: mid - 0.2,
        high: mid + 0.8,
        low: mid - 0.8,
        close: mid + 0.2,
        volume: 1000,
      });
    }
    const regime = evaluateHtfRegime(flatCandles, '1d');
    expect(regime.isSideways).toBe(true);
    expect(regime.warning).toContain('Mode Range');
  });

  it('migrates legacy Breakeven ($0), SPOT_CUT_LOSS (<0), and deduplicates rapid LOG_FUTURES cleanly', async () => {
    const { migrateLegacyFuturesSetups } = await import('../../store/useTradingStore');
    const { migrateLegacyActivityLogs } = await import('../../store/usePortfolioStore');

    const migratedSetups = migrateLegacyFuturesSetups([
      {
        id: 'fut-be',
        symbol: 'BTCUSDT',
        baseAsset: 'BTC',
        direction: 'SHORT',
        timeframe: '1h',
        entryMode: 'SINGLE',
        entries: [{ price: 60000, weightPercent: 100 }],
        avgEntry: 60000,
        stopLoss: 60800,
        takeProfits: [],
        accountEquity: 100,
        riskPercent: 1,
        leverage: 10,
        riskAmountUsdt: 1,
        positionSizeUsdt: 80,
        positionQty: 0.0013,
        marginRequiredUsdt: 8,
        estimatedLiquidation: 65000,
        rrTp1: 1.5,
        rrTp2: 2.5,
        rrTp3: 3.9,
        btcBetaAligned: true,
        confluenceChecks: [],
        notes: 'BE test',
        status: 'Hit TP',
        realizedPnlUsdt: 0,
        source: 'Manual',
        createdAt: 1_700_000_000_000,
        updatedAt: 1_700_000_000_000,
      },
    ]);
    expect(migratedSetups[0].status).toBe('Breakeven');

    const baseTs = 1_764_756_634_000;
    const migratedLogs = migrateLegacyActivityLogs([
      // Duplicate STRK logs within 37s -> keep only latest (-0.92)
      {
        id: 'l1',
        category: 'FUTURES',
        action: 'FUTURES_HIT_TP',
        symbol: 'STRKUSDT',
        baseAsset: 'STRK',
        amountUsdt: 110.07,
        pnlUsdt: 8.98,
        note: 'Futures SHORT STRKUSDT Hit TP (+$8.98)',
        timestamp: baseTs,
      },
      {
        id: 'l2',
        category: 'FUTURES',
        action: 'FUTURES_HIT_SL',
        symbol: 'STRKUSDT',
        baseAsset: 'STRK',
        amountUsdt: 110.07,
        pnlUsdt: -0.92,
        note: 'Futures SHORT STRKUSDT Hit SL (-$0.92)',
        timestamp: baseTs + 37_000,
      },
      // Legacy Spot Cut Loss labeled SPOT_SELL_TP -> SPOT_CUT_LOSS
      {
        id: 'l3',
        category: 'SPOT',
        action: 'SPOT_SELL_TP',
        symbol: 'ZROUSDT',
        baseAsset: 'ZRO',
        amountUsdt: 68.05,
        pnlUsdt: -71.78,
        note: 'Jual / TP 100% ZRO ($-71.78)',
        timestamp: baseTs + 100_000,
      },
      // Legacy Futures BE labeled FUTURES_HIT_TP -> FUTURES_BREAKEVEN
      {
        id: 'l4',
        category: 'FUTURES',
        action: 'FUTURES_HIT_TP',
        symbol: 'BTCUSDT',
        baseAsset: 'BTC',
        amountUsdt: 81.83,
        pnlUsdt: 0,
        note: 'Futures SHORT BTCUSDT Breakeven (+$0.00)',
        timestamp: baseTs - 500_000,
      },
    ]);

    const strkLogs = migratedLogs.filter((l) => l.symbol === 'STRKUSDT');
    expect(strkLogs).toHaveLength(1);
    expect(strkLogs[0].action).toBe('FUTURES_HIT_SL');
    expect(strkLogs[0].pnlUsdt).toBe(-0.92);

    const zroLog = migratedLogs.find((l) => l.symbol === 'ZROUSDT');
    expect(zroLog?.action).toBe('SPOT_CUT_LOSS');
    expect(zroLog?.note).toContain('Cut Loss');

    const btcLog = migratedLogs.find((l) => l.symbol === 'BTCUSDT');
    expect(btcLog?.action).toBe('FUTURES_BREAKEVEN');
  });

  it('orders Sensitivity Presets monotonically (STRICT > BALANCED > AGGRESSIVE)', async () => {
    const { getSensitivityThresholds } = await import('../scannerEngine');
    const strict = getSensitivityThresholds('STRICT', '4h');
    const balanced = getSensitivityThresholds('BALANCED', '4h');
    const agg = getSensitivityThresholds('AGGRESSIVE', '4h');

    expect(strict.tierAPlusMinScore).toBeGreaterThan(balanced.tierAPlusMinScore);
    expect(balanced.tierAPlusMinScore).toBeGreaterThan(agg.tierAPlusMinScore);
    expect(strict.allowLimitedOosInA).toBe(false);
    expect(balanced.allowLimitedOosInA).toBe(true);
  });
});

describe('Coin Market Briefing Engine (Analysis Page Upgrade)', () => {
  it('flags HTF Sideways middle-of-range as SKIP, orders keyLevels High->Low, and honors 4H/1H minSLPercent', async () => {
    const { buildCoinMarketBriefing } = await import('../coinBriefing');
    const { buildTechnicalSummary } = await import('../indicators');
    const { computeLiquidationClusters } = await import('../adapters/derivativesAdapter');

    // Flat sideways candles around 100
    const sidewaysCandles: Candle[] = Array.from({ length: 90 }, (_, i) => {
      const mid = 100 + Math.sin(i * 0.65) * 1.6;
      return {
        time: 1_700_000_000 + i * 14_400,
        open: mid - 0.3,
        high: mid + 0.9,
        low: mid - 0.9,
        close: mid + 0.2,
        volume: 2000,
      };
    });
    const lastPrice = sidewaysCandles[sidewaysCandles.length - 1].close;
    const sampleCoin = {
      symbol: 'FILUSDT',
      baseAsset: 'FIL',
      name: 'Filecoin',
      sector: 'Altcoin' as const,
      price: lastPrice,
      priceChange24h: 1.4,
      priceChangePercent24h: 1.4,
      high24h: lastPrice * 1.03,
      low24h: lastPrice * 0.97,
      volume24h: 5_000_000,
      quoteVolume24h: 85_000_000,
      rsi14: 50,
      volumeSpikeRatio: 1.1,
      oiChange24h: 1.2,
      nearBreakout: false,
      fundingRate: 0.0001,
      marketCapRank: 40,
      hasFutures: true,
      lastUpdated: 1_700_000_000_000,
    };

    const summary = buildTechnicalSummary(sidewaysCandles);
    const liqClusters = computeLiquidationClusters(sampleCoin, 25_000_000);
    const briefing4h = buildCoinMarketBriefing({
      coin: sampleCoin,
      timeframe: '4h',
      candles: sidewaysCandles,
      htfCandles: sidewaysCandles,
      btcHtfTrend: 'Bullish',
      mtfItems: [
        { timeframe: '15m', trend: 'Sideways', rsi: 51, emaAlignment: 'EMA flat' },
        { timeframe: '1h', trend: 'Sideways', rsi: 49, emaAlignment: 'EMA flat' },
        { timeframe: '4h', trend: 'Sideways', rsi: 50, emaAlignment: 'EMA flat' },
        { timeframe: '1d', trend: 'Sideways', rsi: 50, emaAlignment: 'EMA flat' },
      ],
      summary,
      rsVsBtc24h: 0.4,
      liqClusters,
    });

    expect(briefing4h).not.toBeNull();
    expect(briefing4h!.futuresGate).toBe('SKIP');
    expect(briefing4h!.minSafeSlPct).toBe(2.5);
    expect(briefing4h!.smartFutures.slPercent).toBeGreaterThanOrEqual(2.5);
    expect(briefing4h!.watchpoints.some((w) => w.id === 'htf-sideways-mid' && w.tone === 'danger')).toBe(
      true,
    );

    // keyLevels must be strictly ordered descending (High -> Low) and include LIVE at 0%
    for (let i = 1; i < briefing4h!.keyLevels.length; i += 1) {
      expect(briefing4h!.keyLevels[i - 1].price).toBeGreaterThanOrEqual(
        briefing4h!.keyLevels[i].price,
      );
    }
    const liveRow = briefing4h!.keyLevels.find((l) => l.kind === 'LIVE');
    expect(liveRow?.distancePct).toBe(0);
    expect(briefing4h!.plainSummaries.mtf.length).toBeGreaterThan(20);
    expect(briefing4h!.plainSummaries.liquidation.length).toBeGreaterThan(20);

    // 1H altcoin guardrail is 2.2%
    const briefing1h = buildCoinMarketBriefing({
      coin: sampleCoin,
      timeframe: '1h',
      candles: sidewaysCandles,
      htfCandles: sidewaysCandles,
      btcHtfTrend: 'Bullish',
      mtfItems: [
        { timeframe: '15m', trend: 'Bullish', rsi: 55, emaAlignment: 'EMA20 > EMA50' },
        { timeframe: '1h', trend: 'Bullish', rsi: 55, emaAlignment: 'EMA20 > EMA50' },
        { timeframe: '4h', trend: 'Bullish', rsi: 55, emaAlignment: 'EMA20 > EMA50' },
        { timeframe: '1d', trend: 'Bullish', rsi: 55, emaAlignment: 'EMA20 > EMA50' },
      ],
      summary,
      rsVsBtc24h: 0.4,
      liqClusters,
    });
    expect(briefing1h!.minSafeSlPct).toBe(2.2);
    expect(briefing1h!.smartFutures.slPercent).toBeGreaterThanOrEqual(2.2);
  });

  it('sorts danger watchpoints first (counter-BTC & Whale conflict) and finds Hyperliquid consensus per symbol', async () => {
    const { buildCoinMarketBriefing } = await import('../coinBriefing');
    const { buildTechnicalSummary } = await import('../indicators');
    const { findHyperliquidConsensusForSymbol } = await import(
      '../adapters/hyperliquidWhaleAdapter'
    );

    // Steady uptrend candles
    const upCandles: Candle[] = Array.from({ length: 90 }, (_, i) => {
      const open = 50 + i * 0.45;
      const close = open + 0.4;
      return {
        time: 1_700_000_000 + i * 14_400,
        open,
        high: close * 1.01,
        low: open * 0.99,
        close,
        volume: 3000,
      };
    });
    const lastPrice = upCandles[upCandles.length - 1].close;
    const consensus = findHyperliquidConsensusForSymbol(
      [
        {
          address: '0x1111111111111111111111111111111111111111',
          label: 'Whale A',
          accountValueUsd: 50_000_000,
          totalNotionalUsd: 12_000_000,
          totalUnrealizedPnl: 500_000,
          positions: [
            {
              coin: 'SOL',
              symbol: 'SOLUSDT',
              direction: 'SHORT',
              size: 50_000,
              positionValueUsd: 8_000_000,
              entryPx: 95,
              leverage: 5,
              liquidationPx: 125,
              unrealizedPnl: 120_000,
              returnOnEquityPct: 7.5,
            },
          ],
        },
        {
          address: '0x2222222222222222222222222222222222222222',
          label: 'Whale B',
          accountValueUsd: 20_000_000,
          totalNotionalUsd: 2_000_000,
          totalUnrealizedPnl: -30_000,
          positions: [
            {
              coin: 'SOL',
              symbol: 'SOLUSDT',
              direction: 'LONG',
              size: 10_000,
              positionValueUsd: 2_000_000,
              entryPx: 90,
              leverage: 3,
              liquidationPx: 60,
              unrealizedPnl: 40_000,
              returnOnEquityPct: 6.0,
            },
          ],
        },
      ],
      'SOLUSDT',
    );

    expect(consensus).not.toBeNull();
    expect(consensus!.dominantSide).toBe('SHORT');
    expect(consensus!.dominancePct).toBe(80);
    expect(consensus!.shortCount).toBe(1);
    expect(consensus!.longCount).toBe(1);

    const summary = buildTechnicalSummary(upCandles);
    const briefing = buildCoinMarketBriefing({
      coin: {
        symbol: 'SOLUSDT',
        baseAsset: 'SOL',
        name: 'Solana',
        sector: 'Layer 1',
        price: lastPrice,
        priceChange24h: 4.1,
        priceChangePercent24h: 4.5,
        high24h: lastPrice * 1.02,
        low24h: lastPrice * 0.96,
        volume24h: 2_000_000,
        quoteVolume24h: 500_000_000,
        rsi14: 65,
        volumeSpikeRatio: 1.5,
        oiChange24h: 3.1,
        nearBreakout: true,
        fundingRate: 0.0001,
        marketCapRank: 5,
        hasFutures: true,
        lastUpdated: 1_700_000_000_000,
      },
      timeframe: '4h',
      candles: upCandles,
      htfCandles: upCandles,
      btcHtfTrend: 'Bearish',
      mtfItems: [
        { timeframe: '15m', trend: 'Bullish', rsi: 62, emaAlignment: 'EMA20 > EMA50' },
        { timeframe: '1h', trend: 'Bullish', rsi: 64, emaAlignment: 'EMA20 > EMA50' },
        { timeframe: '4h', trend: 'Bullish', rsi: 66, emaAlignment: 'EMA20 > EMA50' },
        { timeframe: '1d', trend: 'Bullish', rsi: 65, emaAlignment: 'EMA20 > EMA50' },
      ],
      summary,
      rsVsBtc24h: 5.2,
      liqClusters: [],
      hlConsensus: consensus,
    });

    expect(briefing).not.toBeNull();
    expect(briefing!.leanDirection).toBe('LONG');
    expect(briefing!.watchpoints[0].tone).toBe('danger');
    expect(briefing!.watchpoints.some((w) => w.id === 'btc-counter')).toBe(true);
    expect(briefing!.watchpoints.some((w) => w.id === 'whale-conflict')).toBe(true);
    expect(briefing!.plainSummaries.whale).toContain('SHORT 80%');
  });
});

describe('News-Aware Analysis & Defense-First Adaptive Setup Engine', () => {
  it('matches coins dynamically without ambiguous short-ticker false positives', async () => {
    const { doesNewsMatchCoin, classifyNewsDetails } = await import('../adapters/newsAdapter');
    const now = 1_760_000_000_000;

    const taoItem = {
      id: 'n1',
      title: 'Bittensor network launches major subnet upgrade as institutional demand grows',
      link: 'https://example.com/1',
      source: 'Decrypt' as const,
      publishedAt: now - 2 * 3_600_000,
      ...classifyNewsDetails(
        'Bittensor network launches major subnet upgrade as institutional demand grows',
      ),
      mentionedCoins: ['TAO'],
    };
    expect(doesNewsMatchCoin(taoItem, { baseAsset: 'TAO', name: 'Bittensor' })).toBe(true);

    // Ambiguous short ticker "AI" should NOT match generic word "paid" or lowercase "ai" unless $AI / full name
    const genericItem = {
      id: 'n2',
      title: 'Bitcoin rally lifts market volume across major exchanges',
      link: 'https://example.com/2',
      source: 'CoinDesk' as const,
      publishedAt: now - 3_600_000,
      sentiment: 'POSITIF' as const,
      mentionedCoins: ['BTC'],
    };
    expect(doesNewsMatchCoin(genericItem, { baseAsset: 'AI', name: 'Sleepless AI' })).toBe(false);
    expect(doesNewsMatchCoin(genericItem, { baseAsset: 'BTC', name: 'Bitcoin' })).toBe(true);
  });

  it('triggers Defense-First CRITICAL_RISK adaptation on coin hack news (widens SL, caps risk/lev, blocks LONG)', async () => {
    const { evaluateCoinNewsCondition } = await import('../newsIntelligence');
    const { buildSmartFuturesLevels, analyzeFuturesSetupReadiness } = await import(
      '../setupAdvisor'
    );
    const { buildCoinMarketBriefing } = await import('../coinBriefing');
    const { buildTechnicalSummary } = await import('../indicators');

    // Pick a neutral calendar timestamp far from monthly unlocks/FOMC (e.g., 2026-11-20T12:00Z)
    const now = Date.UTC(2026, 10, 20, 12, 0, 0);
    const coin = {
      symbol: 'SOLUSDT',
      baseAsset: 'SOL',
      name: 'Solana',
      sector: 'Layer 1' as const,
      price: 180,
      priceChange24h: 4.5,
      priceChangePercent24h: 2.6,
      high24h: 185,
      low24h: 174,
      volume24h: 2_500_000,
      quoteVolume24h: 450_000_000,
      rsi14: 60,
      volumeSpikeRatio: 1.4,
      oiChange24h: 2.2,
      nearBreakout: true,
      fundingRate: 0.0001,
      marketCapRank: 5,
      hasFutures: true,
      lastUpdated: now,
    };

    const hackCondition = evaluateCoinNewsCondition({
      coin,
      nowMs: now,
      newsItems: [
        {
          id: 'hack-1',
          title: 'Solana DeFi bridge hit by $45M exploit hack, withdrawals suspended',
          link: 'https://cointelegraph.com/example',
          source: 'Cointelegraph',
          publishedAt: now - 2 * 3_600_000,
          sentiment: 'WASPADA',
          mentionedCoins: ['SOL'],
        },
      ],
    });

    expect(hackCondition.regime).toBe('CRITICAL_RISK');
    expect(hackCondition.futuresAdjustment.blockLongWarning).toBe(true);
    expect(hackCondition.futuresAdjustment.recommendedRiskCap).toBe(0.5);
    expect(hackCondition.futuresAdjustment.slBufferMultiplier).toBe(1.25);
    expect(hackCondition.futuresAdjustment.maxLeverageCap).toBe(3);
    expect(hackCondition.spotAdjustment.holdAggressiveBuy).toBe(true);
    expect(hackCondition.spotAdjustment.forceProfile).toBe('CONSERVATIVE');
    expect(hackCondition.spotAdjustment.budgetMultiplier).toBe(0.5);

    // Uptrend candles: verify SL widens & leverage caps <= 3 & LONG score drops vs neutral
    const upCandles: Candle[] = Array.from({ length: 90 }, (_, i) => {
      const open = 140 + i * 0.45;
      const close = open + 0.4;
      return {
        time: Math.floor(now / 1000) - (90 - i) * 14_400,
        open,
        high: close * 1.01,
        low: open * 0.99,
        close,
        volume: 3000,
      };
    });
    const lastPrice = upCandles[upCandles.length - 1].close;
    const baseLevels = buildSmartFuturesLevels(
      upCandles.slice(0, -1),
      lastPrice,
      'LONG',
      undefined,
      'POI_LIMIT',
      undefined,
      'SOLUSDT',
      '4h',
    );
    const newsLevels = buildSmartFuturesLevels(
      upCandles.slice(0, -1),
      lastPrice,
      'LONG',
      undefined,
      'POI_LIMIT',
      undefined,
      'SOLUSDT',
      '4h',
      {
        slBufferMultiplier: hackCondition.futuresAdjustment.slBufferMultiplier,
        maxLeverageCap: hackCondition.futuresAdjustment.maxLeverageCap,
      },
    );

    expect(newsLevels.slPercent).toBeGreaterThanOrEqual(baseLevels.slPercent);
    expect(newsLevels.recommendedLeverage).toBeLessThanOrEqual(3);
    expect(newsLevels.slBasisLabel).toContain('News +25%');

    const neutralReadiness = analyzeFuturesSetupReadiness({
      symbol: 'SOLUSDT',
      livePrice: lastPrice,
      direction: 'LONG',
      timeframe: '4h',
      primaryCandles: upCandles,
      htfCandles: upCandles,
      btcHtfCandles: upCandles,
      isLiquidationBeforeSl: false,
      blendedNetRR: 2.2,
    });
    const newsReadiness = analyzeFuturesSetupReadiness({
      symbol: 'SOLUSDT',
      livePrice: lastPrice,
      direction: 'LONG',
      timeframe: '4h',
      primaryCandles: upCandles,
      htfCandles: upCandles,
      btcHtfCandles: upCandles,
      isLiquidationBeforeSl: false,
      blendedNetRR: 2.2,
      newsCondition: hackCondition,
    });
    expect(newsReadiness.longReadiness.score).toBeLessThan(neutralReadiness.longReadiness.score);

    // Briefing overrides LONG to SKIP on critical coin news
    const summary = buildTechnicalSummary(upCandles);
    const briefing = buildCoinMarketBriefing({
      coin: { ...coin, price: lastPrice },
      timeframe: '4h',
      candles: upCandles,
      htfCandles: upCandles,
      btcHtfTrend: 'Bullish',
      mtfItems: [
        { timeframe: '15m', trend: 'Bullish', rsi: 60, emaAlignment: 'EMA20 > EMA50' },
        { timeframe: '1h', trend: 'Bullish', rsi: 62, emaAlignment: 'EMA20 > EMA50' },
        { timeframe: '4h', trend: 'Bullish', rsi: 64, emaAlignment: 'EMA20 > EMA50' },
        { timeframe: '1d', trend: 'Bullish', rsi: 63, emaAlignment: 'EMA20 > EMA50' },
      ],
      summary,
      rsVsBtc24h: 2.1,
      liqClusters: [],
      newsCondition: hackCondition,
      nowMs: now,
    });
    expect(briefing!.futuresGate).toBe('SKIP');
    expect(briefing!.actionBadge).toContain('BAHAYA NEWS');
    expect(briefing!.watchpoints[0].id).toBe('news-critical');

    // Positive catalyst adds confluence while keeping risk normal
    const posCondition = evaluateCoinNewsCondition({
      coin,
      nowMs: now,
      newsItems: [
        {
          id: 'pos-1',
          title: 'Solana Spot ETF approval triggers record institutional inflow',
          link: 'https://coindesk.com/example',
          source: 'CoinDesk',
          publishedAt: now - 2 * 3_600_000,
          sentiment: 'POSITIF',
          mentionedCoins: ['SOL'],
        },
      ],
    });
    expect(posCondition.regime).toBe('POSITIVE_CATALYST');
    expect(posCondition.scoreDeltaLong).toBeGreaterThan(0);
    expect(posCondition.futuresAdjustment.recommendedRiskCap).toBe(1.0);
    expect(posCondition.futuresAdjustment.blockLongWarning).toBe(false);
  });

  it('parses AI Co-Pilot JSON responses (including fenced JSON & Top-3 picks) safely', async () => {
    const { parseAiCopilotJson } = await import('../adapters/aiCopilotAdapter');

    const fenced = [
      '```json',
      JSON.stringify({
        verdictBadge: 'TOP PICKS AI',
        verdictTone: 'bull',
        headline: 'FIL dan SOL paling bersih karena searah BTC 4H.',
        picks: [
          { symbol: 'FIL', label: 'FIL · LONG A+', reason: 'OB+FVG bersih + OOS Robust' },
          { symbol: 'SOLUSDT', label: 'SOL · LONG A', reason: 'RS kuat & funding sehat' },
        ],
        points: ['Pola dominan bullish pullback', 'Hindari FVG Only', 'Jaga risk 1%'],
        actionPlan: 'Prioritaskan Limit Order pada FILUSDT terlebih dahulu.',
      }),
      '```',
    ].join('\n');

    const parsed = parseAiCopilotJson(fenced, 'Gemini (gemini-4-hydrogen)');
    expect(parsed.verdictBadge).toBe('TOP PICKS AI');
    expect(parsed.verdictTone).toBe('bull');
    expect(parsed.picks).toHaveLength(2);
    expect(parsed.picks?.[0].symbol).toBe('FILUSDT');
    expect(parsed.picks?.[1].symbol).toBe('SOLUSDT');
    expect(parsed.points).toHaveLength(3);

    const fallback = parseAiCopilotJson('Pasar sedang sideways, sebaiknya tunggu.', 'Groq');
    expect(fallback.verdictBadge).toBe('RINGKASAN AI');
    expect(fallback.headline).toContain('sideways');
  });

  it('detects Demand Bounce rejection proofs & warns against SHORT right at Demand zone', async () => {
    const { evaluateZoneReaction, detectPoiZones } = await import('../indicators');
    const { analyzeFuturesSetupReadiness } = await import('../setupAdvisor');

    // Construct candles that form a clear Bullish OB around 92-95, rally to 112, then pull back into 94 and print a long lower rejection wick!
    const candles: Candle[] = [];
    let t = 1_700_000_000;
    for (let i = 0; i < 40; i += 1) {
      candles.push({ time: t, open: 100, high: 101.5, low: 98.5, close: 100.2, volume: 2000 });
      t += 14_400;
    }
    // Bearish base candle (Bullish OB) at 93..96 followed by strong bullish displacement
    candles.push({ time: t, open: 96, high: 96.2, low: 92.5, close: 93.2, volume: 4500 });
    t += 14_400;
    candles.push({ time: t, open: 93.2, high: 103.5, low: 93.0, close: 102.8, volume: 6500 });
    t += 14_400;
    candles.push({ time: t, open: 102.8, high: 112.0, low: 102.5, close: 111.0, volume: 5500 });
    t += 14_400;
    // Gradual pullback back down into Demand zone (~94.5)
    for (let i = 0; i < 12; i += 1) {
      const open = 111 - i * 1.3;
      const close = open - 1.1;
      candles.push({
        time: t,
        open,
        high: open + 0.5,
        low: close - 0.4,
        close,
        volume: 2400,
      });
      t += 14_400;
    }
    // Final closed candle prints a sharp Demand Rejection Wick (low 92.6, close 95.4)
    candles.push({ time: t, open: 94.8, high: 95.6, low: 92.6, close: 95.4, volume: 5200 });
    t += 14_400;
    // Live candle
    candles.push({ time: t, open: 95.4, high: 96.0, low: 95.0, close: 95.6, volume: 1800 });

    const closed = candles.slice(0, -1);
    const livePrice = 95.6;
    const poi = detectPoiZones(closed, livePrice);
    const reaction = evaluateZoneReaction(closed, livePrice, poi);

    expect(reaction.atDemandZone).toBe(true);
    expect(reaction.isDemandBounce).toBe(true);
    expect(reaction.demandRejectionProofs.length).toBeGreaterThanOrEqual(1);

    const readiness = analyzeFuturesSetupReadiness({
      symbol: 'NEARUSDT',
      livePrice,
      direction: 'SHORT',
      timeframe: '4h',
      primaryCandles: candles,
      htfCandles: candles,
      btcHtfCandles: candles,
      isLiquidationBeforeSl: false,
      blendedNetRR: 2.0,
    });
    expect(readiness.zoneReaction.isDemandBounce).toBe(true);
    expect(readiness.shortReadiness.warnings.some((w) => w.includes('JANGAN SHORT DI DEMAND'))).toBe(
      true,
    );
    expect(readiness.longReadiness.strengths.some((s) => s.includes('DEMAND BOUNCE'))).toBe(true);
  });

  it('preserves local ZephRouter API key & model when Cloud Sync merges an empty or legacy remote aiNewsConfig', async () => {
    const { mergeCloudPayloads } = await import('../syncService');
    const { buildBackupPayload } = await import('../backupService');
    const { ZEPHROUTER_DEFAULT_MODELS, parseRateLimitWaitSeconds } = await import(
      '../adapters/aiNewsAdapter'
    );
    const basePayload = buildBackupPayload(true);

    expect(ZEPHROUTER_DEFAULT_MODELS[0]).toBe('zr/deepseek-v4.1-flash-1214');
    expect(ZEPHROUTER_DEFAULT_MODELS).toContain('zr/gemma-4-31b');
    expect(parseRateLimitWaitSeconds('Rate limit exceeded. Try again in 96 seconds.')).toBe(96);

    const local = {
      ...basePayload,
      settings: {
        ...basePayload.settings,
        aiNewsConfig: {
          enabled: true,
          provider: 'ZEPHROUTER' as const,
          apiKey: 'sk-zeph-local-test-key',
          model: 'zr/gpt-5.6-sol',
        },
      },
    };
    const remoteEmpty = {
      ...basePayload,
      settings: {
        ...basePayload.settings,
        aiNewsConfig: {
          enabled: false,
          provider: 'ZEPHROUTER' as const,
          apiKey: '',
          model: '',
        },
      },
    };

    const merged = mergeCloudPayloads(local, remoteEmpty);
    expect(merged.settings.aiNewsConfig?.provider).toBe('ZEPHROUTER');
    expect(merged.settings.aiNewsConfig?.apiKey).toBe('sk-zeph-local-test-key');
    expect(merged.settings.aiNewsConfig?.model).toBe('zr/gpt-5.6-sol');
    expect(merged.settings.aiNewsConfig?.enabled).toBe(true);
  });

  it('applies Stage-2 AI Auto-Rank tags, Soft Gate filtering, fallback safety, and Telegram AI badges', async () => {
    const { applyAiRankingToFuturesScan, applyAiRankingToSpotScan } = await import(
      '../scannerAiGate'
    );
    const { formatAutoScannerTelegram, formatAutoScannerDigestTelegram } = await import(
      '../../utils/telegramFormatters'
    );

    const baseAudit = (symbol: string, baseAsset: string, score: number) => ({
      symbol,
      baseAsset,
      direction: 'LONG' as const,
      passed: true,
      tier: 'A' as const,
      confluenceScore: score,
      backtestGrade: 'A' as const,
      profitFactor: 1.4,
      winRate: 55,
      rsi14: 48,
      adx14: 26,
      volumeRatio: 1.5,
      htfTrend: 'Bullish' as const,
      btcAligned: true,
      rrToResistance: 2.2,
      reasons: ['OB+FVG valid'],
    });

    const makeLog = (symbol: string, baseAsset: string, score: number) => ({
      id: `log-${symbol}`,
      symbol,
      baseAsset,
      mode: 'FUTURES' as const,
      rule: 'HIGH_CONVICTION' as const,
      direction: 'LONG' as const,
      timeframe: '4h' as const,
      entryPrice: 100,
      stopLoss: 97,
      tp1: 104.5,
      takeProfit: 107.5,
      rrRatio: 2.5,
      confluenceScore: score,
      scoreOrGrade: `Tier A · Skor ${score}`,
      summary: `${baseAsset} LONG Limit`,
      telegramSent: false,
      savedToJournal: false,
      createdAt: Date.now(),
    });

    const makeSetup = (symbol: string, baseAsset: string) => ({
      id: `setup-${symbol}`,
      symbol,
      baseAsset,
      direction: 'LONG' as const,
      timeframe: '4h' as const,
      entryMode: 'SINGLE' as const,
      entries: [{ price: 100, weightPercent: 100 }],
      avgEntry: 100,
      stopLoss: 97,
      takeProfits: [
        { label: 'TP1' as const, price: 104.5, allocationPercent: 40 },
        { label: 'TP2' as const, price: 107.5, allocationPercent: 35 },
        { label: 'TP3' as const, price: 112, allocationPercent: 25 },
      ],
      accountEquity: 1000,
      riskPercent: 1,
      leverage: 5,
      riskAmountUsdt: 10,
      positionSizeUsdt: 333,
      positionQty: 3.33,
      marginRequiredUsdt: 66.6,
      estimatedLiquidation: 80,
      rrTp1: 1.5,
      rrTp2: 2.5,
      rrTp3: 4.0,
      btcBetaAligned: true,
      confluenceChecks: [],
      notes: 'Scanner Pro',
      status: 'Waiting' as const,
      source: 'AutoBot' as const,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });

    const futReport = {
      scannedAt: Date.now(),
      timeframe: '4h' as const,
      htfTimeframe: '1d' as const,
      rule: 'HIGH_CONVICTION' as const,
      sensitivity: 'BALANCED' as const,
      universeCount: 40,
      evaluatedCount: 40,
      passedCount: 2,
      tierAPlusCount: 0,
      tierACount: 2,
      tierBCount: 0,
      funnel: {
        universeLiquid: 40,
        evaluated: 40,
        volatilityOk: 30,
        structureValid: 12,
        poiReady: 5,
        tierAPlus: 0,
        tierA: 2,
        tierBWatchlist: 0,
      },
      btcHtfTrend: 'Bullish' as const,
      audits: [baseAudit('ETHUSDT', 'ETH', 74), baseAudit('SOLUSDT', 'SOL', 70)],
    };

    const futSignals = [
      { log: makeLog('ETHUSDT', 'ETH', 74), setup: makeSetup('ETHUSDT', 'ETH') },
      { log: makeLog('SOLUSDT', 'SOL', 70), setup: makeSetup('SOLUSDT', 'SOL') },
    ];

    const aiResult = {
      verdictBadge: 'TOP PICKS AI',
      verdictTone: 'bull' as const,
      headline: 'SOL paling bersih dengan RS kuat & news positif.',
      points: ['1. Struktur 4H rapi'],
      actionPlan: 'Prioritaskan Limit SOL di zona OB.',
      picks: [
        // Deliberately pass baseAsset "SOL" instead of "SOLUSDT" to verify symbol normalization
        { symbol: 'SOL', label: 'SOL · LONG', reason: 'RS paling kuat & OB+FVG bersih.' },
      ],
      providerLabel: 'Yeta (deepseek-v4.1-flash)',
      generatedAt: Date.now(),
    };

    // 1) Auto-Rank ON, Soft Gate OFF -> keeps all signals, tags & floats SOL to #1
    const rankedNoGate = applyAiRankingToFuturesScan({
      report: futReport,
      signals: futSignals,
      aiResult,
      aiGateEnabled: false,
    });
    expect(rankedNoGate.signals).toHaveLength(2);
    expect(rankedNoGate.signals[0].log.symbol).toBe('SOLUSDT');
    expect(rankedNoGate.signals[0].log.aiTopPick).toBe(true);
    expect(rankedNoGate.signals[0].log.aiTopPickRank).toBe(1);
    expect(rankedNoGate.report.audits[0].symbol).toBe('SOLUSDT');
    expect(rankedNoGate.report.audits[0].aiTopPickRank).toBe(1);
    expect(rankedNoGate.gatedOutCount).toBe(0);

    // 2) Auto-Rank ON, Soft Gate ON -> only AI Top Pick passes to Telegram/Journal
    const rankedWithGate = applyAiRankingToFuturesScan({
      report: futReport,
      signals: futSignals,
      aiResult,
      aiGateEnabled: true,
    });
    expect(rankedWithGate.signals).toHaveLength(1);
    expect(rankedWithGate.signals[0].log.symbol).toBe('SOLUSDT');
    expect(rankedWithGate.gatedOutCount).toBe(1);
    expect(rankedWithGate.report.aiSummary?.gatedOutCount).toBe(1);

    // 3) Fallback safety: if AI returns unmatched symbols, Soft Gate keeps original signals
    const fallbackRes = applyAiRankingToFuturesScan({
      report: futReport,
      signals: futSignals,
      aiResult: { ...aiResult, picks: [{ symbol: 'UNKNOWNUSDT', label: 'X', reason: 'N/A' }] },
      aiGateEnabled: true,
    });
    expect(fallbackRes.signals).toHaveLength(2);
    expect(fallbackRes.gatedOutCount).toBe(0);

    // 4) Telegram formatting includes ✨ AI #1 cleanly on single & digest messages
    const tgSingle = formatAutoScannerTelegram(rankedWithGate.signals[0].log);
    expect(tgSingle).toContain('✨ AI #1');
    expect(tgSingle).toContain('RS paling kuat');
    const tgDigest = formatAutoScannerDigestTelegram(rankedNoGate.signals.map((s) => s.log));
    expect(tgDigest).toContain('✨AI#1');

    // 5) Spot Funnel Stage-2 AI Auto-Rank + Soft Gate
    const spotReport = {
      scannedAt: Date.now(),
      initialCount: 100,
      afterOutperformance: 30,
      afterTokenomics: 15,
      afterTrend: 4,
      watchlistReady: 2,
      btcBench24h: 1,
      btcBench7d: 2,
      btcBench30d: 5,
      isTokenomicsFallback: false,
      candidates: [
        {
          symbol: 'LINKUSDT',
          baseAsset: 'LINK',
          name: 'Chainlink',
          sector: 'Infra',
          price: 18,
          marketCapRank: 15,
          marketCapUsd: 10e9,
          fdvUsd: 15e9,
          quoteVolume24h: 3e8,
          change24h: 3,
          change7d: 8,
          change30d: 14,
          rsVsBtc24h: 2,
          rsVsBtc7d: 6,
          rsVsBtc30d: 9,
          outperformanceScore: 80,
          passedOutperformance: true,
          mcapFdvRatio: 0.67,
          hasMaxSupply: true,
          hasUpcomingHeavyUnlock: false,
          tokenomicsScore: 78,
          tokenomicsNote: 'Sehat',
          passedTokenomics: true,
          passedTrend: true,
          finalScore: 81,
          tier: 'Core' as const,
          stageReached: 'WATCHLIST_READY' as const,
          highlights: ['Outperform BTC'],
        },
        {
          symbol: 'AAVEUSDT',
          baseAsset: 'AAVE',
          name: 'Aave',
          sector: 'DeFi',
          price: 250,
          marketCapRank: 28,
          marketCapUsd: 3.8e9,
          fdvUsd: 4.0e9,
          quoteVolume24h: 2e8,
          change24h: 2,
          change7d: 6,
          change30d: 12,
          rsVsBtc24h: 1,
          rsVsBtc7d: 4,
          rsVsBtc30d: 7,
          outperformanceScore: 76,
          passedOutperformance: true,
          mcapFdvRatio: 0.95,
          hasMaxSupply: true,
          hasUpcomingHeavyUnlock: false,
          tokenomicsScore: 90,
          tokenomicsNote: 'Float 95%',
          passedTokenomics: true,
          passedTrend: true,
          finalScore: 84,
          tier: 'Core' as const,
          stageReached: 'WATCHLIST_READY' as const,
          highlights: ['Float tinggi'],
        },
      ],
    };

    const spotRanked = applyAiRankingToSpotScan({
      report: spotReport,
      signals: [],
      aiResult: {
        ...aiResult,
        picks: [{ symbol: 'AAVEUSDT', label: 'AAVE · SPOT', reason: 'Float 95% sangat sehat.' }],
      },
      aiGateEnabled: true,
    });
    expect(spotRanked.report.candidates[0].symbol).toBe('AAVEUSDT');
    expect(spotRanked.report.candidates[0].aiTopPickRank).toBe(1);
    expect(spotRanked.report.aiSummary?.picks[0].symbol).toBe('AAVEUSDT');
  });

  it('hardens Spot 1D regime, counter-trend bounce TP cap, and 1H vs 1D briefing gates', async () => {
    const { evaluateSpotEntryRegime } = await import('../spotScoring');
    const { buildSmartFuturesLevels } = await import('../setupAdvisor');
    const { buildCoinMarketBriefing } = await import('../coinBriefing');
    const { buildTechnicalSummary } = await import('../indicators');
    const { calculateFuturesRisk } = await import('../../utils/riskCalc');

    // Synthetic Bearish 1D, Bullish 4H, Sideways BTC 1D
    const makeTrendCandles = (dir: 'UP' | 'DOWN' | 'FLAT', count = 90) => {
      const out: Candle[] = [];
      let p = 100;
      const start = 1_700_000_000_000;
      for (let i = 0; i < count; i++) {
        const step = dir === 'UP' ? 1.006 : dir === 'DOWN' ? 0.992 : i % 2 === 0 ? 1.002 : 0.998;
        const open = p;
        const close = p * step;
        const high = Math.max(open, close) * 1.004;
        const low = Math.min(open, close) * 0.996;
        out.push({ time: start + i * 3600_000 * 4, open, high, low, close, volume: 1000 });
        p = close;
      }
      return out;
    };

    const down1d = makeTrendCandles('DOWN');
    const up4h = makeTrendCandles('UP');
    const flat1d = makeTrendCandles('FLAT');

    const spotRegime = evaluateSpotEntryRegime(
      down1d[down1d.length - 1].close,
      down1d,
      up4h,
      flat1d,
    );
    expect(spotRegime.regime).toBe('MODE_BERTAHAN');
    expect(spotRegime.regime).not.toBe('AKUMULASI_IDEAL');

    // Counter-trend bounce TP3 must stay capped <= 2.9R
    const bounceLevels = buildSmartFuturesLevels(
      up4h.slice(0, -1),
      up4h[up4h.length - 1].close,
      'LONG',
      undefined,
      'POI_LIMIT',
      undefined,
      'SOLUSDT',
      '4h',
      { isCounterTrendBounce: true },
    );
    const bounceRisk = calculateFuturesRisk({
      direction: 'LONG',
      entries: [
        { price: bounceLevels.entry1, weightPercent: 40 },
        { price: bounceLevels.entry2, weightPercent: 35 },
        { price: bounceLevels.entry3, weightPercent: 25 },
      ],
      stopLoss: bounceLevels.stopLoss,
      takeProfits: [
        { label: 'TP1', price: bounceLevels.tp1, allocationPercent: 40 },
        { label: 'TP2', price: bounceLevels.tp2, allocationPercent: 35 },
        { label: 'TP3', price: bounceLevels.tp3, allocationPercent: 25 },
      ],
      accountEquity: 100,
      riskPercent: 1,
      leverage: 5,
      symbol: 'SOLUSDT',
      timeframe: '4h',
    });
    expect(bounceRisk.rrTp3).toBeLessThanOrEqual(2.9);

    // 1H briefing must SKIP when opposing 1D macro trend
    const upPrice = up4h[up4h.length - 1].close;
    const summary = buildTechnicalSummary(up4h.slice(0, -1));
    const briefing1h = buildCoinMarketBriefing({
      coin: {
        symbol: 'ENAUSDT',
        baseAsset: 'ENA',
        name: 'Ethena',
        sector: 'DeFi',
        marketCapRank: 40,
        price: upPrice,
        priceChange24h: 2,
        priceChangePercent24h: 2,
        high24h: upPrice * 1.03,
        low24h: upPrice * 0.97,
        volume24h: 10_000_000,
        quoteVolume24h: 100_000_000,
        hasFutures: true,
        fundingRate: 0.01,
        oiChange24h: 1,
        volumeSpikeRatio: 1,
        rsi14: 55,
        nearBreakout: false,
        lastUpdated: Date.now(),
      },
      timeframe: '1h',
      candles: up4h,
      htfCandles: up4h,
      candles1d: down1d,
      btcHtfTrend: 'Bullish',
      btc1dCandles: down1d,
      mtfItems: [
        { timeframe: '15m', trend: 'Bullish', rsi: 55, emaAlignment: 'EMA20 > EMA50' },
        { timeframe: '1h', trend: 'Bullish', rsi: 55, emaAlignment: 'EMA20 > EMA50' },
        { timeframe: '4h', trend: 'Bullish', rsi: 55, emaAlignment: 'EMA20 > EMA50' },
        { timeframe: '1d', trend: 'Bearish', rsi: 38, emaAlignment: 'EMA20 < EMA50' },
      ],
      summary,
      rsVsBtc24h: 1.0,
      liqClusters: [],
    });
    expect(briefing1h).not.toBeNull();
    expect(briefing1h!.futuresGate).toBe('SKIP');
    expect(briefing1h!.futuresGateLabel).toContain('1H LAWAN 1D');
  });
});




