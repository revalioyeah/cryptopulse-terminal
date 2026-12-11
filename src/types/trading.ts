import type { Timeframe } from './market';

export type TradeDirection = 'LONG' | 'SHORT';
export type SetupStatus = 'Waiting' | 'Running' | 'Hit TP' | 'Breakeven' | 'Hit SL';
export type EntryMode = 'SINGLE' | 'LAYERING';

export interface EntryLeg {
  price: number;
  weightPercent: number; // e.g., 50
}

export interface TakeProfitTarget {
  label: 'TP1' | 'TP2' | 'TP3';
  price: number;
  allocationPercent: number;
}

export interface TradeSetup {
  id: string;
  symbol: string;
  baseAsset: string;
  direction: TradeDirection;
  timeframe: Timeframe;
  entryMode: EntryMode;
  entries: EntryLeg[];
  avgEntry: number;
  stopLoss: number;
  takeProfits: TakeProfitTarget[];
  accountEquity: number;
  riskPercent: number;
  leverage: number;
  riskAmountUsdt: number;
  positionSizeUsdt: number;
  positionQty: number;
  marginRequiredUsdt: number;
  estimatedLiquidation: number;
  rrTp1: number;
  rrTp2: number;
  rrTp3: number;
  btcBetaAligned: boolean;
  confluenceChecks: string[];
  notes: string;
  status: SetupStatus;
  realizedPnlUsdt?: number;
  source: 'Manual' | 'Backtest' | 'AutoBot';
  createdAt: number;
  updatedAt: number;
  closedAt?: number;
}

export interface DcaLayer {
  layer: 1 | 2 | 3;
  label: string;
  price: number;
  allocationPercent: number; // 20, 30, 50
  budgetUsdt: number;
  estimatedQty: number;
}

export interface SpotQualityPillar {
  name: string;
  score: number; // 0-25
  maxScore: 25;
  note: string;
}

export interface SpotQualityScore {
  totalScore: number; // 0-100
  tier: 'Core' | 'Growth' | 'High-Risk';
  verdict: string;
  pillars: SpotQualityPillar[];
}

export interface SpotSetup {
  id: string;
  symbol: string;
  baseAsset: string;
  budgetUsdt: number;
  qualityScore: number;
  tier: 'Core' | 'Growth' | 'High-Risk';
  layers: DcaLayer[];
  projectedAvgEntry: number;
  tp1: number;
  tp2: number;
  tp3: number;
  roiTp1Percent: number;
  roiTp2Percent: number;
  roiTp3Percent: number;
  sellPercentAtTp2ForBreakEven: number;
  moonbagQty: number;
  moonbagValueAtTp3Usdt: number;
  notes: string;
  status: SetupStatus;
  source: 'Manual' | 'AutoBot';
  createdAt: number;
  updatedAt: number;
  closedAt?: number;
}

export type BacktestStrategyId =
  | 'high_conviction'
  | 'smc_sweep'
  | 'ema_pullback'
  | 'breakout_volume'
  | 'rsi_reversal';
export type BacktestGrade = 'A+' | 'A' | 'B+' | 'B' | 'C';
export type BacktestExitMode = 'PARTIAL_BE' | 'FIXED_RR';

export interface BacktestParams {
  symbol: string;
  strategy: BacktestStrategyId;
  timeframe: Timeframe;
  targetRR: number;
  atrMultiplier: number;
  feeRate: number; // default 0.001 (0.1%)
  slippageRate?: number; // default 0.0004 (0.04% per side)
  directionFilter?: TradeDirection; // evaluate ONLY LONG or SHORT trades when set
  exitMode?: BacktestExitMode; // default 'PARTIAL_BE' (40% TP1 + Move SL to BE) or 'FIXED_RR'
}

export interface BacktestTrade {
  entryTime: number;
  exitTime: number;
  direction: TradeDirection;
  entryPrice: number;
  exitPrice: number;
  stopLoss: number;
  takeProfit: number;
  outcome: 'WIN' | 'PARTIAL_BE' | 'LOSS' | 'TIMEOUT';
  netPnlPercent: number;
  rMultiple: number;
  holdBars?: number;
}

export interface BacktestOosSummary {
  inSampleTrades: number;
  inSampleWinRate: number;
  inSampleExpectancyR: number;
  outOfSampleTrades: number;
  outOfSampleWinRate: number;
  outOfSampleProfitFactor: number;
  outOfSampleExpectancyR: number;
  verdict: 'ROBUST' | 'MODERATE' | 'LIMITED' | 'OVERFIT' | 'INSUFFICIENT';
  splitMode?: 'CHRONO_70_30' | 'TRADE_PROPORTIONAL';
}

export interface EquityPoint {
  time: number;
  equity: number;
}

export interface BacktestResult {
  params: BacktestParams;
  candleCount: number;
  totalTrades: number;
  wins: number;
  losses: number;
  partialBeCount: number;
  winRate: number;
  profitFactor: number;
  netPnlPercent: number;
  maxDrawdownPercent: number;
  expectancyR: number;
  sharpeRatio: number;
  avgHoldBars: number;
  maxConsecutiveLosses: number;
  longWinRate: number;
  shortWinRate: number;
  longProfitFactor: number;
  shortProfitFactor: number;
  longTradesCount: number;
  shortTradesCount: number;
  oos: BacktestOosSummary;
  liveSignalStatus: 'ACTIVE_NOW' | 'RECENT_3BARS' | 'STANDBY';
  liveSignalNote: string;
  grade: BacktestGrade;
  equityCurve: EquityPoint[];
  trades: BacktestTrade[];
  suggestedDirection: TradeDirection;
  suggestedEntry: number;
  suggestedStopLoss: number;
  suggestedTp1: number;
  suggestedTp2: number;
  suggestedTp3: number;
  atrValue: number;
}

export interface SetupDraftPayload {
  symbol: string;
  mode: 'FUTURES' | 'SPOT';
  direction?: TradeDirection;
  timeframe?: Timeframe;
  entryMode?: EntryMode;
  entryPrice?: number;
  entry2?: number;
  entry3?: number;
  stopLoss?: number;
  tp1?: number;
  tp2?: number;
  tp3?: number;
  poiLabel?: string;
  riskPercent?: number;
  leverage?: number;
  budgetUsdt?: number;
  layerPrices?: [number, number, number];
  notes?: string;
}

export type AutoSignalMode = 'BOTH' | 'FUTURES' | 'SPOT_DCA';
export type AutoSignalLogMode = 'FUTURES' | 'SPOT_DCA';
export type AutoSignalRule =
  | 'MOMENTUM_BREAKOUT'
  | 'EMA_PULLBACK'
  | 'RSI_OVERSOLD_BOUNCE'
  | 'HIGH_CONVICTION';
export type ScannerDirectionFilter = 'BOTH' | 'LONG_ONLY' | 'SHORT_ONLY';
export type ScannerUniverseScope = 'ALL_LIQUID' | 'TOP_100' | 'WATCHLIST';
export type ScannerSensitivity = 'STRICT' | 'BALANCED' | 'AGGRESSIVE';
export type FuturesSignalTier = 'A+' | 'A' | 'B' | 'REJECTED';
export type FuturesSetupPattern =
  | 'OB_FVG'
  | 'OB'
  | 'SR_FLIP'
  | 'DEMAND_BOUNCE'
  | 'SUPPLY_REJECTION'
  | 'EMA_VWAP_PULLBACK'
  | 'OTE'
  | 'FVG_ONLY';

export interface AutoSignalConfig {
  enabled: boolean;
  intervalSeconds: number; // e.g., 45, 60, 180, 300, 900
  mode: AutoSignalMode;
  rule: AutoSignalRule;
  sensitivity?: ScannerSensitivity;
  timeframe: '15m' | '1h' | '4h';
  directionFilter: ScannerDirectionFilter;
  universeScope: ScannerUniverseScope;
  minVolume24hUsd: number;
  minBacktestGrade: BacktestGrade;
  minProfitFactor: number;
  minConfluenceScore: number;
  requireBtcAlignment: boolean;
  defaultLeverage: number;
  minSpotScore: number;
  minMcapFdvRatio: number; // e.g., 0.55 = 55% minimum float
  autoAddWatchlist: boolean;
  cooldownSeconds: number; // 30s to 14400s (4h)
  autoSendTelegram: boolean;
  autoSaveJournal: boolean;
  aiAutoRank?: boolean;
  aiGateEnabled?: boolean;
  defaultFuturesEquity: number;
  defaultRiskPercent: number;
  defaultSpotBudget: number;
}

export interface AutoSignalLog {
  id: string;
  symbol: string;
  baseAsset: string;
  mode: AutoSignalLogMode;
  rule: AutoSignalRule;
  direction: TradeDirection | 'ACCUMULATE';
  timeframe?: Timeframe;
  entryPrice: number;
  entry2?: number;
  entry3?: number;
  avgEntry?: number;
  poiLabel?: string;
  stopLoss?: number;
  tp1?: number;
  takeProfit?: number;
  tp3?: number;
  rrTp1?: number;
  rrRatio?: number;
  tier?: 'A+' | 'A' | 'B';
  patternType?: FuturesSetupPattern;
  oosVerdict?: BacktestOosSummary['verdict'];
  regimeWarning?: string;
  confluenceScore?: number;
  rsiReal?: number;
  adxReal?: number;
  fundingRate8h?: number;
  openInterestChange24h?: number;
  rsVsBtc24h?: number;
  atrPercent?: number;
  whaleAligned?: 'ALIGNED' | 'CONFLICT';
  whaleNote?: string;
  recommendedAllocNote?: string;
  mcapFdvPercent?: number;
  rsVsBtc7d?: number;
  reasons?: string[];
  scoreOrGrade: string;
  summary: string;
  aiTopPick?: boolean;
  aiTopPickRank?: 1 | 2 | 3;
  aiReason?: string;
  telegramSent: boolean;
  savedToJournal: boolean;
  createdAt: number;
}

export interface FuturesScanCandidateAudit {
  symbol: string;
  baseAsset: string;
  direction: TradeDirection;
  passed: boolean;
  tier: FuturesSignalTier;
  patternType?: FuturesSetupPattern;
  oosVerdict?: BacktestOosSummary['verdict'];
  regimeWarning?: string;
  slPercent?: number;
  confluenceScore: number;
  backtestGrade: BacktestGrade;
  profitFactor: number;
  winRate: number;
  backtestTrades?: number;
  rsi14: number;
  adx14: number;
  volumeRatio: number;
  htfTrend: 'Bullish' | 'Bearish' | 'Sideways';
  btcAligned: boolean;
  rrToResistance: number;
  poiLabel?: string;
  poiKind?: string;
  poiEntryPrice?: number;
  poiDistancePercent?: number;
  fundingRate8h?: number;
  openInterestChange24h?: number;
  rsVsBtc24h?: number;
  atrPercent?: number;
  whaleAligned?: 'ALIGNED' | 'CONFLICT';
  whaleNote?: string;
  isBounceSetup?: boolean;
  bounceBadge?: string;
  recommendedRiskPct?: number;
  rejectionProofs?: string[];
  reasons: string[];
  warnings?: string[];
  rejectReason?: string;
  aiTopPickRank?: 1 | 2 | 3;
  aiNote?: string;
}

export interface ScannerAiSummary {
  providerLabel: string;
  headline: string;
  actionPlan: string;
  picks: Array<{ symbol: string; label: string; reason: string }>;
  gatedOutCount?: number;
  generatedAt: number;
}

export interface FuturesScanFunnel {
  universeLiquid: number;
  evaluated: number;
  volatilityOk: number;
  structureValid: number;
  poiReady: number;
  tierAPlus: number;
  tierA: number;
  tierBWatchlist: number;
}

export interface FuturesScanReport {
  scannedAt: number;
  timeframe: '15m' | '1h' | '4h';
  htfTimeframe: '1h' | '4h' | '1d';
  rule: AutoSignalRule;
  sensitivity: ScannerSensitivity;
  universeCount: number;
  evaluatedCount: number;
  passedCount: number;
  tierAPlusCount: number;
  tierACount: number;
  tierBCount: number;
  funnel: FuturesScanFunnel;
  btcHtfTrend: 'Bullish' | 'Bearish' | 'Sideways';
  audits: FuturesScanCandidateAudit[];
  aiSummary?: ScannerAiSummary;
}

export type SpotFunnelStage =
  | 'WATCHLIST_READY'
  | 'FAILED_TREND'
  | 'FAILED_TOKENOMICS'
  | 'FAILED_OUTPERFORMANCE';

export interface SpotFunnelCandidate {
  symbol: string;
  baseAsset: string;
  name: string;
  sector: string;
  price: number;
  marketCapRank: number;
  marketCapUsd: number;
  fdvUsd: number;
  quoteVolume24h: number;
  // Stage 1: Outperformance vs BTC
  change24h: number;
  change7d: number;
  change30d: number;
  rsVsBtc24h: number;
  rsVsBtc7d: number;
  rsVsBtc30d: number;
  outperformanceScore: number;
  passedOutperformance: boolean;
  // Stage 2: Tokenomics
  mcapFdvRatio: number; // 0..1
  hasMaxSupply: boolean;
  hasUpcomingHeavyUnlock: boolean;
  tokenomicsScore: number;
  tokenomicsNote: string;
  passedTokenomics: boolean;
  // Stage 3: Real 1D + 4H Trend
  trend1d?: 'Bullish' | 'Bearish' | 'Sideways';
  trend4h?: 'Bullish' | 'Bearish' | 'Sideways';
  rsi1d?: number;
  rsi4h?: number;
  emaStructure1d?: string;
  trendScore?: number;
  passedTrend: boolean;
  // Stage 4: Layak Watchlist + DCA Plan
  finalScore: number;
  tier?: 'Core' | 'Growth' | 'High-Risk';
  projectedAvgEntry?: number;
  tp1?: number;
  tp2?: number;
  tp3?: number;
  sellPercentAtTp2?: number;
  whaleAccumulationUsd?: number;
  stageReached: SpotFunnelStage;
  rejectReason?: string;
  highlights: string[];
  aiTopPickRank?: 1 | 2 | 3;
  aiNote?: string;
}

export interface SpotFunnelReport {
  scannedAt: number;
  initialCount: number;
  afterOutperformance: number;
  afterTokenomics: number;
  afterTrend: number;
  watchlistReady: number;
  btcBench24h: number;
  btcBench7d: number;
  btcBench30d: number;
  isTokenomicsFallback: boolean;
  candidates: SpotFunnelCandidate[];
  aiSummary?: ScannerAiSummary;
}

export interface MultiExchangeFundingItem {
  exchange: 'Gate.io' | 'Bitget' | 'Hyperliquid';
  fundingRate8h: number;
}

export interface DerivativesSnapshot {
  symbol: string;
  fundingRate8h: number; // percentage e.g., 0.012
  nextFundingTime: number;
  openInterestUsd: number;
  openInterestChange24h: number;
  longRatioPercent: number;
  shortRatioPercent: number;
  source: string;
  longShortAvailable: boolean;
  oiChangeAvailable: boolean;
  isMock: boolean;
  multiExchangeFunding?: MultiExchangeFundingItem[];
}

export interface LiquidationCluster {
  leverage: '25x' | '50x';
  side: 'LONG_LIQ' | 'SHORT_LIQ';
  price: number;
  distancePercent: number;
  estimatedVolumeUsd: number;
  intensity: number; // 0-100
}

export interface MtfTrendItem {
  timeframe: '15m' | '1h' | '4h' | '1d';
  trend: 'Bullish' | 'Bearish' | 'Sideways';
  rsi: number;
  emaAlignment: string;
}

export type TechnicalBias = 'Strong Buy' | 'Buy' | 'Neutral' | 'Sell' | 'Strong Sell';

export interface TechnicalSummary {
  bias: TechnicalBias;
  score: number; // -100 to +100
  patterns: string[];
  supports: number[];
  resistances: number[];
  ema20: number;
  ema50: number;
  ema200: number;
  rsi14: number;
  atr14: number;
}

export interface HlCachedPosition {
  direction: TradeDirection;
  notionalUsd: number;
  entryPx: number;
  label?: string;
  symbol?: string;
}

export type WhaleMoveAction = 'OPEN' | 'CLOSE' | 'FLIP' | 'TRIM';

export type WhaleSetupRelation =
  | 'CLOSE_SAME_SIDE'
  | 'OPEN_OPPOSITE_SIDE'
  | 'OPEN_SAME_SIDE'
  | 'CLOSE_OPPOSITE_SIDE';

export interface WhaleSetupAlert {
  dedupeKey: string;
  coin: string;
  symbol: string;
  whaleAddress: string;
  whaleLabel: string;
  action: WhaleMoveAction;
  whaleDirection: TradeDirection;
  prevDirection?: TradeDirection;
  notionalUsd: number;
  prevNotionalUsd?: number;
  entryPx: number;
  leverage?: number;
  userContextLabel: string;
  userDirection: TradeDirection;
  relation: WhaleSetupRelation;
  severity: 'HIGH' | 'MEDIUM' | 'INFO';
  actionAdvice: string;
}

export interface GeneralHlWhaleMove {
  dedupeKey: string;
  coin: string;
  symbol: string;
  whaleLabel: string;
  action: 'OPEN' | 'CLOSE' | 'FLIP';
  direction: TradeDirection;
  prevDirection?: TradeDirection;
  notionalUsd: number;
  entryPx: number;
  leverage?: number;
}

