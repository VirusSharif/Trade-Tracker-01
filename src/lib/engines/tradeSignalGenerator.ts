import type {
  AnalysisResult,
  Candle,
  ConfirmationCheck,
  EntryConfirmationMethod,
  FairValueGap,
  LiquiditySweep,
  MultiTimeframeStructure,
  OrderBlock,
  PriceLevel,
  SignalDiagnostics,
  SignalSetup,
  StructureEvent,
  SwingPoint,
  Timeframe,
  DataStatus,
} from '../../types/trading.ts';
import { computeTradeLevels, roundPriceForRef, validateSignalLevels } from './riskManagementEngine.ts';
import { createInitialLifecycle } from './signalLifecycleTracker.ts';
import { evaluateAntiChase, selectSmartEntryZone } from './smartEntryEngine.ts';
import { getTimeframeProfile } from './timeframeConfig.ts';

// Independent weighted strategy scoring weights per checklist ID (sum = 13.0)
export const CHECK_WEIGHTS: Record<string, number> = {
  structure: 2.4,        // BOS / CHoCH confirmation
  'ema-alignment': 2.0,  // Fast / Slow EMA trend alignment
  'liquidity-sweep': 1.8,// BSL / SSL sweep rejection
  rsi: 1.5,              // Timeframe-calibrated RSI momentum
  'order-blocks': 1.3,   // Active unmitigated Order Blocks
  fvg: 1.3,              // Active Fair Value Gaps / IFVG
  'ema-200': 1.0,        // Macro EMA filter
  'smc-zone': 1.0,       // Relative Premium / Discount zone
  'mtf-structure': 0.7,  // Contextual higher-timeframe bias (never a blind veto!)
};

const MAX_WEIGHTED_SCORE = Object.values(CHECK_WEIGHTS).reduce((s, w) => s + w, 0);

export interface SignalGenerationInput {
  symbol: string;
  timeframe: Timeframe;
  source: string;
  currentPrice: number; // Latest completed candle close
  livePrice?: number; // Optional live/forming price used strictly for anti-chase distance monitoring
  confirmedCandles?: Candle[];
  formingCandleExcluded?: boolean;
  atr14: number | null;
  ema20: number | null;
  ema50: number | null;
  ema200: number | null;
  rsi14: number | null;
  rsiState: AnalysisResult['rsiState'];
  structure: {
    trend: 'bullish' | 'bearish' | 'ranging';
    lastEvent: StructureEvent | null;
  };
  swings?: SwingPoint[];
  mtf?: MultiTimeframeStructure;
  mtfContexts?: MultiTimeframeStructure[];
  marketRegime?: string;
  zone: 'premium' | 'discount' | 'equilibrium';
  equilibrium: number;
  activeBullishFvgs: FairValueGap[];
  activeBearishFvgs: FairValueGap[];
  ifvgs: FairValueGap[];
  orderBlocks: OrderBlock[];
  supports: PriceLevel[];
  resistances: PriceLevel[];
  bsl: PriceLevel[];
  ssl: PriceLevel[];
  liquiditySweeps: LiquiditySweep[];
  generatedAt?: number;
  signalCandleTime?: number;
  confirmedCandleTime?: number;
  minConfirmationScore?: number; // Optional override; otherwise uses calibrated timeframe profile default
  confirmationMethod?: EntryConfirmationMethod; // Default 'candle-close'
  dataFreshness?: DataStatus;
  lastUpdatedMs?: number;
  candlesReceived?: number;
}

export function classifySimpleRegime(params: {
  close: number;
  emaFast: number | null;
  emaSlow: number | null;
  emaMacro: number | null;
  trend: 'bullish' | 'bearish' | 'ranging';
  atr: number | null;
  candles: Candle[];
}): string {
  const { close, emaFast, emaSlow, emaMacro, trend, atr, candles } = params;
  if (atr && atr > 0 && candles.length >= 25) {
    const recent = candles.slice(-20);
    const avgRange = recent.reduce((s, c) => s + (c.high - c.low), 0) / recent.length;
    if (avgRange > 0) {
      const ratio = atr / avgRange;
      if (ratio >= 1.45) return 'high-volatility';
      if (ratio <= 0.68 && trend === 'ranging') return 'low-volatility';
    }
  }
  if (emaFast !== null && emaSlow !== null) {
    const spreadPct = Math.abs(emaFast - emaSlow) / Math.max(close, 1e-6);
    const bull = emaFast > emaSlow && (emaMacro === null || emaSlow >= emaMacro * 0.994);
    const bear = emaFast < emaSlow && (emaMacro === null || emaSlow <= emaMacro * 1.006);
    if (trend === 'bullish' && bull && spreadPct >= 0.0004) return 'bullish-trend';
    if (trend === 'bearish' && bear && spreadPct >= 0.0004) return 'bearish-trend';
  }
  if (trend === 'ranging') return 'sideways-range';
  return 'transition';
}

export function evaluateConfluenceChecklist(input: SignalGenerationInput): ConfirmationCheck[] {
  const {
    timeframe,
    currentPrice,
    ema20,
    ema50,
    ema200,
    rsi14,
    rsiState,
    structure,
    mtf,
    mtfContexts,
    zone,
    equilibrium,
    activeBullishFvgs,
    activeBearishFvgs,
    ifvgs,
    orderBlocks,
    liquiditySweeps,
  } = input;

  const profile = getTimeframeProfile(timeframe);
  const checklist: ConfirmationCheck[] = [];

  // 1. Fast / Slow EMA Trend Alignment (timeframe-calibrated periods)
  if (ema20 !== null && ema50 !== null) {
    const bull = ema20 > ema50 && currentPrice >= ema20 * 0.999;
    const bear = ema20 < ema50 && currentPrice <= ema20 * 1.001;
    checklist.push({
      id: 'ema-alignment',
      label: `EMA ${profile.emaFast} / ${profile.emaSlow} Alignment`,
      status: bull ? 'bullish' : bear ? 'bearish' : 'neutral',
      detail: `EMA${profile.emaFast} ${roundPriceForRef(ema20, currentPrice)} vs EMA${profile.emaSlow} ${roundPriceForRef(ema50, currentPrice)}`,
    });
  } else {
    checklist.push({
      id: 'ema-alignment',
      label: `EMA ${profile.emaFast} / ${profile.emaSlow} Alignment`,
      status: 'neutral',
      detail: 'Insufficient candles for EMA alignment',
    });
  }

  // 2. Macro EMA Filter (timeframe-calibrated)
  if (ema200 !== null) {
    const above = currentPrice > ema200;
    checklist.push({
      id: 'ema-200',
      label: `EMA ${profile.emaMacro} Macro Filter`,
      status: above ? 'bullish' : 'bearish',
      detail: `Price is ${above ? 'above' : 'below'} EMA${profile.emaMacro} (${roundPriceForRef(ema200, currentPrice)})`,
    });
  } else {
    checklist.push({
      id: 'ema-200',
      label: `EMA ${profile.emaMacro} Macro Filter`,
      status: 'neutral',
      detail: `Fewer than ${profile.emaMacro} candles available`,
    });
  }

  // 3. Market Structure (BOS / CHoCH)
  checklist.push({
    id: 'structure',
    label: 'Market Structure (BOS / CHoCH)',
    status:
      structure.trend === 'bullish' ? 'bullish' : structure.trend === 'bearish' ? 'bearish' : 'neutral',
    detail: structure.lastEvent
      ? `Confirmed ${structure.lastEvent.direction} ${structure.lastEvent.type} at ${roundPriceForRef(structure.lastEvent.price, currentPrice)}`
      : 'No confirmed break of structure in completed candles',
  });

  // 4. Contextual Multi-Timeframe Confirmation (non-blocking)
  const contexts = (mtfContexts && mtfContexts.length > 0 ? mtfContexts : mtf ? [mtf] : []).filter(
    (c) => c && c.available && c.higherTimeframe
  );
  if (contexts.length > 0) {
    const bullHtf = contexts.filter((c) => c.trend === 'bullish').length;
    const bearHtf = contexts.filter((c) => c.trend === 'bearish').length;
    const labels = contexts.map((c) => `${c.higherTimeframe?.toUpperCase()}:${c.trend}`).join(' · ');
    checklist.push({
      id: 'mtf-structure',
      label: `MTF Context (${contexts.map((c) => c.higherTimeframe?.toUpperCase()).join('/')})`,
      status: bullHtf > bearHtf ? 'bullish' : bearHtf > bullHtf ? 'bearish' : 'neutral',
      detail: `Contextual only — ${labels}`,
    });
  } else {
    checklist.push({
      id: 'mtf-structure',
      label: 'MTF Context Filter',
      status: 'neutral',
      detail: mtf?.note || 'Higher-timeframe context not loaded',
    });
  }

  // 5. RSI Momentum (timeframe-calibrated period & thresholds)
  if (rsi14 !== null) {
    const bull = rsi14 >= profile.rsiBullFloor && rsi14 <= profile.rsiBullCap;
    const bear = rsi14 <= profile.rsiBearCap && rsi14 >= profile.rsiBearFloor;
    checklist.push({
      id: 'rsi',
      label: `RSI (${profile.rsiPeriod}) Momentum`,
      status: bull ? 'bullish' : bear ? 'bearish' : 'neutral',
      detail: `RSI ${rsi14.toFixed(1)} (${rsiState.replace('-', ' ')})`,
    });
  } else {
    checklist.push({
      id: 'rsi',
      label: `RSI (${profile.rsiPeriod}) Momentum`,
      status: 'neutral',
      detail: `Insufficient candles for RSI(${profile.rsiPeriod})`,
    });
  }

  // 6. Relative Premium / Discount Zone
  checklist.push({
    id: 'smc-zone',
    label: 'Premium / Discount Zone',
    status: zone === 'discount' ? 'bullish' : zone === 'premium' ? 'bearish' : 'neutral',
    detail: `Trading in ${zone} relative to equilibrium ${roundPriceForRef(equilibrium, currentPrice)}`,
  });

  // 7. Active Order Blocks
  const bullObCount = orderBlocks.filter((o) => o.direction === 'bullish').length;
  const bearObCount = orderBlocks.filter((o) => o.direction === 'bearish').length;
  checklist.push({
    id: 'order-blocks',
    label: 'Active Order Blocks',
    status: bullObCount > bearObCount ? 'bullish' : bearObCount > bullObCount ? 'bearish' : 'neutral',
    detail: `${bullObCount} bullish · ${bearObCount} bearish unmitigated`,
  });

  // 8. Unfilled Fair Value Gaps & IFVG
  checklist.push({
    id: 'fvg',
    label: 'Unfilled Fair Value Gaps (FVG/IFVG)',
    status:
      activeBullishFvgs.length > activeBearishFvgs.length
        ? 'bullish'
        : activeBearishFvgs.length > activeBullishFvgs.length
          ? 'bearish'
          : 'neutral',
    detail: `${activeBullishFvgs.length} bullish · ${activeBearishFvgs.length} bearish · ${ifvgs.length} inverted`,
  });

  // 9. Liquidity Sweeps
  const latestSweep = liquiditySweeps.length ? liquiditySweeps[liquiditySweeps.length - 1] : null;
  checklist.push({
    id: 'liquidity-sweep',
    label: 'Liquidity Sweeps (BSL / SSL)',
    status: latestSweep ? latestSweep.direction : 'neutral',
    detail: latestSweep
      ? `Confirmed ${latestSweep.label} at ${roundPriceForRef(latestSweep.sweptPrice, currentPrice)} (${latestSweep.direction} rejection)`
      : 'No recent BSL/SSL sweep rejection detected',
  });

  return checklist;
}

export function generateTradeSignal(input: SignalGenerationInput): SignalSetup {
  const {
    symbol,
    timeframe,
    source,
    currentPrice,
    livePrice,
    confirmedCandles = [],
    formingCandleExcluded = false,
    atr14,
    ema20,
    ema50,
    ema200,
    rsi14,
    structure,
    swings = [],
    mtf,
    mtfContexts,
    zone,
    activeBullishFvgs,
    activeBearishFvgs,
    ifvgs,
    orderBlocks,
    supports,
    resistances,
    bsl,
    ssl,
    liquiditySweeps,
  } = input;

  const profile = getTimeframeProfile(timeframe);
  const useCustomScoreOverride = typeof input.minConfirmationScore === 'number';
  const minConfirmationScore = input.minConfirmationScore ?? profile.defaultMinConfluenceScore;
  const requiredLead = profile.defaultNetLead;
  const confirmationMethod: EntryConfirmationMethod = input.confirmationMethod ?? 'candle-close';
  const generatedAt = input.generatedAt ?? Date.now();
  const expiresAt = generatedAt + profile.expiryMinutes * 60_000;
  const monitoringPrice = livePrice && livePrice > 0 ? livePrice : currentPrice;
  const dataFreshness: DataStatus = input.dataFreshness ?? 'HISTORICAL';
  const lastUpdatedMs = input.lastUpdatedMs ?? generatedAt;
  const candlesReceived = input.candlesReceived ?? confirmedCandles.length;
  const confirmedCandleTime = input.confirmedCandleTime ?? input.signalCandleTime ?? 0;
  const latestCandleTime = input.signalCandleTime ?? confirmedCandleTime;

  const marketRegime =
    input.marketRegime ||
    classifySimpleRegime({
      close: currentPrice,
      emaFast: ema20,
      emaSlow: ema50,
      emaMacro: ema200,
      trend: structure.trend,
      atr: atr14,
      candles: confirmedCandles,
    });

  const checklist = evaluateConfluenceChecklist(input);
  const bullishConfluences = checklist.filter((c) => c.status === 'bullish').length;
  const bearishConfluences = checklist.filter((c) => c.status === 'bearish').length;
  const totalChecks = checklist.length;

  // Weighted independent bullish vs bearish strategy scores (avoids brittle equal-weight blocking on 1M/5M)
  const bullWeighted = Number(
    checklist
      .filter((c) => c.status === 'bullish')
      .reduce((sum, c) => sum + (CHECK_WEIGHTS[c.id] ?? 1), 0)
      .toFixed(2)
  );
  const bearWeighted = Number(
    checklist
      .filter((c) => c.status === 'bearish')
      .reduce((sum, c) => sum + (CHECK_WEIGHTS[c.id] ?? 1), 0)
      .toFixed(2)
  );
  const weightedMinScore = useCustomScoreOverride
    ? Number((minConfirmationScore * 1.35).toFixed(2))
    : profile.weightedMinScore;
  const weightedNetLead = profile.weightedNetLead;
  const scoreLead = Number(Math.abs(bullWeighted - bearWeighted).toFixed(2));

  const indicatorAvailableCount = [ema20, ema50, ema200, rsi14, atr14].filter(
    (v) => v !== null && Number.isFinite(v)
  ).length;
  const indicatorStatus: SignalDiagnostics['indicatorStatus'] =
    indicatorAvailableCount === 5 ? 'OK' : indicatorAvailableCount >= 3 ? 'PARTIAL' : 'INSUFFICIENT';

  // Higher-timeframe context summary (CONTEXTUAL confirmation — NEVER a blind mandatory blocker!)
  const availableContexts = (
    mtfContexts && mtfContexts.length > 0 ? mtfContexts : mtf ? [mtf] : []
  ).filter((c) => c && c.available && c.higherTimeframe);
  const mtfSummary =
    availableContexts.length > 0
      ? availableContexts.map((c) => `${c.higherTimeframe?.toUpperCase()}:${c.trend}`).join(' · ')
      : 'None loaded';

  const makeDiagnostics = (params: {
    entryValidationStatus: SignalDiagnostics['entryValidationStatus'];
    riskRewardRatio: number;
    rejectionReason: string | null;
    finalDecision: SignalDiagnostics['finalDecision'];
  }): SignalDiagnostics => ({
    symbol,
    timeframe,
    latestCandleTime,
    confirmedCandleTime,
    formingCandleExcluded,
    dataFreshness,
    lastUpdatedMs,
    candlesReceived,
    confirmedCandlesCount: confirmedCandles.length,
    indicatorStatus,
    indicatorDetails: {
      emaFast: ema20 !== null ? roundPriceForRef(ema20, monitoringPrice) : null,
      emaSlow: ema50 !== null ? roundPriceForRef(ema50, monitoringPrice) : null,
      emaMacro: ema200 !== null ? roundPriceForRef(ema200, monitoringPrice) : null,
      rsi: rsi14 !== null ? Number(rsi14.toFixed(2)) : null,
      atr: atr14 !== null ? roundPriceForRef(atr14, monitoringPrice) : null,
    },
    bullishScore: bullWeighted,
    bearishScore: bearWeighted,
    minRequiredScore: weightedMinScore,
    maxPossibleScore: Number(MAX_WEIGHTED_SCORE.toFixed(1)),
    netLead: scoreLead,
    minNetLead: weightedNetLead,
    scoringMode: 'weighted',
    marketRegime,
    structureTrend: structure.trend,
    entryValidationStatus: params.entryValidationStatus,
    riskRewardRatio: params.riskRewardRatio,
    rejectionReason: params.rejectionReason,
    finalDecision: params.finalDecision,
    mtfSummary,
    generatedAt,
  });

  // Determine directional candidate independently using weighted scoring calibrated per timeframe
  let candidateAction: SignalSetup['action'] = 'WAIT';
  const bullQualified =
    (bullWeighted >= weightedMinScore && bullWeighted - bearWeighted >= weightedNetLead) ||
    (useCustomScoreOverride &&
      bullishConfluences >= minConfirmationScore &&
      bullishConfluences - bearishConfluences >= requiredLead);
  const bearQualified =
    (bearWeighted >= weightedMinScore && bearWeighted - bullWeighted >= weightedNetLead) ||
    (useCustomScoreOverride &&
      bearishConfluences >= minConfirmationScore &&
      bearishConfluences - bullishConfluences >= requiredLead);

  if (bullQualified && !bearQualified) {
    candidateAction = 'BUY';
  } else if (bearQualified && !bullQualified) {
    candidateAction = 'SELL';
  } else if (bullQualified && bearQualified) {
    candidateAction = bullWeighted > bearWeighted ? 'BUY' : bearWeighted > bullWeighted ? 'SELL' : 'WAIT';
  }

  let waitReason: string | undefined;
  let signalState: SignalSetup['signalState'] = 'WAIT';

  // Evaluate HTF contextual alignment WITHOUT blindly forcing WAIT on 1M/5M setups
  let htfAlignedCount = 0;
  let htfOpposedCount = 0;
  if (candidateAction !== 'WAIT' && availableContexts.length > 0) {
    const want = candidateAction === 'BUY' ? 'bullish' : 'bearish';
    const opp = candidateAction === 'BUY' ? 'bearish' : 'bullish';
    htfAlignedCount = availableContexts.filter((c) => c.trend === want).length;
    htfOpposedCount = availableContexts.filter((c) => c.trend === opp).length;

    // On 1M and 5M scalping timeframes, HTF opposition is purely contextual risk info — never a hard veto!
    const isScalpTf = timeframe === '1m' || timeframe === '5m';
    const scoreOfCandidate = candidateAction === 'BUY' ? bullWeighted : bearWeighted;
    if (
      !isScalpTf &&
      htfOpposedCount === availableContexts.length &&
      htfAlignedCount === 0 &&
      scoreOfCandidate < weightedMinScore + 1.2
    ) {
      const localStructureAgrees = structure.trend === want;
      if (!localStructureAgrees) {
        waitReason = `All higher timeframes (${availableContexts.map((c) => c.higherTimeframe?.toUpperCase()).join('/')}) oppose ${candidateAction} and local ${timeframe.toUpperCase()} structure does not confirm reversal (weighted score ${scoreOfCandidate.toFixed(1)} < ${(weightedMinScore + 1.2).toFixed(1)}).`;
        candidateAction = 'WAIT';
      }
    }
  }

  // If no directional candidate qualifies, emit WAIT cleanly with full diagnostics
  if (candidateAction === 'WAIT') {
    waitReason =
      waitReason ||
      `Weighted ${timeframe.toUpperCase()} score below threshold (Bull ${bullWeighted.toFixed(1)} vs Bear ${bearWeighted.toFixed(1)} / ${MAX_WEIGHTED_SCORE.toFixed(1)}; need ≥${weightedMinScore.toFixed(1)} with lead ≥${weightedNetLead.toFixed(1)}). Checks: ${bullishConfluences}B/${bearishConfluences}S of ${totalChecks}.`;
    const diagnostics = makeDiagnostics({
      entryValidationStatus: 'NO_SETUP',
      riskRewardRatio: 0,
      rejectionReason: waitReason,
      finalDecision: 'WAIT',
    });

    return {
      id: `sig-${symbol}-${timeframe}-${generatedAt}`,
      action: 'WAIT',
      direction: 'NONE',
      signalState: 'WAIT',
      signalBucket: 'HISTORICAL',
      marketPriceRef: monitoringPrice,
      timeframe,
      timeframeProfileLabel: profile.label,
      symbol,
      source,
      entryPrice: 0,
      stopLoss: 0,
      tp1: 0,
      tp2: 0,
      tp3: 0,
      riskReward: 0,
      rr1: 0,
      rr2: 0,
      rr3: 0,
      bullishConfluences,
      bearishConfluences,
      totalChecks,
      minConfirmationScore,
      generatedAt,
      expiresAt,
      signalCandleTime: latestCandleTime,
      confirmedCandleTime,
      formingCandleExcluded,
      confirmationMethod,
      marketRegime,
      strategyName: `${profile.label} SMC Weighted`,
      strategyVersion: '2.1.0-weighted',
      rationale: waitReason,
      waitReason,
      checklist,
      supportingReasons: [],
      invalidationReasons: [waitReason],
      confidenceScore: 0,
      confidenceLabel: 'LOW',
      validation: validateSignalLevels(
        {
          action: 'WAIT',
          symbol,
          timeframe,
          entryPrice: 0,
          stopLoss: 0,
          tp1: 0,
          tp2: 0,
          tp3: 0,
        },
        { symbol, timeframe, currentPrice: monitoringPrice }
      ),
      mtf,
      mtfContexts: availableContexts,
      liquiditySweeps: liquiditySweeps.slice(-4),
      showOnChart: false,
      diagnostics,
    };
  }

  // 1. SMART ENTRY SELECTION (never blindly use current candle close!)
  const entryZone = selectSmartEntryZone({
    action: candidateAction,
    confirmedCandles,
    referencePrice: monitoringPrice,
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
  });

  const plannedEntry = entryZone?.optimalPrice ?? currentPrice;

  // 2. Compute SL (timeframe-calibrated technical invalidation + ATR buffer) & TP1-3
  let levels = computeTradeLevels({
    action: candidateAction,
    currentPrice: monitoringPrice,
    entryPrice: plannedEntry,
    entryZone,
    atr14,
    supports,
    resistances,
    bsl,
    ssl,
    orderBlocks,
    swings,
    fvgs: [...activeBullishFvgs, ...activeBearishFvgs],
    riskConfig: {
      slAtrBuffer: profile.slAtrBuffer,
      minRiskAtr: profile.minRiskAtr,
      maxRiskAtr: profile.maxRiskAtr,
    },
  });

  // 3. ANTI-CHASE PROTECTION calibrated per timeframe
  const antiChase = entryZone
    ? evaluateAntiChase({
        action: candidateAction,
        confirmedCandles,
        referencePrice: monitoringPrice,
        atr14,
        entryZone,
        plannedRr2: levels.rr2,
        config: profile.antiChase,
      })
    : undefined;

  if (antiChase?.triggered) {
    waitReason = antiChase.reason;
    signalState = 'WAITING_FOR_PULLBACK';
    const diagnostics = makeDiagnostics({
      entryValidationStatus: 'WAITING_PULLBACK',
      riskRewardRatio: levels.rr2,
      rejectionReason: waitReason || 'Anti-chase protection active: waiting for pullback.',
      finalDecision: 'WAITING_FOR_PULLBACK',
    });
    return {
      id: `sig-${symbol}-${timeframe}-${generatedAt}`,
      action: 'WAIT',
      direction: 'NONE',
      signalState,
      signalBucket: 'HISTORICAL',
      marketPriceRef: monitoringPrice,
      timeframe,
      timeframeProfileLabel: profile.label,
      symbol,
      source,
      entryPrice: 0,
      stopLoss: 0,
      tp1: 0,
      tp2: 0,
      tp3: 0,
      riskReward: 0,
      rr1: 0,
      rr2: 0,
      rr3: 0,
      bullishConfluences,
      bearishConfluences,
      totalChecks,
      minConfirmationScore,
      generatedAt,
      expiresAt,
      signalCandleTime: latestCandleTime,
      confirmedCandleTime,
      formingCandleExcluded,
      entryZone: entryZone ?? undefined,
      antiChase,
      confirmationMethod,
      marketRegime,
      strategyName: `${profile.label} SMC Weighted`,
      strategyVersion: '2.1.0-weighted',
      rationale: waitReason || 'Anti-chase protection active: waiting for pullback.',
      waitReason,
      checklist,
      supportingReasons: [],
      invalidationReasons: [waitReason || 'Waiting for retracement into planned entry zone.'],
      confidenceScore: 30,
      confidenceLabel: 'LOW',
      validation: validateSignalLevels(
        {
          action: 'WAIT',
          symbol,
          timeframe,
          entryPrice: 0,
          stopLoss: 0,
          tp1: 0,
          tp2: 0,
          tp3: 0,
        },
        { symbol, timeframe, currentPrice: monitoringPrice }
      ),
      mtf,
      mtfContexts: availableContexts,
      liquiditySweeps: liquiditySweeps.slice(-4),
      showOnChart: false,
      diagnostics,
    };
  }

  // 4. Strict validation of all 5 levels
  let action: SignalSetup['action'] = candidateAction;
  let validation = validateSignalLevels(
    {
      action,
      symbol,
      timeframe,
      entryPrice: levels.entryPrice,
      stopLoss: levels.stopLoss,
      tp1: levels.tp1,
      tp2: levels.tp2,
      tp3: levels.tp3,
    },
    { symbol, timeframe, currentPrice: monitoringPrice }
  );

  if (!validation.valid) {
    waitReason = `Setup rejected by risk validation: ${validation.errors.join(' ')}`;
    action = 'WAIT';
    levels = computeTradeLevels({
      action: 'WAIT',
      currentPrice: monitoringPrice,
      atr14,
      supports,
      resistances,
      bsl,
      ssl,
    });
    validation = validateSignalLevels(
      {
        action: 'WAIT',
        symbol,
        timeframe,
        entryPrice: 0,
        stopLoss: 0,
        tp1: 0,
        tp2: 0,
        tp3: 0,
      },
      { symbol, timeframe, currentPrice: monitoringPrice }
    );
  }

  const isActionable = action !== 'WAIT' && validation.valid;
  const direction: SignalSetup['direction'] =
    action === 'BUY' ? 'LONG' : action === 'SELL' ? 'SHORT' : 'NONE';
  signalState = isActionable ? 'PENDING_ENTRY' : 'WAIT';

  const alignedScore = action === 'BUY' ? bullishConfluences : bearishConfluences;
  const opposingScore = action === 'BUY' ? bearishConfluences : bullishConfluences;
  const alignedWeight = action === 'BUY' ? bullWeighted : bearWeighted;

  // Compute transparent signal confidence (0-100) reflecting weighted score + MTF context + R:R
  let conf = 36 + Math.round((alignedWeight / MAX_WEIGHTED_SCORE) * 48);
  conf += htfAlignedCount * 6 - htfOpposedCount * 6;
  if (levels.rr2 >= 2.0) conf += 5;
  if (marketRegime === 'high-volatility') conf -= 6;
  conf = Math.max(22, Math.min(92, conf));
  const confidenceLabel: 'HIGH' | 'MEDIUM' | 'LOW' =
    conf >= 72 ? 'HIGH' : conf >= 52 ? 'MEDIUM' : 'LOW';

  // Build transparent supporting & invalidation reasons
  const supportingReasons: string[] = [];
  const invalidationReasons: string[] = [];
  const wantBias = action === 'BUY' ? 'bullish' : 'bearish';
  for (const c of checklist) {
    if (c.status === wantBias) supportingReasons.push(`${c.label}: ${c.detail}`);
  }
  if (entryZone) {
    supportingReasons.push(`Planned retracement entry at ${entryZone.label} (${levels.entryPrice})`);
  }
  if (availableContexts.length > 0 && htfAlignedCount > 0) {
    supportingReasons.push(`Contextual HTF confirmation: ${htfAlignedCount}/${availableContexts.length} aligned.`);
  }
  invalidationReasons.push(
    `Hard stop loss invalidation at ${levels.stopLoss} (${levels.slAnchorLabel || 'structural boundary'}).`
  );
  if (htfOpposedCount > 0) {
    invalidationReasons.push(
      `Counter-HTF caution: ${htfOpposedCount}/${availableContexts.length} higher timeframe(s) oppose ${action} direction.`
    );
  }
  if (opposingScore > 0) {
    invalidationReasons.push(`${opposingScore} of ${totalChecks} ${timeframe.toUpperCase()} checks show opposing pressure.`);
  }
  invalidationReasons.push(`Setup expires if entry is not confirmed within ${profile.expiryMinutes}m (${profile.maxWaitBars} bars).`);

  // Position box anchor is strictly independent of historical SMC structure origin candles
  const anchorCandleTime = latestCandleTime;
  const rationale =
    action === 'BUY'
      ? `Weighted score ${bullWeighted.toFixed(1)}B vs ${bearWeighted.toFixed(1)}S (${alignedScore}/${totalChecks} ${timeframe.toUpperCase()} checks, ${marketRegime}, RSI ${rsi14?.toFixed(1) ?? 'n/a'}, ${zone} zone). Pending LONG at ${entryZone?.label ?? 'retracement zone'} (${levels.entryPrice}); SL ${levels.stopLoss}.`
      : action === 'SELL'
        ? `Weighted score ${bearWeighted.toFixed(1)}S vs ${bullWeighted.toFixed(1)}B (${alignedScore}/${totalChecks} ${timeframe.toUpperCase()} checks, ${marketRegime}, RSI ${rsi14?.toFixed(1) ?? 'n/a'}, ${zone} zone). Pending SHORT at ${entryZone?.label ?? 'retracement zone'} (${levels.entryPrice}); SL ${levels.stopLoss}.`
        : waitReason || 'No actionable setup.';

  const diagnostics = makeDiagnostics({
    entryValidationStatus: isActionable ? 'VALID' : 'REJECTED',
    riskRewardRatio: isActionable ? levels.rr2 : 0,
    rejectionReason: isActionable ? null : waitReason || 'Risk validation rejected trade levels.',
    finalDecision: isActionable ? (action === 'BUY' ? 'BUY' : 'SELL') : 'WAIT',
  });

  return {
    id: `sig-${symbol}-${timeframe}-${generatedAt}`,
    action,
    direction,
    signalState,
    signalBucket: isActionable ? 'PENDING_ENTRY' : 'HISTORICAL',
    marketPriceRef: monitoringPrice,
    timeframe,
    timeframeProfileLabel: profile.label,
    symbol,
    source,
    entryPrice: levels.entryPrice,
    stopLoss: levels.stopLoss,
    tp1: levels.tp1,
    tp2: levels.tp2,
    tp3: levels.tp3,
    riskReward: levels.riskReward,
    rr1: levels.rr1,
    rr2: levels.rr2,
    rr3: levels.rr3,
    bullishConfluences,
    bearishConfluences,
    totalChecks,
    minConfirmationScore,
    generatedAt,
    expiresAt,
    signalCandleTime: anchorCandleTime,
    confirmedCandleTime,
    formingCandleExcluded,
    entryZone: entryZone ?? undefined,
    antiChase,
    confirmationMethod,
    slAnchorLabel: levels.slAnchorLabel,
    tpBasis: levels.tpBasis,
    strategyName: `${profile.label} SMC Weighted`,
    strategyVersion: '2.1.0-weighted',
    marketRegime,
    confidenceScore: conf,
    confidenceLabel,
    supportingReasons: supportingReasons.slice(0, 6),
    invalidationReasons: invalidationReasons.slice(0, 4),
    strategyBacktest: undefined, // Untested baseline profile — never fabricate backtest stats!
    rationale,
    waitReason,
    checklist,
    validation,
    lifecycle: isActionable
      ? createInitialLifecycle(monitoringPrice, generatedAt, true, confirmationMethod, entryZone?.label)
      : undefined,
    mtf,
    mtfContexts: availableContexts,
    liquiditySweeps: liquiditySweeps.slice(-4),
    showOnChart: isActionable,
    diagnostics,
  };
}
