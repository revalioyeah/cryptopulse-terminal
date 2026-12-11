export type WhaleTxType = 'WHALE_BUY' | 'WHALE_SELL';

export interface WhaleTx {
  id: string;
  symbol: string; // e.g., 'BTCUSDT'
  baseAsset: string; // e.g., 'BTC'
  price: number;
  amount: number;
  amountUsd: number;
  type: WhaleTxType;
  fromLabel: string;
  toLabel: string;
  txHash: string; // Real Binance AggTrade ID e.g. #3849102941
  blockchain: string; // Exchange / Market venue e.g. 'Binance Spot'
  timestamp: number;
  isMegaBlock?: boolean;
  source: 'Binance Live' | 'Fallback';
}

export interface TrackedWhaleWallet {
  address: string;
  label: string;
  kind: 'HYPERLIQUID' | 'SPOT_ERC20';
  addedAt: number;
}

export interface OnChainSpotWhaleEvent {
  id: string;
  flow: 'ACCUMULATION' | 'DISTRIBUTION';
  exchangeLabel: string;
  baseAsset: string;
  symbol: string; // e.g., 'ZROUSDT'
  tokenName: string;
  amount: number;
  amountUsd: number;
  whaleAddress: string;
  estimatedPriceLow: number;
  estimatedPriceHigh: number;
  livePrice: number;
  vsLivePercent: number; // negative = live price is cheaper than whale's buy range
  timestamp: number;
  txHash: string;
  arkhamAddressUrl: string;
  etherscanTxUrl: string;
}

export interface HyperliquidWhalePosition {
  coin: string;
  symbol: string; // e.g., 'BTCUSDT'
  direction: 'LONG' | 'SHORT';
  size: number;
  positionValueUsd: number;
  entryPx: number;
  leverage: number;
  liquidationPx: number | null;
  unrealizedPnl: number;
  returnOnEquityPct: number;
}

export interface HyperliquidOpenOrder {
  coin: string;
  side: 'BUY' | 'SELL';
  limitPx: number;
  size: number;
  notionalUsd: number;
  timestamp: number;
}

export interface HyperliquidFill {
  coin: string;
  side: 'BUY' | 'SELL';
  dir: string;
  price: number;
  size: number;
  notionalUsd: number;
  closedPnl: number;
  timestamp: number;
}

export interface HyperliquidWhaleSnapshot {
  address: string;
  label: string;
  isCustom?: boolean;
  accountValueUsd: number;
  totalNotionalUsd: number;
  totalUnrealizedPnl: number;
  positions: HyperliquidWhalePosition[];
}

export interface HyperliquidConsensusRow {
  coin: string;
  symbol: string;
  longUsd: number;
  shortUsd: number;
  longCount: number;
  shortCount: number;
  dominantSide: 'LONG' | 'SHORT';
  dominancePct: number;
}

export type AlertCondition = 'ABOVE' | 'BELOW';

export interface PriceAlert {
  id: string;
  symbol: string;
  baseAsset: string;
  condition: AlertCondition;
  targetPrice: number;
  note: string;
  active: boolean;
  triggered: boolean;
  triggeredAt?: number;
  triggeredPrice?: number;
  createdAt: number;
}

export interface TelegramConfig {
  botToken: string;
  chatId: string;
  enabled: boolean;
  autoSendFutures: boolean;
  autoSendSpot: boolean;
  autoSendScanner: boolean;
  autoSendAlerts: boolean;
  lastTestedAt?: number;
  lastTestSuccess?: boolean;
}

export interface CloudSyncConfig {
  enabled: boolean;
  githubToken: string;
  gistId: string;
  autoSync: boolean;
  includeSecrets: boolean;
  lastSyncedAt?: number;
  lastSyncDirection?: 'PUSH' | 'PULL';
  lastSyncError?: string;
}

export type AiProviderId = 'GEMINI' | 'DEEPSEEK' | 'YETA' | 'GROQ';

export interface AiNewsConfig {
  enabled: boolean;
  provider: AiProviderId;
  apiKey: string;
  /** Per-provider saved keys so switching Gemini / DeepSeek / Groq never wipes other keys */
  apiKeys?: Partial<Record<AiProviderId, string>>;
  model?: string;
  lastTestedAt?: number;
  lastTestSuccess?: boolean;
}

export type MarketDataSource = 'loading' | 'live' | 'fallback';

export type NavTabId =
  | 'dashboard'
  | 'screener'
  | 'analysis'
  | 'setup'
  | 'whale'
  | 'portfolio';

export type WsConnectionStatus = 'connected' | 'connecting' | 'reconnecting' | 'fallback';

export type ToastVariant = 'success' | 'error' | 'warning' | 'info';

export interface ToastItem {
  id: string;
  title: string;
  description?: string;
  variant: ToastVariant;
  createdAt: number;
}

export type ScreenerPreset =
  | 'ALL'
  | 'WATCHLIST'
  | 'VOLUME_SPIKE'
  | 'RSI_OVERSOLD'
  | 'RSI_OVERBOUGHT'
  | 'NEAR_BREAKOUT'
  | 'HIGH_OI';
