import type { Candle } from '../../types/trading.ts';
import type {
  BacktestTradeRecord,
  MarketRegime,
  RegimePerformance,
  SplitMetrics,
  WalkForwardFold,
} from '../../types/strategyLab.ts';

export function splitChronological(candles: Candle[]): {
  trainEndIdx: number;
  valEndIdx: number;
} {
  const len = candles.length;
  return {
    trainEndIdx: Math.floor(len * 0.6),
    valEndIdx: Math.floor(len * 0.8),
  };
}

export function computeSplitMetrics(trades: BacktestTradeRecord[]): SplitMetrics {
  const pendingExpired = trades.filter((t) => t.outcome === 'EXPIRED').length;
  const invalidatedPreEntry = trades.filter((t) => t.outcome === 'INVALIDATED_PRE_ENTRY').length;
  const ambiguousTrades = trades.filter((t) => t.outcome === 'AMBIGUOUS').length;

  // Completed executed trades exclude unentered & ambiguous bars
  const executed = trades.filter(
    (t) =>
      t.outcome !== 'EXPIRED' &&
      t.outcome !== 'INVALIDATED_PRE_ENTRY' &&
      t.outcome !== 'AMBIGUOUS'
  );

  const completedTrades = executed.length;
  if (completedTrades === 0) {
    return {
      totalSignals: trades.length,
      completedTrades: 0,
      pendingExpired,
      invalidatedPreEntry,
      ambiguousTrades,
      tp1Count: 0,
      tp2Count: 0,
      tp3Count: 0,
      slCount: 0,
      tp1HitRate: 0,
      tp2HitRate: 0,
      tp3HitRate: 0,
      slHitRate: 0,
      winRate: 0,
      avgRr: 0,
      profitFactor: 0,
      maxDrawdownPct: 0,
      expectancyR: 0,
      expectedReturnPct: 0,
      totalReturnPct: 0,
      regimeBreakdown: [],
    };
  }

  const tp1Count = executed.filter((t) => t.tp1Hit).length;
  const tp2Count = executed.filter((t) => t.tp2Hit).length;
  const tp3Count = executed.filter((t) => t.tp3Hit).length;
  const slCount = executed.filter((t) => t.slHit).length;
  const winners = executed.filter((t) => t.rMultiple > 0);
  const losers = executed.filter((t) => t.rMultiple <= 0);

  const grossProfit = winners.reduce((s, t) => s + t.rMultiple, 0);
  const grossLoss = Math.abs(losers.reduce((s, t) => s + t.rMultiple, 0));
  const profitFactor =
    grossLoss > 0 ? Number((grossProfit / grossLoss).toFixed(2)) : grossProfit > 0 ? 5.0 : 0;

  const totalR = executed.reduce((s, t) => s + t.rMultiple, 0);
  const expectancyR = Number((totalR / completedTrades).toFixed(3));

  // Equity curve max drawdown (fixed 1% risk per trade)
  let equity = 100;
  let peak = 100;
  let maxDd = 0;
  for (const t of executed) {
    equity *= 1 + t.netReturnPct / 100;
    if (equity > peak) peak = equity;
    const dd = peak > 0 ? ((peak - equity) / peak) * 100 : 0;
    if (dd > maxDd) maxDd = dd;
  }

  // Average realized target R:R across executed trades
  const avgRr = Number(
    (
      executed.reduce((s, t) => {
        const risk = Math.max(Math.abs(t.entryPrice - t.stopLoss), 1e-9);
        return s + Math.abs(t.tp2 - t.entryPrice) / risk;
      }, 0) / completedTrades
    ).toFixed(2)
  );

  // Market regime breakdown
  const byRegime = new Map<MarketRegime, BacktestTradeRecord[]>();
  for (const t of executed) {
    const arr = byRegime.get(t.regime) || [];
    arr.push(t);
    byRegime.set(t.regime, arr);
  }
  const regimeBreakdown: RegimePerformance[] = [];
  for (const [regime, list] of byRegime.entries()) {
    const w = list.filter((x) => x.rMultiple > 0);
    const l = list.filter((x) => x.rMultiple <= 0);
    const gp = w.reduce((s, x) => s + x.rMultiple, 0);
    const gl = Math.abs(l.reduce((s, x) => s + x.rMultiple, 0));
    regimeBreakdown.push({
      regime,
      trades: list.length,
      winRate: Number(((w.length / list.length) * 100).toFixed(1)),
      tp3HitRate: Number(((list.filter((x) => x.tp3Hit).length / list.length) * 100).toFixed(1)),
      profitFactor: gl > 0 ? Number((gp / gl).toFixed(2)) : gp > 0 ? 5.0 : 0,
      expectancyR: Number((list.reduce((s, x) => s + x.rMultiple, 0) / list.length).toFixed(3)),
    });
  }
  regimeBreakdown.sort((a, b) => b.expectancyR - a.expectancyR);

  return {
    totalSignals: trades.length,
    completedTrades,
    pendingExpired,
    invalidatedPreEntry,
    ambiguousTrades,
    tp1Count,
    tp2Count,
    tp3Count,
    slCount,
    tp1HitRate: Number(((tp1Count / completedTrades) * 100).toFixed(1)),
    tp2HitRate: Number(((tp2Count / completedTrades) * 100).toFixed(1)),
    tp3HitRate: Number(((tp3Count / completedTrades) * 100).toFixed(1)),
    slHitRate: Number(((slCount / completedTrades) * 100).toFixed(1)),
    winRate: Number(((winners.length / completedTrades) * 100).toFixed(1)),
    avgRr,
    profitFactor,
    maxDrawdownPct: Number(maxDd.toFixed(2)),
    expectancyR,
    expectedReturnPct: expectancyR,
    totalReturnPct: Number((equity - 100).toFixed(2)),
    regimeBreakdown,
  };
}

/**
 * Evaluates 3 sequential chronological walk-forward folds across already-executed trades.
 * Ensures strategy performance isn't driven by one single favorable market rally.
 */
export function buildWalkForwardFolds(
  trades: BacktestTradeRecord[],
  candles: Candle[],
  foldCount = 3
): { folds: WalkForwardFold[]; passRate: number } {
  if (candles.length < 60) return { folds: [], passRate: 0 };
  const startTime = candles[0].time;
  const endTime = candles[candles.length - 1].time;
  const span = Math.max(1, endTime - startTime);
  const foldSpan = span / (foldCount + 1);

  const folds: WalkForwardFold[] = [];
  for (let i = 0; i < foldCount; i++) {
    const trainStart = Math.floor(startTime + i * foldSpan * 0.5);
    const trainEnd = Math.floor(startTime + (i + 1) * foldSpan);
    const testStart = trainEnd;
    const testEnd = Math.floor(Math.min(endTime, testStart + foldSpan));

    const trainTrades = trades.filter((t) => t.signalBarTime >= trainStart && t.signalBarTime < trainEnd);
    const testTrades = trades.filter((t) => t.signalBarTime >= testStart && t.signalBarTime <= testEnd);

    const trM = computeSplitMetrics(trainTrades);
    const teM = computeSplitMetrics(testTrades);

    const passed = teM.completedTrades > 0 && teM.expectancyR >= 0 && teM.maxDrawdownPct <= 30;
    folds.push({
      foldIndex: i + 1,
      trainStart,
      trainEnd,
      testStart,
      testEnd,
      trainTrades: trM.completedTrades,
      testTrades: teM.completedTrades,
      trainExpectancyR: trM.expectancyR,
      testExpectancyR: teM.expectancyR,
      testTp3Rate: teM.tp3HitRate,
      testProfitFactor: teM.profitFactor,
      passed,
    });
  }

  const activeFolds = folds.filter((f) => f.testTrades > 0);
  const passRate =
    activeFolds.length > 0
      ? Number(((activeFolds.filter((f) => f.passed).length / activeFolds.length) * 100).toFixed(1))
      : 0;

  return { folds, passRate };
}
