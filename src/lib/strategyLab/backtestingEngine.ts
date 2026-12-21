import type { AssetClass, Candle, SmartEntryZone, Timeframe } from '../../types/trading.ts';
import type {
  BacktestTradeRecord,
  StrategyDefinition,
} from '../../types/strategyLab.ts';
import type { BarFeatureSnapshot } from './marketStructureEngine.ts';
import { selectSmartEntryZone, evaluateAntiChase } from '../engines/smartEntryEngine.ts';
import { computeTradeLevels, roundPriceForRef } from '../engines/riskManagementEngine.ts';
import { checkEntryConfirmation } from '../engines/signalLifecycleTracker.ts';

export interface BacktestCostConfig {
  feeBps: number; // Round-trip fee in basis points (e.g. 8 bps = 0.08%)
  slippageBps: number; // Estimated round-trip slippage in basis points
}

export function defaultCostsForAssetClass(assetClass: AssetClass): BacktestCostConfig {
  if (assetClass === 'CRYPTO') return { feeBps: 8, slippageBps: 3 };
  if (assetClass === 'FOREX') return { feeBps: 2, slippageBps: 1 };
  return { feeBps: 2, slippageBps: 1 };
}

function selectPreferredEntryZone(
  strategy: StrategyDefinition,
  action: 'BUY' | 'SELL',
  snap: BarFeatureSnapshot,
  confirmedSlice: Candle[]
): SmartEntryZone | null {
  const isLong = action === 'BUY';
  const ref = snap.candle.close;
  const atr = snap.atr14 && snap.atr14 > 0 ? snap.atr14 : ref * 0.015;
  const half = atr * 0.18;

  if (strategy.entryPreference === 'fvg') {
    const list = (isLong ? snap.activeBullishFvgs : snap.activeBearishFvgs).filter(
      (f) => !f.mitigated && !f.inverted
    );
    if (list.length > 0) {
      const f = list[list.length - 1];
      return {
        source: 'fvg',
        label: isLong ? 'Bullish FVG' : 'Bearish FVG',
        low: roundPriceForRef(f.bottom, ref),
        high: roundPriceForRef(f.top, ref),
        optimalPrice: roundPriceForRef((f.bottom + f.top) / 2, ref),
        anchorCandleTime: f.startTime,
        reason: 'FVG retest',
      };
    }
  } else if (strategy.entryPreference === 'order-block') {
    const list = snap.orderBlocks.filter(
      (o) => o.direction === (isLong ? 'bullish' : 'bearish') && !o.mitigated
    );
    if (list.length > 0) {
      const ob = list[list.length - 1];
      const opt = isLong
        ? ob.top - (ob.top - ob.bottom) * 0.35
        : ob.bottom + (ob.top - ob.bottom) * 0.35;
      return {
        source: 'order-block',
        label: isLong ? 'Bullish Order Block' : 'Bearish Order Block',
        low: roundPriceForRef(ob.bottom, ref),
        high: roundPriceForRef(ob.top, ref),
        optimalPrice: roundPriceForRef(opt, ref),
        anchorCandleTime: ob.time,
        reason: 'Order Block retest',
      };
    }
  } else if (strategy.entryPreference === 'ifvg') {
    const list = snap.ifvgs.filter((f) => f.direction === (isLong ? 'bullish' : 'bearish'));
    if (list.length > 0) {
      const f = list[list.length - 1];
      return {
        source: 'ifvg',
        label: isLong ? 'Bullish IFVG' : 'Bearish IFVG',
        low: roundPriceForRef(f.bottom, ref),
        high: roundPriceForRef(f.top, ref),
        optimalPrice: roundPriceForRef((f.bottom + f.top) / 2, ref),
        anchorCandleTime: f.inversionTime || f.endTime,
        reason: 'IFVG retest',
      };
    }
  } else if (strategy.entryPreference === 'ema-pullback' && snap.ema20 !== null) {
    return {
      source: 'ema-pullback',
      label: 'EMA 20 Pullback',
      low: roundPriceForRef(snap.ema20 - half, ref),
      high: roundPriceForRef(snap.ema20 + half, ref),
      optimalPrice: roundPriceForRef(snap.ema20, ref),
      anchorCandleTime: snap.time,
      reason: 'EMA 20 pullback',
    };
  } else if (strategy.entryPreference === 'support-resistance') {
    const sr = isLong ? snap.supports[0] : snap.resistances[0];
    if (sr) {
      return {
        source: 'support-resistance',
        label: isLong ? 'Support Zone' : 'Resistance Zone',
        low: roundPriceForRef(sr.price - half, ref),
        high: roundPriceForRef(sr.price + half, ref),
        optimalPrice: roundPriceForRef(sr.price, ref),
        anchorCandleTime: sr.lastTime || snap.time,
        reason: 'S/R reaction',
      };
    }
  }

  // Fallback to smart entry selector (never blindly chases close!)
  return selectSmartEntryZone({
    action,
    confirmedCandles: confirmedSlice,
    referencePrice: ref,
    atr14: snap.atr14,
    ema20: snap.ema20,
    structure: { trend: snap.trend, lastEvent: snap.lastEvent },
    activeBullishFvgs: snap.activeBullishFvgs,
    activeBearishFvgs: snap.activeBearishFvgs,
    ifvgs: snap.ifvgs,
    orderBlocks: snap.orderBlocks,
    supports: snap.supports,
    resistances: snap.resistances,
    liquiditySweeps: snap.liquiditySweeps,
  });
}

export function evaluateStrategyOnSnapshot(
  strategy: StrategyDefinition,
  snap: BarFeatureSnapshot
): { action: 'BUY' | 'SELL' | 'WAIT'; bullScore: number; bearScore: number } {
  const bullReqOk = strategy.requiredConditions.every((c) => snap.bullishConditions.has(c));
  const bearReqOk = strategy.requiredConditions.every((c) => snap.bearishConditions.has(c));

  const bullScore = strategy.bonusConditions.filter((c) => snap.bullishConditions.has(c)).length;
  const bearScore = strategy.bonusConditions.filter((c) => snap.bearishConditions.has(c)).length;

  const bullQualifies = bullReqOk && bullScore >= strategy.minScore && bullScore >= bearScore;
  const bearQualifies = bearReqOk && bearScore >= strategy.minScore && bearScore >= bullScore;

  if (bullQualifies && !bearQualifies) return { action: 'BUY', bullScore, bearScore };
  if (bearQualifies && !bullQualifies) return { action: 'SELL', bullScore, bearScore };
  if (bullQualifies && bearQualifies) {
    if (bullScore > bearScore) return { action: 'BUY', bullScore, bearScore };
    if (bearScore > bullScore) return { action: 'SELL', bullScore, bearScore };
  }
  return { action: 'WAIT', bullScore, bearScore };
}

/**
 * Runs a strictly chronological, zero-look-ahead backtest of a candidate strategy.
 * - Uses ONLY snapshots[s] computed from bars 0..index for decisions.
 * - Applies anti-chase filtering, realistic fees + slippage, pre-entry invalidation,
 *   pending expiry, independent TP1/TP2/TP3 partial scaling (35% / 35% / 30%),
 *   and explicit AMBIGUOUS tagging when SL and TP hit on the SAME bar.
 */
export function runBacktest(params: {
  strategy: StrategyDefinition;
  symbol: string;
  timeframe: Timeframe;
  candles: Candle[];
  snapshots: BarFeatureSnapshot[];
  costs: BacktestCostConfig;
  splitBounds?: { trainEndIdx: number; valEndIdx: number };
}): BacktestTradeRecord[] {
  const { strategy, symbol, timeframe, candles, snapshots, costs, splitBounds } = params;
  const trades: BacktestTradeRecord[] = [];
  if (snapshots.length === 0 || candles.length < 30) return trades;

  const totalCostPct = (costs.feeBps + costs.slippageBps) / 100; // e.g. 11 bps = 0.11%
  const feePct = costs.feeBps / 100;
  const slipPct = costs.slippageBps / 100;

  let nextAllowedSnapIdx = 0;

  for (let s = 0; s < snapshots.length; s++) {
    if (s < nextAllowedSnapIdx) continue;
    const snap = snapshots[s];
    const barIdx = snap.index;
    if (barIdx >= candles.length - 3) break;

    const sig = evaluateStrategyOnSnapshot(strategy, snap);
    if (sig.action === 'WAIT') continue;

    // Causal historical slice ending strictly at `barIdx`
    const causalSlice = candles.slice(Math.max(0, barIdx - 40), barIdx + 1);
    const entryZone = selectPreferredEntryZone(strategy, sig.action, snap, causalSlice);
    if (!entryZone) continue;

    const isLong = sig.action === 'BUY';
    const refPrice = snap.candle.close;

    const levels = computeTradeLevels({
      action: sig.action,
      currentPrice: refPrice,
      entryPrice: entryZone.optimalPrice,
      entryZone,
      atr14: snap.atr14,
      supports: snap.supports,
      resistances: snap.resistances,
      bsl: snap.bsl,
      ssl: snap.ssl,
      orderBlocks: snap.orderBlocks,
      swings: snap.swings,
      fvgs: snap.fvgs,
    });

    if (levels.entryPrice <= 0 || levels.stopLoss <= 0) continue;

    // Enforce anti-chase protection strictly
    const antiChase = evaluateAntiChase({
      action: sig.action,
      confirmedCandles: causalSlice,
      referencePrice: refPrice,
      atr14: snap.atr14,
      entryZone,
      plannedRr2: levels.rr2,
      config: { maxDistanceAtr: strategy.maxChaseAtr, minimumRrRequired: 1.4 },
    });
    if (antiChase.triggered) continue;

    const riskDist = Math.abs(levels.entryPrice - levels.stopLoss);
    if (riskDist <= 0 || levels.entryPrice <= 0) continue;

    // Cost expressed in R-multiples based on actual stop distance %
    const riskPct = (riskDist / levels.entryPrice) * 100;
    const costInR = riskPct > 0 ? totalCostPct / riskPct : 0.05;

    const split: BacktestTradeRecord['split'] = splitBounds
      ? barIdx < splitBounds.trainEndIdx
        ? 'train'
        : barIdx < splitBounds.valEndIdx
          ? 'validation'
          : 'oos'
      : 'oos';

    // Simulate PENDING ENTRY strictly forward on bars > barIdx
    let entryBarIdx: number | undefined;
    let entryFillPrice = levels.entryPrice;
    let invalidatedPreEntry = false;
    const maxWaitEnd = Math.min(candles.length - 1, barIdx + strategy.maxWaitBars);

    for (let j = barIdx + 1; j <= maxWaitEnd; j++) {
      const b = candles[j];
      const slPreHit = isLong ? b.low <= levels.stopLoss : b.high >= levels.stopLoss;
      if (slPreHit) {
        invalidatedPreEntry = true;
        trades.push({
          id: `bt-${strategy.id}-${symbol}-${barIdx}`,
          strategyId: strategy.id,
          symbol,
          timeframe,
          direction: isLong ? 'LONG' : 'SHORT',
          regime: snap.regime,
          signalBarIndex: barIdx,
          signalBarTime: snap.time,
          exitBarIndex: j,
          exitBarTime: b.time,
          entryPrice: levels.entryPrice,
          stopLoss: levels.stopLoss,
          tp1: levels.tp1,
          tp2: levels.tp2,
          tp3: levels.tp3,
          exitPrice: levels.stopLoss,
          entryZoneLabel: entryZone.label,
          outcome: 'INVALIDATED_PRE_ENTRY',
          tp1Hit: false,
          tp2Hit: false,
          tp3Hit: false,
          slHit: false,
          rMultiple: 0,
          netReturnPct: 0,
          feesPct: 0,
          slippagePct: 0,
          split,
        });
        nextAllowedSnapIdx = s + Math.max(1, j - barIdx);
        break;
      }

      const conf = checkEntryConfirmation({
        action: sig.action,
        entryPrice: levels.entryPrice,
        zoneLow: entryZone.low,
        zoneHigh: entryZone.high,
        candle: b,
        method: strategy.entryConfirmation,
        isFormingCandle: false,
      });
      if (conf.confirmed) {
        entryBarIdx = j;
        entryFillPrice = conf.fillPrice > 0 ? conf.fillPrice : levels.entryPrice;
        break;
      }
    }

    if (invalidatedPreEntry) continue;

    if (entryBarIdx === undefined) {
      const endBar = candles[maxWaitEnd];
      trades.push({
        id: `bt-${strategy.id}-${symbol}-${barIdx}`,
        strategyId: strategy.id,
        symbol,
        timeframe,
        direction: isLong ? 'LONG' : 'SHORT',
        regime: snap.regime,
        signalBarIndex: barIdx,
        signalBarTime: snap.time,
        exitBarIndex: maxWaitEnd,
        exitBarTime: endBar.time,
        entryPrice: levels.entryPrice,
        stopLoss: levels.stopLoss,
        tp1: levels.tp1,
        tp2: levels.tp2,
        tp3: levels.tp3,
        exitPrice: endBar.close,
        entryZoneLabel: entryZone.label,
        outcome: 'EXPIRED',
        tp1Hit: false,
        tp2Hit: false,
        tp3Hit: false,
        slHit: false,
        rMultiple: 0,
        netReturnPct: 0,
        feesPct: 0,
        slippagePct: 0,
        split,
      });
      nextAllowedSnapIdx = s + Math.max(1, maxWaitEnd - barIdx);
      continue;
    }

    // Recompute effective risk distance from actual fill price (guard broken fills)
    const effectiveRisk = isLong ? entryFillPrice - levels.stopLoss : levels.stopLoss - entryFillPrice;
    if (effectiveRisk <= 0) continue;

    // Simulate ACTIVE trade strictly on bars > entryBarIdx (never invents same-bar trigger+exit order!)
    let tp1Hit = false;
    let tp2Hit = false;
    let tp3Hit = false;
    let slHit = false;
    let ambiguous = false;
    let exitBarIdx = Math.min(candles.length - 1, entryBarIdx + strategy.maxHoldBars);
    let exitPrice = candles[exitBarIdx].close;

    const maxHoldEnd = Math.min(candles.length - 1, entryBarIdx + strategy.maxHoldBars);
    for (let k = entryBarIdx + 1; k <= maxHoldEnd; k++) {
      const b = candles[k];
      const slTouched = isLong ? b.low <= levels.stopLoss : b.high >= levels.stopLoss;
      const t1 = !tp1Hit && (isLong ? b.high >= levels.tp1 : b.low <= levels.tp1);
      const t2 = !tp2Hit && (isLong ? b.high >= levels.tp2 : b.low <= levels.tp2);
      const t3 = !tp3Hit && (isLong ? b.high >= levels.tp3 : b.low <= levels.tp3);

      // Intra-candle ambiguity check: SL and any TP touched in SAME candle!
      if (slTouched && (t1 || t2 || t3)) {
        ambiguous = true;
        exitBarIdx = k;
        exitPrice = b.close;
        break;
      }

      if (slTouched) {
        slHit = true;
        exitBarIdx = k;
        exitPrice = levels.stopLoss;
        break;
      }

      if (t1) tp1Hit = true;
      if (t2) tp2Hit = true;
      if (t3) {
        tp3Hit = true;
        exitBarIdx = k;
        exitPrice = levels.tp3;
        break;
      }
    }

    // Partial-scaling R-multiple accounting (35% TP1 / 35% TP2 / 30% TP3)
    const r1 = Math.abs(levels.tp1 - entryFillPrice) / effectiveRisk;
    const r2 = Math.abs(levels.tp2 - entryFillPrice) / effectiveRisk;
    const r3 = Math.abs(levels.tp3 - entryFillPrice) / effectiveRisk;

    let grossR = 0;
    let outcome: BacktestTradeRecord['outcome'] = 'TIME_EXIT';

    if (ambiguous) {
      // Conservative zero-fabrication accounting: record AMBIGUOUS and exclude from invented wins
      outcome = 'AMBIGUOUS';
      grossR = -costInR * 0.5;
    } else if (tp3Hit) {
      outcome = 'TP3';
      grossR = 0.35 * r1 + 0.35 * r2 + 0.30 * r3;
    } else if (slHit) {
      if (tp2Hit) {
        outcome = 'TP2';
        grossR = 0.35 * r1 + 0.35 * r2 + 0.30 * -1;
      } else if (tp1Hit) {
        outcome = 'TP1';
        grossR = 0.35 * r1 + 0.65 * -1;
      } else {
        outcome = 'SL';
        grossR = -1;
      }
    } else if (tp2Hit) {
      outcome = 'TP2';
      const mtm = isLong
        ? (exitPrice - entryFillPrice) / effectiveRisk
        : (entryFillPrice - exitPrice) / effectiveRisk;
      grossR = 0.35 * r1 + 0.35 * r2 + 0.30 * mtm;
    } else if (tp1Hit) {
      outcome = 'TP1';
      const mtm = isLong
        ? (exitPrice - entryFillPrice) / effectiveRisk
        : (entryFillPrice - exitPrice) / effectiveRisk;
      grossR = 0.35 * r1 + 0.65 * mtm;
    } else {
      outcome = 'TIME_EXIT';
      grossR = isLong
        ? (exitPrice - entryFillPrice) / effectiveRisk
        : (entryFillPrice - exitPrice) / effectiveRisk;
    }

    const netR = ambiguous ? Number(grossR.toFixed(3)) : Number((grossR - costInR).toFixed(3));
    const exitBar = candles[exitBarIdx];

    trades.push({
      id: `bt-${strategy.id}-${symbol}-${barIdx}`,
      strategyId: strategy.id,
      symbol,
      timeframe,
      direction: isLong ? 'LONG' : 'SHORT',
      regime: snap.regime,
      signalBarIndex: barIdx,
      signalBarTime: snap.time,
      entryBarIndex: entryBarIdx,
      entryBarTime: candles[entryBarIdx].time,
      exitBarIndex: exitBarIdx,
      exitBarTime: exitBar.time,
      entryPrice: roundPriceForRef(entryFillPrice, entryFillPrice),
      stopLoss: levels.stopLoss,
      tp1: levels.tp1,
      tp2: levels.tp2,
      tp3: levels.tp3,
      exitPrice: roundPriceForRef(exitPrice, entryFillPrice),
      entryZoneLabel: entryZone.label,
      outcome,
      tp1Hit,
      tp2Hit,
      tp3Hit,
      slHit,
      rMultiple: netR,
      netReturnPct: Number(netR.toFixed(3)), // 1% risk per trade => R-multiple == equity % impact
      feesPct: feePct,
      slippagePct: slipPct,
      split,
    });

    // Advance past exit bar so positions never overlap unrealistically
    nextAllowedSnapIdx = s + Math.max(1, exitBarIdx - barIdx);
  }

  return trades;
}
