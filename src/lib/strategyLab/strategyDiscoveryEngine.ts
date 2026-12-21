import type {
  StrategyConditionId,
  StrategyDefinition,
  StrategyFamily,
  EntryZonePreference,
  MarketRegime,
} from '../../types/strategyLab.ts';
import type { EntryConfirmationMethod, Timeframe } from '../../types/trading.ts';
import { getTimeframeProfile } from '../engines/timeframeConfig.ts';

export const ALL_CONDITION_IDS: StrategyConditionId[] = [
  'ema_trend_aligned',
  'ema200_macro',
  'bos_confirmed',
  'choch_confirmed',
  'liquidity_sweep_confirmed',
  'fvg_present',
  'ifvg_present',
  'order_block_present',
  'rsi_momentum',
  'rsi_reversal',
  'volume_expansion',
  'sr_reaction',
  'breakout_retest',
  'discount_premium_zone',
  'engulfing_pattern',
  'pinbar_rejection',
  'volatility_expansion',
  'low_volatility_squeeze',
];

export const CONDITION_LABELS: Record<StrategyConditionId, string> = {
  ema_trend_aligned: 'EMA 20/50 Trend Alignment',
  ema200_macro: 'EMA 200 Macro Filter',
  bos_confirmed: 'Break of Structure (BOS)',
  choch_confirmed: 'Change of Character (CHoCH)',
  liquidity_sweep_confirmed: 'BSL/SSL Liquidity Sweep',
  fvg_present: 'Unfilled Fair Value Gap (FVG)',
  ifvg_present: 'Inverted FVG (IFVG)',
  order_block_present: 'Active Order Block',
  rsi_momentum: 'RSI (14) Momentum',
  rsi_reversal: 'RSI Exhaustion Reversal',
  volume_expansion: 'Volume Expansion (>1.25× SMA20)',
  sr_reaction: 'Support / Resistance Reaction',
  breakout_retest: 'BOS/CHoCH Breakout Retest',
  discount_premium_zone: 'SMC Discount / Premium Zone',
  engulfing_pattern: 'Engulfing Candle Pattern',
  pinbar_rejection: 'Pin Bar / Rejection Wick',
  volatility_expansion: 'ATR Volatility Expansion',
  low_volatility_squeeze: 'Low-Volatility Squeeze',
};

const ALL_TFS: Timeframe[] = ['1m', '5m', '15m', '30m', '1h', '4h', '1d', '1w'];
const ALL_ASSETS = ['CRYPTO', 'FOREX', 'STOCKS'] as const;

export function getSeedStrategies(now = Date.now()): StrategyDefinition[] {
  return [
    {
      id: 'strat-smc-ob-bos',
      name: 'SMC Structure + Order Block Retest',
      version: '1.0.0',
      family: 'order-block-retest',
      description: 'Waits for BOS alignment with EMA 20/50 and enters on an Order Block retest targeting TP3 liquidity.',
      requiredConditions: ['bos_confirmed'],
      bonusConditions: ['order_block_present', 'ema_trend_aligned', 'discount_premium_zone', 'volume_expansion'],
      minScore: 2,
      entryPreference: 'order-block',
      entryConfirmation: 'candle-close',
      slAtrBuffer: 0.35,
      tpMultipliers: { tp1: 1.2, tp2: 2.1, tp3: 3.2 },
      maxChaseAtr: 2.6,
      maxWaitBars: 14,
      maxHoldBars: 48,
      targetRegimes: ['bullish-trend', 'bearish-trend', 'transition'],
      applicableAssetClasses: [...ALL_ASSETS],
      applicableTimeframes: ALL_TFS,
      origin: 'seeded',
      createdAt: now,
    },
    {
      id: 'strat-fvg-continuation',
      name: 'Trend FVG Pullback Continuation',
      version: '1.0.0',
      family: 'fvg-ifvg',
      description: 'Follows EMA 20/50 momentum using unmitigated Fair Value Gap retracements with anti-chase filtering.',
      requiredConditions: ['ema_trend_aligned', 'fvg_present'],
      bonusConditions: ['rsi_momentum', 'bos_confirmed', 'ema200_macro', 'volume_expansion'],
      minScore: 2,
      entryPreference: 'fvg',
      entryConfirmation: 'candle-close',
      slAtrBuffer: 0.4,
      tpMultipliers: { tp1: 1.1, tp2: 2.0, tp3: 3.1 },
      maxChaseAtr: 2.5,
      maxWaitBars: 12,
      maxHoldBars: 45,
      targetRegimes: ['bullish-trend', 'bearish-trend'],
      applicableAssetClasses: [...ALL_ASSETS],
      applicableTimeframes: ALL_TFS,
      origin: 'seeded',
      createdAt: now,
    },
    {
      id: 'strat-liq-sweep-reversal',
      name: 'Liquidity Sweep Rejection Reversal',
      version: '1.0.0',
      family: 'liquidity-sweep-reversal',
      description: 'Captures BSL/SSL stop-hunt rejections with discount/premium confluence and zone-rejection candles.',
      requiredConditions: ['liquidity_sweep_confirmed'],
      bonusConditions: ['discount_premium_zone', 'pinbar_rejection', 'engulfing_pattern', 'choch_confirmed', 'rsi_reversal'],
      minScore: 1,
      entryPreference: 'liquidity-sweep',
      entryConfirmation: 'zone-rejection',
      slAtrBuffer: 0.35,
      tpMultipliers: { tp1: 1.25, tp2: 2.2, tp3: 3.4 },
      maxChaseAtr: 2.4,
      maxWaitBars: 10,
      maxHoldBars: 44,
      targetRegimes: ['sideways-range', 'high-volatility', 'transition'],
      applicableAssetClasses: [...ALL_ASSETS],
      applicableTimeframes: ALL_TFS,
      origin: 'seeded',
      createdAt: now,
    },
    {
      id: 'strat-bos-choch-shift',
      name: 'BOS / CHoCH Momentum Shift',
      version: '1.0.0',
      family: 'bos-choch',
      description: 'Enters after confirmed structural breaks backed by RSI momentum and retracement confirmation.',
      requiredConditions: ['rsi_momentum'],
      bonusConditions: ['bos_confirmed', 'choch_confirmed', 'ema_trend_aligned', 'breakout_retest', 'fvg_present'],
      minScore: 2,
      entryPreference: 'breakout-retest',
      entryConfirmation: 'candle-close',
      slAtrBuffer: 0.38,
      tpMultipliers: { tp1: 1.2, tp2: 2.0, tp3: 3.0 },
      maxChaseAtr: 2.7,
      maxWaitBars: 12,
      maxHoldBars: 42,
      targetRegimes: ['bullish-trend', 'bearish-trend', 'transition'],
      applicableAssetClasses: [...ALL_ASSETS],
      applicableTimeframes: ALL_TFS,
      origin: 'seeded',
      createdAt: now,
    },
    {
      id: 'strat-ema-trend-rider',
      name: 'EMA 20/50/200 Trend Pullback',
      version: '1.0.0',
      family: 'ema-trend',
      description: 'Classic disciplined trend pullback riding EMA 20/50 alignment with macro EMA 200 filter and RSI confirmation.',
      requiredConditions: ['ema_trend_aligned'],
      bonusConditions: ['ema200_macro', 'rsi_momentum', 'volume_expansion', 'fvg_present', 'bos_confirmed'],
      minScore: 2,
      entryPreference: 'ema-pullback',
      entryConfirmation: 'candle-close',
      slAtrBuffer: 0.45,
      tpMultipliers: { tp1: 1.15, tp2: 2.1, tp3: 3.3 },
      maxChaseAtr: 2.6,
      maxWaitBars: 14,
      maxHoldBars: 54,
      targetRegimes: ['bullish-trend', 'bearish-trend'],
      applicableAssetClasses: [...ALL_ASSETS],
      applicableTimeframes: ALL_TFS,
      origin: 'seeded',
      createdAt: now,
    },
    {
      id: 'strat-ifvg-inversion',
      name: 'IFVG Inversion Retest',
      version: '1.0.0',
      family: 'fvg-ifvg',
      description: 'Trades flipped Fair Value Gaps (IFVG) aligned with structure shifts and momentum.',
      requiredConditions: ['ifvg_present'],
      bonusConditions: ['bos_confirmed', 'choch_confirmed', 'ema_trend_aligned', 'rsi_momentum', 'order_block_present'],
      minScore: 1,
      entryPreference: 'ifvg',
      entryConfirmation: 'candle-close',
      slAtrBuffer: 0.4,
      tpMultipliers: { tp1: 1.2, tp2: 2.0, tp3: 3.1 },
      maxChaseAtr: 2.5,
      maxWaitBars: 12,
      maxHoldBars: 44,
      targetRegimes: ['bullish-trend', 'bearish-trend', 'transition'],
      applicableAssetClasses: [...ALL_ASSETS],
      applicableTimeframes: ALL_TFS,
      origin: 'seeded',
      createdAt: now,
    },
    {
      id: 'strat-breakout-retest',
      name: 'Structure Breakout & Retest',
      version: '1.0.0',
      family: 'breakout-retest',
      description: 'Avoids chasing initial breakouts; enters strictly on confirmed retests of broken structural levels.',
      requiredConditions: ['breakout_retest'],
      bonusConditions: ['volume_expansion', 'ema_trend_aligned', 'rsi_momentum', 'fvg_present'],
      minScore: 1,
      entryPreference: 'breakout-retest',
      entryConfirmation: 'touch',
      slAtrBuffer: 0.42,
      tpMultipliers: { tp1: 1.25, tp2: 2.15, tp3: 3.25 },
      maxChaseAtr: 2.8,
      maxWaitBars: 12,
      maxHoldBars: 46,
      targetRegimes: ['bullish-trend', 'bearish-trend', 'high-volatility'],
      applicableAssetClasses: [...ALL_ASSETS],
      applicableTimeframes: ALL_TFS,
      origin: 'seeded',
      createdAt: now,
    },
    {
      id: 'strat-sr-discount-hybrid',
      name: 'S/R Discount/Premium Hybrid',
      version: '1.0.0',
      family: 'hybrid',
      description: 'Combines support/resistance reactions with SMC discount/premium pricing and rejection wicks.',
      requiredConditions: ['discount_premium_zone'],
      bonusConditions: ['sr_reaction', 'order_block_present', 'pinbar_rejection', 'engulfing_pattern', 'rsi_reversal'],
      minScore: 2,
      entryPreference: 'support-resistance',
      entryConfirmation: 'candle-close',
      slAtrBuffer: 0.45,
      tpMultipliers: { tp1: 1.15, tp2: 1.95, tp3: 2.95 },
      maxChaseAtr: 2.4,
      maxWaitBars: 14,
      maxHoldBars: 44,
      targetRegimes: ['sideways-range', 'low-volatility', 'transition'],
      applicableAssetClasses: [...ALL_ASSETS],
      applicableTimeframes: ALL_TFS,
      origin: 'seeded',
      createdAt: now,
    },
    {
      id: 'strat-volatility-expansion',
      name: 'ATR Volatility Impulse Pullback',
      version: '1.0.0',
      family: 'volatility-breakout',
      description: 'Identifies expanding volatility with directional volume and enters on FVG/EMA retracement instead of chasing.',
      requiredConditions: ['volatility_expansion'],
      bonusConditions: ['ema_trend_aligned', 'bos_confirmed', 'fvg_present', 'volume_expansion', 'rsi_momentum'],
      minScore: 2,
      entryPreference: 'fvg',
      entryConfirmation: 'touch',
      slAtrBuffer: 0.5,
      tpMultipliers: { tp1: 1.3, tp2: 2.3, tp3: 3.6 },
      maxChaseAtr: 2.9,
      maxWaitBars: 10,
      maxHoldBars: 40,
      targetRegimes: ['high-volatility', 'bullish-trend', 'bearish-trend'],
      applicableAssetClasses: [...ALL_ASSETS],
      applicableTimeframes: ALL_TFS,
      origin: 'seeded',
      createdAt: now,
    },
    {
      id: 'strat-trend-confluence-v1',
      name: 'Multi-Confluence SMC Trend',
      version: '1.0.0',
      family: 'trend-following',
      description: 'High-conviction confluence requiring trend + structure alignment with institutional retracement zones.',
      requiredConditions: ['ema_trend_aligned'],
      bonusConditions: ['bos_confirmed', 'fvg_present', 'order_block_present', 'rsi_momentum', 'ema200_macro', 'discount_premium_zone'],
      minScore: 3,
      entryPreference: 'any-smart',
      entryConfirmation: 'candle-close',
      slAtrBuffer: 0.4,
      tpMultipliers: { tp1: 1.25, tp2: 2.2, tp3: 3.4 },
      maxChaseAtr: 2.6,
      maxWaitBars: 14,
      maxHoldBars: 50,
      targetRegimes: ['bullish-trend', 'bearish-trend'],
      applicableAssetClasses: [...ALL_ASSETS],
      applicableTimeframes: ALL_TFS,
      origin: 'seeded',
      createdAt: now,
    },
  ];
}

/**
 * Generates independently calibrated strategy parameter combinations for a specific
 * timeframe (1M, 5M, 15M, 30M, 1H, 4H, 1D, 1W) using that timeframe's parameter grid.
 */
export function getCalibratedStrategiesForTimeframe(
  timeframe: Timeframe,
  now = Date.now()
): StrategyDefinition[] {
  const profile = getTimeframeProfile(timeframe);
  const base = getSeedStrategies(now);
  const out: StrategyDefinition[] = [];

  for (const strat of base) {
    // Pair each core family with the timeframe's calibrated variants
    for (let vIdx = 0; vIdx < profile.parameterVariants.length; vIdx++) {
      const v = profile.parameterVariants[vIdx];
      // Keep pool focused (first 6 families x all variants + remaining families x balanced variant)
      if (vIdx > 0 && base.indexOf(strat) >= 6) continue;
      const minScore = Math.max(0, Math.min(strat.bonusConditions.length, strat.minScore + v.minScoreOffset));
      const tp3 = v.tp3Multiple;
      out.push({
        ...strat,
        id: `${strat.id}-${timeframe}-${v.id}`,
        name: `${strat.name} [${timeframe.toUpperCase()} · ${v.label}]`,
        version: '2.0.0',
        minScore,
        slAtrBuffer: v.slAtrBuffer,
        tpMultipliers: {
          tp1: Number((tp3 * 0.37).toFixed(2)),
          tp2: Number((tp3 * 0.65).toFixed(2)),
          tp3,
        },
        maxChaseAtr: v.maxChaseAtr,
        maxWaitBars: v.maxWaitBars,
        maxHoldBars: profile.maxHoldBars,
        entryConfirmation: v.entryConfirmation,
        applicableTimeframes: [timeframe],
        calibratedTimeframe: timeframe,
        origin: strat.origin,
        createdAt: now,
      });
    }
  }
  return out;
}

function conditionSignature(s: StrategyDefinition): string {
  const req = [...s.requiredConditions].sort().join(',');
  const bon = [...s.bonusConditions].sort().join(',');
  return `${req}|${bon}|${s.entryPreference}|${s.entryConfirmation}|${s.tpMultipliers.tp3}`;
}

function deterministicHash(seed: number): () => number {
  let state = (seed >>> 0) || 1337;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

/**
 * Autonomously synthesizes new hybrid and mutated candidate strategies from
 * valid deterministic building blocks, deduplicated by condition signature.
 */
export function discoverCandidateStrategies(
  existing: StrategyDefinition[],
  count = 8,
  seed = Date.now(),
  topParent?: StrategyDefinition | null
): StrategyDefinition[] {
  const rand = deterministicHash(seed);
  const seen = new Set(existing.map(conditionSignature));
  const discovered: StrategyDefinition[] = [];

  const reqPool: StrategyConditionId[] = [
    'ema_trend_aligned',
    'bos_confirmed',
    'fvg_present',
    'order_block_present',
    'rsi_momentum',
    'discount_premium_zone',
    'liquidity_sweep_confirmed',
    'breakout_retest',
  ];
  const bonusPool: StrategyConditionId[] = ALL_CONDITION_IDS;
  const entryPrefs: EntryZonePreference[] = [
    'order-block',
    'fvg',
    'ifvg',
    'breakout-retest',
    'support-resistance',
    'ema-pullback',
    'any-smart',
  ];
  const confirms: EntryConfirmationMethod[] = ['candle-close', 'zone-rejection', 'touch'];
  const tpLadders = [
    { tp1: 1.1, tp2: 2.0, tp3: 3.0 },
    { tp1: 1.2, tp2: 2.1, tp3: 3.3 },
    { tp1: 1.3, tp2: 2.3, tp3: 3.6 },
    { tp1: 1.0, tp2: 1.85, tp3: 2.9 },
    { tp1: 1.4, tp2: 2.4, tp3: 3.8 },
  ];
  const families: StrategyFamily[] = [
    'hybrid',
    'trend-following',
    'fvg-ifvg',
    'order-block-retest',
    'bos-choch',
    'breakout-retest',
  ];
  const regimeSets: MarketRegime[][] = [
    ['bullish-trend', 'bearish-trend'],
    ['bullish-trend', 'bearish-trend', 'transition'],
    ['sideways-range', 'low-volatility', 'transition'],
    ['high-volatility', 'bullish-trend', 'bearish-trend'],
  ];

  let attempts = 0;
  while (discovered.length < count && attempts < count * 8) {
    attempts++;
    const useParent = Boolean(topParent && attempts % 2 === 0);

    const reqSet = new Set<StrategyConditionId>();
    const bonSet = new Set<StrategyConditionId>();

    if (useParent && topParent) {
      topParent.requiredConditions.forEach((c) => reqSet.add(c));
      topParent.bonusConditions.forEach((c) => bonSet.add(c));
      // Mutate 1 bonus condition
      const addCond = bonusPool[Math.floor(rand() * bonusPool.length)];
      if (!reqSet.has(addCond)) bonSet.add(addCond);
    } else {
      const r1 = reqPool[Math.floor(rand() * reqPool.length)];
      reqSet.add(r1);
      if (rand() > 0.55) {
        const r2 = reqPool[Math.floor(rand() * reqPool.length)];
        if (r2 !== r1) reqSet.add(r2);
      }
      const numBonus = 3 + Math.floor(rand() * 3);
      for (let b = 0; b < numBonus; b++) {
        const c = bonusPool[Math.floor(rand() * bonusPool.length)];
        if (!reqSet.has(c)) bonSet.add(c);
      }
    }

    const entryPreference = entryPrefs[Math.floor(rand() * entryPrefs.length)];
    const entryConfirmation = confirms[Math.floor(rand() * confirms.length)];
    const tpMultipliers = tpLadders[Math.floor(rand() * tpLadders.length)];
    const slAtrBuffer = Number((0.3 + rand() * 0.28).toFixed(2));
    const maxChaseAtr = Number((2.2 + rand() * 0.8).toFixed(2));
    const minScore = Math.max(1, Math.min(bonSet.size - 1, 1 + Math.floor(rand() * 3)));
    const family = families[Math.floor(rand() * families.length)];
    const targetRegimes = regimeSets[Math.floor(rand() * regimeSets.length)];

    const shortReq = [...reqSet].slice(0, 2).map((c) => c.split('_')[0].toUpperCase()).join('+');
    const ver = useParent && topParent
      ? `1.${existing.length + discovered.length}.1`
      : `1.${discovered.length + 1}.0`;
    const candidate: StrategyDefinition = {
      id: `strat-disc-${Math.abs(seed % 100000)}-${discovered.length + 1}`,
      name: useParent && topParent
        ? `${topParent.name.split(' ')[0]} Hybrid ${shortReq}`
        : `Discovered ${shortReq} · ${entryPreference.replace('-', ' ').toUpperCase()}`,
      version: ver,
      family,
      description: `Autonomously synthesized candidate requiring ${[...reqSet].map((c) => CONDITION_LABELS[c]).join(' & ')} with ${entryPreference} entry and ${tpMultipliers.tp3}R TP3 target.`,
      requiredConditions: [...reqSet],
      bonusConditions: [...bonSet],
      minScore,
      entryPreference,
      entryConfirmation,
      slAtrBuffer,
      tpMultipliers,
      maxChaseAtr,
      maxWaitBars: 10 + Math.floor(rand() * 6),
      maxHoldBars: 36 + Math.floor(rand() * 24),
      targetRegimes,
      applicableAssetClasses: [...ALL_ASSETS],
      applicableTimeframes: ALL_TFS,
      origin: 'discovered',
      createdAt: Date.now(),
    };

    const sig = conditionSignature(candidate);
    if (seen.has(sig)) continue;
    seen.add(sig);
    discovered.push(candidate);
  }

  return discovered;
}

/**
 * Validates an AI-proposed strategy hypothesis strictly against allowed condition IDs
 * and bounded numeric parameters. AI can NEVER inject fabricated prices or stats.
 */
export function sanitizeAiStrategyHypothesis(
  raw: Record<string, unknown>,
  idx: number
): StrategyDefinition | null {
  const validCondSet = new Set<string>(ALL_CONDITION_IDS);
  const reqRaw = Array.isArray(raw.requiredConditions) ? raw.requiredConditions : [];
  const bonRaw = Array.isArray(raw.bonusConditions) ? raw.bonusConditions : [];

  const requiredConditions = reqRaw.filter(
    (c): c is StrategyConditionId => typeof c === 'string' && validCondSet.has(c)
  ).slice(0, 3);
  const bonusConditions = bonRaw.filter(
    (c): c is StrategyConditionId =>
      typeof c === 'string' && validCondSet.has(c) && !requiredConditions.includes(c as StrategyConditionId)
  ).slice(0, 6);

  if (requiredConditions.length === 0 && bonusConditions.length < 2) return null;

  const validPrefs: EntryZonePreference[] = [
    'order-block', 'fvg', 'ifvg', 'liquidity-sweep', 'breakout-retest', 'support-resistance', 'ema-pullback', 'any-smart',
  ];
  const entryPreference = validPrefs.includes(raw.entryPreference as EntryZonePreference)
    ? (raw.entryPreference as EntryZonePreference)
    : 'any-smart';

  const validConfirms: EntryConfirmationMethod[] = ['candle-close', 'zone-rejection', 'touch'];
  const entryConfirmation = validConfirms.includes(raw.entryConfirmation as EntryConfirmationMethod)
    ? (raw.entryConfirmation as EntryConfirmationMethod)
    : 'candle-close';

  const name = typeof raw.name === 'string' && raw.name.trim().length > 2
    ? raw.name.trim().slice(0, 64)
    : `AI Hypothesis ${idx + 1}`;
  const description = typeof raw.description === 'string' && raw.description.trim().length > 4
    ? raw.description.trim().slice(0, 220)
    : 'Hypothesis proposed for deterministic historical backtesting.';

  const tp3Num = Number(raw.tp3R);
  const tp3 = Number.isFinite(tp3Num) ? Math.max(2.6, Math.min(4.2, tp3Num)) : 3.2;
  const tp2 = Number((tp3 * 0.65).toFixed(2));
  const tp1 = Number((tp3 * 0.37).toFixed(2));

  return {
    id: `strat-ai-${Date.now()}-${idx + 1}`,
    name,
    version: '1.0.0',
    family: 'hybrid',
    description,
    requiredConditions: requiredConditions.length > 0 ? requiredConditions : [bonusConditions[0]],
    bonusConditions: requiredConditions.length > 0 ? bonusConditions : bonusConditions.slice(1),
    minScore: Math.max(1, Math.min(3, Math.round(Number(raw.minScore) || 2))),
    entryPreference,
    entryConfirmation,
    slAtrBuffer: 0.38,
    tpMultipliers: { tp1, tp2, tp3 },
    maxChaseAtr: 2.6,
    maxWaitBars: 12,
    maxHoldBars: 48,
    targetRegimes: ['bullish-trend', 'bearish-trend', 'transition'],
    applicableAssetClasses: [...ALL_ASSETS],
    applicableTimeframes: ALL_TFS,
    origin: 'ai-hypothesis',
    createdAt: Date.now(),
  };
}
