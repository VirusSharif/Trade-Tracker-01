import React from 'react';
import { AlertCircle, CheckCircle2, Loader2, Sparkles } from 'lucide-react';
import type { AiCommentary, AnalysisResult, ProviderPreference, Timeframe } from '../types/trading';
import { TIMEFRAMES } from '../lib/markets';
import { formatDateTime, formatInstrumentPrice, formatPrice, formatTimeframeLabel } from '../lib/formatters';

interface AnalysisViewProps {
  symbol: string;
  displaySymbol: string;
  timeframe: Timeframe;
  providerPref: ProviderPreference;
  timeZone: string;
  onTimeframeChange: (tf: Timeframe) => void;
  analysis: AnalysisResult | null;
  loading: boolean;
  commentary: AiCommentary | null;
  aiLoading: boolean;
  aiError: string | null;
  onRunAnalysis: () => Promise<void>;
}

export const AnalysisView: React.FC<AnalysisViewProps> = ({
  symbol,
  displaySymbol,
  timeframe,
  timeZone,
  onTimeframeChange,
  analysis,
  loading,
  commentary: activeCommentary,
  aiLoading,
  aiError,
  onRunAnalysis,
}) => {
  const handleGenerateCommentary = () => {
    void onRunAnalysis();
  };

  return (
    <div className="space-y-5">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#1e2533] bg-[#0e1118] p-4">
        <div>
          <h2 className="text-base font-semibold text-[#e6eaf2]">
            {displaySymbol} Technical & SMC Analysis
          </h2>
          <p className="text-xs text-[#8b95a7] mt-0.5">
            Indicators and market structure are calculated deterministically from real OHLCV candles.
            Gemini explains verified values without inventing prices.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-0.5 p-0.5 rounded-lg bg-[#080a0f] overflow-x-auto">
            {TIMEFRAMES.map((tf) => (
              <button
                key={tf.value}
                onClick={() => onTimeframeChange(tf.value)}
                className={`px-2 py-1 text-xs font-mono rounded-md transition whitespace-nowrap ${
                  timeframe === tf.value
                    ? 'bg-[#1c2434] text-emerald-400'
                    : 'text-[#8b95a7] hover:text-white'
                }`}
              >
                {tf.label}
              </button>
            ))}
          </div>

          <button
            onClick={() => handleGenerateCommentary()}
            disabled={aiLoading || !analysis}
            className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50 transition whitespace-nowrap shrink-0"
          >
            {aiLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
            {aiLoading ? 'Analyzing Market…' : 'RUN AI ANALYSIS'}
          </button>
        </div>
      </div>

      {/* Gemini Commentary Panel */}
      {aiError && (
        <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-4 flex items-start gap-3 text-xs text-red-200">
          <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
          <div>{aiError}</div>
        </div>
      )}

      {activeCommentary && (
        <div className="rounded-xl border border-[#1e2533] bg-[#0e1118] p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1e2533] pb-3">
            <h3 className="text-sm font-semibold text-[#e6eaf2]">
              Gemini Summary ({formatTimeframeLabel(timeframe)} · Verified Inputs)
            </h3>
            <span className="text-[11px] font-mono text-[#8b95a7]">
              {activeCommentary.model} · {formatDateTime(activeCommentary.generatedAt, timeZone)}
            </span>
          </div>

          <p className="text-sm text-[#e6eaf2] leading-relaxed">{activeCommentary.executiveSummary}</p>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs leading-relaxed">
            <div className="space-y-1.5">
              <div className="text-[#8b95a7] font-medium">Structure & Indicators</div>
              <p className="text-[#cbd5e1]">{activeCommentary.structureAssessment}</p>
            </div>
            <div className="space-y-1.5">
              <div className="text-[#8b95a7] font-medium">Smart Money Context</div>
              <p className="text-[#cbd5e1]">{activeCommentary.smcBreakdown}</p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2 border-t border-[#1e2533] text-xs">
            <div className="space-y-1.5">
              <div className="text-[#8b95a7] font-medium">Key Risk Warnings</div>
              <ul className="space-y-1 text-[#cbd5e1] list-disc list-inside">
                {activeCommentary.riskWarnings.map((w, idx) => (
                  <li key={idx}>{w}</li>
                ))}
              </ul>
            </div>
            <div className="space-y-2">
              <div>
                <div className="text-[#8b95a7] font-medium">Invalidation</div>
                <p className="text-[#cbd5e1] mt-0.5">{activeCommentary.invalidationCriteria}</p>
              </div>
              <div>
                <div className="text-[#8b95a7] font-medium">Execution Note</div>
                <p className="text-emerald-300 mt-0.5">{activeCommentary.actionNote}</p>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Deterministic 12-Module Grid */}
      {loading && !analysis && (
        <div className="rounded-xl border border-[#1e2533] bg-[#0e1118] p-8 text-center text-sm text-[#8b95a7]">
          Calculating verified indicators from OHLCV history…
        </div>
      )}

      {analysis && (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
            <div className="rounded-xl border border-[#1e2533] bg-[#0e1118] p-4">
              <div className="text-xs text-[#8b95a7]">EMA 20</div>
              <div className="mt-1 font-mono text-base font-semibold tabular-nums text-sky-400">
                {analysis.ema20 !== null ? formatPrice(analysis.ema20, symbol) : '—'}
              </div>
            </div>
            <div className="rounded-xl border border-[#1e2533] bg-[#0e1118] p-4">
              <div className="text-xs text-[#8b95a7]">EMA 50</div>
              <div className="mt-1 font-mono text-base font-semibold tabular-nums text-amber-400">
                {analysis.ema50 !== null ? formatPrice(analysis.ema50, symbol) : '—'}
              </div>
            </div>
            <div className="rounded-xl border border-[#1e2533] bg-[#0e1118] p-4">
              <div className="text-xs text-[#8b95a7]">EMA 200</div>
              <div className="mt-1 font-mono text-base font-semibold tabular-nums text-violet-400">
                {analysis.ema200 !== null ? formatPrice(analysis.ema200, symbol) : '—'}
              </div>
            </div>
            <div className="rounded-xl border border-[#1e2533] bg-[#0e1118] p-4">
              <div className="text-xs text-[#8b95a7]">RSI (14)</div>
              <div className="mt-1 font-mono text-base font-semibold tabular-nums text-[#e6eaf2]">
                {analysis.rsi14 !== null ? analysis.rsi14.toFixed(2) : '—'}
              </div>
              <div className="text-[11px] text-[#8b95a7] capitalize mt-0.5">
                {analysis.rsiState.replace('-', ' ')}
              </div>
            </div>
            <div className="rounded-xl border border-[#1e2533] bg-[#0e1118] p-4">
              <div className="text-xs text-[#8b95a7]">ATR (14)</div>
              <div className="mt-1 font-mono text-base font-semibold tabular-nums text-[#e6eaf2]">
                {analysis.atr14 !== null ? formatPrice(analysis.atr14, symbol) : '—'}
              </div>
            </div>
            <div className="rounded-xl border border-[#1e2533] bg-[#0e1118] p-4">
              <div className="text-xs text-[#8b95a7]">Candles Analyzed</div>
              <div className="mt-1 font-mono text-base font-semibold tabular-nums text-[#e6eaf2]">
                {analysis.candleCount}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Market Structure & Trendlines */}
            <div className="rounded-xl border border-[#1e2533] bg-[#0e1118] p-5 space-y-3">
              <h3 className="text-sm font-semibold text-[#e6eaf2]">Market Structure (BOS / CHoCH) & Liquidity</h3>
              <div className="text-xs text-[#8b95a7] flex flex-wrap gap-x-4 gap-y-1 font-mono">
                <span>
                  Trend: <strong className="text-[#e6eaf2] capitalize">{analysis.marketStructure.trend}</strong>
                </span>
                <span>
                  Zone: <strong className="text-[#e6eaf2] capitalize">{analysis.smc.zone}</strong>
                </span>
                <span>
                  Equilibrium: <strong className="text-[#e6eaf2]">{formatPrice(analysis.smc.equilibrium, symbol)}</strong>
                </span>
              </div>
              <div className="divide-y divide-[#141923] text-xs font-mono">
                {analysis.marketStructure.events.length === 0 ? (
                  <p className="py-3 text-[#8b95a7]">No BOS/CHoCH events detected in loaded candles.</p>
                ) : (
                  analysis.marketStructure.events
                    .slice()
                    .reverse()
                    .slice(0, 5)
                    .map((ev, i) => (
                      <div key={i} className="py-2 flex items-center justify-between tabular-nums">
                        <span className={ev.direction === 'bullish' ? 'text-emerald-400' : 'text-red-400'}>
                          {ev.direction === 'bullish' ? 'Bullish' : 'Bearish'} {ev.type}
                        </span>
                        <span className="text-[#e6eaf2]">{formatInstrumentPrice(ev.price, symbol)}</span>
                        <span className="text-[#8b95a7]">{formatDateTime(ev.time * 1000, timeZone)}</span>
                      </div>
                    ))
                )}
              </div>
              <div className="pt-2 border-t border-[#1e2533] grid grid-cols-2 gap-3 text-xs font-mono tabular-nums">
                <div>
                  <div className="text-[#8b95a7] mb-1">Buy-Side Liquidity (BSL)</div>
                  {analysis.smc.buySideLiquidity.length === 0 ? (
                    <span className="text-[#64748b]">None above spot</span>
                  ) : (
                    analysis.smc.buySideLiquidity.map((l, i) => (
                      <div key={i} className="text-amber-300">
                        {formatInstrumentPrice(l.price, symbol)} ({l.touches}x)
                      </div>
                    ))
                  )}
                </div>
                <div>
                  <div className="text-[#8b95a7] mb-1">Sell-Side Liquidity (SSL)</div>
                  {analysis.smc.sellSideLiquidity.length === 0 ? (
                    <span className="text-[#64748b]">None below spot</span>
                  ) : (
                    analysis.smc.sellSideLiquidity.map((l, i) => (
                      <div key={i} className="text-sky-300">
                        {formatInstrumentPrice(l.price, symbol)} ({l.touches}x)
                      </div>
                    ))
                  )}
                </div>
              </div>
              {analysis.smc.liquiditySweeps && analysis.smc.liquiditySweeps.length > 0 && (
                <div className="pt-2 border-t border-[#1e2533] text-xs font-mono space-y-1">
                  <div className="text-[#8b95a7] font-sans font-medium">Recent Liquidity Sweeps</div>
                  {analysis.smc.liquiditySweeps
                    .slice(-3)
                    .reverse()
                    .map((sw) => (
                      <div key={sw.id} className="flex items-center justify-between tabular-nums">
                        <span className={sw.direction === 'bullish' ? 'text-emerald-400' : 'text-red-400'}>
                          {sw.label} ({sw.direction})
                        </span>
                        <span className="text-[#e6eaf2]">{formatInstrumentPrice(sw.sweptPrice, symbol)}</span>
                        <span className="text-[#8b95a7]">{formatDateTime(sw.time * 1000, timeZone)}</span>
                      </div>
                    ))}
                </div>
              )}
            </div>

            {/* Support / Resistance & Trend Lines */}
            <div className="rounded-xl border border-[#1e2533] bg-[#0e1118] p-5 space-y-3">
              <h3 className="text-sm font-semibold text-[#e6eaf2]">Support, Resistance & Trend Lines</h3>
              <div className="grid grid-cols-2 gap-4 text-xs font-mono tabular-nums">
                <div className="space-y-1.5">
                  <div className="text-[#8b95a7] font-sans font-medium">Resistances</div>
                  {analysis.levels.resistances.length === 0 ? (
                    <div className="text-[#64748b]">None detected</div>
                  ) : (
                    analysis.levels.resistances.map((r, i) => (
                      <div key={i} className="flex justify-between py-1 border-b border-[#141923]">
                        <span className="text-red-400">R{i + 1}</span>
                        <span className="text-[#e6eaf2]">{formatInstrumentPrice(r.price, symbol)}</span>
                        <span className="text-[#8b95a7]">{r.touches}t</span>
                      </div>
                    ))
                  )}
                </div>
                <div className="space-y-1.5">
                  <div className="text-[#8b95a7] font-sans font-medium">Supports</div>
                  {analysis.levels.supports.length === 0 ? (
                    <div className="text-[#64748b]">None detected</div>
                  ) : (
                    analysis.levels.supports.map((s, i) => (
                      <div key={i} className="flex justify-between py-1 border-b border-[#141923]">
                        <span className="text-emerald-400">S{i + 1}</span>
                        <span className="text-[#e6eaf2]">{formatInstrumentPrice(s.price, symbol)}</span>
                        <span className="text-[#8b95a7]">{s.touches}t</span>
                      </div>
                    ))
                  )}
                </div>
              </div>
              <div className="pt-2 border-t border-[#1e2533] text-xs space-y-1">
                <div className="text-[#8b95a7] font-medium">Detected Swing Trend Lines</div>
                {analysis.trendLines.length === 0 ? (
                  <p className="text-[#64748b]">No clean multi-pivot trend line in current window.</p>
                ) : (
                  analysis.trendLines.map((tl, i) => (
                    <div key={i} className="font-mono tabular-nums text-[#cbd5e1]">
                      <span className={tl.direction === 'ascending' ? 'text-emerald-400' : 'text-red-400'}>
                        {tl.direction === 'ascending' ? 'Ascending' : 'Descending'}
                      </span>{' '}
                      {formatInstrumentPrice(tl.startPrice, symbol)} → {formatInstrumentPrice(tl.endPrice, symbol)}
                    </div>
                  ))
                )}
              </div>
            </div>

            {/* FVG & IFVG */}
            <div className="rounded-xl border border-[#1e2533] bg-[#0e1118] p-5 space-y-3">
              <h3 className="text-sm font-semibold text-[#e6eaf2]">Fair Value Gaps (FVG) & Inverted FVGs (IFVG)</h3>
              <div className="space-y-2 text-xs font-mono tabular-nums">
                {analysis.smc.activeBullishFvgs.length === 0 &&
                analysis.smc.activeBearishFvgs.length === 0 &&
                analysis.smc.ifvgs.length === 0 ? (
                  <p className="text-[#8b95a7] font-sans">No active unfilled FVG or IFVG zones.</p>
                ) : (
                  <>
                    {[...analysis.smc.activeBullishFvgs, ...analysis.smc.activeBearishFvgs].map((z) => (
                      <div key={z.id} className="flex items-center justify-between py-1.5 border-b border-[#141923]">
                        <span className={z.direction === 'bullish' ? 'text-emerald-400' : 'text-red-400'}>
                          {z.direction === 'bullish' ? 'Bullish FVG' : 'Bearish FVG'}
                        </span>
                        <span className="text-[#e6eaf2]">
                          {formatInstrumentPrice(z.bottom, symbol)} – {formatInstrumentPrice(z.top, symbol)}
                        </span>
                        <span className="text-[#8b95a7]">{z.mitigated ? 'Partial' : 'Unfilled'}</span>
                      </div>
                    ))}
                    {analysis.smc.ifvgs.map((z) => (
                      <div key={z.id} className="flex items-center justify-between py-1.5 border-b border-[#141923]">
                        <span className="text-amber-300">IFVG ({z.direction})</span>
                        <span className="text-[#e6eaf2]">
                          {formatInstrumentPrice(z.bottom, symbol)} – {formatInstrumentPrice(z.top, symbol)}
                        </span>
                        <span className="text-[#8b95a7]">Flipped</span>
                      </div>
                    ))}
                  </>
                )}
              </div>
            </div>

            {/* Order Blocks */}
            <div className="rounded-xl border border-[#1e2533] bg-[#0e1118] p-5 space-y-3">
              <h3 className="text-sm font-semibold text-[#e6eaf2]">Unmitigated Order Blocks</h3>
              <div className="space-y-2 text-xs font-mono tabular-nums">
                {analysis.smc.orderBlocks.length === 0 ? (
                  <p className="text-[#8b95a7] font-sans">No unmitigated order blocks in current lookback.</p>
                ) : (
                  analysis.smc.orderBlocks.map((ob) => (
                    <div key={ob.id} className="flex items-center justify-between py-1.5 border-b border-[#141923]">
                      <span className={ob.direction === 'bullish' ? 'text-emerald-400' : 'text-red-400'}>
                        {ob.direction === 'bullish' ? 'Bullish OB' : 'Bearish OB'}
                      </span>
                      <span className="text-[#e6eaf2]">
                        {formatInstrumentPrice(ob.bottom, symbol)} – {formatInstrumentPrice(ob.top, symbol)}
                      </span>
                      <span className="text-[#8b95a7]">
                        +{ob.impulseMagnitudePct.toFixed(2)}% disp.
                      </span>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>

          {/* Verification footer */}
          <div className="flex items-center gap-2 text-xs text-[#8b95a7]">
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
            <span>
              Calculated deterministically from {analysis.source} OHLCV candles. Last bar:{' '}
              {formatDateTime(analysis.lastCandleTime * 1000, timeZone)}.
            </span>
          </div>
        </>
      )}
    </div>
  );
};
