import type {
  Candle,
  FairValueGap,
  LiquiditySweep,
  MultiTimeframeStructure,
  OrderBlock,
  PriceLevel,
  StructureEvent,
  SwingPoint,
  Timeframe,
  TrendLineAnchor,
} from '../../types/trading.ts';
import { calculateEMA } from './technicalIndicatorEngine.ts';

export function getHigherTimeframe(tf: Timeframe): Timeframe | null {
  switch (tf) {
    case '1m':
      return '5m';
    case '5m':
      return '15m';
    case '15m':
      return '1h';
    case '30m':
      return '1h';
    case '1h':
      return '4h';
    case '4h':
      return '1d';
    case '1d':
      return '1w';
    case '1w':
      return null;
  }
}

export function getContextualHigherTimeframes(tf: Timeframe): Timeframe[] {
  switch (tf) {
    case '1m':
      return ['5m', '15m'];
    case '5m':
      return ['15m', '1h'];
    case '15m':
      return ['1h', '4h'];
    case '30m':
      return ['1h', '4h'];
    case '1h':
      return ['4h', '1d'];
    case '4h':
      return ['1d', '1w'];
    case '1d':
      return ['1w'];
    case '1w':
      return [];
  }
}

export function detectSwings(candles: Candle[], lookback = 3): SwingPoint[] {
  const swings: SwingPoint[] = [];
  for (let i = lookback; i < candles.length - lookback; i++) {
    const c = candles[i];
    let isHigh = true;
    let isLow = true;
    for (let j = i - lookback; j <= i + lookback; j++) {
      if (j === i) continue;
      if (candles[j].high >= c.high) isHigh = false;
      if (candles[j].low <= c.low) isLow = false;
    }
    if (isHigh) {
      swings.push({ time: c.time, price: c.high, index: i, type: 'high', label: 'SH' });
    }
    if (isLow) {
      swings.push({ time: c.time, price: c.low, index: i, type: 'low', label: 'SL' });
    }
  }

  let lastHigh: number | null = null;
  let lastLow: number | null = null;
  for (const s of swings) {
    if (s.type === 'high') {
      if (lastHigh !== null) s.label = s.price > lastHigh ? 'HH' : 'LH';
      lastHigh = s.price;
    } else {
      if (lastLow !== null) s.label = s.price > lastLow ? 'HL' : 'LL';
      lastLow = s.price;
    }
  }
  return swings;
}

export function detectMarketStructure(candles: Candle[], swings: SwingPoint[]) {
  const events: StructureEvent[] = [];
  let trend: 'bullish' | 'bearish' | 'ranging' = 'ranging';

  let swingIdx = 0;
  let activeHigh: SwingPoint | null = null;
  let activeLow: SwingPoint | null = null;
  const brokenHighIndices = new Set<number>();
  const brokenLowIndices = new Set<number>();

  for (let i = 0; i < candles.length; i++) {
    while (swingIdx < swings.length && swings[swingIdx].index < i) {
      const s = swings[swingIdx];
      if (s.type === 'high') activeHigh = s;
      else activeLow = s;
      swingIdx++;
    }

    const c = candles[i];
    if (activeHigh && !brokenHighIndices.has(activeHigh.index) && c.close > activeHigh.price) {
      brokenHighIndices.add(activeHigh.index);
      const isChoch = trend === 'bearish';
      events.push({
        type: isChoch ? 'CHoCH' : 'BOS',
        direction: 'bullish',
        time: c.time,
        price: activeHigh.price,
        brokenLevelTime: activeHigh.time,
      });
      trend = 'bullish';
    } else if (activeLow && !brokenLowIndices.has(activeLow.index) && c.close < activeLow.price) {
      brokenLowIndices.add(activeLow.index);
      const isChoch = trend === 'bullish';
      events.push({
        type: isChoch ? 'CHoCH' : 'BOS',
        direction: 'bearish',
        time: c.time,
        price: activeLow.price,
        brokenLevelTime: activeLow.time,
      });
      trend = 'bearish';
    }
  }

  return {
    trend,
    lastEvent: events.length ? events[events.length - 1] : null,
    events: events.slice(-10),
    swings: swings.slice(-18),
  };
}

/**
 * Detects genuine liquidity sweeps: price wicks beyond a prior swing high/low
 * (taking out BSL or SSL resting stops) and closes back inside the range.
 */
export function detectLiquiditySweeps(
  candles: Candle[],
  swings: SwingPoint[],
  lookbackBars = 40
): LiquiditySweep[] {
  if (candles.length < 10 || swings.length === 0) return [];
  const sweeps: LiquiditySweep[] = [];
  const startIdx = Math.max(0, candles.length - lookbackBars);
  const seenKey = new Set<string>();

  for (let i = startIdx; i < candles.length; i++) {
    const c = candles[i];
    const priorHighs = swings.filter((s) => s.type === 'high' && s.index < i - 1);
    const priorLows = swings.filter((s) => s.type === 'low' && s.index < i - 1);

    // Bearish BSL sweep: wick pierces above a prior swing high, closes back below it
    const recentHigh = priorHighs.length ? priorHighs[priorHighs.length - 1] : null;
    if (recentHigh && c.high > recentHigh.price && c.close < recentHigh.price) {
      const key = `bsl-${recentHigh.index}-${c.time}`;
      if (!seenKey.has(key)) {
        seenKey.add(key);
        sweeps.push({
          id: `sweep-${key}`,
          direction: 'bearish',
          kind: 'bsl-sweep',
          time: c.time,
          sweptPrice: recentHigh.price,
          wickExtreme: c.high,
          closePrice: c.close,
          label: 'BSL Sweep',
        });
      }
    }

    // Bullish SSL sweep: wick pierces below a prior swing low, closes back above it
    const recentLow = priorLows.length ? priorLows[priorLows.length - 1] : null;
    if (recentLow && c.low < recentLow.price && c.close > recentLow.price) {
      const key = `ssl-${recentLow.index}-${c.time}`;
      if (!seenKey.has(key)) {
        seenKey.add(key);
        sweeps.push({
          id: `sweep-${key}`,
          direction: 'bullish',
          kind: 'ssl-sweep',
          time: c.time,
          sweptPrice: recentLow.price,
          wickExtreme: c.low,
          closePrice: c.close,
          label: 'SSL Sweep',
        });
      }
    }
  }

  return sweeps.slice(-6);
}

export function detectFVGs(candles: Candle[], atr: number | null, minAtrRatio = 0.12): FairValueGap[] {
  const minGap = atr ? atr * minAtrRatio : 0;
  const fvgs: FairValueGap[] = [];
  const start = Math.max(2, candles.length - 140);

  for (let i = start; i < candles.length; i++) {
    const c0 = candles[i - 2];
    const c2 = candles[i];
    // Bullish FVG: c2.low > c0.high
    if (c2.low - c0.high > minGap && c2.low > c0.high) {
      let mitigated = false;
      let inverted = false;
      let inversionTime: number | undefined;
      for (let j = i + 1; j < candles.length; j++) {
        if (candles[j].low <= c0.high) mitigated = true;
        if (!inverted && candles[j].close < c0.high) {
          inverted = true;
          inversionTime = candles[j].time;
        }
      }
      fvgs.push({
        id: `bfvg-${c0.time}`,
        direction: 'bullish',
        startTime: c0.time,
        endTime: candles[candles.length - 1].time,
        top: c2.low,
        bottom: c0.high,
        mitigated,
        inverted,
        inversionTime,
      });
    }
    // Bearish FVG: c0.low > c2.high
    if (c0.low - c2.high > minGap && c0.low > c2.high) {
      let mitigated = false;
      let inverted = false;
      let inversionTime: number | undefined;
      for (let j = i + 1; j < candles.length; j++) {
        if (candles[j].high >= c0.low) mitigated = true;
        if (!inverted && candles[j].close > c0.low) {
          inverted = true;
          inversionTime = candles[j].time;
        }
      }
      fvgs.push({
        id: `sfvg-${c0.time}`,
        direction: 'bearish',
        startTime: c0.time,
        endTime: candles[candles.length - 1].time,
        top: c0.low,
        bottom: c2.high,
        mitigated,
        inverted,
        inversionTime,
      });
    }
  }
  return fvgs;
}

export function detectOrderBlocks(candles: Candle[], atr: number | null, impulseAtrRatio = 1.45): OrderBlock[] {
  const blocks: OrderBlock[] = [];
  const start = Math.max(2, candles.length - 120);
  const impulseThreshold = atr ? atr * impulseAtrRatio : 0;

  for (let i = start; i < candles.length - 2; i++) {
    const prev = candles[i];
    const next1 = candles[i + 1];
    const next2 = candles[i + 2];
    const refPrice = prev.close || 1;

    // Bullish OB: bearish candle followed by strong bullish displacement
    if (prev.close < prev.open) {
      const move = next2.close - prev.high;
      if (move > impulseThreshold && next1.close > prev.high && next2.close > next1.high * 0.995) {
        let mitigated = false;
        for (let j = i + 3; j < candles.length; j++) {
          if (candles[j].low <= prev.high && candles[j].close < prev.low) {
            mitigated = true;
            break;
          }
        }
        blocks.push({
          id: `bob-${prev.time}`,
          direction: 'bullish',
          time: prev.time,
          top: prev.high,
          bottom: prev.low,
          mitigated,
          impulseMagnitudePct: (move / refPrice) * 100,
        });
      }
    }

    // Bearish OB: bullish candle followed by strong bearish displacement
    if (prev.close > prev.open) {
      const move = prev.low - next2.close;
      if (move > impulseThreshold && next1.close < prev.low && next2.close < next1.low * 1.005) {
        let mitigated = false;
        for (let j = i + 3; j < candles.length; j++) {
          if (candles[j].high >= prev.low && candles[j].close > prev.high) {
            mitigated = true;
            break;
          }
        }
        blocks.push({
          id: `sob-${prev.time}`,
          direction: 'bearish',
          time: prev.time,
          top: prev.high,
          bottom: prev.low,
          mitigated,
          impulseMagnitudePct: (move / refPrice) * 100,
        });
      }
    }
  }

  return blocks.filter((b) => !b.mitigated).slice(-6);
}

export function clusterLevels(
  swings: SwingPoint[],
  currentPrice: number,
  tolerancePct = 0.0045
): { supports: PriceLevel[]; resistances: PriceLevel[]; bsl: PriceLevel[]; ssl: PriceLevel[] } {
  const cluster = (pts: SwingPoint[], kind: PriceLevel['kind'], labelPrefix: string): PriceLevel[] => {
    const groups: { prices: number[]; lastTime: number }[] = [];
    for (const p of pts) {
      const match = groups.find((g) => {
        const avg = g.prices.reduce((a, b) => a + b, 0) / g.prices.length;
        return Math.abs(p.price - avg) / avg <= tolerancePct;
      });
      if (match) {
        match.prices.push(p.price);
        if (p.time > match.lastTime) match.lastTime = p.time;
      } else {
        groups.push({ prices: [p.price], lastTime: p.time });
      }
    }
    return groups
      .map((g) => ({
        price: g.prices.reduce((a, b) => a + b, 0) / g.prices.length,
        kind,
        touches: g.prices.length,
        lastTime: g.lastTime,
        label: labelPrefix,
      }))
      .sort((a, b) => b.touches - a.touches || Math.abs(a.price - currentPrice) - Math.abs(b.price - currentPrice));
  };

  const highs = swings.filter((s) => s.type === 'high');
  const lows = swings.filter((s) => s.type === 'low');

  const resistances = cluster(
    highs.filter((h) => h.price >= currentPrice * (1 - tolerancePct)),
    'resistance',
    'RES'
  ).slice(0, 3);

  const supports = cluster(
    lows.filter((l) => l.price <= currentPrice * (1 + tolerancePct)),
    'support',
    'SUP'
  ).slice(0, 3);

  const bslCandidates = cluster(highs.filter((h) => h.price > currentPrice), 'buy-side-liquidity', 'BSL');
  const sslCandidates = cluster(lows.filter((l) => l.price < currentPrice), 'sell-side-liquidity', 'SSL');

  const bsl = bslCandidates
    .sort((a, b) => b.touches - a.touches || a.price - b.price)
    .slice(0, 2);
  const ssl = sslCandidates
    .sort((a, b) => b.touches - a.touches || b.price - a.price)
    .slice(0, 2);

  return { supports, resistances, bsl, ssl };
}

export function computeTrendLines(swings: SwingPoint[]): TrendLineAnchor[] {
  const lines: TrendLineAnchor[] = [];
  const lows = swings.filter((s) => s.type === 'low');
  const highs = swings.filter((s) => s.type === 'high');

  if (lows.length >= 2) {
    const recent = lows.slice(-4);
    for (let i = recent.length - 1; i >= 1; i--) {
      if (recent[i].price > recent[i - 1].price) {
        lines.push({
          direction: 'ascending',
          startTime: recent[i - 1].time,
          startPrice: recent[i - 1].price,
          endTime: recent[i].time,
          endPrice: recent[i].price,
        });
        break;
      }
    }
  }

  if (highs.length >= 2) {
    const recent = highs.slice(-4);
    for (let i = recent.length - 1; i >= 1; i--) {
      if (recent[i].price < recent[i - 1].price) {
        lines.push({
          direction: 'descending',
          startTime: recent[i - 1].time,
          startPrice: recent[i - 1].price,
          endTime: recent[i].time,
          endPrice: recent[i].price,
        });
        break;
      }
    }
  }

  return lines;
}

export function evaluatePremiumDiscount(
  candles: Candle[],
  currentPrice: number,
  rangeLookback = 60,
  eqBandRatio = 0.08
) {
  const lookbackRange = candles.slice(-rangeLookback);
  const rangeHigh = lookbackRange.length ? Math.max(...lookbackRange.map((c) => c.high)) : currentPrice;
  const rangeLow = lookbackRange.length ? Math.min(...lookbackRange.map((c) => c.low)) : currentPrice;
  const equilibrium = (rangeHigh + rangeLow) / 2;
  const rangeHeight = Math.max(rangeHigh - rangeLow, 0);
  // Relative dead-zone around equilibrium (fixes 1M/5M being permanently stuck in equilibrium!)
  const halfBand = rangeHeight > 0 ? rangeHeight * eqBandRatio : equilibrium * 0.001;
  const zone: 'premium' | 'discount' | 'equilibrium' =
    currentPrice > equilibrium + halfBand
      ? 'premium'
      : currentPrice < equilibrium - halfBand
        ? 'discount'
        : 'equilibrium';
  return { rangeHigh, rangeLow, equilibrium, zone };
}

export function analyzeHigherTimeframeStructure(
  higherTimeframe: Timeframe | null,
  htfCandles: Candle[],
  lowerTrend: 'bullish' | 'bearish' | 'ranging'
): MultiTimeframeStructure {
  if (!higherTimeframe) {
    return {
      higherTimeframe: null,
      trend: 'unavailable',
      lastEvent: null,
      ema20: null,
      ema50: null,
      currentPrice: null,
      alignedWithLower: null,
      available: false,
      note: 'Weekly is the highest supported timeframe.',
    };
  }
  if (htfCandles.length < 25) {
    return {
      higherTimeframe,
      trend: 'unavailable',
      lastEvent: null,
      ema20: null,
      ema50: null,
      currentPrice: null,
      alignedWithLower: null,
      available: false,
      note: `Higher timeframe (${higherTimeframe.toUpperCase()}) candles unavailable or insufficient.`,
    };
  }

  const sorted = [...htfCandles].sort((a, b) => a.time - b.time);
  const swings = detectSwings(sorted, 3);
  const structure = detectMarketStructure(sorted, swings);
  const ema20Arr = calculateEMA(sorted, 20);
  const ema50Arr = calculateEMA(sorted, 50);
  const ema20 = ema20Arr.length ? ema20Arr[ema20Arr.length - 1].value : null;
  const ema50 = ema50Arr.length ? ema50Arr[ema50Arr.length - 1].value : null;
  const currentPrice = sorted[sorted.length - 1].close;

  const alignedWithLower =
    lowerTrend === 'ranging' || structure.trend === 'ranging'
      ? null
      : lowerTrend === structure.trend;

  const note =
    alignedWithLower === true
      ? `HTF (${higherTimeframe.toUpperCase()}) ${structure.trend} structure aligns with LTF bias.`
      : alignedWithLower === false
        ? `Counter-trend caution: HTF (${higherTimeframe.toUpperCase()}) is ${structure.trend} vs LTF ${lowerTrend}.`
        : `HTF (${higherTimeframe.toUpperCase()}) structure is ${structure.trend}.`;

  return {
    higherTimeframe,
    trend: structure.trend,
    lastEvent: structure.lastEvent,
    ema20,
    ema50,
    currentPrice,
    alignedWithLower,
    available: true,
    note,
  };
}
