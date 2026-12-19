import dotenv from 'dotenv';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';
import { createServer as createViteServer } from 'vite';
import {
  analyzeHigherTimeframeStructure,
  detectMarketStructure,
  detectSwings,
  getHigherTimeframe,
  runDeterministicAnalysis,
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
  MultiTimeframeStructure,
  ProviderId,
  ProviderPreference,
  Timeframe,
} from './src/types/trading.ts';

dotenv.config();

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 3000;

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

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

// Single-instrument quote (supports Forex & Stocks on demand to protect free-tier quotas)
app.get('/api/market/quote', async (req, res) => {
  const symbol = normalizeSymbol(req.query.symbol);
  const provider = normalizeProviderPref(req.query.provider);
  if (!symbol) {
    res.status(400).json({ error: 'Invalid or unsupported trading symbol.' });
    return;
  }
  try {
    const result = await getInstrumentQuote(symbol, provider);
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

  try {
    const result = await getMarketKlines(symbol, timeframe, limit, provider);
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

// Best-effort higher-timeframe structure fetch (never fails primary analysis if free-tier quotas limit extra calls)
async function loadMtfStructure(
  symbol: string,
  timeframe: Timeframe,
  provider: ProviderPreference,
  lowerCandles: { time: number; open: number; high: number; low: number; close: number; volume: number }[]
): Promise<MultiTimeframeStructure> {
  const htf = getHigherTimeframe(timeframe);
  if (!htf) {
    return analyzeHigherTimeframeStructure(null, [], 'ranging');
  }
  const sortedLower = [...lowerCandles].sort((a, b) => a.time - b.time);
  const lowerSwings = detectSwings(sortedLower, 3);
  const lowerStructure = detectMarketStructure(sortedLower, lowerSwings);
  try {
    const htfKlines = await getMarketKlines(symbol, htf, 120, provider);
    return analyzeHigherTimeframeStructure(htf, htfKlines.data, lowerStructure.trend);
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
}

// Server-verified deterministic technical + SMC analysis endpoint
app.get('/api/analysis/deterministic', async (req, res) => {
  const symbol = normalizeSymbol(req.query.symbol);
  const timeframe = normalizeTimeframe(req.query.timeframe ?? '1h');
  const provider = normalizeProviderPref(req.query.provider);
  if (!symbol || !timeframe) {
    res.status(400).json({ error: 'Valid symbol and timeframe query parameters are required.' });
    return;
  }

  try {
    const klines = await getMarketKlines(symbol, timeframe, 260, provider);
    if (klines.data.length < 30) {
      res.status(503).json({
        error: klines.warning || klines.limitation || 'Insufficient verified OHLCV data to calculate analysis.',
        status: klines.status,
        dataStatus: klines.dataStatus,
      });
      return;
    }
    const mtf = await loadMtfStructure(symbol, timeframe, provider, klines.data);
    const analysis = runDeterministicAnalysis(symbol, timeframe, klines.data, klines.source, mtf);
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
    const klines = await getMarketKlines(symbol, timeframe, 260, provider);
    if (klines.data.length < 30) {
      res.status(503).json({
        error: klines.warning || klines.limitation || 'Insufficient verified OHLCV candles to generate AI commentary.',
      });
      return;
    }

    const mtf = await loadMtfStructure(symbol, timeframe, provider, klines.data);
    const analysis = runDeterministicAnalysis(symbol, timeframe, klines.data, klines.source, mtf);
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
        entryPrice: analysis.signal.entryPrice,
        stopLoss: analysis.signal.stopLoss,
        tp1: analysis.signal.tp1,
        tp2: analysis.signal.tp2,
        tp3: analysis.signal.tp3,
        riskReward: analysis.signal.riskReward,
        rr1: analysis.signal.rr1,
        rr2: analysis.signal.rr2,
        rr3: analysis.signal.rr3,
        validation: analysis.signal.validation,
        waitReason: analysis.signal.waitReason,
        bullishConfluences: analysis.signal.bullishConfluences,
        bearishConfluences: analysis.signal.bearishConfluences,
        totalChecks: analysis.signal.totalChecks,
        checklist: analysis.signal.checklist,
      },
    };

    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      store: false,
      system_instruction:
        'You are a concise quantitative market analyst writing plain-English commentary for Trade Tracker. ' +
        'STRICT RULES: Use ONLY the exact prices, indicators, levels, zones, and signal fields supplied in the JSON input. ' +
        'Never invent, adjust, or extrapolate prices, accuracy percentages, win rates, or chart patterns not present in the input. ' +
        'If dataStatus is DELAYED or HISTORICAL, explicitly note that the analysis uses delayed or historical candles. ' +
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

app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'API route not found.' });
});

async function startServer() {
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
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

void startServer();
