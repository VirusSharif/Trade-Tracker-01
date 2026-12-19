import type { Candle, MarketSymbolMeta, Ticker24h, Timeframe } from '../../src/types/trading.ts';
import { TIMEFRAMES } from '../../src/lib/markets.ts';
import { rateLimiter } from '../rateLimiter.ts';
import type { ProviderFetchResult } from './binanceProvider.ts';

const TWELVE_DATA_BASE = 'https://api.twelvedata.com';

export function isTwelveDataConfigured(): boolean {
  return Boolean(process.env.TWELVE_DATA_API_KEY && process.env.TWELVE_DATA_API_KEY.trim().length > 0);
}

function getApiKey(): string {
  const key = process.env.TWELVE_DATA_API_KEY?.trim();
  if (!key) {
    throw new Error(
      'Twelve Data API key not configured. Add TWELVE_DATA_API_KEY in Settings > Secrets to enable Forex and Stock feeds.'
    );
  }
  return key;
}

function intervalFor(tf: Timeframe): string {
  return TIMEFRAMES.find((t) => t.value === tf)?.twelveDataInterval || '1h';
}

function parseTwelveDataTimeUtc(raw: string): number {
  const trimmed = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return Math.floor(Date.parse(`${trimmed}T00:00:00Z`) / 1000);
  }
  const iso = trimmed.replace(' ', 'T');
  const withZ = iso.endsWith('Z') ? iso : `${iso}Z`;
  return Math.floor(Date.parse(withZ) / 1000);
}

async function fetchTwelveDataJson(url: string, timeoutMs = 10_000): Promise<Record<string, unknown>> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: 'application/json', 'User-Agent': 'TradeTracker/2.1' },
    });
    if (res.status === 429) {
      throw new Error('Twelve Data rate limit reached (HTTP 429). Free tier allows 8 requests/minute.');
    }
    const json = (await res.json()) as Record<string, unknown>;
    if (json.status === 'error' || json.code === 429 || json.code === 401 || json.code === 403) {
      const msg = typeof json.message === 'string' ? json.message : `Twelve Data error (${json.code ?? res.status})`;
      throw new Error(msg);
    }
    if (!res.ok) {
      throw new Error(`Twelve Data HTTP ${res.status}`);
    }
    return json;
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchTwelveDataQuote(
  meta: MarketSymbolMeta
): Promise<ProviderFetchResult<Ticker24h>> {
  if (!meta.twelveDataSymbol) {
    throw new Error(`Twelve Data mapping is not configured for ${meta.displaySymbol}.`);
  }
  const apiKey = getApiKey();
  const cacheKey = `twelvedata:quote:${meta.twelveDataSymbol}`;
  const cached = rateLimiter.getCached<Ticker24h>(cacheKey, 'twelvedata');
  if (cached?.fresh) {
    return { value: cached.value, fetchedAt: cached.storedAt, fromCache: true };
  }

  const fetchedAt = Date.now();
  const ticker = await rateLimiter.execute('twelvedata', cacheKey, async () => {
    const url = `${TWELVE_DATA_BASE}/quote?symbol=${encodeURIComponent(meta.twelveDataSymbol!)}&apikey=${encodeURIComponent(apiKey)}`;
    const r = await fetchTwelveDataJson(url);
    const price = Number(r.close ?? r.price);
    if (!Number.isFinite(price) || price <= 0) {
      throw new Error(`Twelve Data returned no valid quote for ${meta.displaySymbol}.`);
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

  rateLimiter.setCached(cacheKey, ticker, 45_000, ticker.updatedAt);
  return { value: ticker, fetchedAt: ticker.updatedAt, fromCache: false };
}

export async function fetchTwelveDataKlines(
  meta: MarketSymbolMeta,
  timeframe: Timeframe,
  outputsize = 180
): Promise<ProviderFetchResult<Candle[]>> {
  if (!meta.twelveDataSymbol) {
    throw new Error(`Twelve Data does not support ${meta.displaySymbol}.`);
  }
  const apiKey = getApiKey();
  const safeSize = Math.max(50, Math.min(300, Math.floor(outputsize)));
  const interval = intervalFor(timeframe);
  const cacheKey = `twelvedata:ts:${meta.twelveDataSymbol}:${interval}:${safeSize}`;
  const cached = rateLimiter.getCached<Candle[]>(cacheKey, 'twelvedata');
  if (cached?.fresh) {
    return { value: cached.value, fetchedAt: cached.storedAt, fromCache: true };
  }

  const ttl = timeframe === '1d' || timeframe === '1w' ? 300_000 : timeframe === '4h' ? 120_000 : 60_000;
  const fetchedAt = Date.now();
  const candles = await rateLimiter.execute('twelvedata', cacheKey, async () => {
    const url = `${TWELVE_DATA_BASE}/time_series?symbol=${encodeURIComponent(meta.twelveDataSymbol!)}&interval=${encodeURIComponent(interval)}&outputsize=${safeSize}&timezone=UTC&apikey=${encodeURIComponent(apiKey)}`;
    const json = await fetchTwelveDataJson(url);
    const values = json.values;
    if (!Array.isArray(values) || values.length === 0) {
      throw new Error(`Twelve Data returned empty time series for ${meta.displaySymbol} (${timeframe}).`);
    }
    const out: Candle[] = [];
    for (const item of values) {
      if (!item || typeof item !== 'object') continue;
      const v = item as Record<string, unknown>;
      const t = typeof v.datetime === 'string' ? parseTwelveDataTimeUtc(v.datetime) : NaN;
      out.push({
        time: t,
        open: Number(v.open),
        high: Number(v.high),
        low: Number(v.low),
        close: Number(v.close),
        volume: Number(v.volume) || 0,
      });
    }
    return out;
  });

  rateLimiter.setCached(cacheKey, candles, ttl, fetchedAt);
  return { value: candles, fetchedAt, fromCache: false };
}

export async function testTwelveDataConnection(): Promise<{ ok: boolean; samplePrice?: number; message: string }> {
  if (!isTwelveDataConfigured()) {
    return {
      ok: false,
      message: 'Missing TWELVE_DATA_API_KEY in server environment. Configure it in Settings > Secrets.',
    };
  }
  const apiKey = getApiKey();
  const json = await rateLimiter.execute(
    'twelvedata',
    'twelvedata:test',
    () => fetchTwelveDataJson(`${TWELVE_DATA_BASE}/quote?symbol=EUR/USD&apikey=${encodeURIComponent(apiKey)}`),
    { bypassCooldown: true }
  );
  const price = Number(json.close ?? json.price);
  if (!Number.isFinite(price) || price <= 0) {
    return { ok: false, message: 'Twelve Data responded without a valid EUR/USD quote.' };
  }
  return {
    ok: true,
    samplePrice: price,
    message: `Connected to Twelve Data API (EUR/USD ${price.toFixed(5)}).`,
  };
}
