import { TIMEFRAME_SECONDS } from '../src/lib/markets.ts';
import type {
  AssetClass,
  Candle,
  DataStatus,
  DataValidationReport,
  Timeframe,
} from '../src/types/trading.ts';

export interface ValidateCandlesInput {
  candles: Candle[];
  timeframe: Timeframe;
  assetClass: AssetClass;
  symbolVerified: boolean;
  providerVerified: boolean;
  providerSupportsLive: boolean;
  fetchedAtMs?: number; // Actual timestamp when the upstream API responded
  nowMs?: number;
  fromCache?: boolean;
  activeStreamLive?: boolean; // True ONLY when a verified WebSocket tick arrived recently
}

export interface ValidateCandlesOutput {
  candles: Candle[];
  report: DataValidationReport;
  dataStatus: DataStatus;
}

export function classifyFeedFreshness(
  fetchedAtMs: number,
  nowMs: number,
  supportsLive: boolean,
  assetClass: AssetClass,
  options?: { fromCache?: boolean; activeStreamLive?: boolean }
): DataStatus {
  if (!fetchedAtMs || !Number.isFinite(fetchedAtMs) || fetchedAtMs <= 0) {
    return 'DISCONNECTED';
  }
  const ageSec = Math.max(0, Math.floor((nowMs - fetchedAtMs) / 1000));
  if (options?.activeStreamLive && !options?.fromCache && ageSec <= 20) {
    return 'LIVE';
  }
  if (assetClass === 'CRYPTO' && supportsLive && !options?.fromCache) {
    if (ageSec <= 25) return 'LIVE';
    if (ageSec <= 60) return 'DELAYED';
    if (ageSec <= 180) return 'STALE';
    return 'DISCONNECTED';
  }
  // REST / delayed / cached providers (Twelve Data REST, Alpha Vantage)
  if (ageSec <= 120) return 'DELAYED';
  if (ageSec <= 900) return 'STALE';
  return 'HISTORICAL';
}

export function validateAndNormalizeCandles(input: ValidateCandlesInput): ValidateCandlesOutput {
  const {
    candles,
    timeframe,
    assetClass,
    symbolVerified,
    providerVerified,
    providerSupportsLive,
    fetchedAtMs = 0,
    nowMs = Date.now(),
    fromCache = false,
    activeStreamLive = false,
  } = input;

  const expectedSec = TIMEFRAME_SECONDS[timeframe];
  const nowSec = Math.floor(nowMs / 1000);
  const notes: string[] = [];

  let invalidCandlesDropped = 0;
  let validTimestamps = true;

  const byTime = new Map<number, Candle>();
  let duplicatesRemoved = 0;

  for (const raw of candles) {
    const time = Math.floor(Number(raw.time));
    const open = Number(raw.open);
    const high = Number(raw.high);
    const low = Number(raw.low);
    const close = Number(raw.close);
    const volume = Number.isFinite(Number(raw.volume)) && Number(raw.volume) >= 0 ? Number(raw.volume) : 0;

    if (!Number.isFinite(time) || time <= 946684800 || time > nowSec + expectedSec * 2) {
      validTimestamps = false;
      invalidCandlesDropped += 1;
      continue;
    }

    if (
      !Number.isFinite(open) ||
      !Number.isFinite(high) ||
      !Number.isFinite(low) ||
      !Number.isFinite(close) ||
      open <= 0 ||
      high <= 0 ||
      low <= 0 ||
      close <= 0
    ) {
      invalidCandlesDropped += 1;
      continue;
    }

    const maxOC = Math.max(open, close);
    const minOC = Math.min(open, close);
    if (high < maxOC * 0.999999 || low > minOC * 1.000001 || high < low) {
      invalidCandlesDropped += 1;
      continue;
    }

    if (byTime.has(time)) {
      duplicatesRemoved += 1;
    }
    byTime.set(time, { time, open, high, low, close, volume });
  }

  const normalized = Array.from(byTime.values()).sort((a, b) => a.time - b.time);

  let missingCandleGaps = 0;
  for (let i = 1; i < normalized.length; i++) {
    const diff = normalized[i].time - normalized[i - 1].time;
    if (diff > expectedSec * 1.5) {
      const prevDay = new Date(normalized[i - 1].time * 1000).getUTCDay();
      const currDay = new Date(normalized[i].time * 1000).getUTCDay();
      const isWeekendBreak = assetClass !== 'CRYPTO' && (prevDay === 5 || currDay === 1 || currDay === 0);
      const isStockOvernight = assetClass === 'STOCKS' && expectedSec < 86400 && diff <= 86400;
      if (!isWeekendBreak && !isStockOvernight) {
        missingCandleGaps += 1;
      }
    }
  }

  const last = normalized[normalized.length - 1];
  const candleAgeSeconds = last ? Math.max(0, nowSec - last.time) : Number.POSITIVE_INFINITY;
  const fetchAgeSeconds =
    fetchedAtMs > 0 ? Math.max(0, Math.floor((nowMs - fetchedAtMs) / 1000)) : Number.POSITIVE_INFINITY;
  const lastCandleForming = last ? nowSec >= last.time && nowSec < last.time + expectedSec : false;

  // Stale detection checks BOTH candle recency AND upstream fetch age
  const candleStaleThresholdSec =
    assetClass === 'CRYPTO'
      ? Math.max(expectedSec * 2.2, 180)
      : Math.max(expectedSec * 3, 86400 * 3); // Respect weekends / closed sessions
  const isCandleStale = !last || candleAgeSeconds > candleStaleThresholdSec;
  const isFetchStale =
    assetClass === 'CRYPTO' && providerSupportsLive
      ? fetchAgeSeconds > 60
      : fetchAgeSeconds > 600;
  const isStale = isCandleStale || isFetchStale;

  if (invalidCandlesDropped > 0) {
    notes.push(`Dropped ${invalidCandlesDropped} candle(s) failing OHLC or timestamp checks.`);
  }
  if (duplicatesRemoved > 0) {
    notes.push(`Removed ${duplicatesRemoved} duplicate timestamp(s).`);
  }
  if (missingCandleGaps > 0) {
    notes.push(`Detected ${missingCandleGaps} unexpected interval gap(s).`);
  }
  if (lastCandleForming) {
    notes.push('Latest candle is currently forming.');
  }

  let dataStatus: DataStatus = 'DISCONNECTED';
  if (normalized.length > 0) {
    if (isCandleStale && assetClass === 'CRYPTO') {
      dataStatus = 'STALE';
    } else if (isFetchStale) {
      dataStatus = fetchAgeSeconds > 1800 ? 'HISTORICAL' : 'STALE';
    } else if (activeStreamLive && !fromCache && fetchAgeSeconds <= 20 && !isCandleStale) {
      dataStatus = timeframe === '1d' || timeframe === '1w' ? (lastCandleForming ? 'LIVE' : 'HISTORICAL') : 'LIVE';
    } else if (providerSupportsLive && !fromCache) {
      if (timeframe === '1d' || timeframe === '1w') {
        dataStatus = lastCandleForming && fetchAgeSeconds <= 30 ? 'LIVE' : 'HISTORICAL';
      } else if (fetchAgeSeconds <= 25 && !isCandleStale) {
        dataStatus = 'LIVE';
      } else if (fetchAgeSeconds <= 60) {
        dataStatus = 'DELAYED';
      } else {
        dataStatus = 'STALE';
      }
    } else if (isCandleStale || (timeframe === '1d' || timeframe === '1w') && !lastCandleForming) {
      dataStatus = 'HISTORICAL';
    } else if (fromCache && fetchAgeSeconds > 120) {
      dataStatus = 'HISTORICAL';
    } else {
      dataStatus = 'DELAYED';
    }
  }

  if (dataStatus === 'STALE') {
    notes.push(`Data is stale (last update ${Number.isFinite(fetchAgeSeconds) ? `${fetchAgeSeconds}s` : 'unknown'} ago).`);
  } else if (dataStatus === 'HISTORICAL') {
    notes.push('Data reflects completed historical sessions rather than an active live stream.');
  } else if (dataStatus === 'DELAYED') {
    notes.push('Quotes/candles are polled from REST and may be delayed.');
  }

  const staleAgeSeconds = Number.isFinite(fetchAgeSeconds)
    ? fetchAgeSeconds
    : Number.isFinite(candleAgeSeconds)
      ? candleAgeSeconds
      : -1;

  const report: DataValidationReport = {
    symbolVerified,
    providerVerified,
    timeframeVerified: true,
    validTimestamps: validTimestamps && normalized.length > 0,
    ohlcIntegrityValid: invalidCandlesDropped === 0 && normalized.length > 0,
    invalidCandlesDropped,
    duplicatesRemoved,
    missingCandleGaps,
    isStale,
    staleAgeSeconds,
    lastCandleForming,
    notes,
  };

  return { candles: normalized, report, dataStatus };
}
