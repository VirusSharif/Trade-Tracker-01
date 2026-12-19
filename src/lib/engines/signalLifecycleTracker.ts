import type {
  SignalLifecycleState,
  SignalLifecycleStatus,
  SignalSetup,
  Timeframe,
} from '../../types/trading';

const EXPIRY_MS_BY_TF: Record<Timeframe, number> = {
  '1m': 2 * 60 * 60 * 1000, // 2h
  '5m': 6 * 60 * 60 * 1000, // 6h
  '15m': 12 * 60 * 60 * 1000, // 12h
  '30m': 24 * 60 * 60 * 1000, // 24h
  '1h': 48 * 60 * 60 * 1000, // 48h
  '4h': 7 * 24 * 60 * 60 * 1000, // 7d
  '1d': 21 * 24 * 60 * 60 * 1000, // 21d
  '1w': 60 * 24 * 60 * 60 * 1000, // 60d
};

export function createInitialLifecycle(
  initialPrice: number,
  generatedAt: number,
  isValidActionable: boolean
): SignalLifecycleState {
  if (!isValidActionable) {
    return {
      status: 'INVALIDATED',
      entryTriggered: false,
      tp1Hit: false,
      tp2Hit: false,
      tp3Hit: false,
      slHit: false,
      lastCheckedPrice: initialPrice,
      lastCheckedAt: generatedAt,
      statusNote: 'No actionable trade setup.',
      history: [{ status: 'INVALIDATED', price: initialPrice, at: generatedAt, note: 'Non-actionable' }],
    };
  }
  return {
    status: 'ACTIVE',
    entryTriggered: false,
    tp1Hit: false,
    tp2Hit: false,
    tp3Hit: false,
    slHit: false,
    lastCheckedPrice: initialPrice,
    lastCheckedAt: generatedAt,
    statusNote: 'Monitoring market price for Entry, Stop Loss, and Take Profit levels.',
    history: [{ status: 'ACTIVE', price: initialPrice, at: generatedAt, note: 'Signal activated' }],
  };
}

/**
 * Evaluates a BUY/SELL signal lifecycle strictly against real market prices.
 * - Independent TP tracking: hitting TP1 does NOT mark TP2 or TP3 as hit.
 * - Once terminal (STOP_LOSS_HIT, TP3_HIT, EXPIRED, INVALIDATED), stops mutating hits.
 * - Checks Stop Loss defensively if price hits SL before TP3 on the same update.
 */
export function evaluateSignalLifecycle(
  signal: SignalSetup,
  currentPrice: number,
  candleHigh?: number,
  candleLow?: number,
  nowMs = Date.now()
): SignalLifecycleState | undefined {
  if (signal.action === 'WAIT') return undefined;
  if (!Number.isFinite(currentPrice) || currentPrice <= 0) return signal.lifecycle;

  const base: SignalLifecycleState =
    signal.lifecycle || createInitialLifecycle(currentPrice, signal.generatedAt, signal.validation?.valid !== false);

  // If signal validation failed explicitly, keep invalidated
  if (signal.validation && !signal.validation.valid) {
    if (base.status === 'INVALIDATED') return base;
    return {
      ...base,
      status: 'INVALIDATED',
      lastCheckedPrice: currentPrice,
      lastCheckedAt: nowMs,
      statusNote: signal.validation.errors[0] || 'Signal failed validation.',
      history: [
        ...base.history,
        { status: 'INVALIDATED', price: currentPrice, at: nowMs, note: signal.validation.errors[0] },
      ],
    };
  }

  // Already in a terminal state — preserve exact recorded history
  if (
    base.status === 'STOP_LOSS_HIT' ||
    base.status === 'TP3_HIT' ||
    base.status === 'EXPIRED' ||
    base.status === 'INVALIDATED'
  ) {
    return base;
  }

  const high = typeof candleHigh === 'number' && Number.isFinite(candleHigh) ? Math.max(candleHigh, currentPrice) : currentPrice;
  const low = typeof candleLow === 'number' && Number.isFinite(candleLow) ? Math.min(candleLow, currentPrice) : currentPrice;

  const next: SignalLifecycleState = {
    ...base,
    lastCheckedPrice: currentPrice,
    lastCheckedAt: nowMs,
    history: [...base.history],
  };

  let changed = false;
  const pushEvent = (status: SignalLifecycleStatus, price: number, note: string) => {
    next.status = status;
    next.statusNote = note;
    next.history.push({ status, price, at: nowMs, note });
    changed = true;
  };

  // Expiry check when neither TP3 nor SL has hit
  const expiryWindow = EXPIRY_MS_BY_TF[signal.timeframe] ?? EXPIRY_MS_BY_TF['1h'];
  if (nowMs - signal.generatedAt > expiryWindow && !next.tp3Hit && !next.slHit) {
    pushEvent('EXPIRED', currentPrice, `Setup exceeded ${signal.timeframe.toUpperCase()} validity window.`);
    return next;
  }

  const isLong = signal.action === 'BUY';

  if (isLong) {
    // 1. Entry triggered check
    if (!next.entryTriggered && low <= signal.entryPrice && high >= signal.entryPrice) {
      next.entryTriggered = true;
      next.entryTriggeredAt = nowMs;
      pushEvent('ENTRY_TRIGGERED', signal.entryPrice, 'Market traded through Entry price.');
    } else if (!next.entryTriggered && currentPrice >= signal.entryPrice) {
      next.entryTriggered = true;
      next.entryTriggeredAt = nowMs;
      pushEvent('ENTRY_TRIGGERED', currentPrice, 'Market filled at or above Entry.');
    }

    // 2. Stop Loss check (defensive priority if candle hits SL)
    if (low <= signal.stopLoss && !next.slHit) {
      next.slHit = true;
      next.slHitAt = nowMs;
      pushEvent('STOP_LOSS_HIT', signal.stopLoss, 'Stop Loss level was reached.');
      return next;
    }

    // 3. Independent Take Profit checks — each TP requires its OWN price threshold to be crossed!
    if (!next.tp1Hit && high >= signal.tp1) {
      next.tp1Hit = true;
      next.tp1HitAt = nowMs;
      pushEvent('TP1_HIT', signal.tp1, 'Take Profit 1 reached independently.');
    }
    if (!next.tp2Hit && high >= signal.tp2) {
      next.tp2Hit = true;
      next.tp2HitAt = nowMs;
      pushEvent('TP2_HIT', signal.tp2, 'Take Profit 2 reached independently.');
    }
    if (!next.tp3Hit && high >= signal.tp3) {
      next.tp3Hit = true;
      next.tp3HitAt = nowMs;
      pushEvent('TP3_HIT', signal.tp3, 'All targets completed (TP3 reached).');
    }
  } else {
    // SHORT
    if (!next.entryTriggered && high >= signal.entryPrice && low <= signal.entryPrice) {
      next.entryTriggered = true;
      next.entryTriggeredAt = nowMs;
      pushEvent('ENTRY_TRIGGERED', signal.entryPrice, 'Market traded through Entry price.');
    } else if (!next.entryTriggered && currentPrice <= signal.entryPrice) {
      next.entryTriggered = true;
      next.entryTriggeredAt = nowMs;
      pushEvent('ENTRY_TRIGGERED', currentPrice, 'Market filled at or below Entry.');
    }

    if (high >= signal.stopLoss && !next.slHit) {
      next.slHit = true;
      next.slHitAt = nowMs;
      pushEvent('STOP_LOSS_HIT', signal.stopLoss, 'Stop Loss level was reached.');
      return next;
    }

    if (!next.tp1Hit && low <= signal.tp1) {
      next.tp1Hit = true;
      next.tp1HitAt = nowMs;
      pushEvent('TP1_HIT', signal.tp1, 'Take Profit 1 reached independently.');
    }
    if (!next.tp2Hit && low <= signal.tp2) {
      next.tp2Hit = true;
      next.tp2HitAt = nowMs;
      pushEvent('TP2_HIT', signal.tp2, 'Take Profit 2 reached independently.');
    }
    if (!next.tp3Hit && low <= signal.tp3) {
      next.tp3Hit = true;
      next.tp3HitAt = nowMs;
      pushEvent('TP3_HIT', signal.tp3, 'All targets completed (TP3 reached).');
    }
  }

  return changed ? next : { ...base, lastCheckedPrice: currentPrice, lastCheckedAt: nowMs };
}

export function formatLifecycleLabel(status?: SignalLifecycleStatus): string {
  switch (status) {
    case 'ACTIVE':
      return 'ACTIVE';
    case 'ENTRY_TRIGGERED':
      return 'ENTRY TRIGGERED';
    case 'TP1_HIT':
      return 'TP1 HIT';
    case 'TP2_HIT':
      return 'TP2 HIT';
    case 'TP3_HIT':
      return 'TP3 HIT';
    case 'STOP_LOSS_HIT':
      return 'STOP LOSS HIT';
    case 'EXPIRED':
      return 'EXPIRED';
    case 'INVALIDATED':
      return 'INVALIDATED';
    default:
      return 'ACTIVE';
  }
}
