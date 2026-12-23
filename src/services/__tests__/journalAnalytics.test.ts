import { describe, expect, it } from 'vitest';
import type { TradeSetup } from '../../types';
import { analyzeFuturesJournal } from '../../utils/journalAnalytics';

function makeSetup(overrides: Partial<TradeSetup> & { id: string }): TradeSetup {
  const avgEntry = overrides.avgEntry ?? 100;
  const now = overrides.createdAt ?? 1_700_000_000_000;
  return {
    symbol: overrides.symbol ?? 'SOLUSDT',
    baseAsset: overrides.baseAsset ?? 'SOL',
    direction: overrides.direction ?? 'LONG',
    timeframe: overrides.timeframe ?? '4h',
    entryMode: overrides.entryMode ?? 'SINGLE',
    entries: [{ price: avgEntry, weightPercent: 100 }],
    avgEntry,
    stopLoss: overrides.stopLoss ?? 96,
    takeProfits: [{ label: 'TP1', price: 108, allocationPercent: 100 }],
    accountEquity: 100,
    riskPercent: 1,
    riskAmountUsdt: overrides.riskAmountUsdt ?? 1,
    leverage: 10,
    positionSizeUsdt: 25,
    marginRequiredUsdt: 2.5,
    positionQty: 0.25,
    estimatedLiquidation: 91,
    rrTp1: 2,
    rrTp2: 3,
    rrTp3: 4,
    btcBetaAligned: overrides.btcBetaAligned ?? true,
    confluenceChecks: overrides.confluenceChecks ?? [],
    notes: overrides.notes ?? 'Limit POI LONG (4H / HTF 1D Bullish) · Bullish OB + FVG Confluence',
    status: overrides.status ?? 'Hit SL',
    source: overrides.source ?? 'Manual',
    realizedPnlUsdt: overrides.realizedPnlUsdt,
    createdAt: now,
    updatedAt: overrides.updatedAt ?? now,
    ...overrides,
  };
}

describe('analyzeFuturesJournal', () => {
  it('detects bad setup patterns and assigns STOP & AUDIT verdict', () => {
    const t0 = 1_700_000_000_000;
    const setups: TradeSetup[] = [
      makeSetup({
        id: '1',
        timeframe: '1h',
        stopLoss: 99,
        direction: 'SHORT',
        notes: 'Limit POI SHORT (1H / HTF 1D Sideways) · Bearish FVG (Imbalance 50%)',
        status: 'Hit SL',
        realizedPnlUsdt: -1,
        createdAt: t0,
        updatedAt: t0 + 1000,
      }),
      makeSetup({
        id: '2',
        timeframe: '1h',
        stopLoss: 99,
        direction: 'LONG',
        notes: 'Limit POI LONG (1H / HTF 1D Bearish) · Bullish FVG (Imbalance 50%)',
        status: 'Hit SL',
        realizedPnlUsdt: -1,
        createdAt: t0 + 2000,
        updatedAt: t0 + 3000,
      }),
      makeSetup({
        id: '3',
        timeframe: '1h',
        stopLoss: 99.1,
        direction: 'SHORT',
        notes: 'Limit POI SHORT (1H / HTF 1D Sideways) · Bearish Order Block (Supply)',
        status: 'Hit SL',
        realizedPnlUsdt: -1,
        createdAt: t0 + 4000,
        updatedAt: t0 + 5000,
      }),
      makeSetup({
        id: '4',
        timeframe: '4h',
        stopLoss: 96,
        direction: 'SHORT',
        notes: 'Limit POI SHORT (4H / HTF 1D Bearish) · Bearish OB + FVG Confluence',
        status: 'Breakeven',
        realizedPnlUsdt: 0,
        createdAt: t0 + 6000,
        updatedAt: t0 + 7000,
      }),
    ];

    const res = analyzeFuturesJournal(setups);
    expect(res.closedCount).toBe(4);
    expect(res.winCount).toBe(0);
    expect(res.bepCount).toBe(1);
    expect(res.lossCount).toBe(3);
    expect(res.currentLossStreak).toBe(3);
    expect(res.verdictTone).toBe('danger');
    expect(res.verdictLabel).toBe('STOP & AUDIT');
    expect(res.worstTfSummary).toContain('1H');
    expect(res.tightSlLosses).toBe(3);
    expect(res.counterTrendLosses).toBeGreaterThanOrEqual(1);
    expect(res.leaks.some((l) => l.includes('SL beruntun'))).toBe(true);
    expect(res.leaks.some((l) => l.includes('Timeframe 1H bocor'))).toBe(true);
    expect(res.leaks.some((l) => l.includes('FVG Only'))).toBe(true);
    expect(res.leaks.some((l) => l.includes('HTF Sideways'))).toBe(true);
  });

  it('separates Breakeven from Hit TP and returns EDGE SEHAT for strong journal', () => {
    const t0 = 1_700_000_000_000;
    const setups: TradeSetup[] = [
      makeSetup({
        id: 'w1',
        timeframe: '4h',
        status: 'Hit TP',
        realizedPnlUsdt: 2.5,
        createdAt: t0,
        updatedAt: t0 + 1000,
      }),
      makeSetup({
        id: 'w2',
        timeframe: '4h',
        status: 'Hit TP',
        realizedPnlUsdt: 3.0,
        createdAt: t0 + 3600_000,
        updatedAt: t0 + 3601_000,
      }),
      makeSetup({
        id: 'b1',
        timeframe: '4h',
        status: 'Hit TP',
        realizedPnlUsdt: 0,
        createdAt: t0 + 7200_000,
        updatedAt: t0 + 7201_000,
      }),
      makeSetup({
        id: 'l1',
        timeframe: '4h',
        status: 'Hit SL',
        realizedPnlUsdt: -1.0,
        createdAt: t0 + 10_800_000,
        updatedAt: t0 + 10_801_000,
      }),
    ];

    const res = analyzeFuturesJournal(setups);
    expect(res.winCount).toBe(2);
    expect(res.bepCount).toBe(1);
    expect(res.lossCount).toBe(1);
    expect(res.winRate).toBe(50);
    expect(res.decidedWinRate).toBeCloseTo(66.67, 1);
    expect(res.verdictTone).toBe('good');
    expect(res.verdictLabel).toBe('EDGE SEHAT');
    expect(res.bestTfSummary).toContain('4H');
  });

  it('flags outlier risk sizing >= 2.5x median risk', () => {
    const t0 = 1_700_000_000_000;
    const setups: TradeSetup[] = [
      makeSetup({ id: 'r1', riskAmountUsdt: 1.0, status: 'Hit SL', realizedPnlUsdt: -1.0, createdAt: t0 }),
      makeSetup({ id: 'r2', riskAmountUsdt: 1.0, status: 'Hit TP', realizedPnlUsdt: 2.0, createdAt: t0 + 1000 }),
      makeSetup({ id: 'r3', riskAmountUsdt: 1.0, status: 'Hit SL', realizedPnlUsdt: -1.0, createdAt: t0 + 2000 }),
      makeSetup({ id: 'r4', riskAmountUsdt: 6.0, status: 'Hit TP', realizedPnlUsdt: 2.07, createdAt: t0 + 3000 }),
    ];
    const res = analyzeFuturesJournal(setups);
    expect(res.leaks.some((l) => l.includes('≥2.5× normal'))).toBe(true);
  });
});
