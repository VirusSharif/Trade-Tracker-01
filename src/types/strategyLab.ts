import type {
  AssetClass,
  Candle,
  DataStatus,
  EntryConfirmationMethod,
  Timeframe,
} from './trading.ts';

export type MarketRegime =
  | 'bullish-trend'
  | 'bearish-trend'
  | 'sideways-range'
  | 'high-volatility'
  | 'low-volatility'
  | 'transition';

export type StrategyConditionId =
  | 'ema_trend_aligned'
  | 'ema200_macro'
  | 'bos_confirmed'
  | 'choch_confirmed'
  | 'liquidity_sweep_confirmed'
  | 'fvg_present'
  | 'ifvg_present'
  | 'order_block_present'
  | 'rsi_momentum'
  | 'rsi_reversal'
  | 'volume_expansion'
  | 'sr_reaction'
  | 'breakout_retest'
  | 'discount_premium_zone'
  | 'engulfing_pattern'
  | 'pinbar_rejection'
  | 'volatility_expansion'
  | 'low_volatility_squeeze';

export type StrategyFamily =
  | 'trend-following'
  | 'liquidity-sweep-reversal'
  | 'bos-choch'
  | 'fvg-ifvg'
  | 'order-block-retest'
  | 'breakout-retest'
  | 'ema-trend'
  | 'multi-timeframe'
  | 'volatility-breakout'
  | 'hybrid';

export type EntryZonePreference =
  | 'order-block'
  | 'fvg'
  | 'ifvg'
  | 'liquidity-sweep'
  | 'breakout-retest'
  | 'support-resistance'
  | 'ema-pullback'
  | 'any-smart';

export interface StrategyDefinition {
  id: string;
  name: string;
  version: string;
  family: StrategyFamily;
  description: string;
  requiredConditions: StrategyConditionId[];
  bonusConditions: StrategyConditionId[];
  minScore: number;
  entryPreference: EntryZonePreference;
  entryConfirmation: EntryConfirmationMethod;
  slAtrBuffer: number; // e.g. 0.35 * ATR
  tpMultipliers: {
    tp1: number; // minimum R multiple
    tp2: number;
    tp3: number;
  };
  maxChaseAtr: number;
  maxWaitBars: number;
  maxHoldBars: number;
  targetRegimes: MarketRegime[];
  applicableAssetClasses: AssetClass[];
  applicableTimeframes: Timeframe[];
  calibratedTimeframe?: Timeframe;
  origin: 'seeded' | 'discovered' | 'ai-hypothesis';
  createdAt: number;
}

export type BacktestTradeOutcome =
  | 'TP3'
  | 'TP2'
  | 'TP1'
  | 'SL'
  | 'EXPIRED'
  | 'INVALIDATED_PRE_ENTRY'
  | 'AMBIGUOUS'
  | 'TIME_EXIT';

export interface BacktestTradeRecord {
  id: string;
  strategyId: string;
  symbol: string;
  timeframe: Timeframe;
  direction: 'LONG' | 'SHORT';
  regime: MarketRegime;
  signalBarIndex: number;
  signalBarTime: number;
  entryBarIndex?: number;
  entryBarTime?: number;
  exitBarIndex: number;
  exitBarTime: number;
  entryPrice: number;
  stopLoss: number;
  tp1: number;
  tp2: number;
  tp3: number;
  exitPrice: number;
  entryZoneLabel: string;
  outcome: BacktestTradeOutcome;
  tp1Hit: boolean;
  tp2Hit: boolean;
  tp3Hit: boolean;
  slHit: boolean;
  rMultiple: number; // Net of fees & slippage
  netReturnPct: number; // Equity % impact using fixed 1% risk per trade
  feesPct: number;
  slippagePct: number;
  split: 'train' | 'validation' | 'oos';
}

export interface RegimePerformance {
  regime: MarketRegime;
  trades: number;
  winRate: number;
  tp3HitRate: number;
  profitFactor: number;
  expectancyR: number;
}

export interface SplitMetrics {
  totalSignals: number;
  completedTrades: number;
  pendingExpired: number;
  invalidatedPreEntry: number;
  ambiguousTrades: number;
  tp1Count: number;
  tp2Count: number;
  tp3Count: number;
  slCount: number;
  tp1HitRate: number; // 0-100
  tp2HitRate: number; // 0-100
  tp3HitRate: number; // 0-100
  slHitRate: number; // 0-100
  winRate: number; // 0-100 (positive net R completed trades)
  avgRr: number;
  profitFactor: number;
  maxDrawdownPct: number;
  expectancyR: number;
  expectedReturnPct: number; // Per trade at 1% risk
  totalReturnPct: number; // Compounded/cumulative at 1% risk
  regimeBreakdown: RegimePerformance[];
}

export interface WalkForwardFold {
  foldIndex: number;
  trainStart: number;
  trainEnd: number;
  testStart: number;
  testEnd: number;
  trainTrades: number;
  testTrades: number;
  trainExpectancyR: number;
  testExpectancyR: number;
  testTp3Rate: number;
  testProfitFactor: number;
  passed: boolean;
}

export interface StrategyEvaluation {
  strategy: StrategyDefinition;
  symbolsTested: string[];
  timeframesTested: Timeframe[];
  totalCandlesAnalyzed: number;
  dataSourceSummary: string;
  dataLimitations: string[];
  feeBps: number;
  slippageBps: number;
  trainMetrics: SplitMetrics;
  validationMetrics: SplitMetrics;
  oosMetrics: SplitMetrics;
  allMetrics: SplitMetrics;
  longMetrics?: SplitMetrics;
  shortMetrics?: SplitMetrics;
  walkForwardFolds: WalkForwardFold[];
  walkForwardPassRate: number; // 0-100
  rankingScore: number; // 0-100 balanced score
  accepted: boolean;
  rejectionReasons: string[];
  sampleTrades: BacktestTradeRecord[];
  evaluatedAt: number;
}

export interface ValidatedActiveStrategy {
  version: string;
  strategy: StrategyDefinition;
  evaluation: StrategyEvaluation;
  selectedAt: number;
  lastValidatedAt: number;
  applicableSymbols: string[];
  applicableTimeframes: Timeframe[];
  bestRegimes: MarketRegime[];
  promotionReason: string;
  previousVersionId?: string;
}

export interface StrategyHealthReport {
  activeStrategyId: string;
  activeStrategyName: string;
  version: string;
  status: 'healthy' | 'watch' | 'deteriorating' | 'insufficient-live-data';
  liveSampleCount: number;
  recentWinRate: number | null;
  recentTp3Rate: number | null;
  recentSlRate: number | null;
  expectedWinRate: number;
  expectedTp3Rate: number;
  expectedSlRate: number;
  currentRegime: MarketRegime;
  regimeMatchesBest: boolean;
  alerts: string[];
  shouldTriggerResearch: boolean;
  evaluatedAt: number;
}

export interface ResearchProgressEvent {
  stage: 'fetching-data' | 'analyzing-structure' | 'discovering' | 'backtesting' | 'validating' | 'ranking' | 'complete' | 'error';
  message: string;
  current: number;
  total: number;
  timestamp: number;
}

export interface HistoricalDataCoverage {
  symbol: string;
  displaySymbol: string;
  timeframe: Timeframe;
  candleCount: number;
  earliestTime: number;
  latestTime: number;
  provider: string;
  dataStatus: DataStatus;
  cacheState: 'live-fetched' | 'cached-historical' | 'delayed' | 'incomplete' | 'missing';
  limitation?: string;
}

export interface ResearchRunSummary {
  runId: string;
  startedAt: number;
  completedAt: number;
  symbolsAnalyzed: string[];
  timeframesAnalyzed: Timeframe[];
  totalCandlesAnalyzed: number;
  candidatesTested: number;
  completedBacktests: number;
  acceptedCount: number;
  bestStrategyId: string | null;
  bestStrategyName: string | null;
  bestStrategyVersion: string | null;
  dataCoverage: HistoricalDataCoverage[];
  dataLimitations: string[];
  mode: 'deep-backtest' | 'discover-new';
}

export interface HistoricalCandleCacheRecord {
  key: string;
  symbol: string;
  timeframe: Timeframe;
  provider: string;
  source: string;
  dataStatus: DataStatus;
  candles: Candle[];
  fetchedAt: number;
  earliestTime: number;
  latestTime: number;
  complete: boolean;
  limitation?: string;
}

export interface StrategyLabState {
  activeStrategy: ValidatedActiveStrategy | null;
  byTimeframe?: Partial<Record<Timeframe, ValidatedActiveStrategy>>;
  strategyHistory: ValidatedActiveStrategy[];
  evaluations: StrategyEvaluation[];
  lastRun: ResearchRunSummary | null;
  totalRunsCompleted: number;
}
