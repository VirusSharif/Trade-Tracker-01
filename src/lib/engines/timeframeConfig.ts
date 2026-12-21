import type { Timeframe } from '../../types/trading.ts';

export interface TimeframeAntiChaseProfile {
  maxDistanceAtr: number;
  extendedBodyAtr: number;
  extendedDisplacementAtr: number;
  maxExtendedDistanceAtr: number;
  minimumRrRequired: number;
}

export interface TimeframeParamVariant {
  id: string;
  label: string;
  minScoreOffset: number;
  slAtrBuffer: number;
  tp3Multiple: number;
  maxChaseAtr: number;
  maxWaitBars: number;
  entryConfirmation: 'candle-close' | 'zone-rejection' | 'touch';
}

export interface TimeframeProfile {
  timeframe: Timeframe;
  label: string;
  category: 'scalping' | 'intraday' | 'swing' | 'position';
  contextualHigherTimeframes: Timeframe[];
  emaFast: number;
  emaSlow: number;
  emaMacro: number;
  rsiPeriod: number;
  rsiBullFloor: number;
  rsiBullCap: number;
  rsiBearFloor: number;
  rsiBearCap: number;
  atrPeriod: number;
  swingLookback: number;
  fvgMinAtr: number;
  obImpulseAtr: number;
  sweepLookbackBars: number;
  rangeLookbackBars: number;
  /** Fraction of the recent range height used as equilibrium dead-zone (e.g. 0.08 = 46%..54%) */
  eqBandRatio: number;
  /** Relative cluster tolerance for S/R & BSL/SSL levels */
  srClusterTolerancePct: number;
  /** Minimum confluence checks required on this timeframe (out of 9) */
  defaultMinConfluenceScore: number;
  /** Minimum directional lead (bull - bear or bear - bull) */
  defaultNetLead: number;
  /** Weighted scoring threshold (out of sum of check weights, ~13.0) */
  weightedMinScore: number;
  /** Minimum weighted directional lead (bull - bear or bear - bull) */
  weightedNetLead: number;
  antiChase: TimeframeAntiChaseProfile;
  slAtrBuffer: number;
  minRiskAtr: number;
  maxRiskAtr: number;
  maxWaitBars: number;
  maxHoldBars: number;
  expiryMinutes: number;
  /** Realistic round-trip crypto fee+slippage allowance & FX/stock override */
  cryptoFeeBps: number;
  cryptoSlippageBps: number;
  defaultHistoryLimit: number;
  /** Minimum completed trades required to treat a backtest on this TF as validated */
  minValidatedTrades: number;
  parameterVariants: TimeframeParamVariant[];
}

export const ALL_TIMEFRAMES: Timeframe[] = ['1m', '5m', '15m', '30m', '1h', '4h', '1d', '1w'];

export const TIMEFRAME_PROFILES: Record<Timeframe, TimeframeProfile> = {
  '1m': {
    timeframe: '1m',
    label: '1M Scalping',
    category: 'scalping',
    contextualHigherTimeframes: ['5m', '15m'],
    emaFast: 9,
    emaSlow: 21,
    emaMacro: 100,
    rsiPeriod: 9,
    rsiBullFloor: 48,
    rsiBullCap: 74,
    rsiBearFloor: 26,
    rsiBearCap: 52,
    atrPeriod: 10,
    swingLookback: 2,
    fvgMinAtr: 0.08,
    obImpulseAtr: 1.05,
    sweepLookbackBars: 28,
    rangeLookbackBars: 40,
    eqBandRatio: 0.08,
    srClusterTolerancePct: 0.0012,
    defaultMinConfluenceScore: 4,
    defaultNetLead: 1,
    weightedMinScore: 4.5,
    weightedNetLead: 1.5,
    antiChase: {
      maxDistanceAtr: 3.1,
      extendedBodyAtr: 1.9,
      extendedDisplacementAtr: 3.0,
      maxExtendedDistanceAtr: 0.9,
      minimumRrRequired: 1.35,
    },
    slAtrBuffer: 0.45,
    minRiskAtr: 0.85,
    maxRiskAtr: 3.2,
    maxWaitBars: 10,
    maxHoldBars: 36,
    expiryMinutes: 15,
    cryptoFeeBps: 4, // Maker-oriented limit retest assumption (clearly labeled)
    cryptoSlippageBps: 2,
    defaultHistoryLimit: 1000,
    minValidatedTrades: 10,
    parameterVariants: [
      { id: 'scalp-fast', label: 'Fast Retest', minScoreOffset: -1, slAtrBuffer: 0.4, tp3Multiple: 2.8, maxChaseAtr: 3.2, maxWaitBars: 8, entryConfirmation: 'touch' },
      { id: 'scalp-bal', label: 'Balanced Close', minScoreOffset: 0, slAtrBuffer: 0.45, tp3Multiple: 3.2, maxChaseAtr: 2.8, maxWaitBars: 10, entryConfirmation: 'candle-close' },
      { id: 'scalp-rej', label: 'Rejection Wick', minScoreOffset: 0, slAtrBuffer: 0.5, tp3Multiple: 3.5, maxChaseAtr: 2.6, maxWaitBars: 12, entryConfirmation: 'zone-rejection' },
    ],
  },
  '5m': {
    timeframe: '5m',
    label: '5M Intraday Scalp',
    category: 'scalping',
    contextualHigherTimeframes: ['15m', '1h'],
    emaFast: 12,
    emaSlow: 26,
    emaMacro: 120,
    rsiPeriod: 11,
    rsiBullFloor: 48,
    rsiBullCap: 72,
    rsiBearFloor: 28,
    rsiBearCap: 52,
    atrPeriod: 12,
    swingLookback: 2,
    fvgMinAtr: 0.1,
    obImpulseAtr: 1.15,
    sweepLookbackBars: 32,
    rangeLookbackBars: 48,
    eqBandRatio: 0.08,
    srClusterTolerancePct: 0.002,
    defaultMinConfluenceScore: 4,
    defaultNetLead: 1,
    weightedMinScore: 4.8,
    weightedNetLead: 1.6,
    antiChase: {
      maxDistanceAtr: 2.9,
      extendedBodyAtr: 1.75,
      extendedDisplacementAtr: 2.8,
      maxExtendedDistanceAtr: 0.8,
      minimumRrRequired: 1.4,
    },
    slAtrBuffer: 0.42,
    minRiskAtr: 0.8,
    maxRiskAtr: 3.2,
    maxWaitBars: 12,
    maxHoldBars: 42,
    expiryMinutes: 60,
    cryptoFeeBps: 6,
    cryptoSlippageBps: 2,
    defaultHistoryLimit: 1000,
    minValidatedTrades: 10,
    parameterVariants: [
      { id: 'm5-retest', label: 'Momentum Retest', minScoreOffset: -1, slAtrBuffer: 0.38, tp3Multiple: 3.0, maxChaseAtr: 3.0, maxWaitBars: 10, entryConfirmation: 'touch' },
      { id: 'm5-bal', label: 'Balanced Close', minScoreOffset: 0, slAtrBuffer: 0.42, tp3Multiple: 3.3, maxChaseAtr: 2.7, maxWaitBars: 12, entryConfirmation: 'candle-close' },
      { id: 'm5-strict', label: 'Strict Rejection', minScoreOffset: 1, slAtrBuffer: 0.48, tp3Multiple: 3.6, maxChaseAtr: 2.5, maxWaitBars: 14, entryConfirmation: 'zone-rejection' },
    ],
  },
  '15m': {
    timeframe: '15m',
    label: '15M Intraday',
    category: 'intraday',
    contextualHigherTimeframes: ['1h', '4h'],
    emaFast: 15,
    emaSlow: 34,
    emaMacro: 150,
    rsiPeriod: 12,
    rsiBullFloor: 49,
    rsiBullCap: 71,
    rsiBearFloor: 29,
    rsiBearCap: 51,
    atrPeriod: 14,
    swingLookback: 3,
    fvgMinAtr: 0.11,
    obImpulseAtr: 1.25,
    sweepLookbackBars: 36,
    rangeLookbackBars: 54,
    eqBandRatio: 0.09,
    srClusterTolerancePct: 0.003,
    defaultMinConfluenceScore: 4,
    defaultNetLead: 2,
    weightedMinScore: 5.4,
    weightedNetLead: 2.0,
    antiChase: {
      maxDistanceAtr: 2.8,
      extendedBodyAtr: 1.6,
      extendedDisplacementAtr: 2.6,
      maxExtendedDistanceAtr: 0.72,
      minimumRrRequired: 1.45,
    },
    slAtrBuffer: 0.38,
    minRiskAtr: 0.7,
    maxRiskAtr: 3.2,
    maxWaitBars: 12,
    maxHoldBars: 44,
    expiryMinutes: 180,
    cryptoFeeBps: 8,
    cryptoSlippageBps: 3,
    defaultHistoryLimit: 1000,
    minValidatedTrades: 8,
    parameterVariants: [
      { id: 'm15-touch', label: 'Active Retest', minScoreOffset: 0, slAtrBuffer: 0.35, tp3Multiple: 3.0, maxChaseAtr: 2.9, maxWaitBars: 10, entryConfirmation: 'touch' },
      { id: 'm15-bal', label: 'Balanced Close', minScoreOffset: 0, slAtrBuffer: 0.38, tp3Multiple: 3.2, maxChaseAtr: 2.6, maxWaitBars: 12, entryConfirmation: 'candle-close' },
      { id: 'm15-rej', label: 'Zone Rejection', minScoreOffset: 1, slAtrBuffer: 0.44, tp3Multiple: 3.6, maxChaseAtr: 2.5, maxWaitBars: 14, entryConfirmation: 'zone-rejection' },
    ],
  },
  '30m': {
    timeframe: '30m',
    label: '30M Intraday',
    category: 'intraday',
    contextualHigherTimeframes: ['1h', '4h'],
    emaFast: 20,
    emaSlow: 50,
    emaMacro: 200,
    rsiPeriod: 14,
    rsiBullFloor: 50,
    rsiBullCap: 70,
    rsiBearFloor: 30,
    rsiBearCap: 50,
    atrPeriod: 14,
    swingLookback: 3,
    fvgMinAtr: 0.12,
    obImpulseAtr: 1.35,
    sweepLookbackBars: 38,
    rangeLookbackBars: 60,
    eqBandRatio: 0.1,
    srClusterTolerancePct: 0.0038,
    defaultMinConfluenceScore: 5,
    defaultNetLead: 2,
    weightedMinScore: 5.8,
    weightedNetLead: 2.2,
    antiChase: {
      maxDistanceAtr: 2.8,
      extendedBodyAtr: 1.55,
      extendedDisplacementAtr: 2.55,
      maxExtendedDistanceAtr: 0.68,
      minimumRrRequired: 1.5,
    },
    slAtrBuffer: 0.36,
    minRiskAtr: 0.68,
    maxRiskAtr: 3.2,
    maxWaitBars: 14,
    maxHoldBars: 48,
    expiryMinutes: 360,
    cryptoFeeBps: 8,
    cryptoSlippageBps: 3,
    defaultHistoryLimit: 1000,
    minValidatedTrades: 8,
    parameterVariants: [
      { id: 'm30-touch', label: 'Pullback Touch', minScoreOffset: -1, slAtrBuffer: 0.35, tp3Multiple: 3.0, maxChaseAtr: 2.8, maxWaitBars: 12, entryConfirmation: 'touch' },
      { id: 'm30-bal', label: 'Balanced Close', minScoreOffset: 0, slAtrBuffer: 0.36, tp3Multiple: 3.3, maxChaseAtr: 2.6, maxWaitBars: 14, entryConfirmation: 'candle-close' },
      { id: 'm30-rej', label: 'Strict Rejection', minScoreOffset: 1, slAtrBuffer: 0.42, tp3Multiple: 3.6, maxChaseAtr: 2.4, maxWaitBars: 16, entryConfirmation: 'zone-rejection' },
    ],
  },
  '1h': {
    timeframe: '1h',
    label: '1H Swing',
    category: 'swing',
    contextualHigherTimeframes: ['4h', '1d'],
    emaFast: 20,
    emaSlow: 50,
    emaMacro: 200,
    rsiPeriod: 14,
    rsiBullFloor: 50,
    rsiBullCap: 70,
    rsiBearFloor: 30,
    rsiBearCap: 50,
    atrPeriod: 14,
    swingLookback: 3,
    fvgMinAtr: 0.12,
    obImpulseAtr: 1.45,
    sweepLookbackBars: 40,
    rangeLookbackBars: 60,
    eqBandRatio: 0.1,
    srClusterTolerancePct: 0.0045,
    defaultMinConfluenceScore: 5,
    defaultNetLead: 2,
    weightedMinScore: 6.0,
    weightedNetLead: 2.2,
    antiChase: {
      maxDistanceAtr: 2.8,
      extendedBodyAtr: 1.5,
      extendedDisplacementAtr: 2.5,
      maxExtendedDistanceAtr: 0.65,
      minimumRrRequired: 1.5,
    },
    slAtrBuffer: 0.35,
    minRiskAtr: 0.65,
    maxRiskAtr: 3.2,
    maxWaitBars: 14,
    maxHoldBars: 48,
    expiryMinutes: 720,
    cryptoFeeBps: 8,
    cryptoSlippageBps: 3,
    defaultHistoryLimit: 1000,
    minValidatedTrades: 6,
    parameterVariants: [
      { id: 'h1-touch', label: 'Structure Retest', minScoreOffset: -1, slAtrBuffer: 0.35, tp3Multiple: 3.0, maxChaseAtr: 2.8, maxWaitBars: 12, entryConfirmation: 'touch' },
      { id: 'h1-bal', label: 'Balanced Close', minScoreOffset: 0, slAtrBuffer: 0.35, tp3Multiple: 3.3, maxChaseAtr: 2.6, maxWaitBars: 14, entryConfirmation: 'candle-close' },
      { id: 'h1-ext', label: 'Extended TP3', minScoreOffset: 0, slAtrBuffer: 0.42, tp3Multiple: 3.7, maxChaseAtr: 2.5, maxWaitBars: 16, entryConfirmation: 'zone-rejection' },
    ],
  },
  '4h': {
    timeframe: '4h',
    label: '4H Swing',
    category: 'swing',
    contextualHigherTimeframes: ['1d', '1w'],
    emaFast: 20,
    emaSlow: 50,
    emaMacro: 200,
    rsiPeriod: 14,
    rsiBullFloor: 49,
    rsiBullCap: 72,
    rsiBearFloor: 28,
    rsiBearCap: 51,
    atrPeriod: 14,
    swingLookback: 3,
    fvgMinAtr: 0.14,
    obImpulseAtr: 1.45,
    sweepLookbackBars: 42,
    rangeLookbackBars: 64,
    eqBandRatio: 0.1,
    srClusterTolerancePct: 0.006,
    defaultMinConfluenceScore: 5,
    defaultNetLead: 2,
    weightedMinScore: 6.0,
    weightedNetLead: 2.2,
    antiChase: {
      maxDistanceAtr: 2.6,
      extendedBodyAtr: 1.5,
      extendedDisplacementAtr: 2.4,
      maxExtendedDistanceAtr: 0.65,
      minimumRrRequired: 1.6,
    },
    slAtrBuffer: 0.35,
    minRiskAtr: 0.65,
    maxRiskAtr: 3.2,
    maxWaitBars: 12,
    maxHoldBars: 42,
    expiryMinutes: 2880,
    cryptoFeeBps: 8,
    cryptoSlippageBps: 3,
    defaultHistoryLimit: 1000,
    minValidatedTrades: 5,
    parameterVariants: [
      { id: 'h4-bal', label: 'Swing Balanced', minScoreOffset: 0, slAtrBuffer: 0.35, tp3Multiple: 3.3, maxChaseAtr: 2.6, maxWaitBars: 12, entryConfirmation: 'candle-close' },
      { id: 'h4-touch', label: 'Zone Limit', minScoreOffset: -1, slAtrBuffer: 0.32, tp3Multiple: 3.0, maxChaseAtr: 2.7, maxWaitBars: 10, entryConfirmation: 'touch' },
      { id: 'h4-ext', label: 'Trend Runner', minScoreOffset: 0, slAtrBuffer: 0.42, tp3Multiple: 3.8, maxChaseAtr: 2.4, maxWaitBars: 14, entryConfirmation: 'zone-rejection' },
    ],
  },
  '1d': {
    timeframe: '1d',
    label: '1D Position',
    category: 'position',
    contextualHigherTimeframes: ['1w'],
    emaFast: 20,
    emaSlow: 50,
    emaMacro: 200,
    rsiPeriod: 14,
    rsiBullFloor: 48,
    rsiBullCap: 74,
    rsiBearFloor: 26,
    rsiBearCap: 52,
    atrPeriod: 14,
    swingLookback: 3,
    fvgMinAtr: 0.14,
    obImpulseAtr: 1.4,
    sweepLookbackBars: 45,
    rangeLookbackBars: 70,
    eqBandRatio: 0.1,
    srClusterTolerancePct: 0.008,
    defaultMinConfluenceScore: 4,
    defaultNetLead: 2,
    weightedMinScore: 5.5,
    weightedNetLead: 2.0,
    antiChase: {
      maxDistanceAtr: 2.5,
      extendedBodyAtr: 1.5,
      extendedDisplacementAtr: 2.4,
      maxExtendedDistanceAtr: 0.65,
      minimumRrRequired: 1.6,
    },
    slAtrBuffer: 0.35,
    minRiskAtr: 0.65,
    maxRiskAtr: 3.2,
    maxWaitBars: 10,
    maxHoldBars: 36,
    expiryMinutes: 10080,
    cryptoFeeBps: 8,
    cryptoSlippageBps: 3,
    defaultHistoryLimit: 1000,
    minValidatedTrades: 4,
    parameterVariants: [
      { id: 'd1-bal', label: 'Daily Balanced', minScoreOffset: 0, slAtrBuffer: 0.35, tp3Multiple: 3.2, maxChaseAtr: 2.5, maxWaitBars: 10, entryConfirmation: 'candle-close' },
      { id: 'd1-touch', label: 'Retest Entry', minScoreOffset: -1, slAtrBuffer: 0.32, tp3Multiple: 2.9, maxChaseAtr: 2.6, maxWaitBars: 8, entryConfirmation: 'touch' },
      { id: 'd1-runner', label: 'Macro Runner', minScoreOffset: 0, slAtrBuffer: 0.42, tp3Multiple: 3.8, maxChaseAtr: 2.4, maxWaitBars: 12, entryConfirmation: 'zone-rejection' },
    ],
  },
  '1w': {
    timeframe: '1w',
    label: '1W Macro',
    category: 'position',
    contextualHigherTimeframes: [],
    emaFast: 10,
    emaSlow: 30,
    emaMacro: 100,
    rsiPeriod: 14,
    rsiBullFloor: 48,
    rsiBullCap: 75,
    rsiBearFloor: 25,
    rsiBearCap: 52,
    atrPeriod: 14,
    swingLookback: 2,
    fvgMinAtr: 0.14,
    obImpulseAtr: 1.35,
    sweepLookbackBars: 30,
    rangeLookbackBars: 52,
    eqBandRatio: 0.1,
    srClusterTolerancePct: 0.015,
    defaultMinConfluenceScore: 4,
    defaultNetLead: 1,
    weightedMinScore: 5.2,
    weightedNetLead: 1.8,
    antiChase: {
      maxDistanceAtr: 2.4,
      extendedBodyAtr: 1.5,
      extendedDisplacementAtr: 2.4,
      maxExtendedDistanceAtr: 0.65,
      minimumRrRequired: 1.6,
    },
    slAtrBuffer: 0.4,
    minRiskAtr: 0.7,
    maxRiskAtr: 3.5,
    maxWaitBars: 8,
    maxHoldBars: 26,
    expiryMinutes: 40320,
    cryptoFeeBps: 8,
    cryptoSlippageBps: 3,
    defaultHistoryLimit: 260,
    minValidatedTrades: 3,
    parameterVariants: [
      { id: 'w1-bal', label: 'Weekly Balanced', minScoreOffset: 0, slAtrBuffer: 0.4, tp3Multiple: 3.2, maxChaseAtr: 2.4, maxWaitBars: 8, entryConfirmation: 'candle-close' },
      { id: 'w1-touch', label: 'Macro Retest', minScoreOffset: -1, slAtrBuffer: 0.35, tp3Multiple: 2.8, maxChaseAtr: 2.5, maxWaitBars: 6, entryConfirmation: 'touch' },
    ],
  },
};

export function getTimeframeProfile(timeframe: Timeframe): TimeframeProfile {
  return TIMEFRAME_PROFILES[timeframe] ?? TIMEFRAME_PROFILES['1h'];
}
