import type {
  Candle,
  FairValueGap,
  LiquiditySweep,
  OrderBlock,
  PriceLevel,
  StructureEvent,
  SwingPoint,
  Timeframe,
} from '../../types/trading.ts';
import type { MarketRegime, StrategyConditionId } from '../../types/strategyLab.ts';
import {
  calculateATR,
  calculateEMA,
  calculateRSI,
} from '../engines/technicalIndicatorEngine.ts';
import {
  clusterLevels,
  detectFVGs,
  detectLiquiditySweeps,
  detectMarketStructure,
  detectOrderBlocks,
  detectSwings,
  evaluatePremiumDiscount,
} from '../engines/smartMoneyEngine.ts';
import { getTimeframeProfile } from '../engines/timeframeConfig.ts';

export interface BarFeatureSnapshot {
  index: number;
  time: number;
  candle: Candle;
  ema20: number | null;
  ema50: number | null;
  ema200: number | null;
  rsi14: number | null;
  atr14: number | null;
  atrAvg20: number | null;
  volRatio20: number; // volume / avg20 volume
  regime: MarketRegime;
  trend: 'bullish' | 'bearish' | 'ranging';
  lastEvent: StructureEvent | null;
  swings: SwingPoint[];
  fvgs: FairValueGap[];
  activeBullishFvgs: FairValueGap[];
  activeBearishFvgs: FairValueGap[];
  ifvgs: FairValueGap[];
  orderBlocks: OrderBlock[];
  supports: PriceLevel[];
  resistances: PriceLevel[];
  bsl: PriceLevel[];
  ssl: PriceLevel[];
  liquiditySweeps: LiquiditySweep[];
  zone: 'premium' | 'discount' | 'equilibrium';
  equilibrium: number;
  bullishConditions: Set<StrategyConditionId>;
  bearishConditions: Set<StrategyConditionId>;
}

export function classifyMarketRegime(params: {
  close: number;
  ema20: number | null;
  ema50: number | null;
  ema200: number | null;
  atr14: number | null;
  atrAvg20: number | null;
  trend: 'bullish' | 'bearish' | 'ranging';
}): MarketRegime {
  const { close, ema20, ema50, ema200, atr14, atrAvg20, trend } = params;
  if (atr14 !== null && atrAvg20 !== null && atrAvg20 > 0) {
    const volRatio = atr14 / atrAvg20;
    if (volRatio >= 1.55) return 'high-volatility';
    if (volRatio <= 0.65 && trend === 'ranging') return 'low-volatility';
  }

  if (ema20 !== null && ema50 !== null) {
    const spreadPct = Math.abs(ema20 - ema50) / Math.max(close, 1e-6);
    const bullStack = ema20 > ema50 && (ema200 === null || ema50 >= ema200 * 0.995);
    const bearStack = ema20 < ema50 && (ema200 === null || ema50 <= ema200 * 1.005);

    if (trend === 'bullish' && bullStack && spreadPct >= 0.0015) return 'bullish-trend';
    if (trend === 'bearish' && bearStack && spreadPct >= 0.0015) return 'bearish-trend';
    if (spreadPct < 0.0012 && trend === 'ranging') return 'sideways-range';
  }

  if (trend === 'ranging') return 'sideways-range';
  return 'transition';
}

function detectCandlestickPatterns(
  prev: Candle | undefined,
  curr: Candle
): {
  bullEngulf: boolean;
  bearEngulf: boolean;
  bullPin: boolean;
  bearPin: boolean;
} {
  const body = Math.abs(curr.close - curr.open);
  const range = Math.max(curr.high - curr.low, 1e-9);
  const upperWick = curr.high - Math.max(curr.open, curr.close);
  const lowerWick = Math.min(curr.open, curr.close) - curr.low;

  const bullPin = lowerWick >= Math.max(body * 1.6, range * 0.5) && curr.close >= curr.open * 0.998;
  const bearPin = upperWick >= Math.max(body * 1.6, range * 0.5) && curr.close <= curr.open * 1.002;

  let bullEngulf = false;
  let bearEngulf = false;
  if (prev) {
    const prevBull = prev.close > prev.open;
    const prevBear = prev.close < prev.open;
    const currBull = curr.close > curr.open;
    const currBear = curr.close < curr.open;
    bullEngulf = prevBear && currBull && curr.close >= prev.open && curr.open <= prev.close;
    bearEngulf = prevBull && currBear && curr.close <= prev.open && curr.open >= prev.close;
  }

  return { bullEngulf, bearEngulf, bullPin, bearPin };
}

/**
 * Computes strictly CAUSAL feature snapshots across chronological candles.
 * At bar index `i`, ONLY candles `0..i` are ever accessed — zero look-ahead bias!
 */
export function precomputeBarFeatureSnapshots(
  candles: Candle[],
  _symbol: string,
  timeframe: Timeframe,
  warmupBars = 55,
  windowSize = 96
): BarFeatureSnapshot[] {
  const sorted = [...candles].sort((a, b) => a.time - b.time);
  const len = sorted.length;
  if (len < warmupBars + 5) return [];

  const profile = getTimeframeProfile(timeframe);

  // Compute full causal EMA/RSI series using timeframe-calibrated periods (index t depends strictly on 0..t)
  const ema20Series = calculateEMA(sorted, profile.emaFast);
  const ema50Series = calculateEMA(sorted, profile.emaSlow);
  const ema200Series = calculateEMA(sorted, profile.emaMacro);
  const rsiSeries = calculateRSI(sorted, profile.rsiPeriod);

  const ema20Map = new Map<number, number>(ema20Series.map((p) => [p.time, p.value]));
  const ema50Map = new Map<number, number>(ema50Series.map((p) => [p.time, p.value]));
  const ema200Map = new Map<number, number>(ema200Series.map((p) => [p.time, p.value]));
  const rsiMap = new Map<number, number>(rsiSeries.map((p) => [p.time, p.value]));

  // Precompute causal True Range array for O(1) rolling ATR14 & ATR avg20
  const trArr = new Array<number>(len).fill(0);
  for (let i = 1; i < len; i++) {
    const h = sorted[i].high;
    const l = sorted[i].low;
    const pc = sorted[i - 1].close;
    trArr[i] = Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc));
  }

  const atrArr: (number | null)[] = new Array(len).fill(null);
  let trSum = 0;
  for (let i = 1; i < len; i++) {
    trSum += trArr[i];
    if (i > 14) trSum -= trArr[i - 14];
    if (i >= 14) atrArr[i] = trSum / 14;
  }

  const snapshots: BarFeatureSnapshot[] = [];

  for (let i = warmupBars; i < len; i++) {
    // STRICTLY causal slice ending at `i` (inclusive) — never reads index > i!
    const winStart = Math.max(0, i - windowSize + 1);
    const windowCandles = sorted.slice(winStart, i + 1);
    const curr = sorted[i];
    const prev = sorted[i - 1];

    const ema20 = ema20Map.get(curr.time) ?? null;
    const ema50 = ema50Map.get(curr.time) ?? null;
    const ema200 = ema200Map.get(curr.time) ?? null;
    const rsi14 = rsiMap.get(curr.time) ?? null;
    const atr14 = atrArr[i] ?? calculateATR(windowCandles, 14);

    // Causal 20-bar average ATR
    let atrSum = 0;
    let atrCount = 0;
    for (let k = Math.max(14, i - 19); k <= i; k++) {
      if (atrArr[k] !== null) {
        atrSum += atrArr[k] as number;
        atrCount++;
      }
    }
    const atrAvg20 = atrCount >= 5 ? atrSum / atrCount : atr14;

    // Causal 20-bar volume ratio
    let volSum = 0;
    let volCnt = 0;
    for (let k = Math.max(0, i - 20); k < i; k++) {
      if (sorted[k].volume > 0) {
        volSum += sorted[k].volume;
        volCnt++;
      }
    }
    const volAvg = volCnt > 0 ? volSum / volCnt : 0;
    const volRatio20 = volAvg > 0 ? curr.volume / volAvg : 1;

    // Strictly causal SMC structures on `0..i` window with timeframe-calibrated thresholds
    const swings = detectSwings(windowCandles, profile.swingLookback);
    const structure = detectMarketStructure(windowCandles, swings);
    const liquiditySweeps = detectLiquiditySweeps(windowCandles, swings, profile.sweepLookbackBars);
    const { equilibrium, zone } = evaluatePremiumDiscount(
      windowCandles,
      curr.close,
      profile.rangeLookbackBars,
      profile.eqBandRatio
    );
    const fvgs = detectFVGs(windowCandles, atr14, profile.fvgMinAtr);
    const activeBullishFvgs = fvgs.filter((f) => f.direction === 'bullish' && !f.inverted && !f.mitigated).slice(-4);
    const activeBearishFvgs = fvgs.filter((f) => f.direction === 'bearish' && !f.inverted && !f.mitigated).slice(-4);
    const ifvgs = fvgs.filter((f) => f.inverted).slice(-4);
    const orderBlocks = detectOrderBlocks(windowCandles, atr14, profile.obImpulseAtr);
    const { supports, resistances, bsl, ssl } = clusterLevels(
      swings,
      curr.close,
      profile.srClusterTolerancePct
    );

    const regime = classifyMarketRegime({
      close: curr.close,
      ema20,
      ema50,
      ema200,
      atr14,
      atrAvg20,
      trend: structure.trend,
    });

    const bullishConditions = new Set<StrategyConditionId>();
    const bearishConditions = new Set<StrategyConditionId>();

    // EMA alignment
    if (ema20 !== null && ema50 !== null) {
      if (ema20 > ema50 && curr.close > ema50) bullishConditions.add('ema_trend_aligned');
      if (ema20 < ema50 && curr.close < ema50) bearishConditions.add('ema_trend_aligned');
    }

    // EMA 200 macro filter
    if (ema200 !== null) {
      if (curr.close > ema200) bullishConditions.add('ema200_macro');
      if (curr.close < ema200) bearishConditions.add('ema200_macro');
    }

    // Structure BOS / CHoCH
    if (structure.lastEvent) {
      if (structure.lastEvent.type === 'BOS') {
        if (structure.lastEvent.direction === 'bullish') bullishConditions.add('bos_confirmed');
        else bearishConditions.add('bos_confirmed');
      } else {
        if (structure.lastEvent.direction === 'bullish') bullishConditions.add('choch_confirmed');
        else bearishConditions.add('choch_confirmed');
      }
      // Breakout & retest within last 8 bars
      const barsSinceEvent = windowCandles.length - 1 - windowCandles.findIndex((c) => c.time === structure.lastEvent!.time);
      if (barsSinceEvent >= 0 && barsSinceEvent <= 10) {
        const tol = (atr14 ?? curr.close * 0.01) * 0.9;
        if (
          structure.lastEvent.direction === 'bullish' &&
          curr.low <= structure.lastEvent.price + tol &&
          curr.close >= structure.lastEvent.price - tol * 0.4
        ) {
          bullishConditions.add('breakout_retest');
        }
        if (
          structure.lastEvent.direction === 'bearish' &&
          curr.high >= structure.lastEvent.price - tol &&
          curr.close <= structure.lastEvent.price + tol * 0.4
        ) {
          bearishConditions.add('breakout_retest');
        }
      }
    }

    // Liquidity sweeps within last 10 bars
    const recentSweepCutoff = windowCandles[Math.max(0, windowCandles.length - 10)].time;
    const recentBullSweep = liquiditySweeps.some((s) => s.direction === 'bullish' && s.time >= recentSweepCutoff);
    const recentBearSweep = liquiditySweeps.some((s) => s.direction === 'bearish' && s.time >= recentSweepCutoff);
    if (recentBullSweep) bullishConditions.add('liquidity_sweep_confirmed');
    if (recentBearSweep) bearishConditions.add('liquidity_sweep_confirmed');

    // FVGs & IFVGs
    if (activeBullishFvgs.length > 0) bullishConditions.add('fvg_present');
    if (activeBearishFvgs.length > 0) bearishConditions.add('fvg_present');
    if (ifvgs.some((f) => f.direction === 'bullish')) bullishConditions.add('ifvg_present');
    if (ifvgs.some((f) => f.direction === 'bearish')) bearishConditions.add('ifvg_present');

    // Order Blocks
    if (orderBlocks.some((o) => o.direction === 'bullish' && !o.mitigated)) bullishConditions.add('order_block_present');
    if (orderBlocks.some((o) => o.direction === 'bearish' && !o.mitigated)) bearishConditions.add('order_block_present');

    // RSI momentum & reversal (calibrated thresholds per timeframe)
    if (rsi14 !== null) {
      if (rsi14 >= profile.rsiBullFloor && rsi14 < profile.rsiBullCap) bullishConditions.add('rsi_momentum');
      if (rsi14 <= profile.rsiBearCap && rsi14 > profile.rsiBearFloor) bearishConditions.add('rsi_momentum');
      if (rsi14 <= 38) bullishConditions.add('rsi_reversal');
      if (rsi14 >= 62) bearishConditions.add('rsi_reversal');
    }

    // Volume expansion (directional bias by current bar close vs open)
    if (volRatio20 >= 1.25) {
      if (curr.close >= curr.open) bullishConditions.add('volume_expansion');
      else bearishConditions.add('volume_expansion');
    }

    // S/R reaction
    const srTol = (atr14 ?? curr.close * 0.01) * 0.75;
    if (supports.some((s) => Math.abs(curr.low - s.price) <= srTol && curr.close > s.price)) {
      bullishConditions.add('sr_reaction');
    }
    if (resistances.some((r) => Math.abs(curr.high - r.price) <= srTol && curr.close < r.price)) {
      bearishConditions.add('sr_reaction');
    }

    // Premium / Discount zone
    if (zone === 'discount') bullishConditions.add('discount_premium_zone');
    if (zone === 'premium') bearishConditions.add('discount_premium_zone');

    // Candlestick patterns
    const pat = detectCandlestickPatterns(prev, curr);
    if (pat.bullEngulf) bullishConditions.add('engulfing_pattern');
    if (pat.bearEngulf) bearishConditions.add('engulfing_pattern');
    if (pat.bullPin) bullishConditions.add('pinbar_rejection');
    if (pat.bearPin) bearishConditions.add('pinbar_rejection');

    // Volatility regime conditions
    if (atr14 !== null && atrAvg20 !== null && atrAvg20 > 0) {
      if (atr14 / atrAvg20 >= 1.2) {
        if (curr.close > curr.open) bullishConditions.add('volatility_expansion');
        if (curr.close < curr.open) bearishConditions.add('volatility_expansion');
      }
      if (atr14 / atrAvg20 <= 0.8) {
        bullishConditions.add('low_volatility_squeeze');
        bearishConditions.add('low_volatility_squeeze');
      }
    }

    snapshots.push({
      index: i,
      time: curr.time,
      candle: curr,
      ema20,
      ema50,
      ema200,
      rsi14,
      atr14,
      atrAvg20,
      volRatio20,
      regime,
      trend: structure.trend,
      lastEvent: structure.lastEvent,
      swings,
      fvgs,
      activeBullishFvgs,
      activeBearishFvgs,
      ifvgs,
      orderBlocks,
      supports,
      resistances,
      bsl,
      ssl,
      liquiditySweeps,
      zone,
      equilibrium,
      bullishConditions,
      bearishConditions,
    });
  }

  return snapshots;
}
