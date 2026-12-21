import type {
  AnalysisResult,
  Candle,
  EntryConfirmationMethod,
  MultiTimeframeStructure,
  Timeframe,
} from '../types/trading.ts';
import {
  calculateATR,
  calculateEMA,
  calculateRSI,
  classifyRsiState,
} from './engines/technicalIndicatorEngine.ts';
import {
  analyzeHigherTimeframeStructure,
  clusterLevels,
  computeTrendLines,
  detectFVGs,
  detectLiquiditySweeps,
  detectMarketStructure,
  detectOrderBlocks,
  detectSwings,
  evaluatePremiumDiscount,
  getContextualHigherTimeframes,
  getHigherTimeframe,
} from './engines/smartMoneyEngine.ts';
import { getTimeframeProfile } from './engines/timeframeConfig.ts';
import {
  computeTradeLevels,
  roundPriceForRef,
  validateSignalLevels,
} from './engines/riskManagementEngine.ts';
import {
  checkEntryConfirmation,
  createInitialLifecycle,
  evaluateSignalLifecycle,
  formatLifecycleLabel,
  replaySignalLifecycle,
} from './engines/signalLifecycleTracker.ts';
import {
  classifySimpleRegime,
  evaluateConfluenceChecklist,
  generateTradeSignal,
} from './engines/tradeSignalGenerator.ts';
import {
  evaluateAntiChase,
  selectSmartEntryZone,
  splitCompletedCandles,
} from './engines/smartEntryEngine.ts';

// Re-export modular engines cleanly for direct reuse across client & server
export {
  calculateATR,
  calculateEMA,
  calculateRSI,
  classifyRsiState,
  analyzeHigherTimeframeStructure,
  clusterLevels,
  computeTrendLines,
  detectFVGs,
  detectLiquiditySweeps,
  detectMarketStructure,
  detectOrderBlocks,
  detectSwings,
  evaluatePremiumDiscount,
  getContextualHigherTimeframes,
  getHigherTimeframe,
  getTimeframeProfile,
  computeTradeLevels,
  roundPriceForRef,
  validateSignalLevels,
  checkEntryConfirmation,
  createInitialLifecycle,
  evaluateSignalLifecycle,
  formatLifecycleLabel,
  replaySignalLifecycle,
  evaluateConfluenceChecklist,
  generateTradeSignal,
  evaluateAntiChase,
  selectSmartEntryZone,
  splitCompletedCandles,
};

export interface RunAnalysisOptions {
  nowMs?: number;
  lastCandleForming?: boolean;
  minConfirmationScore?: number;
  confirmationMethod?: EntryConfirmationMethod;
  mtfContexts?: MultiTimeframeStructure[];
  dataFreshness?: import('../types/trading.ts').DataStatus;
  lastUpdatedMs?: number;
}

export function runDeterministicAnalysis(
  symbol: string,
  timeframe: Timeframe,
  candles: Candle[],
  source: string,
  mtf?: MultiTimeframeStructure,
  options?: RunAnalysisOptions
): AnalysisResult {
  const safeCandles = [...candles].sort((a, b) => a.time - b.time);
  const profile = getTimeframeProfile(timeframe);

  // CRITICAL: Separate completed candles from any currently forming candle.
  // Forming candle is NEVER used for BOS, CHoCH, FVG, OB, sweep, trend, or entry confirmation.
  const { confirmedCandles, formingCandle, formingExcluded } = splitCompletedCandles(safeCandles, timeframe, {
    nowMs: options?.nowMs,
    lastCandleForming: options?.lastCandleForming,
  });

  const lastConfirmed = confirmedCandles[confirmedCandles.length - 1];
  const lastAny = safeCandles[safeCandles.length - 1];
  const confirmedPrice = lastConfirmed ? lastConfirmed.close : 0;
  const livePrice = formingCandle ? formingCandle.close : confirmedPrice;

  // 1. Technical Indicator Engine (calibrated per timeframe; chart EMAs 20/50/200 also kept for display!)
  const ema20Arr = calculateEMA(confirmedCandles, 20);
  const ema50Arr = calculateEMA(confirmedCandles, 50);
  const ema200Arr = calculateEMA(confirmedCandles, 200);
  const sigEmaFastArr =
    profile.emaFast === 20 ? ema20Arr : calculateEMA(confirmedCandles, profile.emaFast);
  const sigEmaSlowArr =
    profile.emaSlow === 50 ? ema50Arr : calculateEMA(confirmedCandles, profile.emaSlow);
  const sigEmaMacroArr =
    profile.emaMacro === 200 ? ema200Arr : calculateEMA(confirmedCandles, profile.emaMacro);
  const rsiArr = calculateRSI(confirmedCandles, profile.rsiPeriod);
  const atr14 = calculateATR(confirmedCandles, profile.atrPeriod);

  const ema20 = ema20Arr.length ? ema20Arr[ema20Arr.length - 1].value : null;
  const ema50 = ema50Arr.length ? ema50Arr[ema50Arr.length - 1].value : null;
  const ema200 = ema200Arr.length ? ema200Arr[ema200Arr.length - 1].value : null;
  const sigEmaFast = sigEmaFastArr.length ? sigEmaFastArr[sigEmaFastArr.length - 1].value : null;
  const sigEmaSlow = sigEmaSlowArr.length ? sigEmaSlowArr[sigEmaSlowArr.length - 1].value : null;
  const sigEmaMacro = sigEmaMacroArr.length ? sigEmaMacroArr[sigEmaMacroArr.length - 1].value : null;
  const rsi14 = rsiArr.length ? rsiArr[rsiArr.length - 1].value : null;
  const rsiState = classifyRsiState(rsi14);

  // 2. Smart Money Analysis Engine (timeframe-adaptive thresholds on completed candles)
  const swings = detectSwings(confirmedCandles, profile.swingLookback);
  const structure = detectMarketStructure(confirmedCandles, swings);
  const liquiditySweeps = detectLiquiditySweeps(confirmedCandles, swings, profile.sweepLookbackBars);
  const { rangeHigh, rangeLow, equilibrium, zone } = evaluatePremiumDiscount(
    confirmedCandles,
    confirmedPrice,
    profile.rangeLookbackBars,
    profile.eqBandRatio
  );

  const fvgs = detectFVGs(confirmedCandles, atr14, profile.fvgMinAtr);
  const activeBullishFvgs = fvgs.filter((f) => f.direction === 'bullish' && !f.inverted && !f.mitigated).slice(-4);
  const activeBearishFvgs = fvgs.filter((f) => f.direction === 'bearish' && !f.inverted && !f.mitigated).slice(-4);
  const ifvgs = fvgs.filter((f) => f.inverted).slice(-4);
  const orderBlocks = detectOrderBlocks(confirmedCandles, atr14, profile.obImpulseAtr);

  const { supports, resistances, bsl, ssl } = clusterLevels(
    swings,
    confirmedPrice,
    profile.srClusterTolerancePct
  );
  const trendLines = computeTrendLines(swings);

  const marketRegime = classifySimpleRegime({
    close: confirmedPrice,
    emaFast: sigEmaFast,
    emaSlow: sigEmaSlow,
    emaMacro: sigEmaMacro,
    trend: structure.trend,
    atr: atr14,
    candles: confirmedCandles,
  });

  const mtfContexts = options?.mtfContexts && options.mtfContexts.length > 0
    ? options.mtfContexts
    : mtf
      ? [mtf]
      : undefined;

  // 3. Smart Entry + Anti-Chase + Trade Signal Generator + Pending Lifecycle initialization
  const signal = generateTradeSignal({
    symbol,
    timeframe,
    source,
    currentPrice: confirmedPrice,
    livePrice,
    confirmedCandles,
    formingCandleExcluded: formingExcluded,
    atr14,
    ema20: sigEmaFast,
    ema50: sigEmaSlow,
    ema200: sigEmaMacro,
    rsi14,
    rsiState,
    structure,
    swings,
    mtf,
    mtfContexts,
    marketRegime,
    zone,
    equilibrium,
    activeBullishFvgs,
    activeBearishFvgs,
    ifvgs,
    orderBlocks,
    supports,
    resistances,
    bsl,
    ssl,
    liquiditySweeps,
    signalCandleTime: lastAny ? lastAny.time : (lastConfirmed ? lastConfirmed.time : 0),
    confirmedCandleTime: lastConfirmed ? lastConfirmed.time : 0,
    minConfirmationScore: options?.minConfirmationScore,
    confirmationMethod: options?.confirmationMethod,
    dataFreshness: options?.dataFreshness,
    lastUpdatedMs: options?.lastUpdatedMs,
    candlesReceived: safeCandles.length,
  });

  return {
    symbol,
    timeframe,
    candleCount: safeCandles.length,
    confirmedCandleCount: confirmedCandles.length,
    formingCandleExcluded: formingExcluded,
    lastCandleTime: lastAny ? lastAny.time : 0,
    confirmedLastCandleTime: lastConfirmed ? lastConfirmed.time : 0,
    currentPrice: livePrice,
    source,
    atr14: atr14 !== null ? roundPriceForRef(atr14, confirmedPrice) : null,
    ema20: ema20 !== null ? roundPriceForRef(ema20, confirmedPrice) : null,
    ema50: ema50 !== null ? roundPriceForRef(ema50, confirmedPrice) : null,
    ema200: ema200 !== null ? roundPriceForRef(ema200, confirmedPrice) : null,
    rsi14: rsi14 !== null ? Number(rsi14.toFixed(2)) : null,
    rsiState,
    emaSeries: {
      ema20: ema20Arr,
      ema50: ema50Arr,
      ema200: ema200Arr,
    },
    rsiSeries: rsiArr,
    marketStructure: structure,
    mtf,
    mtfContexts,
    smc: {
      rangeHigh: roundPriceForRef(rangeHigh, confirmedPrice),
      rangeLow: roundPriceForRef(rangeLow, confirmedPrice),
      equilibrium: roundPriceForRef(equilibrium, confirmedPrice),
      zone,
      fvgs: fvgs.slice(-12),
      activeBullishFvgs,
      activeBearishFvgs,
      ifvgs,
      orderBlocks,
      buySideLiquidity: bsl,
      sellSideLiquidity: ssl,
      liquiditySweeps,
    },
    levels: {
      supports,
      resistances,
    },
    trendLines,
    signal,
    diagnostics: signal.diagnostics,
  };
}
