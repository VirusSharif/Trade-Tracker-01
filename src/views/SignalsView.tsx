import React, { useState } from 'react';
import {
  AlertCircle,
  Bookmark,
  CandlestickChart,
  Check,
  Eye,
  EyeOff,
  History,
  Loader2,
  Minus,
  ShieldCheck,
  Sparkles,
  Trash2,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import type {
  EntryConfirmationMethod,
  SavedSignalRecord,
  SignalDiagnostics,
  SignalLifecycleStatus,
  SignalSetup,
  Timeframe,
} from '../types/trading';
import type { SeparatedSignalStore } from '../lib/signalStore';
import { SignalDiagnosticsPanel } from '../components/SignalDiagnosticsPanel';
import { MARKET_MAP, TIMEFRAMES } from '../lib/markets';
import { formatDateTime, formatInstrumentPrice, formatTimeframeLabel } from '../lib/formatters';
import { formatLifecycleLabel } from '../lib/engines/signalLifecycleTracker';

interface SignalsViewProps {
  symbol: string;
  displaySymbol: string;
  timeframe: Timeframe;
  timeZone: string;
  onTimeframeChange: (tf: Timeframe) => void;
  signal: SignalSetup | null;
  signalIsHistorical: boolean;
  signalHistory: SignalSetup[];
  signalBuckets?: SeparatedSignalStore;
  diagnostics?: SignalDiagnostics | null;
  showPositionBox: boolean;
  onTogglePositionBox: () => void;
  onViewOnChart: () => void;
  signalLoading: boolean;
  signalError: string | null;
  canRunAnalysis: boolean;
  onRunAnalysis: () => Promise<void>;
  confirmationMethod?: EntryConfirmationMethod;
  onConfirmationMethodChange?: (method: EntryConfirmationMethod) => void;
  savedSignals: SavedSignalRecord[];
  isSignedIn: boolean;
  onSaveSignal: () => Promise<void>;
  onDeleteSavedSignal: (id: string) => Promise<void>;
  onSignInPrompt: () => Promise<void>;
  activeStrategyName?: string;
  activeStrategyVersion?: string;
  onOpenStrategyLab?: () => void;
}

function lifecycleBadgeClass(status?: SignalLifecycleStatus): string {
  switch (status) {
    case 'TP3_HIT':
    case 'TP2_HIT':
    case 'TP1_HIT':
      return 'text-emerald-300 border-emerald-500/40 bg-emerald-500/10';
    case 'STOP_LOSS_HIT':
      return 'text-red-300 border-red-500/40 bg-red-500/10';
    case 'INVALIDATED':
      return 'text-slate-300 border-slate-500/40 bg-slate-500/10';
    case 'ENTRY_TRIGGERED':
    case 'ACTIVE':
      return 'text-sky-300 border-sky-500/40 bg-sky-500/10';
    case 'WAITING_FOR_ENTRY':
    case 'ANALYZING':
    case 'EXPIRED':
      return 'text-amber-300 border-amber-500/40 bg-amber-500/10';
    default:
      return 'text-amber-300 border-amber-500/30 bg-amber-500/10';
  }
}

export const SignalsView: React.FC<SignalsViewProps> = ({
  symbol,
  displaySymbol,
  timeframe,
  timeZone,
  onTimeframeChange,
  signal,
  signalIsHistorical,
  signalHistory,
  signalBuckets,
  diagnostics = null,
  showPositionBox,
  onTogglePositionBox,
  onViewOnChart,
  signalLoading,
  signalError,
  canRunAnalysis,
  onRunAnalysis,
  confirmationMethod = 'candle-close',
  onConfirmationMethodChange,
  savedSignals,
  isSignedIn,
  onSaveSignal,
  onDeleteSavedSignal,
  onSignInPrompt,
  activeStrategyName,
  activeStrategyVersion,
  onOpenStrategyLab,
}) => {
  const [saving, setSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [historyTab, setHistoryTab] = useState<'all' | 'active' | 'pending' | 'completed' | 'historical'>('all');

  const bucketedSignals: SignalSetup[] = (() => {
    if (!signalBuckets) return signalHistory;
    if (historyTab === 'active') return Object.values(signalBuckets.active).sort((a, b) => b.generatedAt - a.generatedAt);
    if (historyTab === 'pending') return Object.values(signalBuckets.pending).sort((a, b) => b.generatedAt - a.generatedAt);
    if (historyTab === 'completed') return signalBuckets.completed;
    if (historyTab === 'historical') return signalBuckets.historical;
    return signalHistory;
  })();

  const handleSave = async () => {
    if (!signal) return;
    if (!isSignedIn) {
      await onSignInPrompt();
      return;
    }
    setSaving(true);
    setSaveMessage(null);
    try {
      await onSaveSignal();
      setSaveMessage('Signal snapshot saved to your cloud history.');
    } catch (err) {
      setSaveMessage(err instanceof Error ? err.message : 'Unable to save signal.');
    } finally {
      setSaving(false);
    }
  };

  const isActionable = Boolean(
    signal && signal.action !== 'WAIT' && signal.validation?.valid !== false
  );
  const lc = signal?.lifecycle;

  return (
    <div className="space-y-5">
      {/* Header controls */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-[#e6eaf2]">On-Demand AI Signal Engine</h2>
          <p className="text-xs text-[#8b95a7] mt-0.5">
            Signals are generated only when you click Run AI Analysis. Valid setups automatically draw a TradingView-style Position Box on your chart.
          </p>
          {activeStrategyName && (
            <button
              type="button"
              onClick={onOpenStrategyLab}
              className="mt-1.5 inline-flex items-center gap-1.5 text-[11px] font-mono px-2 py-0.5 rounded border border-emerald-500/35 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20 transition"
            >
              <span>Using Validated Strategy: {activeStrategyName} v{activeStrategyVersion || '1.0.0'}</span>
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-0.5 p-0.5 rounded-lg bg-[#0e1118] border border-[#1e2533] overflow-x-auto">
            {TIMEFRAMES.map((tf) => (
              <button
                key={tf.value}
                onClick={() => onTimeframeChange(tf.value)}
                className={`px-2.5 py-1 text-xs font-mono rounded-md transition whitespace-nowrap ${
                  timeframe === tf.value
                    ? 'bg-[#1c2434] text-emerald-400'
                    : 'text-[#8b95a7] hover:text-white'
                }`}
              >
                {tf.label}
              </button>
            ))}
          </div>

          {onConfirmationMethodChange && (
            <select
              value={confirmationMethod}
              onChange={(e) => onConfirmationMethodChange(e.target.value as EntryConfirmationMethod)}
              aria-label="Entry confirmation method"
              className="rounded-lg bg-[#0e1118] border border-[#1e2533] px-2.5 py-1.5 text-xs text-[#cbd5e1] focus:outline-none focus:border-emerald-500/50"
            >
              <option value="candle-close">Confirm: Candle Close</option>
              <option value="zone-rejection">Confirm: Zone Rejection</option>
              <option value="touch">Confirm: Zone Touch</option>
            </select>
          )}

          <button
            type="button"
            disabled={signalLoading || !canRunAnalysis}
            onClick={() => void onRunAnalysis()}
            className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50 transition whitespace-nowrap shrink-0"
          >
            {signalLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
            {signalLoading ? 'Analyzing Market…' : 'RUN AI ANALYSIS'}
          </button>
        </div>
      </div>

      {signalError && (
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3.5 flex items-start gap-2.5 text-xs text-amber-200">
          <AlertCircle className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
          <span>{signalError}</span>
        </div>
      )}

      {/* Loading Indicator */}
      {signalLoading && (
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-6 flex items-center justify-center gap-3 text-sm text-emerald-300">
          <Loader2 className="w-5 h-5 animate-spin" />
          <span>Running verified OHLCV + MTF analysis & validating levels for {displaySymbol} ({formatTimeframeLabel(timeframe)})…</span>
        </div>
      )}

      {/* Primary Signal Card */}
      {!signalLoading && !signal ? (
        <div className="rounded-xl border border-[#1e2533] bg-[#0e1118] p-10 text-center space-y-3">
          <p className="text-sm font-medium text-[#e6eaf2]">
            No signal generated for {displaySymbol} ({formatTimeframeLabel(timeframe)}) yet
          </p>
          <p className="text-xs text-[#8b95a7] max-w-md mx-auto">
            Automatic signal generation is disabled. Press <strong className="text-[#e6eaf2]">RUN AI ANALYSIS</strong> to evaluate verified candles, liquidity sweeps, and multi-timeframe structure on demand.
          </p>
          <button
            type="button"
            disabled={signalLoading || !canRunAnalysis}
            onClick={() => void onRunAnalysis()}
            className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-5 py-2.5 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50 transition"
          >
            <Sparkles className="w-3.5 h-3.5" />
            RUN AI ANALYSIS
          </button>
        </div>
      ) : signal ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-7 rounded-xl border border-[#1e2533] bg-[#0e1118] p-5 space-y-5">
            {signalIsHistorical && (
              <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200 flex items-center gap-2">
                <History className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                <span>
                  <strong>Historical Snapshot</strong> — generated at {formatDateTime(signal.generatedAt, timeZone)}. Click <strong>RUN AI ANALYSIS</strong> to evaluate current candles.
                </span>
              </div>
            )}

            {signal.validation && !signal.validation.valid && (
              <div className="rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-200 flex items-start gap-2">
                <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                <span>Validation rejected this setup: {signal.validation.errors.join(' ')}</span>
              </div>
            )}

            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <div className="text-xs text-[#8b95a7] font-mono flex flex-wrap items-center gap-2">
                  <span>{displaySymbol} · {formatTimeframeLabel(signal.timeframe)} · {formatDateTime(signal.generatedAt, timeZone)}</span>
                  <span
                    className={`px-1.5 py-0.5 rounded text-[10px] border ${
                      signalIsHistorical
                        ? 'text-amber-300 border-amber-500/40 bg-amber-500/10'
                        : 'text-emerald-300 border-emerald-500/40 bg-emerald-500/10'
                    }`}
                  >
                    {signalIsHistorical ? 'HISTORICAL' : 'NEW ON-DEMAND'}
                  </span>
                  {isActionable && lc && (
                    <span className={`px-1.5 py-0.5 rounded text-[10px] border ${lifecycleBadgeClass(lc.status)}`}>
                      {lc.invalidatedBeforeEntry ? 'INVALIDATED (PRE-ENTRY)' : formatLifecycleLabel(lc.status)}
                    </span>
                  )}
                  {signal.signalState === 'WAITING_FOR_PULLBACK' && (
                    <span className="px-1.5 py-0.5 rounded text-[10px] border text-amber-300 border-amber-500/40 bg-amber-500/10">
                      WAITING FOR PULLBACK
                    </span>
                  )}
                  {lc?.isAmbiguousOutcome && (
                    <span className="px-1.5 py-0.5 rounded text-[10px] border text-amber-300 border-amber-500/40 bg-amber-500/10">
                      AMBIGUOUS BAR
                    </span>
                  )}
                  {signal.formingCandleExcluded && (
                    <span className="px-1.5 py-0.5 rounded text-[10px] border border-[#2a3448] text-[#94a3b8]">
                      CLOSED CANDLES ONLY
                    </span>
                  )}
                </div>
                <div className="mt-1.5 flex items-center gap-2.5">
                  {signal.action === 'BUY' && <TrendingUp className="w-6 h-6 text-emerald-400" />}
                  {signal.action === 'SELL' && <TrendingDown className="w-6 h-6 text-red-400" />}
                  {signal.action === 'WAIT' && <Minus className="w-6 h-6 text-amber-300" />}
                  <span
                    className={`text-2xl font-mono font-bold tracking-tight ${
                      signal.action === 'BUY'
                        ? 'text-emerald-400'
                        : signal.action === 'SELL'
                          ? 'text-red-400'
                          : 'text-amber-300'
                    }`}
                  >
                    {signal.action === 'BUY'
                      ? lc?.entryTriggered
                        ? 'ACTIVE LONG'
                        : 'PENDING LONG'
                      : signal.action === 'SELL'
                        ? lc?.entryTriggered
                          ? 'ACTIVE SHORT'
                          : 'PENDING SHORT'
                        : signal.signalState === 'WAITING_FOR_PULLBACK'
                          ? 'WAITING FOR PULLBACK'
                          : 'WAIT / NO TRADE'}
                  </span>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {isActionable && (
                  <>
                    <button
                      onClick={onViewOnChart}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600/20 border border-sky-500/40 px-3 py-2 text-xs font-semibold text-sky-300 hover:bg-sky-600/30 transition whitespace-nowrap"
                    >
                      <CandlestickChart className="w-3.5 h-3.5" />
                      View on Chart
                    </button>
                    <button
                      onClick={onTogglePositionBox}
                      className="inline-flex items-center gap-1 rounded-lg border border-[#2a3448] bg-[#141923] px-2.5 py-2 text-xs font-medium text-[#cbd5e1] hover:bg-[#1c2434] transition whitespace-nowrap"
                      title={showPositionBox ? 'Hide box on chart' : 'Show box on chart'}
                    >
                      {showPositionBox ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                    </button>
                  </>
                )}
                <button
                  onClick={() => void handleSave()}
                  disabled={saving}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#2a3448] bg-[#141923] px-3 py-2 text-xs font-medium text-[#e6eaf2] hover:bg-[#1c2434] transition whitespace-nowrap"
                >
                  <Bookmark className="w-3.5 h-3.5" />
                  {isSignedIn ? (saving ? 'Saving…' : 'Save') : 'Sign In'}
                </button>
              </div>
            </div>

            {saveMessage && <div className="text-xs text-emerald-400">{saveMessage}</div>}

            {/* Exact 5 Trade Levels + Per-Target R:R */}
            {signal.action === 'WAIT' ? (
              <div className="rounded-lg border border-amber-500/25 bg-[#080a0f] p-4 space-y-2.5">
                <div className="text-xs font-semibold text-amber-300">
                  {signal.signalState === 'WAITING_FOR_PULLBACK'
                    ? 'Anti-Chase Protection Active — WAITING FOR PULLBACK'
                    : 'No Position Box Drawn — WAIT / NO TRADE'}
                </div>
                <p className="text-xs text-[#cbd5e1] leading-relaxed">
                  {signal.waitReason || signal.rationale}
                </p>
                {signal.antiChase && signal.antiChase.waitingZoneLow !== undefined && signal.antiChase.waitingZoneHigh !== undefined && (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1 font-mono text-[11px]">
                    <div className="rounded bg-[#0e1118] border border-amber-500/25 p-2">
                      <div className="text-[10px] font-sans text-amber-300/90">Waiting Zone</div>
                      <div className="text-[#e6eaf2] mt-0.5">
                        {formatInstrumentPrice(signal.antiChase.waitingZoneLow, symbol)} – {formatInstrumentPrice(signal.antiChase.waitingZoneHigh, symbol)}
                      </div>
                      <div className="text-[10px] font-sans text-[#8b95a7] truncate">
                        {signal.antiChase.waitingZoneLabel}
                      </div>
                    </div>
                    <div className="rounded bg-[#0e1118] border border-[#1e2533] p-2">
                      <div className="text-[10px] font-sans text-[#8b95a7]">Distance / ATR</div>
                      <div className="text-[#e6eaf2] mt-0.5">{signal.antiChase.distanceInAtr.toFixed(2)}× ATR</div>
                      <div className="text-[10px] font-sans text-[#8b95a7]">
                        Max {signal.antiChase.maxAllowedAtr}× ATR
                      </div>
                    </div>
                    <div className="rounded bg-[#0e1118] border border-[#1e2533] p-2">
                      <div className="text-[10px] font-sans text-[#8b95a7]">Displacement</div>
                      <div className="text-[#e6eaf2] mt-0.5">{signal.antiChase.displacementInAtr.toFixed(2)}× ATR</div>
                      <div className="text-[10px] font-sans text-[#8b95a7]">
                        Candle body {signal.antiChase.lastCandleBodyInAtr.toFixed(2)}× ATR
                      </div>
                    </div>
                  </div>
                )}
                <p className="text-[11px] text-[#8b95a7]">
                  Artificial Entry, Stop Loss, and Take Profit levels are intentionally withheld until a valid retracement and confirmation occur.
                </p>
              </div>
            ) : (
              <>
                {signal.entryZone && (
                  <div className="rounded-lg border border-[#1e2533] bg-[#080a0f] px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <div className="text-[#cbd5e1]">
                      <span className="text-amber-300 font-medium">{signal.entryZone.label}:</span>{' '}
                      <span className="font-mono">
                        {formatInstrumentPrice(signal.entryZone.low, symbol)} – {formatInstrumentPrice(signal.entryZone.high, symbol)}
                      </span>
                    </div>
                    <span className="text-[10px] font-mono text-[#8b95a7] uppercase">
                      Confirm: {(signal.confirmationMethod || 'candle-close').replace('-', ' ')}
                    </span>
                  </div>
                )}
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 font-mono tabular-nums">
                  <div className={`rounded-lg bg-[#080a0f] border p-3 ${lc?.entryTriggered ? 'border-sky-500/45' : 'border-amber-500/40'}`}>
                    <div className={`text-[11px] font-sans ${lc?.entryTriggered ? 'text-sky-300' : 'text-amber-300'}`}>
                      {lc?.entryTriggered ? '1. ACTUAL ENTRY' : '1. PLANNED ENTRY'}
                    </div>
                    <div className="mt-1 text-base font-semibold text-[#e6eaf2]">
                      {formatInstrumentPrice(
                        lc?.entryTriggered && lc.actualEntryPrice ? lc.actualEntryPrice : signal.entryPrice,
                        symbol
                      )}
                    </div>
                    <div className="text-[10px] text-[#8b95a7] mt-0.5">
                      {lc?.entryTriggered
                        ? `Triggered (plan ${formatInstrumentPrice(signal.entryPrice, symbol)})`
                        : 'Pending confirmation'}
                    </div>
                  </div>
                  <div className="rounded-lg bg-[#080a0f] border border-red-500/35 p-3">
                    <div className="text-[11px] text-red-400 font-sans">2. STOP LOSS</div>
                    <div className="mt-1 text-base font-semibold text-red-400">
                      {formatInstrumentPrice(signal.stopLoss, symbol)}
                    </div>
                    <div className="text-[10px] text-[#8b95a7] mt-0.5 truncate" title={signal.slAnchorLabel}>
                      {lc?.slHit
                        ? 'STOP HIT'
                        : lc?.invalidatedBeforeEntry
                          ? 'Invalidated pre-entry (not SL hit)'
                          : signal.slAnchorLabel || 'Invalidation buffer'}
                    </div>
                  </div>
                  <div className="rounded-lg bg-[#080a0f] border border-emerald-500/25 p-3">
                    <div className="text-[11px] text-emerald-300 font-sans">3. TAKE PROFIT 1</div>
                    <div className="mt-1 text-base font-semibold text-emerald-400">
                      {formatInstrumentPrice(signal.tp1, symbol)}
                    </div>
                    <div className="text-[10px] text-[#8b95a7] mt-0.5 truncate" title={signal.tpBasis?.tp1}>
                      R:R 1:{signal.rr1 ?? '—'}{lc?.tp1Hit ? ' · HIT' : ''}
                    </div>
                  </div>
                  <div className="rounded-lg bg-[#080a0f] border border-emerald-500/35 p-3">
                    <div className="text-[11px] text-emerald-300 font-sans">4. TAKE PROFIT 2</div>
                    <div className="mt-1 text-base font-semibold text-emerald-400">
                      {formatInstrumentPrice(signal.tp2, symbol)}
                    </div>
                    <div className="text-[10px] text-[#8b95a7] mt-0.5 truncate" title={signal.tpBasis?.tp2}>
                      R:R 1:{signal.rr2 ?? signal.riskReward}{lc?.tp2Hit ? ' · HIT' : ''}
                    </div>
                  </div>
                  <div className="rounded-lg bg-[#080a0f] border border-emerald-400/50 p-3">
                    <div className="text-[11px] text-emerald-200 font-sans">5. TAKE PROFIT 3</div>
                    <div className="mt-1 text-base font-semibold text-emerald-300">
                      {formatInstrumentPrice(signal.tp3, symbol)}
                    </div>
                    <div className="text-[10px] text-[#8b95a7] mt-0.5 truncate" title={signal.tpBasis?.tp3}>
                      R:R 1:{signal.rr3 ?? '—'}{lc?.tp3Hit ? ' · HIT' : ''}
                    </div>
                  </div>
                  <div className="rounded-lg bg-[#080a0f] border border-[#1a2130] p-3 flex flex-col justify-between">
                    <div className="text-[11px] text-[#8b95a7] font-sans flex items-center gap-1">
                      <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
                      Validation
                    </div>
                    <div className="mt-1 text-xs font-semibold text-emerald-400">
                      {signal.validation?.valid !== false ? 'STRICT ORDER OK' : 'INVALID'}
                    </div>
                    <div className="text-[10px] text-[#8b95a7] mt-0.5">
                      {signal.action === 'BUY' ? 'SL < E < TP1..3' : 'TP3..1 < E < SL'}
                    </div>
                  </div>
                </div>

                {/* Signal Quality & Transparency Summary */}
                <div className="rounded-lg bg-[#080a0f] border border-[#1a2130] p-3 space-y-2.5 text-[11px]">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-[#e6eaf2]">
                        {signal.strategyName || `${formatTimeframeLabel(signal.timeframe)} Strategy`}
                      </span>
                      {signal.strategyVersion && (
                        <span className="font-mono text-[10px] text-[#8b95a7]">v{signal.strategyVersion}</span>
                      )}
                      {signal.strategyBacktest?.verified ? (
                        <span className="px-1.5 py-0.5 rounded text-[10px] font-mono border border-emerald-500/35 bg-emerald-500/10 text-emerald-300">
                          OOS VERIFIED
                        </span>
                      ) : (
                        <span className="px-1.5 py-0.5 rounded text-[10px] font-mono border border-amber-500/35 bg-amber-500/10 text-amber-300">
                          UNTESTED BASELINE
                        </span>
                      )}
                    </div>
                    {typeof signal.confidenceScore === 'number' && (
                      <span className="font-mono text-[10px] text-sky-300">
                        Confidence: {signal.confidenceScore}% ({signal.confidenceLabel || 'LOW'})
                      </span>
                    )}
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 font-mono text-[10px]">
                    <div className="rounded bg-[#0e1118] border border-[#1e2533] p-1.5">
                      <div className="text-[#8b95a7] font-sans">Market Regime</div>
                      <div className="text-[#e6eaf2] mt-0.5 truncate">{signal.marketRegime || 'analyzing'}</div>
                    </div>
                    <div className="rounded bg-[#0e1118] border border-[#1e2533] p-1.5">
                      <div className="text-[#8b95a7] font-sans">Backtest Win Rate</div>
                      <div className="text-[#e6eaf2] mt-0.5">
                        {signal.strategyBacktest?.verified
                          ? `${signal.strategyBacktest.winRate.toFixed(1)}%`
                          : 'Untested'}
                      </div>
                    </div>
                    <div className="rounded bg-[#0e1118] border border-[#1e2533] p-1.5">
                      <div className="text-[#8b95a7] font-sans">Trades Tested</div>
                      <div className="text-[#e6eaf2] mt-0.5">
                        {signal.strategyBacktest
                          ? `${signal.strategyBacktest.totalTradesTested} (OOS ${signal.strategyBacktest.oosTrades})`
                          : '0'}
                      </div>
                    </div>
                    <div className="rounded bg-[#0e1118] border border-[#1e2533] p-1.5">
                      <div className="text-[#8b95a7] font-sans">MTF Context</div>
                      <div className="text-[#e6eaf2] mt-0.5 truncate">
                        {signal.mtfContexts && signal.mtfContexts.length > 0
                          ? signal.mtfContexts.map((c) => `${c.higherTimeframe?.toUpperCase()}:${c.trend.slice(0, 4)}`).join(' · ')
                          : 'LTF only'}
                      </div>
                    </div>
                  </div>

                  {((signal.supportingReasons && signal.supportingReasons.length > 0) ||
                    (signal.invalidationReasons && signal.invalidationReasons.length > 0)) && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-0.5 text-[10px]">
                      {signal.supportingReasons && signal.supportingReasons.length > 0 && (
                        <div className="space-y-1">
                          <div className="text-emerald-300 font-semibold">Supporting Factors</div>
                          <ul className="text-[#94a3b8] space-y-0.5">
                            {signal.supportingReasons.slice(0, 4).map((r, i) => (
                              <li key={i}>• {r}</li>
                            ))}
                          </ul>
                        </div>
                      )}
                      {signal.invalidationReasons && signal.invalidationReasons.length > 0 && (
                        <div className="space-y-1">
                          <div className="text-red-300 font-semibold">Invalidation Risks</div>
                          <ul className="text-[#94a3b8] space-y-0.5">
                            {signal.invalidationReasons.slice(0, 3).map((r, i) => (
                              <li key={i}>• {r}</li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* Independent Target Hit Lifecycle Strip */}
                {lc && (
                  <div className="rounded-lg bg-[#080a0f] border border-[#1a2130] p-3 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                      <span className="font-medium text-[#cbd5e1]">Independent Lifecycle Tracking</span>
                      <span className="font-mono text-[#8b95a7]">
                        Last price: {formatInstrumentPrice(lc.lastCheckedPrice, symbol)}
                      </span>
                    </div>
                    <div className="grid grid-cols-5 gap-1.5 text-[10px] font-mono text-center">
                      {(
                        [
                          ['ENTRY', lc.entryTriggered, 'text-sky-300 border-sky-500/40 bg-sky-500/10'],
                          ['TP1', lc.tp1Hit, 'text-emerald-300 border-emerald-500/40 bg-emerald-500/10'],
                          ['TP2', lc.tp2Hit, 'text-emerald-300 border-emerald-500/40 bg-emerald-500/10'],
                          ['TP3', lc.tp3Hit, 'text-emerald-200 border-emerald-400/50 bg-emerald-500/15'],
                          ['SL', lc.slHit, 'text-red-300 border-red-500/40 bg-red-500/10'],
                        ] as const
                      ).map(([label, hit, hitCls]) => (
                        <div
                          key={label}
                          className={`py-1.5 rounded border ${
                            hit ? hitCls : 'border-[#1e2533] text-[#64748b] bg-[#0e1118]'
                          }`}
                        >
                          {label} {hit ? '✓' : '·'}
                        </div>
                      ))}
                    </div>
                    {lc.statusNote && <div className="text-[11px] text-[#8b95a7]">{lc.statusNote}</div>}
                  </div>
                )}
              </>
            )}

            {/* MTF & Liquidity Sweep Summary */}
            {(signal.mtf || (signal.liquiditySweeps && signal.liquiditySweeps.length > 0)) && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-[#1e2533] text-xs">
                {signal.mtf && (
                  <div className="rounded-lg bg-[#080a0f] border border-[#1a2130] p-3">
                    <div className="text-[11px] text-[#8b95a7]">
                      MTF Context {signal.mtf.higherTimeframe ? `(${signal.mtf.higherTimeframe.toUpperCase()})` : ''}
                    </div>
                    <div className="mt-1 font-mono font-semibold text-[#e6eaf2] capitalize">
                      {signal.mtf.trend}
                    </div>
                    <div className="text-[11px] text-[#8b95a7] mt-0.5">{signal.mtf.note}</div>
                  </div>
                )}
                {signal.liquiditySweeps && signal.liquiditySweeps.length > 0 && (
                  <div className="rounded-lg bg-[#080a0f] border border-[#1a2130] p-3">
                    <div className="text-[11px] text-[#8b95a7]">Latest Liquidity Sweep</div>
                    {(() => {
                      const latest = signal.liquiditySweeps[signal.liquiditySweeps.length - 1];
                      return (
                        <>
                          <div
                            className={`mt-1 font-mono font-semibold ${
                              latest.direction === 'bullish' ? 'text-emerald-400' : 'text-red-400'
                            }`}
                          >
                            {latest.label} @ {formatInstrumentPrice(latest.sweptPrice, symbol)}
                          </div>
                          <div className="text-[11px] text-[#8b95a7] mt-0.5">
                            Wick rejected back to {formatInstrumentPrice(latest.closePrice, symbol)}
                          </div>
                        </>
                      );
                    })()}
                  </div>
                )}
              </div>
            )}

            <div className="space-y-1.5 border-t border-[#1e2533] pt-4">
              <div className="text-xs font-medium text-[#8b95a7]">Analysis Explanation</div>
              <p className="text-sm text-[#cbd5e1] leading-relaxed">{signal.aiSummary || signal.rationale}</p>
            </div>
          </div>

          {/* Confirmation Checklist */}
          <div className="lg:col-span-5 rounded-xl border border-[#1e2533] bg-[#0e1118] p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-[#e6eaf2]">Confirmation Checklist</h3>
              <span className="text-xs font-mono tabular-nums text-[#8b95a7]">
                {signal.bullishConfluences} Bull · {signal.bearishConfluences} Bear / {signal.totalChecks}
              </span>
            </div>
            <div className="divide-y divide-[#141923]">
              {signal.checklist.map((item) => (
                <div key={item.id} className="py-2.5 flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-[#e6eaf2] flex items-center gap-1.5">
                      <Check
                        className={`w-3.5 h-3.5 shrink-0 ${
                          item.status === 'bullish'
                            ? 'text-emerald-400'
                            : item.status === 'bearish'
                              ? 'text-red-400'
                              : 'text-[#64748b]'
                        }`}
                      />
                      <span>{item.label}</span>
                    </div>
                    <div className="text-[11px] text-[#8b95a7] mt-0.5 pl-5 font-mono">{item.detail}</div>
                  </div>
                  <span
                    className={`text-[11px] font-mono uppercase shrink-0 ${
                      item.status === 'bullish'
                        ? 'text-emerald-400'
                        : item.status === 'bearish'
                          ? 'text-red-400'
                          : 'text-[#8b95a7]'
                    }`}
                  >
                    {item.status}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      ) : null}

      {/* Developer Signal Engine Diagnostics Panel */}
      <SignalDiagnosticsPanel
        diagnostics={signal?.diagnostics ?? diagnostics}
        timeframe={timeframe}
        timeZone={timeZone}
      />

      {/* Separated Signal Storage: Active / Pending / Completed / Historical */}
      {signalHistory.length > 0 && (
        <div className="rounded-xl border border-[#1e2533] bg-[#0e1118] overflow-hidden">
          <div className="px-5 py-3.5 border-b border-[#1e2533] flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-[#e6eaf2]">Signal History & Lifecycle</h3>
            <div className="flex flex-wrap items-center gap-1 text-[10px] font-mono">
              {(
                [
                  ['all', `ALL (${signalHistory.length})`],
                  ['active', `ACTIVE (${signalBuckets ? Object.keys(signalBuckets.active).length : 0})`],
                  ['pending', `PENDING (${signalBuckets ? Object.keys(signalBuckets.pending).length : 0})`],
                  ['completed', `DONE (${signalBuckets ? signalBuckets.completed.length : 0})`],
                  ['historical', `HIST (${signalBuckets ? signalBuckets.historical.length : 0})`],
                ] as const
              ).map(([tabId, label]) => (
                <button
                  key={tabId}
                  type="button"
                  onClick={() => setHistoryTab(tabId)}
                  className={`px-2 py-1 rounded border transition ${
                    historyTab === tabId
                      ? 'border-emerald-500/45 bg-emerald-500/15 text-emerald-300'
                      : 'border-[#1e2533] bg-[#080a0f] text-[#8b95a7] hover:text-[#e6eaf2]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="text-[#8b95a7] border-b border-[#1e2533] bg-[#0a0d14]">
                <tr>
                  <th className="text-left px-4 py-2.5 font-medium">Pair / TF</th>
                  <th className="text-left px-4 py-2.5 font-medium">Bucket</th>
                  <th className="text-left px-4 py-2.5 font-medium">Signal</th>
                  <th className="text-left px-4 py-2.5 font-medium">Status</th>
                  <th className="text-right px-4 py-2.5 font-medium">Entry</th>
                  <th className="text-right px-4 py-2.5 font-medium">SL</th>
                  <th className="text-right px-4 py-2.5 font-medium">TP1 / TP2 / TP3</th>
                  <th className="text-left px-4 py-2.5 font-medium">Generated</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#141923] font-mono tabular-nums">
                {bucketedSignals.slice(0, 15).map((h) => {
                  const sym = h.symbol || symbol;
                  const bucketLabel = h.signalBucket || (h.action === 'WAIT' ? 'HISTORICAL' : 'PENDING_ENTRY');
                  return (
                    <tr key={h.id || `${sym}-${h.generatedAt}`} className="hover:bg-[#121722]">
                      <td className="px-4 py-2.5 text-[#e6eaf2] whitespace-nowrap">
                        {h.displaySymbol || MARKET_MAP.get(sym)?.displaySymbol || sym} · {formatTimeframeLabel(h.timeframe)}
                      </td>
                      <td className="px-4 py-2.5 whitespace-nowrap">
                        <span className="px-1.5 py-0.5 rounded text-[10px] border border-[#2a3448] text-[#94a3b8]">
                          {bucketLabel}
                        </span>
                      </td>
                      <td
                        className={`px-4 py-2.5 font-semibold whitespace-nowrap ${
                          h.action === 'BUY'
                            ? 'text-emerald-400'
                            : h.action === 'SELL'
                              ? 'text-red-400'
                              : 'text-amber-300'
                        }`}
                      >
                        {h.action === 'BUY' ? 'LONG' : h.action === 'SELL' ? 'SHORT' : h.signalState === 'WAITING_FOR_PULLBACK' ? 'PULLBACK' : 'WAIT'}
                      </td>
                      <td className="px-4 py-2.5 whitespace-nowrap">
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] border ${
                            h.action === 'WAIT'
                              ? 'border-[#2a3448] text-[#8b95a7]'
                              : lifecycleBadgeClass(h.lifecycle?.status)
                          }`}
                        >
                          {h.action === 'WAIT' ? 'NO TRADE' : formatLifecycleLabel(h.lifecycle?.status)}
                        </span>
                      </td>
                      <td className="px-4 py-2.5 text-right text-[#e6eaf2]">
                        {h.entryPrice > 0 ? formatInstrumentPrice(h.entryPrice, sym) : '—'}
                      </td>
                      <td className="px-4 py-2.5 text-right text-red-400">
                        {h.stopLoss > 0 ? formatInstrumentPrice(h.stopLoss, sym) : '—'}
                      </td>
                      <td className="px-4 py-2.5 text-right text-emerald-400 whitespace-nowrap">
                        {h.tp1 > 0
                          ? `${formatInstrumentPrice(h.tp1, sym)} / ${formatInstrumentPrice(h.tp2, sym)} / ${formatInstrumentPrice(h.tp3, sym)}`
                          : '—'}
                      </td>
                      <td className="px-4 py-2.5 text-[#8b95a7] whitespace-nowrap">
                        {formatDateTime(h.generatedAt, timeZone)}
                      </td>
                    </tr>
                  );
                })}
                {bucketedSignals.length === 0 && (
                  <tr>
                    <td colSpan={8} className="px-4 py-5 text-center text-[#8b95a7] font-sans">
                      No signals in this bucket.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Saved signal snapshots (Firestore) */}
      <div className="rounded-xl border border-[#1e2533] bg-[#0e1118] overflow-hidden">
        <div className="px-5 py-3.5 border-b border-[#1e2533] flex items-center justify-between">
          <h3 className="text-sm font-semibold text-[#e6eaf2]">Cloud Saved Snapshots</h3>
          <span className="text-xs text-[#8b95a7] font-mono tabular-nums">{savedSignals.length} saved</span>
        </div>
        {savedSignals.length === 0 ? (
          <div className="p-6 text-center text-xs text-[#8b95a7]">
            {isSignedIn
              ? 'No saved snapshots yet. Click "Save" after running an analysis to archive it across devices.'
              : 'Sign in with Google to save and sync signal snapshots across devices.'}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="text-[#8b95a7] border-b border-[#1e2533] bg-[#0a0d14]">
                <tr>
                  <th className="text-left px-4 py-2.5 font-medium">Pair / TF</th>
                  <th className="text-left px-4 py-2.5 font-medium">Signal</th>
                  <th className="text-right px-4 py-2.5 font-medium">Entry</th>
                  <th className="text-right px-4 py-2.5 font-medium">Stop Loss</th>
                  <th className="text-right px-4 py-2.5 font-medium">TP2</th>
                  <th className="text-right px-4 py-2.5 font-medium">R:R</th>
                  <th className="text-left px-4 py-2.5 font-medium">Timestamp</th>
                  <th className="px-3 py-2.5" />
                </tr>
              </thead>
              <tbody className="divide-y divide-[#141923] font-mono tabular-nums">
                {savedSignals.map((s) => (
                  <tr key={s.id} className="hover:bg-[#121722]">
                    <td className="px-4 py-2.5 text-[#e6eaf2] whitespace-nowrap">
                      {MARKET_MAP.get(s.symbol)?.displaySymbol || s.symbol} · {formatTimeframeLabel(s.timeframe)}
                    </td>
                    <td
                      className={`px-4 py-2.5 font-semibold whitespace-nowrap ${
                        s.action === 'BUY'
                          ? 'text-emerald-400'
                          : s.action === 'SELL'
                            ? 'text-red-400'
                            : 'text-amber-300'
                      }`}
                    >
                      {s.action}
                    </td>
                    <td className="px-4 py-2.5 text-right text-[#e6eaf2]">
                      {s.entryPrice > 0 ? formatInstrumentPrice(s.entryPrice, s.symbol) : '—'}
                    </td>
                    <td className="px-4 py-2.5 text-right text-red-400">
                      {s.stopLoss > 0 ? formatInstrumentPrice(s.stopLoss, s.symbol) : '—'}
                    </td>
                    <td className="px-4 py-2.5 text-right text-emerald-400">
                      {s.tp2 > 0 ? formatInstrumentPrice(s.tp2, s.symbol) : '—'}
                    </td>
                    <td className="px-4 py-2.5 text-right text-[#cbd5e1]">
                      {s.riskReward > 0 ? `1:${s.riskReward}` : '—'}
                    </td>
                    <td className="px-4 py-2.5 text-[#8b95a7] whitespace-nowrap">
                      {formatDateTime(s.createdAtMs, timeZone)}
                    </td>
                    <td className="px-3 py-2.5 text-right">
                      <button
                        onClick={() => void onDeleteSavedSignal(s.id)}
                        className="p-1 text-[#64748b] hover:text-red-400 transition"
                        title="Delete snapshot"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
