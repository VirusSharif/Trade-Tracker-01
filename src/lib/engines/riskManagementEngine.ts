import type {
  FairValueGap,
  OrderBlock,
  PriceLevel,
  SignalSetup,
  SignalValidationReport,
  SmartEntryZone,
  SwingPoint,
  Timeframe,
} from '../../types/trading.ts';

export function roundPriceForRef(value: number, reference: number): number {
  if (!Number.isFinite(value)) return 0;
  const abs = Math.abs(reference);
  const decimals = abs >= 1000 ? 2 : abs >= 10 ? 3 : abs >= 1 ? 4 : abs >= 0.01 ? 5 : 6;
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

export interface ComputedLevels {
  entryPrice: number;
  stopLoss: number;
  tp1: number;
  tp2: number;
  tp3: number;
  rr1: number;
  rr2: number;
  rr3: number;
  riskReward: number;
  slAnchorLabel?: string;
  tpBasis?: { tp1: string; tp2: string; tp3: string };
}

/**
 * Computes strictly ordered Entry, Stop Loss, TP1, TP2, TP3 and per-target R:R
 * anchored to the planned retracement entry zone, real structural invalidation + ATR buffer,
 * and liquidity/swing/S&R/FVG targets.
 */
export interface TimeframeRiskConfig {
  slAtrBuffer?: number;
  minRiskAtr?: number;
  maxRiskAtr?: number;
}

export function computeTradeLevels(params: {
  action: 'BUY' | 'SELL' | 'WAIT';
  currentPrice: number;
  entryPrice?: number;
  entryZone?: SmartEntryZone | null;
  atr14: number | null;
  supports: PriceLevel[];
  resistances: PriceLevel[];
  bsl: PriceLevel[];
  ssl: PriceLevel[];
  orderBlocks?: OrderBlock[];
  swings?: SwingPoint[];
  fvgs?: FairValueGap[];
  riskConfig?: TimeframeRiskConfig;
}): ComputedLevels {
  const {
    action,
    currentPrice,
    entryZone,
    atr14,
    supports,
    resistances,
    bsl,
    ssl,
    orderBlocks = [],
    swings = [],
    fvgs = [],
    riskConfig,
  } = params;

  const refPrice = params.entryPrice && params.entryPrice > 0 ? params.entryPrice : currentPrice;

  if (action === 'WAIT' || !Number.isFinite(refPrice) || refPrice <= 0) {
    return {
      entryPrice: 0,
      stopLoss: 0,
      tp1: 0,
      tp2: 0,
      tp3: 0,
      rr1: 0,
      rr2: 0,
      rr3: 0,
      riskReward: 0,
    };
  }

  const atr = atr14 && atr14 > 0 ? atr14 : refPrice * 0.015;
  const slBufMult = riskConfig?.slAtrBuffer ?? 0.35;
  const minRiskMult = riskConfig?.minRiskAtr ?? 0.65;
  const maxRiskMult = riskConfig?.maxRiskAtr ?? 3.2;
  const atrBuffer = atr * slBufMult; // Timeframe-calibrated invalidation buffer
  const minRisk = Math.max(atr * minRiskMult, refPrice * 0.0004);
  const maxRisk = Math.max(atr * maxRiskMult, minRisk * 2);
  const minStep = Math.max(atr * 0.1, refPrice * 0.0002);
  const entryPrice = roundPriceForRef(refPrice, refPrice);

  const pickNearestTarget = (
    candidates: { price: number; label: string }[],
    minDist: number,
    maxDist: number,
    isLong: boolean
  ): { price: number; label: string } | null => {
    const filtered = candidates
      .filter((c) => {
        if (!Number.isFinite(c.price) || c.price <= 0) return false;
        const dist = isLong ? c.price - entryPrice : entryPrice - c.price;
        return dist >= minDist && dist <= maxDist;
      })
      .sort((a, b) =>
        isLong ? a.price - b.price : b.price - a.price
      );
    return filtered[0] ?? null;
  };

  if (action === 'BUY') {
    // 1. Structural SL Invalidation candidates strictly below Entry
    const slCandidates: { price: number; label: string }[] = [];

    if (entryZone?.source === 'order-block' && entryZone.low < entryPrice) {
      slCandidates.push({
        price: entryZone.low - atrBuffer,
        label: 'Bullish Order Block low - 0.35 ATR',
      });
    } else if (entryZone?.source === 'fvg' && entryZone.low < entryPrice) {
      slCandidates.push({
        price: entryZone.low - atrBuffer * 1.1,
        label: 'Bullish FVG boundary - 0.39 ATR',
      });
    }

    const bullObsBelow = orderBlocks
      .filter((o) => o.direction === 'bullish' && !o.mitigated && o.bottom < entryPrice)
      .sort((a, b) => b.bottom - a.bottom);
    if (bullObsBelow[0]) {
      slCandidates.push({
        price: bullObsBelow[0].bottom - atrBuffer,
        label: 'Bullish Order Block low - 0.35 ATR',
      });
    }

    const swingLowsBelow = swings
      .filter((s) => s.type === 'low' && s.price < entryPrice)
      .sort((a, b) => b.price - a.price);
    if (swingLowsBelow[0]) {
      slCandidates.push({
        price: swingLowsBelow[0].price - atrBuffer,
        label: `${swingLowsBelow[0].label} swing low - 0.35 ATR`,
      });
    }

    const supportsBelow = supports
      .filter((s) => s.price < entryPrice)
      .sort((a, b) => b.price - a.price);
    if (supportsBelow[0]) {
      slCandidates.push({
        price: supportsBelow[0].price - atrBuffer,
        label: 'Support level - 0.35 ATR',
      });
    }

    // Choose nearest valid structural invalidation within [minRisk, maxRisk]
    const validSlCandidates = slCandidates.filter((c) => {
      const d = entryPrice - c.price;
      return d >= minRisk && d <= maxRisk;
    });

    let rawSl: number;
    let slAnchorLabel: string;
    if (validSlCandidates.length > 0) {
      // Pick closest reasonable invalidation to keep risk tight yet structurally protected
      validSlCandidates.sort((a, b) => b.price - a.price);
      rawSl = validSlCandidates[0].price;
      slAnchorLabel = validSlCandidates[0].label;
    } else if (slCandidates.length > 0) {
      const nearest = slCandidates.sort((a, b) => b.price - a.price)[0];
      const dist = entryPrice - nearest.price;
      if (dist > maxRisk) {
        rawSl = entryPrice - maxRisk;
        slAnchorLabel = `Capped 3.2 ATR (beyond ${nearest.label})`;
      } else {
        rawSl = entryPrice - Math.max(atr * 1.15, minRisk);
        slAnchorLabel = 'ATR-buffered invalidation (1.15 ATR)';
      }
    } else {
      rawSl = entryPrice - Math.max(atr * 1.4, minRisk);
      slAnchorLabel = 'Volatility-based stop (1.4 ATR)';
    }

    let stopLoss = roundPriceForRef(Math.max(rawSl, entryPrice * 0.7), refPrice);
    if (stopLoss >= entryPrice - minStep) {
      stopLoss = roundPriceForRef(entryPrice - minRisk, refPrice);
    }
    const risk = Math.max(entryPrice - stopLoss, minStep * 2);

    // 2. Take Profit structural targets strictly above Entry
    const tpCandidates: { price: number; label: string }[] = [
      ...resistances.map((r) => ({ price: r.price, label: 'Resistance zone' })),
      ...bsl.map((l) => ({ price: l.price, label: 'Buy-side liquidity pool' })),
      ...swings
        .filter((s) => s.type === 'high' && s.price > entryPrice)
        .map((s) => ({ price: s.price, label: `Swing high (${s.label})` })),
      ...fvgs
        .filter((f) => f.direction === 'bearish' && !f.mitigated && f.bottom > entryPrice)
        .map((f) => ({ price: f.bottom, label: 'Opposing bearish FVG' })),
    ];

    const t1 = pickNearestTarget(tpCandidates, risk * 1.0, risk * 1.85, true);
    let tp1 = roundPriceForRef(t1 ? t1.price : entryPrice + risk * 1.25, refPrice);
    const tp1Basis = t1 ? t1.label : '1.25R measured target';
    if (tp1 <= entryPrice + minStep) tp1 = roundPriceForRef(entryPrice + risk * 1.25, refPrice);

    const tp1Dist = tp1 - entryPrice;
    const t2 = pickNearestTarget(tpCandidates, Math.max(risk * 1.8, tp1Dist + risk * 0.45), risk * 2.85, true);
    let tp2 = roundPriceForRef(t2 ? t2.price : entryPrice + risk * 2.1, refPrice);
    const tp2Basis = t2 ? t2.label : '2.10R measured target';
    if (tp2 <= tp1 + minStep) tp2 = roundPriceForRef(tp1 + risk * 0.85, refPrice);

    const tp2Dist = tp2 - entryPrice;
    const t3 = pickNearestTarget(tpCandidates, Math.max(risk * 2.6, tp2Dist + risk * 0.5), risk * 5.0, true);
    let tp3 = roundPriceForRef(t3 ? t3.price : entryPrice + risk * 3.1, refPrice);
    const tp3Basis = t3 ? t3.label : '3.10R extension target';
    if (tp3 <= tp2 + minStep) tp3 = roundPriceForRef(tp2 + risk * 1.0, refPrice);

    const rr1 = Number(((tp1 - entryPrice) / risk).toFixed(2));
    const rr2 = Number(((tp2 - entryPrice) / risk).toFixed(2));
    const rr3 = Number(((tp3 - entryPrice) / risk).toFixed(2));

    return {
      entryPrice,
      stopLoss,
      tp1,
      tp2,
      tp3,
      rr1,
      rr2,
      rr3,
      riskReward: rr2,
      slAnchorLabel,
      tpBasis: { tp1: tp1Basis, tp2: tp2Basis, tp3: tp3Basis },
    };
  }

  // SELL / SHORT
  const slCandidates: { price: number; label: string }[] = [];

  if (entryZone?.source === 'order-block' && entryZone.high > entryPrice) {
    slCandidates.push({
      price: entryZone.high + atrBuffer,
      label: 'Bearish Order Block high + 0.35 ATR',
    });
  } else if (entryZone?.source === 'fvg' && entryZone.high > entryPrice) {
    slCandidates.push({
      price: entryZone.high + atrBuffer * 1.1,
      label: 'Bearish FVG boundary + 0.39 ATR',
    });
  }

  const bearObsAbove = orderBlocks
    .filter((o) => o.direction === 'bearish' && !o.mitigated && o.top > entryPrice)
    .sort((a, b) => a.top - b.top);
  if (bearObsAbove[0]) {
    slCandidates.push({
      price: bearObsAbove[0].top + atrBuffer,
      label: 'Bearish Order Block high + 0.35 ATR',
    });
  }

  const swingHighsAbove = swings
    .filter((s) => s.type === 'high' && s.price > entryPrice)
    .sort((a, b) => a.price - b.price);
  if (swingHighsAbove[0]) {
    slCandidates.push({
      price: swingHighsAbove[0].price + atrBuffer,
      label: `${swingHighsAbove[0].label} swing high + 0.35 ATR`,
    });
  }

  const resistancesAbove = resistances
    .filter((r) => r.price > entryPrice)
    .sort((a, b) => a.price - b.price);
  if (resistancesAbove[0]) {
    slCandidates.push({
      price: resistancesAbove[0].price + atrBuffer,
      label: 'Resistance level + 0.35 ATR',
    });
  }

  const validSlCandidates = slCandidates.filter((c) => {
    const d = c.price - entryPrice;
    return d >= minRisk && d <= maxRisk;
  });

  let rawSl: number;
  let slAnchorLabel: string;
  if (validSlCandidates.length > 0) {
    validSlCandidates.sort((a, b) => a.price - b.price);
    rawSl = validSlCandidates[0].price;
    slAnchorLabel = validSlCandidates[0].label;
  } else if (slCandidates.length > 0) {
    const nearest = slCandidates.sort((a, b) => a.price - b.price)[0];
    const dist = nearest.price - entryPrice;
    if (dist > maxRisk) {
      rawSl = entryPrice + maxRisk;
      slAnchorLabel = `Capped 3.2 ATR (beyond ${nearest.label})`;
    } else {
      rawSl = entryPrice + Math.max(atr * 1.15, minRisk);
      slAnchorLabel = 'ATR-buffered invalidation (1.15 ATR)';
    }
  } else {
    rawSl = entryPrice + Math.max(atr * 1.4, minRisk);
    slAnchorLabel = 'Volatility-based stop (1.4 ATR)';
  }

  let stopLoss = roundPriceForRef(Math.min(rawSl, entryPrice * 1.3), refPrice);
  if (stopLoss <= entryPrice + minStep) {
    stopLoss = roundPriceForRef(entryPrice + minRisk, refPrice);
  }
  const risk = Math.max(stopLoss - entryPrice, minStep * 2);

  const tpCandidates: { price: number; label: string }[] = [
    ...supports.map((s) => ({ price: s.price, label: 'Support zone' })),
    ...ssl.map((l) => ({ price: l.price, label: 'Sell-side liquidity pool' })),
    ...swings
      .filter((s) => s.type === 'low' && s.price < entryPrice)
      .map((s) => ({ price: s.price, label: `Swing low (${s.label})` })),
    ...fvgs
      .filter((f) => f.direction === 'bullish' && !f.mitigated && f.top < entryPrice)
      .map((f) => ({ price: f.top, label: 'Opposing bullish FVG' })),
  ];

  const t1 = pickNearestTarget(tpCandidates, risk * 1.0, risk * 1.85, false);
  let tp1 = roundPriceForRef(Math.max(t1 ? t1.price : entryPrice - risk * 1.25, minStep * 3), refPrice);
  const tp1Basis = t1 ? t1.label : '1.25R measured target';
  if (tp1 >= entryPrice - minStep) tp1 = roundPriceForRef(Math.max(entryPrice - risk * 1.25, minStep * 3), refPrice);

  const tp1Dist = entryPrice - tp1;
  const t2 = pickNearestTarget(tpCandidates, Math.max(risk * 1.8, tp1Dist + risk * 0.45), risk * 2.85, false);
  let tp2 = roundPriceForRef(Math.max(t2 ? t2.price : entryPrice - risk * 2.1, minStep * 2), refPrice);
  const tp2Basis = t2 ? t2.label : '2.10R measured target';
  if (tp2 >= tp1 - minStep) tp2 = roundPriceForRef(Math.max(tp1 - risk * 0.85, minStep * 2), refPrice);

  const tp2Dist = entryPrice - tp2;
  const t3 = pickNearestTarget(tpCandidates, Math.max(risk * 2.6, tp2Dist + risk * 0.5), risk * 5.0, false);
  let tp3 = roundPriceForRef(Math.max(t3 ? t3.price : entryPrice - risk * 3.1, minStep), refPrice);
  const tp3Basis = t3 ? t3.label : '3.10R extension target';
  if (tp3 >= tp2 - minStep) tp3 = roundPriceForRef(Math.max(tp2 - risk * 1.0, minStep), refPrice);

  const rr1 = Number(((entryPrice - tp1) / risk).toFixed(2));
  const rr2 = Number(((entryPrice - tp2) / risk).toFixed(2));
  const rr3 = Number(((entryPrice - tp3) / risk).toFixed(2));

  return {
    entryPrice,
    stopLoss,
    tp1,
    tp2,
    tp3,
    rr1,
    rr2,
    rr3,
    riskReward: rr2,
    slAnchorLabel,
    tpBasis: { tp1: tp1Basis, tp2: tp2Basis, tp3: tp3Basis },
  };
}

/**
 * Strictly validates a trading signal before display or chart position box rendering.
 * LONG:  0 < SL < Entry < TP1 < TP2 < TP3
 * SHORT: 0 < TP3 < TP2 < TP1 < Entry < SL
 * Also checks entry proximity to current market price and symbol/timeframe match.
 */
export function validateSignalLevels(
  signal: Pick<
    SignalSetup,
    'action' | 'entryPrice' | 'stopLoss' | 'tp1' | 'tp2' | 'tp3' | 'timeframe' | 'symbol'
  >,
  expected: { symbol: string; timeframe: Timeframe; currentPrice: number; maxEntryDeviationPct?: number }
): SignalValidationReport {
  const errors: string[] = [];
  const symbolVerified = !signal.symbol || signal.symbol === expected.symbol;
  const timeframeVerified = signal.timeframe === expected.timeframe;

  if (!symbolVerified) {
    errors.push(`Signal symbol ${signal.symbol} does not match active symbol ${expected.symbol}.`);
  }
  if (!timeframeVerified) {
    errors.push(`Signal timeframe ${signal.timeframe} does not match active timeframe ${expected.timeframe}.`);
  }

  if (signal.action === 'WAIT') {
    if (
      signal.stopLoss !== 0 ||
      signal.tp1 !== 0 ||
      signal.tp2 !== 0 ||
      signal.tp3 !== 0 ||
      signal.entryPrice !== 0
    ) {
      errors.push('WAIT signal must not carry fabricated Entry, Stop Loss, or Take Profit levels.');
    }
    return {
      valid: errors.length === 0,
      errors,
      riskDistance: 0,
      entryDeviationPct: 0,
      symbolVerified,
      timeframeVerified,
    };
  }

  const levels = [signal.entryPrice, signal.stopLoss, signal.tp1, signal.tp2, signal.tp3];
  if (levels.some((v) => !Number.isFinite(v) || v <= 0)) {
    errors.push('All five trade levels (Entry, SL, TP1, TP2, TP3) must be positive finite prices.');
  }

  if (signal.action === 'BUY') {
    if (!(signal.stopLoss < signal.entryPrice)) {
      errors.push('LONG invalid: Stop Loss must be strictly below Entry.');
    }
    if (!(signal.entryPrice < signal.tp1)) {
      errors.push('LONG invalid: TP1 must be strictly above Entry.');
    }
    if (!(signal.tp1 < signal.tp2)) {
      errors.push('LONG invalid: TP2 must be strictly above TP1.');
    }
    if (!(signal.tp2 < signal.tp3)) {
      errors.push('LONG invalid: TP3 must be strictly above TP2.');
    }
  } else if (signal.action === 'SELL') {
    if (!(signal.stopLoss > signal.entryPrice)) {
      errors.push('SHORT invalid: Stop Loss must be strictly above Entry.');
    }
    if (!(signal.entryPrice > signal.tp1)) {
      errors.push('SHORT invalid: TP1 must be strictly below Entry.');
    }
    if (!(signal.tp1 > signal.tp2)) {
      errors.push('SHORT invalid: TP2 must be strictly below TP1.');
    }
    if (!(signal.tp2 > signal.tp3)) {
      errors.push('SHORT invalid: TP3 must be strictly below TP2.');
    }
  }

  const maxDev = expected.maxEntryDeviationPct ?? 12;
  const entryDeviationPct =
    expected.currentPrice > 0
      ? Number(((Math.abs(signal.entryPrice - expected.currentPrice) / expected.currentPrice) * 100).toFixed(2))
      : 0;

  if (expected.currentPrice > 0 && entryDeviationPct > maxDev) {
    errors.push(
      `Entry price deviates ${entryDeviationPct}% from current market price (max allowed ${maxDev}%).`
    );
  }

  const riskDistance = Math.abs(signal.entryPrice - signal.stopLoss);

  return {
    valid: errors.length === 0,
    errors,
    riskDistance,
    entryDeviationPct,
    symbolVerified,
    timeframeVerified,
  };
}
