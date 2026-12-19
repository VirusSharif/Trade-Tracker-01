import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { evaluateSignalLifecycle, runDeterministicAnalysis } from '../lib/analysisEngine';
import { MARKET_MAP } from '../lib/markets';
import type {
  AiCommentary,
  AnalysisResult,
  Candle,
  ConnectionState,
  DataStatus,
  DataValidationReport,
  MarketDataEnvelope,
  MarketSymbolMeta,
  OrderBookSnapshot,
  ProviderId,
  ProviderPreference,
  ProviderStatusInfo,
  SignalSetup,
  Ticker24h,
  Timeframe,
} from '../types/trading';
import { useOnlineStatus } from './useOnlineStatus';

const TICKERS_BACKUP_POLL_MS = 60_000;
const KLINES_CRYPTO_BACKUP_POLL_MS = 45_000;
const ORDERBOOK_POLL_MS = 8_000;
const FRESHNESS_TICK_MS = 4_000;
const MAX_WS_RETRIES = 5;
const HISTORICAL_SIGNALS_KEY = 'tt_historical_signals_v1';
const SIGNAL_HISTORY_LIST_KEY = 'tt_signal_history_v1';

type HistoricalSignalMap = Record<string, SignalSetup>;

function readHistoricalSignals(): HistoricalSignalMap {
  try {
    const raw = window.localStorage.getItem(HISTORICAL_SIGNALS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as HistoricalSignalMap) : {};
  } catch {
    return {};
  }
}

function writeHistoricalSignal(key: string, sig: SignalSetup): void {
  try {
    const map = readHistoricalSignals();
    map[key] = sig;
    // Cap stored history to latest 30 keys
    const entries = Object.entries(map).sort((a, b) => (b[1].generatedAt || 0) - (a[1].generatedAt || 0));
    const trimmed = Object.fromEntries(entries.slice(0, 30));
    window.localStorage.setItem(HISTORICAL_SIGNALS_KEY, JSON.stringify(trimmed));
  } catch {
    // ignore storage errors
  }
}

function readSignalHistoryList(): SignalSetup[] {
  try {
    const raw = window.localStorage.getItem(SIGNAL_HISTORY_LIST_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as SignalSetup[]) : [];
  } catch {
    return [];
  }
}

function writeSignalHistoryList(list: SignalSetup[]): void {
  try {
    window.localStorage.setItem(SIGNAL_HISTORY_LIST_KEY, JSON.stringify(list.slice(0, 40)));
  } catch {
    // ignore storage errors
  }
}

function upsertSignalHistory(prev: SignalSetup[], sig: SignalSetup): SignalSetup[] {
  const sigId = sig.id || `${sig.symbol}-${sig.timeframe}-${sig.generatedAt}`;
  const normalized = { ...sig, id: sigId };
  const idx = prev.findIndex((item) => item.id === sigId);
  const next =
    idx >= 0
      ? prev.map((item, i) => (i === idx ? normalized : item))
      : [normalized, ...prev.map((item) => (item.symbol === sig.symbol && item.timeframe === sig.timeframe ? { ...item, isHistorical: true } : item))];
  const trimmed = next.slice(0, 40);
  writeSignalHistoryList(trimmed);
  return trimmed;
}

export function useMarketData(
  symbol: string,
  timeframe: Timeframe,
  providerPref: ProviderPreference = 'auto'
) {
  const isOnline = useOnlineStatus();
  const activeMeta = useMemo(() => MARKET_MAP.get(symbol) || null, [symbol]);
  const activeKey = `${symbol}:${timeframe}:${providerPref}`;
  const signalStorageKey = `${symbol}:${timeframe}`;

  const [providers, setProviders] = useState<ProviderStatusInfo[]>([]);
  const [instruments, setInstruments] = useState<MarketSymbolMeta[]>([]);

  const [tickers, setTickers] = useState<Ticker24h[]>([]);
  const [tickersLoading, setTickersLoading] = useState(true);
  const [tickersError, setTickersError] = useState<string | null>(null);
  const [tickersUpdatedAt, setTickersUpdatedAt] = useState<number | null>(null);

  const [activeQuote, setActiveQuote] = useState<Ticker24h | null>(null);

  const [candles, setCandles] = useState<Candle[]>([]);
  const [loadedKey, setLoadedKey] = useState<string>('');
  const [candlesLoading, setCandlesLoading] = useState(true);
  const [candlesError, setCandlesError] = useState<string | null>(null);
  const [candlesLimitation, setCandlesLimitation] = useState<string | null>(null);
  const [candlesProvider, setCandlesProvider] = useState<ProviderId | 'none'>('none');
  const [candlesSource, setCandlesSource] = useState<string>('Connecting…');
  const [candlesUpdatedAt, setCandlesUpdatedAt] = useState<number | null>(null);
  const [serverDataStatus, setServerDataStatus] = useState<DataStatus>('DISCONNECTED');
  const [validation, setValidation] = useState<DataValidationReport | null>(null);
  const [serverOffsetMs, setServerOffsetMs] = useState(0);
  const [freshnessNowMs, setFreshnessNowMs] = useState(() => Date.now());

  const [orderBook, setOrderBook] = useState<OrderBookSnapshot | null>(null);
  const [orderBookNote, setOrderBookNote] = useState<string | null>(null);

  const [wsConnected, setWsConnected] = useState(false);
  const [wsRetryCount, setWsRetryCount] = useState(0);
  const wsRef = useRef<WebSocket | null>(null);
  const wsReconnectTimerRef = useRef<number | null>(null);
  const reqIdRef = useRef(0);

  // STRICT ON-DEMAND AI SIGNAL STATE (no automatic signal generation!)
  const [signalState, setSignalState] = useState<{
    key: string;
    signal: SignalSetup | null;
    commentary: AiCommentary | null;
    isHistorical: boolean;
  }>(() => {
    const hist = readHistoricalSignals()[`${symbol}:${timeframe}`];
    return {
      key: `${symbol}:${timeframe}`,
      signal: hist ? { ...hist, isHistorical: true } : null,
      commentary: null,
      isHistorical: Boolean(hist),
    };
  });
  const [signalLoading, setSignalLoading] = useState(false);
  const [signalError, setSignalError] = useState<string | null>(null);
  const [signalHistory, setSignalHistory] = useState<SignalSetup[]>(() => readSignalHistoryList());
  const [showPositionBox, setShowPositionBox] = useState<boolean>(() => {
    const hist = readHistoricalSignals()[`${symbol}:${timeframe}`];
    return Boolean(hist && hist.action !== 'WAIT' && hist.showOnChart !== false && hist.validation?.valid !== false);
  });

  // Sync historical snapshot when switching symbol/timeframe (never generates a new signal or leaks another symbol's box!)
  useEffect(() => {
    const hist = readHistoricalSignals()[signalStorageKey] || null;
    setSignalState({
      key: signalStorageKey,
      signal: hist ? { ...hist, isHistorical: true } : null,
      commentary: null,
      isHistorical: Boolean(hist),
    });
    setShowPositionBox(
      Boolean(
        hist &&
          hist.symbol === symbol &&
          hist.action !== 'WAIT' &&
          hist.showOnChart !== false &&
          hist.validation?.valid !== false
      )
    );
    setSignalError(null);
  }, [signalStorageKey, symbol]);

  const updateServerOffset = useCallback((serverTime?: number) => {
    if (typeof serverTime === 'number' && Number.isFinite(serverTime) && serverTime > 0) {
      setServerOffsetMs(serverTime - Date.now());
    }
  }, []);

  const fetchProviders = useCallback(async () => {
    try {
      const res = await fetch('/api/market/providers');
      if (!res.ok) return;
      const json = (await res.json()) as { providers?: ProviderStatusInfo[] };
      if (Array.isArray(json.providers)) setProviders(json.providers);
    } catch {
      // silent
    }
  }, []);

  const fetchInstruments = useCallback(async () => {
    try {
      const res = await fetch('/api/market/instruments');
      if (!res.ok) return;
      const json = (await res.json()) as { instruments?: MarketSymbolMeta[] };
      if (Array.isArray(json.instruments)) setInstruments(json.instruments);
    } catch {
      // silent
    }
  }, []);

  const fetchTickers = useCallback(
    async (signal?: AbortSignal) => {
      try {
        const res = await fetch('/api/market/tickers', { signal });
        const json = (await res.json()) as MarketDataEnvelope<Ticker24h[]> & { error?: string };
        updateServerOffset(json.serverTime);
        if (!res.ok && (!json.data || json.data.length === 0)) {
          throw new Error(json.warning || json.error || `HTTP ${res.status}`);
        }
        setTickers(json.data || []);
        setTickersUpdatedAt(json.lastUpdated && json.lastUpdated > 0 ? json.lastUpdated : null);
        setTickersError(json.warning || null);
      } catch (err) {
        if ((err as Error).name === 'AbortError') return;
        setTickersError(err instanceof Error ? err.message : 'Unable to fetch market tickers.');
      } finally {
        setTickersLoading(false);
      }
    },
    [updateServerOffset]
  );

  const fetchSingleQuote = useCallback(
    async (sym: string, pref: ProviderPreference, requestId: number, signal?: AbortSignal) => {
      try {
        const res = await fetch(
          `/api/market/quote?symbol=${encodeURIComponent(sym)}&provider=${encodeURIComponent(pref)}`,
          { signal }
        );
        const json = (await res.json()) as MarketDataEnvelope<Ticker24h | null>;
        updateServerOffset(json.serverTime);
        if (requestId !== reqIdRef.current) return;
        if (json.data && json.data.symbol === sym) {
          setActiveQuote(json.data);
          setTickers((prev) => {
            const exists = prev.some((t) => t.symbol === sym);
            if (!exists) return [...prev, json.data!];
            return prev.map((t) => (t.symbol === sym ? json.data! : t));
          });
        } else {
          setActiveQuote(null);
        }
      } catch (err) {
        if ((err as Error).name === 'AbortError') return;
        if (requestId === reqIdRef.current) setActiveQuote(null);
      }
    },
    [updateServerOffset]
  );

  const fetchCandles = useCallback(
    async (
      sym: string,
      tf: Timeframe,
      pref: ProviderPreference,
      requestId: number,
      signal?: AbortSignal,
      silent = false
    ) => {
      if (!silent) setCandlesLoading(true);
      const targetKey = `${sym}:${tf}:${pref}`;
      try {
        const res = await fetch(
          `/api/market/klines?symbol=${encodeURIComponent(sym)}&timeframe=${encodeURIComponent(tf)}&provider=${encodeURIComponent(pref)}&limit=260`,
          { signal }
        );
        const json = (await res.json()) as MarketDataEnvelope<Candle[]> & { error?: string };
        updateServerOffset(json.serverTime);

        // Reject stale responses from previous instrument switches
        if (requestId !== reqIdRef.current) return;

        if (!res.ok && (!json.data || json.data.length === 0)) {
          setCandles([]);
          setLoadedKey(targetKey);
          setCandlesProvider(json.provider || 'none');
          setCandlesSource(json.source || 'None');
          setCandlesUpdatedAt(null);
          setServerDataStatus('DISCONNECTED');
          setValidation(null);
          setCandlesLimitation(json.limitation || null);
          setCandlesError(json.warning || json.error || `HTTP ${res.status}`);
          return;
        }
        if (json.symbol && json.symbol !== sym) {
          return;
        }
        setCandles(json.data || []);
        setLoadedKey(targetKey);
        setCandlesProvider(json.provider || 'none');
        setCandlesSource(json.source || 'Unknown Provider');
        setCandlesUpdatedAt(json.lastUpdated && json.lastUpdated > 0 ? json.lastUpdated : null);
        setServerDataStatus(json.dataStatus || 'DISCONNECTED');
        setValidation(json.validation || null);
        setCandlesLimitation(json.limitation || null);
        setCandlesError(json.warning || null);
      } catch (err) {
        if ((err as Error).name === 'AbortError') return;
        if (requestId !== reqIdRef.current) return;
        setCandlesError(err instanceof Error ? err.message : 'Unable to load OHLCV candles.');
        setServerDataStatus('DISCONNECTED');
      } finally {
        if (!silent && requestId === reqIdRef.current) setCandlesLoading(false);
        void fetchProviders();
      }
    },
    [fetchProviders, updateServerOffset]
  );

  const fetchOrderBookData = useCallback(
    async (sym: string, requestId: number, signal?: AbortSignal) => {
      const meta = MARKET_MAP.get(sym);
      if (!meta?.binanceSymbol) {
        setOrderBook(null);
        setOrderBookNote('Order book depth is only available for Binance crypto instruments.');
        return;
      }
      try {
        const res = await fetch(`/api/market/orderbook?symbol=${encodeURIComponent(sym)}&limit=10`, {
          signal,
        });
        const json = (await res.json()) as MarketDataEnvelope<OrderBookSnapshot | null>;
        updateServerOffset(json.serverTime);
        if (requestId !== reqIdRef.current) return;
        if (!res.ok || !json.data) {
          setOrderBook(null);
          setOrderBookNote(json.limitation || json.warning || 'Order book unavailable.');
          return;
        }
        setOrderBook(json.data);
        setOrderBookNote(null);
      } catch (err) {
        if ((err as Error).name === 'AbortError') return;
        if (requestId !== reqIdRef.current) return;
        setOrderBook(null);
        setOrderBookNote('Order book temporarily unreachable.');
      }
    },
    [updateServerOffset]
  );

  // Explicit ON-DEMAND AI analysis & signal generation (ONLY triggered by user button click)
  const runAiAnalysis = useCallback(async () => {
    setSignalLoading(true);
    setSignalError(null);
    const reqKey = signalStorageKey;
    try {
      const res = await fetch('/api/ai/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ symbol, timeframe, provider: providerPref }),
      });
      const json = (await res.json()) as {
        analysis?: AnalysisResult;
        commentary?: AiCommentary;
        dataStatus?: DataStatus;
        source?: string;
        error?: string;
      };

      if (res.ok && json.analysis?.signal) {
        const isActionableValid =
          json.analysis.signal.action !== 'WAIT' && json.analysis.signal.validation?.valid !== false;
        const freshSignal: SignalSetup = {
          ...json.analysis.signal,
          isHistorical: false,
          symbol,
          displaySymbol: activeMeta?.displaySymbol || symbol,
          source: json.source || json.analysis.source,
          dataStatus: json.dataStatus || serverDataStatus,
          aiSummary: json.commentary?.executiveSummary,
          showOnChart: isActionableValid,
        };
        writeHistoricalSignal(reqKey, freshSignal);
        setSignalHistory((prev) => upsertSignalHistory(prev, freshSignal));
        setSignalState({
          key: reqKey,
          signal: freshSignal,
          commentary: json.commentary || null,
          isHistorical: false,
        });
        setShowPositionBox(isActionableValid);
        return { commentary: json.commentary || null, signal: freshSignal };
      }

      // If Gemini failed (e.g. quota), try server deterministic endpoint so user gets verified signal with explicit AI note
      const detRes = await fetch(
        `/api/analysis/deterministic?symbol=${encodeURIComponent(symbol)}&timeframe=${encodeURIComponent(timeframe)}&provider=${encodeURIComponent(providerPref)}`
      );
      const detJson = (await detRes.json()) as {
        analysis?: AnalysisResult;
        dataStatus?: DataStatus;
        source?: string;
        error?: string;
      };
      if (!detRes.ok || !detJson.analysis?.signal) {
        throw new Error(json.error || detJson.error || `Analysis failed (HTTP ${res.status})`);
      }

      const isActionableValid =
        detJson.analysis.signal.action !== 'WAIT' && detJson.analysis.signal.validation?.valid !== false;
      const freshSignal: SignalSetup = {
        ...detJson.analysis.signal,
        isHistorical: false,
        symbol,
        displaySymbol: activeMeta?.displaySymbol || symbol,
        source: detJson.source || detJson.analysis.source,
        dataStatus: detJson.dataStatus || serverDataStatus,
        showOnChart: isActionableValid,
      };
      writeHistoricalSignal(reqKey, freshSignal);
      setSignalHistory((prev) => upsertSignalHistory(prev, freshSignal));
      setSignalState({
        key: reqKey,
        signal: freshSignal,
        commentary: null,
        isHistorical: false,
      });
      setShowPositionBox(isActionableValid);
      setSignalError(json.error ? `Deterministic signal updated; Gemini note unavailable: ${json.error}` : null);
      return { commentary: null, signal: freshSignal };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to run AI analysis.';
      setSignalError(msg);
      throw err;
    } finally {
      setSignalLoading(false);
      void fetchProviders();
    }
  }, [symbol, timeframe, providerPref, signalStorageKey, activeMeta, serverDataStatus, fetchProviders]);

  // Periodic freshness clock tick (never fakes timestamps—strictly evaluates real update age)
  useEffect(() => {
    const id = window.setInterval(() => setFreshnessNowMs(Date.now()), FRESHNESS_TICK_MS);
    return () => window.clearInterval(id);
  }, []);

  // Load providers & instruments on boot
  useEffect(() => {
    void fetchProviders();
    void fetchInstruments();
  }, [fetchProviders, fetchInstruments]);

  // Initial + backup watchlist ticker refresh (WebSocket handles live crypto ticks in between)
  useEffect(() => {
    const controller = new AbortController();
    void fetchTickers(controller.signal);
    const id = window.setInterval(() => {
      if (navigator.onLine) {
        void fetchTickers();
        void fetchProviders();
      }
    }, TICKERS_BACKUP_POLL_MS);
    return () => {
      controller.abort();
      window.clearInterval(id);
    };
  }, [fetchTickers, fetchProviders]);

  // CRITICAL: Immediately reset previous instrument data & cancel stale requests on ANY market/timeframe/provider switch
  useEffect(() => {
    const requestId = ++reqIdRef.current;

    setCandles([]);
    setLoadedKey('');
    setActiveQuote(null);
    setOrderBook(null);
    setValidation(null);
    setCandlesUpdatedAt(null);
    setCandlesError(null);
    setCandlesLimitation(null);
    setServerDataStatus('DISCONNECTED');
    setCandlesLoading(true);
    setWsConnected(false);
    setWsRetryCount(0);

    const controller = new AbortController();
    void fetchCandles(symbol, timeframe, providerPref, requestId, controller.signal, false);
    void fetchTickers(controller.signal); // Refresh watchlist when switching market category/symbol
    void fetchProviders();

    if (activeMeta && activeMeta.assetClass !== 'CRYPTO') {
      void fetchSingleQuote(symbol, providerPref, requestId, controller.signal);
    }

    const isCryptoBinance =
      activeMeta?.assetClass === 'CRYPTO' && (providerPref === 'auto' || providerPref === 'binance');
    const id = isCryptoBinance
      ? window.setInterval(() => {
          if (navigator.onLine) {
            void fetchCandles(symbol, timeframe, providerPref, requestId, undefined, true);
          }
        }, KLINES_CRYPTO_BACKUP_POLL_MS)
      : null;

    return () => {
      controller.abort();
      if (id !== null) window.clearInterval(id);
    };
  }, [symbol, timeframe, providerPref, activeMeta, fetchCandles, fetchSingleQuote, fetchTickers, fetchProviders]);

  // Order book polling for Binance crypto pairs
  useEffect(() => {
    const requestId = reqIdRef.current;
    const controller = new AbortController();
    void fetchOrderBookData(symbol, requestId, controller.signal);
    if (!activeMeta?.binanceSymbol) {
      return () => controller.abort();
    }
    const id = window.setInterval(() => {
      if (navigator.onLine) void fetchOrderBookData(symbol, requestId);
    }, ORDERBOOK_POLL_MS);
    return () => {
      controller.abort();
      window.clearInterval(id);
    };
  }, [symbol, activeMeta, fetchOrderBookData]);

  // Official Binance Vision Combined WebSocket (active kline + live watchlist mini-tickers!)
  useEffect(() => {
    const shouldStreamBinance =
      isOnline && (Boolean(activeMeta?.binanceSymbol) || providerPref === 'auto' || providerPref === 'binance');
    if (!shouldStreamBinance) {
      setWsConnected(false);
      return;
    }

    let disposed = false;
    let attempt = 0;

    const klineStream =
      activeMeta?.binanceSymbol && (providerPref === 'auto' || providerPref === 'binance')
        ? `${activeMeta.binanceSymbol.toLowerCase()}@kline_${timeframe}`
        : null;
    const streams = klineStream ? `${klineStream}/!miniTicker@arr` : '!miniTicker@arr';
    const wsUrl = `wss://data-stream.binance.vision/stream?streams=${streams}`;

    const connect = () => {
      if (disposed) return;
      try {
        const ws = new WebSocket(wsUrl);
        wsRef.current = ws;

        ws.onopen = () => {
          if (disposed) return;
          attempt = 0;
          setWsRetryCount(0);
          setWsConnected(true);
        };

        ws.onmessage = (event) => {
          if (disposed) return;
          try {
            const envelope = JSON.parse(event.data as string) as {
              stream?: string;
              data?: unknown;
            };
            const now = Date.now();

            // Live mini-ticker updates for all tracked crypto watchlist pairs
            if (envelope.stream === '!miniTicker@arr' && Array.isArray(envelope.data)) {
              const updates = new Map<
                string,
                { price: number; open: number; high: number; low: number; quoteVol: number; eventTime: number }
              >();
              for (const row of envelope.data as Array<Record<string, unknown>>) {
                const sym = String(row.s || '');
                if (!MARKET_MAP.get(sym)?.binanceSymbol) continue;
                const price = Number(row.c);
                const open = Number(row.o);
                if (!Number.isFinite(price) || price <= 0) continue;
                updates.set(sym, {
                  price,
                  open: Number.isFinite(open) && open > 0 ? open : price,
                  high: Number(row.h) || price,
                  low: Number(row.l) || price,
                  quoteVol: Number(row.q) || 0,
                  eventTime: Number(row.E) || now,
                });
              }
              if (updates.size > 0) {
                setTickers((prev) =>
                  prev.map((t) => {
                    const u = updates.get(t.symbol);
                    if (!u) return t;
                    const change = u.price - u.open;
                    const pct = u.open > 0 ? (change / u.open) * 100 : t.priceChangePercent;
                    return {
                      ...t,
                      price: u.price,
                      openPrice: u.open,
                      highPrice: u.high,
                      lowPrice: u.low,
                      priceChange: change,
                      priceChangePercent: pct,
                      quoteVolume: u.quoteVol || t.quoteVolume,
                      updatedAt: u.eventTime,
                      exchangeTime: u.eventTime,
                      dataStatus: 'LIVE',
                      marketStatus: 'OPEN',
                    };
                  })
                );
                setTickersUpdatedAt(now);
              }
              return;
            }

            // Active chart kline updates (strict symbol match!)
            if (klineStream && envelope.stream === klineStream && envelope.data && activeMeta?.binanceSymbol) {
              const msg = envelope.data as {
                s?: string;
                E?: number;
                k?: { t: number; o: string; h: string; l: string; c: string; v: string };
              };
              if (!msg.k) return;
              if (msg.s && msg.s.toUpperCase() !== activeMeta.binanceSymbol.toUpperCase()) return;

              const nextCandle: Candle = {
                time: Math.floor(msg.k.t / 1000),
                open: Number(msg.k.o),
                high: Number(msg.k.h),
                low: Number(msg.k.l),
                close: Number(msg.k.c),
                volume: Number(msg.k.v),
              };
              if (
                !Number.isFinite(nextCandle.close) ||
                nextCandle.close <= 0 ||
                nextCandle.high < Math.max(nextCandle.open, nextCandle.close) * 0.999999 ||
                nextCandle.low > Math.min(nextCandle.open, nextCandle.close) * 1.000001
              ) {
                return;
              }

              setCandles((prev) => {
                if (prev.length === 0) return prev;
                const last = prev[prev.length - 1];
                if (last.time === nextCandle.time) {
                  const copy = prev.slice();
                  copy[copy.length - 1] = nextCandle;
                  return copy;
                }
                if (nextCandle.time > last.time) {
                  return [...prev.slice(-299), nextCandle];
                }
                return prev;
              });

              const eventTs = msg.E && Number.isFinite(msg.E) && msg.E <= now + 60_000 ? msg.E : now;
              setCandlesUpdatedAt(eventTs);
              setServerDataStatus('LIVE');
            }
          } catch {
            // ignore malformed frame
          }
        };

        ws.onerror = () => {
          if (!disposed) setWsConnected(false);
        };

        ws.onclose = () => {
          if (disposed) return;
          setWsConnected(false);
          if (attempt < MAX_WS_RETRIES) {
            attempt += 1;
            setWsRetryCount(attempt);
            const delay = Math.min(30_000, 1_500 * 2 ** (attempt - 1));
            wsReconnectTimerRef.current = window.setTimeout(connect, delay);
          }
        };
      } catch {
        setWsConnected(false);
      }
    };

    connect();

    return () => {
      disposed = true;
      setWsConnected(false);
      if (wsReconnectTimerRef.current !== null) {
        window.clearTimeout(wsReconnectTimerRef.current);
        wsReconnectTimerRef.current = null;
      }
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
    };
  }, [symbol, timeframe, providerPref, activeMeta, isOnline]);

  // Guaranteed matching symbol + timeframe + provider candles only (never mix instruments!)
  const safeCandles = useMemo(
    () => (loadedKey === activeKey ? candles : []),
    [loadedKey, activeKey, candles]
  );

  // Chart technical indicators/overlays (NOT trading signals!) recalculate strictly on safeCandles
  const chartAnalysis: AnalysisResult | null = useMemo(() => {
    if (safeCandles.length < 30) return null;
    return runDeterministicAnalysis(symbol, timeframe, safeCandles, candlesSource);
  }, [symbol, timeframe, safeCandles, candlesSource]);

  const activeTicker = useMemo(() => {
    if (activeQuote && activeQuote.symbol === symbol) return activeQuote;
    return tickers.find((t) => t.symbol === symbol) || null;
  }, [activeQuote, tickers, symbol]);

  // STRICT CLIENT-SIDE FRESHNESS EVALUATION (never show LIVE when data is old!)
  const dataStatus: DataStatus = useMemo(() => {
    if (!isOnline) return 'DISCONNECTED';
    if (serverDataStatus === 'DISCONNECTED' && !candlesUpdatedAt) return 'DISCONNECTED';
    if (!candlesUpdatedAt || candlesUpdatedAt <= 0) return 'DISCONNECTED';

    const effectiveNow = freshnessNowMs + serverOffsetMs;
    const ageSec = Math.max(0, Math.floor((effectiveNow - candlesUpdatedAt) / 1000));

    if (activeMeta?.assetClass === 'CRYPTO' && (providerPref === 'auto' || providerPref === 'binance')) {
      if (ageSec <= 25 && (serverDataStatus === 'LIVE' || wsConnected)) return 'LIVE';
      if (ageSec <= 60) return 'DELAYED';
      if (ageSec <= 180) return 'STALE';
      return 'DISCONNECTED';
    }
    // Non-crypto REST providers (Twelve Data / Alpha Vantage)
    if (serverDataStatus === 'HISTORICAL') return 'HISTORICAL';
    if (ageSec <= 120) return 'DELAYED';
    if (ageSec <= 900) return 'STALE';
    return 'HISTORICAL';
  }, [isOnline, serverDataStatus, candlesUpdatedAt, freshnessNowMs, serverOffsetMs, activeMeta, providerPref, wsConnected]);

  const connectionState: ConnectionState = useMemo(() => {
    if (!isOnline) return 'offline';
    if (dataStatus === 'LIVE' && wsConnected) return 'live-ws';
    if (dataStatus === 'LIVE') return 'live-rest';
    if (dataStatus === 'DELAYED') return 'delayed';
    if (dataStatus === 'STALE') return 'stale';
    if (dataStatus === 'HISTORICAL') return 'historical';
    return 'disconnected';
  }, [isOnline, dataStatus, wsConnected]);

  const refresh = useCallback(async () => {
    const requestId = reqIdRef.current;
    await Promise.all([
      fetchProviders(),
      fetchInstruments(),
      fetchTickers(),
      fetchCandles(symbol, timeframe, providerPref, requestId, undefined, false),
      activeMeta && activeMeta.assetClass !== 'CRYPTO'
        ? fetchSingleQuote(symbol, providerPref, requestId)
        : Promise.resolve(),
      fetchOrderBookData(symbol, requestId),
    ]);
  }, [
    fetchProviders,
    fetchInstruments,
    fetchTickers,
    fetchCandles,
    fetchSingleQuote,
    fetchOrderBookData,
    symbol,
    timeframe,
    providerPref,
    activeMeta,
  ]);

  // Real-time Signal Lifecycle Tracker driven strictly by verified live market prices
  useEffect(() => {
    const currentSig = signalState.key === signalStorageKey ? signalState.signal : null;
    if (!currentSig || currentSig.action === 'WAIT') return;
    if (currentSig.symbol && currentSig.symbol !== symbol) return;

    const latestBar = safeCandles.length ? safeCandles[safeCandles.length - 1] : null;
    const livePrice = activeTicker?.symbol === symbol && activeTicker.price > 0
      ? activeTicker.price
      : latestBar?.close ?? 0;
    if (!Number.isFinite(livePrice) || livePrice <= 0) return;

    const nextLifecycle = evaluateSignalLifecycle(
      currentSig,
      livePrice,
      latestBar?.high,
      latestBar?.low,
      Date.now()
    );
    if (!nextLifecycle) return;

    const prevLc = currentSig.lifecycle;
    const lifecycleChanged =
      !prevLc ||
      prevLc.status !== nextLifecycle.status ||
      prevLc.entryTriggered !== nextLifecycle.entryTriggered ||
      prevLc.tp1Hit !== nextLifecycle.tp1Hit ||
      prevLc.tp2Hit !== nextLifecycle.tp2Hit ||
      prevLc.tp3Hit !== nextLifecycle.tp3Hit ||
      prevLc.slHit !== nextLifecycle.slHit;

    if (!lifecycleChanged) return;

    const updatedSig: SignalSetup = { ...currentSig, lifecycle: nextLifecycle };
    writeHistoricalSignal(signalStorageKey, updatedSig);
    setSignalState((prev) =>
      prev.key === signalStorageKey && prev.signal?.id === updatedSig.id
        ? { ...prev, signal: updatedSig }
        : prev
    );
    setSignalHistory((prev) => upsertSignalHistory(prev, updatedSig));
  }, [safeCandles, activeTicker, symbol, signalStorageKey, signalState.key, signalState.signal]);

  const togglePositionBox = useCallback(() => {
    setShowPositionBox((prev) => {
      const next = !prev;
      const cur = signalState.key === signalStorageKey ? signalState.signal : null;
      if (cur && cur.action !== 'WAIT') {
        const updated = { ...cur, showOnChart: next };
        writeHistoricalSignal(signalStorageKey, updated);
      }
      return next;
    });
  }, [signalState.key, signalState.signal, signalStorageKey]);

  const removePositionBox = useCallback(() => {
    setShowPositionBox(false);
    const cur = signalState.key === signalStorageKey ? signalState.signal : null;
    if (cur && cur.action !== 'WAIT') {
      const updated = { ...cur, showOnChart: false };
      writeHistoricalSignal(signalStorageKey, updated);
      setSignalState((prev) => (prev.key === signalStorageKey ? { ...prev, signal: updated } : prev));
    }
  }, [signalState.key, signalState.signal, signalStorageKey]);

  const revealPositionBox = useCallback(() => {
    const cur = signalState.key === signalStorageKey ? signalState.signal : null;
    if (cur && cur.action !== 'WAIT' && cur.validation?.valid !== false) {
      setShowPositionBox(true);
      const updated = { ...cur, showOnChart: true };
      writeHistoricalSignal(signalStorageKey, updated);
      setSignalState((prev) => (prev.key === signalStorageKey ? { ...prev, signal: updated } : prev));
    }
  }, [signalState.key, signalState.signal, signalStorageKey]);

  const activeSignal = signalState.key === signalStorageKey ? signalState.signal : null;
  const activeCommentary = signalState.key === signalStorageKey ? signalState.commentary : null;
  const activeSignalIsHistorical = signalState.key === signalStorageKey ? signalState.isHistorical : true;
  const activePositionSignal =
    activeSignal &&
    activeSignal.symbol === symbol &&
    activeSignal.action !== 'WAIT' &&
    activeSignal.validation?.valid !== false
      ? activeSignal
      : null;

  return {
    providers,
    instruments,
    tickers,
    tickersLoading,
    tickersError,
    tickersUpdatedAt,
    candles: safeCandles,
    candlesLoading,
    candlesError,
    candlesLimitation,
    candlesProvider,
    candlesSource,
    candlesUpdatedAt,
    dataStatus,
    validation,
    orderBook,
    orderBookNote,
    activeTicker,
    activeMeta,
    analysis: chartAnalysis,
    onDemandSignal: activeSignal,
    onDemandCommentary: activeCommentary,
    signalIsHistorical: activeSignalIsHistorical,
    signalHistory,
    activePositionSignal,
    showPositionBox: Boolean(showPositionBox && activePositionSignal),
    togglePositionBox,
    removePositionBox,
    revealPositionBox,
    signalLoading,
    signalError,
    runAiAnalysis,
    connectionState,
    wsConnected,
    wsRetryCount,
    refresh,
    fetchProviders,
    fetchInstruments,
  };
}
