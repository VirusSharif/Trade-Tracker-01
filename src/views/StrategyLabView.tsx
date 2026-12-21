import React, { useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Database,
  FlaskConical,
  History,
  Loader2,
  Play,
  RotateCcw,
  ShieldAlert,
  Sparkles,
  Trophy,
  XCircle,
} from 'lucide-react';
import type { Candle, SignalSetup, Timeframe } from '../types/trading';
import type {
  ResearchProgressEvent,
  StrategyEvaluation,
  StrategyHealthReport,
  StrategyLabState,
} from '../types/strategyLab';
import { CONDITION_LABELS } from '../lib/strategyLab/strategyDiscoveryEngine';
import { formatDateTime } from '../lib/formatters';

type LabTab = 'overview' | 'best' | 'performance';

interface StrategyLabViewProps {
  activeSymbol: string;
  activeTimeframe: Timeframe;
  timeZone: string;
  candles: Candle[];
  signalHistory: SignalSetup[];
  state: StrategyLabState;
  isRunning: boolean;
  progress: ResearchProgressEvent | null;
  error: string | null;
  statusMessage: string | null;
  healthReport: StrategyHealthReport | null;
  onRunDeepBacktest: (symbols: string[], timeframes: Timeframe[], forceRefresh?: boolean) => Promise<void>;
  onDiscoverNew: (symbols: string[], timeframes: Timeframe[], useAiHypotheses?: boolean) => Promise<void>;
  onResetResearch: () => void;
}

const DEFAULT_RESEARCH_SYMBOLS = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT'];
const RESEARCH_TFS: Timeframe[] = ['1m', '5m', '15m', '30m', '1h', '4h', '1d', '1w'];

function formatPct(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '—';
  return `${n.toFixed(1)}%`;
}

function formatR(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '—';
  return `${n >= 0 ? '+' : ''}${n.toFixed(3)}R`;
}

export const StrategyLabView: React.FC<StrategyLabViewProps> = ({
  activeSymbol,
  activeTimeframe,
  timeZone,
  state,
  isRunning,
  progress,
  error,
  statusMessage,
  healthReport,
  onRunDeepBacktest,
  onDiscoverNew,
  onResetResearch,
}) => {
  const [tab, setTab] = useState<LabTab>('overview');
  const [selectedSymbols, setSelectedSymbols] = useState<string[]>(() => {
    const base = [...new Set([activeSymbol, ...DEFAULT_RESEARCH_SYMBOLS])].slice(0, 3);
    return base;
  });
  const [selectedTfs, setSelectedTfs] = useState<Timeframe[]>(() => {
    const fallback: Timeframe = RESEARCH_TFS.includes(activeTimeframe) ? activeTimeframe : '1h';
    return fallback === '1h' ? ['1h', '4h'] : [fallback, '1h'];
  });
  const [confirmReset, setConfirmReset] = useState(false);
  const [selectedEvalId, setSelectedEvalId] = useState<string | null>(null);

  const toggleSymbol = (sym: string) => {
    setSelectedSymbols((prev) =>
      prev.includes(sym)
        ? prev.length > 1
          ? prev.filter((s) => s !== sym)
          : prev
        : [...prev, sym].slice(0, 4)
    );
  };

  const toggleTf = (tf: Timeframe) => {
    setSelectedTfs((prev) =>
      prev.includes(tf)
        ? prev.length > 1
          ? prev.filter((t) => t !== tf)
          : prev
        : [...prev, tf].slice(0, 3)
    );
  };

  const active = state.activeStrategy;
  const lastRun = state.lastRun;
  const focusedEval: StrategyEvaluation | null = useMemo(() => {
    if (selectedEvalId) {
      return state.evaluations.find((e) => e.strategy.id === selectedEvalId) ?? null;
    }
    return active?.evaluation ?? state.evaluations[0] ?? null;
  }, [active, selectedEvalId, state.evaluations]);

  const progressPct = progress && progress.total > 0
    ? Math.min(100, Math.round((progress.current / progress.total) * 100))
    : isRunning
      ? 12
      : 0;

  return (
    <div className="space-y-4">
      {/* Header & Actions */}
      <div className="rounded-xl border border-[#1e2533] bg-[#0e1118] p-4 sm:p-5">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <FlaskConical className="w-5 h-5 text-emerald-400 shrink-0" />
              <h2 className="text-base font-semibold text-[#e6eaf2]">
                Autonomous AI Strategy Lab
              </h2>
              {active && (
                <span className="text-[11px] font-mono px-2 py-0.5 rounded border border-emerald-500/40 bg-emerald-500/10 text-emerald-300">
                  ACTIVE v{active.version}
                </span>
              )}
            </div>
            <p className="text-xs text-[#8b95a7] max-w-2xl">
              Researches real historical OHLCV data, runs zero-look-ahead chronological backtests with fees &amp; slippage,
              applies Train / Validation / Out-of-Sample walk-forward checks, and deploys only validated strategies to live analysis.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={() => void onRunDeepBacktest(selectedSymbols, selectedTfs)}
              disabled={isRunning}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-[#080a0f] font-semibold text-xs px-3.5 py-2 transition"
            >
              {isRunning ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
              START DEEP BACKTEST
            </button>
            <button
              onClick={() => void onDiscoverNew(selectedSymbols, selectedTfs, true)}
              disabled={isRunning}
              className="inline-flex items-center gap-1.5 rounded-lg border border-sky-500/40 bg-sky-500/10 hover:bg-sky-500/20 disabled:opacity-50 text-sky-300 font-semibold text-xs px-3.5 py-2 transition"
            >
              <Sparkles className="w-3.5 h-3.5" />
              DISCOVER NEW STRATEGIES
            </button>
            <button
              onClick={() => setTab('best')}
              disabled={!focusedEval}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#2a3448] bg-[#141923] hover:bg-[#1c2434] disabled:opacity-40 text-[#e6eaf2] font-medium text-xs px-3 py-2 transition"
            >
              <Trophy className="w-3.5 h-3.5 text-amber-400" />
              VIEW BEST STRATEGY
            </button>
            <button
              onClick={() => setTab('performance')}
              disabled={state.evaluations.length === 0}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#2a3448] bg-[#141923] hover:bg-[#1c2434] disabled:opacity-40 text-[#e6eaf2] font-medium text-xs px-3 py-2 transition"
            >
              <Activity className="w-3.5 h-3.5 text-sky-400" />
              STRATEGY PERFORMANCE
            </button>
            <button
              onClick={() => setConfirmReset(true)}
              disabled={isRunning}
              className="inline-flex items-center gap-1.5 rounded-lg border border-red-500/30 bg-red-500/10 hover:bg-red-500/20 disabled:opacity-40 text-red-300 font-medium text-xs px-3 py-2 transition"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              RESET RESEARCH
            </button>
          </div>
        </div>

        {/* Inline Reset Confirmation (no window.confirm!) */}
        {confirmReset && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-red-500/40 bg-red-500/10 px-3.5 py-2.5 text-xs">
            <span className="text-red-200">
              Clear all discovered strategies, backtest results, version history, and cached historical candles?
            </span>
            <div className="flex items-center gap-2">
              <button
                onClick={() => setConfirmReset(false)}
                className="px-2.5 py-1 rounded border border-[#2a3448] bg-[#141923] text-[#e6eaf2] hover:bg-[#1c2434]"
              >
                Cancel
              </button>
              <button
                onClick={() => {
                  onResetResearch();
                  setSelectedEvalId(null);
                  setConfirmReset(false);
                }}
                className="px-2.5 py-1 rounded bg-red-500 hover:bg-red-400 text-white font-semibold"
              >
                Confirm Reset
              </button>
            </div>
          </div>
        )}

        {/* Research Scope Selectors */}
        <div className="mt-4 pt-3 border-t border-[#1e2533] flex flex-wrap items-center gap-x-6 gap-y-2 text-xs">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[#8b95a7] mr-1">Markets:</span>
            {[...new Set([activeSymbol, ...DEFAULT_RESEARCH_SYMBOLS, 'EURUSD', 'AAPL'])].slice(0, 6).map((sym) => {
              const on = selectedSymbols.includes(sym);
              return (
                <button
                  key={sym}
                  onClick={() => toggleSymbol(sym)}
                  disabled={isRunning}
                  className={`px-2 py-0.5 rounded font-mono text-[11px] border transition ${
                    on
                      ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-300'
                      : 'border-[#263042] bg-[#121722] text-[#8b95a7] hover:text-[#e6eaf2]'
                  }`}
                >
                  {sym}
                </button>
              );
            })}
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[#8b95a7] mr-1">Timeframes:</span>
            {RESEARCH_TFS.map((tf) => {
              const on = selectedTfs.includes(tf);
              return (
                <button
                  key={tf}
                  onClick={() => toggleTf(tf)}
                  disabled={isRunning}
                  className={`px-2 py-0.5 rounded font-mono text-[11px] border transition ${
                    on
                      ? 'border-sky-500/50 bg-sky-500/15 text-sky-300'
                      : 'border-[#263042] bg-[#121722] text-[#8b95a7] hover:text-[#e6eaf2]'
                  }`}
                >
                  {tf.toUpperCase()}
                </button>
              );
            })}
          </div>
        </div>

        {/* Real Progress Bar */}
        {progress && progress.stage !== 'complete' && progress.stage !== 'error' && (
          <div className="mt-3 rounded-lg border border-[#1e2533] bg-[#080a0f] p-3 space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <span className="text-sky-300 font-medium flex items-center gap-2">
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                {progress.message}
              </span>
              <span className="font-mono text-[#8b95a7]">{progressPct}%</span>
            </div>
            <div className="h-1.5 rounded-full bg-[#1a2232] overflow-hidden">
              <div
                className="h-full bg-emerald-400 transition-all duration-200"
                style={{ width: `${progressPct}%` }}
              />
            </div>
          </div>
        )}

        {error && (
          <div className="mt-3 flex items-start gap-2 rounded-lg border border-red-500/40 bg-red-500/10 p-3 text-xs text-red-200">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-red-400" />
            <span>{error}</span>
          </div>
        )}

        {statusMessage && !error && (
          <div className="mt-3 flex items-start gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-200">
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-400" />
            <span>{statusMessage}</span>
          </div>
        )}
      </div>

      {/* KPI Summary Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-3">
        <KpiCard
          label="Candles Analyzed"
          value={lastRun ? lastRun.totalCandlesAnalyzed.toLocaleString() : '—'}
          sub={lastRun ? `${lastRun.symbolsAnalyzed.length} syms · ${lastRun.timeframesAnalyzed.map((t) => t.toUpperCase()).join('/')}` : 'No run yet'}
        />
        <KpiCard
          label="Strategies Tested"
          value={state.evaluations.length > 0 ? String(state.evaluations.length) : '—'}
          sub={lastRun ? `${lastRun.acceptedCount} passed validation` : 'Awaiting backtest'}
        />
        <KpiCard
          label="Active TP3 Hit Rate"
          value={active ? formatPct(active.evaluation.allMetrics.tp3HitRate) : '—'}
          sub={active ? `TP1 ${formatPct(active.evaluation.allMetrics.tp1HitRate)} · TP2 ${formatPct(active.evaluation.allMetrics.tp2HitRate)}` : '—'}
          accent="emerald"
        />
        <KpiCard
          label="Win / Full SL Rate"
          value={active ? formatPct(active.evaluation.allMetrics.winRate) : '—'}
          sub={active ? `SL ${formatPct(active.evaluation.allMetrics.slHitRate)}` : '—'}
        />
        <KpiCard
          label="Profit Factor / DD"
          value={active ? active.evaluation.allMetrics.profitFactor.toFixed(2) : '—'}
          sub={active ? `Max DD ${formatPct(active.evaluation.allMetrics.maxDrawdownPct)}` : '—'}
          accent={active && active.evaluation.allMetrics.profitFactor >= 1.2 ? 'emerald' : 'default'}
        />
        <KpiCard
          label="OOS Expectancy"
          value={active ? formatR(active.evaluation.oosMetrics.expectancyR) : '—'}
          sub={active ? `WF Pass ${formatPct(active.evaluation.walkForwardPassRate)}` : '—'}
          accent={active && active.evaluation.oosMetrics.expectancyR >= 0 ? 'sky' : 'red'}
        />
      </div>

      {/* Sub-navigation tabs */}
      <div className="flex items-center gap-1 border-b border-[#1e2533]">
        {(
          [
            ['overview', 'Overview & Coverage'],
            ['best', 'Best Strategy Details'],
            ['performance', `Performance Table (${state.evaluations.length})`],
          ] as [LabTab, string][]
        ).map(([id, label]) => (
          <button
            key={id}
            onClick={() => setTab(id)}
            className={`px-3.5 py-2 text-xs font-medium border-b-2 transition ${
              tab === id
                ? 'border-emerald-400 text-emerald-400'
                : 'border-transparent text-[#8b95a7] hover:text-[#e6eaf2]'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* TAB: OVERVIEW */}
      {tab === 'overview' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-7 space-y-4">
            <div className="rounded-xl border border-[#1e2533] bg-[#0e1118] p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-[#e6eaf2] flex items-center gap-2">
                  <Trophy className="w-4 h-4 text-amber-400" />
                  Deployed Validated Strategy
                </h3>
                {lastRun && (
                  <span className="text-[11px] text-[#8b95a7] font-mono">
                    Last run: {formatDateTime(lastRun.completedAt, timeZone)}
                  </span>
                )}
              </div>

              {!active ? (
                <div className="rounded-lg border border-dashed border-[#2a3448] bg-[#080a0f] p-5 text-center space-y-2">
                  <FlaskConical className="w-7 h-7 text-[#475569] mx-auto" />
                  <p className="text-sm text-[#cbd5e1]">No validated strategy deployed yet.</p>
                  <p className="text-xs text-[#8b95a7] max-w-md mx-auto">
                    Click <strong className="text-emerald-300">START DEEP BACKTEST</strong> to fetch real historical candles,
                    backtest candidate strategies chronologically, and promote the top validated strategy.
                  </p>
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="text-sm font-semibold text-[#e6eaf2]">
                        {active.strategy.name}{' '}
                        <span className="text-xs font-mono text-emerald-400">v{active.version}</span>
                      </div>
                      <p className="text-xs text-[#8b95a7] mt-0.5">{active.strategy.description}</p>
                    </div>
                    <div className="text-right">
                      <div className="text-lg font-mono font-bold text-emerald-400">
                        {active.evaluation.rankingScore.toFixed(1)}
                      </div>
                      <div className="text-[10px] uppercase tracking-wider text-[#8b95a7]">Score / 100</div>
                    </div>
                  </div>
                  <div className="text-xs text-[#94a3b8] rounded-lg bg-[#080a0f] border border-[#1e2533] p-2.5">
                    {active.promotionReason}
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                    <MiniStat label="Train Exp" value={formatR(active.evaluation.trainMetrics.expectancyR)} />
                    <MiniStat label="Validation Exp" value={formatR(active.evaluation.validationMetrics.expectancyR)} />
                    <MiniStat label="OOS Exp" value={formatR(active.evaluation.oosMetrics.expectancyR)} />
                    <MiniStat label="Completed Trades" value={String(active.evaluation.allMetrics.completedTrades)} />
                  </div>
                  <div className="flex flex-wrap gap-1.5 text-[11px]">
                    <span className="text-[#8b95a7] mr-1">Best Regimes:</span>
                    {active.bestRegimes.map((r) => (
                      <span key={r} className="px-2 py-0.5 rounded bg-[#141923] border border-[#263042] text-sky-300 font-mono">
                        {r}
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Strategy Health Monitor */}
            {healthReport && (
              <div className="rounded-xl border border-[#1e2533] bg-[#0e1118] p-4 space-y-2.5">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-[#e6eaf2] flex items-center gap-2">
                    <ShieldAlert className="w-4 h-4 text-sky-400" />
                    Live Health &amp; Regime Monitor
                  </h3>
                  <span
                    className={`text-[11px] font-mono px-2 py-0.5 rounded border ${
                      healthReport.status === 'healthy'
                        ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                        : healthReport.status === 'deteriorating'
                          ? 'border-red-500/40 bg-red-500/10 text-red-300'
                          : 'border-amber-500/40 bg-amber-500/10 text-amber-300'
                    }`}
                  >
                    {healthReport.status.toUpperCase()}
                  </span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                  <MiniStat label="Live Regime" value={healthReport.currentRegime} />
                  <MiniStat label="Live Settled" value={String(healthReport.liveSampleCount)} />
                  <MiniStat
                    label="Live vs Exp Win"
                    value={`${healthReport.recentWinRate !== null ? formatPct(healthReport.recentWinRate) : '—'} / ${formatPct(healthReport.expectedWinRate)}`}
                  />
                  <MiniStat
                    label="Regime Match"
                    value={healthReport.regimeMatchesBest ? 'Aligned' : 'Shifted'}
                  />
                </div>
                {healthReport.alerts.map((a, i) => (
                  <p key={i} className="text-xs text-amber-300 bg-amber-500/10 border border-amber-500/25 rounded-lg p-2">
                    {a}
                  </p>
                ))}
              </div>
            )}
          </div>

          {/* Data Coverage & Honesty Panel */}
          <div className="lg:col-span-5 space-y-4">
            <div className="rounded-xl border border-[#1e2533] bg-[#0e1118] p-4 space-y-3">
              <h3 className="text-sm font-semibold text-[#e6eaf2] flex items-center gap-2">
                <Database className="w-4 h-4 text-sky-400" />
                Historical Data Coverage
              </h3>
              {!lastRun ? (
                <p className="text-xs text-[#8b95a7]">
                  Real market data coverage appears here after running a backtest. Crypto symbols fetch up to 1,000 real OHLCV candles from Binance Vision.
                  Forex and Stocks rely on configured free-tier APIs and clearly flag missing or partial history.
                </p>
              ) : (
                <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
                  {lastRun.dataCoverage.map((cov) => (
                    <div
                      key={`${cov.symbol}-${cov.timeframe}`}
                      className="rounded-lg border border-[#1e2533] bg-[#080a0f] p-2.5 text-xs space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono font-semibold text-[#e6eaf2]">
                          {cov.displaySymbol} · {cov.timeframe.toUpperCase()}
                        </span>
                        <span
                          className={`text-[10px] font-mono px-1.5 py-0.5 rounded border ${
                            cov.cacheState === 'missing'
                              ? 'border-red-500/40 text-red-300 bg-red-500/10'
                              : cov.cacheState === 'incomplete' || cov.cacheState === 'delayed'
                                ? 'border-amber-500/40 text-amber-300 bg-amber-500/10'
                                : 'border-emerald-500/40 text-emerald-300 bg-emerald-500/10'
                          }`}
                        >
                          {cov.cacheState.toUpperCase()}
                        </span>
                      </div>
                      <div className="text-[11px] text-[#8b95a7] flex justify-between">
                        <span>{cov.candleCount} bars · {cov.provider}</span>
                        <span>{cov.dataStatus}</span>
                      </div>
                      {cov.limitation && (
                        <div className="text-[11px] text-amber-300/90">{cov.limitation}</div>
                      )}
                    </div>
                  ))}
                </div>
              )}

              <div className="rounded-lg border border-amber-500/25 bg-amber-500/5 p-2.5 text-[11px] text-amber-200/90 leading-relaxed">
                <strong>Transparency Notice:</strong> Metrics displayed in Strategy Lab are <strong>simulated historical backtests</strong> (including modeled fees &amp; slippage),
                not live trading performance. Past backtest results do not guarantee future returns.
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB: BEST STRATEGY */}
      {tab === 'best' && (
        <div className="space-y-4">
          {!focusedEval ? (
            <div className="rounded-xl border border-[#1e2533] bg-[#0e1118] p-8 text-center text-xs text-[#8b95a7]">
              Run a deep backtest to inspect strategy rules, walk-forward folds, and trade samples.
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
              <div className="lg:col-span-7 space-y-4">
                <div className="rounded-xl border border-[#1e2533] bg-[#0e1118] p-4 space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <h3 className="text-sm font-semibold text-[#e6eaf2]">{focusedEval.strategy.name}</h3>
                        <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[#141923] border border-[#263042] text-sky-300">
                          {focusedEval.strategy.origin.toUpperCase()}
                        </span>
                        <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[#141923] border border-[#263042] text-[#cbd5e1]">
                          {focusedEval.strategy.family}
                        </span>
                      </div>
                      <p className="text-xs text-[#8b95a7] mt-1">{focusedEval.strategy.description}</p>
                    </div>
                    <span
                      className={`text-[11px] font-mono px-2 py-0.5 rounded border shrink-0 ${
                        focusedEval.accepted
                          ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                          : 'border-red-500/40 bg-red-500/10 text-red-300'
                      }`}
                    >
                      {focusedEval.accepted ? 'VALIDATED' : 'REJECTED'}
                    </span>
                  </div>

                  {!focusedEval.accepted && focusedEval.rejectionReasons.length > 0 && (
                    <div className="rounded-lg border border-red-500/30 bg-red-500/10 p-2.5 space-y-1 text-xs text-red-200">
                      {focusedEval.rejectionReasons.map((r, i) => (
                        <div key={i} className="flex items-start gap-1.5">
                          <XCircle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-red-400" />
                          <span>{r}</span>
                        </div>
                      ))}
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                    <div className="rounded-lg border border-[#1e2533] bg-[#080a0f] p-3 space-y-1.5">
                      <div className="font-semibold text-[#cbd5e1]">Required Conditions</div>
                      <ul className="space-y-1 text-[#94a3b8]">
                        {focusedEval.strategy.requiredConditions.map((c) => (
                          <li key={c}>• {CONDITION_LABELS[c]}</li>
                        ))}
                      </ul>
                    </div>
                    <div className="rounded-lg border border-[#1e2533] bg-[#080a0f] p-3 space-y-1.5">
                      <div className="font-semibold text-[#cbd5e1]">
                        Bonus Confluence (min {focusedEval.strategy.minScore})
                      </div>
                      <ul className="space-y-1 text-[#94a3b8]">
                        {focusedEval.strategy.bonusConditions.map((c) => (
                          <li key={c}>• {CONDITION_LABELS[c]}</li>
                        ))}
                      </ul>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                    <MiniStat label="Entry Zone" value={focusedEval.strategy.entryPreference} />
                    <MiniStat label="Confirmation" value={focusedEval.strategy.entryConfirmation} />
                    <MiniStat label="Fees / Slippage" value={`${focusedEval.feeBps} / ${focusedEval.slippageBps} bps`} />
                    <MiniStat
                      label="Expired / Inval"
                      value={`${focusedEval.allMetrics.pendingExpired} / ${focusedEval.allMetrics.invalidatedPreEntry}`}
                    />
                  </div>
                </div>

                {/* Walk-Forward Folds */}
                <div className="rounded-xl border border-[#1e2533] bg-[#0e1118] p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <h4 className="text-sm font-semibold text-[#e6eaf2]">Walk-Forward Validation Folds</h4>
                    <span className="text-xs font-mono text-sky-300">
                      Pass Rate: {formatPct(focusedEval.walkForwardPassRate)}
                    </span>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs text-left">
                      <thead className="text-[#8b95a7] border-b border-[#1e2533]">
                        <tr>
                          <th className="py-1.5 pr-2">Fold</th>
                          <th className="py-1.5 pr-2">Train Tr.</th>
                          <th className="py-1.5 pr-2">Test Tr.</th>
                          <th className="py-1.5 pr-2">Test Exp</th>
                          <th className="py-1.5 pr-2">Test TP3</th>
                          <th className="py-1.5 pr-2">Test PF</th>
                          <th className="py-1.5">Status</th>
                        </tr>
                      </thead>
                      <tbody className="font-mono divide-y divide-[#1a2232]">
                        {focusedEval.walkForwardFolds.map((f, idx) => (
                          <tr key={idx}>
                            <td className="py-1.5 pr-2 text-[#cbd5e1]">#{f.foldIndex}</td>
                            <td className="py-1.5 pr-2">{f.trainTrades}</td>
                            <td className="py-1.5 pr-2">{f.testTrades}</td>
                            <td className={`py-1.5 pr-2 ${f.testExpectancyR >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>
                              {formatR(f.testExpectancyR)}
                            </td>
                            <td className="py-1.5 pr-2">{formatPct(f.testTp3Rate)}</td>
                            <td className="py-1.5 pr-2">{f.testProfitFactor.toFixed(2)}</td>
                            <td className="py-1.5">
                              {f.testTrades === 0 ? (
                                <span className="text-[#64748b]">No signals</span>
                              ) : f.passed ? (
                                <span className="text-emerald-400">PASS</span>
                              ) : (
                                <span className="text-red-400">FAIL</span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>

              <div className="lg:col-span-5 space-y-4">
                {/* Split Comparison */}
                <div className="rounded-xl border border-[#1e2533] bg-[#0e1118] p-4 space-y-2.5">
                  <h4 className="text-sm font-semibold text-[#e6eaf2]">Train / Validation / Out-of-Sample</h4>
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs text-left">
                      <thead className="text-[#8b95a7] border-b border-[#1e2533]">
                        <tr>
                          <th className="py-1.5 pr-2">Split</th>
                          <th className="py-1.5 pr-2">Trades</th>
                          <th className="py-1.5 pr-2">TP3</th>
                          <th className="py-1.5 pr-2">PF</th>
                          <th className="py-1.5">Exp R</th>
                        </tr>
                      </thead>
                      <tbody className="font-mono divide-y divide-[#1a2232]">
                        {(
                          [
                            ['Train (60%)', focusedEval.trainMetrics],
                            ['Val (20%)', focusedEval.validationMetrics],
                            ['OOS (20%)', focusedEval.oosMetrics],
                            ['Combined', focusedEval.allMetrics],
                          ] as const
                        ).map(([lbl, m]) => (
                          <tr key={lbl}>
                            <td className="py-1.5 pr-2 font-sans text-[#cbd5e1]">{lbl}</td>
                            <td className="py-1.5 pr-2">{m.completedTrades}</td>
                            <td className="py-1.5 pr-2">{formatPct(m.tp3HitRate)}</td>
                            <td className="py-1.5 pr-2">{m.profitFactor.toFixed(2)}</td>
                            <td className={`py-1.5 ${m.expectancyR >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>
                              {formatR(m.expectancyR)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* Version History */}
                <div className="rounded-xl border border-[#1e2533] bg-[#0e1118] p-4 space-y-2.5">
                  <h4 className="text-sm font-semibold text-[#e6eaf2] flex items-center gap-2">
                    <History className="w-4 h-4 text-[#8b95a7]" />
                    Validated Version History
                  </h4>
                  {state.strategyHistory.length === 0 ? (
                    <p className="text-xs text-[#8b95a7]">No promoted strategy versions yet.</p>
                  ) : (
                    <div className="space-y-2 max-h-56 overflow-y-auto">
                      {state.strategyHistory.map((h) => (
                        <div key={h.version} className="rounded-lg border border-[#1e2533] bg-[#080a0f] p-2.5 text-xs">
                          <div className="flex justify-between font-mono">
                            <span className="text-emerald-400 font-semibold">v{h.version}</span>
                            <span className="text-[#8b95a7]">Score {h.evaluation.rankingScore.toFixed(1)}</span>
                          </div>
                          <div className="text-[#e6eaf2] font-medium mt-0.5">{h.strategy.name}</div>
                          <div className="text-[11px] text-[#8b95a7] mt-0.5">
                            Selected {formatDateTime(h.selectedAt, timeZone)}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB: PERFORMANCE TABLE */}
      {tab === 'performance' && (
        <div className="rounded-xl border border-[#1e2533] bg-[#0e1118] overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-[#121722] text-[#8b95a7] border-b border-[#1e2533]">
                <tr>
                  <th className="py-2.5 px-3">Strategy</th>
                  <th className="py-2.5 px-2">Status</th>
                  <th className="py-2.5 px-2 text-right">Score</th>
                  <th className="py-2.5 px-2 text-right">Trades</th>
                  <th className="py-2.5 px-2 text-right">TP1</th>
                  <th className="py-2.5 px-2 text-right">TP2</th>
                  <th className="py-2.5 px-2 text-right">TP3</th>
                  <th className="py-2.5 px-2 text-right">SL</th>
                  <th className="py-2.5 px-2 text-right">PF</th>
                  <th className="py-2.5 px-2 text-right">Max DD</th>
                  <th className="py-2.5 px-3 text-right">OOS Exp</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1a2232]">
                {state.evaluations.map((ev) => {
                  const isActive = active?.strategy.id === ev.strategy.id;
                  return (
                    <tr
                      key={ev.strategy.id}
                      onClick={() => {
                        setSelectedEvalId(ev.strategy.id);
                        setTab('best');
                      }}
                      className={`cursor-pointer hover:bg-[#141a26] transition ${
                        isActive ? 'bg-emerald-500/5' : ''
                      }`}
                    >
                      <td className="py-2.5 px-3">
                        <div className="font-medium text-[#e6eaf2] flex items-center gap-1.5">
                          <span>{ev.strategy.name}</span>
                          {isActive && (
                            <span className="text-[10px] font-mono px-1 rounded bg-emerald-500/20 text-emerald-300">
                              ACTIVE
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-[#8b95a7] truncate max-w-xs">
                          {ev.accepted ? ev.strategy.family : ev.rejectionReasons[0]}
                        </div>
                      </td>
                      <td className="py-2.5 px-2 font-mono text-[10px]">
                        {ev.accepted ? (
                          <span className="text-emerald-400">VALID</span>
                        ) : (
                          <span className="text-red-400">REJECT</span>
                        )}
                      </td>
                      <td className="py-2.5 px-2 text-right font-mono font-semibold text-[#e6eaf2]">
                        {ev.rankingScore.toFixed(1)}
                      </td>
                      <td className="py-2.5 px-2 text-right font-mono">{ev.allMetrics.completedTrades}</td>
                      <td className="py-2.5 px-2 text-right font-mono">{formatPct(ev.allMetrics.tp1HitRate)}</td>
                      <td className="py-2.5 px-2 text-right font-mono">{formatPct(ev.allMetrics.tp2HitRate)}</td>
                      <td className="py-2.5 px-2 text-right font-mono text-emerald-300">
                        {formatPct(ev.allMetrics.tp3HitRate)}
                      </td>
                      <td className="py-2.5 px-2 text-right font-mono text-red-300">
                        {formatPct(ev.allMetrics.slHitRate)}
                      </td>
                      <td className="py-2.5 px-2 text-right font-mono">{ev.allMetrics.profitFactor.toFixed(2)}</td>
                      <td className="py-2.5 px-2 text-right font-mono">{formatPct(ev.allMetrics.maxDrawdownPct)}</td>
                      <td
                        className={`py-2.5 px-3 text-right font-mono ${
                          ev.oosMetrics.expectancyR >= 0 ? 'text-sky-300' : 'text-red-400'
                        }`}
                      >
                        {formatR(ev.oosMetrics.expectancyR)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};

const KpiCard: React.FC<{
  label: string;
  value: string;
  sub: string;
  accent?: 'default' | 'emerald' | 'sky' | 'red';
}> = ({ label, value, sub, accent = 'default' }) => {
  const valueColor =
    accent === 'emerald'
      ? 'text-emerald-400'
      : accent === 'sky'
        ? 'text-sky-400'
        : accent === 'red'
          ? 'text-red-400'
          : 'text-[#e6eaf2]';
  return (
    <div className="rounded-xl border border-[#1e2533] bg-[#0e1118] p-3 space-y-1">
      <div className="text-[11px] text-[#8b95a7] truncate">{label}</div>
      <div className={`text-lg font-mono font-bold tabular-nums ${valueColor}`}>{value}</div>
      <div className="text-[11px] text-[#64748b] truncate">{sub}</div>
    </div>
  );
};

const MiniStat: React.FC<{ label: string; value: string }> = ({ label, value }) => (
  <div className="rounded-lg border border-[#1e2533] bg-[#080a0f] p-2">
    <div className="text-[10px] text-[#8b95a7] truncate">{label}</div>
    <div className="text-xs font-mono font-semibold text-[#e6eaf2] mt-0.5 truncate">{value}</div>
  </div>
);
