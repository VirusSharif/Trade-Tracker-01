import type {
  StreamMode,
  StreamStatusPayload,
  StreamTickPayload,
  TwelveDataWsState,
} from '../../src/types/trading.ts';
import {
  applyLiveTickToAllCachedTimeframes,
  getTwelveDataApiKey,
  isTwelveDataConfigured,
  TWELVE_DATA_WS_URL,
} from './twelveDataProvider.ts';

export interface StreamHubCallbacks {
  onTick: (tick: StreamTickPayload) => void;
  onStatus: (status: StreamStatusPayload) => void;
}

interface SymbolSubscriptionState {
  canonicalSymbol: string;
  twelveDataSymbol: string;
  listeners: Set<StreamHubCallbacks>;
  subscribedOnSocket: boolean;
  lastTickAt: number | null;
  lastPrice: number | null;
  delayMs: number | null;
  unavailableReason: string | null;
}

interface MinimalWebSocket {
  readyState: number;
  onopen: ((ev: unknown) => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
  onerror: ((ev: unknown) => void) | null;
  onclose: ((ev: unknown) => void) | null;
  send(data: string): void;
  close(code?: number, reason?: string): void;
}

type WebSocketFactory = (url: string) => MinimalWebSocket;

const WS_OPEN = 1;
const WS_CONNECTING = 0;
const HEARTBEAT_INTERVAL_MS = 10_000;
const IDLE_WATCHDOG_MS = 45_000;
const IDLE_CLOSE_GRACE_MS = 15_000;
const MAX_RETRIES = 5;

function defaultWebSocketFactory(url: string): MinimalWebSocket {
  return new WebSocket(url) as unknown as MinimalWebSocket;
}

function isPlanOrAuthError(message: string): boolean {
  const lower = message.toLowerCase();
  return (
    lower.includes('apikey') ||
    lower.includes('api key') ||
    lower.includes('invalid api') ||
    lower.includes('plan') ||
    lower.includes('upgrade') ||
    lower.includes('pro') ||
    lower.includes('grow') ||
    lower.includes('not available') ||
    lower.includes('credit') ||
    lower.includes('unauthorized') ||
    lower.includes('forbidden') ||
    lower.includes('permission') ||
    lower.includes('trial')
  );
}

/**
 * Singleton Twelve Data WebSocket hub.
 * - Maintains at most ONE outbound WebSocket connection to Twelve Data across all users/tabs.
 * - Reference-counts subscribed symbols (e.g. XAU/USD) so duplicate connections are never created.
 * - Sends 10s heartbeats, enforces idle watchdog & exponential backoff reconnects.
 * - Gracefully detects Basic/Free plan restrictions from `subscribe-status` and falls back to REST polling
 *   without spinning in reconnect loops.
 * - Merges incoming verified price ticks across ALL cached UTC timeframes (1m..1w).
 */
export class TwelveDataStreamHub {
  private ws: MinimalWebSocket | null = null;
  private wsState: TwelveDataWsState = 'closed';
  private retryCount = 0;
  private lastHeartbeatAt: number | null = null;
  private lastFrameAt = 0;
  private lastSocketError: string | null = null;
  private globalFallbackReason: string | null = null;

  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private idleCloseTimer: ReturnType<typeof setTimeout> | null = null;

  private subs = new Map<string, SymbolSubscriptionState>(); // keyed by twelveDataSymbol
  private wsFactory: WebSocketFactory = defaultWebSocketFactory;

  setWebSocketFactory(factory: WebSocketFactory | null): void {
    this.wsFactory = factory ?? defaultWebSocketFactory;
  }

  getSnapshot(canonicalSymbol: string, twelveDataSymbol: string): StreamStatusPayload {
    const sub = this.subs.get(twelveDataSymbol);
    const configured = isTwelveDataConfigured();
    if (!configured) {
      return {
        symbol: canonicalSymbol,
        twelveDataSymbol,
        streamMode: 'none',
        wsState: 'missing-key',
        dataStatus: 'DISCONNECTED',
        lastTickAt: null,
        lastHeartbeatAt: null,
        lastPrice: null,
        delayMs: null,
        retryCount: 0,
        message: 'TWELVE_DATA_API_KEY is not configured in Settings > Secrets.',
      };
    }

    const fallbackMsg = sub?.unavailableReason || this.globalFallbackReason;
    if (fallbackMsg) {
      return {
        symbol: canonicalSymbol,
        twelveDataSymbol,
        streamMode: 'rest',
        wsState: 'fallback-rest',
        dataStatus: sub?.lastTickAt ? 'DELAYED' : 'DELAYED',
        lastTickAt: sub?.lastTickAt ?? null,
        lastHeartbeatAt: this.lastHeartbeatAt,
        lastPrice: sub?.lastPrice ?? null,
        delayMs: sub?.delayMs ?? null,
        retryCount: this.retryCount,
        message: fallbackMsg,
      };
    }

    const tickAgeMs = sub?.lastTickAt ? Date.now() - sub.lastTickAt : Infinity;
    const isWsLive =
      this.wsState === 'connected' &&
      Boolean(sub?.subscribedOnSocket) &&
      tickAgeMs <= 20_000 &&
      (sub?.delayMs === null || sub?.delayMs === undefined || sub.delayMs <= 70_000);
    const streamMode: StreamMode =
      this.wsState === 'connected' && sub?.subscribedOnSocket ? 'ws' : 'rest';

    let dataStatus: StreamStatusPayload['dataStatus'] = 'DELAYED';
    if (isWsLive) {
      dataStatus = 'LIVE';
    } else if (this.wsState === 'error') {
      dataStatus = 'ERROR';
    } else if (this.wsState === 'connecting' || this.wsState === 'reconnecting') {
      dataStatus = 'DELAYED';
    } else if (this.wsState === 'closed' && !sub?.lastTickAt) {
      dataStatus = 'DISCONNECTED';
    } else if (tickAgeMs > 120_000 && sub?.lastTickAt) {
      dataStatus = 'STALE';
    }

    return {
      symbol: canonicalSymbol,
      twelveDataSymbol,
      streamMode,
      wsState: this.wsState,
      dataStatus,
      lastTickAt: sub?.lastTickAt ?? null,
      lastHeartbeatAt: this.lastHeartbeatAt,
      lastPrice: sub?.lastPrice ?? null,
      delayMs: sub?.delayMs ?? null,
      retryCount: this.retryCount,
      message: this.lastSocketError ?? undefined,
    };
  }

  subscribe(
    canonicalSymbol: string,
    twelveDataSymbol: string,
    callbacks: StreamHubCallbacks
  ): () => void {
    let sub = this.subs.get(twelveDataSymbol);
    if (!sub) {
      sub = {
        canonicalSymbol,
        twelveDataSymbol,
        listeners: new Set(),
        subscribedOnSocket: false,
        lastTickAt: null,
        lastPrice: null,
        delayMs: null,
        unavailableReason: null,
      };
      this.subs.set(twelveDataSymbol, sub);
    }
    sub.listeners.add(callbacks);

    if (this.idleCloseTimer) {
      clearTimeout(this.idleCloseTimer);
      this.idleCloseTimer = null;
    }

    // Immediately push current status snapshot to the new subscriber
    callbacks.onStatus(this.getSnapshot(canonicalSymbol, twelveDataSymbol));

    if (isTwelveDataConfigured() && !this.globalFallbackReason && !sub.unavailableReason) {
      this.ensureConnected();
      if (this.ws && this.ws.readyState === WS_OPEN && !sub.subscribedOnSocket) {
        this.sendSubscribe(twelveDataSymbol);
      }
    }

    let unsubscribed = false;
    return () => {
      if (unsubscribed) return;
      unsubscribed = true;
      const current = this.subs.get(twelveDataSymbol);
      if (!current) return;
      current.listeners.delete(callbacks);
      if (current.listeners.size === 0) {
        if (this.ws && this.ws.readyState === WS_OPEN && current.subscribedOnSocket) {
          this.sendUnsubscribe(twelveDataSymbol);
        }
        this.subs.delete(twelveDataSymbol);
      }
      if (this.subs.size === 0) {
        this.scheduleIdleClose();
      }
    };
  }

  private scheduleIdleClose(): void {
    if (this.idleCloseTimer) clearTimeout(this.idleCloseTimer);
    this.idleCloseTimer = setTimeout(() => {
      this.idleCloseTimer = null;
      if (this.subs.size === 0) {
        this.teardownSocket('closed');
      }
    }, IDLE_CLOSE_GRACE_MS);
  }

  private ensureConnected(): void {
    if (this.globalFallbackReason) return;
    if (this.ws && (this.ws.readyState === WS_OPEN || this.ws.readyState === WS_CONNECTING)) {
      return;
    }
    if (this.reconnectTimer) {
      // Wait for scheduled backoff reconnect
      return;
    }

    const apiKey = getTwelveDataApiKey();
    if (!apiKey) {
      this.wsState = 'missing-key';
      this.broadcastAllStatuses();
      return;
    }

    this.wsState = this.retryCount > 0 ? 'reconnecting' : 'connecting';
    this.broadcastAllStatuses();

    const url = `${TWELVE_DATA_WS_URL}?apikey=${encodeURIComponent(apiKey)}`;
    let socket: MinimalWebSocket;
    try {
      socket = this.wsFactory(url);
    } catch (err) {
      this.lastSocketError = err instanceof Error ? err.message : 'Unable to open Twelve Data WebSocket.';
      this.wsState = 'error';
      this.scheduleReconnect();
      this.broadcastAllStatuses();
      return;
    }

    this.ws = socket;

    socket.onopen = () => {
      if (this.ws !== socket) return;
      this.wsState = 'connected';
      this.retryCount = 0;
      this.lastSocketError = null;
      this.lastFrameAt = Date.now();
      this.startHeartbeat();

      // Subscribe all currently active reference-counted symbols on this single connection
      for (const [tdSym, sub] of this.subs.entries()) {
        if (sub.listeners.size > 0 && !sub.unavailableReason) {
          this.sendSubscribe(tdSym);
        }
      }
      this.broadcastAllStatuses();
    };

    socket.onmessage = (ev) => {
      if (this.ws !== socket) return;
      this.lastFrameAt = Date.now();
      let payload: Record<string, unknown>;
      try {
        const text = typeof ev.data === 'string' ? ev.data : String(ev.data ?? '');
        payload = JSON.parse(text) as Record<string, unknown>;
      } catch {
        return;
      }
      this.handleMessage(payload);
    };

    socket.onerror = () => {
      if (this.ws !== socket) return;
      this.lastSocketError = 'Twelve Data WebSocket connection error; falling back to REST polling.';
      this.wsState = 'error';
      this.broadcastAllStatuses();
    };

    socket.onclose = () => {
      if (this.ws !== socket) return;
      this.stopHeartbeat();
      this.ws = null;
      for (const sub of this.subs.values()) {
        sub.subscribedOnSocket = false;
      }
      if (this.globalFallbackReason) {
        this.wsState = 'fallback-rest';
        this.broadcastAllStatuses();
        return;
      }
      if (this.subs.size > 0) {
        this.scheduleReconnect();
      } else {
        this.wsState = 'closed';
      }
      this.broadcastAllStatuses();
    };
  }

  private handleMessage(msg: Record<string, unknown>): void {
    const event = typeof msg.event === 'string' ? msg.event : '';

    if (event === 'heartbeat') {
      this.lastHeartbeatAt = Date.now();
      return;
    }

    if (event === 'subscribe-status') {
      this.handleSubscribeStatus(msg);
      return;
    }

    if (event === 'price') {
      this.handlePriceEvent(msg);
      return;
    }

    if (msg.status === 'error' || typeof msg.code === 'number') {
      const text = typeof msg.message === 'string' ? msg.message : 'Twelve Data WebSocket error.';
      this.lastSocketError = text;
      if (isPlanOrAuthError(text) || msg.code === 401 || msg.code === 403) {
        this.globalFallbackReason = `WebSocket unavailable (${text}). Using REST polling.`;
        this.teardownSocket('fallback-rest');
      } else {
        this.wsState = 'error';
      }
      this.broadcastAllStatuses();
    }
  }

  private handleSubscribeStatus(msg: Record<string, unknown>): void {
    const successItems = this.extractSymbolsFromField(msg.success);
    for (const sym of successItems) {
      const sub = this.subs.get(sym);
      if (sub) {
        sub.subscribedOnSocket = true;
        sub.unavailableReason = null;
        this.broadcastStatus(sub);
      }
    }

    const fails = msg.fails;
    const failedEntries = this.extractFailMessages(fails);
    if (failedEntries.length > 0) {
      for (const { symbol, reason } of failedEntries) {
        const sub = symbol ? this.subs.get(symbol) : undefined;
        const msgText =
          reason ||
          (msg.status === 'error'
            ? 'Twelve Data subscription rejected (plan may not support WebSocket streaming for this symbol).'
            : 'Subscription rejected by Twelve Data WebSocket.');
        if (sub) {
          sub.subscribedOnSocket = false;
          sub.unavailableReason = `${msgText} Using REST polling fallback.`;
          this.broadcastStatus(sub);
        }
        if (isPlanOrAuthError(msgText)) {
          this.globalFallbackReason = `${msgText} Using REST polling fallback.`;
        }
      }
      if (this.globalFallbackReason) {
        this.teardownSocket('fallback-rest');
        this.broadcastAllStatuses();
      }
      return;
    }

    if (msg.status === 'error') {
      const errMsg =
        typeof msg.message === 'string'
          ? msg.message
          : 'Twelve Data WebSocket plan does not permit this subscription.';
      this.globalFallbackReason = `${errMsg} Using REST polling fallback.`;
      this.teardownSocket('fallback-rest');
      this.broadcastAllStatuses();
    }
  }

  private extractSymbolsFromField(field: unknown): string[] {
    if (!field) return [];
    if (Array.isArray(field)) {
      const out: string[] = [];
      for (const item of field) {
        if (typeof item === 'string') out.push(item);
        else if (item && typeof item === 'object' && typeof (item as Record<string, unknown>).symbol === 'string') {
          out.push(String((item as Record<string, unknown>).symbol));
        }
      }
      return out;
    }
    if (typeof field === 'object') {
      return Object.keys(field as Record<string, unknown>);
    }
    return [];
  }

  private extractFailMessages(fails: unknown): Array<{ symbol?: string; reason?: string }> {
    if (!fails) return [];
    if (Array.isArray(fails)) {
      return fails.map((item) => {
        if (typeof item === 'string') return { symbol: item, reason: 'Subscription failed.' };
        if (item && typeof item === 'object') {
          const obj = item as Record<string, unknown>;
          return {
            symbol: typeof obj.symbol === 'string' ? obj.symbol : undefined,
            reason:
              typeof obj.message === 'string'
                ? obj.message
                : typeof obj.reason === 'string'
                  ? obj.reason
                  : undefined,
          };
        }
        return {};
      });
    }
    if (typeof fails === 'object') {
      return Object.entries(fails as Record<string, unknown>).map(([symbol, val]) => ({
        symbol,
        reason:
          typeof val === 'string'
            ? val
            : val && typeof val === 'object' && typeof (val as Record<string, unknown>).message === 'string'
              ? String((val as Record<string, unknown>).message)
              : undefined,
      }));
    }
    return [];
  }

  private handlePriceEvent(msg: Record<string, unknown>): void {
    const tdSymbol = typeof msg.symbol === 'string' ? msg.symbol : '';
    const sub = this.subs.get(tdSymbol);
    if (!sub) return;

    const price = Number(msg.price);
    if (!Number.isFinite(price) || price <= 0) return;

    const receivedAtMs = Date.now();
    const rawTs = Number(msg.timestamp);
    const tickTsSec =
      Number.isFinite(rawTs) && rawTs > 946684800 && rawTs <= Math.floor(receivedAtMs / 1000) + 60
        ? Math.floor(rawTs)
        : Math.floor(receivedAtMs / 1000);
    const exchangeTimeMs = tickTsSec * 1000;
    const delayMs = Math.max(0, receivedAtMs - exchangeTimeMs);

    const wasLive = Boolean(sub.lastTickAt && receivedAtMs - sub.lastTickAt <= 20_000);
    const updatedTimeframes = applyLiveTickToAllCachedTimeframes(tdSymbol, price, tickTsSec, receivedAtMs);

    sub.subscribedOnSocket = true;
    sub.lastTickAt = receivedAtMs;
    sub.lastPrice = price;
    sub.delayMs = delayMs;

    if (!wasLive) {
      this.broadcastStatus(sub);
    }

    const tickPayload: StreamTickPayload = {
      symbol: sub.canonicalSymbol,
      twelveDataSymbol: tdSymbol,
      price,
      timestamp: tickTsSec,
      exchangeTimeMs,
      receivedAtMs,
      delayMs,
      dayVolume: Number.isFinite(Number(msg.day_volume)) ? Number(msg.day_volume) : undefined,
      bid: Number.isFinite(Number(msg.bid)) ? Number(msg.bid) : undefined,
      ask: Number.isFinite(Number(msg.ask)) ? Number(msg.ask) : undefined,
      updatedTimeframes,
    };

    for (const listener of sub.listeners) {
      try {
        listener.onTick(tickPayload);
      } catch {
        // Isolate slow/closing SSE clients
      }
    }
  }

  private sendSubscribe(tdSymbol: string): void {
    if (!this.ws || this.ws.readyState !== WS_OPEN) return;
    try {
      this.ws.send(JSON.stringify({ action: 'subscribe', params: { symbols: tdSymbol } }));
    } catch {
      // onclose will handle reconnection
    }
  }

  private sendUnsubscribe(tdSymbol: string): void {
    if (!this.ws || this.ws.readyState !== WS_OPEN) return;
    try {
      this.ws.send(JSON.stringify({ action: 'unsubscribe', params: { symbols: tdSymbol } }));
    } catch {
      // ignore
    }
  }

  private startHeartbeat(): void {
    this.stopHeartbeat();
    this.heartbeatTimer = setInterval(() => {
      if (!this.ws || this.ws.readyState !== WS_OPEN) return;
      if (Date.now() - this.lastFrameAt > IDLE_WATCHDOG_MS) {
        this.lastSocketError = 'Twelve Data WebSocket heartbeat timed out; reconnecting…';
        try {
          this.ws.close(4000, 'Heartbeat timeout');
        } catch {
          // ignore
        }
        return;
      }
      try {
        this.ws.send(JSON.stringify({ action: 'heartbeat' }));
      } catch {
        // onclose will reconnect
      }
    }, HEARTBEAT_INTERVAL_MS);
  }

  private stopHeartbeat(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimer || this.globalFallbackReason || this.subs.size === 0) return;
    if (this.retryCount >= MAX_RETRIES) {
      this.wsState = 'fallback-rest';
      this.globalFallbackReason =
        'WebSocket unavailable after multiple retries. Using REST polling fallback.';
      this.broadcastAllStatuses();
      return;
    }
    this.retryCount += 1;
    const delayMs = Math.min(30_000, 2_000 * 2 ** (this.retryCount - 1));
    this.wsState = 'reconnecting';
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (this.subs.size > 0 && !this.globalFallbackReason) {
        this.ensureConnected();
      }
    }, delayMs);
  }

  private teardownSocket(nextState: TwelveDataWsState): void {
    this.stopHeartbeat();
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.idleCloseTimer) {
      clearTimeout(this.idleCloseTimer);
      this.idleCloseTimer = null;
    }
    const current = this.ws;
    this.ws = null;
    if (current) {
      try {
        current.close();
      } catch {
        // ignore
      }
    }
    for (const sub of this.subs.values()) {
      sub.subscribedOnSocket = false;
    }
    this.wsState = nextState;
  }

  private broadcastStatus(sub: SymbolSubscriptionState): void {
    const snap = this.getSnapshot(sub.canonicalSymbol, sub.twelveDataSymbol);
    for (const listener of sub.listeners) {
      try {
        listener.onStatus(snap);
      } catch {
        // ignore
      }
    }
  }

  private broadcastAllStatuses(): void {
    for (const sub of this.subs.values()) {
      this.broadcastStatus(sub);
    }
  }

  /** Reset internal state (useful for tests or after config changes). */
  reset(): void {
    this.teardownSocket('closed');
    this.retryCount = 0;
    this.lastHeartbeatAt = null;
    this.lastFrameAt = 0;
    this.lastSocketError = null;
    this.globalFallbackReason = null;
    this.subs.clear();
  }
}

export const twelveDataStreamHub = new TwelveDataStreamHub();
