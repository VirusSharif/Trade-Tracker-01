import type { Candle, MarketSymbolMeta, Ticker24h, Timeframe } from '../../src/types/trading.ts';
import { TIMEFRAME_SECONDS, TIMEFRAMES } from '../../src/lib/markets.ts';
import { applyLiveTickToCandleSeries, mergeCandlesByTime } from '../../src/lib/candleUtils.ts';
import { rateLimiter } from '../rateLimiter.ts';
import type { ProviderFetchResult } from './binanceProvider.ts';

export const TWELVE_DATA_BASE = 'https://api.twelvedata.com';
export const TWELVE_DATA_WS_URL = 'wss://ws.twelvedata.com/v1/quotes/price';

const ALL_TIMEFRAMES: Timeframe[] = ['1m', '5m', '15m', '30m', '1h', '4h', '1d', '1w'];

export class TwelveDataError extends Error {
  code: number;
  isRateLimit: boolean;
  isAuthError: boolean;
  isPlanRestricted: boolean;

  constructor(
    message: string,
    options?: {
      code?: number;
      isRateLimit?: boolean;
      isAuthError?: boolean;
      isPlanRestricted?: boolean;
    }
  ) {
    super(message);
    this.name = 'TwelveDataError';
    this.code = options?.code ?? 500;
    this.isRateLimit = Boolean(options?.isRateLimit);
    this.isAuthError = Boolean(options?.isAuthError);
    this.isPlanRestricted = Boolean(options?.isPlanRestricted);
  }
}

export interface TwelveDataKlineResult extends ProviderFetchResult<Candle[]> {
  incremental: boolean;
  delayMs: number | null;
  latestBarTime: number | null;
}

interface SeriesCacheEntry {
  candles: Candle[];
  fetchedAt: number; // Last successful upstream REST response timestamp (ms)
  lastTickAt: number; // Last verified WebSocket tick merged into this series (ms)
  ttlMs: number;
  targetSize: number;
}

// Persistent in-memory candle history cache keyed by `${twelveDataSymbol}:${timeframe}`.
// Allows incremental delta REST polling AND cross-timeframe live tick updates without re-fetching full history!
const seriesHistoryCache = new Map<string, SeriesCacheEntry>();

function seriesCacheKey(twelveDataSymbol: string, timeframe: Timeframe): string {
  return `${twelveDataSymbol.toUpperCase()}:${timeframe}`;
}

export function isTwelveDataConfigured(): boolean {
  return Boolean(process.env.TWELVE_DATA_API_KEY && process.env.TWELVE_DATA_API_KEY.trim().length > 0);
}

export function getTwelveDataApiKey(): string | null {
  const key = process.env.TWELVE_DATA_API_KEY?.trim();
  return key && key.length > 0 ? key : null;
}

function requireApiKey(): string {
  const key = getTwelveDataApiKey();
  if (!key) {
    throw new TwelveDataError(
      'Twelve Data API key not configured. Add TWELVE_DATA_API_KEY in Settings > Secrets to enable Forex, Metals (XAU/USD), and Stock feeds.',
      { code: 401, isAuthError: true }
    );
  }
  return key;
}

function intervalFor(tf: Timeframe): string {
  return TIMEFRAMES.find((t) => t.value === tf)?.twelveDataInterval || '1h';
}

function ttlForTimeframe(tf: Timeframe): number {
  switch (tf) {
    case '1m':
      return 25_000;
    case '5m':
      return 30_000;
    case '15m':
    case '30m':
      return 55_000;
    case '1h':
      return 60_000;
    case '4h':
      return 120_000;
    case '1d':
    case '1w':
      return 300_000;
  }
}

export function parseTwelveDataTimeUtc(raw: string): number {
  const trimmed = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    const ms = Date.parse(`${trimmed}T00:00:00Z`);
    return Number.isFinite(ms) ? Math.floor(ms / 1000) : NaN;
  }
  const iso = trimmed.replace(' ', 'T');
  const withZ = /(?:Z|[+-]\d{2}:\d{2})$/i.test(iso) ? iso : `${iso}Z`;
  const ms = Date.parse(withZ);
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : NaN;
}

function classifyTwelveDataApiError(message: string, rawCode: number): TwelveDataError {
  const lower = message.toLowerCase();
  const isRateLimit = rawCode === 429 || lower.includes('rate limit') || lower.includes('api credits');
  const isAuthError =
    rawCode === 401 ||
    lower.includes('apikey') ||
    lower.includes('api key') ||
    lower.includes('invalid api');
  const isPlanRestricted =
    rawCode === 403 ||
    lower.includes('plan') ||
    lower.includes('grow') ||
    lower.includes('pro') ||
    lower.includes('upgrade') ||
    lower.includes('not available on');
  return new TwelveDataError(message, {
    code: rawCode || 500,
    isRateLimit,
    isAuthError,
    isPlanRestricted,
  });
}

async function fetchTwelveDataJson(url: string, timeoutMs = 10_000): Promise<Record<string, unknown>> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: 'application/json', 'User-Agent': 'TradeTracker/2.2' },
    });
    if (res.status === 429) {
      throw new TwelveDataError(
        'Twelve Data rate limit reached (HTTP 429). Free Basic tier allows 8 credits/minute & 800/day.',
        { code: 429, isRateLimit: true }
      );
    }
    const json = (await res.json()) as Record<string, unknown>;
    const rawCode = typeof json.code === 'number' ? json.code : res.status;
    if (json.status === 'error' || rawCode === 429 || rawCode === 401 || rawCode === 403) {
      const msg =
        typeof json.message === 'string'
          ? json.message
          : `Twelve Data error (HTTP ${rawCode})`;
      throw classifyTwelveDataApiError(msg, rawCode);
    }
    if (!res.ok) {
      throw new TwelveDataError(`Twelve Data HTTP ${res.status}`, { code: res.status });
    }
    return json;
  } finally {
    clearTimeout(timer);
  }
}

function parseSeriesValues(values: unknown[]): Candle[] {
  const out: Candle[] = [];
  for (const item of values) {
    if (!item || typeof item !== 'object') continue;
    const v = item as Record<string, unknown>;
    const t = typeof v.datetime === 'string' ? parseTwelveDataTimeUtc(v.datetime) : NaN;
    if (!Number.isFinite(t) || t <= 946684800) continue;
    const open = Number(v.open);
    const high = Number(v.high);
    const low = Number(v.low);
    const close = Number(v.close);
    const volume = Number(v.volume);
    if (!Number.isFinite(open) || !Number.isFinite(high) || !Number.isFinite(low) || !Number.isFinite(close)) {
      continue;
    }
    out.push({
      time: t,
      open,
      high,
      low,
      close,
      volume: Number.isFinite(volume) && volume >= 0 ? volume : 0,
    });
  }
  return out;
}

/**
 * Merges a verified real-time Twelve Data price tick across ALL already-cached
 * timeframes (1m..1w) for that instrument so switching timeframes always shows
 * up-to-date forming candles without burning extra REST API credits.
 */
export function applyLiveTickToAllCachedTimeframes(
  twelveDataSymbol: string,
  price: number,
  tickTsSec: number,
  receivedAtMs = Date.now()
): Partial<Record<Timeframe, { candle: Candle; isNewCandle: boolean; hasGap: boolean }>> {
  const updated: Partial<Record<Timeframe, { candle: Candle; isNewCandle: boolean; hasGap: boolean }>> = {};
  if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(tickTsSec) || tickTsSec <= 946684800) {
    return updated;
  }
  for (const tf of ALL_TIMEFRAMES) {
    const key = seriesCacheKey(twelveDataSymbol, tf);
    const entry = seriesHistoryCache.get(key);
    if (!entry || entry.candles.length === 0) continue;
    const merged = applyLiveTickToCandleSeries(entry.candles, tf, price, tickTsSec, { maxBars: 300 });
    if (!merged) continue;
    entry.candles = merged.candles;
    entry.lastTickAt = receivedAtMs;
    updated[tf] = {
      candle: merged.updatedCandle,
      isNewCandle: merged.isNewCandle,
      hasGap: merged.hasGap,
    };
  }
  return updated;
}

export function clearTwelveDataHistoryCache(): void {
  seriesHistoryCache.clear();
}

export async function fetchTwelveDataQuote(
  meta: MarketSymbolMeta,
  forceRefresh = false
): Promise<ProviderFetchResult<Ticker24h> & { delayMs: number | null }> {
  if (!meta.twelveDataSymbol) {
    throw new TwelveDataError(`Twelve Data mapping is not configured for ${meta.displaySymbol}.`, {
      code: 400,
    });
  }
  const apiKey = requireApiKey();
  const cacheKey = `twelvedata:quote:${meta.twelveDataSymbol}`;
  const cached = rateLimiter.getCached<Ticker24h>(cacheKey, 'twelvedata');
  const minForceGapMs = 10_000;
  if (cached?.fresh && (!forceRefresh || Date.now() - cached.storedAt < minForceGapMs)) {
    const ageMs = cached.value.exchangeTime
      ? Math.max(0, Date.now() - cached.value.exchangeTime)
      : Math.max(0, Date.now() - cached.storedAt);
    return { value: cached.value, fetchedAt: cached.storedAt, fromCache: true, delayMs: ageMs };
  }

  const fetchedAt = Date.now();
  const ticker = await rateLimiter.execute('twelvedata', cacheKey, async () => {
    const url = `${TWELVE_DATA_BASE}/quote?symbol=${encodeURIComponent(meta.twelveDataSymbol!)}&apikey=${encodeURIComponent(apiKey)}`;
    const r = await fetchTwelveDataJson(url);
    const price = Number(r.close ?? r.price);
    if (!Number.isFinite(price) || price <= 0) {
      throw new TwelveDataError(`Twelve Data returned no valid quote for ${meta.displaySymbol}.`, {
        code: 502,
      });
    }
    const open = Number(r.open) || price;
    const isMarketOpen = r.is_market_open === true;
    const exchangeTsSec = Number(r.timestamp);
    const exchangeTime =
      Number.isFinite(exchangeTsSec) && exchangeTsSec > 946684800 ? exchangeTsSec * 1000 : undefined;
    const actualUpdatedAt = exchangeTime && exchangeTime <= Date.now() + 60_000 ? exchangeTime : fetchedAt;
    const ageSec = Math.max(0, Math.floor((Date.now() - actualUpdatedAt) / 1000));
    const dataStatus: Ticker24h['dataStatus'] = !isMarketOpen
      ? 'HISTORICAL'
      : ageSec > 900
        ? 'STALE'
        : 'DELAYED';
    return {
      symbol: meta.symbol,
      displaySymbol: meta.displaySymbol,
      assetClass: meta.assetClass,
      price,
      priceChange: Number(r.change) || price - open,
      priceChangePercent: Number(r.percent_change) || 0,
      highPrice: Number(r.high) || price,
      lowPrice: Number(r.low) || price,
      volume: Number(r.volume) || 0,
      quoteVolume: Number(r.volume) ? Number(r.volume) * price : 0,
      openPrice: open,
      weightedAvgPrice: price,
      count: 0,
      marketStatus: (isMarketOpen ? 'DELAYED' : 'HISTORICAL') as Ticker24h['marketStatus'],
      dataStatus,
      provider: 'twelvedata' as const,
      source:
        meta.assetClass === 'STOCKS'
          ? 'Twelve Data REST API (Free tier — delayed/EOD)'
          : 'Twelve Data REST API',
      updatedAt: actualUpdatedAt,
      exchangeTime,
    };
  });

  const delayMs = ticker.exchangeTime
    ? Math.max(0, Date.now() - ticker.exchangeTime)
    : Math.max(0, Date.now() - fetchedAt);
  rateLimiter.setCached(cacheKey, ticker, 30_000, fetchedAt);
  return { value: ticker, fetchedAt, fromCache: false, delayMs };
}

export async function fetchTwelveDataKlines(
  meta: MarketSymbolMeta,
  timeframe: Timeframe,
  outputsize = 260,
  forceRefresh = false
): Promise<TwelveDataKlineResult> {
  if (!meta.twelveDataSymbol) {
    throw new TwelveDataError(`Twelve Data does not support ${meta.displaySymbol}.`, { code: 400 });
  }
  const apiKey = requireApiKey();
  const safeSize = Math.max(50, Math.min(300, Math.floor(outputsize)));
  const interval = intervalFor(timeframe);
  const key = seriesCacheKey(meta.twelveDataSymbol, timeframe);
  const existing = seriesHistoryCache.get(key);
  const ttlMs = ttlForTimeframe(timeframe);
  const now = Date.now();
  const nowSec = Math.floor(now / 1000);
  const minForceGapMs = 10_000;

  // Return cached candles immediately if still within TTL (respecting Twelve Data API credit limits)
  if (
    existing &&
    existing.candles.length >= Math.min(50, safeSize) &&
    now - existing.fetchedAt < existing.ttlMs &&
    (!forceRefresh || now - existing.fetchedAt < minForceGapMs)
  ) {
    const lastTs = Math.max(existing.fetchedAt, existing.lastTickAt);
    const latestBar = existing.candles[existing.candles.length - 1];
    const barEndSec = latestBar ? latestBar.time + TIMEFRAME_SECONDS[timeframe] : 0;
    const delayMs = latestBar
      ? Math.max(0, now - Math.max(lastTs, Math.min(now, barEndSec * 1000)))
      : null;
    return {
      value: existing.candles,
      fetchedAt: lastTs,
      fromCache: true,
      incremental: false,
      delayMs,
      latestBarTime: latestBar?.time ?? null,
    };
  }

  // Decide between incremental delta fetch vs full historical initialization
  const lastExistingBar = existing?.candles[existing.candles.length - 1];
  const expectedStep = TIMEFRAME_SECONDS[timeframe];
  const gapBars = lastExistingBar ? (nowSec - lastExistingBar.time) / expectedStep : Infinity;
  const canIncremental =
    Boolean(existing) &&
    (existing?.candles.length ?? 0) >= Math.min(50, safeSize) &&
    gapBars <= 12;

  const requestSize = canIncremental ? 10 : safeSize;
  const dedupeKey = `twelvedata:ts:${meta.twelveDataSymbol}:${interval}:${canIncremental ? 'delta' : safeSize}`;
  const fetchedAt = Date.now();

  const mergedCandles = await rateLimiter.execute('twelvedata', dedupeKey, async () => {
    const url = `${TWELVE_DATA_BASE}/time_series?symbol=${encodeURIComponent(meta.twelveDataSymbol!)}&interval=${encodeURIComponent(interval)}&outputsize=${requestSize}&timezone=UTC&apikey=${encodeURIComponent(apiKey)}`;
    const json = await fetchTwelveDataJson(url);
    const values = json.values;
    if (!Array.isArray(values) || values.length === 0) {
      throw new TwelveDataError(
        `Twelve Data returned empty time series for ${meta.displaySymbol} (${timeframe}).`,
        { code: 502 }
      );
    }
    const parsed = parseSeriesValues(values);
    if (parsed.length === 0) {
      throw new TwelveDataError(
        `Twelve Data returned no valid UTC candles for ${meta.displaySymbol} (${timeframe}).`,
        { code: 502 }
      );
    }
    return canIncremental && existing
      ? mergeCandlesByTime(existing.candles, parsed, 300)
      : mergeCandlesByTime([], parsed, 300);
  });

  const lastBar = mergedCandles[mergedCandles.length - 1];
  seriesHistoryCache.set(key, {
    candles: mergedCandles,
    fetchedAt,
    lastTickAt: existing?.lastTickAt ?? 0,
    ttlMs,
    targetSize: Math.max(safeSize, existing?.targetSize ?? 0),
  });

  // Measure actual delay: for closed historical bars, age is relative to bar close time
  const latestBarCloseMs = lastBar ? (lastBar.time + expectedStep) * 1000 : 0;
  const isForming = Boolean(lastBar && nowSec >= lastBar.time && nowSec < lastBar.time + expectedStep);
  const delayMs = lastBar
    ? isForming
      ? Math.max(0, Date.now() - fetchedAt)
      : Math.max(0, Date.now() - latestBarCloseMs)
    : null;

  return {
    value: mergedCandles,
    fetchedAt,
    fromCache: false,
    incremental: canIncremental,
    delayMs,
    latestBarTime: lastBar?.time ?? null,
  };
}

export async function testTwelveDataConnection(
  sampleSymbol = 'XAU/USD'
): Promise<{ ok: boolean; samplePrice?: number; message: string }> {
  if (!isTwelveDataConfigured()) {
    return {
      ok: false,
      message: 'Missing TWELVE_DATA_API_KEY in server environment. Configure it in Settings > Secrets.',
    };
  }
  const apiKey = requireApiKey();
  const json = await rateLimiter.execute(
    'twelvedata',
    `twelvedata:test:${sampleSymbol}`,
    () =>
      fetchTwelveDataJson(
        `${TWELVE_DATA_BASE}/quote?symbol=${encodeURIComponent(sampleSymbol)}&apikey=${encodeURIComponent(apiKey)}`
      ),
    { bypassCooldown: true }
  );
  const price = Number(json.close ?? json.price);
  if (!Number.isFinite(price) || price <= 0) {
    return { ok: false, message: `Twelve Data responded without a valid ${sampleSymbol} quote.` };
  }
  const decimals = sampleSymbol.includes('XAU') || sampleSymbol.includes('XAG') ? 2 : 5;
  return {
    ok: true,
    samplePrice: price,
    message: `Connected to Twelve Data API (${sampleSymbol} ${price.toFixed(decimals)}).`,
  };
}
