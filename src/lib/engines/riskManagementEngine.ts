import type {
  PriceLevel,
  SignalSetup,
  SignalValidationReport,
  Timeframe,
} from '../../types/trading';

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
}

/**
 * Computes strictly ordered Entry, Stop Loss, TP1, TP2, TP3 and per-target R:R
 * anchored to real ATR and structural support/resistance/liquidity levels.
 */
export function computeTradeLevels(params: {
  action: 'BUY' | 'SELL' | 'WAIT';
  currentPrice: number;
  atr14: number | null;
  supports: PriceLevel[];
  resistances: PriceLevel[];
  bsl: PriceLevel[];
  ssl: PriceLevel[];
}): ComputedLevels {
  const { action, currentPrice, atr14, supports, resistances, bsl, ssl } = params;
  if (action === 'WAIT' || !Number.isFinite(currentPrice) || currentPrice <= 0) {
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

  const fallbackAtr = atr14 && atr14 > 0 ? atr14 : currentPrice * 0.015;
  const entryPrice = roundPriceForRef(currentPrice, currentPrice);
  const minStep = Math.max(fallbackAtr * 0.1, currentPrice * 0.0002);

  if (action === 'BUY') {
    const nearestSupport = supports[0]?.price;
    const rawSl =
      nearestSupport && nearestSupport < entryPrice && entryPrice - nearestSupport <= fallbackAtr * 2.6
        ? nearestSupport - fallbackAtr * 0.45
        : entryPrice - fallbackAtr * 1.5;

    let stopLoss = roundPriceForRef(Math.max(rawSl, entryPrice * 0.75), currentPrice);
    if (stopLoss >= entryPrice - minStep) {
      stopLoss = roundPriceForRef(entryPrice - fallbackAtr * 1.0, currentPrice);
    }
    const risk = Math.max(entryPrice - stopLoss, fallbackAtr * 0.5);

    const tp1 = roundPriceForRef(entryPrice + risk * 1.2, currentPrice);
    let tp2 = roundPriceForRef(entryPrice + risk * 2.0, currentPrice);
    if (tp2 <= tp1) tp2 = roundPriceForRef(tp1 + risk * 0.8, currentPrice);

    const bslTarget = bsl[0]?.price;
    let tp3 = roundPriceForRef(
      bslTarget && bslTarget > tp2 ? bslTarget : entryPrice + risk * 3.0,
      currentPrice
    );
    if (tp3 <= tp2) tp3 = roundPriceForRef(tp2 + risk * 1.0, currentPrice);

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
    };
  }

  // SELL / SHORT
  const nearestRes = resistances[0]?.price;
  const rawSl =
    nearestRes && nearestRes > entryPrice && nearestRes - entryPrice <= fallbackAtr * 2.6
      ? nearestRes + fallbackAtr * 0.45
      : entryPrice + fallbackAtr * 1.5;

  let stopLoss = roundPriceForRef(Math.min(rawSl, entryPrice * 1.25), currentPrice);
  if (stopLoss <= entryPrice + minStep) {
    stopLoss = roundPriceForRef(entryPrice + fallbackAtr * 1.0, currentPrice);
  }
  const risk = Math.max(stopLoss - entryPrice, fallbackAtr * 0.5);

  let tp1 = roundPriceForRef(Math.max(entryPrice - risk * 1.2, minStep * 3), currentPrice);
  let tp2 = roundPriceForRef(Math.max(entryPrice - risk * 2.0, minStep * 2), currentPrice);
  const sslTarget = ssl[0]?.price;
  let tp3 = roundPriceForRef(
    Math.max(sslTarget && sslTarget < tp2 ? sslTarget : entryPrice - risk * 3.0, minStep),
    currentPrice
  );

  // Enforce strict descending order after rounding
  if (tp1 >= entryPrice) tp1 = roundPriceForRef(entryPrice - risk * 1.0, currentPrice);
  if (tp2 >= tp1) tp2 = roundPriceForRef(Math.max(tp1 - risk * 0.5, minStep * 2), currentPrice);
  if (tp3 >= tp2) tp3 = roundPriceForRef(Math.max(tp2 - risk * 0.5, minStep), currentPrice);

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

  const maxDev = expected.maxEntryDeviationPct ?? 5;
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
