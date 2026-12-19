import {
  CRYPTO_MARKETS,
  MARKET_MAP,
  TRACKED_MARKETS,
  VALID_TIMEFRAME_SET,
} from '../src/lib/markets.ts';
import type {
  Candle,
  InstrumentVerificationResult,
  MarketDataEnvelope,
  MarketSymbolMeta,
  OrderBookSnapshot,
  ProviderId,
  ProviderPreference,
  ProviderStatusInfo,
  ProviderTestResult,
  Ticker24h,
  Timeframe,
} from '../src/types/trading.ts';
import { classifyFeedFreshness, validateAndNormalizeCandles } from './dataValidator.ts';
import {
  BINANCE_REST_BASE,
  BINANCE_WS_BASE,
  fetchBinanceKlines,
  fetchBinanceOrderBook,
  fetchBinanceTickers,
  testBinanceConnection,
} from './providers/binanceProvider.ts';
import {
  fetchTwelveDataKlines,
  fetchTwelveDataQuote,
  isTwelveDataConfigured,
  testTwelveDataConnection,
} from './providers/twelveDataProvider.ts';
import {
  fetchAlphaVantageKlines,
  fetchAlphaVantageQuote,
  isAlphaVantageConfigured,
  testAlphaVantageConnection,
} from './providers/alphaVantageProvider.ts';
import { rateLimiter } from './rateLimiter.ts';

export function normalizeSymbol(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.trim().toUpperCase().replace('/', '');
  if (!/^[A-Z0-9]{2,20}$/.test(cleaned)) return null;
  return MARKET_MAP.has(cleaned) ? cleaned : null;
}

export function normalizeTimeframe(raw: unknown): Timeframe | null {
  if (typeof raw !== 'string') return null;
  const lower = raw.trim().toLowerCase() as Timeframe;
  return VALID_TIMEFRAME_SET.has(lower) ? lower : null;
}

export function normalizeProviderPref(raw: unknown): ProviderPreference {
  if (raw === 'binance' || raw === 'twelvedata' || raw === 'alphavantage') return raw;
  return 'auto';
}

function isProviderConfigured(id: ProviderId): boolean {
  if (id === 'binance') return true;
  if (id === 'twelvedata') return isTwelveDataConfigured();
  return isAlphaVantageConfigured();
}

function pickProviderChain(
  meta: MarketSymbolMeta,
  pref: ProviderPreference,
  timeframe: Timeframe
): ProviderId[] {
  if (pref !== 'auto') {
    return meta.supportedProviders.includes(pref) ? [pref] : [];
  }
  if (meta.assetClass === 'CRYPTO') {
    const chain: ProviderId[] = [];
    if (meta.supportedProviders.includes('binance')) chain.push('binance');
    if (meta.supportedProviders.includes('twelvedata') && isTwelveDataConfigured()) chain.push('twelvedata');
    if (
      (timeframe === '1d' || timeframe === '1w') &&
      meta.supportedProviders.includes('alphavantage') &&
      isAlphaVantageConfigured()
    ) {
      chain.push('alphavantage');
    }
    return chain;
  }
  // FOREX & STOCKS: Twelve Data primary, Alpha Vantage daily fallback
  const chain: ProviderId[] = [];
  if (meta.supportedProviders.includes('twelvedata')) chain.push('twelvedata');
  if (meta.supportedProviders.includes('alphavantage')) chain.push('alphavantage');
  return chain;
}

export function getProviderStatuses(): ProviderStatusInfo[] {
  const tdConfigured = isTwelveDataConfigured();
  const avConfigured = isAlphaVantageConfigured();

  const binanceUsage = rateLimiter.getUsage('binance');
  const tdUsage = rateLimiter.getUsage('twelvedata');
  const avUsage = rateLimiter.getUsage('alphavantage');

  const statusFor = (configured: boolean, usage: ProviderStatusInfo['usage']): ProviderStatusInfo['status'] => {
    if (!configured) return 'missing-key';
    if (usage.cooldownUntil) return 'rate-limited';
    if (usage.lastError) return 'error';
    return 'ready';
  };

  return [
    {
      id: 'binance',
      name: 'Binance Vision API',
      endpoint: BINANCE_REST_BASE,
      wsEndpoint: BINANCE_WS_BASE,
      requiresKey: false,
      configured: true,
      supportedAssetClasses: ['CRYPTO'],
      supportedTimeframes: ['1m', '5m', '15m', '30m', '1h', '4h', '1d', '1w'],
      capabilities: ['Live Tickers', 'Historical OHLCV', 'Order Book Depth', 'WebSocket Klines'],
      rateLimitNote: 'Public market data endpoints (throttled to 120 req/min). No API key required.',
      status: statusFor(true, binanceUsage),
      usage: binanceUsage,
    },
    {
      id: 'twelvedata',
      name: 'Twelve Data API',
      endpoint: 'https://api.twelvedata.com',
      requiresKey: true,
      envVarName: 'TWELVE_DATA_API_KEY',
      configured: tdConfigured,
      supportedAssetClasses: ['FOREX', 'STOCKS', 'CRYPTO'],
      supportedTimeframes: ['1m', '5m', '15m', '30m', '1h', '4h', '1d', '1w'],
      capabilities: ['Forex Quotes & OHLCV', 'Stock Quotes & OHLCV', 'Crypto Quotes (USD)'],
      rateLimitNote: 'Free Basic tier respected: 8 req/min, 800 req/day with intelligent caching.',
      status: statusFor(tdConfigured, tdUsage),
      usage: tdUsage,
      configurationHint: tdConfigured
        ? undefined
        : 'Add TWELVE_DATA_API_KEY in AI Studio Settings > Secrets (https://twelvedata.com/docs).',
    },
    {
      id: 'alphavantage',
      name: 'Alpha Vantage API',
      endpoint: 'https://www.alphavantage.co/query',
      requiresKey: true,
      envVarName: 'ALPHA_VANTAGE_API_KEY',
      configured: avConfigured,
      supportedAssetClasses: ['STOCKS', 'FOREX', 'CRYPTO'],
      supportedTimeframes: ['1d', '1w'],
      capabilities: ['Daily Historical Stocks', 'Daily FX Reference', 'Daily Crypto History'],
      rateLimitNote: 'Free tier strictly capped at 25 req/day & 5 req/min. Daily endpoints only (no premium intraday calls).',
      status: statusFor(avConfigured, avUsage),
      usage: avUsage,
      configurationHint: avConfigured
        ? undefined
        : 'Add ALPHA_VANTAGE_API_KEY in AI Studio Settings > Secrets (https://www.alphavantage.co/documentation/).',
    },
  ];
}

export function getInstrumentsWithAvailability(): MarketSymbolMeta[] {
  return TRACKED_MARKETS.map((m) => {
    const configuredProviders = m.supportedProviders.filter((p) => isProviderConfigured(p));
    const available = configuredProviders.length > 0;
    const activeProvider = configuredProviders[0] || null;
    let availabilityReason: string | undefined;
    if (!available) {
      if (m.supportedProviders.includes('twelvedata') && m.supportedProviders.includes('alphavantage')) {
        availabilityReason = 'Requires TWELVE_DATA_API_KEY (or ALPHA_VANTAGE_API_KEY for 1D fallback).';
      } else if (m.supportedProviders.includes('twelvedata')) {
        availabilityReason = 'Requires TWELVE_DATA_API_KEY in Settings > Secrets.';
      } else {
        availabilityReason = 'No configured provider supports this instrument.';
      }
    }
    return {
      ...m,
      available,
      activeProvider,
      availabilityReason,
    };
  });
}

export async function getTickersForAllMarkets(): Promise<MarketDataEnvelope<Ticker24h[]>> {
  const serverTime = Date.now();
  try {
    const res = await fetchBinanceTickers(CRYPTO_MARKETS);
    const dataStatus = classifyFeedFreshness(res.fetchedAt, serverTime, true, 'CRYPTO');
    const binanceTickers = res.value.map((t) => ({
      ...t,
      dataStatus,
      marketStatus: (dataStatus === 'LIVE' ? 'OPEN' : dataStatus) as Ticker24h['marketStatus'],
    }));
    // Include cached quotes from Twelve Data / Alpha Vantage if user already fetched them (avoid burning free quota automatically!)
    const extraQuotes: Ticker24h[] = [];
    for (const m of TRACKED_MARKETS) {
      if (m.assetClass === 'CRYPTO') continue;
      if (m.twelveDataSymbol) {
        const cachedTd = rateLimiter.getCached<Ticker24h>(`twelvedata:quote:${m.twelveDataSymbol}`, 'twelvedata');
        if (cachedTd?.value) {
          const st = classifyFeedFreshness(cachedTd.value.updatedAt, serverTime, false, m.assetClass);
          extraQuotes.push({ ...cachedTd.value, dataStatus: st });
        }
      } else if (m.alphaVantageSymbol) {
        const cachedAv = rateLimiter.getCached<Ticker24h>(`alphavantage:quote:${m.symbol}`, 'alphavantage');
        if (cachedAv?.value) {
          const st = classifyFeedFreshness(cachedAv.value.updatedAt, serverTime, false, m.assetClass);
          extraQuotes.push({ ...cachedAv.value, dataStatus: st });
        }
      }
    }
    const statusMap =
      dataStatus === 'LIVE' ? 'live' : dataStatus === 'STALE' ? 'stale' : dataStatus === 'DISCONNECTED' ? 'unavailable' : 'delayed';
    return {
      data: [...binanceTickers, ...extraQuotes],
      provider: 'binance',
      source: 'Binance Vision API (plus cached FX/Stock quotes when configured)',
      status: statusMap,
      dataStatus,
      isLive: dataStatus === 'LIVE',
      lastUpdated: res.fetchedAt,
      serverTime,
      fromCache: res.fromCache,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      data: [],
      provider: 'none',
      source: 'None',
      status: 'unavailable',
      dataStatus: 'DISCONNECTED',
      isLive: false,
      lastUpdated: 0,
      serverTime,
      warning: `Live crypto tickers unavailable: ${msg}`,
    };
  }
}

export async function getInstrumentQuote(
  symbol: string,
  pref: ProviderPreference = 'auto'
): Promise<MarketDataEnvelope<Ticker24h | null>> {
  const serverTime = Date.now();
  const meta = MARKET_MAP.get(symbol);
  if (!meta) {
    return {
      data: null,
      provider: 'none',
      source: 'None',
      status: 'unavailable',
      dataStatus: 'DISCONNECTED',
      isLive: false,
      lastUpdated: 0,
      serverTime,
      warning: `Unsupported instrument: ${symbol}`,
    };
  }

  const chain = pickProviderChain(meta, pref, '1d');
  if (chain.length === 0) {
    return {
      data: null,
      symbol: meta.symbol,
      displaySymbol: meta.displaySymbol,
      assetClass: meta.assetClass,
      provider: 'none',
      source: 'None',
      status: 'unavailable',
      dataStatus: 'DISCONNECTED',
      isLive: false,
      lastUpdated: 0,
      serverTime,
      limitation: `Selected provider (${pref}) does not support ${meta.displaySymbol}.`,
    };
  }

  let lastError = 'No configured provider returned a quote.';
  const missingKeys: string[] = [];
  for (const p of chain) {
    if (!isProviderConfigured(p)) {
      const envName = p === 'twelvedata' ? 'TWELVE_DATA_API_KEY' : 'ALPHA_VANTAGE_API_KEY';
      missingKeys.push(envName);
      lastError = `Missing ${missingKeys.join(' / ')} in Settings > Secrets to load ${meta.displaySymbol}.`;
      continue;
    }
    try {
      let quote: Ticker24h | null = null;
      let fetchedAt = 0;
      let fromCache = false;
      if (p === 'binance') {
        const res = await fetchBinanceTickers([meta]);
        quote = res.value[0] || null;
        fetchedAt = res.fetchedAt;
        fromCache = res.fromCache;
      } else if (p === 'twelvedata') {
        const res = await fetchTwelveDataQuote(meta);
        quote = res.value;
        fetchedAt = res.fetchedAt;
        fromCache = res.fromCache;
      } else {
        const res = await fetchAlphaVantageQuote(meta);
        quote = res.value;
        fetchedAt = res.fetchedAt;
        fromCache = res.fromCache;
      }
      if (quote) {
        const dataStatus = classifyFeedFreshness(
          quote.updatedAt || fetchedAt,
          serverTime,
          p === 'binance',
          meta.assetClass
        );
        const normalizedQuote: Ticker24h = {
          ...quote,
          dataStatus,
          marketStatus: (dataStatus === 'LIVE' ? 'OPEN' : dataStatus) as Ticker24h['marketStatus'],
        };
        return {
          data: normalizedQuote,
          symbol: meta.symbol,
          displaySymbol: meta.displaySymbol,
          assetClass: meta.assetClass,
          provider: p,
          source: normalizedQuote.source,
          status:
            dataStatus === 'LIVE'
              ? 'live'
              : dataStatus === 'STALE'
                ? 'stale'
                : dataStatus === 'DISCONNECTED'
                  ? 'unavailable'
                  : 'delayed',
          dataStatus,
          isLive: dataStatus === 'LIVE',
          lastUpdated: normalizedQuote.updatedAt || fetchedAt,
          serverTime,
          fromCache,
        };
      }
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }
  }

  return {
    data: null,
    symbol: meta.symbol,
    displaySymbol: meta.displaySymbol,
    assetClass: meta.assetClass,
    provider: 'none',
    source: 'None',
    status: 'unavailable',
    dataStatus: 'DISCONNECTED',
    isLive: false,
    lastUpdated: 0,
    serverTime,
    warning: lastError,
  };
}

export async function getMarketKlines(
  symbol: string,
  timeframe: Timeframe,
  limit = 260,
  pref: ProviderPreference = 'auto'
): Promise<MarketDataEnvelope<Candle[]>> {
  const serverTime = Date.now();
  const meta = MARKET_MAP.get(symbol);
  if (!meta) {
    return {
      data: [],
      provider: 'none',
      source: 'None',
      status: 'unavailable',
      dataStatus: 'DISCONNECTED',
      isLive: false,
      lastUpdated: 0,
      serverTime,
      warning: `Invalid or unsupported symbol: ${symbol}`,
    };
  }

  const chain = pickProviderChain(meta, pref, timeframe);
  if (chain.length === 0) {
    return {
      data: [],
      symbol: meta.symbol,
      displaySymbol: meta.displaySymbol,
      assetClass: meta.assetClass,
      timeframe,
      provider: 'none',
      source: 'None',
      status: 'unavailable',
      dataStatus: 'DISCONNECTED',
      isLive: false,
      lastUpdated: 0,
      serverTime,
      limitation: `Provider "${pref}" does not support ${meta.displaySymbol}. Choose another provider or switch to Auto.`,
    };
  }

  let lastError = 'No configured provider available for this instrument.';
  let limitation: string | undefined;
  const missingKeys: string[] = [];

  for (const p of chain) {
    if (!isProviderConfigured(p)) {
      const envName = p === 'twelvedata' ? 'TWELVE_DATA_API_KEY' : 'ALPHA_VANTAGE_API_KEY';
      missingKeys.push(envName);
      lastError = `Missing ${missingKeys.join(' (primary) or ')} in Settings > Secrets to load ${meta.displaySymbol}.`;
      continue;
    }

    try {
      let rawCandles: Candle[] = [];
      let fetchedAt = 0;
      let fromCache = false;
      let sourceLabel = '';
      let supportsLive = false;

      if (p === 'binance') {
        const res = await fetchBinanceKlines(meta, timeframe, limit);
        rawCandles = res.value;
        fetchedAt = res.fetchedAt;
        fromCache = res.fromCache;
        sourceLabel = 'Binance Vision API (data-api.binance.vision)';
        supportsLive = true;
      } else if (p === 'twelvedata') {
        const res = await fetchTwelveDataKlines(meta, timeframe, limit);
        rawCandles = res.value;
        fetchedAt = res.fetchedAt;
        fromCache = res.fromCache;
        sourceLabel =
          meta.assetClass === 'STOCKS'
            ? 'Twelve Data API (Free tier — delayed/EOD)'
            : 'Twelve Data API (REST Time Series)';
        supportsLive = false;
      } else {
        if (timeframe !== '1d' && timeframe !== '1w') {
          limitation = `Alpha Vantage free tier supports Daily (1D) candles only — not ${timeframe}.`;
          lastError = limitation;
          continue;
        }
        const res = await fetchAlphaVantageKlines(meta, timeframe);
        rawCandles = res.value;
        fetchedAt = res.fetchedAt;
        fromCache = res.fromCache;
        sourceLabel = 'Alpha Vantage API (Daily Free Tier)';
        supportsLive = false;
      }

      const validated = validateAndNormalizeCandles({
        candles: rawCandles,
        timeframe,
        assetClass: meta.assetClass,
        symbolVerified: true,
        providerVerified: true,
        providerSupportsLive: supportsLive,
        fetchedAtMs: fetchedAt,
        nowMs: serverTime,
      });

      if (validated.candles.length === 0) {
        throw new Error(`All candles from ${sourceLabel} failed OHLCV validation checks.`);
      }

      const statusMap =
        validated.dataStatus === 'LIVE'
          ? 'live'
          : validated.dataStatus === 'STALE'
            ? 'stale'
            : validated.dataStatus === 'DISCONNECTED'
              ? 'unavailable'
              : 'delayed';

      return {
        data: validated.candles,
        symbol: meta.symbol,
        displaySymbol: meta.displaySymbol,
        assetClass: meta.assetClass,
        timeframe,
        provider: p,
        source: sourceLabel,
        status: statusMap,
        dataStatus: validated.dataStatus,
        isLive: validated.dataStatus === 'LIVE',
        lastUpdated: fetchedAt,
        serverTime,
        fromCache,
        validation: validated.report,
        warning:
          validated.report.missingCandleGaps > 0
            ? `Data quality notice: ${validated.report.missingCandleGaps} missing candle gap(s) detected.`
            : undefined,
      };
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }
  }

  return {
    data: [],
    symbol: meta.symbol,
    displaySymbol: meta.displaySymbol,
    assetClass: meta.assetClass,
    timeframe,
    provider: 'none',
    source: 'None',
    status: 'unavailable',
    dataStatus: 'DISCONNECTED',
    isLive: false,
    lastUpdated: 0,
    serverTime,
    warning: lastError,
    limitation,
  };
}

export async function getOrderBook(symbol: string, limit = 10): Promise<MarketDataEnvelope<OrderBookSnapshot | null>> {
  const serverTime = Date.now();
  const meta = MARKET_MAP.get(symbol);
  if (!meta) {
    return {
      data: null,
      provider: 'none',
      source: 'None',
      status: 'unavailable',
      dataStatus: 'DISCONNECTED',
      isLive: false,
      lastUpdated: 0,
      serverTime,
      warning: `Unsupported symbol: ${symbol}`,
    };
  }
  if (!meta.binanceSymbol) {
    return {
      data: null,
      symbol: meta.symbol,
      displaySymbol: meta.displaySymbol,
      assetClass: meta.assetClass,
      provider: 'none',
      source: 'None',
      status: 'unavailable',
      dataStatus: 'DISCONNECTED',
      isLive: false,
      lastUpdated: 0,
      serverTime,
      limitation: `Order book depth is only supplied by Binance for crypto instruments.`,
    };
  }

  try {
    const res = await fetchBinanceOrderBook(meta, limit);
    const dataStatus = classifyFeedFreshness(res.fetchedAt, serverTime, true, 'CRYPTO');
    return {
      data: res.value,
      symbol: meta.symbol,
      displaySymbol: meta.displaySymbol,
      assetClass: meta.assetClass,
      provider: 'binance',
      source: 'Binance Vision API (Order Book Depth)',
      status: dataStatus === 'LIVE' ? 'live' : dataStatus === 'STALE' ? 'stale' : 'delayed',
      dataStatus,
      isLive: dataStatus === 'LIVE',
      lastUpdated: res.fetchedAt,
      serverTime,
      fromCache: res.fromCache,
    };
  } catch (err) {
    return {
      data: null,
      symbol: meta.symbol,
      displaySymbol: meta.displaySymbol,
      assetClass: meta.assetClass,
      provider: 'binance',
      source: 'Binance Vision API',
      status: 'unavailable',
      dataStatus: 'DISCONNECTED',
      isLive: false,
      lastUpdated: 0,
      serverTime,
      warning: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function verifyMarketInstruments(
  symbols: string[],
  timeframe: Timeframe = '1h'
): Promise<InstrumentVerificationResult[]> {
  const results: InstrumentVerificationResult[] = [];
  for (const rawSym of symbols) {
    const sym = normalizeSymbol(rawSym);
    if (!sym) {
      results.push({
        symbol: String(rawSym),
        displaySymbol: String(rawSym),
        assetClass: 'CRYPTO',
        provider: 'none',
        ok: false,
        symbolValid: false,
        price: null,
        candleCount: 0,
        timeframe,
        dataStatus: 'DISCONNECTED',
        lastUpdated: 0,
        ohlcValid: false,
        validTimestamps: false,
        isStale: true,
        staleAgeSeconds: null,
        error: 'Invalid or unsupported symbol.',
      });
      continue;
    }
    const meta = MARKET_MAP.get(sym)!;
    const klines = await getMarketKlines(sym, timeframe, 60, 'auto');
    const lastBar = klines.data[klines.data.length - 1];
    results.push({
      symbol: meta.symbol,
      displaySymbol: meta.displaySymbol,
      assetClass: meta.assetClass,
      provider: klines.provider,
      ok: klines.data.length > 0 && Boolean(klines.validation?.ohlcIntegrityValid),
      symbolValid: true,
      price: lastBar ? lastBar.close : null,
      candleCount: klines.data.length,
      timeframe,
      dataStatus: klines.dataStatus,
      lastUpdated: klines.lastUpdated,
      ohlcValid: Boolean(klines.validation?.ohlcIntegrityValid),
      validTimestamps: Boolean(klines.validation?.validTimestamps),
      isStale: Boolean(klines.validation?.isStale ?? true),
      staleAgeSeconds: klines.validation ? klines.validation.staleAgeSeconds : null,
      error: klines.data.length === 0 ? klines.warning || klines.limitation : undefined,
    });
  }
  return results;
}

export async function testProvider(provider: ProviderId): Promise<ProviderTestResult> {
  const started = Date.now();
  try {
    if (provider === 'binance') {
      const res = await testBinanceConnection();
      return {
        provider,
        ok: res.ok,
        latencyMs: Date.now() - started,
        message: res.message,
        sampleSymbol: 'BTC/USDT',
        samplePrice: res.samplePrice,
        testedAt: Date.now(),
      };
    }
    if (provider === 'twelvedata') {
      const res = await testTwelveDataConnection();
      return {
        provider,
        ok: res.ok,
        latencyMs: Date.now() - started,
        message: res.message,
        sampleSymbol: 'EUR/USD',
        samplePrice: res.samplePrice,
        testedAt: Date.now(),
      };
    }
    const res = await testAlphaVantageConnection();
    return {
      provider,
      ok: res.ok,
      latencyMs: Date.now() - started,
      message: res.message,
      sampleSymbol: 'EUR/USD',
      samplePrice: res.samplePrice,
      testedAt: Date.now(),
    };
  } catch (err) {
    return {
      provider,
      ok: false,
      latencyMs: Date.now() - started,
      message: err instanceof Error ? err.message : 'Connection test failed.',
      testedAt: Date.now(),
    };
  }
}
