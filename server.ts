import dotenv from 'dotenv';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';
import {
  analyzeHigherTimeframeStructure,
  detectMarketStructure,
  detectSwings,
  getContextualHigherTimeframes,
  getHigherTimeframe,
  getTimeframeProfile,
  runDeterministicAnalysis,
  splitCompletedCandles,
} from './src/lib/analysisEngine.ts';
import {
  getInstrumentQuote,
  getInstrumentsWithAvailability,
  getMarketKlines,
  getOrderBook,
  getProviderStatuses,
  getTickersForAllMarkets,
  normalizeProviderPref,
  normalizeSymbol,
  normalizeTimeframe,
  testProvider,
  verifyMarketInstruments,
} from './server/marketDataEngine.ts';
import type {
  EntryConfirmationMethod,
  MultiTimeframeStructure,
  ProviderId,
  ProviderPreference,
  Timeframe,
} from './src/types/trading.ts';
import { MARKET_MAP } from './src/lib/markets.ts';
import { fetchBinanceDeepKlines } from './server/providers/binanceProvider.ts';
import { twelveDataStreamHub } from './server/providers/twelveDataStream.ts';
import {
  ALL_CONDITION_IDS,
  sanitizeAiStrategyHypothesis,
} from './src/lib/strategyLab/strategyDiscoveryEngine.ts';

function normalizeConfirmationMethod(raw: unknown): EntryConfirmationMethod {
  if (raw === 'zone-rejection' || raw === 'touch' || raw === 'candle-close') return raw;
  return 'candle-close';
}

dotenv.config();

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 3000;

let aiClient: GoogleGenAI | null = null;
function getAiClient(): GoogleGenAI {
  if (!aiClient) {
    aiClient = new GoogleGenAI({
      apiKey: process.env.GEMINI_API_KEY,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
  }
  return aiClient;
}

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '128kb' }));

// Health endpoint reporting integration availability without exposing secrets
app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    geminiConfigured: Boolean(process.env.GEMINI_API_KEY),
    providers: getProviderStatuses().map((p) => ({
      id: p.id,
      configured: p.configured,
      status: p.status,
    })),
    timestamp: Date.now(),
  });
});

// Provider statuses, configuration hints, and rate-limit usage (never exposes secret values)
app.get('/api/market/providers', (_req, res) => {
  res.json({
    providers: getProviderStatuses(),
    timestamp: Date.now(),
  });
});

// Full multi-market instrument catalog with live availability flags
app.get('/api/market/instruments', (_req, res) => {
  res.json({
    instruments: getInstrumentsWithAvailability(),
    timestamp: Date.now(),
  });
});

// Explicit provider connection test
app.post('/api/market/test', async (req, res) => {
  const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
  const provider = body.provider;
  if (provider !== 'binance' && provider !== 'twelvedata' && provider !== 'alphavantage') {
    res.status(400).json({ error: 'Invalid provider. Use binance, twelvedata, or alphavantage.' });
    return;
  }
  const result = await testProvider(provider as ProviderId);
  res.status(result.ok ? 200 : 503).json(result);
});

// Genuine multi-instrument verification suite (never returns fake passes)
app.post('/api/market/verify', async (req, res) => {
  const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
  const symbols = Array.isArray(body.symbols)
    ? body.symbols.filter((s): s is string => typeof s === 'string').slice(0, 15)
    : ['BTCUSDT', 'ETHUSDT', 'EURUSD', 'GBPUSD', 'USDJPY', 'AUDUSD', 'USDCAD', 'XAUUSD', 'AAPL', 'MSFT', 'NVDA', 'TSLA', 'AMZN', 'GOOGL', 'META'];
  const timeframe = normalizeTimeframe(body.timeframe ?? '1d') || '1d';
  try {
    const results = await verifyMarketInstruments(symbols, timeframe);
    res.json({
      results,
      serverTime: Date.now(),
      summary: {
        total: results.length,
        passed: results.filter((r) => r.ok).length,
        failed: results.filter((r) => !r.ok).length,
      },
    });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Verification failed.' });
  }
});

// Live tickers list (Binance crypto live + cached FX/Stocks quotes if already fetched)
app.get('/api/market/tickers', async (_req, res) => {
  try {
    const result = await getTickersForAllMarkets();
    if (result.status === 'unavailable' && result.data.length === 0) {
      res.status(503).json(result);
      return;
    }
    res.json(result);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to fetch market tickers';
    res.status(500).json({ error: message });
  }
});

// Single-instrument quote (supports Forex, Metals XAU/USD & Stocks on demand to protect free-tier quotas)
app.get('/api/market/quote', async (req, res) => {
  const symbol = normalizeSymbol(req.query.symbol);
  const provider = normalizeProviderPref(req.query.provider);
  const forceRefresh = req.query.fresh === '1' || req.query.fresh === 'true';
  if (!symbol) {
    res.status(400).json({ error: 'Invalid or unsupported trading symbol.' });
    return;
  }
  try {
    const result = await getInstrumentQuote(symbol, provider, forceRefresh);
    if (!result.data) {
      res.status(result.limitation ? 400 : 503).json(result);
      return;
    }
    res.json(result);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to fetch quote.';
    res.status(500).json({ error: message });
  }
});

// Server-Sent Events (SSE) bridge for the singleton server-side Twelve Data WebSocket hub.
// Keeps TWELVE_DATA_API_KEY strictly on the server while streaming verified ticks & status updates.
app.get('/api/market/stream', (req, res) => {
  const symbol = normalizeSymbol(req.query.symbol);
  if (!symbol) {
    res.status(400).json({ error: 'Invalid or unsupported trading symbol.' });
    return;
  }
  const meta = MARKET_MAP.get(symbol);
  if (!meta || !meta.twelveDataSymbol) {
    res.status(400).json({ error: `Twelve Data stream is not configured for ${symbol}.` });
    return;
  }

  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  const writeEvent = (event: string, data: unknown) => {
    if (res.writableEnded) return;
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };

  const unsubscribe = twelveDataStreamHub.subscribe(meta.symbol, meta.twelveDataSymbol, {
    onTick: (tick) => writeEvent('tick', tick),
    onStatus: (status) => writeEvent('status', status),
  });

  const keepalive = setInterval(() => {
    if (!res.writableEnded) {
      res.write(': keepalive\n\n');
    }
  }, 15_000);

  req.on('close', () => {
    clearInterval(keepalive);
    unsubscribe();
  });
});

// Historical OHLCV klines via centralized Market Data Engine
app.get('/api/market/klines', async (req, res) => {
  const symbol = normalizeSymbol(req.query.symbol);
  const timeframe = normalizeTimeframe(req.query.timeframe ?? '1h');
  const provider = normalizeProviderPref(req.query.provider);
  const limitRaw = Number(req.query.limit ?? 260);
  const limit = Number.isFinite(limitRaw) ? limitRaw : 260;

  if (!symbol) {
    res.status(400).json({ error: 'Invalid or unsupported trading symbol.' });
    return;
  }
  if (!timeframe) {
    res.status(400).json({ error: 'Invalid timeframe. Use 1m, 5m, 15m, 30m, 1h, 4h, 1d, or 1w.' });
    return;
  }

  const forceRefresh = req.query.fresh === '1' || req.query.fresh === 'true';
  try {
    const result = await getMarketKlines(symbol, timeframe, limit, provider, forceRefresh);
    if (result.status === 'unavailable' && result.data.length === 0) {
      res.status(503).json(result);
      return;
    }
    res.json(result);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to fetch OHLCV candles';
    res.status(500).json({ error: message });
  }
});

// Order book depth (Binance crypto only)
app.get('/api/market/orderbook', async (req, res) => {
  const symbol = normalizeSymbol(req.query.symbol);
  const limitRaw = Number(req.query.limit ?? 10);
  if (!symbol) {
    res.status(400).json({ error: 'Invalid or unsupported trading symbol.' });
    return;
  }
  try {
    const result = await getOrderBook(symbol, Number.isFinite(limitRaw) ? limitRaw : 10);
    if (!result.data) {
      res.status(result.limitation ? 400 : 503).json(result);
      return;
    }
    res.json(result);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to fetch order book.';
    res.status(500).json({ error: message });
  }
});

// Best-effort contextual higher-timeframe loader (NEVER blocks primary LTF analysis!)
async function loadMtfContexts(
  symbol: string,
  timeframe: Timeframe,
  provider: ProviderPreference,
  lowerCandles: { time: number; open: number; high: number; low: number; close: number; volume: number }[]
): Promise<{ primary?: MultiTimeframeStructure; contexts: MultiTimeframeStructure[] }> {
  const htfs = getContextualHigherTimeframes(timeframe);
  if (htfs.length === 0) {
    return { primary: analyzeHigherTimeframeStructure(null, [], 'ranging'), contexts: [] };
  }
  const profile = getTimeframeProfile(timeframe);
  const sortedLower = [...lowerCandles].sort((a, b) => a.time - b.time);
  const lowerSwings = detectSwings(sortedLower, profile.swingLookback);
  const lowerStructure = detectMarketStructure(sortedLower, lowerSwings);

  const contexts = await Promise.all(
    htfs.map(async (htf): Promise<MultiTimeframeStructure> => {
      try {
        const htfKlines = await getMarketKlines(symbol, htf, 120, provider);
        const { confirmedCandles: htfConfirmed } = splitCompletedCandles(htfKlines.data, htf, {
          lastCandleForming: htfKlines.validation?.lastCandleForming,
        });
        return analyzeHigherTimeframeStructure(htf, htfConfirmed, lowerStructure.trend);
      } catch {
        return {
          higherTimeframe: htf,
          trend: 'unavailable',
          lastEvent: null,
          ema20: null,
          ema50: null,
          currentPrice: null,
          alignedWithLower: null,
          available: false,
          note: `Higher timeframe (${htf.toUpperCase()}) unavailable due to provider limit or network error.`,
        };
      }
    })
  );

  return { primary: contexts[0], contexts };
}

// Server-verified deterministic technical + SMC analysis endpoint
app.get('/api/analysis/deterministic', async (req, res) => {
  const symbol = normalizeSymbol(req.query.symbol);
  const timeframe = normalizeTimeframe(req.query.timeframe ?? '1h');
  const provider = normalizeProviderPref(req.query.provider);
  const confirmationMethod = normalizeConfirmationMethod(req.query.confirmationMethod);
  const minScoreRaw = Number(req.query.minScore);
  const minConfirmationScore = Number.isFinite(minScoreRaw) && minScoreRaw >= 3 && minScoreRaw <= 9 ? Math.round(minScoreRaw) : undefined;
  if (!symbol || !timeframe) {
    res.status(400).json({ error: 'Valid symbol and timeframe query parameters are required.' });
    return;
  }

  try {
    const klines = await getMarketKlines(symbol, timeframe, 260, provider, true);
    if (klines.data.length < 30) {
      res.status(503).json({
        error: klines.warning || klines.limitation || 'Insufficient verified OHLCV data to calculate analysis.',
        status: klines.status,
        dataStatus: klines.dataStatus,
      });
      return;
    }
    const { primary: mtf, contexts: mtfContexts } = await loadMtfContexts(symbol, timeframe, provider, klines.data);
    const analysis = runDeterministicAnalysis(symbol, timeframe, klines.data, klines.source, mtf, {
      lastCandleForming: klines.validation?.lastCandleForming,
      confirmationMethod,
      minConfirmationScore,
      mtfContexts,
      dataFreshness: klines.dataStatus,
      lastUpdatedMs: klines.lastUpdated,
    });
    res.json({
      analysis,
      marketStatus: klines.status,
      dataStatus: klines.dataStatus,
      provider: klines.provider,
      validation: klines.validation,
      signalValidation: analysis.signal.validation,
      isLive: klines.isLive,
      source: klines.source,
      lastUpdated: klines.lastUpdated,
      warning: klines.warning,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to run deterministic analysis.';
    res.status(500).json({ error: message });
  }
});

// Gemini AI explanation layer over server-verified deterministic analysis
app.post('/api/ai/analyze', async (req, res) => {
  const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
  const symbol = normalizeSymbol(body.symbol);
  const timeframe = normalizeTimeframe(body.timeframe ?? '1h');
  const provider = normalizeProviderPref(body.provider);
  const confirmationMethod = normalizeConfirmationMethod(body.confirmationMethod);
  const minScoreRaw = Number(body.minScore);
  const minConfirmationScore = Number.isFinite(minScoreRaw) && minScoreRaw >= 3 && minScoreRaw <= 9 ? Math.round(minScoreRaw) : undefined;

  if (!symbol || !timeframe) {
    res.status(400).json({ error: 'Valid symbol and timeframe are required.' });
    return;
  }

  if (!process.env.GEMINI_API_KEY) {
    res.status(503).json({
      error: 'Gemini API key is not configured on the server. Add GEMINI_API_KEY in Settings > Secrets.',
    });
    return;
  }

  try {
    const klines = await getMarketKlines(symbol, timeframe, 260, provider, true);
    if (klines.data.length < 30) {
      res.status(503).json({
        error: klines.warning || klines.limitation || 'Insufficient verified OHLCV candles to generate AI commentary.',
      });
      return;
    }

    const { primary: mtf, contexts: mtfContexts } = await loadMtfContexts(symbol, timeframe, provider, klines.data);
    const analysis = runDeterministicAnalysis(symbol, timeframe, klines.data, klines.source, mtf, {
      lastCandleForming: klines.validation?.lastCandleForming,
      confirmationMethod,
      minConfirmationScore,
      mtfContexts,
      dataFreshness: klines.dataStatus,
      lastUpdatedMs: klines.lastUpdated,
    });
    const verifiedFacts = {
      symbol: analysis.symbol,
      displaySymbol: klines.displaySymbol,
      assetClass: klines.assetClass,
      timeframe: analysis.timeframe,
      provider: klines.provider,
      source: analysis.source,
      dataStatus: klines.dataStatus,
      candleCount: analysis.candleCount,
      currentPrice: analysis.currentPrice,
      atr14: analysis.atr14,
      ema20: analysis.ema20,
      ema50: analysis.ema50,
      ema200: analysis.ema200,
      rsi14: analysis.rsi14,
      rsiState: analysis.rsiState,
      marketStructure: {
        trend: analysis.marketStructure.trend,
        lastEvent: analysis.marketStructure.lastEvent,
      },
      mtfStructure: analysis.mtf
        ? {
            higherTimeframe: analysis.mtf.higherTimeframe,
            trend: analysis.mtf.trend,
            alignedWithLower: analysis.mtf.alignedWithLower,
            note: analysis.mtf.note,
          }
        : null,
      smc: {
        zone: analysis.smc.zone,
        equilibrium: analysis.smc.equilibrium,
        rangeHigh: analysis.smc.rangeHigh,
        rangeLow: analysis.smc.rangeLow,
        activeBullishFvgs: analysis.smc.activeBullishFvgs.map((z) => ({ bottom: z.bottom, top: z.top })),
        activeBearishFvgs: analysis.smc.activeBearishFvgs.map((z) => ({ bottom: z.bottom, top: z.top })),
        invertedFvgs: analysis.smc.ifvgs.map((z) => ({ direction: z.direction, bottom: z.bottom, top: z.top })),
        orderBlocks: analysis.smc.orderBlocks.map((o) => ({
          direction: o.direction,
          bottom: o.bottom,
          top: o.top,
          impulseMagnitudePct: Number(o.impulseMagnitudePct.toFixed(2)),
        })),
        buySideLiquidity: analysis.smc.buySideLiquidity.map((l) => ({ price: l.price, touches: l.touches })),
        sellSideLiquidity: analysis.smc.sellSideLiquidity.map((l) => ({ price: l.price, touches: l.touches })),
        liquiditySweeps: analysis.smc.liquiditySweeps.map((s) => ({
          kind: s.kind,
          direction: s.direction,
          sweptPrice: s.sweptPrice,
          closePrice: s.closePrice,
        })),
      },
      supports: analysis.levels.supports.map((l) => ({ price: l.price, touches: l.touches })),
      resistances: analysis.levels.resistances.map((l) => ({ price: l.price, touches: l.touches })),
      deterministicSignal: {
        action: analysis.signal.action,
        direction: analysis.signal.direction,
        signalState: analysis.signal.signalState,
        entryPrice: analysis.signal.entryPrice,
        stopLoss: analysis.signal.stopLoss,
        tp1: analysis.signal.tp1,
        tp2: analysis.signal.tp2,
        tp3: analysis.signal.tp3,
        riskReward: analysis.signal.riskReward,
        rr1: analysis.signal.rr1,
        rr2: analysis.signal.rr2,
        rr3: analysis.signal.rr3,
        formingCandleExcluded: analysis.signal.formingCandleExcluded,
        entryZone: analysis.signal.entryZone,
        antiChase: analysis.signal.antiChase,
        slAnchorLabel: analysis.signal.slAnchorLabel,
        tpBasis: analysis.signal.tpBasis,
        confirmationMethod: analysis.signal.confirmationMethod,
        validation: analysis.signal.validation,
        waitReason: analysis.signal.waitReason,
        bullishConfluences: analysis.signal.bullishConfluences,
        bearishConfluences: analysis.signal.bearishConfluences,
        totalChecks: analysis.signal.totalChecks,
        checklist: analysis.signal.checklist,
      },
    };

    const interaction = await getAiClient().interactions.create({
      model: 'gemini-helium',
      store: false,
      system_instruction:
        'You are a concise quantitative market analyst writing plain-English commentary for Trade Tracker. ' +
        'STRICT RULES: Use ONLY the exact prices, indicators, levels, zones, and signal fields supplied in the JSON input. ' +
        'Never invent, adjust, or extrapolate prices, accuracy percentages, win rates, or chart patterns not present in the input. ' +
        'If dataStatus is DELAYED or HISTORICAL, explicitly note that the analysis uses delayed or historical candles. ' +
        'If signalState is WAITING_FOR_PULLBACK, clearly explain which retracement zone anti-chase protection is waiting for. ' +
        'If signalState is PENDING_ENTRY, describe it as a pending setup awaiting entry confirmation rather than an active trade. ' +
        'Always clarify objectively when the deterministic signal is WAIT / NO TRADE. Never give guaranteed profit claims or financial advice.',
      input: `Summarize and explain this verified deterministic market analysis JSON:\n${JSON.stringify(verifiedFacts)}`,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            executiveSummary: { type: 'string' },
            structureAssessment: { type: 'string' },
            smcBreakdown: { type: 'string' },
            riskWarnings: { type: 'array', items: { type: 'string' } },
            invalidationCriteria: { type: 'string' },
            actionNote: { type: 'string' },
          },
          required: [
            'executiveSummary',
            'structureAssessment',
            'smcBreakdown',
            'riskWarnings',
            'invalidationCriteria',
            'actionNote',
          ],
        },
      },
    });

    const rawText = interaction.output_text?.trim();
    if (!rawText) {
      res.status(502).json({ error: 'Gemini returned an empty commentary response.' });
      return;
    }

    const parsed = JSON.parse(rawText);
    res.json({
      commentary: {
        ...parsed,
        model: 'gemini-helium',
        generatedAt: Date.now(),
      },
      analysis,
      marketStatus: klines.status,
      dataStatus: klines.dataStatus,
      provider: klines.provider,
      source: klines.source,
      lastUpdated: klines.lastUpdated,
      warning: klines.warning,
    });
  } catch (err) {
    console.error('Gemini analysis error:', err);
    const message = err instanceof Error ? err.message : 'Failed to generate Gemini analysis.';
    const status = message.includes('429') || message.includes('RESOURCE_EXHAUSTED') ? 429 : 500;
    res.status(status).json({ error: message });
  }
});

// Strategy Lab deep historical OHLCV endpoint (real provider data only, never fabricated)
app.get('/api/strategy-lab/history', async (req, res) => {
  const symbol = normalizeSymbol(req.query.symbol);
  const timeframe = normalizeTimeframe(req.query.timeframe ?? '1h');
  const limitRaw = Number(req.query.limit ?? 1000);
  const limit = Number.isFinite(limitRaw) ? Math.max(100, Math.min(1000, Math.floor(limitRaw))) : 1000;

  if (!symbol || !timeframe) {
    res.status(400).json({ error: 'Valid symbol and timeframe query parameters are required.' });
    return;
  }

  const meta = MARKET_MAP.get(symbol);
  if (!meta) {
    res.status(404).json({ error: `Unsupported symbol: ${symbol}` });
    return;
  }

  try {
    if (meta.assetClass === 'CRYPTO' && meta.binanceSymbol) {
      const result = await fetchBinanceDeepKlines(meta, timeframe, limit);
      const candles = result.value;
      const complete = candles.length >= Math.min(500, limit * 0.8);
      res.json({
        symbol: meta.symbol,
        displaySymbol: meta.displaySymbol,
        assetClass: meta.assetClass,
        timeframe,
        provider: 'binance',
        source: 'Binance Vision API (historical OHLCV)',
        dataStatus: result.fromCache ? 'HISTORICAL' : 'LIVE',
        cacheState: result.fromCache ? 'cached-historical' : complete ? 'live-fetched' : 'incomplete',
        candleCount: candles.length,
        earliestTime: candles[0]?.time ?? 0,
        latestTime: candles[candles.length - 1]?.time ?? 0,
        complete,
        candles,
        limitation: complete
          ? undefined
          : `Provider returned ${candles.length} candles (requested ${limit}).`,
        fetchedAt: result.fetchedAt,
      });
      return;
    }

    // Forex & Stocks fallback to existing multi-provider klines (explicitly notes free-tier limits)
    const klines = await getMarketKlines(symbol, timeframe, Math.min(limit, 500), 'auto');
    if (klines.data.length === 0) {
      res.status(503).json({
        symbol: meta.symbol,
        displaySymbol: meta.displaySymbol,
        assetClass: meta.assetClass,
        timeframe,
        provider: klines.provider,
        source: klines.source,
        dataStatus: 'DISCONNECTED',
        cacheState: 'missing',
        candleCount: 0,
        earliestTime: 0,
        latestTime: 0,
        complete: false,
        candles: [],
        limitation: klines.limitation || klines.warning || 'No historical candles available from configured free providers.',
        fetchedAt: Date.now(),
      });
      return;
    }

    const complete = klines.data.length >= Math.min(200, limit * 0.5);
    res.json({
      symbol: meta.symbol,
      displaySymbol: meta.displaySymbol,
      assetClass: meta.assetClass,
      timeframe,
      provider: klines.provider,
      source: klines.source,
      dataStatus: klines.dataStatus,
      cacheState: klines.dataStatus === 'DELAYED' ? 'delayed' : complete ? 'cached-historical' : 'incomplete',
      candleCount: klines.data.length,
      earliestTime: klines.data[0].time,
      latestTime: klines.data[klines.data.length - 1].time,
      complete,
      candles: klines.data,
      limitation:
        klines.warning ||
        klines.limitation ||
        (!complete
          ? `Free provider returned ${klines.data.length} historical bars (requested ${limit}).`
          : undefined),
      fetchedAt: klines.lastUpdated || Date.now(),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to fetch deep historical candles.';
    res.status(503).json({
      symbol: meta.symbol,
      displaySymbol: meta.displaySymbol,
      assetClass: meta.assetClass,
      timeframe,
      provider: 'none',
      source: 'Unavailable',
      dataStatus: 'DISCONNECTED',
      cacheState: 'missing',
      candleCount: 0,
      candles: [],
      limitation: message,
      fetchedAt: Date.now(),
    });
  }
});

// Optional Gemini hypothesis generator for autonomous Strategy Discovery.
// STRICT: Returns ONLY sanitized rule definitions — never prices, win rates, or fake metrics.
app.post('/api/strategy-lab/ai-hypotheses', async (req, res) => {
  if (!process.env.GEMINI_API_KEY) {
    res.status(503).json({
      error: 'GEMINI_API_KEY not configured. Deterministic strategy discovery will be used instead.',
    });
    return;
  }

  const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
  const countRaw = Number(body.count ?? 4);
  const count = Number.isFinite(countRaw) ? Math.max(1, Math.min(6, Math.round(countRaw))) : 4;
  const regimesSummary = typeof body.regimesSummary === 'string' ? body.regimesSummary.slice(0, 400) : 'mixed market regimes';
  const topStrategySummary = typeof body.topStrategySummary === 'string' ? body.topStrategySummary.slice(0, 400) : 'none yet';

  try {
    const interaction = await getAiClient().interactions.create({
      model: 'gemini-helium',
      store: false,
      system_instruction:
        'You are a quantitative strategy researcher. Propose testable rule-based trading strategy hypotheses using ONLY the exact condition IDs provided. ' +
        'NEVER output prices, backtest metrics, win rates, profit factors, or performance promises. ' +
        'Each strategy will be evaluated strictly by a deterministic chronological backtesting engine.',
      input:
        `Propose ${count} distinct trading strategy hypotheses to test on historical OHLCV data.\n` +
        `Allowed condition IDs: ${ALL_CONDITION_IDS.join(', ')}\n` +
        `Allowed entryPreference values: order-block, fvg, ifvg, liquidity-sweep, breakout-retest, support-resistance, ema-pullback, any-smart\n` +
        `Allowed entryConfirmation values: candle-close, zone-rejection, touch\n` +
        `Current regime context: ${regimesSummary}\n` +
        `Current leading strategy summary: ${topStrategySummary}`,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            strategies: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  name: { type: 'string' },
                  description: { type: 'string' },
                  requiredConditions: { type: 'array', items: { type: 'string' } },
                  bonusConditions: { type: 'array', items: { type: 'string' } },
                  minScore: { type: 'number' },
                  entryPreference: { type: 'string' },
                  entryConfirmation: { type: 'string' },
                  tp3R: { type: 'number' },
                },
                required: ['name', 'requiredConditions', 'bonusConditions', 'entryPreference', 'entryConfirmation'],
              },
            },
          },
          required: ['strategies'],
        },
      },
    });

    const rawText = interaction.output_text?.trim();
    if (!rawText) {
      res.status(502).json({ error: 'Empty AI hypothesis response.' });
      return;
    }

    const parsed = JSON.parse(rawText) as { strategies?: Record<string, unknown>[] };
    const rawList = Array.isArray(parsed.strategies) ? parsed.strategies : [];
    const sanitized = rawList
      .map((item, idx) => sanitizeAiStrategyHypothesis(item, idx))
      .filter((x): x is NonNullable<typeof x> => x !== null);

    res.json({
      strategies: sanitized,
      model: 'gemini-helium',
      generatedAt: Date.now(),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to generate AI hypotheses.';
    res.status(500).json({ error: message });
  }
});

app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'API route not found.' });
});

async function startServer() {
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
      },
      appType: 'spa',
    });

    // Vite 8's @vite/client still invokes transport.connect()/send() even when hmr/ws are false,
    // which logs WebSocket / SendBeforeConnectError behind reverse proxies with HMR disabled.
    app.get('/@vite/client', async (_req, res, next) => {
      try {
        const result = await vite.transformRequest('/@vite/client');
        if (!result) {
          next();
          return;
        }
        const patched = result.code
          .replace(
            'transport.connect(createHMRHandler(handleMessage));',
            '/* HMR WebSocket disabled in middleware mode */'
          )
          .replace(
            'this.transport.send(payload).catch((err) => {',
            'Promise.resolve(/* HMR send disabled in middleware mode */).catch((err) => {'
          );
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache');
        res.end(patched);
      } catch (err) {
        next(err);
      }
    });

    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Trade Tracker server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
