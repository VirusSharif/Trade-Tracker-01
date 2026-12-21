import type { SignalBucket, SignalSetup, Timeframe } from '../types/trading.ts';

export interface SeparatedSignalStore {
  pending: Record<string, SignalSetup>;     // key = `${symbol}:${timeframe}` (only actionable WAITING_FOR_ENTRY)
  active: Record<string, SignalSetup>;      // key = `${symbol}:${timeframe}` (only triggered live trades)
  completed: SignalSetup[];                 // resolved TP/SL/EXPIRED/INVALIDATED trades
  historical: SignalSetup[];                // archived WAIT / WAITING_FOR_PULLBACK / replaced snapshots
}

const STORE_KEY = 'tt_separated_signals_v2';
const LEGACY_MAP_KEY = 'tt_historical_signals_v1';
const LEGACY_LIST_KEY = 'tt_signal_history_v1';

const MAX_COMPLETED = 40;
const MAX_HISTORICAL = 50;

export function makePairKey(symbol: string, timeframe: Timeframe): string {
  return `${symbol}:${timeframe}`;
}

export function classifySignalBucket(sig: SignalSetup, nowMs = Date.now()): SignalBucket {
  if (sig.action === 'WAIT') {
    return 'HISTORICAL';
  }
  const lc = sig.lifecycle;
  if (lc) {
    if (
      lc.status === 'TP3_HIT' ||
      lc.status === 'STOP_LOSS_HIT' ||
      lc.status === 'EXPIRED' ||
      lc.status === 'INVALIDATED' ||
      lc.invalidatedBeforeEntry
    ) {
      return 'COMPLETED';
    }
    if (lc.entryTriggered) {
      return 'ACTIVE';
    }
  }
  if (sig.expiresAt && nowMs >= sig.expiresAt) {
    return 'COMPLETED';
  }
  return 'PENDING_ENTRY';
}

export function normalizeStoredSignal(sig: SignalSetup, fallbackBucket?: SignalBucket): SignalSetup {
  const generatedAt = sig.generatedAt && sig.generatedAt > 0 ? sig.generatedAt : Date.now();
  const sym = sig.symbol || 'UNKNOWN';
  const id = sig.id || `sig-${sym}-${sig.timeframe}-${generatedAt}`;
  const bucket = fallbackBucket ?? classifySignalBucket(sig);
  return {
    ...sig,
    id,
    symbol: sym,
    generatedAt,
    marketPriceRef: sig.marketPriceRef ?? (sig.entryPrice > 0 ? sig.entryPrice : sig.lifecycle?.lastCheckedPrice ?? 0),
    signalBucket: bucket,
  };
}

export function createEmptySignalStore(): SeparatedSignalStore {
  return {
    pending: {},
    active: {},
    completed: [],
    historical: [],
  };
}

export function readSignalStore(): SeparatedSignalStore {
  if (typeof window === 'undefined' || !window.localStorage) {
    return createEmptySignalStore();
  }
  try {
    const raw = window.localStorage.getItem(STORE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<SeparatedSignalStore>;
      const pending: Record<string, SignalSetup> = {};
      const active: Record<string, SignalSetup> = {};

      // Clean expired/invalidated items out of pending on load
      const now = Date.now();
      if (parsed.pending && typeof parsed.pending === 'object') {
        for (const [k, v] of Object.entries(parsed.pending)) {
          if (!v || v.action === 'WAIT') continue;
          const bucket = classifySignalBucket(v, now);
          if (bucket === 'PENDING_ENTRY') {
            pending[k] = normalizeStoredSignal(v, 'PENDING_ENTRY');
          }
        }
      }
      if (parsed.active && typeof parsed.active === 'object') {
        for (const [k, v] of Object.entries(parsed.active)) {
          if (!v || v.action === 'WAIT') continue;
          const bucket = classifySignalBucket(v, now);
          if (bucket === 'ACTIVE') {
            active[k] = normalizeStoredSignal(v, 'ACTIVE');
          }
        }
      }

      return {
        pending,
        active,
        completed: Array.isArray(parsed.completed) ? parsed.completed.slice(0, MAX_COMPLETED) : [],
        historical: Array.isArray(parsed.historical) ? parsed.historical.slice(0, MAX_HISTORICAL) : [],
      };
    }

    // One-time safe migration from legacy mixed storage:
    // ONLY actionable non-expired trades enter pending/active; WAIT/PULLBACK strictly go to historical!
    const store = createEmptySignalStore();
    const legacyListRaw = window.localStorage.getItem(LEGACY_LIST_KEY);
    if (legacyListRaw) {
      const list = JSON.parse(legacyListRaw) as unknown;
      if (Array.isArray(list)) {
        for (const item of list as SignalSetup[]) {
          if (!item || !item.timeframe) continue;
          const norm = normalizeStoredSignal({ ...item, isHistorical: true });
          if (norm.signalBucket === 'COMPLETED') {
            store.completed.push(norm);
          } else {
            store.historical.push(norm);
          }
        }
      }
    }
    const legacyMapRaw = window.localStorage.getItem(LEGACY_MAP_KEY);
    if (legacyMapRaw) {
      const map = JSON.parse(legacyMapRaw) as Record<string, SignalSetup>;
      const now = Date.now();
      for (const [k, item] of Object.entries(map || {})) {
        if (!item || item.action === 'WAIT') {
          if (item && !store.historical.some((h) => h.id === item.id)) {
            store.historical.push(normalizeStoredSignal({ ...item, isHistorical: true }, 'HISTORICAL'));
          }
          continue;
        }
        const bucket = classifySignalBucket(item, now);
        const norm = normalizeStoredSignal({ ...item, isHistorical: true }, bucket);
        if (bucket === 'ACTIVE') store.active[k] = norm;
        else if (bucket === 'PENDING_ENTRY') store.pending[k] = norm;
        else if (bucket === 'COMPLETED') {
          if (!store.completed.some((c) => c.id === norm.id)) store.completed.push(norm);
        }
      }
    }
    store.completed = store.completed.slice(0, MAX_COMPLETED);
    store.historical = store.historical.slice(0, MAX_HISTORICAL);
    writeSignalStore(store);
    return store;
  } catch {
    return createEmptySignalStore();
  }
}

export function writeSignalStore(store: SeparatedSignalStore): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    const trimmed: SeparatedSignalStore = {
      pending: store.pending,
      active: store.active,
      completed: store.completed.slice(0, MAX_COMPLETED),
      historical: store.historical.slice(0, MAX_HISTORICAL),
    };
    window.localStorage.setItem(STORE_KEY, JSON.stringify(trimmed));
  } catch {
    // Ignore storage quota errors
  }
}

/**
 * Persists a signal strictly into its correct bucket.
 * - WAIT / WAITING_FOR_PULLBACK NEVER overwrite pending/active trade slots.
 * - Replacing a prior pending/active signal moves the replaced one into `historical`.
 */
export function recordSignalInStore(
  prev: SeparatedSignalStore,
  rawSignal: SignalSetup,
  isNewOnDemand = true
): SeparatedSignalStore {
  const sym = rawSignal.symbol || 'UNKNOWN';
  const key = makePairKey(sym, rawSignal.timeframe);
  const bucket = classifySignalBucket(rawSignal);
  const normalized = normalizeStoredSignal(
    { ...rawSignal, isHistorical: !isNewOnDemand && bucket === 'HISTORICAL' },
    isNewOnDemand && bucket === 'PENDING_ENTRY' ? 'FRESH' : bucket
  );

  const nextPending = { ...prev.pending };
  const nextActive = { ...prev.active };
  let nextCompleted = [...prev.completed];
  let nextHistorical = [...prev.historical];

  const archiveToHistorical = (old: SignalSetup | undefined) => {
    if (!old || old.id === normalized.id) return;
    nextHistorical = [
      normalizeStoredSignal({ ...old, isHistorical: true }, 'HISTORICAL'),
      ...nextHistorical.filter((h) => h.id !== old.id),
    ].slice(0, MAX_HISTORICAL);
  };

  if (normalized.action === 'WAIT') {
    // Archive WAIT / PULLBACK strictly in historical — never pollute pending or active trade buckets!
    nextHistorical = [
      normalizeStoredSignal({ ...normalized, isHistorical: true }, 'HISTORICAL'),
      ...nextHistorical.filter((h) => h.id !== normalized.id),
    ].slice(0, MAX_HISTORICAL);
  } else if (bucket === 'COMPLETED') {
    if (nextPending[key]?.id === normalized.id) delete nextPending[key];
    if (nextActive[key]?.id === normalized.id) delete nextActive[key];
    nextCompleted = [
      normalized,
      ...nextCompleted.filter((c) => c.id !== normalized.id),
    ].slice(0, MAX_COMPLETED);
  } else if (bucket === 'ACTIVE') {
    if (nextPending[key]?.id === normalized.id) delete nextPending[key];
    if (nextActive[key] && nextActive[key].id !== normalized.id) {
      archiveToHistorical(nextActive[key]);
    }
    nextActive[key] = normalized;
  } else {
    // PENDING_ENTRY / FRESH
    if (nextPending[key] && nextPending[key].id !== normalized.id) {
      archiveToHistorical(nextPending[key]);
    }
    nextPending[key] = normalized;
  }

  const next: SeparatedSignalStore = {
    pending: nextPending,
    active: nextActive,
    completed: nextCompleted,
    historical: nextHistorical,
  };
  writeSignalStore(next);
  return next;
}

/**
 * Returns a combined ordered list strictly for display in tables (Active -> Pending -> Completed -> Historical).
 */
export function flattenSignalStore(store: SeparatedSignalStore): SignalSetup[] {
  const seen = new Set<string>();
  const out: SignalSetup[] = [];
  const push = (sig: SignalSetup) => {
    const id = sig.id || `${sig.symbol}-${sig.timeframe}-${sig.generatedAt}`;
    if (seen.has(id)) return;
    seen.add(id);
    out.push(sig);
  };
  Object.values(store.active)
    .sort((a, b) => b.generatedAt - a.generatedAt)
    .forEach(push);
  Object.values(store.pending)
    .sort((a, b) => b.generatedAt - a.generatedAt)
    .forEach(push);
  store.completed.forEach(push);
  store.historical.forEach(push);
  return out.slice(0, 50);
}
