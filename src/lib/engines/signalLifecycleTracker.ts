import type {
  Candle,
  EntryConfirmationMethod,
  SignalLifecycleState,
  SignalLifecycleStatus,
  SignalSetup,
  Timeframe,
} from '../../types/trading.ts';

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

/**
 * Creates the initial lifecycle state for a newly generated signal.
 * Actionable setups ALWAYS start as PENDING (WAITING_FOR_ENTRY) until their
 * entry zone and confirmation condition are actually fulfilled.
 */
export function createInitialLifecycle(
  initialPrice: number,
  generatedAt: number,
  isValidActionable: boolean,
  confirmationMethod: EntryConfirmationMethod = 'candle-close',
  entryZoneLabel?: string
): SignalLifecycleState {
  if (!isValidActionable) {
    return {
      status: 'INVALIDATED',
      isPending: false,
      entryTriggered: false,
      confirmationMethod,
      tp1Hit: false,
      tp2Hit: false,
      tp3Hit: false,
      slHit: false,
      invalidatedBeforeEntry: true,
      invalidationReason: 'No actionable trade setup.',
      lastCheckedPrice: initialPrice,
      lastCheckedAt: generatedAt,
      statusNote: 'No actionable trade setup.',
      history: [{ status: 'INVALIDATED', price: initialPrice, at: generatedAt, note: 'Non-actionable' }],
    };
  }
  const zoneText = entryZoneLabel ? ` (${entryZoneLabel})` : '';
  return {
    status: 'WAITING_FOR_ENTRY',
    isPending: true,
    entryTriggered: false,
    confirmationMethod,
    tp1Hit: false,
    tp2Hit: false,
    tp3Hit: false,
    slHit: false,
    lastCheckedPrice: initialPrice,
    lastCheckedAt: generatedAt,
    statusNote: `Pending entry — waiting for price to reach planned zone${zoneText} with ${confirmationMethod.replace('-', ' ')} confirmation.`,
    history: [
      { status: 'ANALYZING', price: initialPrice, at: generatedAt, note: 'Completed-candle setup validated' },
      { status: 'WAITING_FOR_ENTRY', price: initialPrice, at: generatedAt, note: `Awaiting entry confirmation${zoneText}` },
    ],
  };
}

/**
 * Checks whether a candle fulfills the entry confirmation rule for a pending setup.
 * Note: 'candle-close' and 'zone-rejection' MUST only be confirmed on COMPLETED candles.
 */
export function checkEntryConfirmation(params: {
  action: 'BUY' | 'SELL';
  entryPrice: number;
  zoneLow: number;
  zoneHigh: number;
  candle: Pick<Candle, 'open' | 'high' | 'low' | 'close'>;
  method: EntryConfirmationMethod;
  isFormingCandle?: boolean;
}): { confirmed: boolean; fillPrice: number; reason: string } {
  const { action, entryPrice, zoneLow, zoneHigh, candle, method, isFormingCandle } = params;
  const isLong = action === 'BUY';
  const lowBound = Math.min(zoneLow, zoneHigh, entryPrice);
  const highBound = Math.max(zoneLow, zoneHigh, entryPrice);

  const touchedZone = candle.low <= highBound && candle.high >= lowBound;
  if (!touchedZone) {
    return { confirmed: false, fillPrice: 0, reason: 'Price has not reached the planned entry zone.' };
  }

  // Touch mode can trigger intra-candle live when price trades directly through entryPrice
  if (method === 'touch') {
    const touchedEntry = candle.low <= entryPrice && candle.high >= entryPrice;
    if (touchedEntry) {
      return {
        confirmed: true,
        fillPrice: entryPrice,
        reason: `Price traded through planned Entry (${entryPrice}).`,
      };
    }
    return { confirmed: false, fillPrice: 0, reason: 'Zone grazed without touching planned Entry price.' };
  }

  // CRITICAL: Final candle-close / zone-rejection confirmations MUST NOT use forming candles!
  if (isFormingCandle) {
    return {
      confirmed: false,
      fillPrice: 0,
      reason: 'Inside entry zone — waiting for candle close confirmation.',
    };
  }

  const body = Math.abs(candle.close - candle.open);
  const lowerWick = Math.min(candle.open, candle.close) - candle.low;
  const upperWick = candle.high - Math.max(candle.open, candle.close);

  if (method === 'zone-rejection') {
    if (isLong) {
      const strongReject = lowerWick >= Math.max(body * 0.75, (candle.high - candle.low) * 0.35);
      if (strongReject && candle.close >= lowBound) {
        return {
          confirmed: true,
          fillPrice: candle.close,
          reason: 'Completed bullish rejection wick confirmed inside entry zone.',
        };
      }
      return { confirmed: false, fillPrice: 0, reason: 'Awaiting bullish rejection wick from entry zone.' };
    }
    const strongReject = upperWick >= Math.max(body * 0.75, (candle.high - candle.low) * 0.35);
    if (strongReject && candle.close <= highBound) {
      return {
        confirmed: true,
        fillPrice: candle.close,
        reason: 'Completed bearish rejection wick confirmed inside entry zone.',
      };
    }
    return { confirmed: false, fillPrice: 0, reason: 'Awaiting bearish rejection wick from entry zone.' };
  }

  // Default: 'candle-close'
  if (isLong) {
    const bullishClose = candle.close > candle.open && candle.close >= lowBound;
    if (bullishClose) {
      return {
        confirmed: true,
        fillPrice: candle.close,
        reason: 'Completed bullish candle closed after testing entry zone.',
      };
    }
    return { confirmed: false, fillPrice: 0, reason: 'Price tested entry zone; awaiting bullish candle close.' };
  }

  const bearishClose = candle.close < candle.open && candle.close <= highBound;
  if (bearishClose) {
    return {
      confirmed: true,
      fillPrice: candle.close,
      reason: 'Completed bearish candle closed after testing entry zone.',
    };
  }
  return { confirmed: false, fillPrice: 0, reason: 'Price tested entry zone; awaiting bearish candle close.' };
}

export interface EvaluateLifecycleOptions {
  candle?: Pick<Candle, 'time' | 'open' | 'high' | 'low' | 'close'>;
  isFormingCandle?: boolean;
  confirmationMethod?: EntryConfirmationMethod;
  skipSameBarExitCheck?: boolean; // Set true when replaying the exact bar that confirmed entry
}

/**
 * Evaluates a BUY/SELL signal lifecycle strictly against actual OHLC data.
 *
 * CRITICAL GUARANTEES:
 * 1. Pending setups (WAITING_FOR_ENTRY) that breach SL BEFORE entry are marked
 *    INVALIDATED (invalidatedBeforeEntry: true, slHit: false) — NEVER STOP_LOSS_HIT.
 * 2. Candle-close / zone-rejection entry confirmations NEVER fire on a forming candle.
 * 3. Active trades track SL and TP1/TP2/TP3 independently using candle high/low.
 * 4. If BOTH SL and any TP are touched on the SAME candle, sets isAmbiguousOutcome: true
 *    rather than fabricating which level hit first.
 */
export function evaluateSignalLifecycle(
  signal: SignalSetup,
  currentPrice: number,
  candleHigh?: number,
  candleLow?: number,
  nowMs = Date.now(),
  options?: EvaluateLifecycleOptions
): SignalLifecycleState | undefined {
  if (signal.action === 'WAIT') return undefined;
  if (!Number.isFinite(currentPrice) || currentPrice <= 0) return signal.lifecycle;

  const method: EntryConfirmationMethod =
    options?.confirmationMethod || signal.lifecycle?.confirmationMethod || signal.confirmationMethod || 'candle-close';

  const base: SignalLifecycleState =
    signal.lifecycle ||
    createInitialLifecycle(
      currentPrice,
      signal.generatedAt,
      signal.validation?.valid !== false,
      method,
      signal.entryZone?.label
    );

  // If signal validation failed explicitly, keep invalidated
  if (signal.validation && !signal.validation.valid) {
    if (base.status === 'INVALIDATED') return base;
    return {
      ...base,
      status: 'INVALIDATED',
      isPending: false,
      invalidatedBeforeEntry: !base.entryTriggered,
      invalidationReason: signal.validation.errors[0] || 'Signal failed validation.',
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

  // Expire stale pending signals based on explicit timeframe expiry timestamp
  if (
    !base.entryTriggered &&
    typeof signal.expiresAt === 'number' &&
    signal.expiresAt > 0 &&
    nowMs > signal.expiresAt
  ) {
    return {
      ...base,
      status: 'EXPIRED',
      isPending: false,
      lastCheckedPrice: currentPrice,
      lastCheckedAt: nowMs,
      statusNote: `Pending setup expired (${signal.timeframe.toUpperCase()} confirmation window elapsed).`,
      history: [
        ...base.history,
        { status: 'EXPIRED', price: currentPrice, at: nowMs, note: 'Timeframe confirmation window elapsed' },
      ],
    };
  }

  const bar = options?.candle;
  const high =
    bar && Number.isFinite(bar.high)
      ? bar.high
      : typeof candleHigh === 'number' && Number.isFinite(candleHigh)
        ? Math.max(candleHigh, currentPrice)
        : currentPrice;
  const low =
    bar && Number.isFinite(bar.low)
      ? bar.low
      : typeof candleLow === 'number' && Number.isFinite(candleLow)
        ? Math.min(candleLow, currentPrice)
        : currentPrice;
  const barOpen = bar ? bar.open : currentPrice;
  const barClose = bar ? bar.close : currentPrice;
  const barTime = bar?.time;

  const next: SignalLifecycleState = {
    ...base,
    confirmationMethod: method,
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

  // Expiry check when trade has not completed (TP3/SL)
  const expiryWindow = EXPIRY_MS_BY_TF[signal.timeframe] ?? EXPIRY_MS_BY_TF['1h'];
  if (nowMs - signal.generatedAt > expiryWindow && !next.tp3Hit && !next.slHit) {
    next.isPending = false;
    pushEvent(
      'EXPIRED',
      currentPrice,
      next.entryTriggered
        ? `Active trade exceeded ${signal.timeframe.toUpperCase()} tracking window.`
        : `Pending setup expired — price never confirmed entry within ${signal.timeframe.toUpperCase()} validity window.`
    );
    return next;
  }

  const isLong = signal.action === 'BUY';
  const zoneLow = signal.entryZone?.low ?? signal.entryPrice;
  const zoneHigh = signal.entryZone?.high ?? signal.entryPrice;

  // ==========================================================
  // PHASE A: PENDING SETUP (NOT YET ENTERED)
  // ==========================================================
  if (!next.entryTriggered) {
    // 1. CRITICAL: Check if price breached proposed SL BEFORE entry triggered -> INVALIDATED (NOT SL HIT!)
    const slBreachedBeforeEntry = isLong ? low <= signal.stopLoss : high >= signal.stopLoss;
    if (slBreachedBeforeEntry) {
      next.isPending = false;
      next.slHit = false; // Explicitly NEVER mark STOP_LOSS_HIT for an unentered trade!
      next.invalidatedBeforeEntry = true;
      next.invalidationReason =
        'Price reached proposed Stop Loss before Entry was confirmed. Setup invalidated without counting as a stopped-out active trade.';
      pushEvent('INVALIDATED', signal.stopLoss, next.invalidationReason);
      return next;
    }

    // 2. Check Entry Confirmation condition
    const confirm = checkEntryConfirmation({
      action: signal.action,
      entryPrice: signal.entryPrice,
      zoneLow,
      zoneHigh,
      candle: { open: barOpen, high, low, close: barClose },
      method,
      isFormingCandle: options?.isFormingCandle,
    });

    if (confirm.confirmed) {
      next.entryTriggered = true;
      next.isPending = false;
      next.entryTriggeredAt = nowMs;
      next.entryTriggeredCandleTime = barTime;
      next.actualEntryPrice = confirm.fillPrice;
      pushEvent('ENTRY_TRIGGERED', confirm.fillPrice, confirm.reason);
      // Immediately mark ACTIVE once triggered (so UI/box clearly distinguish entered trades)
      next.status = 'ACTIVE';
      next.history.push({
        status: 'ACTIVE',
        price: confirm.fillPrice,
        at: nowMs,
        note: 'Trade is now active; monitoring SL and TP1–TP3.',
      });

      // Avoid inventing intra-bar exit order on the exact bar that confirmed entry
      if (options?.skipSameBarExitCheck !== false) {
        return next;
      }
    } else {
      // Remain WAITING_FOR_ENTRY
      if (next.status !== 'WAITING_FOR_ENTRY') {
        next.status = 'WAITING_FOR_ENTRY';
        next.isPending = true;
        changed = true;
      }
      next.statusNote = confirm.reason;
      return changed ? next : { ...base, statusNote: confirm.reason, lastCheckedPrice: currentPrice, lastCheckedAt: nowMs };
    }
  }

  // ==========================================================
  // PHASE B: ACTIVE TRADE (ENTRY ALREADY TRIGGERED)
  // ==========================================================
  const slTouched = isLong ? low <= signal.stopLoss : high >= signal.stopLoss;
  const tp1Touched = !next.tp1Hit && (isLong ? high >= signal.tp1 : low <= signal.tp1);
  const tp2Touched = !next.tp2Hit && (isLong ? high >= signal.tp2 : low <= signal.tp2);
  const tp3Touched = !next.tp3Hit && (isLong ? high >= signal.tp3 : low <= signal.tp3);
  const anyTpTouched = tp1Touched || tp2Touched || tp3Touched;

  // CRITICAL: Both SL and TP touched in the SAME candle — mark outcome ambiguous!
  if (slTouched && anyTpTouched) {
    next.isAmbiguousOutcome = true;
    next.ambiguousCandleTime = barTime;
    next.statusNote =
      'Ambiguous intra-candle outcome: both Stop Loss and Take Profit were touched within the same candle; execution order cannot be established from OHLC data.';
    next.history.push({
      status: next.status,
      price: currentPrice,
      at: nowMs,
      note: next.statusNote,
    });
    return next;
  }

  // Stop Loss hit cleanly (no simultaneous TP on same candle)
  if (slTouched && !next.slHit) {
    next.slHit = true;
    next.slHitAt = nowMs;
    next.isPending = false;
    pushEvent('STOP_LOSS_HIT', signal.stopLoss, 'Stop Loss level was reached after entry activation.');
    return next;
  }

  // Independent Take Profit tracking — each TP requires its own price threshold!
  if (tp1Touched) {
    next.tp1Hit = true;
    next.tp1HitAt = nowMs;
    pushEvent('TP1_HIT', signal.tp1, 'Take Profit 1 reached independently.');
  }
  if (tp2Touched) {
    next.tp2Hit = true;
    next.tp2HitAt = nowMs;
    pushEvent('TP2_HIT', signal.tp2, 'Take Profit 2 reached independently.');
  }
  if (tp3Touched) {
    next.tp3Hit = true;
    next.tp3HitAt = nowMs;
    pushEvent('TP3_HIT', signal.tp3, 'All targets completed (TP3 reached).');
  }

  return changed ? next : { ...base, lastCheckedPrice: currentPrice, lastCheckedAt: nowMs };
}

/**
 * Deterministically replays subsequent completed OHLCV candles against a generated signal.
 * Used for transparent historical verification without fabricating execution order.
 */
export function replaySignalLifecycle(
  signal: SignalSetup,
  subsequentCandles: Candle[],
  confirmationMethod?: EntryConfirmationMethod
): SignalSetup {
  let current: SignalSetup = {
    ...signal,
    lifecycle:
      signal.lifecycle ||
      createInitialLifecycle(
        signal.entryPrice || 0,
        signal.generatedAt,
        signal.action !== 'WAIT' && signal.validation?.valid !== false,
        confirmationMethod || signal.confirmationMethod || 'candle-close',
        signal.entryZone?.label
      ),
  };

  for (const candle of subsequentCandles) {
    const nextLc = evaluateSignalLifecycle(
      current,
      candle.close,
      candle.high,
      candle.low,
      candle.time * 1000,
      {
        candle,
        isFormingCandle: false,
        confirmationMethod: confirmationMethod || current.confirmationMethod,
        skipSameBarExitCheck: true,
      }
    );
    if (!nextLc) break;
    current = {
      ...current,
      lifecycle: nextLc,
      entryTriggeredCandleTime: nextLc.entryTriggeredCandleTime ?? current.entryTriggeredCandleTime,
      actualEntryPrice: nextLc.actualEntryPrice ?? current.actualEntryPrice,
      signalState: nextLc.entryTriggered ? 'ACTIVE' : nextLc.isPending ? 'PENDING_ENTRY' : current.signalState,
    };
    if (
      nextLc.status === 'STOP_LOSS_HIT' ||
      nextLc.status === 'TP3_HIT' ||
      nextLc.status === 'EXPIRED' ||
      nextLc.status === 'INVALIDATED' ||
      nextLc.isAmbiguousOutcome
    ) {
      break;
    }
  }

  return current;
}

export function formatLifecycleLabel(status?: SignalLifecycleStatus): string {
  switch (status) {
    case 'ANALYZING':
      return 'ANALYZING';
    case 'WAITING_FOR_ENTRY':
      return 'WAITING FOR ENTRY';
    case 'ENTRY_TRIGGERED':
      return 'ENTRY TRIGGERED';
    case 'ACTIVE':
      return 'ACTIVE';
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
      return 'WAITING FOR ENTRY';
  }
}
