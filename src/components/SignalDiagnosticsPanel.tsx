import React, { useState } from 'react';
import { ChevronDown, ChevronUp, Terminal } from 'lucide-react';
import type { SignalDiagnostics, Timeframe } from '../types/trading';
import { formatDateTime, formatTimeframeLabel } from '../lib/formatters';

interface SignalDiagnosticsPanelProps {
  diagnostics: SignalDiagnostics | null;
  timeframe: Timeframe;
  timeZone: string;
}

export const SignalDiagnosticsPanel: React.FC<SignalDiagnosticsPanelProps> = ({
  diagnostics,
  timeframe,
  timeZone,
}) => {
  const [open, setOpen] = useState(true);

  const decisionColor =
    diagnostics?.finalDecision === 'BUY'
      ? 'text-emerald-400 border-emerald-500/40 bg-emerald-500/10'
      : diagnostics?.finalDecision === 'SELL'
        ? 'text-red-400 border-red-500/40 bg-red-500/10'
        : diagnostics?.finalDecision === 'WAITING_FOR_PULLBACK'
          ? 'text-amber-300 border-amber-500/40 bg-amber-500/10'
          : 'text-slate-300 border-slate-500/40 bg-slate-500/10';

  return (
    <div className="rounded-xl border border-[#1e2533] bg-[#0e1118] overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="w-full px-5 py-3 flex items-center justify-between gap-3 text-left hover:bg-[#121722] transition"
      >
        <div className="flex items-center gap-2">
          <Terminal className="w-4 h-4 text-sky-400 shrink-0" />
          <span className="text-xs font-semibold text-[#e6eaf2]">
            Signal Engine Diagnostics ({formatTimeframeLabel(diagnostics?.timeframe || timeframe)})
          </span>
          {diagnostics && (
            <span className={`px-1.5 py-0.5 rounded text-[10px] font-mono border ${decisionColor}`}>
              {diagnostics.finalDecision}
            </span>
          )}
        </div>
        <div className="flex items-center gap-2 text-[11px] text-[#8b95a7] font-mono">
          {diagnostics && (
            <span className="hidden sm:inline">
              Bull {diagnostics.bullishScore} / Bear {diagnostics.bearishScore} · {diagnostics.dataFreshness}
            </span>
          )}
          {open ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
        </div>
      </button>

      {open && (
        <div className="px-5 pb-4 pt-2 border-t border-[#1e2533] space-y-3 text-xs">
          {!diagnostics ? (
            <p className="text-[#8b95a7] text-xs py-2">
              No diagnostic trace captured yet. Click <strong className="text-[#e6eaf2]">RUN AI ANALYSIS</strong> to inspect candle timestamps, indicator health, weighted scores, and exact rejection reasons for {formatTimeframeLabel(timeframe)}.
            </p>
          ) : (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5 font-mono text-[11px]">
                <div className="rounded-lg bg-[#080a0f] border border-[#1a2130] p-2.5">
                  <div className="text-[10px] font-sans text-[#8b95a7]">Timeframe</div>
                  <div className="text-[#e6eaf2] mt-0.5 font-semibold">
                    {formatTimeframeLabel(diagnostics.timeframe)}
                  </div>
                  <div className="text-[10px] text-[#64748b] mt-0.5 truncate">
                    {diagnostics.scoringMode}
                  </div>
                </div>

                <div className="rounded-lg bg-[#080a0f] border border-[#1a2130] p-2.5">
                  <div className="text-[10px] font-sans text-[#8b95a7]">Latest Candle</div>
                  <div className="text-[#e6eaf2] mt-0.5 truncate">
                    {diagnostics.latestCandleTime > 0
                      ? formatDateTime(diagnostics.latestCandleTime * 1000, timeZone)
                      : '—'}
                  </div>
                  <div className="text-[10px] text-[#64748b] mt-0.5">
                    {diagnostics.formingCandleExcluded ? 'Forming excluded' : 'Closed bar'}
                  </div>
                </div>

                <div className="rounded-lg bg-[#080a0f] border border-[#1a2130] p-2.5">
                  <div className="text-[10px] font-sans text-[#8b95a7]">API Freshness</div>
                  <div
                    className={`mt-0.5 font-semibold ${
                      diagnostics.dataFreshness === 'LIVE'
                        ? 'text-emerald-400'
                        : diagnostics.dataFreshness === 'DELAYED'
                          ? 'text-amber-300'
                          : 'text-red-400'
                    }`}
                  >
                    {diagnostics.dataFreshness}
                  </div>
                  <div className="text-[10px] text-[#64748b] mt-0.5 truncate">
                    {diagnostics.candlesReceived} bars ({diagnostics.confirmedCandlesCount} closed)
                  </div>
                </div>

                <div className="rounded-lg bg-[#080a0f] border border-[#1a2130] p-2.5">
                  <div className="text-[10px] font-sans text-[#8b95a7]">Indicators</div>
                  <div
                    className={`mt-0.5 font-semibold ${
                      diagnostics.indicatorStatus === 'OK'
                        ? 'text-emerald-400'
                        : diagnostics.indicatorStatus === 'PARTIAL'
                          ? 'text-amber-300'
                          : 'text-red-400'
                    }`}
                  >
                    {diagnostics.indicatorStatus}
                  </div>
                  <div className="text-[10px] text-[#64748b] mt-0.5 truncate">
                    RSI {diagnostics.indicatorDetails.rsi ?? 'n/a'} · ATR {diagnostics.indicatorDetails.atr ?? 'n/a'}
                  </div>
                </div>

                <div className="rounded-lg bg-[#080a0f] border border-[#1a2130] p-2.5">
                  <div className="text-[10px] font-sans text-[#8b95a7]">Entry Validation</div>
                  <div
                    className={`mt-0.5 font-semibold ${
                      diagnostics.entryValidationStatus === 'VALID'
                        ? 'text-emerald-400'
                        : diagnostics.entryValidationStatus === 'WAITING_PULLBACK'
                          ? 'text-amber-300'
                          : diagnostics.entryValidationStatus === 'REJECTED'
                            ? 'text-red-400'
                            : 'text-slate-300'
                    }`}
                  >
                    {diagnostics.entryValidationStatus}
                  </div>
                  <div className="text-[10px] text-[#64748b] mt-0.5">
                    R:R {diagnostics.riskRewardRatio > 0 ? `1:${diagnostics.riskRewardRatio}` : '—'}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 font-mono text-[11px]">
                <div className="rounded-lg bg-[#080a0f] border border-[#1a2130] p-2.5 flex items-center justify-between">
                  <span className="text-[#8b95a7] font-sans">Bullish Score</span>
                  <span className="text-emerald-400 font-semibold">
                    {diagnostics.bullishScore} / {diagnostics.maxPossibleScore}
                  </span>
                </div>
                <div className="rounded-lg bg-[#080a0f] border border-[#1a2130] p-2.5 flex items-center justify-between">
                  <span className="text-[#8b95a7] font-sans">Bearish Score</span>
                  <span className="text-red-400 font-semibold">
                    {diagnostics.bearishScore} / {diagnostics.maxPossibleScore}
                  </span>
                </div>
                <div className="rounded-lg bg-[#080a0f] border border-[#1a2130] p-2.5 flex items-center justify-between">
                  <span className="text-[#8b95a7] font-sans">Threshold / Lead</span>
                  <span className="text-[#e6eaf2]">
                    ≥{diagnostics.minRequiredScore} (lead {diagnostics.netLead}/{diagnostics.minNetLead})
                  </span>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-[#94a3b8]">
                <span>Structure: <strong className="text-[#e6eaf2] capitalize">{diagnostics.structureTrend}</strong> · Regime: <strong className="text-[#e6eaf2]">{diagnostics.marketRegime}</strong></span>
                <span>MTF Context: <strong className="text-[#e6eaf2]">{diagnostics.mtfSummary}</strong></span>
              </div>

              {diagnostics.rejectionReason ? (
                <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-200">
                  <strong className="font-mono uppercase mr-1.5">Rejection / Wait Reason:</strong>
                  {diagnostics.rejectionReason}
                </div>
              ) : (
                <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-[11px] text-emerald-200">
                  <strong className="font-mono uppercase mr-1.5">Final Decision:</strong>
                  Valid {diagnostics.finalDecision} setup passed scoring and risk validation.
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
};
