import type {
  Candle,
  ConfirmationCheck,
  DataStatus,
  MultiTimeframeStructure,
  SignalDiagnostics,
  SignalLifecycleState,
  SignalSetup,
  SmartEntryZone,
  Timeframe,
} from '../../types/trading.ts';
import type {
  MarketRegime,
  StrategyDefinition,
  StrategyHealthReport,
  ValidatedActiveStrategy,
} from '../../types/strategyLab.ts';
import {
  precomputeBarFeatureSnapshots,
  type BarFeatureSnapshot,
} from './marketStructureEngine.ts';
import { evaluateStrategyOnSnapshot } from './backtestingEngine.ts';
import { CONDITION_LABELS } from './strategyDiscoveryEngine.ts';
import { evaluateAntiChase, selectSmartEntryZone, splitCompletedCandles } from '../engines/smartEntryEngine.ts';
import { computeTradeLevels, roundPriceForRef, validateSignalLevels } from '../engines/riskManagementEngine.ts';
import { getTimeframeProfile } from '../engines/timeframeConfig.ts';

function pickZoneForLive(
  strategy: StrategyDefinition,
  action: 'BUY' | 'SELL',
  snap: BarFeatureSnapshot,
  confirmedCandles: Candle[]
): SmartEntryZone | null {
  const isLong = action === 'BUY';
  const ref = snap.candle.close;
  const atr = snap.atr14 && snap.atr14 > 0 ? snap.atr14 : ref * 0.015;
  const half = atr * 0.18;

  if (strategy.entryPreference === 'fvg') {
    const f = (isLong ? snap.activeBullishFvgs : snap.activeBearishFvgs).filter(
      (x) => !x.mitigated && !x.inverted
    ).slice(-1)[0];
    if (f) {
      return {
        source: 'fvg',
        label: isLong ? 'Bullish FVG' : 'Bearish FVG',
        low: roundPriceForRef(f.bottom, ref),
        high: roundPriceForRef(f.top, ref),
        optimalPrice: roundPriceForRef((f.bottom + f.top) / 2, ref),
        anchorCandleTime: f.startTime,
        reason: `Strategy prefers ${isLong ? 'bullish' : 'bearish'} Fair Value Gap retracement.`,
      };
    }
  } else if (strategy.entryPreference === 'order-block') {
    const ob = snap.orderBlocks.filter(
      (o) => o.direction === (isLong ? 'bullish' : 'bearish') && !o.mitigated
    ).slice(-1)[0];
    if (ob) {
      const opt = isLong ? ob.top - (ob.top - ob.bottom) * 0.35 : ob.bottom + (ob.top - ob.bottom) * 0.35;
      return {
        source: 'order-block',
        label: isLong ? 'Bullish Order Block' : 'Bearish Order Block',
        low: roundPriceForRef(ob.bottom, ref),
        high: roundPriceForRef(ob.top, ref),
        optimalPrice: roundPriceForRef(opt, ref),
        anchorCandleTime: ob.time,
        reason: `Strategy prefers unmitigated ${isLong ? 'bullish' : 'bearish'} Order Block retest.`,
      };
    }
  } else if (strategy.entryPreference === 'ifvg') {
    const f = snap.ifvgs.filter((x) => x.direction === (isLong ? 'bullish' : 'bearish')).slice(-1)[0];
    if (f) {
      return {
        source: 'ifvg',
        label: isLong ? 'Bullish IFVG' : 'Bearish IFVG',
        low: roundPriceForRef(f.bottom, ref),
        high: roundPriceForRef(f.top, ref),
        optimalPrice: roundPriceForRef((f.bottom + f.top) / 2, ref),
        anchorCandleTime: f.inversionTime || f.endTime,
        reason: `Strategy prefers flipped IFVG retest.`,
      };
    }
  } else if (strategy.entryPreference === 'ema-pullback' && snap.ema20 !== null) {
    return {
      source: 'ema-pullback',
      label: 'EMA Pullback',
      low: roundPriceForRef(snap.ema20 - half, ref),
      high: roundPriceForRef(snap.ema20 + half, ref),
      optimalPrice: roundPriceForRef(snap.ema20, ref),
      anchorCandleTime: snap.time,
      reason: 'Strategy waits for fast EMA pullback.',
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
        reason: `Strategy targets ${isLong ? 'support' : 'resistance'} zone reaction.`,
      };
    }
  }

  return selectSmartEntryZone({
    action,
    confirmedCandles,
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

/**
 * Generates a live on-demand signal strictly following the active validated strategy.
 * - Uses ONLY completed candles for rule confirmation (forming candle excluded).
 * - Uses higher timeframes as contextual confirmation (NOT mandatory blockers).
 * - Anchors the Position Box left edge to the current running candle timestamp.
 * - Attaches full verified backtest transparency & never invents missing statistics.
 */
export function evaluateActiveStrategyLive(params: {
  activeStrategy: ValidatedActiveStrategy;
  candles: Candle[];
  symbol: string;
  displaySymbol?: string;
  timeframe: Timeframe;
  source?: string;
  dataStatus?: DataStatus;
  lastCandleForming?: boolean;
  mtfContexts?: MultiTimeframeStructure[];
}): SignalSetup {
  const {
    activeStrategy,
    candles,
    symbol,
    displaySymbol,
    timeframe,
    source,
    dataStatus,
    lastCandleForming,
    mtfContexts = [],
  } = params;
  const strategy = activeStrategy.strategy;
  const profile = getTimeframeProfile(timeframe);
  const now = Date.now();
  const expiresAt = now + profile.expiryMinutes * 60_000;
  const sorted = [...candles].sort((a, b) => a.time - b.time);
  const currentAnchorTime = sorted.length > 0 ? sorted[sorted.length - 1].time : undefined;

  const { confirmedCandles, formingExcluded } = splitCompletedCandles(sorted, timeframe, {
    lastCandleForming,
  });
  const latestAnyTime = sorted.length > 0 ? sorted[sorted.length - 1].time : 0;
  const latestConfirmedTime = confirmedCandles.length > 0 ? confirmedCandles[confirmedCandles.length - 1].time : 0;

  const ev = activeStrategy.evaluation;
  const strategyBacktest: SignalSetup['strategyBacktest'] = {
    winRate: ev.allMetrics.winRate,
    tp3HitRate: ev.allMetrics.tp3HitRate,
    profitFactor: ev.allMetrics.profitFactor,
    maxDrawdownPct: ev.allMetrics.maxDrawdownPct,
    expectancyR: ev.allMetrics.expectancyR,
    totalTradesTested: ev.allMetrics.completedTrades,
    oosExpectancyR: ev.oosMetrics.expectancyR,
    oosTrades: ev.oosMetrics.completedTrades,
    verified: Boolean(ev.accepted && ev.allMetrics.completedTrades >= profile.minValidatedTrades),
  };

  if (confirmedCandles.length < 60) {
    return {
      id: `slive-${symbol}-${timeframe}-${now}`,
      action: 'WAIT',
      direction: 'NONE',
      signalState: 'WAIT',
      symbol,
      displaySymbol,
      timeframe,
      timeframeProfileLabel: profile.label,
      entryPrice: 0,
      stopLoss: 0,
      tp1: 0,
      tp2: 0,
      tp3: 0,
      riskReward: 0,
      bullishConfluences: 0,
      bearishConfluences: 0,
      totalChecks: strategy.requiredConditions.length + strategy.bonusConditions.length,
      generatedAt: now,
      expiresAt,
      signalCandleTime: currentAnchorTime,
      confirmedCandleTime: confirmedCandles[confirmedCandles.length - 1]?.time,
      formingCandleExcluded: formingExcluded,
      strategyId: strategy.id,
      strategyName: strategy.name,
      strategyVersion: activeStrategy.version,
      strategyBacktest,
      confidenceScore: 0,
      confidenceLabel: 'LOW',
      supportingReasons: [],
      invalidationReasons: ['Need at least 60 completed candles for causal structure evaluation.'],
      rationale: `Insufficient completed candles (${confirmedCandles.length}) to evaluate validated strategy "${strategy.name}" v${activeStrategy.version}.`,
      waitReason: 'Need at least 60 completed candles for causal structure evaluation.',
      checklist: [],
      mtfContexts,
      source,
      dataStatus,
    };
  }

  const snaps = precomputeBarFeatureSnapshots(confirmedCandles, symbol, timeframe, 55, 96);
  const latestSnap = snaps[snaps.length - 1];
  const latestConfirmed = confirmedCandles[confirmedCandles.length - 1];
  const res = evaluateStrategyOnSnapshot(strategy, latestSnap);

  const checklist: ConfirmationCheck[] = [
    ...strategy.requiredConditions.map((c) => {
      const bull = latestSnap.bullishConditions.has(c);
      const bear = latestSnap.bearishConditions.has(c);
      return {
        id: `req-${c}`,
        label: `[REQ] ${CONDITION_LABELS[c]}`,
        status: (bull && !bear ? 'bullish' : bear && !bull ? 'bearish' : 'neutral') as ConfirmationCheck['status'],
        detail: bull && bear ? 'Both sides' : bull ? 'Bullish met' : bear ? 'Bearish met' : 'Not met on latest closed bar',
      };
    }),
    ...strategy.bonusConditions.map((c) => {
      const bull = latestSnap.bullishConditions.has(c);
      const bear = latestSnap.bearishConditions.has(c);
      return {
        id: `bon-${c}`,
        label: CONDITION_LABELS[c],
        status: (bull && !bear ? 'bullish' : bear && !bull ? 'bearish' : 'neutral') as ConfirmationCheck['status'],
        detail: bull && bear ? 'Neutral' : bull ? 'Bullish confluence' : bear ? 'Bearish confluence' : 'Inactive',
      };
    }),
  ];

  const totalChecks = strategy.requiredConditions.length + strategy.bonusConditions.length;
  const availableCtx = mtfContexts.filter((c) => c && c.available && c.higherTimeframe);

  if (res.action === 'WAIT') {
    const reason = `Validated strategy "${strategy.name}" rules not met (Bull score ${res.bullScore}, Bear score ${res.bearScore}, need ≥${strategy.minScore} bonus + required conditions).`;
    const mtfSummary = availableCtx.length > 0
      ? availableCtx.map((c) => `${c.higherTimeframe?.toUpperCase()}:${c.trend}`).join(' · ')
      : 'None loaded';
    const diagnostics: SignalDiagnostics = {
      symbol,
      timeframe,
      latestCandleTime: latestAnyTime,
      confirmedCandleTime: latestConfirmedTime,
      formingCandleExcluded: formingExcluded,
      dataFreshness: dataStatus ?? 'HISTORICAL',
      lastUpdatedMs: now,
      candlesReceived: sorted.length,
      confirmedCandlesCount: confirmedCandles.length,
      indicatorStatus: latestSnap.atr14 !== null && latestSnap.ema20 !== null ? 'OK' : 'PARTIAL',
      indicatorDetails: {
        emaFast: latestSnap.ema20,
        emaSlow: latestSnap.ema50,
        emaMacro: latestSnap.ema200,
        rsi: latestSnap.rsi14,
        atr: latestSnap.atr14,
      },
      bullishScore: res.bullScore,
      bearishScore: res.bearScore,
      minRequiredScore: strategy.minScore,
      maxPossibleScore: strategy.bonusConditions.length,
      netLead: Math.abs(res.bullScore - res.bearScore),
      minNetLead: 0,
      scoringMode: 'validated-strategy',
      marketRegime: latestSnap.regime,
      structureTrend: latestSnap.trend,
      entryValidationStatus: 'NO_SETUP',
      riskRewardRatio: 0,
      rejectionReason: reason,
      finalDecision: 'WAIT',
      mtfSummary,
      generatedAt: now,
    };
    return {
      id: `slive-${symbol}-${timeframe}-${now}`,
      action: 'WAIT',
      direction: 'NONE',
      signalState: 'WAIT',
      signalBucket: 'HISTORICAL',
      marketPriceRef: latestConfirmed.close,
      symbol,
      displaySymbol,
      timeframe,
      timeframeProfileLabel: profile.label,
      entryPrice: 0,
      stopLoss: 0,
      tp1: 0,
      tp2: 0,
      tp3: 0,
      riskReward: 0,
      bullishConfluences: res.bullScore,
      bearishConfluences: res.bearScore,
      totalChecks,
      minConfirmationScore: strategy.minScore,
      generatedAt: now,
      expiresAt,
      signalCandleTime: currentAnchorTime,
      confirmedCandleTime: latestConfirmed.time,
      formingCandleExcluded: formingExcluded,
      confirmationMethod: strategy.entryConfirmation,
      strategyId: strategy.id,
      strategyName: strategy.name,
      strategyVersion: activeStrategy.version,
      strategyBacktest,
      marketRegime: latestSnap.regime,
      confidenceScore: 0,
      confidenceLabel: 'LOW',
      supportingReasons: [],
      invalidationReasons: [reason],
      rationale: `Active validated strategy "${strategy.name}" v${activeStrategy.version} reports WAIT (${latestSnap.regime}). ${reason}`,
      waitReason: reason,
      checklist,
      mtf: availableCtx[0],
      mtfContexts: availableCtx,
      source,
      dataStatus,
      diagnostics,
    };
  }

  const isLong = res.action === 'BUY';
  const entryZone = pickZoneForLive(strategy, res.action, latestSnap, confirmedCandles.slice(-40));
  const refPrice = latestConfirmed.close;

  if (!entryZone) {
    return {
      id: `slive-${symbol}-${timeframe}-${now}`,
      action: 'WAIT',
      direction: 'NONE',
      signalState: 'WAIT',
      symbol,
      displaySymbol,
      timeframe,
      timeframeProfileLabel: profile.label,
      entryPrice: 0,
      stopLoss: 0,
      tp1: 0,
      tp2: 0,
      tp3: 0,
      riskReward: 0,
      bullishConfluences: res.bullScore,
      bearishConfluences: res.bearScore,
      totalChecks,
      generatedAt: now,
      expiresAt,
      signalCandleTime: currentAnchorTime,
      confirmedCandleTime: latestConfirmed.time,
      formingCandleExcluded: formingExcluded,
      strategyId: strategy.id,
      strategyName: strategy.name,
      strategyVersion: activeStrategy.version,
      strategyBacktest,
      marketRegime: latestSnap.regime,
      confidenceScore: 0,
      confidenceLabel: 'LOW',
      supportingReasons: [],
      invalidationReasons: ['No valid smart retracement entry zone available.'],
      rationale: `Strategy triggered ${res.action} bias, but no valid smart entry retracement zone was located.`,
      waitReason: 'No valid smart retracement entry zone available.',
      checklist,
      mtf: availableCtx[0],
      mtfContexts: availableCtx,
      source,
      dataStatus,
    };
  }

  const levels = computeTradeLevels({
    action: res.action,
    currentPrice: refPrice,
    entryPrice: entryZone.optimalPrice,
    entryZone,
    atr14: latestSnap.atr14,
    supports: latestSnap.supports,
    resistances: latestSnap.resistances,
    bsl: latestSnap.bsl,
    ssl: latestSnap.ssl,
    orderBlocks: latestSnap.orderBlocks,
    swings: latestSnap.swings,
    fvgs: latestSnap.fvgs,
    riskConfig: {
      slAtrBuffer: profile.slAtrBuffer,
      minRiskAtr: profile.minRiskAtr,
      maxRiskAtr: profile.maxRiskAtr,
    },
  });

  const antiChase = evaluateAntiChase({
    action: res.action,
    confirmedCandles: confirmedCandles.slice(-12),
    referencePrice: refPrice,
    atr14: latestSnap.atr14,
    entryZone,
    plannedRr2: levels.rr2,
    config: {
      ...profile.antiChase,
      maxDistanceAtr: Math.max(strategy.maxChaseAtr, profile.antiChase.maxDistanceAtr * 0.9),
    },
  });

  const want = isLong ? 'bullish' : 'bearish';
  const opp = isLong ? 'bearish' : 'bullish';
  const htfAligned = availableCtx.filter((c) => c.trend === want).length;
  const htfOpposed = availableCtx.filter((c) => c.trend === opp).length;

  let conf = Math.round(
    45 +
      (ev.rankingScore / 100) * 28 +
      (htfAligned * 6 - htfOpposed * 7) +
      (activeStrategy.bestRegimes.includes(latestSnap.regime) ? 8 : -5)
  );
  conf = Math.max(20, Math.min(94, conf));
  const confidenceLabel: 'HIGH' | 'MEDIUM' | 'LOW' =
    conf >= 72 ? 'HIGH' : conf >= 52 ? 'MEDIUM' : 'LOW';

  const supportingReasons: string[] = [];
  const invalidationReasons: string[] = [];
  for (const c of checklist) {
    if (c.status === want) supportingReasons.push(`${c.label}: ${c.detail}`);
  }
  supportingReasons.push(
    `OOS-tested strategy (${strategyBacktest.totalTradesTested} trades, ${strategyBacktest.winRate}% win, PF ${strategyBacktest.profitFactor}).`
  );
  if (htfAligned > 0) {
    supportingReasons.push(`Contextual HTF confirmation: ${htfAligned}/${availableCtx.length} aligned.`);
  }
  invalidationReasons.push(
    `Stop loss invalidation at ${levels.stopLoss} (${levels.slAnchorLabel || 'structural boundary'}).`
  );
  if (htfOpposed > 0) {
    invalidationReasons.push(`Counter-HTF caution: ${htfOpposed}/${availableCtx.length} higher timeframe(s) oppose.`);
  }
  if (!activeStrategy.bestRegimes.includes(latestSnap.regime)) {
    invalidationReasons.push(`Current regime (${latestSnap.regime}) differs from top backtested regimes.`);
  }
  invalidationReasons.push(`Pending setup expires after ${profile.expiryMinutes}m if unconfirmed.`);

  const mtfSummary = availableCtx.length > 0
    ? availableCtx.map((c) => `${c.higherTimeframe?.toUpperCase()}:${c.trend}`).join(' · ')
    : 'None loaded';

  if (antiChase.triggered) {
    const diagnostics: SignalDiagnostics = {
      symbol,
      timeframe,
      latestCandleTime: latestAnyTime,
      confirmedCandleTime: latestConfirmedTime,
      formingCandleExcluded: formingExcluded,
      dataFreshness: dataStatus ?? 'HISTORICAL',
      lastUpdatedMs: now,
      candlesReceived: sorted.length,
      confirmedCandlesCount: confirmedCandles.length,
      indicatorStatus: latestSnap.atr14 !== null && latestSnap.ema20 !== null ? 'OK' : 'PARTIAL',
      indicatorDetails: {
        emaFast: latestSnap.ema20,
        emaSlow: latestSnap.ema50,
        emaMacro: latestSnap.ema200,
        rsi: latestSnap.rsi14,
        atr: latestSnap.atr14,
      },
      bullishScore: res.bullScore,
      bearishScore: res.bearScore,
      minRequiredScore: strategy.minScore,
      maxPossibleScore: strategy.bonusConditions.length,
      netLead: Math.abs(res.bullScore - res.bearScore),
      minNetLead: 0,
      scoringMode: 'validated-strategy',
      marketRegime: latestSnap.regime,
      structureTrend: latestSnap.trend,
      entryValidationStatus: 'WAITING_PULLBACK',
      riskRewardRatio: levels.rr2,
      rejectionReason: antiChase.reason || 'Anti-chase protection active.',
      finalDecision: 'WAITING_FOR_PULLBACK',
      mtfSummary,
      generatedAt: now,
    };
    return {
      id: `slive-${symbol}-${timeframe}-${now}`,
      action: 'WAIT',
      direction: 'NONE',
      signalState: 'WAITING_FOR_PULLBACK',
      signalBucket: 'HISTORICAL',
      marketPriceRef: refPrice,
      symbol,
      displaySymbol,
      timeframe,
      timeframeProfileLabel: profile.label,
      entryPrice: 0,
      stopLoss: 0,
      tp1: 0,
      tp2: 0,
      tp3: 0,
      riskReward: 0,
      bullishConfluences: res.bullScore,
      bearishConfluences: res.bearScore,
      totalChecks,
      minConfirmationScore: strategy.minScore,
      generatedAt: now,
      expiresAt,
      signalCandleTime: currentAnchorTime,
      confirmedCandleTime: latestConfirmed.time,
      formingCandleExcluded: formingExcluded,
      entryZone,
      antiChase,
      confirmationMethod: strategy.entryConfirmation,
      strategyId: strategy.id,
      strategyName: strategy.name,
      strategyVersion: activeStrategy.version,
      strategyBacktest,
      marketRegime: latestSnap.regime,
      confidenceScore: 30,
      confidenceLabel: 'LOW',
      supportingReasons: supportingReasons.slice(0, 4),
      invalidationReasons: [antiChase.reason || 'Waiting for pullback into entry zone.'],
      rationale: `Validated strategy "${strategy.name}" v${activeStrategy.version} (${latestSnap.regime}) flagged ${isLong ? 'LONG' : 'SHORT'} bias, but Anti-Chase is waiting for pullback into ${entryZone.label}.`,
      waitReason: antiChase.reason,
      checklist,
      mtf: availableCtx[0],
      mtfContexts: availableCtx,
      source,
      dataStatus,
      showOnChart: false,
      diagnostics,
    };
  }

  const signalState: SignalSetup['signalState'] = 'PENDING_ENTRY';

  const lifecycle: SignalLifecycleState = {
    status: 'WAITING_FOR_ENTRY',
    isPending: true,
    entryTriggered: false,
    confirmationMethod: strategy.entryConfirmation,
    tp1Hit: false,
    tp2Hit: false,
    tp3Hit: false,
    slHit: false,
    lastCheckedPrice: sorted[sorted.length - 1]?.close ?? refPrice,
    lastCheckedAt: now,
    statusNote: `Awaiting ${strategy.entryConfirmation} confirmation inside ${entryZone.label} (${entryZone.low}–${entryZone.high}).`,
    history: [
      {
        status: 'WAITING_FOR_ENTRY',
        price: levels.entryPrice,
        at: now,
        note: `Strategy "${strategy.name}" v${activeStrategy.version} generated PENDING ${isLong ? 'LONG' : 'SHORT'}.`,
      },
    ],
  };

  const signal: SignalSetup = {
    id: `slive-${symbol}-${timeframe}-${now}`,
    action: res.action,
    direction: isLong ? 'LONG' : 'SHORT',
    signalState,
    signalBucket: 'PENDING_ENTRY',
    marketPriceRef: refPrice,
    symbol,
    displaySymbol,
    timeframe,
    timeframeProfileLabel: profile.label,
    entryPrice: levels.entryPrice,
    stopLoss: levels.stopLoss,
    tp1: levels.tp1,
    tp2: levels.tp2,
    tp3: levels.tp3,
    riskReward: levels.riskReward,
    rr1: levels.rr1,
    rr2: levels.rr2,
    rr3: levels.rr3,
    bullishConfluences: res.bullScore,
    bearishConfluences: res.bearScore,
    totalChecks,
    minConfirmationScore: strategy.minScore,
    generatedAt: now,
    expiresAt,
    signalCandleTime: currentAnchorTime, // Anchors position box to current running candle!
    confirmedCandleTime: latestConfirmed.time,
    formingCandleExcluded: formingExcluded,
    entryZone,
    antiChase,
    confirmationMethod: strategy.entryConfirmation,
    slAnchorLabel: levels.slAnchorLabel,
    tpBasis: levels.tpBasis,
    strategyId: strategy.id,
    strategyName: strategy.name,
    strategyVersion: activeStrategy.version,
    strategyBacktest,
    marketRegime: latestSnap.regime,
    confidenceScore: conf,
    confidenceLabel,
    supportingReasons: supportingReasons.slice(0, 6),
    invalidationReasons: invalidationReasons.slice(0, 4),
    rationale: `Validated strategy "${strategy.name}" v${activeStrategy.version} (${latestSnap.regime}) triggered PENDING ${isLong ? 'LONG' : 'SHORT'} targeting ${entryZone.label} (${levels.entryPrice}) with structural SL and TP1–TP3.`,
    waitReason: undefined,
    checklist,
    lifecycle,
    mtf: availableCtx[0],
    mtfContexts: availableCtx,
    source,
    dataStatus,
  };

  signal.validation = validateSignalLevels(signal, {
    symbol,
    timeframe,
    currentPrice: refPrice,
  });

  signal.diagnostics = {
    symbol,
    timeframe,
    latestCandleTime: latestAnyTime,
    confirmedCandleTime: latestConfirmedTime,
    formingCandleExcluded: formingExcluded,
    dataFreshness: dataStatus ?? 'HISTORICAL',
    lastUpdatedMs: now,
    candlesReceived: sorted.length,
    confirmedCandlesCount: confirmedCandles.length,
    indicatorStatus: latestSnap.atr14 !== null && latestSnap.ema20 !== null ? 'OK' : 'PARTIAL',
    indicatorDetails: {
      emaFast: latestSnap.ema20,
      emaSlow: latestSnap.ema50,
      emaMacro: latestSnap.ema200,
      rsi: latestSnap.rsi14,
      atr: latestSnap.atr14,
    },
    bullishScore: res.bullScore,
    bearishScore: res.bearScore,
    minRequiredScore: strategy.minScore,
    maxPossibleScore: strategy.bonusConditions.length,
    netLead: Math.abs(res.bullScore - res.bearScore),
    minNetLead: 0,
    scoringMode: 'validated-strategy',
    marketRegime: latestSnap.regime,
    structureTrend: latestSnap.trend,
    entryValidationStatus: signal.validation.valid ? 'VALID' : 'REJECTED',
    riskRewardRatio: levels.rr2,
    rejectionReason: signal.validation.valid ? null : signal.validation.errors.join(' '),
    finalDecision: signal.validation.valid ? res.action : 'WAIT',
    mtfSummary,
    generatedAt: now,
  };

  return signal;
}

/**
 * Monitors live signal performance & current market regime against the active
 * validated strategy's historical benchmark. Flags deterioration without
 * fabricating metrics or silently switching strategies.
 */
export function monitorStrategyHealth(
  activeStrategy: ValidatedActiveStrategy,
  signalHistory: SignalSetup[],
  currentRegime: MarketRegime
): StrategyHealthReport {
  const stratSignals = signalHistory.filter(
    (s) =>
      s.strategyId === activeStrategy.strategy.id &&
      s.action !== 'WAIT' &&
      s.lifecycle &&
      (s.lifecycle.tp1Hit || s.lifecycle.tp2Hit || s.lifecycle.tp3Hit || s.lifecycle.slHit)
  );

  const expected = activeStrategy.evaluation.allMetrics;
  const regimeMatchesBest = activeStrategy.bestRegimes.includes(currentRegime);
  const alerts: string[] = [];

  if (!regimeMatchesBest) {
    alerts.push(
      `Current regime (${currentRegime}) is outside top historical regimes (${activeStrategy.bestRegimes.join(', ')}).`
    );
  }

  if (stratSignals.length < 5) {
    return {
      activeStrategyId: activeStrategy.strategy.id,
      activeStrategyName: activeStrategy.strategy.name,
      version: activeStrategy.version,
      status: 'insufficient-live-data',
      liveSampleCount: stratSignals.length,
      recentWinRate: null,
      recentTp3Rate: null,
      recentSlRate: null,
      expectedWinRate: expected.winRate,
      expectedTp3Rate: expected.tp3HitRate,
      expectedSlRate: expected.slHitRate,
      currentRegime,
      regimeMatchesBest,
      alerts,
      shouldTriggerResearch: !regimeMatchesBest && stratSignals.length >= 3,
      evaluatedAt: Date.now(),
    };
  }

  const recent = stratSignals.slice(0, 20);
  const wins = recent.filter((s) => s.lifecycle?.tp1Hit || s.lifecycle?.tp2Hit || s.lifecycle?.tp3Hit).length;
  const tp3s = recent.filter((s) => s.lifecycle?.tp3Hit).length;
  const sls = recent.filter((s) => s.lifecycle?.slHit && !s.lifecycle?.tp1Hit).length;

  const recentWinRate = Number(((wins / recent.length) * 100).toFixed(1));
  const recentTp3Rate = Number(((tp3s / recent.length) * 100).toFixed(1));
  const recentSlRate = Number(((sls / recent.length) * 100).toFixed(1));

  let status: StrategyHealthReport['status'] = 'healthy';
  let shouldTriggerResearch = false;

  if (recentWinRate + 18 < expected.winRate || recentSlRate - 15 > expected.slHitRate) {
    status = 'deteriorating';
    shouldTriggerResearch = true;
    alerts.push(
      `Live performance (${recentWinRate}% win, ${recentSlRate}% full SL) drifted significantly below historical baseline (${expected.winRate}% win, ${expected.slHitRate}% SL). Re-run strategy discovery.`
    );
  } else if (!regimeMatchesBest || recentWinRate + 10 < expected.winRate) {
    status = 'watch';
    alerts.push('Strategy performance or market regime warrants closer monitoring.');
  }

  return {
    activeStrategyId: activeStrategy.strategy.id,
    activeStrategyName: activeStrategy.strategy.name,
    version: activeStrategy.version,
    status,
    liveSampleCount: recent.length,
    recentWinRate,
    recentTp3Rate,
    recentSlRate,
    expectedWinRate: expected.winRate,
    expectedTp3Rate: expected.tp3HitRate,
    expectedSlRate: expected.slHitRate,
    currentRegime,
    regimeMatchesBest,
    alerts,
    shouldTriggerResearch,
    evaluatedAt: Date.now(),
  };
}
