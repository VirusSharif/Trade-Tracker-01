import type {
  AntiChaseReport,
  Candle,
  FairValueGap,
  LiquiditySweep,
  OrderBlock,
  PriceLevel,
  SmartEntryZone,
  StructureEvent,
  Timeframe,
} from '../../types/trading.ts';
import { TIMEFRAME_SECONDS } from '../markets.ts';
import { roundPriceForRef } from './riskManagementEngine.ts';

export interface SplitCandlesResult {
  confirmedCandles: Candle[];
  formingCandle: Candle | null;
  formingExcluded: boolean;
}

/**
 * Separates completed OHLCV candles from a currently forming candle.
 * The forming candle must NEVER be used for final BOS, CHoCH, FVG, OB,
 * sweep, trend, or entry confirmation.
 */
export function splitCompletedCandles(
  candles: Candle[],
  timeframe: Timeframe,
  options?: { nowMs?: number; lastCandleForming?: boolean }
): SplitCandlesResult {
  const sorted = [...candles].sort((a, b) => a.time - b.time);
  if (sorted.length < 2) {
    return { confirmedCandles: sorted, formingCandle: null, formingExcluded: false };
  }

  const last = sorted[sorted.length - 1];
  let isForming = false;

  if (typeof options?.lastCandleForming === 'boolean') {
    isForming = options.lastCandleForming;
  } else {
    const tfSec = TIMEFRAME_SECONDS[timeframe] ?? 3600;
    const nowSec = Math.floor((options?.nowMs ?? Date.now()) / 1000);
    isForming = nowSec >= last.time && nowSec < last.time + tfSec;
  }

  if (!isForming) {
    return { confirmedCandles: sorted, formingCandle: null, formingExcluded: false };
  }

  return {
    confirmedCandles: sorted.slice(0, -1),
    formingCandle: last,
    formingExcluded: true,
  };
}

export interface SmartEntrySelectionInput {
  action: 'BUY' | 'SELL';
  confirmedCandles: Candle[];
  referencePrice: number; // Current live or latest completed close
  atr14: number | null;
  ema20: number | null;
  structure: {
    trend: 'bullish' | 'bearish' | 'ranging';
    lastEvent: StructureEvent | null;
  };
  activeBullishFvgs: FairValueGap[];
  activeBearishFvgs: FairValueGap[];
  ifvgs: FairValueGap[];
  orderBlocks: OrderBlock[];
  supports: PriceLevel[];
  resistances: PriceLevel[];
  liquiditySweeps: LiquiditySweep[];
}

/**
 * Selects a technically justified retracement entry zone using completed-candle
 * SMC structures instead of blindly entering at the current market price.
 *
 * Priority:
 * 1. Unmitigated Order Block retest
 * 2. Unmitigated Fair Value Gap (FVG) retest
 * 3. Inverted Fair Value Gap (IFVG) retest matching direction
 * 4. Liquidity sweep rejection zone
 * 5. Breakout & retest (BOS / CHoCH broken level)
 * 6. Support / Resistance reaction zone
 * 7. EMA 20 pullback zone (never raw chasing candle close)
 */
export function selectSmartEntryZone(input: SmartEntrySelectionInput): SmartEntryZone | null {
  const {
    action,
    confirmedCandles,
    referencePrice,
    atr14,
    ema20,
    structure,
    activeBullishFvgs,
    activeBearishFvgs,
    ifvgs,
    orderBlocks,
    supports,
    resistances,
    liquiditySweeps,
  } = input;

  if (!confirmedCandles.length || !Number.isFinite(referencePrice) || referencePrice <= 0) {
    return null;
  }

  const atr = atr14 && atr14 > 0 ? atr14 : referencePrice * 0.015;
  const lastConfirmed = confirmedCandles[confirmedCandles.length - 1];
  const isLong = action === 'BUY';
  const maxZoneDist = atr * 5.0; // Ignore stale zones impossibly far from price
  const halfBand = atr * 0.18;

  const isReasonableZone = (low: number, high: number): boolean => {
    if (!Number.isFinite(low) || !Number.isFinite(high) || low <= 0 || high <= 0 || high < low) {
      return false;
    }
    const mid = (low + high) / 2;
    if (Math.abs(referencePrice - mid) > maxZoneDist) return false;
    // For LONG, prefer zones at/below current price (or slightly overlapping); for SHORT, at/above
    if (isLong) return mid <= referencePrice + atr * 0.4;
    return mid >= referencePrice - atr * 0.4;
  };

  // Helper to score candidate proximity (prefer valid retracement zones near price without sitting far above/below)
  const pickClosest = <T extends { low: number; high: number }>(items: T[]): T | null => {
    const valid = items.filter((z) => isReasonableZone(z.low, z.high));
    if (!valid.length) return null;
    valid.sort((a, b) => {
      const midA = (a.low + a.high) / 2;
      const midB = (b.low + b.high) / 2;
      return Math.abs(referencePrice - midA) - Math.abs(referencePrice - midB);
    });
    return valid[0];
  };

  // 1. Active Unmitigated Order Block Retest
  const dirObs = orderBlocks
    .filter((o) => o.direction === (isLong ? 'bullish' : 'bearish') && !o.mitigated)
    .map((o) => ({ low: o.bottom, high: o.top, ob: o }));
  const bestOb = pickClosest(dirObs);

  // 2. Active Unmitigated FVG Retest
  const dirFvgs = (isLong ? activeBullishFvgs : activeBearishFvgs)
    .filter((f) => !f.mitigated && !f.inverted)
    .map((f) => ({ low: f.bottom, high: f.top, fvg: f }));
  const bestFvg = pickClosest(dirFvgs);

  // Prefer the closer high-conviction institutional zone between OB and FVG when both exist
  if (bestFvg && bestOb) {
    const fvgMid = (bestFvg.low + bestFvg.high) / 2;
    const obMid = (bestOb.low + bestOb.high) / 2;
    const fvgInRetestRange =
      isLong
        ? referencePrice >= bestFvg.low && referencePrice <= bestFvg.high + atr * 0.8
        : referencePrice <= bestFvg.high && referencePrice >= bestFvg.low - atr * 0.8;
    const obInRetestRange =
      isLong
        ? referencePrice >= bestOb.low && referencePrice <= bestOb.high + atr * 0.8
        : referencePrice <= bestOb.high && referencePrice >= bestOb.low - atr * 0.8;

    if (fvgInRetestRange && !obInRetestRange) {
      const opt = roundPriceForRef(fvgMid, referencePrice);
      return {
        source: 'fvg',
        label: isLong ? 'Bullish FVG Retest' : 'Bearish FVG Retest',
        low: roundPriceForRef(bestFvg.low, referencePrice),
        high: roundPriceForRef(bestFvg.high, referencePrice),
        optimalPrice: opt,
        anchorCandleTime: bestFvg.fvg.startTime,
        reason: `Waiting for retracement into unmitigated ${isLong ? 'bullish' : 'bearish'} Fair Value Gap (${roundPriceForRef(bestFvg.low, referencePrice)}–${roundPriceForRef(bestFvg.high, referencePrice)}).`,
      };
    }
    if (obInRetestRange && !fvgInRetestRange) {
      const opt = roundPriceForRef(isLong ? bestOb.high - (bestOb.high - bestOb.low) * 0.35 : bestOb.low + (bestOb.high - bestOb.low) * 0.35, referencePrice);
      return {
        source: 'order-block',
        label: isLong ? 'Bullish Order Block Retest' : 'Bearish Order Block Retest',
        low: roundPriceForRef(bestOb.low, referencePrice),
        high: roundPriceForRef(bestOb.high, referencePrice),
        optimalPrice: opt,
        anchorCandleTime: bestOb.ob.time,
        reason: `Waiting for pullback to unmitigated ${isLong ? 'bullish' : 'bearish'} Order Block (${roundPriceForRef(bestOb.low, referencePrice)}–${roundPriceForRef(bestOb.high, referencePrice)}).`,
      };
    }
    // Otherwise pick the closer zone to price so we don't skip a fresh FVG sitting above an old OB
    if (Math.abs(referencePrice - fvgMid) <= Math.abs(referencePrice - obMid)) {
      const opt = roundPriceForRef(fvgMid, referencePrice);
      return {
        source: 'fvg',
        label: isLong ? 'Bullish FVG Retest' : 'Bearish FVG Retest',
        low: roundPriceForRef(bestFvg.low, referencePrice),
        high: roundPriceForRef(bestFvg.high, referencePrice),
        optimalPrice: opt,
        anchorCandleTime: bestFvg.fvg.startTime,
        reason: `Retracement entry targeting unmitigated ${isLong ? 'bullish' : 'bearish'} FVG equilibrium (${opt}).`,
      };
    }
    const opt = roundPriceForRef(isLong ? bestOb.high - (bestOb.high - bestOb.low) * 0.35 : bestOb.low + (bestOb.high - bestOb.low) * 0.35, referencePrice);
    return {
      source: 'order-block',
      label: isLong ? 'Bullish Order Block Retest' : 'Bearish Order Block Retest',
      low: roundPriceForRef(bestOb.low, referencePrice),
      high: roundPriceForRef(bestOb.high, referencePrice),
      optimalPrice: opt,
      anchorCandleTime: bestOb.ob.time,
      reason: `Retracement entry anchored to unmitigated ${isLong ? 'bullish' : 'bearish'} Order Block (${roundPriceForRef(bestOb.low, referencePrice)}–${roundPriceForRef(bestOb.high, referencePrice)}).`,
    };
  }

  if (bestOb) {
    const opt = roundPriceForRef(
      isLong
        ? bestOb.high - (bestOb.high - bestOb.low) * 0.35
        : bestOb.low + (bestOb.high - bestOb.low) * 0.35,
      referencePrice
    );
    return {
      source: 'order-block',
      label: isLong ? 'Bullish Order Block Retest' : 'Bearish Order Block Retest',
      low: roundPriceForRef(bestOb.low, referencePrice),
      high: roundPriceForRef(bestOb.high, referencePrice),
      optimalPrice: opt,
      anchorCandleTime: bestOb.ob.time,
      reason: `Retracement entry anchored to unmitigated ${isLong ? 'bullish' : 'bearish'} Order Block (${roundPriceForRef(bestOb.low, referencePrice)}–${roundPriceForRef(bestOb.high, referencePrice)}).`,
    };
  }

  if (bestFvg) {
    const opt = roundPriceForRef((bestFvg.low + bestFvg.high) / 2, referencePrice);
    return {
      source: 'fvg',
      label: isLong ? 'Bullish FVG Retest' : 'Bearish FVG Retest',
      low: roundPriceForRef(bestFvg.low, referencePrice),
      high: roundPriceForRef(bestFvg.high, referencePrice),
      optimalPrice: opt,
      anchorCandleTime: bestFvg.fvg.startTime,
      reason: `Retracement entry targeting unmitigated ${isLong ? 'bullish' : 'bearish'} FVG equilibrium (${opt}).`,
    };
  }

  // 3. Inverted Fair Value Gap (IFVG) Retest
  const dirIfvgs = ifvgs
    .filter((f) => f.direction === (isLong ? 'bullish' : 'bearish'))
    .map((f) => ({ low: f.bottom, high: f.top, fvg: f }));
  const bestIfvg = pickClosest(dirIfvgs);
  if (bestIfvg) {
    const opt = roundPriceForRef((bestIfvg.low + bestIfvg.high) / 2, referencePrice);
    return {
      source: 'ifvg',
      label: isLong ? 'Bullish IFVG Retest' : 'Bearish IFVG Retest',
      low: roundPriceForRef(bestIfvg.low, referencePrice),
      high: roundPriceForRef(bestIfvg.high, referencePrice),
      optimalPrice: opt,
      anchorCandleTime: bestIfvg.fvg.inversionTime || bestIfvg.fvg.endTime,
      reason: `Retest of inverted ${isLong ? 'bullish' : 'bearish'} Fair Value Gap zone (${roundPriceForRef(bestIfvg.low, referencePrice)}–${roundPriceForRef(bestIfvg.high, referencePrice)}).`,
    };
  }

  // 4. Recent Liquidity Sweep Retest
  const dirSweeps = liquiditySweeps.filter((s) => s.direction === (isLong ? 'bullish' : 'bearish'));
  if (dirSweeps.length > 0) {
    const latest = dirSweeps[dirSweeps.length - 1];
    const zLow = Math.min(latest.sweptPrice, latest.closePrice) - halfBand * 0.5;
    const zHigh = Math.max(latest.sweptPrice, latest.closePrice) + halfBand * 0.5;
    if (isReasonableZone(zLow, zHigh)) {
      const opt = roundPriceForRef(latest.sweptPrice, referencePrice);
      return {
        source: 'liquidity-sweep',
        label: isLong ? 'SSL Sweep Retest' : 'BSL Sweep Retest',
        low: roundPriceForRef(zLow, referencePrice),
        high: roundPriceForRef(zHigh, referencePrice),
        optimalPrice: opt,
        anchorCandleTime: latest.time,
        reason: `Entry planned around confirmed ${latest.label} rejection at ${opt}.`,
      };
    }
  }

  // 5. Breakout & Retest (BOS / CHoCH level)
  if (
    structure.lastEvent &&
    structure.lastEvent.direction === (isLong ? 'bullish' : 'bearish')
  ) {
    const lvl = structure.lastEvent.price;
    const zLow = lvl - halfBand;
    const zHigh = lvl + halfBand;
    if (isReasonableZone(zLow, zHigh)) {
      const opt = roundPriceForRef(lvl, referencePrice);
      return {
        source: 'breakout-retest',
        label: `${structure.lastEvent.type} Breakout Retest`,
        low: roundPriceForRef(zLow, referencePrice),
        high: roundPriceForRef(zHigh, referencePrice),
        optimalPrice: opt,
        anchorCandleTime: structure.lastEvent.time,
        reason: `Waiting for retest of broken ${structure.lastEvent.direction} ${structure.lastEvent.type} level at ${opt}.`,
      };
    }
  }

  // 6. Support / Resistance Reaction Zone
  const srList = isLong ? supports : resistances;
  if (srList.length > 0) {
    const candidates = srList.map((l) => ({
      low: l.price - halfBand,
      high: l.price + halfBand,
      level: l,
    }));
    const bestSr = pickClosest(candidates);
    if (bestSr) {
      const opt = roundPriceForRef(bestSr.level.price, referencePrice);
      return {
        source: 'support-resistance',
        label: isLong ? 'Support Zone Reaction' : 'Resistance Zone Reaction',
        low: roundPriceForRef(bestSr.low, referencePrice),
        high: roundPriceForRef(bestSr.high, referencePrice),
        optimalPrice: opt,
        anchorCandleTime: bestSr.level.lastTime || lastConfirmed.time,
        reason: `Planned reaction entry at confirmed ${isLong ? 'support' : 'resistance'} (${opt}).`,
      };
    }
  }

  // 7. EMA 20 Pullback (still avoids chasing extended close!)
  if (ema20 !== null && Number.isFinite(ema20) && ema20 > 0) {
    const zLow = ema20 - halfBand;
    const zHigh = ema20 + halfBand;
    if (isReasonableZone(zLow, zHigh)) {
      const opt = roundPriceForRef(ema20, referencePrice);
      return {
        source: 'ema-pullback',
        label: 'EMA 20 Pullback Zone',
        low: roundPriceForRef(zLow, referencePrice),
        high: roundPriceForRef(zHigh, referencePrice),
        optimalPrice: opt,
        anchorCandleTime: lastConfirmed.time,
        reason: `Waiting for pullback toward EMA 20 (${opt}) instead of chasing price.`,
      };
    }
  }

  // Last resort: subtle retracement zone inside the last completed candle body (never raw close)
  const mid = (lastConfirmed.open + lastConfirmed.close) / 2;
  const opt = roundPriceForRef(mid, referencePrice);
  return {
    source: 'structure',
    label: 'Completed Candle Retracement',
    low: roundPriceForRef(Math.min(mid, opt - halfBand * 0.5), referencePrice),
    high: roundPriceForRef(Math.max(mid, opt + halfBand * 0.5), referencePrice),
    optimalPrice: opt,
    anchorCandleTime: lastConfirmed.time,
    reason: `No unmitigated OB/FVG found nearby; planning conservative retracement near ${opt}.`,
  };
}

export interface AntiChaseConfig {
  maxDistanceAtr?: number; // Hard cap on chasing distance when not extended (default 2.8)
  extendedBodyAtr?: number; // Single completed candle body >= this * ATR flags extended move (default 1.5)
  extendedDisplacementAtr?: number; // 3-bar displacement >= this * ATR flags extended move (default 2.5)
  maxExtendedDistanceAtr?: number; // Max distance from zone after an extended move (default 0.65)
  minimumRrRequired?: number; // Minimum TP2 R:R required (default 1.5)
}

/**
 * Protects against chasing late entries after large displacement candles.
 * When price has run too far from the planned entry zone without a retest,
 * triggers WAITING FOR PULLBACK instead of generating a chasing signal.
 */
export function evaluateAntiChase(params: {
  action: 'BUY' | 'SELL';
  confirmedCandles: Candle[];
  referencePrice: number;
  atr14: number | null;
  entryZone: SmartEntryZone;
  plannedRr2?: number;
  config?: AntiChaseConfig;
}): AntiChaseReport {
  const { action, confirmedCandles, referencePrice, atr14, entryZone, plannedRr2, config } = params;
  const maxAllowedAtr = config?.maxDistanceAtr ?? 2.8;
  const extendedBodyAtr = config?.extendedBodyAtr ?? 1.5;
  const extendedDisplacementAtr = config?.extendedDisplacementAtr ?? 2.5;
  const maxExtendedDistanceAtr = config?.maxExtendedDistanceAtr ?? 0.65;
  const minimumRrRequired = config?.minimumRrRequired ?? 1.5;

  const atr = atr14 && atr14 > 0 ? atr14 : Math.max(referencePrice * 0.015, 1e-6);
  const isLong = action === 'BUY';

  // Directional distance past the retracement zone edge (0 when price is inside or favorable to the zone)
  const distanceFromZoneEdge = isLong
    ? Math.max(0, referencePrice - entryZone.high)
    : Math.max(0, entryZone.low - referencePrice);

  const distanceFromEntry = roundPriceForRef(
    Math.abs(referencePrice - entryZone.optimalPrice),
    referencePrice
  );
  const distanceInAtr = Number((distanceFromZoneEdge / atr).toFixed(2));
  const optimalDistanceInAtr = Number((Math.abs(referencePrice - entryZone.optimalPrice) / atr).toFixed(2));

  // Measure latest completed candle body & recent 3-bar displacement in direction of signal
  const last = confirmedCandles[confirmedCandles.length - 1];
  const lastCandleBody = last ? Math.abs(last.close - last.open) : 0;
  const lastCandleInDirection = last
    ? isLong
      ? last.close > last.open
      : last.close < last.open
    : false;
  const lastCandleBodyInAtr = Number(((lastCandleInDirection ? lastCandleBody : 0) / atr).toFixed(2));

  const lookback = confirmedCandles.slice(-4);
  let recentDisplacement = 0;
  if (lookback.length >= 2) {
    const startPrice = lookback[0].open;
    const endPrice = lookback[lookback.length - 1].close;
    recentDisplacement = isLong
      ? Math.max(0, endPrice - startPrice)
      : Math.max(0, startPrice - endPrice);
  }
  const displacementInAtr = Number((recentDisplacement / atr).toFixed(2));

  const isExtendedCandle =
    lastCandleBodyInAtr >= extendedBodyAtr || displacementInAtr >= extendedDisplacementAtr;

  const rrAcceptable = plannedRr2 === undefined ? true : plannedRr2 >= minimumRrRequired;

  // Trigger anti-chase if:
  // (a) Extended impulse candle pushed price beyond the retracement zone without pullback
  // (b) Price is simply too far past the zone edge (> maxAllowedAtr)
  // (c) Resulting Risk-to-Reward is no longer acceptable
  let triggered = false;
  let reason: string | undefined;

  if (isExtendedCandle && distanceInAtr > maxExtendedDistanceAtr) {
    triggered = true;
    reason = `Extended ${isLong ? 'bullish' : 'bearish'} impulse detected (${Math.max(lastCandleBodyInAtr, displacementInAtr).toFixed(1)}× ATR move) and price is ${distanceInAtr.toFixed(2)}× ATR past ${entryZone.label}. Waiting for pullback into ${entryZone.low}–${entryZone.high} rather than chasing late entry.`;
  } else if (distanceInAtr > maxAllowedAtr) {
    triggered = true;
    reason = `Price is ${distanceInAtr.toFixed(1)}× ATR away from ${entryZone.label} (max ${maxAllowedAtr}× ATR). Waiting for pullback into ${entryZone.low}–${entryZone.high}.`;
  } else if (!rrAcceptable) {
    triggered = true;
    reason = `Current planned setup offers R:R 1:${plannedRr2?.toFixed(2)} below minimum required 1:${minimumRrRequired.toFixed(1)}. Waiting for deeper pullback into ${entryZone.label} (${entryZone.low}–${entryZone.high}).`;
  }

  return {
    triggered,
    distanceFromEntry,
    distanceInAtr,
    maxAllowedAtr,
    recentDisplacement: roundPriceForRef(recentDisplacement, referencePrice),
    displacementInAtr,
    lastCandleBodyInAtr,
    isExtendedCandle,
    rrAcceptable,
    minimumRrRequired,
    waitingZoneLabel: entryZone.label,
    waitingZoneLow: entryZone.low,
    waitingZoneHigh: entryZone.high,
    reason,
  };
}
