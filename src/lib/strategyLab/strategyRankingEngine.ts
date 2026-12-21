import type { AssetClass, Candle, Timeframe } from '../../types/trading.ts';
import type {
  BacktestTradeRecord,
  MarketRegime,
  StrategyDefinition,
  StrategyEvaluation,
  ValidatedActiveStrategy,
  WalkForwardFold,
} from '../../types/strategyLab.ts';
import type { BarFeatureSnapshot } from './marketStructureEngine.ts';
import { defaultCostsForAssetClass, runBacktest } from './backtestingEngine.ts';
import {
  buildWalkForwardFolds,
  computeSplitMetrics,
  splitChronological,
} from './walkForwardEngine.ts';
import { getTimeframeProfile } from '../engines/timeframeConfig.ts';

export interface StrategyDatasetInput {
  symbol: string;
  timeframe: Timeframe;
  assetClass: AssetClass;
  candles: Candle[];
  snapshots: BarFeatureSnapshot[];
  dataSource: string;
  limitation?: string;
}

export interface RankingThresholds {
  minCompletedTrades?: number;
  maxDrawdownPct?: number;
  minProfitFactor?: number;
  minOosExpectancyR?: number;
}

const DEFAULT_THRESHOLDS: Required<RankingThresholds> = {
  minCompletedTrades: 6,
  maxDrawdownPct: 30,
  minProfitFactor: 1.0,
  minOosExpectancyR: 0,
};

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

/**
 * Computes a balanced 0-100 quantitative ranking score giving meaningful weight
 * to TP3 realization WITHOUT sacrificing expectancy, profit factor, drawdown control,
 * or walk-forward robustness.
 */
export function computeBalancedRankingScore(params: {
  allMetrics: StrategyEvaluation['allMetrics'];
  oosMetrics: StrategyEvaluation['oosMetrics'];
  walkForwardPassRate: number;
}): number {
  const { allMetrics, oosMetrics, walkForwardPassRate } = params;
  if (allMetrics.completedTrades === 0) return 0;

  // TP3 rate (blended 60% OOS / 40% overall when OOS has enough trades)
  const useOos = oosMetrics.completedTrades >= 2;
  const effectiveTp3 = useOos
    ? oosMetrics.tp3HitRate * 0.6 + allMetrics.tp3HitRate * 0.4
    : allMetrics.tp3HitRate;
  const tp3Score = clamp(effectiveTp3 / 35, 0, 1) * 24;

  // Expectancy (R per trade, net of fees & slippage)
  const effectiveExp = useOos
    ? oosMetrics.expectancyR * 0.6 + allMetrics.expectancyR * 0.4
    : allMetrics.expectancyR;
  const expectancyScore = clamp((effectiveExp + 0.5) / 1.8, 0, 1) * 26;

  // Profit factor (capped at 3.5 to avoid small-sample outliers dominating)
  const effectivePf = useOos && oosMetrics.completedTrades >= 3
    ? Math.min(3.5, oosMetrics.profitFactor) * 0.55 + Math.min(3.5, allMetrics.profitFactor) * 0.45
    : Math.min(3.5, allMetrics.profitFactor);
  const pfScore = clamp(effectivePf / 2.8, 0, 1) * 20;

  // Drawdown control (lower is better; 35%+ scores 0)
  const ddPenalty = clamp(1 - allMetrics.maxDrawdownPct / 35, 0, 1);
  const ddScore = ddPenalty * 15;

  // Walk-forward pass rate consistency
  const wfScore = clamp(walkForwardPassRate / 100, 0, 1) * 10;

  // Win rate / TP1 reliability bonus
  const winScore = clamp(allMetrics.winRate / 70, 0, 1) * 5;

  // Gentle sample-size confidence multiplier (full weight at >= 15 completed trades)
  const confidence = allMetrics.completedTrades >= 15
    ? 1
    : 0.72 + (allMetrics.completedTrades / 15) * 0.28;

  const raw = (tp3Score + expectancyScore + pfScore + ddScore + wfScore + winScore) * confidence;
  return Number(clamp(raw, 0, 100).toFixed(1));
}

export function evaluateAndRankStrategy(
  strategy: StrategyDefinition,
  datasets: StrategyDatasetInput[],
  thresholds: RankingThresholds = {}
): StrategyEvaluation {
  const cfg = { ...DEFAULT_THRESHOLDS, ...thresholds };
  const allTrades: BacktestTradeRecord[] = [];
  const allFolds: WalkForwardFold[] = [];
  const symbolsTested = new Set<string>();
  const timeframesTested = new Set<Timeframe>();
  const sourceSet = new Set<string>();
  const limitations = new Set<string>();

  let totalCandlesAnalyzed = 0;
  let weightedFeeBps = 0;
  let weightedSlipBps = 0;
  let costWeightSum = 0;

  for (const ds of datasets) {
    if (!ds.candles || ds.candles.length === 0) {
      limitations.add(`${ds.symbol} ${ds.timeframe}: No historical candles available.`);
      continue;
    }
    symbolsTested.add(ds.symbol);
    timeframesTested.add(ds.timeframe);
    sourceSet.add(ds.dataSource);
    totalCandlesAnalyzed += ds.candles.length;
    if (ds.limitation) limitations.add(ds.limitation);

    const baseCosts = defaultCostsForAssetClass(ds.assetClass);
    const tfProfile = getTimeframeProfile(ds.timeframe);
    const costs =
      ds.assetClass === 'CRYPTO'
        ? { feeBps: tfProfile.cryptoFeeBps, slippageBps: tfProfile.cryptoSlippageBps }
        : baseCosts;
    weightedFeeBps += costs.feeBps * ds.candles.length;
    weightedSlipBps += costs.slippageBps * ds.candles.length;
    costWeightSum += ds.candles.length;

    const splitBounds = splitChronological(ds.candles);
    const trades = runBacktest({
      strategy,
      symbol: ds.symbol,
      timeframe: ds.timeframe,
      candles: ds.candles,
      snapshots: ds.snapshots,
      costs,
      splitBounds,
    });
    allTrades.push(...trades);

    const wf = buildWalkForwardFolds(trades, ds.candles, 3);
    allFolds.push(...wf.folds);
  }

  // Chronological ordering across combined results
  allTrades.sort((a, b) => a.signalBarTime - b.signalBarTime);

  const trainTrades = allTrades.filter((t) => t.split === 'train');
  const valTrades = allTrades.filter((t) => t.split === 'validation');
  const oosTrades = allTrades.filter((t) => t.split === 'oos');

  const trainMetrics = computeSplitMetrics(trainTrades);
  const validationMetrics = computeSplitMetrics(valTrades);
  const oosMetrics = computeSplitMetrics(oosTrades);
  const allMetrics = computeSplitMetrics(allTrades);
  const longMetrics = computeSplitMetrics(allTrades.filter((t) => t.direction === 'LONG'));
  const shortMetrics = computeSplitMetrics(allTrades.filter((t) => t.direction === 'SHORT'));

  const activeFolds = allFolds.filter((f) => f.testTrades > 0);
  const walkForwardPassRate =
    activeFolds.length > 0
      ? Number(((activeFolds.filter((f) => f.passed).length / activeFolds.length) * 100).toFixed(1))
      : 0;

  const rejectionReasons: string[] = [];
  if (totalCandlesAnalyzed < 80) {
    rejectionReasons.push(`Insufficient historical depth (${totalCandlesAnalyzed} candles; need >= 80).`);
  }
  if (allMetrics.completedTrades < cfg.minCompletedTrades) {
    rejectionReasons.push(
      `Insufficient completed trades (${allMetrics.completedTrades}; minimum ${cfg.minCompletedTrades} required).`
    );
  }
  if (allMetrics.maxDrawdownPct > cfg.maxDrawdownPct) {
    rejectionReasons.push(
      `Max drawdown ${allMetrics.maxDrawdownPct.toFixed(1)}% exceeds cap (${cfg.maxDrawdownPct}%).`
    );
  }
  if (allMetrics.completedTrades > 0 && allMetrics.profitFactor < cfg.minProfitFactor) {
    rejectionReasons.push(
      `Profit factor ${allMetrics.profitFactor.toFixed(2)} below minimum ${cfg.minProfitFactor.toFixed(2)}.`
    );
  }
  if (allMetrics.completedTrades > 0 && allMetrics.expectancyR <= 0) {
    rejectionReasons.push(
      `Negative overall expectancy (${allMetrics.expectancyR.toFixed(3)}R net of fees & slippage).`
    );
  }
  if (oosMetrics.completedTrades >= 2 && oosMetrics.expectancyR < cfg.minOosExpectancyR) {
    rejectionReasons.push(
      `Out-of-sample expectancy (${oosMetrics.expectancyR.toFixed(3)}R) failed validation gate (>= ${cfg.minOosExpectancyR}R).`
    );
  }

  const accepted = rejectionReasons.length === 0;
  const rankingScore = computeBalancedRankingScore({
    allMetrics,
    oosMetrics,
    walkForwardPassRate,
  });

  // Keep a representative sample of the most recent trades (up to 40)
  const sampleTrades = allTrades.slice(-40).reverse();

  return {
    strategy,
    symbolsTested: [...symbolsTested],
    timeframesTested: [...timeframesTested],
    totalCandlesAnalyzed,
    dataSourceSummary: sourceSet.size > 0 ? [...sourceSet].join(' + ') : 'No data fetched',
    dataLimitations: [...limitations],
    feeBps: costWeightSum > 0 ? Math.round(weightedFeeBps / costWeightSum) : 8,
    slippageBps: costWeightSum > 0 ? Math.round(weightedSlipBps / costWeightSum) : 3,
    trainMetrics,
    validationMetrics,
    oosMetrics,
    allMetrics,
    longMetrics,
    shortMetrics,
    walkForwardFolds: allFolds.slice(0, 9),
    walkForwardPassRate,
    rankingScore,
    accepted,
    rejectionReasons,
    sampleTrades,
    evaluatedAt: Date.now(),
  };
}

export function rankEvaluations(evaluations: StrategyEvaluation[]): StrategyEvaluation[] {
  return [...evaluations].sort((a, b) => {
    if (a.accepted !== b.accepted) return a.accepted ? -1 : 1;
    if (b.rankingScore !== a.rankingScore) return b.rankingScore - a.rankingScore;
    if (b.oosMetrics.expectancyR !== a.oosMetrics.expectancyR) {
      return b.oosMetrics.expectancyR - a.oosMetrics.expectancyR;
    }
    return b.allMetrics.tp3HitRate - a.allMetrics.tp3HitRate;
  });
}

/**
 * Prevents erratic strategy flipping: only replaces the active validated strategy
 * if the candidate passes ALL rejection gates AND beats the active score by a
 * meaningful margin (default >= +2.0 points).
 */
export function shouldPromoteStrategy(
  candidate: StrategyEvaluation,
  currentActive: ValidatedActiveStrategy | null,
  minImprovement = 2.0
): { promote: boolean; reason: string } {
  if (!candidate.accepted) {
    return {
      promote: false,
      reason: `Candidate rejected by validation gates: ${candidate.rejectionReasons[0] || 'failed criteria'}.`,
    };
  }
  if (!currentActive) {
    return {
      promote: true,
      reason: `Initial validated strategy selected (Score ${candidate.rankingScore}, OOS Exp ${candidate.oosMetrics.expectancyR >= 0 ? '+' : ''}${candidate.oosMetrics.expectancyR.toFixed(3)}R, TP3 ${candidate.allMetrics.tp3HitRate.toFixed(1)}%).`,
    };
  }
  const delta = Number((candidate.rankingScore - currentActive.evaluation.rankingScore).toFixed(1));
  if (candidate.strategy.id === currentActive.strategy.id) {
    return {
      promote: true,
      reason: `Active strategy re-validated on updated historical data (Score ${candidate.rankingScore}, Δ ${delta >= 0 ? '+' : ''}${delta}).`,
    };
  }
  if (delta >= minImprovement) {
    return {
      promote: true,
      reason: `New validated leader outperformed v${currentActive.version} by +${delta} pts (Score ${candidate.rankingScore} vs ${currentActive.evaluation.rankingScore}).`,
    };
  }
  return {
    promote: false,
    reason: `Kept stable active v${currentActive.version} (${currentActive.evaluation.rankingScore}); candidate ${candidate.strategy.name} scored ${candidate.rankingScore} (Δ ${delta >= 0 ? '+' : ''}${delta} < +${minImprovement} threshold).`,
  };
}

export function buildValidatedActiveStrategy(
  evaluation: StrategyEvaluation,
  currentActive: ValidatedActiveStrategy | null,
  promotionReason: string,
  versionIndex: number
): ValidatedActiveStrategy {
  const bestRegimes: MarketRegime[] = evaluation.allMetrics.regimeBreakdown
    .filter((r) => r.trades >= 2 && r.expectancyR > 0)
    .map((r) => r.regime);

  const version = currentActive
    ? `${versionIndex}.0.0`
    : '1.0.0';

  return {
    version,
    strategy: {
      ...evaluation.strategy,
      version,
    },
    evaluation,
    selectedAt: Date.now(),
    lastValidatedAt: Date.now(),
    applicableSymbols: evaluation.symbolsTested,
    applicableTimeframes: evaluation.timeframesTested,
    bestRegimes: bestRegimes.length > 0 ? bestRegimes : evaluation.strategy.targetRegimes,
    promotionReason,
    previousVersionId: currentActive?.strategy.id,
  };
}
