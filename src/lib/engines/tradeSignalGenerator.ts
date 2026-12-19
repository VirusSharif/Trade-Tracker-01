import type {
  AnalysisResult,
  ConfirmationCheck,
  FairValueGap,
  LiquiditySweep,
  MultiTimeframeStructure,
  OrderBlock,
  PriceLevel,
  SignalSetup,
  StructureEvent,
  Timeframe,
} from '../../types/trading';
import { computeTradeLevels, roundPriceForRef, validateSignalLevels } from './riskManagementEngine';
import { createInitialLifecycle } from './signalLifecycleTracker';

export interface SignalGenerationInput {
  symbol: string;
  timeframe: Timeframe;
  source: string;
  currentPrice: number;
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
  mtf?: MultiTimeframeStructure;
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
}

export function evaluateConfluenceChecklist(input: SignalGenerationInput): ConfirmationCheck[] {
  const {
    currentPrice,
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
    liquiditySweeps,
  } = input;

  const checklist: ConfirmationCheck[] = [];

  // 1. EMA 20 / 50 Trend Alignment
  if (ema20 !== null && ema50 !== null) {
    const bull = ema20 > ema50 && currentPrice > ema20;
    const bear = ema20 < ema50 && currentPrice < ema20;
    checklist.push({
      id: 'ema-alignment',
      label: 'EMA 20 / 50 Trend Alignment',
      status: bull ? 'bullish' : bear ? 'bearish' : 'neutral',
      detail: `EMA20 ${roundPriceForRef(ema20, currentPrice)} vs EMA50 ${roundPriceForRef(ema50, currentPrice)}`,
    });
  } else {
    checklist.push({
      id: 'ema-alignment',
      label: 'EMA 20 / 50 Trend Alignment',
      status: 'neutral',
      detail: 'Insufficient candles for EMA alignment',
    });
  }

  // 2. EMA 200 Macro Filter
  if (ema200 !== null) {
    const above = currentPrice > ema200;
    checklist.push({
      id: 'ema-200',
      label: 'EMA 200 Macro Filter',
      status: above ? 'bullish' : 'bearish',
      detail: `Price is ${above ? 'above' : 'below'} EMA200 (${roundPriceForRef(ema200, currentPrice)})`,
    });
  } else {
    checklist.push({
      id: 'ema-200',
      label: 'EMA 200 Macro Filter',
      status: 'neutral',
      detail: 'Fewer than 200 candles available',
    });
  }

  // 3. Market Structure (BOS / CHoCH)
  checklist.push({
    id: 'structure',
    label: 'Market Structure (BOS / CHoCH)',
    status:
      structure.trend === 'bullish' ? 'bullish' : structure.trend === 'bearish' ? 'bearish' : 'neutral',
    detail: structure.lastEvent
      ? `Latest ${structure.lastEvent.direction} ${structure.lastEvent.type} at ${roundPriceForRef(structure.lastEvent.price, currentPrice)}`
      : 'No confirmed break of structure in loaded window',
  });

  // 4. Multi-Timeframe Structure (when available)
  if (mtf && mtf.available && mtf.higherTimeframe) {
    checklist.push({
      id: 'mtf-structure',
      label: `MTF Structure (${mtf.higherTimeframe.toUpperCase()})`,
      status: mtf.trend === 'bullish' ? 'bullish' : mtf.trend === 'bearish' ? 'bearish' : 'neutral',
      detail: mtf.note,
    });
  } else {
    checklist.push({
      id: 'mtf-structure',
      label: 'MTF Structure Filter',
      status: 'neutral',
      detail: mtf?.note || 'Higher-timeframe context not loaded',
    });
  }

  // 5. RSI (14) Momentum
  if (rsi14 !== null) {
    const bull = rsi14 >= 50 && rsi14 < 70;
    const bear = rsi14 <= 50 && rsi14 > 30;
    checklist.push({
      id: 'rsi',
      label: 'RSI (14) Momentum',
      status: bull ? 'bullish' : bear ? 'bearish' : 'neutral',
      detail: `RSI ${rsi14.toFixed(1)} (${rsiState.replace('-', ' ')})`,
    });
  } else {
    checklist.push({
      id: 'rsi',
      label: 'RSI (14) Momentum',
      status: 'neutral',
      detail: 'Insufficient candles for RSI(14)',
    });
  }

  // 6. Premium / Discount Zone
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
      ? `Recent ${latestSweep.label} at ${roundPriceForRef(latestSweep.sweptPrice, currentPrice)} (${latestSweep.direction} rejection)`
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
    atr14,
    rsi14,
    structure,
    mtf,
    zone,
    supports,
    resistances,
    bsl,
    ssl,
    liquiditySweeps,
  } = input;

  const generatedAt = input.generatedAt ?? Date.now();
  const checklist = evaluateConfluenceChecklist(input);
  const bullishConfluences = checklist.filter((c) => c.status === 'bullish').length;
  const bearishConfluences = checklist.filter((c) => c.status === 'bearish').length;
  const totalChecks = checklist.length;

  // Threshold scales cleanly with 9 total checks (require strong conviction >= 5 and net lead >= 2)
  let action: SignalSetup['action'] = 'WAIT';
  if (bullishConfluences >= 5 && bullishConfluences - bearishConfluences >= 2) {
    action = 'BUY';
  } else if (bearishConfluences >= 5 && bearishConfluences - bullishConfluences >= 2) {
    action = 'SELL';
  }

  let levels = computeTradeLevels({
    action,
    currentPrice,
    atr14,
    supports,
    resistances,
    bsl,
    ssl,
  });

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
    { symbol, timeframe, currentPrice }
  );

  // If a candidate BUY/SELL somehow fails strict validation, refuse to emit broken levels
  let waitReason: string | undefined;
  if (action !== 'WAIT' && !validation.valid) {
    waitReason = `Signal rejected by risk validation: ${validation.errors.join(' ')}`;
    action = 'WAIT';
    levels = computeTradeLevels({
      action: 'WAIT',
      currentPrice,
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
      { symbol, timeframe, currentPrice }
    );
  }

  let rationale = '';
  if (action === 'BUY') {
    rationale = `${bullishConfluences}/${totalChecks} deterministic checks align bullishly (${structure.trend} structure, RSI ${rsi14?.toFixed(1) ?? 'n/a'}, ${zone} zone${mtf?.available ? `, HTF ${mtf.higherTimeframe?.toUpperCase()} ${mtf.trend}` : ''}). Stop placed below structural invalidation.`;
  } else if (action === 'SELL') {
    rationale = `${bearishConfluences}/${totalChecks} deterministic checks align bearishly (${structure.trend} structure, RSI ${rsi14?.toFixed(1) ?? 'n/a'}, ${zone} zone${mtf?.available ? `, HTF ${mtf.higherTimeframe?.toUpperCase()} ${mtf.trend}` : ''}). Stop placed above structural invalidation.`;
  } else {
    waitReason =
      waitReason ||
      `Mixed confluence (${bullishConfluences} bullish vs ${bearishConfluences} bearish of ${totalChecks} checks). Waiting for cleaner BOS/CHoCH, EMA alignment, liquidity sweep, or momentum confirmation before issuing an actionable entry.`;
    rationale = waitReason;
  }

  const direction: SignalSetup['direction'] =
    action === 'BUY' ? 'LONG' : action === 'SELL' ? 'SHORT' : 'NONE';

  return {
    id: `sig-${symbol}-${timeframe}-${generatedAt}`,
    action,
    direction,
    timeframe,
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
    generatedAt,
    signalCandleTime: input.signalCandleTime,
    rationale,
    waitReason,
    checklist,
    validation,
    lifecycle:
      action === 'WAIT'
        ? undefined
        : createInitialLifecycle(currentPrice, generatedAt, validation.valid),
    mtf,
    liquiditySweeps: liquiditySweeps.slice(-4),
    showOnChart: action !== 'WAIT' && validation.valid,
  };
}
