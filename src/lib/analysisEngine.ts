import type {
  AnalysisResult,
  Candle,
  MultiTimeframeStructure,
  Timeframe,
} from '../types/trading';
import {
  calculateATR,
  calculateEMA,
  calculateRSI,
  classifyRsiState,
} from './engines/technicalIndicatorEngine';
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
  getHigherTimeframe,
} from './engines/smartMoneyEngine';
import {
  computeTradeLevels,
  roundPriceForRef,
  validateSignalLevels,
} from './engines/riskManagementEngine';
import {
  createInitialLifecycle,
  evaluateSignalLifecycle,
  formatLifecycleLabel,
} from './engines/signalLifecycleTracker';
import {
  evaluateConfluenceChecklist,
  generateTradeSignal,
} from './engines/tradeSignalGenerator';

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
  getHigherTimeframe,
  computeTradeLevels,
  roundPriceForRef,
  validateSignalLevels,
  createInitialLifecycle,
  evaluateSignalLifecycle,
  formatLifecycleLabel,
  evaluateConfluenceChecklist,
  generateTradeSignal,
};

export function runDeterministicAnalysis(
  symbol: string,
  timeframe: Timeframe,
  candles: Candle[],
  source: string,
  mtf?: MultiTimeframeStructure
): AnalysisResult {
  const safeCandles = [...candles].sort((a, b) => a.time - b.time);
  const last = safeCandles[safeCandles.length - 1];
  const currentPrice = last ? last.close : 0;

  // 1. Technical Indicator Engine
  const ema20Arr = calculateEMA(safeCandles, 20);
  const ema50Arr = calculateEMA(safeCandles, 50);
  const ema200Arr = calculateEMA(safeCandles, 200);
  const rsiArr = calculateRSI(safeCandles, 14);
  const atr14 = calculateATR(safeCandles, 14);

  const ema20 = ema20Arr.length ? ema20Arr[ema20Arr.length - 1].value : null;
  const ema50 = ema50Arr.length ? ema50Arr[ema50Arr.length - 1].value : null;
  const ema200 = ema200Arr.length ? ema200Arr[ema200Arr.length - 1].value : null;
  const rsi14 = rsiArr.length ? rsiArr[rsiArr.length - 1].value : null;
  const rsiState = classifyRsiState(rsi14);

  // 2. Smart Money Analysis Engine
  const swings = detectSwings(safeCandles, 3);
  const structure = detectMarketStructure(safeCandles, swings);
  const liquiditySweeps = detectLiquiditySweeps(safeCandles, swings, 40);
  const { rangeHigh, rangeLow, equilibrium, zone } = evaluatePremiumDiscount(safeCandles, currentPrice);

  const fvgs = detectFVGs(safeCandles, atr14);
  const activeBullishFvgs = fvgs.filter((f) => f.direction === 'bullish' && !f.inverted && !f.mitigated).slice(-4);
  const activeBearishFvgs = fvgs.filter((f) => f.direction === 'bearish' && !f.inverted && !f.mitigated).slice(-4);
  const ifvgs = fvgs.filter((f) => f.inverted).slice(-4);
  const orderBlocks = detectOrderBlocks(safeCandles, atr14);

  const { supports, resistances, bsl, ssl } = clusterLevels(swings, currentPrice);
  const trendLines = computeTrendLines(swings);

  // 3. Trade Signal Generator + Risk Management Engine + Lifecycle initialization
  const signal = generateTradeSignal({
    symbol,
    timeframe,
    source,
    currentPrice,
    atr14,
    ema20,
    ema50,
    ema200,
    rsi14,
    rsiState,
    structure,
    mtf,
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
    signalCandleTime: last ? last.time : 0,
  });

  return {
    symbol,
    timeframe,
    candleCount: safeCandles.length,
    lastCandleTime: last ? last.time : 0,
    currentPrice,
    source,
    atr14: atr14 !== null ? roundPriceForRef(atr14, currentPrice) : null,
    ema20: ema20 !== null ? roundPriceForRef(ema20, currentPrice) : null,
    ema50: ema50 !== null ? roundPriceForRef(ema50, currentPrice) : null,
    ema200: ema200 !== null ? roundPriceForRef(ema200, currentPrice) : null,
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
    smc: {
      rangeHigh: roundPriceForRef(rangeHigh, currentPrice),
      rangeLow: roundPriceForRef(rangeLow, currentPrice),
      equilibrium: roundPriceForRef(equilibrium, currentPrice),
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
  };
}
