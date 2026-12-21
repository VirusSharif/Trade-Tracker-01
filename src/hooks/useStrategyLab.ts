import { useCallback, useEffect, useState } from 'react';
import type { Candle, SignalSetup, Timeframe } from '../types/trading';
import type {
  HistoricalDataCoverage,
  MarketRegime,
  ResearchProgressEvent,
  ResearchRunSummary,
  StrategyDefinition,
  StrategyHealthReport,
  StrategyLabState,
} from '../types/strategyLab';
import {
  clearHistoricalCache,
  coverageFromHistory,
  fetchDeepHistory,
} from '../lib/strategyLab/historicalDataEngine';
import {
  precomputeBarFeatureSnapshots,
  type BarFeatureSnapshot,
} from '../lib/strategyLab/marketStructureEngine';
import {
  discoverCandidateStrategies,
  getCalibratedStrategiesForTimeframe,
  getSeedStrategies,
  sanitizeAiStrategyHypothesis,
} from '../lib/strategyLab/strategyDiscoveryEngine';
import {
  buildValidatedActiveStrategy,
  evaluateAndRankStrategy,
  rankEvaluations,
  shouldPromoteStrategy,
  type StrategyDatasetInput,
} from '../lib/strategyLab/strategyRankingEngine';
import { monitorStrategyHealth } from '../lib/strategyLab/liveStrategyEngine';

const STORAGE_KEY = 'tt_strategy_lab_v1';

const EMPTY_STATE: StrategyLabState = {
  activeStrategy: null,
  byTimeframe: {},
  strategyHistory: [],
  evaluations: [],
  lastRun: null,
  totalRunsCompleted: 0,
};

function readInitialState(): StrategyLabState {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return EMPTY_STATE;
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return EMPTY_STATE;
    const parsed = JSON.parse(raw) as Partial<StrategyLabState>;
    return {
      activeStrategy: parsed.activeStrategy ?? null,
      byTimeframe: parsed.byTimeframe && typeof parsed.byTimeframe === 'object' ? parsed.byTimeframe : {},
      strategyHistory: Array.isArray(parsed.strategyHistory) ? parsed.strategyHistory : [],
      evaluations: Array.isArray(parsed.evaluations) ? parsed.evaluations : [],
      lastRun: parsed.lastRun ?? null,
      totalRunsCompleted: typeof parsed.totalRunsCompleted === 'number' ? parsed.totalRunsCompleted : 0,
    };
  } catch {
    return EMPTY_STATE;
  }
}

function yieldFrame(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 12));
}

export function useStrategyLab() {
  const [state, setState] = useState<StrategyLabState>(readInitialState);
  const [isRunning, setIsRunning] = useState(false);
  const [progress, setProgress] = useState<ResearchProgressEvent | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  useEffect(() => {
    try {
      if (typeof window === 'undefined' || !window.localStorage) return;
      // Trim sampleTrades inside stored evaluations to keep localStorage lightweight
      const compact: StrategyLabState = {
        ...state,
        evaluations: state.evaluations.slice(0, 30).map((ev) => ({
          ...ev,
          sampleTrades: ev.sampleTrades.slice(0, 20),
        })),
        strategyHistory: state.strategyHistory.slice(0, 10),
      };
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(compact));
    } catch {
      // Ignore quota errors gracefully
    }
  }, [state]);

  const executeResearchPipeline = useCallback(
    async (
      mode: 'deep-backtest' | 'discover-new',
      symbols: string[],
      timeframes: Timeframe[],
      options?: { useAiHypotheses?: boolean; forceRefresh?: boolean }
    ) => {
      if (isRunning) return;
      setIsRunning(true);
      setError(null);
      setStatusMessage(null);
      const startedAt = Date.now();
      const targetSymbols = [...new Set(symbols.filter(Boolean))].slice(0, 6);
      const targetTfs = [...new Set(timeframes.filter(Boolean))].slice(0, 3);

      try {
        const pairs: { symbol: string; timeframe: Timeframe }[] = [];
        for (const sym of targetSymbols) {
          for (const tf of targetTfs) {
            pairs.push({ symbol: sym, timeframe: tf });
          }
        }
        if (pairs.length === 0) {
          throw new Error('Select at least one symbol and timeframe to research.');
        }

        // 1. Fetch real historical OHLCV data
        const dataCoverage: HistoricalDataCoverage[] = [];
        const dataLimitations: string[] = [];
        const rawSets: {
          symbol: string;
          timeframe: Timeframe;
          assetClass: StrategyDatasetInput['assetClass'];
          candles: Candle[];
          dataSource: string;
          limitation?: string;
        }[] = [];

        for (let i = 0; i < pairs.length; i++) {
          const { symbol, timeframe } = pairs[i];
          setProgress({
            stage: 'fetching-data',
            message: `Fetching real historical OHLCV for ${symbol} ${timeframe.toUpperCase()} (${i + 1}/${pairs.length})…`,
            current: i,
            total: pairs.length,
            timestamp: Date.now(),
          });
          const hist = await fetchDeepHistory(symbol, timeframe, 1000, Boolean(options?.forceRefresh));
          dataCoverage.push(coverageFromHistory(hist));
          if (hist.limitation) dataLimitations.push(`${hist.displaySymbol} ${timeframe.toUpperCase()}: ${hist.limitation}`);
          if (hist.candles.length >= 65) {
            rawSets.push({
              symbol: hist.symbol,
              timeframe,
              assetClass: hist.assetClass,
              candles: hist.candles,
              dataSource: hist.source,
              limitation: hist.limitation,
            });
          }
        }

        if (rawSets.length === 0) {
          throw new Error(
            'No sufficient historical OHLCV candles (>= 65 bars) could be fetched from connected free APIs. Try crypto symbols (BTCUSDT, ETHUSDT, SOLUSDT) which provide public Binance Vision history.'
          );
        }

        // 2. Causal market structure & feature extraction
        const datasets: StrategyDatasetInput[] = [];
        const regimeCounts = new Map<MarketRegime, number>();
        for (let i = 0; i < rawSets.length; i++) {
          const rs = rawSets[i];
          setProgress({
            stage: 'analyzing-structure',
            message: `Extracting causal SMC & indicator features for ${rs.symbol} ${rs.timeframe.toUpperCase()} (${rs.candles.length} bars)…`,
            current: i,
            total: rawSets.length,
            timestamp: Date.now(),
          });
          await yieldFrame();
          const snapshots: BarFeatureSnapshot[] = precomputeBarFeatureSnapshots(
            rs.candles,
            rs.symbol,
            rs.timeframe,
            55,
            96
          );
          for (const snap of snapshots) {
            regimeCounts.set(snap.regime, (regimeCounts.get(snap.regime) ?? 0) + 1);
          }
          datasets.push({
            symbol: rs.symbol,
            timeframe: rs.timeframe,
            assetClass: rs.assetClass,
            candles: rs.candles,
            snapshots,
            dataSource: rs.dataSource,
            limitation: rs.limitation,
          });
        }

        // 3. Build independently calibrated per-timeframe candidate pools
        setProgress({
          stage: 'discovering',
          message:
            mode === 'discover-new'
              ? 'Synthesizing new hybrid & mutated candidate strategies…'
              : `Building calibrated parameter grids for ${targetTfs.map((t) => t.toUpperCase()).join(', ')}…`,
          current: 0,
          total: 1,
          timestamp: Date.now(),
        });
        await yieldFrame();

        const seeded = getSeedStrategies(Date.now());
        const existingDefs = state.evaluations.map((e) => e.strategy);
        const topParent = state.activeStrategy?.strategy ?? state.evaluations[0]?.strategy ?? null;
        const seedNum = startedAt + state.totalRunsCompleted * 97;

        let candidates: StrategyDefinition[];
        if (mode === 'discover-new') {
          const newDiscoveries = discoverCandidateStrategies(
            [...seeded, ...existingDefs],
            10,
            seedNum,
            topParent
          );
          let aiHyps: StrategyDefinition[] = [];
          if (options?.useAiHypotheses !== false) {
            try {
              const regimesSummary = [...regimeCounts.entries()]
                .sort((a, b) => b[1] - a[1])
                .map(([r, c]) => `${r}:${c} bars`)
                .join(', ');
              const topStrategySummary = topParent
                ? `${topParent.name} (req: ${topParent.requiredConditions.join(',')}, entry: ${topParent.entryPreference})`
                : 'none yet';
              const res = await fetch('/api/strategy-lab/ai-hypotheses', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ count: 3, regimesSummary, topStrategySummary }),
              });
              if (res.ok) {
                const json = (await res.json()) as { strategies?: Record<string, unknown>[] };
                if (Array.isArray(json.strategies)) {
                  aiHyps = json.strategies
                    .map((s, idx) =>
                      'id' in s && 'requiredConditions' in s ? (s as unknown as StrategyDefinition) : sanitizeAiStrategyHypothesis(s, idx)
                    )
                    .filter((x): x is StrategyDefinition => x !== null);
                }
              }
            } catch {
              // Silent fallback to deterministic synthesis
            }
          }
          candidates = [...aiHyps, ...newDiscoveries];
        } else {
          // Independent calibrated parameter grid per selected timeframe!
          const perTfPools = targetTfs.flatMap((tf) => getCalibratedStrategiesForTimeframe(tf, Date.now()));
          candidates = perTfPools.length > 0 ? perTfPools : seeded;
        }

        // 4. Deep chronological backtesting + walk-forward validation (isolated per timeframe when calibrated!)
        const freshEvals = [];
        for (let i = 0; i < candidates.length; i++) {
          const strat = candidates[i];
          const tfDatasets = strat.calibratedTimeframe
            ? datasets.filter((d) => d.timeframe === strat.calibratedTimeframe)
            : datasets;
          if (tfDatasets.length === 0) continue;
          setProgress({
            stage: 'backtesting',
            message: `Backtesting ${strat.name} (${i + 1}/${candidates.length})…`,
            current: i + 1,
            total: candidates.length,
            timestamp: Date.now(),
          });
          await yieldFrame();
          const ev = evaluateAndRankStrategy(strat, tfDatasets);
          freshEvals.push(ev);
        }

        setProgress({
          stage: 'validating',
          message: 'Computing Train / Validation / OOS splits & walk-forward folds…',
          current: candidates.length,
          total: candidates.length,
          timestamp: Date.now(),
        });
        await yieldFrame();

        // Merge with existing evaluations in discover-new mode so history stays comparable
        const mergedMap = new Map<string, (typeof freshEvals)[number]>();
        if (mode === 'discover-new') {
          for (const prev of state.evaluations) mergedMap.set(prev.strategy.id, prev);
        }
        for (const ev of freshEvals) mergedMap.set(ev.strategy.id, ev);

        const ranked = rankEvaluations([...mergedMap.values()]);
        const accepted = ranked.filter((e) => e.accepted);
        const topAccepted = accepted[0] ?? null;

        setProgress({
          stage: 'ranking',
          message: 'Applying validation rejection gates & stable promotion rules…',
          current: 1,
          total: 1,
          timestamp: Date.now(),
        });
        await yieldFrame();

        let nextActive = state.activeStrategy;
        const nextByTimeframe = { ...(state.byTimeframe || {}) };
        let nextHistory = [...state.strategyHistory];
        let promotionMsg = 'No candidate passed all validation gates yet. Active strategies unchanged.';

        // Promote best validated strategy independently per timeframe
        for (const tf of targetTfs) {
          const tfAccepted = rankEvaluations(
            freshEvals.filter((e) => e.accepted && e.timeframesTested.includes(tf))
          );
          if (tfAccepted.length > 0) {
            const bestForTf = tfAccepted[0];
            const prevForTf = nextByTimeframe[tf] ?? null;
            const dec = shouldPromoteStrategy(bestForTf, prevForTf, 2.0);
            if (dec.promote) {
              const verNum = nextHistory.length + 1;
              const promotedTf = buildValidatedActiveStrategy(bestForTf, prevForTf, dec.reason, verNum);
              nextByTimeframe[tf] = promotedTf;
              nextHistory = [promotedTf, ...nextHistory.filter((h) => h.version !== promotedTf.version || h.strategy.id !== promotedTf.strategy.id)].slice(0, 12);
            }
          }
        }

        if (topAccepted) {
          const decision = shouldPromoteStrategy(topAccepted, state.activeStrategy, 2.0);
          promotionMsg = decision.reason;
          if (decision.promote) {
            const verNum = nextHistory.length + 1;
            const promoted = buildValidatedActiveStrategy(
              topAccepted,
              state.activeStrategy,
              decision.reason,
              verNum
            );
            nextActive = promoted;
            nextHistory = [promoted, ...nextHistory.filter((h) => h.version !== promoted.version)].slice(0, 12);
          }
        }

        const totalCandlesAnalyzed = datasets.reduce((s, d) => s + d.candles.length, 0);
        const summary: ResearchRunSummary = {
          runId: `run-${Date.now()}`,
          startedAt,
          completedAt: Date.now(),
          symbolsAnalyzed: [...new Set(datasets.map((d) => d.symbol))],
          timeframesAnalyzed: [...new Set(datasets.map((d) => d.timeframe))],
          totalCandlesAnalyzed,
          candidatesTested: candidates.length,
          completedBacktests: freshEvals.length,
          acceptedCount: accepted.length,
          bestStrategyId: nextActive?.strategy.id ?? null,
          bestStrategyName: nextActive?.strategy.name ?? null,
          bestStrategyVersion: nextActive?.version ?? null,
          dataCoverage,
          dataLimitations,
          mode,
        };

        setState((prev) => ({
          activeStrategy: nextActive,
          byTimeframe: nextByTimeframe,
          strategyHistory: nextHistory,
          evaluations: ranked,
          lastRun: summary,
          totalRunsCompleted: prev.totalRunsCompleted + 1,
        }));
        setStatusMessage(promotionMsg);
        setProgress({
          stage: 'complete',
          message: `Completed ${freshEvals.length} chronological backtests across ${totalCandlesAnalyzed.toLocaleString()} historical candles.`,
          current: candidates.length,
          total: candidates.length,
          timestamp: Date.now(),
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Research run failed.';
        setError(msg);
        setProgress({
          stage: 'error',
          message: msg,
          current: 0,
          total: 0,
          timestamp: Date.now(),
        });
      } finally {
        setIsRunning(false);
      }
    },
    [isRunning, state.activeStrategy, state.evaluations, state.strategyHistory, state.totalRunsCompleted]
  );

  const runDeepBacktest = useCallback(
    (symbols: string[], timeframes: Timeframe[], forceRefresh = false) =>
      executeResearchPipeline('deep-backtest', symbols, timeframes, {
        useAiHypotheses: false,
        forceRefresh,
      }),
    [executeResearchPipeline]
  );

  const discoverNewStrategies = useCallback(
    (symbols: string[], timeframes: Timeframe[], useAiHypotheses = true) =>
      executeResearchPipeline('discover-new', symbols, timeframes, {
        useAiHypotheses,
        forceRefresh: false,
      }),
    [executeResearchPipeline]
  );

  const resetResearch = useCallback(() => {
    clearHistoricalCache();
    setState(EMPTY_STATE);
    setProgress(null);
    setError(null);
    setStatusMessage('Research results and cached historical candles cleared.');
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.removeItem(STORAGE_KEY);
      }
    } catch {
      // ignore
    }
  }, []);

  const evaluateHealth = useCallback(
    (
      candles: Candle[],
      symbol: string,
      timeframe: Timeframe,
      signalHistory: SignalSetup[]
    ): StrategyHealthReport | null => {
      if (!state.activeStrategy) return null;
      let regime: MarketRegime = 'transition';
      if (candles.length >= 65) {
        const snaps = precomputeBarFeatureSnapshots(candles.slice(-140), symbol, timeframe, 55, 96);
        if (snaps.length > 0) regime = snaps[snaps.length - 1].regime;
      }
      return monitorStrategyHealth(state.activeStrategy, signalHistory, regime);
    },
    [state.activeStrategy]
  );

  return {
    state,
    activeStrategy: state.activeStrategy,
    activeByTimeframe: state.byTimeframe || {},
    isRunning,
    progress,
    error,
    statusMessage,
    runDeepBacktest,
    discoverNewStrategies,
    resetResearch,
    evaluateHealth,
  };
}
