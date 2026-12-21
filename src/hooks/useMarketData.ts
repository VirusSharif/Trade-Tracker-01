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
  EntryConfirmationMethod,
  MarketDataEnvelope,
  MarketSymbolMeta,
  OrderBookSnapshot,
  ProviderId,
  ProviderPreference,
  ProviderStatusInfo,
  SignalSetup,
  StreamMode,
  StreamStatusPayload,
  StreamTickPayload,
  Ticker24h,
  Timeframe,
  TwelveDataWsState,
} from '../types/trading';
import { splitCompletedCandles } from '../lib/analysisEngine';
import { applyLiveTickToCandleSeries } from '../lib/candleUtils';
import type { ValidatedActiveStrategy } from '../types/strategyLab';
import { evaluateActiveStrategyLive } from '../lib/strategyLab/liveStrategyEngine';

const CONFIRMATION_METHOD_KEY = 'tt_entry_confirmation_method';

function readStoredConfirmationMethod(): EntryConfirmationMethod {
  try {
    const raw = window.localStorage.getItem(CONFIRMATION_METHOD_KEY);
    if (raw === 'zone-rejection' || raw === 'touch' || raw === 'candle-close') return raw;
  } catch {
    // ignore storage errors
  }
  return 'candle-close';
}
import { useOnlineStatus } from './useOnlineStatus';
import {
  classifySignalBucket,
  flattenSignalStore,
  makePairKey,
  readSignalStore,
  recordSignalInStore,
  type SeparatedSignalStore,
} from '../lib/signalStore';

const TICKERS_BACKUP_POLL_MS = 60_000;
const KLINES_CRYPTO_BACKUP_POLL_MS = 45_000;
const ORDERBOOK_POLL_MS = 8_000;
const FRESHNESS_TICK_MS = 4_000;
const MAX_WS_RETRIES = 5;

function getTwelveDataPollIntervalMs(tf: Timeframe): number {
  switch (tf) {
    case '1m':
    case '5m':
      return 30_000; // 2 req/min — respects 8 req/min Free Basic tier
    case '15m':
    case '30m':
    case '1h':
      return 60_000;
    case '4h':
      return 120_000;
    case '1d':
    case '1w':
      return 300_000;
  }
}

export function useMarketData(
  symbol: string,
  timeframe: Timeframe,
  providerPref: ProviderPreference = 'auto',
  activeValidatedStrategy: ValidatedActiveStrategy | null = null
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
  const [confirmationMethod, setConfirmationMethodState] = useState<EntryConfirmationMethod>(
    readStoredConfirmationMethod
  );

  const setConfirmationMethod = useCallback((method: EntryConfirmationMethod) => {
    setConfirmationMethodState(method);
    try {
      window.localStorage.setItem(CONFIRMATION_METHOD_KEY, method);
    } catch {
      // ignore storage errors
    }
  }, []);

  const [orderBook, setOrderBook] = useState<OrderBookSnapshot | null>(null);
  const [orderBookNote, setOrderBookNote] = useState<string | null>(null);

  const [wsConnected, setWsConnected] = useState(false);
  const [wsRetryCount, setWsRetryCount] = useState(0);
  const [dataDelayMs, setDataDelayMs] = useState<number | null>(null);
  const [streamMode, setStreamMode] = useState<StreamMode>('none');
  const [tdWsState, setTdWsState] = useState<TwelveDataWsState>('closed');
  const [candlesFromCache, setCandlesFromCache] = useState(false);
  const [tdLastTickAt, setTdLastTickAt] = useState<number | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const wsReconnectTimerRef = useRef<number | null>(null);
  const tdSseRef = useRef<EventSource | null>(null);
  const tdLastTickAtRef = useRef<number | null>(null);
  const tdStreamModeRef = useRef<StreamMode>('none');
  const tdWsStateRef = useRef<TwelveDataWsState>('closed');
  const lastGapBackfillRef = useRef<number>(0);
  const lastQuoteSymbolRef = useRef<string>('');
  // Cross-timeframe UTC candle cache so live ticks update ALL timeframes seamlessly
  const tfCandlesCacheRef = useRef<Map<string, Candle[]>>(new Map());
  const reqIdRef = useRef(0);
  const analysisReqIdRef = useRef(0);

  // STRICT SEPARATED SIGNAL STORE (Fresh / Pending Entry / Active / Completed / Historical)
  const [signalStore, setSignalStore] = useState<SeparatedSignalStore>(() => readSignalStore());

  // STRICT ON-DEMAND AI SIGNAL STATE (never restores a historical WAIT/PULLBACK as a current signal!)
  const [signalState, setSignalState] = useState<{
    key: string;
    signal: SignalSetup | null;
    commentary: AiCommentary | null;
    isHistorical: boolean;
  }>(() => {
    const initialStore = readSignalStore();
    const pairKey = makePairKey(symbol, timeframe);
    const liveTrade = initialStore.active[pairKey] || initialStore.pending[pairKey] || null;
    return {
      key: pairKey,
      signal: liveTrade ? { ...liveTrade, isHistorical: false } : null,
      commentary: null,
      isHistorical: false,
    };
  });
  const [signalLoading, setSignalLoading] = useState(false);
  const [signalError, setSignalError] = useState<string | null>(null);
  const [showPositionBox, setShowPositionBox] = useState<boolean>(() => {
    const initialStore = readSignalStore();
    const pairKey = makePairKey(symbol, timeframe);
    const liveTrade = initialStore.active[pairKey] || initialStore.pending[pairKey] || null;
    return Boolean(liveTrade && liveTrade.action !== 'WAIT' && liveTrade.showOnChart !== false && liveTrade.validation?.valid !== false);
  });

  // Sync ONLY genuine active or non-expired pending trade signals when switching symbol/timeframe.
  // Historical WAIT / WAITING_FOR_PULLBACK snapshots STAY strictly inside signalStore.historical!
  useEffect(() => {
    // Cancel any in-flight analysis from the previous symbol/timeframe
    analysisReqIdRef.current += 1;
    setSignalLoading(false);

    const liveTrade = signalStore.active[signalStorageKey] || signalStore.pending[signalStorageKey] || null;
    setSignalState({
      key: signalStorageKey,
      signal: liveTrade ? { ...liveTrade, isHistorical: false } : null,
      commentary: null,
      isHistorical: false,
    });
    setShowPositionBox(
      Boolean(
        liveTrade &&
          liveTrade.symbol === symbol &&
          liveTrade.action !== 'WAIT' &&
          liveTrade.showOnChart !== false &&
          liveTrade.validation?.valid !== false
      )
    );
    setSignalError(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signalStorageKey, symbol]);

  const signalHistory = useMemo(() => flattenSignalStore(signalStore), [signalStore]);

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
          if (!silent) {
            setCandles([]);
            setLoadedKey(targetKey);
          }
          setCandlesProvider(json.provider || 'none');
          setCandlesSource(json.source || 'None');
          setCandlesUpdatedAt(null);
          setDataDelayMs(null);
          setStreamMode('none');
          setCandlesFromCache(false);
          setServerDataStatus(json.dataStatus === 'ERROR' || json.status === 'error' ? 'ERROR' : 'DISCONNECTED');
          setValidation(null);
          setCandlesLimitation(json.limitation || null);
          setCandlesError(json.warning || json.error || `HTTP ${res.status}`);
          return;
        }
        if (json.symbol && json.symbol !== sym) {
          return;
        }
        const incoming = json.data || [];
        tfCandlesCacheRef.current.set(`${sym}:${tf}`, incoming);
        setCandles(incoming);
        setLoadedKey(targetKey);
        setCandlesProvider(json.provider || 'none');
        setCandlesSource(json.source || 'Unknown Provider');
        setCandlesUpdatedAt(json.lastUpdated && json.lastUpdated > 0 ? json.lastUpdated : null);
        setDataDelayMs(typeof json.delayMs === 'number' && Number.isFinite(json.delayMs) ? json.delayMs : null);
        setStreamMode(json.streamMode || (json.provider === 'binance' ? 'ws' : 'rest'));
        setCandlesFromCache(Boolean(json.fromCache));
        setServerDataStatus(json.dataStatus || 'DISCONNECTED');
        setValidation(json.validation || null);
        setCandlesLimitation(json.limitation || null);
        setCandlesError(json.warning || null);
      } catch (err) {
        if ((err as Error).name === 'AbortError') return;
        if (requestId !== reqIdRef.current) return;
        setCandlesError(err instanceof Error ? err.message : 'Unable to load OHLCV candles.');
        setServerDataStatus('ERROR');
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
  // Always fetches fresh OHLCV candles for the selected timeframe and protects against stale async responses!
  const runAiAnalysis = useCallback(async () => {
    const analysisReqId = ++analysisReqIdRef.current;
    const reqKey = signalStorageKey;
    const targetSymbol = symbol;
    const targetTf = timeframe;
    const targetProvider = providerPref;
    setSignalLoading(true);
    setSignalError(null);

    try {
      // ONLY apply a validated Strategy Lab strategy if it was specifically calibrated for this exact timeframe!
      const tfMatchedStrategy =
        activeValidatedStrategy &&
        (!activeValidatedStrategy.strategy.calibratedTimeframe ||
          activeValidatedStrategy.strategy.calibratedTimeframe === targetTf) &&
        activeValidatedStrategy.evaluation.timeframesTested.includes(targetTf)
          ? activeValidatedStrategy
          : null;

      if (tfMatchedStrategy) {
        // Fetch fresh OHLCV candles for the selected timeframe before running the validated strategy
        const freshRes = await fetch(
          `/api/market/klines?symbol=${encodeURIComponent(targetSymbol)}&timeframe=${encodeURIComponent(targetTf)}&provider=${encodeURIComponent(targetProvider)}&limit=260&fresh=1`
        );
        if (analysisReqId !== analysisReqIdRef.current) return { commentary: null, signal: null };
        const freshJson = (await freshRes.json()) as MarketDataEnvelope<Candle[]> & { error?: string };
        const freshCandles = freshJson.data || [];
        if (freshRes.ok && freshCandles.length >= 60) {
          updateServerOffset(freshJson.serverTime);
          setCandles(freshCandles);
          setLoadedKey(`${targetSymbol}:${targetTf}:${targetProvider}`);
          setCandlesUpdatedAt(freshJson.lastUpdated && freshJson.lastUpdated > 0 ? freshJson.lastUpdated : null);
          setServerDataStatus(freshJson.dataStatus || 'DISCONNECTED');
          setValidation(freshJson.validation || null);

          const liveSig = evaluateActiveStrategyLive({
            activeStrategy: tfMatchedStrategy,
            candles: freshCandles,
            symbol: targetSymbol,
            displaySymbol: activeMeta?.displaySymbol || targetSymbol,
            timeframe: targetTf,
            source: `${freshJson.source || candlesSource} · Strategy v${tfMatchedStrategy.version}`,
            dataStatus: freshJson.dataStatus || serverDataStatus,
            lastCandleForming: freshJson.validation?.lastCandleForming,
          });
          const isActionableValid = liveSig.action !== 'WAIT' && liveSig.validation?.valid !== false;
          const freshSignal: SignalSetup = {
            ...liveSig,
            isHistorical: false,
            signalBucket: isActionableValid ? 'FRESH' : 'HISTORICAL',
            showOnChart: isActionableValid,
          };
          setSignalStore((prev) => recordSignalInStore(prev, freshSignal, true));
          setSignalState({
            key: reqKey,
            signal: freshSignal,
            commentary: null,
            isHistorical: false,
          });
          setShowPositionBox(isActionableValid);
          return { commentary: null, signal: freshSignal };
        }
      }

      const res = await fetch('/api/ai/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          symbol: targetSymbol,
          timeframe: targetTf,
          provider: targetProvider,
          confirmationMethod,
        }),
      });
      if (analysisReqId !== analysisReqIdRef.current) return { commentary: null, signal: null };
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
          signalBucket: isActionableValid ? 'FRESH' : 'HISTORICAL',
          symbol: targetSymbol,
          displaySymbol: activeMeta?.displaySymbol || targetSymbol,
          source: json.source || json.analysis.source,
          dataStatus: json.dataStatus || serverDataStatus,
          aiSummary: json.commentary?.executiveSummary,
          showOnChart: isActionableValid,
        };
        setSignalStore((prev) => recordSignalInStore(prev, freshSignal, true));
        setSignalState({
          key: reqKey,
          signal: freshSignal,
          commentary: json.commentary || null,
          isHistorical: false,
        });
        setShowPositionBox(isActionableValid);
        return { commentary: json.commentary || null, signal: freshSignal };
      }

      // If Gemini failed (e.g. quota or missing key), run server deterministic endpoint with fresh OHLCV
      const detRes = await fetch(
        `/api/analysis/deterministic?symbol=${encodeURIComponent(targetSymbol)}&timeframe=${encodeURIComponent(targetTf)}&provider=${encodeURIComponent(targetProvider)}&confirmationMethod=${encodeURIComponent(confirmationMethod)}`
      );
      if (analysisReqId !== analysisReqIdRef.current) return { commentary: null, signal: null };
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
        signalBucket: isActionableValid ? 'FRESH' : 'HISTORICAL',
        symbol: targetSymbol,
        displaySymbol: activeMeta?.displaySymbol || targetSymbol,
        source: detJson.source || detJson.analysis.source,
        dataStatus: detJson.dataStatus || serverDataStatus,
        showOnChart: isActionableValid,
      };
      setSignalStore((prev) => recordSignalInStore(prev, freshSignal, true));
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
      if (analysisReqId !== analysisReqIdRef.current) return { commentary: null, signal: null };
      const msg = err instanceof Error ? err.message : 'Unable to run AI analysis.';
      setSignalError(msg);
      throw err;
    } finally {
      if (analysisReqId === analysisReqIdRef.current) setSignalLoading(false);
      void fetchProviders();
    }
  }, [symbol, timeframe, providerPref, confirmationMethod, signalStorageKey, activeMeta, serverDataStatus, fetchProviders, activeValidatedStrategy, candlesSource, updateServerOffset]);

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

    const cachedTfBars = tfCandlesCacheRef.current.get(`${symbol}:${timeframe}`);
    if (cachedTfBars && cachedTfBars.length > 0 && providerPref !== 'alphavantage') {
      // Seed chart instantly with tick-synchronized cached bars while refreshing from server
      setCandles(cachedTfBars);
      setLoadedKey(`${symbol}:${timeframe}:${providerPref}`);
      setCandlesFromCache(true);
      setServerDataStatus('DELAYED');
    } else {
      setCandles([]);
      setLoadedKey('');
      setCandlesFromCache(false);
      setServerDataStatus('DISCONNECTED');
    }

    setActiveQuote(null);
    setOrderBook(null);
    setValidation(null);
    setCandlesUpdatedAt(null);
    setDataDelayMs(null);
    setCandlesError(null);
    setCandlesLimitation(null);
    setCandlesLoading(true);
    setWsConnected(false);
    setWsRetryCount(0);
    setStreamMode('none');
    setTdLastTickAt(null);
    tdLastTickAtRef.current = null;

    const controller = new AbortController();
    void fetchCandles(symbol, timeframe, providerPref, requestId, controller.signal, false);
    void fetchTickers(controller.signal); // Refresh watchlist when switching market category/symbol
    void fetchProviders();

    if (activeMeta && activeMeta.assetClass !== 'CRYPTO' && lastQuoteSymbolRef.current !== symbol) {
      lastQuoteSymbolRef.current = symbol;
      void fetchSingleQuote(symbol, providerPref, requestId, controller.signal);
    } else if (activeMeta?.assetClass === 'CRYPTO') {
      lastQuoteSymbolRef.current = '';
    }

    const isCryptoBinance =
      activeMeta?.assetClass === 'CRYPTO' && (providerPref === 'auto' || providerPref === 'binance');
    const isTwelveDataSymbol =
      Boolean(activeMeta?.twelveDataSymbol) &&
      !isCryptoBinance &&
      (providerPref === 'auto' || providerPref === 'twelvedata');

    let pollId: number | null = null;
    if (isCryptoBinance) {
      pollId = window.setInterval(() => {
        if (navigator.onLine && !document.hidden) {
          void fetchCandles(symbol, timeframe, providerPref, requestId, undefined, true);
        }
      }, KLINES_CRYPTO_BACKUP_POLL_MS);
    } else if (isTwelveDataSymbol) {
      // Adaptive REST polling fallback for XAU/USD and all Twelve Data instruments:
      // automatically pauses while live Twelve Data WS ticks are flowing or key is missing!
      const intervalMs = getTwelveDataPollIntervalMs(timeframe);
      pollId = window.setInterval(() => {
        if (!navigator.onLine || document.hidden) return;
        if (tdWsStateRef.current === 'missing-key') return;
        const lastTick = tdLastTickAtRef.current;
        const wsActiveAndFresh =
          tdStreamModeRef.current === 'ws' && lastTick !== null && Date.now() - lastTick <= 25_000;
        if (wsActiveAndFresh) return;
        void fetchCandles(symbol, timeframe, providerPref, requestId, undefined, true);
        void fetchSingleQuote(symbol, providerPref, requestId);
      }, intervalMs);
    }

    return () => {
      controller.abort();
      if (pollId !== null) window.clearInterval(pollId);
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

  // Twelve Data Server-Sent Events (SSE) bridge -> singleton server-side WebSocket hub.
  // Streams real-time XAU/USD (and other Forex/Metals/Stocks) ticks without exposing TWELVE_DATA_API_KEY.
  useEffect(() => {
    const isCryptoBinance =
      activeMeta?.assetClass === 'CRYPTO' && (providerPref === 'auto' || providerPref === 'binance');
    const shouldStreamTwelveData =
      isOnline &&
      Boolean(activeMeta?.twelveDataSymbol) &&
      !isCryptoBinance &&
      (providerPref === 'auto' || providerPref === 'twelvedata');

    if (!shouldStreamTwelveData) {
      if (tdSseRef.current) {
        tdSseRef.current.close();
        tdSseRef.current = null;
      }
      if (!isCryptoBinance) {
        setTdWsState('closed');
        tdWsStateRef.current = 'closed';
        tdStreamModeRef.current = 'none';
      }
      return;
    }

    let disposed = false;
    const url = `/api/market/stream?symbol=${encodeURIComponent(symbol)}`;
    const es = new EventSource(url);
    tdSseRef.current = es;

    es.addEventListener('status', (ev) => {
      if (disposed) return;
      try {
        const status = JSON.parse((ev as MessageEvent<string>).data) as StreamStatusPayload;
        if (status.symbol !== symbol) return;
        setTdWsState(status.wsState);
        tdWsStateRef.current = status.wsState;
        setStreamMode(status.streamMode);
        tdStreamModeRef.current = status.streamMode;
        setWsRetryCount(status.retryCount);
        const isLiveWs = status.streamMode === 'ws' && status.wsState === 'connected';
        setWsConnected(isLiveWs);
        if (typeof status.delayMs === 'number' && Number.isFinite(status.delayMs)) {
          setDataDelayMs(status.delayMs);
        }
        if (status.wsState === 'error') {
          setServerDataStatus('ERROR');
          if (status.message) setCandlesError(status.message);
        } else if (status.wsState === 'fallback-rest' && status.message) {
          setCandlesLimitation(status.message);
        } else if (status.wsState === 'missing-key' && status.message) {
          setCandlesLimitation(status.message);
        }
      } catch {
        // ignore malformed frame
      }
    });

    es.addEventListener('tick', (ev) => {
      if (disposed) return;
      try {
        const tick = JSON.parse((ev as MessageEvent<string>).data) as StreamTickPayload;
        if (tick.symbol !== symbol || !Number.isFinite(tick.price) || tick.price <= 0) return;

        tdLastTickAtRef.current = tick.receivedAtMs;
        tdStreamModeRef.current = 'ws';
        setTdLastTickAt(tick.receivedAtMs);
        setStreamMode('ws');
        setWsConnected(true);
        setCandlesFromCache(false);
        setCandlesUpdatedAt(tick.exchangeTimeMs || tick.receivedAtMs);
        setDataDelayMs(tick.delayMs);
        const isTickFresh =
          tick.delayMs <= 70_000 &&
          (tick.timestamp % 60 === 0 || tick.delayMs <= 20_000);
        setServerDataStatus(isTickFresh ? 'LIVE' : 'DELAYED');

        // If a candle gap was detected on the active timeframe (e.g. skipped bar), perform
        // one throttled incremental REST backfill without fabricating intermediate candles.
        if (tick.updatedTimeframes?.[timeframe]?.hasGap && Date.now() - lastGapBackfillRef.current > 20_000) {
          lastGapBackfillRef.current = Date.now();
          void fetchCandles(symbol, timeframe, providerPref, reqIdRef.current, undefined, true);
        }

        // Merge incoming tick across ALL cached timeframes (1m..1w)
        const allTfs: Timeframe[] = ['1m', '5m', '15m', '30m', '1h', '4h', '1d', '1w'];
        for (const tfKey of allTfs) {
          const cacheKey = `${symbol}:${tfKey}`;
          const existing = tfCandlesCacheRef.current.get(cacheKey);
          if (!existing || existing.length === 0) continue;
          const merged = applyLiveTickToCandleSeries(existing, tfKey, tick.price, tick.timestamp, { maxBars: 300 });
          if (merged) {
            tfCandlesCacheRef.current.set(cacheKey, merged.candles);
          }
        }

        // Update active chart candle series directly without reloading full history
        setCandles((prev) => {
          if (prev.length === 0) return prev;
          const merged = applyLiveTickToCandleSeries(prev, timeframe, tick.price, tick.timestamp, { maxBars: 300 });
          return merged ? merged.candles : prev;
        });

        // Update active quote & watchlist price
        setActiveQuote((prev) => {
          const open = prev?.openPrice && prev.openPrice > 0 ? prev.openPrice : tick.price;
          const change = tick.price - open;
          const pct = open > 0 ? (change / open) * 100 : 0;
          const nextStatus: DataStatus = isTickFresh ? 'LIVE' : 'DELAYED';
          const next: Ticker24h = {
            symbol,
            displaySymbol: activeMeta?.displaySymbol || symbol,
            assetClass: activeMeta?.assetClass || 'FOREX',
            price: tick.price,
            openPrice: open,
            highPrice: prev ? Math.max(prev.highPrice, tick.price) : tick.price,
            lowPrice: prev ? Math.min(prev.lowPrice, tick.price) : tick.price,
            priceChange: change,
            priceChangePercent: pct,
            volume: tick.dayVolume ?? prev?.volume ?? 0,
            quoteVolume: prev?.quoteVolume ?? 0,
            weightedAvgPrice: tick.price,
            count: (prev?.count ?? 0) + 1,
            marketStatus: nextStatus === 'LIVE' ? 'OPEN' : 'DELAYED',
            dataStatus: nextStatus,
            provider: 'twelvedata',
            source: 'Twelve Data WebSocket',
            updatedAt: tick.exchangeTimeMs || tick.receivedAtMs,
            exchangeTime: tick.exchangeTimeMs,
          };
          return next;
        });

        setTickers((prev) =>
          prev.map((t) => {
            if (t.symbol !== symbol) return t;
            const open = t.openPrice > 0 ? t.openPrice : tick.price;
            const change = tick.price - open;
            const pct = open > 0 ? (change / open) * 100 : t.priceChangePercent;
            return {
              ...t,
              price: tick.price,
              highPrice: Math.max(t.highPrice, tick.price),
              lowPrice: Math.min(t.lowPrice, tick.price),
              priceChange: change,
              priceChangePercent: pct,
              updatedAt: tick.exchangeTimeMs || tick.receivedAtMs,
              exchangeTime: tick.exchangeTimeMs,
              dataStatus: isTickFresh ? 'LIVE' : 'DELAYED',
              marketStatus: isTickFresh ? 'OPEN' : 'DELAYED',
            };
          })
        );
        setTickersUpdatedAt(tick.receivedAtMs);
      } catch {
        // ignore malformed tick frame
      }
    });

    es.onerror = () => {
      if (disposed) return;
      setWsConnected(false);
    };

    return () => {
      disposed = true;
      es.close();
      if (tdSseRef.current === es) {
        tdSseRef.current = null;
      }
    };
  }, [symbol, timeframe, providerPref, activeMeta, isOnline]);

  // Guaranteed matching symbol + timeframe + provider candles only (never mix instruments!)
  const safeCandles = useMemo(
    () => (loadedKey === activeKey ? candles : []),
    [loadedKey, activeKey, candles]
  );

  // Chart technical indicators/overlays (NOT trading signals!) recalculate strictly on completed candles
  const chartAnalysis: AnalysisResult | null = useMemo(() => {
    if (safeCandles.length < 30) return null;
    return runDeterministicAnalysis(symbol, timeframe, safeCandles, candlesSource, undefined, {
      lastCandleForming: validation?.lastCandleForming,
      confirmationMethod,
      dataFreshness: serverDataStatus,
      lastUpdatedMs: candlesUpdatedAt ?? undefined,
    });
  }, [symbol, timeframe, safeCandles, candlesSource, validation?.lastCandleForming, confirmationMethod, serverDataStatus, candlesUpdatedAt]);

  const activeTicker = useMemo(() => {
    if (activeQuote && activeQuote.symbol === symbol) return activeQuote;
    return tickers.find((t) => t.symbol === symbol) || null;
  }, [activeQuote, tickers, symbol]);

  // STRICT CLIENT-SIDE FRESHNESS EVALUATION (never show LIVE when data is cached, historical, or old!)
  const dataStatus: DataStatus = useMemo(() => {
    if (!isOnline) return 'DISCONNECTED';
    if (serverDataStatus === 'ERROR') return 'ERROR';
    if (serverDataStatus === 'DISCONNECTED' && !candlesUpdatedAt) return 'DISCONNECTED';
    if (!candlesUpdatedAt || candlesUpdatedAt <= 0) return 'DISCONNECTED';

    const effectiveNow = freshnessNowMs + serverOffsetMs;
    const ageSec = Math.max(0, Math.floor((effectiveNow - candlesUpdatedAt) / 1000));

    if (activeMeta?.assetClass === 'CRYPTO' && (providerPref === 'auto' || providerPref === 'binance')) {
      if (!candlesFromCache && ageSec <= 25 && (serverDataStatus === 'LIVE' || wsConnected)) return 'LIVE';
      if (ageSec <= 60) return 'DELAYED';
      if (ageSec <= 180) return 'STALE';
      return 'DISCONNECTED';
    }
    // Twelve Data / Alpha Vantage (Forex, Metals XAU/USD, Stocks)
    if (tdLastTickAt && streamMode === 'ws' && wsConnected && !candlesFromCache) {
      const tickAgeSec = Math.max(0, Math.floor((freshnessNowMs - tdLastTickAt) / 1000));
      if (tickAgeSec <= 20 && (dataDelayMs === null || dataDelayMs <= 70_000)) return 'LIVE';
      if (tickAgeSec <= 90) return 'DELAYED';
      return 'STALE';
    }
    if (serverDataStatus === 'HISTORICAL') return 'HISTORICAL';
    if (candlesFromCache && ageSec > 120) return 'HISTORICAL';
    if (ageSec <= 120) return 'DELAYED';
    if (ageSec <= 900) return 'STALE';
    return 'HISTORICAL';
  }, [
    isOnline,
    serverDataStatus,
    candlesUpdatedAt,
    freshnessNowMs,
    serverOffsetMs,
    activeMeta,
    providerPref,
    wsConnected,
    candlesFromCache,
    tdLastTickAt,
    streamMode,
    dataDelayMs,
  ]);

  const connectionState: ConnectionState = useMemo(() => {
    if (!isOnline) return 'offline';
    if (dataStatus === 'ERROR') return 'error';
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

  // Real-time Signal Lifecycle Tracker driven strictly by verified OHLC data
  // (candle-close & zone-rejection entries ONLY confirm on completed candles!)
  useEffect(() => {
    const currentSig = signalState.key === signalStorageKey ? signalState.signal : null;
    if (!currentSig || currentSig.action === 'WAIT') return;
    if (currentSig.symbol && currentSig.symbol !== symbol) return;
    if (safeCandles.length === 0) return;

    const { confirmedCandles, formingCandle } = splitCompletedCandles(safeCandles, timeframe, {
      lastCandleForming: validation?.lastCandleForming,
    });
    const latestCompleted = confirmedCandles.length ? confirmedCandles[confirmedCandles.length - 1] : null;
    const latestBar = formingCandle || latestCompleted;
    const livePrice =
      activeTicker?.symbol === symbol && activeTicker.price > 0
        ? activeTicker.price
        : latestBar?.close ?? 0;
    if (!Number.isFinite(livePrice) || livePrice <= 0) return;

    const sigMethod: EntryConfirmationMethod =
      currentSig.lifecycle?.confirmationMethod || currentSig.confirmationMethod || confirmationMethod;

    let nextLifecycle = currentSig.lifecycle;

    // 1. If pending and a newer completed candle closed AFTER signal's confirmed candle, check completed-candle confirmation
    if (
      latestCompleted &&
      (!currentSig.confirmedCandleTime || latestCompleted.time > currentSig.confirmedCandleTime)
    ) {
      nextLifecycle = evaluateSignalLifecycle(
        { ...currentSig, lifecycle: nextLifecycle },
        latestCompleted.close,
        latestCompleted.high,
        latestCompleted.low,
        Date.now(),
        {
          candle: latestCompleted,
          isFormingCandle: false,
          confirmationMethod: sigMethod,
          skipSameBarExitCheck: true,
        }
      );
    }

    // 2. Monitor live price / forming bar (triggers 'touch' entries, pre-entry invalidation, and active SL/TP)
    if (latestBar) {
      nextLifecycle = evaluateSignalLifecycle(
        { ...currentSig, lifecycle: nextLifecycle },
        livePrice,
        latestBar.high,
        latestBar.low,
        Date.now(),
        {
          candle: { ...latestBar, close: livePrice },
          isFormingCandle: Boolean(formingCandle),
          confirmationMethod: sigMethod,
          skipSameBarExitCheck: !nextLifecycle?.entryTriggered,
        }
      );
    }

    if (!nextLifecycle) return;

    const prevLc = currentSig.lifecycle;
    const lifecycleChanged =
      !prevLc ||
      prevLc.status !== nextLifecycle.status ||
      prevLc.isPending !== nextLifecycle.isPending ||
      prevLc.entryTriggered !== nextLifecycle.entryTriggered ||
      prevLc.tp1Hit !== nextLifecycle.tp1Hit ||
      prevLc.tp2Hit !== nextLifecycle.tp2Hit ||
      prevLc.tp3Hit !== nextLifecycle.tp3Hit ||
      prevLc.slHit !== nextLifecycle.slHit ||
      prevLc.invalidatedBeforeEntry !== nextLifecycle.invalidatedBeforeEntry ||
      prevLc.isAmbiguousOutcome !== nextLifecycle.isAmbiguousOutcome;

    if (!lifecycleChanged) return;

    const updatedSig: SignalSetup = {
      ...currentSig,
      lifecycle: nextLifecycle,
      entryTriggeredCandleTime: nextLifecycle.entryTriggeredCandleTime ?? currentSig.entryTriggeredCandleTime,
      actualEntryPrice: nextLifecycle.actualEntryPrice ?? currentSig.actualEntryPrice,
      signalState: nextLifecycle.entryTriggered
        ? 'ACTIVE'
        : nextLifecycle.isPending
          ? 'PENDING_ENTRY'
          : currentSig.signalState,
    };
    const nextBucket = classifySignalBucket(updatedSig);
    updatedSig.signalBucket = nextBucket;
    setSignalStore((prev) => recordSignalInStore(prev, updatedSig, false));
    setSignalState((prev) =>
      prev.key === signalStorageKey && prev.signal?.id === updatedSig.id
        ? { ...prev, signal: updatedSig }
        : prev
    );
  }, [safeCandles, activeTicker, symbol, timeframe, validation?.lastCandleForming, confirmationMethod, signalStorageKey, signalState.key, signalState.signal]);

  const togglePositionBox = useCallback(() => {
    setShowPositionBox((prev) => {
      const next = !prev;
      const cur = signalState.key === signalStorageKey ? signalState.signal : null;
      if (cur && cur.action !== 'WAIT') {
        const updated = { ...cur, showOnChart: next };
        setSignalStore((s) => recordSignalInStore(s, updated, false));
      }
      return next;
    });
  }, [signalState.key, signalState.signal, signalStorageKey]);

  const removePositionBox = useCallback(() => {
    setShowPositionBox(false);
    const cur = signalState.key === signalStorageKey ? signalState.signal : null;
    if (cur && cur.action !== 'WAIT') {
      const updated = { ...cur, showOnChart: false };
      setSignalStore((s) => recordSignalInStore(s, updated, false));
      setSignalState((prev) => (prev.key === signalStorageKey ? { ...prev, signal: updated } : prev));
    }
  }, [signalState.key, signalState.signal, signalStorageKey]);

  const revealPositionBox = useCallback(() => {
    const cur = signalState.key === signalStorageKey ? signalState.signal : null;
    if (cur && cur.action !== 'WAIT' && cur.validation?.valid !== false) {
      setShowPositionBox(true);
      const updated = { ...cur, showOnChart: true };
      setSignalStore((s) => recordSignalInStore(s, updated, false));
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

  const lastDiagnostics = activeSignal?.diagnostics ?? chartAnalysis?.diagnostics ?? null;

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
    signalBuckets: signalStore,
    lastDiagnostics,
    activePositionSignal,
    showPositionBox: Boolean(showPositionBox && activePositionSignal),
    togglePositionBox,
    removePositionBox,
    revealPositionBox,
    signalLoading,
    signalError,
    confirmationMethod,
    setConfirmationMethod,
    runAiAnalysis,
    connectionState,
    wsConnected,
    wsRetryCount,
    dataDelayMs,
    streamMode,
    tdWsState,
    refresh,
    fetchProviders,
    fetchInstruments,
  };
}
