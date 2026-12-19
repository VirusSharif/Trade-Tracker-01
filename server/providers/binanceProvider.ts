import { MARKET_MAP } from '../../src/lib/markets.ts';
import type {
  Candle,
  MarketSymbolMeta,
  OrderBookLevel,
  OrderBookSnapshot,
  Ticker24h,
  Timeframe,
} from '../../src/types/trading.ts';
import { rateLimiter } from '../rateLimiter.ts';

export const BINANCE_REST_BASE = 'https://data-api.binance.vision';
export const BINANCE_WS_BASE = 'wss://data-stream.binance.vision';

export interface ProviderFetchResult<T> {
  value: T;
  fetchedAt: number;
  fromCache: boolean;
}

async function fetchBinanceJson(url: string, timeoutMs = 8000): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: 'application/json', 'User-Agent': 'TradeTracker/2.1' },
    });
    if (res.status === 429 || res.status === 418) {
      throw new Error(`Binance rate limit reached (HTTP ${res.status}).`);
    }
    if (!res.ok) {
      throw new Error(`Binance HTTP ${res.status}`);
    }
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchBinanceTickers(
  markets: MarketSymbolMeta[]
): Promise<ProviderFetchResult<Ticker24h[]>> {
  const supported = markets.filter((m) => Boolean(m.binanceSymbol));
  if (supported.length === 0) return { value: [], fetchedAt: 0, fromCache: false };

  const cacheKey = `binance:tickers:${supported.map((m) => m.binanceSymbol).join(',')}`;
  const cached = rateLimiter.getCached<Ticker24h[]>(cacheKey, 'binance');
  if (cached?.fresh) {
    return { value: cached.value, fetchedAt: cached.storedAt, fromCache: true };
  }

  const symbolsParam = encodeURIComponent(JSON.stringify(supported.map((m) => m.binanceSymbol)));
  const fetchedAt = Date.now();
  const data = await rateLimiter.execute('binance', cacheKey, async () => {
    const raw = await fetchBinanceJson(`${BINANCE_REST_BASE}/api/v3/ticker/24hr?symbols=${symbolsParam}`);
    if (!Array.isArray(raw)) throw new Error('Unexpected Binance ticker payload');

    const out: Ticker24h[] = [];
    for (const item of raw) {
      if (!item || typeof item !== 'object') continue;
      const r = item as Record<string, unknown>;
      const sym = String(r.symbol || '');
      const meta = MARKET_MAP.get(sym);
      if (!meta) continue;
      const price = Number(r.lastPrice);
      if (!Number.isFinite(price) || price <= 0) continue;
      const closeTime = Number(r.closeTime);
      const exchangeTime = Number.isFinite(closeTime) && closeTime > 0 ? closeTime : undefined;
      const ts = exchangeTime && exchangeTime <= Date.now() + 60_000 ? exchangeTime : Date.now();
      out.push({
        symbol: meta.symbol,
        displaySymbol: meta.displaySymbol,
        assetClass: meta.assetClass,
        price,
        priceChange: Number(r.priceChange) || 0,
        priceChangePercent: Number(r.priceChangePercent) || 0,
        highPrice: Number(r.highPrice) || price,
        lowPrice: Number(r.lowPrice) || price,
        volume: Number(r.volume) || 0,
        quoteVolume: Number(r.quoteVolume) || 0,
        openPrice: Number(r.openPrice) || price,
        weightedAvgPrice: Number(r.weightedAvgPrice) || price,
        count: Number(r.count) || 0,
        marketStatus: 'OPEN',
        dataStatus: 'LIVE',
        provider: 'binance',
        source: 'Binance Vision API (data-api.binance.vision)',
        updatedAt: ts,
        exchangeTime,
      });
    }
    if (out.length === 0) throw new Error('Binance returned zero valid tickers');
    return out;
  });

  const storedAt = Math.min(fetchedAt, Date.now());
  rateLimiter.setCached(cacheKey, data, 10_000, storedAt);
  return { value: data, fetchedAt: storedAt, fromCache: false };
}

export async function fetchBinanceKlines(
  meta: MarketSymbolMeta,
  timeframe: Timeframe,
  limit = 260
): Promise<ProviderFetchResult<Candle[]>> {
  if (!meta.binanceSymbol) {
    throw new Error(`Binance does not support ${meta.displaySymbol}.`);
  }
  const safeLimit = Math.max(50, Math.min(500, Math.floor(limit)));
  const cacheKey = `binance:klines:${meta.binanceSymbol}:${timeframe}:${safeLimit}`;
  const cached = rateLimiter.getCached<Candle[]>(cacheKey, 'binance');
  if (cached?.fresh) {
    return { value: cached.value, fetchedAt: cached.storedAt, fromCache: true };
  }

  const ttl = timeframe === '1m' ? 5_000 : timeframe === '5m' ? 10_000 : timeframe === '15m' ? 15_000 : 25_000;
  const fetchedAt = Date.now();
  const candles = await rateLimiter.execute('binance', cacheKey, async () => {
    const url = `${BINANCE_REST_BASE}/api/v3/klines?symbol=${encodeURIComponent(meta.binanceSymbol!)}&interval=${encodeURIComponent(timeframe)}&limit=${safeLimit}`;
    const raw = await fetchBinanceJson(url);
    if (!Array.isArray(raw)) throw new Error('Unexpected Binance klines payload');
    const out: Candle[] = [];
    for (const row of raw) {
      if (!Array.isArray(row) || row.length < 6) continue;
      out.push({
        time: Math.floor(Number(row[0]) / 1000),
        open: Number(row[1]),
        high: Number(row[2]),
        low: Number(row[3]),
        close: Number(row[4]),
        volume: Number(row[5]),
      });
    }
    return out;
  });

  rateLimiter.setCached(cacheKey, candles, ttl, fetchedAt);
  return { value: candles, fetchedAt, fromCache: false };
}

export async function fetchBinanceOrderBook(
  meta: MarketSymbolMeta,
  limit = 10
): Promise<ProviderFetchResult<OrderBookSnapshot>> {
  if (!meta.binanceSymbol) {
    throw new Error(`Order book depth is only available on Binance for supported crypto pairs.`);
  }
  const safeLimit = Math.min(20, Math.max(5, limit));
  const cacheKey = `binance:depth:${meta.binanceSymbol}:${safeLimit}`;
  const cached = rateLimiter.getCached<OrderBookSnapshot>(cacheKey, 'binance');
  if (cached?.fresh) {
    return { value: cached.value, fetchedAt: cached.storedAt, fromCache: true };
  }

  const fetchedAt = Date.now();
  const snapshot = await rateLimiter.execute('binance', cacheKey, async () => {
    const raw = (await fetchBinanceJson(
      `${BINANCE_REST_BASE}/api/v3/depth?symbol=${encodeURIComponent(meta.binanceSymbol!)}&limit=${safeLimit}`
    )) as { bids?: [string, string][]; asks?: [string, string][]; lastUpdateId?: number };

    const parseSide = (side?: [string, string][]): OrderBookLevel[] => {
      if (!Array.isArray(side)) return [];
      let cumulative = 0;
      return side.map(([p, q]) => {
        const price = Number(p) || 0;
        const quantity = Number(q) || 0;
        cumulative += quantity;
        return { price, quantity, total: cumulative };
      });
    };

    const bids = parseSide(raw.bids);
    const asks = parseSide(raw.asks);
    const bestBid = bids[0]?.price || 0;
    const bestAsk = asks[0]?.price || 0;
    const spread = bestBid > 0 && bestAsk > 0 ? Number((bestAsk - bestBid).toFixed(8)) : 0;
    const spreadPct = bestBid > 0 ? (spread / bestBid) * 100 : 0;

    return {
      symbol: meta.symbol,
      provider: 'binance' as const,
      bids,
      asks,
      spread,
      spreadPct,
      lastUpdateId: raw.lastUpdateId,
      updatedAt: fetchedAt,
    };
  });

  rateLimiter.setCached(cacheKey, snapshot, 4_000, fetchedAt);
  return { value: snapshot, fetchedAt, fromCache: false };
}

export async function testBinanceConnection(): Promise<{ ok: boolean; samplePrice?: number; message: string }> {
  const raw = (await rateLimiter.execute(
    'binance',
    'binance:test',
    () => fetchBinanceJson(`${BINANCE_REST_BASE}/api/v3/ticker/price?symbol=BTCUSDT`),
    { bypassCooldown: true }
  )) as { price?: string };
  const price = Number(raw.price);
  if (!Number.isFinite(price) || price <= 0) {
    return { ok: false, message: 'Unexpected response from Binance Vision endpoint.' };
  }
  return {
    ok: true,
    samplePrice: price,
    message: `Connected to data-api.binance.vision (BTC/USDT $${price.toLocaleString('en-US')}).`,
  };
}
