export type Timeframe = '1m' | '5m' | '15m' | '30m' | '1h' | '4h' | '1d' | '1w';

export type NavSection =
  | 'dashboard'
  | 'charts'
  | 'analysis'
  | 'signals'
  | 'watchlist'
  | 'journal'
  | 'settings';

export type AssetClass = 'CRYPTO' | 'FOREX' | 'STOCKS';

export type MarketCategory =
  | 'Majors'
  | 'Layer 1'
  | 'Layer 2'
  | 'DeFi'
  | 'Ecosystem'
  | 'Major Pairs'
  | 'Metals'
  | 'US Equities';

export type ProviderId = 'binance' | 'twelvedata' | 'alphavantage';
export type ProviderPreference = 'auto' | ProviderId;

export type DataStatus = 'LIVE' | 'DELAYED' | 'STALE' | 'HISTORICAL' | 'DISCONNECTED';

export interface MarketSymbolMeta {
  symbol: string; // Alphanumeric canonical ID (Firestore-safe, e.g. EURUSD, BTCUSDT, AAPL)
  displaySymbol: string; // Human display label (e.g. EUR/USD, BTC/USDT, AAPL)
  base: string;
  quote: string;
  name: string;
  assetClass: AssetClass;
  category: MarketCategory;
  binanceSymbol?: string;
  twelveDataSymbol?: string;
  alphaVantageSymbol?: string;
  supportedProviders: ProviderId[];
  available?: boolean;
  availabilityReason?: string;
  activeProvider?: ProviderId | null;
}

export interface Ticker24h {
  symbol: string;
  displaySymbol: string;
  assetClass: AssetClass;
  price: number;
  priceChange: number;
  priceChangePercent: number;
  highPrice: number;
  lowPrice: number;
  volume: number;
  quoteVolume: number;
  openPrice: number;
  weightedAvgPrice: number;
  count: number;
  marketStatus: 'OPEN' | 'DELAYED' | 'STALE' | 'HISTORICAL' | 'UNAVAILABLE';
  dataStatus: DataStatus;
  provider: ProviderId;
  source: string;
  updatedAt: number; // Actual upstream fetch or exchange timestamp (UTC ms)
  exchangeTime?: number; // Exchange-reported event timestamp if provided
}

export interface Candle {
  time: number; // Unix seconds (UTC)
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface OrderBookLevel {
  price: number;
  quantity: number;
  total: number;
}

export interface OrderBookSnapshot {
  symbol: string;
  provider: ProviderId;
  bids: OrderBookLevel[];
  asks: OrderBookLevel[];
  spread: number;
  spreadPct: number;
  lastUpdateId?: number;
  updatedAt: number;
}

export interface DataValidationReport {
  symbolVerified: boolean;
  providerVerified: boolean;
  timeframeVerified: boolean;
  validTimestamps: boolean;
  ohlcIntegrityValid: boolean;
  invalidCandlesDropped: number;
  duplicatesRemoved: number;
  missingCandleGaps: number;
  isStale: boolean;
  staleAgeSeconds: number;
  lastCandleForming: boolean;
  notes: string[];
}

export type ConnectionState =
  | 'live-ws'
  | 'live-rest'
  | 'delayed'
  | 'stale'
  | 'historical'
  | 'offline'
  | 'disconnected';

export interface MarketDataEnvelope<T> {
  data: T;
  symbol?: string;
  displaySymbol?: string;
  assetClass?: AssetClass;
  timeframe?: Timeframe;
  provider: ProviderId | 'none';
  source: string;
  status: 'live' | 'delayed' | 'stale' | 'unavailable';
  dataStatus: DataStatus;
  isLive: boolean;
  lastUpdated: number; // Actual upstream timestamp of the data (UTC ms), 0 if unavailable
  serverTime?: number; // Current server UTC ms for clock-skew-safe freshness validation
  fromCache?: boolean;
  validation?: DataValidationReport;
  warning?: string;
  limitation?: string;
}

export interface ProviderUsageStats {
  totalRequests: number;
  successCount: number;
  failureCount: number;
  minuteCount: number;
  minuteLimit: number;
  dailyCount: number;
  dailyLimit: number | null;
  cacheHits: number;
  deduplicatedCount: number;
  throttledCount: number;
  lastRequestAt: number | null;
  cooldownUntil: number | null;
  lastError: string | null;
}

export interface InstrumentVerificationResult {
  symbol: string;
  displaySymbol: string;
  assetClass: AssetClass;
  provider: ProviderId | 'none';
  ok: boolean;
  symbolValid: boolean;
  price: number | null;
  candleCount: number;
  timeframe: Timeframe;
  dataStatus: DataStatus;
  lastUpdated: number;
  ohlcValid: boolean;
  validTimestamps: boolean;
  isStale: boolean;
  staleAgeSeconds: number | null;
  error?: string;
}

export interface ProviderStatusInfo {
  id: ProviderId;
  name: string;
  endpoint: string;
  wsEndpoint?: string;
  requiresKey: boolean;
  envVarName?: string;
  configured: boolean;
  supportedAssetClasses: AssetClass[];
  supportedTimeframes: Timeframe[];
  capabilities: string[];
  rateLimitNote: string;
  status: 'ready' | 'missing-key' | 'rate-limited' | 'error';
  usage: ProviderUsageStats;
  configurationHint?: string;
}

export interface ProviderTestResult {
  provider: ProviderId;
  ok: boolean;
  latencyMs: number;
  message: string;
  sampleSymbol?: string;
  samplePrice?: number;
  testedAt: number;
}

export interface UserPreferences {
  defaultTimeframe: Timeframe;
  defaultSymbol: string;
  showVolume: boolean;
  showEma20: boolean;
  showEma50: boolean;
  showEma200: boolean;
  showRsi: boolean;
  showSmc: boolean;
}

export interface IndicatorPoint {
  time: number;
  value: number;
}

export interface SwingPoint {
  time: number;
  price: number;
  index: number;
  type: 'high' | 'low';
  label: 'HH' | 'HL' | 'LH' | 'LL' | 'SH' | 'SL';
}

export interface StructureEvent {
  type: 'BOS' | 'CHoCH';
  direction: 'bullish' | 'bearish';
  time: number;
  price: number;
  brokenLevelTime: number;
}

export interface FairValueGap {
  id: string;
  direction: 'bullish' | 'bearish';
  startTime: number;
  endTime: number;
  top: number;
  bottom: number;
  mitigated: boolean;
  inverted: boolean;
  inversionTime?: number;
}

export interface OrderBlock {
  id: string;
  direction: 'bullish' | 'bearish';
  time: number;
  top: number;
  bottom: number;
  mitigated: boolean;
  impulseMagnitudePct: number;
}

export interface PriceLevel {
  price: number;
  kind: 'support' | 'resistance' | 'buy-side-liquidity' | 'sell-side-liquidity';
  touches: number;
  lastTime: number;
  label: string;
}

export interface TrendLineAnchor {
  direction: 'ascending' | 'descending';
  startTime: number;
  startPrice: number;
  endTime: number;
  endPrice: number;
}

export interface ConfirmationCheck {
  id: string;
  label: string;
  status: 'bullish' | 'bearish' | 'neutral';
  detail: string;
}

export interface LiquiditySweep {
  id: string;
  direction: 'bullish' | 'bearish';
  kind: 'bsl-sweep' | 'ssl-sweep';
  time: number;
  sweptPrice: number;
  wickExtreme: number;
  closePrice: number;
  label: string;
}

export interface MultiTimeframeStructure {
  higherTimeframe: Timeframe | null;
  trend: 'bullish' | 'bearish' | 'ranging' | 'unavailable';
  lastEvent: StructureEvent | null;
  ema20: number | null;
  ema50: number | null;
  currentPrice: number | null;
  alignedWithLower: boolean | null;
  available: boolean;
  note: string;
}

export interface SignalValidationReport {
  valid: boolean;
  errors: string[];
  riskDistance: number;
  entryDeviationPct: number;
  symbolVerified: boolean;
  timeframeVerified: boolean;
}

export type SignalLifecycleStatus =
  | 'ACTIVE'
  | 'ENTRY_TRIGGERED'
  | 'TP1_HIT'
  | 'TP2_HIT'
  | 'TP3_HIT'
  | 'STOP_LOSS_HIT'
  | 'EXPIRED'
  | 'INVALIDATED';

export interface SignalLifecycleEvent {
  status: SignalLifecycleStatus;
  price: number;
  at: number;
  note?: string;
}

export interface SignalLifecycleState {
  status: SignalLifecycleStatus;
  entryTriggered: boolean;
  entryTriggeredAt?: number;
  tp1Hit: boolean;
  tp1HitAt?: number;
  tp2Hit: boolean;
  tp2HitAt?: number;
  tp3Hit: boolean;
  tp3HitAt?: number;
  slHit: boolean;
  slHitAt?: number;
  lastCheckedPrice: number;
  lastCheckedAt: number;
  statusNote?: string;
  history: SignalLifecycleEvent[];
}

export interface PositionOverlayState {
  signalId: string;
  symbol: string;
  displaySymbol?: string;
  timeframe: Timeframe;
  direction: 'LONG' | 'SHORT';
  entryPrice: number;
  stopLoss: number;
  tp1: number;
  tp2: number;
  tp3: number;
  rr1: number;
  rr2: number;
  rr3: number;
  signalCandleTime: number; // Unix seconds (UTC) of the signal generation candle
  projectionBars: number; // Number of future candles the box extends (~20)
  visible: boolean;
  lifecycleStatus?: SignalLifecycleStatus;
  tp1Hit?: boolean;
  tp2Hit?: boolean;
  tp3Hit?: boolean;
  slHit?: boolean;
}

export interface SignalSetup {
  id?: string;
  action: 'BUY' | 'SELL' | 'WAIT';
  direction?: 'LONG' | 'SHORT' | 'NONE';
  timeframe: Timeframe;
  entryPrice: number;
  stopLoss: number;
  tp1: number;
  tp2: number;
  tp3: number;
  riskReward: number;
  rr1?: number;
  rr2?: number;
  rr3?: number;
  bullishConfluences: number;
  bearishConfluences: number;
  totalChecks: number;
  generatedAt: number;
  signalCandleTime?: number; // Exact Unix seconds of the candle at signal generation
  rationale: string;
  waitReason?: string;
  checklist: ConfirmationCheck[];
  validation?: SignalValidationReport;
  lifecycle?: SignalLifecycleState;
  mtf?: MultiTimeframeStructure;
  liquiditySweeps?: LiquiditySweep[];
  isHistorical?: boolean;
  symbol?: string;
  displaySymbol?: string;
  source?: string;
  dataStatus?: DataStatus;
  aiSummary?: string;
  showOnChart?: boolean;
}

export interface AnalysisResult {
  symbol: string;
  timeframe: Timeframe;
  candleCount: number;
  lastCandleTime: number;
  currentPrice: number;
  source: string;
  atr14: number | null;
  ema20: number | null;
  ema50: number | null;
  ema200: number | null;
  rsi14: number | null;
  rsiState: 'overbought' | 'bullish-momentum' | 'neutral' | 'bearish-momentum' | 'oversold' | 'insufficient-data';
  emaSeries: {
    ema20: IndicatorPoint[];
    ema50: IndicatorPoint[];
    ema200: IndicatorPoint[];
  };
  rsiSeries: IndicatorPoint[];
  marketStructure: {
    trend: 'bullish' | 'bearish' | 'ranging';
    lastEvent: StructureEvent | null;
    events: StructureEvent[];
    swings: SwingPoint[];
  };
  mtf?: MultiTimeframeStructure;
  smc: {
    rangeHigh: number;
    rangeLow: number;
    equilibrium: number;
    zone: 'premium' | 'discount' | 'equilibrium';
    fvgs: FairValueGap[];
    activeBullishFvgs: FairValueGap[];
    activeBearishFvgs: FairValueGap[];
    ifvgs: FairValueGap[];
    orderBlocks: OrderBlock[];
    buySideLiquidity: PriceLevel[];
    sellSideLiquidity: PriceLevel[];
    liquiditySweeps: LiquiditySweep[];
  };
  levels: {
    supports: PriceLevel[];
    resistances: PriceLevel[];
  };
  trendLines: TrendLineAnchor[];
  signal: SignalSetup;
}

export interface AiCommentary {
  executiveSummary: string;
  structureAssessment: string;
  smcBreakdown: string;
  riskWarnings: string[];
  invalidationCriteria: string;
  actionNote: string;
  model: string;
  generatedAt: number;
}

export interface JournalEntryRecord {
  id: string;
  uid: string;
  symbol: string;
  direction: 'LONG' | 'SHORT';
  status: 'OPEN' | 'CLOSED';
  timeframe: Timeframe;
  entryPrice: number;
  stopLoss: number;
  takeProfit: number;
  exitPrice?: number;
  quantity: number;
  pnl: number;
  strategy: string;
  notes: string;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface SavedSignalRecord {
  id: string;
  uid: string;
  symbol: string;
  timeframe: Timeframe;
  action: 'BUY' | 'SELL' | 'WAIT';
  entryPrice: number;
  stopLoss: number;
  tp1: number;
  tp2: number;
  tp3: number;
  riskReward: number;
  source: string;
  summary: string;
  createdAtMs: number;
}

export interface ChartDrawingRecord {
  id: string;
  uid: string;
  symbol: string;
  timeframe: Timeframe;
  kind: 'trendline' | 'horizontal';
  startTime: number;
  startPrice: number;
  endTime: number;
  endPrice: number;
  color: string;
  label: string;
}
