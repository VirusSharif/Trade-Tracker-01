import type { Candle, MarketSymbolMeta, Ticker24h, Timeframe } from '../../src/types/trading.ts';
import { rateLimiter } from '../rateLimiter.ts';
import type { ProviderFetchResult } from './binanceProvider.ts';

const ALPHA_VANTAGE_BASE = 'https://www.alphavantage.co/query';

export function isAlphaVantageConfigured(): boolean {
  return Boolean(process.env.ALPHA_VANTAGE_API_KEY && process.env.ALPHA_VANTAGE_API_KEY.trim().length > 0);
}

function getApiKey(): string {
  const key = process.env.ALPHA_VANTAGE_API_KEY?.trim();
  if (!key) {
    throw new Error(
      'Alpha Vantage API key not configured. Add ALPHA_VANTAGE_API_KEY in Settings > Secrets for optional fallback data (25 req/day free tier).'
    );
  }
  return key;
}

async function fetchAlphaVantageJson(url: string, timeoutMs = 12_000): Promise<Record<string, unknown>> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: 'application/json', 'User-Agent': 'TradeTracker/2.1' },
    });
    if (!res.ok) {
      throw new Error(`Alpha Vantage HTTP ${res.status}`);
    }
    const json = (await res.json()) as Record<string, unknown>;
    if (typeof json['Note'] === 'string') {
      throw new Error(`Alpha Vantage rate limit: ${json['Note']}`);
    }
    if (typeof json['Information'] === 'string') {
      throw new Error(`Alpha Vantage notice: ${json['Information']}`);
    }
    if (typeof json['Error Message'] === 'string') {
      throw new Error(`Alpha Vantage error: ${json['Error Message']}`);
    }
    return json;
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchAlphaVantageKlines(
  meta: MarketSymbolMeta,
  timeframe: Timeframe
): Promise<ProviderFetchResult<Candle[]>> {
  if (timeframe !== '1d' && timeframe !== '1w') {
    throw new Error(
      `Alpha Vantage free tier supports Daily (1D) candles only. Switch timeframe to 1D or configure Twelve Data / Binance for ${timeframe}.`
    );
  }
  if (!meta.alphaVantageSymbol) {
    throw new Error(`Alpha Vantage does not support ${meta.displaySymbol}.`);
  }

  const apiKey = getApiKey();
  const cacheKey = `alphavantage:daily:${meta.symbol}:${timeframe}`;
  const cached = rateLimiter.getCached<Candle[]>(cacheKey, 'alphavantage');
  if (cached?.fresh) {
    return { value: cached.value, fetchedAt: cached.storedAt, fromCache: true };
  }

  const fetchedAt = Date.now();
  const candles = await rateLimiter.execute('alphavantage', cacheKey, async () => {
    let url = '';
    let seriesKey = '';
    if (meta.assetClass === 'STOCKS') {
      url = `${ALPHA_VANTAGE_BASE}?function=TIME_SERIES_DAILY&symbol=${encodeURIComponent(meta.alphaVantageSymbol!)}&outputsize=compact&apikey=${encodeURIComponent(apiKey)}`;
      seriesKey = 'Time Series (Daily)';
    } else if (meta.assetClass === 'FOREX') {
      url = `${ALPHA_VANTAGE_BASE}?function=FX_DAILY&from_symbol=${encodeURIComponent(meta.base)}&to_symbol=${encodeURIComponent(meta.quote)}&outputsize=compact&apikey=${encodeURIComponent(apiKey)}`;
      seriesKey = 'Time Series FX (Daily)';
    } else {
      url = `${ALPHA_VANTAGE_BASE}?function=DIGITAL_CURRENCY_DAILY&symbol=${encodeURIComponent(meta.base)}&market=USD&apikey=${encodeURIComponent(apiKey)}`;
      seriesKey = 'Time Series (Digital Currency Daily)';
    }

    const json = await fetchAlphaVantageJson(url);
    const series = json[seriesKey] as Record<string, Record<string, string>> | undefined;
    if (!series || typeof series !== 'object') {
      throw new Error(`Alpha Vantage returned no daily series for ${meta.displaySymbol}.`);
    }

    const out: Candle[] = [];
    for (const [dateStr, row] of Object.entries(series)) {
      const time = Math.floor(Date.parse(`${dateStr}T00:00:00Z`) / 1000);
      const open = Number(row['1. open'] ?? row['1a. open (USD)']);
      const high = Number(row['2. high'] ?? row['2a. high (USD)']);
      const low = Number(row['3. low'] ?? row['3a. low (USD)']);
      const close = Number(row['4. close'] ?? row['4a. close (USD)']);
      const volume = Number(row['5. volume'] ?? 0);
      out.push({ time, open, high, low, close, volume });
    }
    return out;
  });

  rateLimiter.setCached(cacheKey, candles, 6 * 60 * 60 * 1000, fetchedAt);
  return { value: candles, fetchedAt, fromCache: false };
}

export async function fetchAlphaVantageQuote(
  meta: MarketSymbolMeta
): Promise<ProviderFetchResult<Ticker24h>> {
  if (!meta.alphaVantageSymbol) {
    throw new Error(`Alpha Vantage does not support ${meta.displaySymbol}.`);
  }
  const apiKey = getApiKey();
  const cacheKey = `alphavantage:quote:${meta.symbol}`;
  const cached = rateLimiter.getCached<Ticker24h>(cacheKey, 'alphavantage');
  if (cached?.fresh) {
    return { value: cached.value, fetchedAt: cached.storedAt, fromCache: true };
  }

  const fetchedAt = Date.now();
  const ticker = await rateLimiter.execute('alphavantage', cacheKey, async () => {
    if (meta.assetClass === 'FOREX') {
      const url = `${ALPHA_VANTAGE_BASE}?function=CURRENCY_EXCHANGE_RATE&from_currency=${encodeURIComponent(meta.base)}&to_currency=${encodeURIComponent(meta.quote)}&apikey=${encodeURIComponent(apiKey)}`;
      const json = await fetchAlphaVantageJson(url);
      const rate = json['Realtime Currency Exchange Rate'] as Record<string, string> | undefined;
      const price = Number(rate?.['5. Exchange Rate']);
      if (!Number.isFinite(price) || price <= 0) {
        throw new Error(`Alpha Vantage returned no exchange rate for ${meta.displaySymbol}.`);
      }
      const rawUpdated = rate?.['6. Last Refreshed'];
      const parsedMs = rawUpdated ? Date.parse(`${rawUpdated.replace(' ', 'T')}Z`) : NaN;
      const updatedAt = Number.isFinite(parsedMs) ? parsedMs : fetchedAt;
      return {
        symbol: meta.symbol,
        displaySymbol: meta.displaySymbol,
        assetClass: meta.assetClass,
        price,
        priceChange: 0,
        priceChangePercent: 0,
        highPrice: price,
        lowPrice: price,
        volume: 0,
        quoteVolume: 0,
        openPrice: price,
        weightedAvgPrice: price,
        count: 0,
        marketStatus: 'DELAYED' as const,
        dataStatus: 'DELAYED' as const,
        provider: 'alphavantage' as const,
        source: 'Alpha Vantage FX Reference',
        updatedAt,
      };
    }

    const sym = meta.assetClass === 'CRYPTO' ? `${meta.base}USD` : meta.alphaVantageSymbol!;
    const url = `${ALPHA_VANTAGE_BASE}?function=GLOBAL_QUOTE&symbol=${encodeURIComponent(sym)}&apikey=${encodeURIComponent(apiKey)}`;
    const json = await fetchAlphaVantageJson(url);
    const q = json['Global Quote'] as Record<string, string> | undefined;
    const price = Number(q?.['05. price']);
    if (!Number.isFinite(price) || price <= 0) {
      throw new Error(`Alpha Vantage returned no quote for ${meta.displaySymbol}.`);
    }
    const pctStr = (q?.['10. change percent'] || '0').replace('%', '');
    const latestDay = q?.['07. latest trading day'];
    const parsedDay = latestDay ? Date.parse(`${latestDay}T00:00:00Z`) : NaN;
    const updatedAt = Number.isFinite(parsedDay) ? parsedDay : fetchedAt;
    return {
      symbol: meta.symbol,
      displaySymbol: meta.displaySymbol,
      assetClass: meta.assetClass,
      price,
      priceChange: Number(q?.['09. change']) || 0,
      priceChangePercent: Number(pctStr) || 0,
      highPrice: Number(q?.['03. high']) || price,
      lowPrice: Number(q?.['04. low']) || price,
      volume: Number(q?.['06. volume']) || 0,
      quoteVolume: 0,
      openPrice: Number(q?.['02. open']) || price,
      weightedAvgPrice: price,
      count: 0,
      marketStatus: 'HISTORICAL' as const,
      dataStatus: 'HISTORICAL' as const,
      provider: 'alphavantage' as const,
      source: 'Alpha Vantage Global Quote (Free Tier)',
      updatedAt,
    };
  });

  rateLimiter.setCached(cacheKey, ticker, 10 * 60 * 1000, ticker.updatedAt);
  return { value: ticker, fetchedAt: ticker.updatedAt, fromCache: false };
}

export async function testAlphaVantageConnection(): Promise<{ ok: boolean; samplePrice?: number; message: string }> {
  if (!isAlphaVantageConfigured()) {
    return {
      ok: false,
      message: 'Missing ALPHA_VANTAGE_API_KEY in server environment. Configure it in Settings > Secrets.',
    };
  }
  const apiKey = getApiKey();
  const json = await rateLimiter.execute(
    'alphavantage',
    'alphavantage:test',
    () =>
      fetchAlphaVantageJson(
        `${ALPHA_VANTAGE_BASE}?function=CURRENCY_EXCHANGE_RATE&from_currency=EUR&to_currency=USD&apikey=${encodeURIComponent(apiKey)}`
      ),
    { bypassCooldown: true }
  );
  const rate = json['Realtime Currency Exchange Rate'] as Record<string, string> | undefined;
  const price = Number(rate?.['5. Exchange Rate']);
  if (!Number.isFinite(price) || price <= 0) {
    return { ok: false, message: 'Alpha Vantage responded without a valid EUR/USD reference rate.' };
  }
  return {
    ok: true,
    samplePrice: price,
    message: `Connected to Alpha Vantage API (EUR/USD ${price.toFixed(5)}).`,
  };
}
