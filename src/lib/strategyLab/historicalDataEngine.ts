import type { AssetClass, Candle, DataStatus, Timeframe } from '../../types/trading.ts';
import type {
  HistoricalCandleCacheRecord,
  HistoricalDataCoverage,
} from '../../types/strategyLab.ts';
import { MARKET_MAP } from '../markets.ts';

const CACHE_PREFIX = 'tt_hist_cache_v1_';
const CACHE_MAX_AGE_MS = 1000 * 60 * 30; // 30 minutes

export interface DeepHistoryResponse {
  symbol: string;
  displaySymbol: string;
  assetClass: AssetClass;
  timeframe: Timeframe;
  provider: string;
  source: string;
  dataStatus: DataStatus;
  cacheState: HistoricalDataCoverage['cacheState'];
  candleCount: number;
  earliestTime: number;
  latestTime: number;
  complete: boolean;
  candles: Candle[];
  limitation?: string;
  fetchedAt: number;
}

export function readHistoricalCache(
  symbol: string,
  timeframe: Timeframe
): HistoricalCandleCacheRecord | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    const raw = window.localStorage.getItem(`${CACHE_PREFIX}${symbol}_${timeframe}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as HistoricalCandleCacheRecord;
    if (!parsed || !Array.isArray(parsed.candles) || parsed.candles.length === 0) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function writeHistoricalCache(record: HistoricalCandleCacheRecord): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    // Cap stored bars per symbol/timeframe at 1000 to protect localStorage quota
    const trimmed = record.candles.length > 1000 ? record.candles.slice(-1000) : record.candles;
    const payload: HistoricalCandleCacheRecord = {
      ...record,
      candles: trimmed,
      earliestTime: trimmed[0]?.time ?? 0,
      latestTime: trimmed[trimmed.length - 1]?.time ?? 0,
    };
    window.localStorage.setItem(`${CACHE_PREFIX}${record.symbol}_${record.timeframe}`, JSON.stringify(payload));
  } catch {
    // Ignore storage quota errors gracefully
  }
}

export function clearHistoricalCache(): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    const toDelete: string[] = [];
    for (let i = 0; i < window.localStorage.length; i++) {
      const k = window.localStorage.key(i);
      if (k && k.startsWith(CACHE_PREFIX)) toDelete.push(k);
    }
    toDelete.forEach((k) => window.localStorage.removeItem(k));
  } catch {
    // ignore
  }
}

/**
 * Fetches verified real historical OHLCV data from `/api/strategy-lab/history`.
 * Clearly reports cached, delayed, incomplete, or missing states — NEVER fabricates candles.
 */
export async function fetchDeepHistory(
  symbol: string,
  timeframe: Timeframe,
  limit = 1000,
  forceRefresh = false
): Promise<DeepHistoryResponse> {
  const meta = MARKET_MAP.get(symbol);
  const displaySymbol = meta?.displaySymbol ?? symbol;
  const assetClass: AssetClass = meta?.assetClass ?? 'CRYPTO';

  // Use fresh local historical cache if available and not forcing refresh
  if (!forceRefresh) {
    const cached = readHistoricalCache(symbol, timeframe);
    if (cached && Date.now() - cached.fetchedAt < CACHE_MAX_AGE_MS && cached.candles.length >= Math.min(200, limit)) {
      return {
        symbol,
        displaySymbol,
        assetClass,
        timeframe,
        provider: cached.provider,
        source: cached.source,
        dataStatus: cached.dataStatus,
        cacheState: 'cached-historical',
        candleCount: cached.candles.length,
        earliestTime: cached.earliestTime,
        latestTime: cached.latestTime,
        complete: cached.complete,
        candles: cached.candles,
        limitation: cached.limitation,
        fetchedAt: cached.fetchedAt,
      };
    }
  }

  try {
    const url = `/api/strategy-lab/history?symbol=${encodeURIComponent(symbol)}&timeframe=${encodeURIComponent(timeframe)}&limit=${encodeURIComponent(String(limit))}`;
    const res = await fetch(url);
    const json = (await res.json()) as Partial<DeepHistoryResponse> & { error?: string };

    if (!res.ok || !Array.isArray(json.candles) || json.candles.length === 0) {
      // Fall back honestly to older local cache if present, explicitly flagged as cached-historical
      const older = readHistoricalCache(symbol, timeframe);
      if (older && older.candles.length > 0) {
        return {
          symbol,
          displaySymbol,
          assetClass,
          timeframe,
          provider: older.provider,
          source: older.source,
          dataStatus: 'HISTORICAL',
          cacheState: 'cached-historical',
          candleCount: older.candles.length,
          earliestTime: older.earliestTime,
          latestTime: older.latestTime,
          complete: older.complete,
          candles: older.candles,
          limitation: `Live API unavailable (${json.error || 'HTTP ' + res.status}). Using previously cached real candles.`,
          fetchedAt: older.fetchedAt,
        };
      }

      return {
        symbol,
        displaySymbol,
        assetClass,
        timeframe,
        provider: json.provider || 'none',
        source: json.source || 'Unavailable',
        dataStatus: 'DISCONNECTED',
        cacheState: 'missing',
        candleCount: 0,
        earliestTime: 0,
        latestTime: 0,
        complete: false,
        candles: [],
        limitation: json.limitation || json.error || `No historical OHLCV data available for ${displaySymbol} ${timeframe.toUpperCase()}.`,
        fetchedAt: Date.now(),
      };
    }

    const candles = [...json.candles].sort((a, b) => a.time - b.time);
    const result: DeepHistoryResponse = {
      symbol,
      displaySymbol: json.displaySymbol || displaySymbol,
      assetClass: json.assetClass || assetClass,
      timeframe,
      provider: json.provider || 'binance',
      source: json.source || 'Market Data Provider',
      dataStatus: json.dataStatus || 'HISTORICAL',
      cacheState: json.cacheState || (candles.length >= limit * 0.8 ? 'live-fetched' : 'incomplete'),
      candleCount: candles.length,
      earliestTime: candles[0].time,
      latestTime: candles[candles.length - 1].time,
      complete: Boolean(json.complete),
      candles,
      limitation: json.limitation,
      fetchedAt: json.fetchedAt || Date.now(),
    };

    writeHistoricalCache({
      key: `${symbol}_${timeframe}`,
      symbol,
      timeframe,
      provider: result.provider,
      source: result.source,
      dataStatus: result.dataStatus,
      candles: result.candles,
      fetchedAt: result.fetchedAt,
      earliestTime: result.earliestTime,
      latestTime: result.latestTime,
      complete: result.complete,
      limitation: result.limitation,
    });

    return result;
  } catch (err) {
    const older = readHistoricalCache(symbol, timeframe);
    if (older && older.candles.length > 0) {
      return {
        symbol,
        displaySymbol,
        assetClass,
        timeframe,
        provider: older.provider,
        source: older.source,
        dataStatus: 'HISTORICAL',
        cacheState: 'cached-historical',
        candleCount: older.candles.length,
        earliestTime: older.earliestTime,
        latestTime: older.latestTime,
        complete: older.complete,
        candles: older.candles,
        limitation: `Network error fetching fresh candles. Using cached real history.`,
        fetchedAt: older.fetchedAt,
      };
    }

    return {
      symbol,
      displaySymbol,
      assetClass,
      timeframe,
      provider: 'none',
      source: 'Unavailable',
      dataStatus: 'DISCONNECTED',
      cacheState: 'missing',
      candleCount: 0,
      earliestTime: 0,
      latestTime: 0,
      complete: false,
      candles: [],
      limitation: err instanceof Error ? err.message : 'Unable to reach historical data endpoint.',
      fetchedAt: Date.now(),
    };
  }
}

export function coverageFromHistory(h: DeepHistoryResponse): HistoricalDataCoverage {
  return {
    symbol: h.symbol,
    displaySymbol: h.displaySymbol,
    timeframe: h.timeframe,
    candleCount: h.candleCount,
    earliestTime: h.earliestTime,
    latestTime: h.latestTime,
    provider: h.provider,
    dataStatus: h.dataStatus,
    cacheState: h.cacheState,
    limitation: h.limitation,
  };
}
