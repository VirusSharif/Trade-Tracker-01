import { TIMEFRAME_SECONDS } from './markets.ts';
import type { Candle, Timeframe } from '../types/trading.ts';

/**
 * Aligns a UTC Unix timestamp (in seconds) down to the exact opening boundary
 * of its candle for the given timeframe. Weekly candles align to Monday 00:00:00 UTC.
 */
export function alignTimestampToTimeframeUtc(tsSec: number, timeframe: Timeframe): number {
  const sec = Math.floor(tsSec);
  if (timeframe === '1w') {
    const d = new Date(sec * 1000);
    const day = d.getUTCDay(); // 0=Sun, 1=Mon, ...
    const diffToMon = (day + 6) % 7;
    const mondayUtcMs = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - diffToMon);
    return Math.floor(mondayUtcMs / 1000);
  }
  if (timeframe === '1d') {
    const d = new Date(sec * 1000);
    return Math.floor(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) / 1000);
  }
  const bucket = TIMEFRAME_SECONDS[timeframe];
  return Math.floor(sec / bucket) * bucket;
}

/**
 * Merges two OHLCV arrays, deduplicating strictly by UTC Unix second timestamp,
 * keeping the incoming bar when timestamps collide, and sorting ascending.
 */
export function mergeCandlesByTime(existing: Candle[], incoming: Candle[], maxBars = 300): Candle[] {
  const byTime = new Map<number, Candle>();
  for (const c of existing) {
    if (isValidCandleBar(c)) {
      byTime.set(Math.floor(c.time), { ...c, time: Math.floor(c.time) });
    }
  }
  for (const c of incoming) {
    if (isValidCandleBar(c)) {
      byTime.set(Math.floor(c.time), { ...c, time: Math.floor(c.time) });
    }
  }
  const sorted = Array.from(byTime.values()).sort((a, b) => a.time - b.time);
  return sorted.length > maxBars ? sorted.slice(-maxBars) : sorted;
}

export function isValidCandleBar(c: Candle | null | undefined): c is Candle {
  if (!c) return false;
  if (
    !Number.isFinite(c.time) ||
    c.time <= 946684800 ||
    !Number.isFinite(c.open) ||
    !Number.isFinite(c.high) ||
    !Number.isFinite(c.low) ||
    !Number.isFinite(c.close) ||
    c.open <= 0 ||
    c.high <= 0 ||
    c.low <= 0 ||
    c.close <= 0
  ) {
    return false;
  }
  const maxOC = Math.max(c.open, c.close);
  const minOC = Math.min(c.open, c.close);
  return c.high >= maxOC * 0.999999 && c.low <= minOC * 1.000001 && c.high >= c.low;
}

export interface TickMergeResult {
  candles: Candle[];
  updatedCandle: Candle;
  isNewCandle: boolean;
  hasGap: boolean;
}

/**
 * Applies a single verified live price tick to an existing UTC candle array.
 * - Updates high/low/close (and optional volume delta) of the active UTC bar.
 * - Opens a new candle when the tick enters a strictly newer UTC bucket.
 * - Never fabricates intermediate missing candles if there was a time gap.
 * - Never creates candles out of thin air when history is empty.
 */
export function applyLiveTickToCandleSeries(
  candles: Candle[],
  timeframe: Timeframe,
  price: number,
  tickTsSec: number,
  options?: { volumeDelta?: number; maxBars?: number }
): TickMergeResult | null {
  if (!Array.isArray(candles) || candles.length === 0) return null;
  if (!Number.isFinite(price) || price <= 0) return null;
  if (!Number.isFinite(tickTsSec) || tickTsSec <= 946684800) return null;

  const bucketTime = alignTimestampToTimeframeUtc(tickTsSec, timeframe);
  const last = candles[candles.length - 1];
  const maxBars = options?.maxBars ?? 300;
  const volDelta =
    options?.volumeDelta && Number.isFinite(options.volumeDelta) && options.volumeDelta > 0
      ? options.volumeDelta
      : 0;

  if (bucketTime < last.time) {
    // Late out-of-order tick for an older bar; ignore to keep chart monotonic and non-repainting
    return null;
  }

  if (bucketTime === last.time) {
    const updatedCandle: Candle = {
      time: last.time,
      open: last.open,
      high: Math.max(last.high, price),
      low: Math.min(last.low, price),
      close: price,
      volume: last.volume + volDelta,
    };
    const next = candles.slice();
    next[next.length - 1] = updatedCandle;
    return { candles: next, updatedCandle, isNewCandle: false, hasGap: false };
  }

  // Tick entered a newer UTC candle bucket
  const expectedStep = TIMEFRAME_SECONDS[timeframe];
  const hasGap = bucketTime - last.time > expectedStep * 1.5;
  const newCandle: Candle = {
    time: bucketTime,
    open: price,
    high: price,
    low: price,
    close: price,
    volume: volDelta,
  };
  const next = [...candles, newCandle];
  return {
    candles: next.length > maxBars ? next.slice(-maxBars) : next,
    updatedCandle: newCandle,
    isNewCandle: true,
    hasGap,
  };
}
