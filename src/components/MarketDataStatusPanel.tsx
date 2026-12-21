import React, { useState } from 'react';
import { AlertTriangle, CheckCircle2, ChevronDown, ChevronUp, ShieldCheck } from 'lucide-react';
import {
  formatInstrumentPrice,
  formatSignedPct,
  formatTimeInZone,
} from '../lib/formatters';
import type {
  ConnectionState,
  DataStatus,
  DataValidationReport,
  MarketSymbolMeta,
  ProviderStatusInfo,
  StreamMode,
  Ticker24h,
} from '../types/trading';

interface Props {
  meta: MarketSymbolMeta | null;
  ticker: Ticker24h | null;
  providerName: string;
  dataStatus: DataStatus;
  connectionState: ConnectionState;
  lastUpdated: number | null;
  delayMs?: number | null;
  streamMode?: StreamMode;
  timeZone: string;
  validation: DataValidationReport | null;
  providers: ProviderStatusInfo[];
  wsConnected: boolean;
  warning?: string | null;
}

function formatDelayLabel(delayMs: number | null | undefined): string {
  if (delayMs === null || delayMs === undefined || !Number.isFinite(delayMs) || delayMs < 0) return '—';
  const sec = delayMs / 1000;
  if (sec < 1) return `${Math.round(delayMs)}ms`;
  if (sec < 60) return `${sec.toFixed(1)}s`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m ${Math.floor(sec % 60)}s`;
  return `${Math.floor(min / 60)}h ${min % 60}m`;
}

export const MarketDataStatusPanel: React.FC<Props> = ({
  meta,
  ticker,
  providerName,
  dataStatus,
  connectionState,
  lastUpdated,
  delayMs = null,
  streamMode = 'none',
  timeZone,
  validation,
  providers,
  wsConnected,
  warning,
}) => {
  const [expanded, setExpanded] = useState(false);

  const statusColor: Record<DataStatus, string> = {
    LIVE: 'text-emerald-400',
    DELAYED: 'text-amber-300',
    STALE: 'text-orange-400',
    HISTORICAL: 'text-sky-300',
    DISCONNECTED: 'text-red-400',
    ERROR: 'text-red-400',
  };

  const totalRequests = providers.reduce((acc, p) => acc + p.usage.totalRequests, 0);
  const totalSuccess = providers.reduce((acc, p) => acc + p.usage.successCount, 0);
  const totalFailed = providers.reduce((acc, p) => acc + p.usage.failureCount, 0);
  const totalDailyUsed = providers.reduce((acc, p) => acc + p.usage.dailyCount, 0);
  const totalMinUsed = providers.reduce((acc, p) => acc + p.usage.minuteCount, 0);
  const totalCacheHits = providers.reduce((acc, p) => acc + p.usage.cacheHits, 0);

  return (
    <div className="rounded-xl border border-[#1e2533] bg-[#0e1118] overflow-hidden">
      <div className="px-4 py-3 flex flex-wrap items-center justify-between gap-x-6 gap-y-2 text-xs">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <div>
            <span className="text-[#8b95a7] mr-1.5">Instrument</span>
            <span className="font-semibold text-[#e6eaf2]">{meta?.displaySymbol ?? '—'}</span>
            {meta && <span className="text-[#64748b] ml-1.5">{meta.assetClass}</span>}
          </div>

          <div className="font-mono tabular-nums">
            <span className="text-[#8b95a7] font-sans mr-1.5">Price</span>
            <span className="text-[#e6eaf2] font-semibold">
              {ticker ? formatInstrumentPrice(ticker.price, ticker.symbol) : '—'}
            </span>
            {ticker && (
              <span
                className={`ml-1.5 ${ticker.priceChangePercent >= 0 ? 'text-emerald-400' : 'text-red-400'}`}
              >
                {formatSignedPct(ticker.priceChangePercent)}
              </span>
            )}
          </div>

          <div>
            <span className="text-[#8b95a7] mr-1.5">Provider</span>
            <span className="text-[#cbd5e1]">{providerName || 'None'}</span>
          </div>

          <div className="font-mono">
            <span className="text-[#8b95a7] font-sans mr-1.5">Freshness</span>
            <span className={`font-semibold ${statusColor[dataStatus]}`}>{dataStatus}</span>
          </div>

          <div className="font-mono tabular-nums">
            <span className="text-[#8b95a7] font-sans mr-1.5">
              Updated ({timeZone === 'UTC' ? 'UTC' : timeZone.split('/').pop()?.replace('_', ' ')})
            </span>
            <span className="text-[#cbd5e1]">
              {lastUpdated && lastUpdated > 0 ? formatTimeInZone(lastUpdated, timeZone) : '—'}
            </span>
          </div>

          <div className="font-mono tabular-nums">
            <span className="text-[#8b95a7] font-sans mr-1.5">Delay</span>
            <span className="text-[#cbd5e1]">{formatDelayLabel(delayMs)}</span>
          </div>

          <div className="font-mono tabular-nums">
            <span className="text-[#8b95a7] font-sans mr-1.5">Connection</span>
            <span className="text-[#cbd5e1]">
              {wsConnected && dataStatus === 'LIVE'
                ? 'WS Connected'
                : streamMode === 'rest' && dataStatus === 'DELAYED'
                  ? 'REST Polling'
                  : connectionState.toUpperCase()}
            </span>
          </div>

          <div className="font-mono tabular-nums">
            <span className="text-[#8b95a7] font-sans mr-1.5">API Usage</span>
            <span className="text-[#cbd5e1]">
              {totalRequests} req ({totalSuccess} ok / {totalFailed} err) · {totalMinUsed}/m · {totalDailyUsed}/d · {totalCacheHits} cached
            </span>
          </div>
        </div>

        <button
          onClick={() => setExpanded((v) => !v)}
          className="inline-flex items-center gap-1 text-[#8b95a7] hover:text-[#e6eaf2] transition whitespace-nowrap"
        >
          <ShieldCheck className="w-3.5 h-3.5" />
          <span>Quality Check</span>
          {expanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
        </button>
      </div>

      {warning && (
        <div className="px-4 py-2 border-t border-[#1e2533] bg-amber-500/5 text-xs text-amber-300 flex items-center gap-2">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
          <span>{warning}</span>
        </div>
      )}

      {expanded && validation && (
        <div className="px-4 py-3 border-t border-[#1e2533] bg-[#0a0d14] text-xs space-y-2.5">
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-3 font-mono tabular-nums">
            <div>
              <div className="text-[#8b95a7] font-sans">Symbol / Provider</div>
              <div className="mt-0.5 inline-flex items-center gap-1 text-emerald-400">
                <CheckCircle2 className="w-3 h-3" />
                {validation.symbolVerified && validation.providerVerified ? 'Verified' : 'Check'}
              </div>
            </div>
            <div>
              <div className="text-[#8b95a7] font-sans">OHLC Integrity</div>
              <div className={`mt-0.5 ${validation.ohlcIntegrityValid ? 'text-emerald-400' : 'text-amber-300'}`}>
                {validation.ohlcIntegrityValid ? 'Valid' : `${validation.invalidCandlesDropped} dropped`}
              </div>
            </div>
            <div>
              <div className="text-[#8b95a7] font-sans">Duplicates</div>
              <div className="mt-0.5 text-[#cbd5e1]">{validation.duplicatesRemoved} removed</div>
            </div>
            <div>
              <div className="text-[#8b95a7] font-sans">Missing Gaps</div>
              <div className={`mt-0.5 ${validation.missingCandleGaps > 0 ? 'text-amber-300' : 'text-emerald-400'}`}>
                {validation.missingCandleGaps}
              </div>
            </div>
            <div>
              <div className="text-[#8b95a7] font-sans">Freshness Check</div>
              <div className={`mt-0.5 ${validation.isStale ? 'text-orange-400' : 'text-emerald-400'}`}>
                {validation.isStale ? `Stale (${validation.staleAgeSeconds}s)` : `Fresh (${validation.staleAgeSeconds}s)`}
              </div>
            </div>
            <div>
              <div className="text-[#8b95a7] font-sans">Current Candle</div>
              <div className="mt-0.5 text-[#cbd5e1]">
                {validation.lastCandleForming ? 'Forming' : 'Closed'}
              </div>
            </div>
          </div>

          {validation.notes.length > 0 && (
            <ul className="text-[11px] text-[#8b95a7] list-disc list-inside space-y-0.5">
              {validation.notes.map((n, i) => (
                <li key={i}>{n}</li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
};
