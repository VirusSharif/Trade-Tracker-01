import React, { useMemo, useState } from 'react';
import {
  ArrowDownRight,
  ArrowUpRight,
  Lock,
  Search,
  Star,
  TrendingUp,
} from 'lucide-react';
import { MARKET_MAP, TRACKED_MARKETS } from '../lib/markets';
import {
  formatCompactVolume,
  formatInstrumentPrice,
  formatPrice,
  formatSignedPct,
  formatTimeframeLabel,
  formatTimeInZone,
} from '../lib/formatters';
import type {
  AnalysisResult,
  AssetClass,
  Candle,
  ChartDrawingRecord,
  MarketSymbolMeta,
  NavSection,
  SignalSetup,
  Ticker24h,
  Timeframe,
} from '../types/trading';
import { Loader2, Sparkles } from 'lucide-react';
import { TradingChart } from '../components/TradingChart';
import type {
  IndicatorVisibility,
  IndicatorVisibilityKey,
  PositionBoxVisibility,
  PositionBoxVisibilityKey,
} from '../types/visibility';

interface DashboardViewProps {
  symbol: string;
  displaySymbol: string;
  timeframe: Timeframe;
  instruments: MarketSymbolMeta[];
  tickers: Ticker24h[];
  tickersLoading: boolean;
  tickersError: string | null;
  activeTicker: Ticker24h | null;
  candles: Candle[];
  candlesLoading: boolean;
  candlesError: string | null;
  candlesLimitation: string | null;
  analysis: AnalysisResult | null;
  onDemandSignal: SignalSetup | null;
  signalIsHistorical: boolean;
  signalLoading: boolean;
  onRunAnalysis: () => Promise<void>;
  favorites: string[];
  timeZone: string;
  onSelectSymbol: (sym: string) => void;
  onTimeframeChange: (tf: Timeframe) => void;
  onToggleFavorite: (sym: string) => void;
  onNavigate: (section: NavSection) => void;
  showVolume: boolean;
  showEma20: boolean;
  showEma50: boolean;
  showEma200: boolean;
  showRsi: boolean;
  showSmc: boolean;
  onTogglePref: (key: 'showVolume' | 'showEma20' | 'showEma50' | 'showEma200' | 'showRsi' | 'showSmc') => void;
  drawings: ChartDrawingRecord[];
  onAddDrawing: (d: Omit<ChartDrawingRecord, 'id' | 'uid'>) => Promise<ChartDrawingRecord | undefined>;
  onDeleteDrawing: (id: string) => Promise<void>;
  positionSignal?: SignalSetup | null;
  showPositionBox?: boolean;
  onTogglePositionBox?: () => void;
  onRemovePositionBox?: () => void;
  indicatorVisibility?: IndicatorVisibility;
  positionVisibility?: PositionBoxVisibility;
  onToggleIndicator?: (key: IndicatorVisibilityKey) => void;
  onShowAllIndicators?: () => void;
  onHideAllIndicators?: () => void;
  onResetIndicatorsToDefault?: () => void;
  onTogglePositionControl?: (key: PositionBoxVisibilityKey) => void;
  statusPanel?: React.ReactNode;
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  symbol,
  displaySymbol,
  timeframe,
  instruments,
  tickers,
  tickersLoading,
  tickersError,
  activeTicker,
  candles,
  candlesLoading,
  candlesError,
  candlesLimitation,
  analysis,
  onDemandSignal,
  signalIsHistorical,
  signalLoading,
  onRunAnalysis,
  favorites,
  timeZone,
  onSelectSymbol,
  onTimeframeChange,
  onToggleFavorite,
  onNavigate,
  showVolume,
  showEma20,
  showEma50,
  showEma200,
  showRsi,
  showSmc,
  onTogglePref,
  drawings,
  onAddDrawing,
  onDeleteDrawing,
  positionSignal = null,
  showPositionBox = false,
  onTogglePositionBox,
  onRemovePositionBox,
  indicatorVisibility,
  positionVisibility,
  onToggleIndicator,
  onShowAllIndicators,
  onHideAllIndicators,
  onResetIndicatorsToDefault,
  onTogglePositionControl,
  statusPanel,
}) => {
  const [search, setSearch] = useState('');
  const [filterMode, setFilterMode] = useState<'all' | 'favorites' | AssetClass>('all');

  const tickerMap = useMemo(() => {
    const map = new Map<string, Ticker24h>();
    for (const t of tickers) map.set(t.symbol, t);
    return map;
  }, [tickers]);

  const allMarkets = instruments.length > 0 ? instruments : TRACKED_MARKETS;

  const filteredMarkets = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allMarkets.filter((m) => {
      if (filterMode === 'favorites' && !favorites.includes(m.symbol)) return false;
      if (
        (filterMode === 'CRYPTO' || filterMode === 'FOREX' || filterMode === 'STOCKS') &&
        m.assetClass !== filterMode
      ) {
        return false;
      }
      if (!q) return true;
      return (
        m.symbol.toLowerCase().includes(q) ||
        m.displaySymbol.toLowerCase().includes(q) ||
        m.name.toLowerCase().includes(q) ||
        m.category.toLowerCase().includes(q)
      );
    });
  }, [allMarkets, search, filterMode, favorites]);

  const activeMeta = allMarkets.find((m) => m.symbol === symbol) || MARKET_MAP.get(symbol);
  const sig = onDemandSignal;
  const isCrypto = activeMeta?.assetClass === 'CRYPTO';

  return (
    <div className="space-y-4">
      {statusPanel}

      {/* Active Pair KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-xl border border-[#1e2533] bg-[#0e1118] p-4">
          <div className="text-xs text-[#8b95a7] flex items-center justify-between gap-2">
            <span className="truncate">
              {activeMeta ? `${activeMeta.name} (${displaySymbol})` : displaySymbol}
            </span>
            <button
              onClick={() => onToggleFavorite(symbol)}
              className="text-[#8b95a7] hover:text-amber-400 transition shrink-0"
              title="Toggle favorite"
            >
              <Star
                className={`w-3.5 h-3.5 ${favorites.includes(symbol) ? 'fill-amber-400 text-amber-400' : ''}`}
              />
            </button>
          </div>
          <div className="mt-1.5 text-xl sm:text-2xl font-mono font-semibold tabular-nums text-[#e6eaf2]">
            {activeTicker ? formatInstrumentPrice(activeTicker.price, symbol) : '—'}
          </div>
          <div className="mt-1 text-xs font-mono tabular-nums flex items-center gap-1.5">
            {activeTicker ? (
              <span className={activeTicker.priceChangePercent >= 0 ? 'text-emerald-400' : 'text-red-400'}>
                {formatSignedPct(activeTicker.priceChangePercent)} (24h)
              </span>
            ) : activeMeta && activeMeta.available === false ? (
              <span className="text-amber-300 font-sans">API key required</span>
            ) : (
              <span className="text-[#8b95a7] font-sans">Waiting for quote</span>
            )}
          </div>
        </div>

        <div className="rounded-xl border border-[#1e2533] bg-[#0e1118] p-4">
          <div className="text-xs text-[#8b95a7]">24h / Session Range</div>
          <div className="mt-1.5 text-sm font-mono tabular-nums text-[#e6eaf2] space-y-0.5">
            <div className="flex justify-between">
              <span className="text-[#8b95a7]">High</span>
              <span>{activeTicker && activeTicker.highPrice > 0 ? formatInstrumentPrice(activeTicker.highPrice, symbol) : '—'}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-[#8b95a7]">Low</span>
              <span>{activeTicker && activeTicker.lowPrice > 0 ? formatInstrumentPrice(activeTicker.lowPrice, symbol) : '—'}</span>
            </div>
          </div>
        </div>

        <div className="rounded-xl border border-[#1e2533] bg-[#0e1118] p-4">
          <div className="text-xs text-[#8b95a7]">
            {isCrypto ? '24h Volume (USDT)' : 'Reported Volume'}
          </div>
          <div className="mt-1.5 text-xl sm:text-2xl font-mono font-semibold tabular-nums text-[#e6eaf2]">
            {activeTicker && activeTicker.quoteVolume > 0
              ? formatCompactVolume(activeTicker.quoteVolume)
              : activeTicker && activeTicker.volume > 0
                ? activeTicker.volume.toLocaleString('en-US', { maximumFractionDigits: 0 })
                : '—'}
          </div>
          <div className="mt-1 text-xs text-[#8b95a7]">
            Status: {activeTicker ? activeTicker.dataStatus : activeMeta?.available === false ? 'KEY REQ.' : '—'}
          </div>
        </div>

        <div className="rounded-xl border border-[#1e2533] bg-[#0e1118] p-4 flex flex-col justify-between gap-1.5">
          <div className="text-xs text-[#8b95a7] flex items-center justify-between gap-2">
            <span>Signal ({formatTimeframeLabel(timeframe)})</span>
            <button
              onClick={() => onNavigate('signals')}
              className="text-emerald-400 hover:text-emerald-300 text-xs transition"
            >
              Panel
            </button>
          </div>
          {sig ? (
            <div>
              <div className="flex items-center gap-2">
                <span
                  className={`text-lg sm:text-xl font-mono font-semibold tracking-tight ${
                    sig.action === 'BUY'
                      ? 'text-emerald-400'
                      : sig.action === 'SELL'
                        ? 'text-red-400'
                        : 'text-amber-300'
                  }`}
                >
                  {sig.action === 'WAIT'
                    ? sig.signalState === 'WAITING_FOR_PULLBACK'
                      ? 'PULLBACK'
                      : 'WAIT'
                    : sig.lifecycle?.entryTriggered
                      ? `ACTIVE ${sig.action}`
                      : `PENDING ${sig.action}`}
                </span>
                {signalIsHistorical && (
                  <span className="text-[10px] font-mono text-amber-300 border border-amber-500/40 bg-amber-500/10 px-1.5 py-0.5 rounded">
                    HISTORICAL
                  </span>
                )}
              </div>
              <div className="text-[11px] text-[#8b95a7] font-mono tabular-nums">
                {sig.action !== 'WAIT' && sig.lifecycle?.status
                  ? `${sig.lifecycle.status.replace(/_/g, ' ')} · `
                  : ''}
                {formatTimeInZone(sig.generatedAt, timeZone)} · {sig.bullishConfluences}B/{sig.bearishConfluences}S
              </div>
            </div>
          ) : (
            <div className="text-xs text-[#8b95a7]">On-demand only</div>
          )}
          <button
            type="button"
            disabled={signalLoading || candles.length < 30}
            onClick={() => void onRunAnalysis()}
            className="w-full inline-flex items-center justify-center gap-1.5 rounded-md bg-emerald-600 hover:bg-emerald-500 disabled:opacity-45 px-2.5 py-1 text-[11px] font-semibold text-white transition"
          >
            {signalLoading ? <Loader2 className="w-3 h-3 animate-spin" /> : <Sparkles className="w-3 h-3" />}
            {signalLoading ? 'Analyzing…' : 'RUN AI ANALYSIS'}
          </button>
        </div>
      </div>

      {/* Main Split: Chart + Multi-Market Watchlist */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-stretch">
        <div className="xl:col-span-8 flex flex-col gap-4 min-w-0">
          <TradingChart
            symbol={symbol}
            displaySymbol={displaySymbol}
            timeframe={timeframe}
            onTimeframeChange={onTimeframeChange}
            candles={candles}
            analysis={analysis}
            loading={candlesLoading}
            error={candlesError}
            limitation={candlesLimitation}
            showVolume={showVolume}
            showEma20={showEma20}
            showEma50={showEma50}
            showEma200={showEma200}
            showRsi={showRsi}
            showSmc={showSmc}
            onTogglePref={onTogglePref}
            drawings={drawings}
            onAddDrawing={onAddDrawing}
            onDeleteDrawing={onDeleteDrawing}
            positionSignal={positionSignal}
            showPositionBox={showPositionBox}
            onTogglePositionBox={onTogglePositionBox}
            onRemovePositionBox={onRemovePositionBox}
            indicatorVisibility={indicatorVisibility}
            positionVisibility={positionVisibility}
            onToggleIndicator={onToggleIndicator}
            onShowAllIndicators={onShowAllIndicators}
            onHideAllIndicators={onHideAllIndicators}
            onResetIndicatorsToDefault={onResetIndicatorsToDefault}
            onTogglePositionControl={onTogglePositionControl}
            compact
          />

          {/* Compact deterministic readout */}
          {analysis && (
            <div className="rounded-xl border border-[#1e2533] bg-[#0e1118] p-4 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-4 text-xs">
              <div>
                <div className="text-[#8b95a7]">Structure</div>
                <div className="mt-1 font-mono font-semibold text-[#e6eaf2] capitalize">
                  {analysis.marketStructure.trend}
                </div>
              </div>
              <div>
                <div className="text-[#8b95a7]">EMA 20</div>
                <div className="mt-1 font-mono tabular-nums text-sky-400">
                  {analysis.ema20 !== null ? formatPrice(analysis.ema20, symbol) : '—'}
                </div>
              </div>
              <div>
                <div className="text-[#8b95a7]">EMA 50</div>
                <div className="mt-1 font-mono tabular-nums text-amber-400">
                  {analysis.ema50 !== null ? formatPrice(analysis.ema50, symbol) : '—'}
                </div>
              </div>
              <div>
                <div className="text-[#8b95a7]">RSI (14)</div>
                <div className="mt-1 font-mono tabular-nums text-[#e6eaf2]">
                  {analysis.rsi14 !== null ? analysis.rsi14.toFixed(1) : '—'}
                </div>
              </div>
              <div>
                <div className="text-[#8b95a7]">SMC Zone</div>
                <div className="mt-1 font-mono font-semibold text-[#e6eaf2] capitalize">
                  {analysis.smc.zone}
                </div>
              </div>
              <div className="flex flex-col justify-between">
                <div className="text-[#8b95a7]">Deep Dive</div>
                <button
                  onClick={() => onNavigate('analysis')}
                  className="mt-1 inline-flex items-center gap-1 text-emerald-400 hover:text-emerald-300 font-medium text-left"
                >
                  <TrendingUp className="w-3.5 h-3.5" />
                  Run AI Analysis
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Watchlist Panel */}
        <div className="xl:col-span-4 rounded-xl border border-[#1e2533] bg-[#0e1118] flex flex-col overflow-hidden min-h-[380px]">
          <div className="p-3 border-b border-[#1e2533] space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-[#e6eaf2]">Market Watchlist</h2>
              <button
                onClick={() => onNavigate('watchlist')}
                className="text-[11px] text-emerald-400 hover:text-emerald-300"
              >
                Full view
              </button>
            </div>
            <div className="flex items-center gap-1 overflow-x-auto pb-0.5">
              {(
                [
                  ['all', 'All'],
                  ['favorites', 'Favs'],
                  ['CRYPTO', 'Crypto'],
                  ['FOREX', 'Forex'],
                  ['STOCKS', 'Stocks'],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  onClick={() => setFilterMode(id)}
                  className={`px-2 py-1 text-[11px] rounded-md transition whitespace-nowrap ${
                    filterMode === id
                      ? 'bg-[#1c2434] text-emerald-400 font-medium'
                      : 'text-[#8b95a7] hover:text-white'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[#8b95a7] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search symbol or name…"
                className="w-full rounded-lg bg-[#080a0f] border border-[#1e2533] pl-8 pr-3 py-1.5 text-xs text-[#e6eaf2] placeholder:text-[#64748b] focus:outline-none focus:border-emerald-500/60"
              />
            </div>
          </div>

          <div className="flex-1 overflow-y-auto max-h-[430px] divide-y divide-[#141923]">
            {tickersLoading && tickers.length === 0 && (
              <div className="p-6 text-center text-xs text-[#8b95a7]">Loading live market tickers…</div>
            )}
            {!tickersLoading && tickers.length === 0 && tickersError && (
              <div className="p-4 text-center text-xs text-amber-300">{tickersError}</div>
            )}
            {filteredMarkets.length === 0 && (
              <div className="p-6 text-center text-xs text-[#8b95a7]">No matching symbols.</div>
            )}
            {filteredMarkets.map((m) => {
              const t = tickerMap.get(m.symbol);
              const isSelected = m.symbol === symbol;
              const isFav = favorites.includes(m.symbol);
              const isAvailable = m.available !== false;
              const pos = (t?.priceChangePercent ?? 0) >= 0;

              return (
                <div
                  key={m.symbol}
                  onClick={() => onSelectSymbol(m.symbol)}
                  className={`flex items-center justify-between gap-2 px-3 py-2.5 cursor-pointer transition ${
                    isSelected ? 'bg-[#161e2e]' : 'hover:bg-[#121722]'
                  }`}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        onToggleFavorite(m.symbol);
                      }}
                      className="p-0.5 text-[#64748b] hover:text-amber-400 shrink-0"
                      aria-label={`Favorite ${m.displaySymbol}`}
                    >
                      <Star className={`w-3.5 h-3.5 ${isFav ? 'fill-amber-400 text-amber-400' : ''}`} />
                    </button>
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-[#e6eaf2] truncate flex items-center gap-1.5">
                        <span className="font-mono">{m.displaySymbol}</span>
                        {!isAvailable && (
                          <Lock className="w-2.5 h-2.5 text-amber-300 shrink-0" aria-label="API key required" />
                        )}
                      </div>
                      <div className="text-[11px] text-[#8b95a7] truncate">
                        {m.name} · {m.assetClass}
                      </div>
                    </div>
                  </div>

                  <div className="text-right font-mono tabular-nums shrink-0">
                    {t ? (
                      <>
                        <div className="text-xs font-medium text-[#e6eaf2]">
                          {formatInstrumentPrice(t.price, m.symbol)}
                        </div>
                        <div
                          className={`text-[11px] inline-flex items-center gap-0.5 ${
                            pos ? 'text-emerald-400' : 'text-red-400'
                          }`}
                        >
                          {pos ? <ArrowUpRight className="w-3 h-3" /> : <ArrowDownRight className="w-3 h-3" />}
                          {formatSignedPct(t.priceChangePercent)}
                        </div>
                      </>
                    ) : isAvailable ? (
                      <div className="text-[10px] text-[#8b95a7]">On demand</div>
                    ) : (
                      <div className="text-[10px] text-amber-300/90">Key Req.</div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {activeTicker && (
            <div className="px-3 py-2 border-t border-[#1e2533] text-[11px] text-[#8b95a7] flex items-center justify-between font-mono">
              <span className="truncate">{activeTicker.source}</span>
              <span className="shrink-0 ml-2">{formatTimeInZone(activeTicker.updatedAt, timeZone)}</span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
