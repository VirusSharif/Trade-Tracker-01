import type {
  AutoscaleInfo,
  IChartApiBase,
  IPrimitivePaneRenderer,
  IPrimitivePaneView,
  ISeriesApi,
  ISeriesPrimitive,
  Logical,
  SeriesAttachedParameter,
  SeriesType,
  Time,
} from 'lightweight-charts';
import type { Candle, PositionOverlayState, SignalSetup } from '../../types/trading';
import type { PositionBoxVisibility } from '../../types/visibility';
import { formatInstrumentPrice } from '../formatters';
import { formatLifecycleLabel } from './signalLifecycleTracker';

export type PositionLineVisibility = Pick<
  PositionBoxVisibility,
  'showEntryLine' | 'showSlLine' | 'showTp1Line' | 'showTp2Line' | 'showTp3Line'
>;

const ALL_LINES_VISIBLE: PositionLineVisibility = {
  showEntryLine: true,
  showSlLine: true,
  showTp1Line: true,
  showTp2Line: true,
  showTp3Line: true,
};

type CanvasTarget = Parameters<IPrimitivePaneRenderer['draw']>[0];

export const DEFAULT_PROJECTION_BARS = 20;

export function isValidPositionOverlay(
  state: PositionOverlayState | null | undefined,
  activeSymbol: string
): state is PositionOverlayState {
  if (!state || !state.visible) return false;
  if (!state.symbol || state.symbol !== activeSymbol) return false;
  if (state.direction !== 'LONG' && state.direction !== 'SHORT') return false;

  const { entryPrice, stopLoss, tp1, tp2, tp3 } = state;
  if ([entryPrice, stopLoss, tp1, tp2, tp3].some((v) => !Number.isFinite(v) || v <= 0)) {
    return false;
  }

  if (state.direction === 'LONG') {
    return stopLoss < entryPrice && entryPrice < tp1 && tp1 < tp2 && tp2 < tp3;
  }
  return tp3 < tp2 && tp2 < tp1 && tp1 < entryPrice && entryPrice < stopLoss;
}

export function isEligiblePositionSignal(
  signal: SignalSetup | null | undefined,
  activeSymbol: string
): signal is SignalSetup & { action: 'BUY' | 'SELL' } {
  if (!signal) return false;
  if (signal.action !== 'BUY' && signal.action !== 'SELL') return false;
  if (!signal.symbol || signal.symbol !== activeSymbol) return false;
  if (signal.validation && !signal.validation.valid) return false;

  const { entryPrice, stopLoss, tp1, tp2, tp3 } = signal;
  if ([entryPrice, stopLoss, tp1, tp2, tp3].some((v) => !Number.isFinite(v) || v <= 0)) {
    return false;
  }

  if (signal.action === 'BUY') {
    return stopLoss < entryPrice && entryPrice < tp1 && tp1 < tp2 && tp2 < tp3;
  }
  return tp3 < tp2 && tp2 < tp1 && tp1 < entryPrice && entryPrice < stopLoss;
}

/**
 * Resolves the exact candle timestamp (Unix seconds) for the Position Box left edge.
 * - ACTIVE / entered trades anchor to the candle where Entry was triggered.
 * - PENDING signals ALWAYS anchor to the latest available (current running) candle
 *   on the active chart — NEVER to historical FVG, Order Block, BOS, or CHoCH origins.
 */
export function resolveSignalCandleTime(signal: SignalSetup, candles: Candle[]): number {
  const latestCandleTime = candles.length > 0 ? candles[candles.length - 1].time : 0;
  const triggerTime = signal.lifecycle?.entryTriggered
    ? (signal.lifecycle.entryTriggeredCandleTime ?? signal.entryTriggeredCandleTime)
    : undefined;

  if (typeof triggerTime === 'number' && Number.isFinite(triggerTime) && triggerTime > 0) {
    if (candles.length === 0) return triggerTime;
    // Snap to exact series candle timestamp at or just before triggerTime so timeToCoordinate hits accurately
    let matched = latestCandleTime;
    for (let i = candles.length - 1; i >= 0; i--) {
      if (candles[i].time <= triggerTime) {
        matched = candles[i].time;
        break;
      }
    }
    return matched;
  }

  // PENDING (or unentered) signal: anchor left edge strictly to the current running candle
  if (latestCandleTime > 0) {
    return latestCandleTime;
  }

  return signal.signalCandleTime || Math.floor(signal.generatedAt / 1000);
}

/**
 * Builds the dedicated PositionOverlayState from a validated live/historical AI signal.
 * Returns null for WAIT signals, invalid level ordering, or mismatched symbols.
 */
export function buildPositionOverlayState(
  signal: SignalSetup | null | undefined,
  activeSymbol: string,
  candles: Candle[],
  visible: boolean,
  projectionBars = DEFAULT_PROJECTION_BARS
): PositionOverlayState | null {
  if (!isEligiblePositionSignal(signal, activeSymbol)) return null;

  const risk = Math.max(Math.abs(signal.entryPrice - signal.stopLoss), 1e-9);
  const rr1 = signal.rr1 ?? Number((Math.abs(signal.tp1 - signal.entryPrice) / risk).toFixed(2));
  const rr2 = signal.rr2 ?? Number((Math.abs(signal.tp2 - signal.entryPrice) / risk).toFixed(2));
  const rr3 = signal.rr3 ?? Number((Math.abs(signal.tp3 - signal.entryPrice) / risk).toFixed(2));
  const signalCandleTime = resolveSignalCandleTime(signal, candles);

  const lcStatus = signal.lifecycle?.status;
  const isPending =
    signal.lifecycle?.isPending ??
    (lcStatus === 'WAITING_FOR_ENTRY' || lcStatus === 'ANALYZING' || signal.signalState === 'PENDING_ENTRY');
  const entryCandleTime =
    signal.lifecycle?.entryTriggeredCandleTime ?? signal.entryTriggeredCandleTime;
  const actualEntryPrice =
    signal.lifecycle?.actualEntryPrice ?? signal.actualEntryPrice;

  return {
    signalId: signal.id || `${activeSymbol}-${signal.timeframe}-${signal.generatedAt}`,
    symbol: activeSymbol,
    displaySymbol: signal.displaySymbol,
    timeframe: signal.timeframe,
    direction: signal.action === 'BUY' ? 'LONG' : 'SHORT',
    entryPrice: signal.entryPrice,
    actualEntryPrice,
    stopLoss: signal.stopLoss,
    tp1: signal.tp1,
    tp2: signal.tp2,
    tp3: signal.tp3,
    rr1,
    rr2,
    rr3,
    signalCandleTime,
    entryCandleTime,
    plannedZoneLow: signal.entryZone?.low,
    plannedZoneHigh: signal.entryZone?.high,
    plannedZoneLabel: signal.entryZone?.label,
    isPending: Boolean(isPending && !signal.lifecycle?.entryTriggered),
    isAmbiguousOutcome: Boolean(signal.lifecycle?.isAmbiguousOutcome),
    projectionBars,
    visible,
    lifecycleStatus: lcStatus,
    tp1Hit: Boolean(signal.lifecycle?.tp1Hit),
    tp2Hit: Boolean(signal.lifecycle?.tp2Hit),
    tp3Hit: Boolean(signal.lifecycle?.tp3Hit),
    slHit: Boolean(signal.lifecycle?.slHit),
  };
}

export interface ResolvedPositionBoxCoords {
  state: PositionOverlayState;
  x1: number;
  x2: number;
  yEntry: number;
  ySl: number;
  yTp1: number;
  yTp2: number;
  yTp3: number;
  startIndex: number;
  endIndex: number;
}

/**
 * Resolves exact screen coordinates from Lightweight Charts' native timeScale & priceScale APIs.
 * Synchronizes seamlessly with scrolling, zooming, resizing, timeframe changes, and price-scale drags.
 */
export function resolvePositionBoxCoords(
  chart: IChartApiBase<Time>,
  series: ISeriesApi<SeriesType, Time>,
  state: PositionOverlayState | null,
  activeSymbol: string
): ResolvedPositionBoxCoords | null {
  if (!isValidPositionOverlay(state, activeSymbol)) return null;

  const yEntry = series.priceToCoordinate(state.entryPrice);
  const ySl = series.priceToCoordinate(state.stopLoss);
  const yTp1 = series.priceToCoordinate(state.tp1);
  const yTp2 = series.priceToCoordinate(state.tp2);
  const yTp3 = series.priceToCoordinate(state.tp3);

  if (yEntry === null || ySl === null || yTp1 === null || yTp2 === null || yTp3 === null) {
    return null;
  }

  const timeScale = chart.timeScale();
  const visibleRange = timeScale.getVisibleLogicalRange();
  const timeIdxRaw = timeScale.timeToIndex(state.signalCandleTime as Time, true);

  let startIndex: number;
  if (timeIdxRaw !== null && Number.isFinite(timeIdxRaw)) {
    startIndex = timeIdxRaw;
  } else if (visibleRange) {
    startIndex = Math.round(visibleRange.to - state.projectionBars);
  } else {
    return null;
  }

  const endIndex = startIndex + Math.max(8, state.projectionBars);

  // Primary coordinate conversion via timeScale().timeToCoordinate() and logicalToCoordinate()
  const xTime = timeScale.timeToCoordinate(state.signalCandleTime as Time);
  const xStartLogical = timeScale.logicalToCoordinate(startIndex as Logical);
  const xEndLogical = timeScale.logicalToCoordinate(endIndex as Logical);

  const x1 = xTime !== null ? xTime : xStartLogical;
  if (x1 === null || xEndLogical === null) return null;

  // Ensure box always has visible horizontal extent even under extreme zoom-out
  const rawLeft = Math.min(x1, xEndLogical);
  const rawRight = Math.max(x1, xEndLogical);
  const x2 = rawRight - rawLeft < 24 ? rawLeft + 24 : rawRight;

  return {
    state,
    x1: rawLeft,
    x2,
    yEntry,
    ySl,
    yTp1,
    yTp2,
    yTp3,
    startIndex,
    endIndex,
  };
}

function drawPillText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  color: string,
  bgColor = 'rgba(10, 13, 20, 0.86)',
  borderColor?: string,
  font = '600 10px "JetBrains Mono", ui-monospace, monospace'
) {
  ctx.font = font;
  const metrics = ctx.measureText(text);
  const padX = 5;
  const h = 15;
  const w = Math.ceil(metrics.width + padX * 2);
  const top = y - h / 2;

  ctx.fillStyle = bgColor;
  ctx.beginPath();
  ctx.roundRect(x, top, w, h, 3);
  ctx.fill();

  if (borderColor) {
    ctx.strokeStyle = borderColor;
    ctx.lineWidth = 1;
    ctx.stroke();
  }

  ctx.fillStyle = color;
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x + padX, y + 0.5);
  return w;
}

class PositionBoxZonesRenderer implements IPrimitivePaneRenderer {
  private readonly _coords: ResolvedPositionBoxCoords;
  private readonly _series: ISeriesApi<SeriesType, Time> | null;

  constructor(coords: ResolvedPositionBoxCoords, series: ISeriesApi<SeriesType, Time> | null) {
    this._coords = coords;
    this._series = series;
  }

  draw(target: CanvasTarget): void {
    const c = this._coords;
    const { state } = c;
    const isPending = Boolean(state.isPending);
    const isInvalidOrExpired =
      state.lifecycleStatus === 'INVALIDATED' || state.lifecycleStatus === 'EXPIRED';

    target.useMediaCoordinateSpace(({ context: ctx, mediaSize }) => {
      if (c.x2 < -8 || c.x1 > mediaSize.width + 8) return;

      const x = c.x1;
      const w = Math.max(4, c.x2 - c.x1);

      const profitTop = Math.min(c.yEntry, c.yTp3);
      const profitHeight = Math.max(2, Math.abs(c.yTp3 - c.yEntry));

      const riskTop = Math.min(c.yEntry, c.ySl);
      const riskHeight = Math.max(2, Math.abs(c.ySl - c.yEntry));

      const fillAlpha = isInvalidOrExpired ? 0.08 : isPending ? 0.12 : 0.22;
      const borderAlpha = isInvalidOrExpired ? 0.35 : isPending ? 0.55 : 0.72;

      ctx.save();
      if (isPending || isInvalidOrExpired) {
        ctx.setLineDash([5, 4]);
      }

      // 1. Translucent Green PROFIT ZONE (Entry -> TP3)
      ctx.fillStyle = `rgba(16, 185, 129, ${fillAlpha})`;
      ctx.fillRect(x, profitTop, w, profitHeight);
      ctx.strokeStyle = `rgba(34, 197, 94, ${borderAlpha})`;
      ctx.lineWidth = 1;
      ctx.strokeRect(x + 0.5, profitTop + 0.5, Math.max(1, w - 1), Math.max(1, profitHeight - 1));

      // 2. Translucent Red RISK ZONE (Entry -> SL)
      ctx.fillStyle = `rgba(239, 68, 68, ${fillAlpha})`;
      ctx.fillRect(x, riskTop, w, riskHeight);
      ctx.strokeStyle = `rgba(239, 68, 68, ${borderAlpha})`;
      ctx.lineWidth = 1;
      ctx.strokeRect(x + 0.5, riskTop + 0.5, Math.max(1, w - 1), Math.max(1, riskHeight - 1));

      // 3. Planned Entry Zone band (when available)
      if (
        this._series &&
        typeof state.plannedZoneLow === 'number' &&
        typeof state.plannedZoneHigh === 'number' &&
        state.plannedZoneLow > 0 &&
        state.plannedZoneHigh >= state.plannedZoneLow
      ) {
        const yZoneTop = this._series.priceToCoordinate(state.plannedZoneHigh);
        const yZoneBot = this._series.priceToCoordinate(state.plannedZoneLow);
        if (yZoneTop !== null && yZoneBot !== null) {
          const zTop = Math.min(yZoneTop, yZoneBot);
          const zH = Math.max(3, Math.abs(yZoneBot - yZoneTop));
          ctx.setLineDash([3, 3]);
          ctx.fillStyle = isPending ? 'rgba(251, 191, 36, 0.16)' : 'rgba(56, 189, 248, 0.14)';
          ctx.fillRect(x, zTop, w, zH);
          ctx.strokeStyle = isPending ? 'rgba(251, 191, 36, 0.7)' : 'rgba(56, 189, 248, 0.55)';
          ctx.lineWidth = 1;
          ctx.strokeRect(x + 0.5, zTop + 0.5, Math.max(1, w - 1), Math.max(1, zH - 1));
        }
      }

      ctx.restore();
    });
  }
}

class PositionBoxLinesAndLabelsRenderer implements IPrimitivePaneRenderer {
  private readonly _coords: ResolvedPositionBoxCoords;
  private readonly _lines: PositionLineVisibility;

  constructor(coords: ResolvedPositionBoxCoords, lines: PositionLineVisibility = ALL_LINES_VISIBLE) {
    this._coords = coords;
    this._lines = lines;
  }

  draw(target: CanvasTarget): void {
    const c = this._coords;
    const { state } = c;
    const lines = this._lines;
    const isLong = state.direction === 'LONG';

    target.useMediaCoordinateSpace(({ context: ctx, mediaSize }) => {
      if (c.x2 < -8 || c.x1 > mediaSize.width + 8) return;

      const x1 = c.x1;
      const x2 = c.x2;
      const w = x2 - x1;

      const drawHoriz = (y: number, color: string, width: number, dash: number[] = []) => {
        ctx.save();
        ctx.beginPath();
        ctx.strokeStyle = color;
        ctx.lineWidth = width;
        ctx.setLineDash(dash);
        ctx.moveTo(x1, y);
        ctx.lineTo(x2, y);
        ctx.stroke();
        ctx.restore();
      };

      const isPending = Boolean(state.isPending);
      const isInvalid = state.lifecycleStatus === 'INVALIDATED';
      const isExpired = state.lifecycleStatus === 'EXPIRED';

      // Thin horizontal level lines strictly inside the Position Box span (individually toggleable)
      if (lines.showTp3Line) drawHoriz(c.yTp3, '#4ade80', isPending ? 1.3 : 1.8, isPending ? [4, 4] : []);
      if (lines.showTp2Line) drawHoriz(c.yTp2, '#10b981', 1.3, [5, 3]);
      if (lines.showTp1Line) drawHoriz(c.yTp1, '#22c55e', 1.3, [3, 3]);
      if (lines.showSlLine) drawHoriz(c.ySl, '#ef4444', isPending ? 1.3 : 1.7, isPending ? [4, 4] : []);
      if (lines.showEntryLine) {
        drawHoriz(
          c.yEntry,
          isPending ? '#fbbf24' : '#38bdf8',
          isPending ? 1.6 : 2.0,
          isPending ? [5, 3] : []
        );
      }

      // Anchor dot: hollow amber ring when PENDING, solid sky dot when ACTIVE
      if (lines.showEntryLine) {
        ctx.save();
        ctx.beginPath();
        ctx.arc(x1, c.yEntry, 4, 0, Math.PI * 2);
        if (isPending) {
          ctx.fillStyle = '#0a0d14';
          ctx.fill();
          ctx.strokeStyle = '#fbbf24';
          ctx.lineWidth = 2;
          ctx.stroke();
        } else {
          ctx.fillStyle = '#38bdf8';
          ctx.fill();
          ctx.strokeStyle = '#0a0d14';
          ctx.lineWidth = 1.5;
          ctx.stroke();
        }
        ctx.restore();
      }

      // Skip crowded labels if the box is zoomed extremely narrow
      if (w < 84) return;

      const clampX = (rawX: number) => Math.max(6, Math.min(rawX, mediaSize.width - 170));
      const clampY = (rawY: number) => Math.max(11, Math.min(rawY, mediaSize.height - 11));
      const labelX = clampX(x1 + 8);
      const badgeColor = isInvalid
        ? '#94a3b8'
        : isExpired
          ? '#fbbf24'
          : isPending
            ? '#fbbf24'
            : isLong
              ? '#10b981'
              : '#ef4444';

      // Title Badge clearly distinguishing PENDING vs ACTIVE vs INVALIDATED vs AMBIGUOUS
      let titleText: string;
      if (isInvalid) {
        titleText = `${isLong ? 'LONG' : 'SHORT'} · INVALIDATED (PRE-ENTRY)`;
      } else if (isExpired) {
        titleText = `${isLong ? 'LONG' : 'SHORT'} · EXPIRED`;
      } else if (isPending) {
        titleText = `PENDING ${isLong ? 'LONG' : 'SHORT'} · WAITING FOR ENTRY`;
      } else {
        const statusSuffix =
          state.lifecycleStatus && state.lifecycleStatus !== 'ACTIVE'
            ? ` · ${formatLifecycleLabel(state.lifecycleStatus)}`
            : ' · ACTIVE';
        const ambigSuffix = state.isAmbiguousOutcome ? ' (AMBIGUOUS)' : '';
        titleText = `${isLong ? 'LONG POSITION' : 'SHORT POSITION'}${statusSuffix}${ambigSuffix}`;
      }
      drawPillText(
        ctx,
        titleText,
        labelX,
        clampY(c.yEntry + (isLong ? -12 : 12)),
        badgeColor,
        'rgba(10, 13, 20, 0.94)',
        badgeColor,
        '700 10px "JetBrains Mono", ui-monospace, monospace'
      );

      // Right-aligned price + R:R labels inside the box span (non-overlapping guard)
      const drawnYs: number[] = [clampY(c.yEntry + (isLong ? -12 : 12))];
      const canDrawAt = (y: number) => drawnYs.every((prev) => Math.abs(prev - y) >= 16);

      const entryPrefix = isPending ? 'PLANNED ENTRY' : 'ENTRY';
      const entryDisplayPrice =
        !isPending && state.actualEntryPrice && state.actualEntryPrice > 0
          ? state.actualEntryPrice
          : state.entryPrice;

      const candidates: Array<{ show: boolean; y: number; text: string; color: string; border?: string }> = [
        {
          show: lines.showTp3Line,
          y: clampY(c.yTp3 + (isLong ? 11 : -11)),
          text: `TP3 ${formatInstrumentPrice(state.tp3, state.symbol)} (1:${state.rr3})${state.tp3Hit ? ' ✓' : ''}`,
          color: '#4ade80',
          border: 'rgba(74, 222, 128, 0.4)',
        },
        {
          show: lines.showSlLine,
          y: clampY(c.ySl + (isLong ? -11 : 11)),
          text: `SL ${formatInstrumentPrice(state.stopLoss, state.symbol)}${state.slHit ? ' ✕' : isInvalid ? ' (PRE-ENTRY)' : ''}`,
          color: '#f87171',
          border: 'rgba(239, 68, 68, 0.45)',
        },
        {
          show: lines.showEntryLine,
          y: clampY(c.yEntry + (isLong ? 12 : -12)),
          text: `${entryPrefix} ${formatInstrumentPrice(entryDisplayPrice, state.symbol)}`,
          color: isPending ? '#fde68a' : '#7dd3fc',
          border: isPending ? 'rgba(251, 191, 36, 0.5)' : 'rgba(56, 189, 248, 0.45)',
        },
        {
          show: lines.showTp2Line,
          y: clampY(c.yTp2 + (isLong ? 10 : -10)),
          text: `TP2 ${formatInstrumentPrice(state.tp2, state.symbol)} (1:${state.rr2})${state.tp2Hit ? ' ✓' : ''}`,
          color: '#34d399',
        },
        {
          show: lines.showTp1Line,
          y: clampY(c.yTp1 + (isLong ? 10 : -10)),
          text: `TP1 ${formatInstrumentPrice(state.tp1, state.symbol)} (1:${state.rr1})${state.tp1Hit ? ' ✓' : ''}`,
          color: '#4ade80',
        },
      ];

      for (const item of candidates) {
        if (!item.show || !canDrawAt(item.y)) continue;
        drawnYs.push(item.y);
        drawPillText(ctx, item.text, labelX, item.y, item.color, 'rgba(10, 13, 20, 0.84)', item.border);
      }
    });
  }
}

class PositionBoxZonesPaneView implements IPrimitivePaneView {
  private _coords: ResolvedPositionBoxCoords | null = null;
  private _series: ISeriesApi<SeriesType, Time> | null = null;

  update(coords: ResolvedPositionBoxCoords | null, series: ISeriesApi<SeriesType, Time> | null = null) {
    this._coords = coords;
    this._series = series;
  }

  zOrder(): 'bottom' {
    return 'bottom';
  }

  renderer(): IPrimitivePaneRenderer | null {
    return this._coords ? new PositionBoxZonesRenderer(this._coords, this._series) : null;
  }
}

class PositionBoxLabelsPaneView implements IPrimitivePaneView {
  private _coords: ResolvedPositionBoxCoords | null = null;
  private _lines: PositionLineVisibility = ALL_LINES_VISIBLE;

  update(coords: ResolvedPositionBoxCoords | null, lines: PositionLineVisibility = ALL_LINES_VISIBLE) {
    this._coords = coords;
    this._lines = lines;
  }

  zOrder(): 'top' {
    return 'top';
  }

  renderer(): IPrimitivePaneRenderer | null {
    return this._coords ? new PositionBoxLinesAndLabelsRenderer(this._coords, this._lines) : null;
  }
}

/**
 * Native TradingView Lightweight Charts v5 Series Primitive rendering
 * shaded translucent LONG POSITION / SHORT POSITION profit & risk rectangles.
 */
export class PositionBoxPrimitive implements ISeriesPrimitive<Time> {
  private _chart: IChartApiBase<Time> | null = null;
  private _series: ISeriesApi<SeriesType, Time> | null = null;
  private _requestUpdate: (() => void) | null = null;

  private _state: PositionOverlayState | null = null;
  private _activeSymbol = '';
  private _lineVisibility: PositionLineVisibility = ALL_LINES_VISIBLE;

  private readonly _zonesView = new PositionBoxZonesPaneView();
  private readonly _labelsView = new PositionBoxLabelsPaneView();
  private readonly _paneViews: readonly IPrimitivePaneView[] = [this._zonesView, this._labelsView];

  attached(param: SeriesAttachedParameter<Time>): void {
    this._chart = param.chart;
    this._series = param.series;
    this._requestUpdate = param.requestUpdate;
    this.updateAllViews();
  }

  detached(): void {
    this._chart = null;
    this._series = null;
    this._requestUpdate = null;
    this._zonesView.update(null);
    this._labelsView.update(null);
  }

  setPosition(
    state: PositionOverlayState | null,
    activeSymbol: string,
    lineVisibility: PositionLineVisibility = ALL_LINES_VISIBLE
  ): void {
    this._activeSymbol = activeSymbol;
    this._lineVisibility = lineVisibility;
    this._state = isValidPositionOverlay(state, activeSymbol) ? { ...state } : null;
    this.updateAllViews();
    this._requestUpdate?.();
  }

  getActivePosition(): PositionOverlayState | null {
    return this._state;
  }

  updateAllViews(): void {
    if (!this._chart || !this._series) {
      this._zonesView.update(null);
      this._labelsView.update(null);
      return;
    }
    const coords = resolvePositionBoxCoords(this._chart, this._series, this._state, this._activeSymbol);
    this._zonesView.update(coords, this._series);
    this._labelsView.update(coords, this._lineVisibility);
  }

  paneViews(): readonly IPrimitivePaneView[] {
    return this._paneViews;
  }

  autoscaleInfo(): AutoscaleInfo | null {
    if (!isValidPositionOverlay(this._state, this._activeSymbol)) return null;
    const minValue = Math.min(this._state.stopLoss, this._state.tp3, this._state.entryPrice);
    const maxValue = Math.max(this._state.stopLoss, this._state.tp3, this._state.entryPrice);
    if (!Number.isFinite(minValue) || !Number.isFinite(maxValue) || minValue <= 0) return null;
    const pad = (maxValue - minValue) * 0.08;
    return {
      priceRange: {
        minValue: Math.max(0, minValue - pad),
        maxValue: maxValue + pad,
      },
    };
  }
}
