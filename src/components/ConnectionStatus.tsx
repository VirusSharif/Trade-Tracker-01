import React from 'react';
import { RefreshCw, Wifi, WifiOff } from 'lucide-react';
import type { ConnectionState } from '../types/trading';
import { formatTimeInZone } from '../lib/formatters';

interface Props {
  state: ConnectionState;
  lastUpdated: number | null;
  delayMs?: number | null;
  timeZone?: string;
  onRefresh?: () => void;
}

function formatDelayShort(delayMs: number | null | undefined): string | null {
  if (delayMs === null || delayMs === undefined || !Number.isFinite(delayMs) || delayMs < 0) return null;
  const sec = delayMs / 1000;
  if (sec < 1) return `${Math.round(delayMs)}ms`;
  if (sec < 60) return `${sec.toFixed(1)}s`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m`;
  return `${Math.floor(min / 60)}h`;
}

export const ConnectionStatus: React.FC<Props> = ({
  state,
  lastUpdated,
  delayMs = null,
  timeZone = 'UTC',
  onRefresh,
}) => {
  const meta: Record<ConnectionState, { label: string; color: string }> = {
    'live-ws': { label: 'LIVE · WS', color: 'text-emerald-400' },
    'live-rest': { label: 'LIVE · REST', color: 'text-emerald-400' },
    delayed: { label: 'DELAYED', color: 'text-amber-300' },
    stale: { label: 'STALE', color: 'text-orange-400' },
    historical: { label: 'HISTORICAL', color: 'text-sky-300' },
    offline: { label: 'OFFLINE', color: 'text-amber-400' },
    disconnected: { label: 'DISCONNECTED', color: 'text-red-400' },
    error: { label: 'ERROR', color: 'text-red-400' },
  };

  const current = meta[state];
  const delayLabel = formatDelayShort(delayMs);

  return (
    <div className="flex items-center gap-2 text-xs font-mono tabular-nums whitespace-nowrap shrink-0">
      <span className={`inline-flex items-center gap-1.5 font-semibold ${current.color}`}>
        {state === 'offline' || state === 'disconnected' || state === 'stale' || state === 'error' ? (
          <WifiOff className="w-3.5 h-3.5" />
        ) : (
          <Wifi className="w-3.5 h-3.5" />
        )}
        <span>{current.label}</span>
      </span>
      {delayLabel && state !== 'disconnected' && state !== 'offline' && state !== 'error' && (
        <span className="text-[#8b95a7] hidden md:inline" title="Measured data delay">
          ({delayLabel})
        </span>
      )}
      {lastUpdated && lastUpdated > 0 && (
        <>
          <span className="text-[#3a455a]" aria-hidden="true">
            ·
          </span>
          <span className="text-[#8b95a7] hidden sm:inline">
            {formatTimeInZone(lastUpdated, timeZone)}
          </span>
        </>
      )}
      {onRefresh && (
        <button
          onClick={onRefresh}
          title="Refresh market data"
          className="ml-0.5 p-1 rounded hover:bg-[#1a2130] text-[#8b95a7] hover:text-[#e6eaf2] transition"
        >
          <RefreshCw className="w-3.5 h-3.5" />
        </button>
      )}
    </div>
  );
};
