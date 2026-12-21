import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CandlestickSeries,
  ColorType,
  createChart,
  CrosshairMode,
  HistogramSeries,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  LineSeries,
  LineStyle,
  type Time,
} from 'lightweight-charts';
import {
  Eye,
  EyeOff,
  Maximize2,
  Minimize2,
  Minus,
  MousePointer2,
  RotateCcw,
  Trash2,
  TrendingUp,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type {
  AnalysisResult,
  Candle,
  ChartDrawingRecord,
  SignalSetup,
  Timeframe,
} from '../types/trading';
import { TIMEFRAMES } from '../lib/markets';
import { formatPrice, pricePrecision } from '../lib/formatters';
import {
  buildPositionOverlayState,
  DEFAULT_PROJECTION_BARS,
  isEligiblePositionSignal,
  PositionBoxPrimitive,
} from '../lib/engines/positionBoxPrimitive';
import {
  areAllIndicatorsHidden,
  countVisibleIndicators,
  DEFAULT_INDICATOR_VISIBILITY,
  DEFAULT_POSITION_BOX_VISIBILITY,
  type IndicatorVisibility,
  type IndicatorVisibilityKey,
  type PositionBoxVisibility,
  type PositionBoxVisibilityKey,
} from '../types/visibility';
import { IndicatorVisibilityPanel } from './IndicatorVisibilityPanel';

type DrawingTool = 'cursor' | 'trendline' | 'horizontal';

interface TradingChartProps {
  symbol: string;
  displaySymbol?: string;
  timeframe: Timeframe;
  onTimeframeChange: (tf: Timeframe) => void;
  candles: Candle[];
  analysis: AnalysisResult | null;
  loading: boolean;
  error: string | null;
  limitation?: string | null;
  showVolume: boolean;
  showEma20: boolean;
  showEma50: boolean;
  showEma200: boolean;
  showRsi: boolean;
  showSmc: boolean;
  onTogglePref: (key: 'showVolume' | 'showEma20' | 'showEma50' | 'showEma200' | 'showRsi' | 'showSmc') => void;
  drawings: ChartDrawingRecord[];
  onAddDrawing: (d: Omit<ChartDrawingRecord, 'id' | 'uid'>) => Promise<ChartDrawingRecord | undefined>;
  onDeleteDrawing: (id: string) => Promise<void>;
  positionSignal?: SignalSetup | null;
  showPositionBox?: boolean;
  onTogglePositionBox?: () => void;
  onRemovePositionBox?: () => void;
  indicatorVisibility?: IndicatorVisibility;
  positionVisibility?: PositionBoxVisibility;
  onToggleIndicator?: (key: IndicatorVisibilityKey) => void;
  onShowAllIndicators?: () => void;
  onHideAllIndicators?: () => void;
  onResetIndicatorsToDefault?: () => void;
  onTogglePositionControl?: (key: PositionBoxVisibilityKey) => void;
  compact?: boolean;
}

interface OverlayGeometry {
  fvgs: { x1: number; y1: number; y2: number; w: number; dir: 'bullish' | 'bearish'; inverted: boolean }[];
  ifvgs: { x1: number; y1: number; y2: number; w: number; dir: 'bullish' | 'bearish' }[];
  obs: { x1: number; y1: number; y2: number; w: number; dir: 'bullish' | 'bearish' }[];
  structureLines: { x1: number; x2: number; y: number; type: 'BOS' | 'CHoCH'; dir: 'bullish' | 'bearish'; color: string }[];
  trendLines: { x1: number; y1: number; x2: number; y2: number; color: string; dashed?: boolean; label?: string; id?: string }[];
  draftLine: { x1: number; y1: number; x2: number; y2: number } | null;
}

export const TradingChart: React.FC<TradingChartProps> = ({
  symbol,
  displaySymbol,
  timeframe,
  onTimeframeChange,
  candles,
  analysis,
  loading,
  error,
  limitation,
  showVolume,
  showEma20,
  showEma50,
  showEma200,
  showRsi,
  showSmc,
  onTogglePref,
  drawings,
  onAddDrawing,
  onDeleteDrawing,
  positionSignal = null,
  showPositionBox = false,
  onTogglePositionBox,
  onRemovePositionBox,
  indicatorVisibility,
  positionVisibility,
  onToggleIndicator,
  onShowAllIndicators,
  onHideAllIndicators,
  onResetIndicatorsToDefault,
  onTogglePositionControl,
  compact = false,
}) => {
  const shownSymbol = displaySymbol || symbol;
  const indVis: IndicatorVisibility = indicatorVisibility ?? {
    ...DEFAULT_INDICATOR_VISIBILITY,
    volume: showVolume,
    ema20: showEma20,
    ema50: showEma50,
    ema200: showEma200,
    rsi: showRsi,
    fvg: showSmc,
    ifvg: showSmc,
    bullishOb: showSmc,
    bearishOb: showSmc,
    bsl: showSmc,
    ssl: showSmc,
    supports: showSmc,
    resistances: showSmc,
    trendLines: showSmc,
    bos: showSmc,
    choch: showSmc,
  };
  const posVis: PositionBoxVisibility = positionVisibility ?? DEFAULT_POSITION_BOX_VISIBILITY;
  const visibleIndCount = countVisibleIndicators(indVis);
  const allIndHidden = areAllIndicatorsHidden(indVis);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const mainChartElRef = useRef<HTMLDivElement | null>(null);
  const rsiChartElRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const rsiChartRef = useRef<IChartApi | null>(null);
  const candleSeriesRef = useRef<ISeriesApi<'Candlestick'> | null>(null);
  const volumeSeriesRef = useRef<ISeriesApi<'Histogram'> | null>(null);
  const ema20SeriesRef = useRef<ISeriesApi<'Line'> | null>(null);
  const ema50SeriesRef = useRef<ISeriesApi<'Line'> | null>(null);
  const ema200SeriesRef = useRef<ISeriesApi<'Line'> | null>(null);
  const rsiSeriesRef = useRef<ISeriesApi<'Line'> | null>(null);
  const priceLinesRef = useRef<IPriceLine[]>([]);
  const positionPrimitiveRef = useRef<PositionBoxPrimitive | null>(null);
  const recomputeOverlayRef = useRef<() => void>(() => {});
  const lastCenteredSignalIdRef = useRef<string | null>(null);
  const syncingRef = useRef(false);
  const lastSeriesSyncRef = useRef<{
    key: string;
    len: number;
    firstTime: number;
    lastTime: number;
    ema20Len: number;
    ema50Len: number;
    ema200Len: number;
    rsiLen: number;
  } | null>(null);

  const [isFullscreen, setIsFullscreen] = useState(false);
  const [tool, setTool] = useState<DrawingTool>('cursor');
  const [pendingPoint, setPendingPoint] = useState<{ time: number; price: number } | null>(null);
  const [hoverPoint, setHoverPoint] = useState<{ x: number; y: number } | null>(null);
  const [crosshairCandle, setCrosshairCandle] = useState<Candle | null>(null);
  const [chartDims, setChartDims] = useState({ width: 0, height: 0 });
  const [overlay, setOverlay] = useState<OverlayGeometry>({
    fvgs: [],
    ifvgs: [],
    obs: [],
    structureLines: [],
    trendLines: [],
    draftLine: null,
  });
  const [showOverlayMenu, setShowOverlayMenu] = useState(false);

  const hasEligiblePosition = useMemo(
    () => isEligiblePositionSignal(positionSignal, symbol),
    [positionSignal, symbol]
  );

  const isPositionDirectionVisible =
    hasEligiblePosition &&
    (positionSignal?.action === 'BUY' ? posVis.showLongBox : posVis.showShortBox);

  // Dedicated Position Overlay State derived strictly from verified AI signal values
  // Completely protected from Hide All Indicators!
  const positionOverlay = useMemo(
    () =>
      buildPositionOverlayState(
        positionSignal,
        symbol,
        candles,
        Boolean(showPositionBox && isPositionDirectionVisible),
        DEFAULT_PROJECTION_BARS
      ),
    [positionSignal, symbol, candles, showPositionBox, isPositionDirectionVisible]
  );

  const symbolDrawings = useMemo(
    () => drawings.filter((d) => d.symbol === symbol && d.timeframe === timeframe),
    [drawings, symbol, timeframe]
  );

  const lastCandle = candles.length ? candles[candles.length - 1] : null;
  const activeBar = crosshairCandle || lastCandle;
  const precision = activeBar ? pricePrecision(activeBar.close, symbol) : pricePrecision(1, symbol);

  const recomputeOverlay = useCallback(() => {
    const chart = chartRef.current;
    const series = candleSeriesRef.current;
    const el = mainChartElRef.current;
    if (!chart || !series || !el) return;

    const width = el.clientWidth;
    const height = el.clientHeight;
    setChartDims({ width, height });

    const timeScale = chart.timeScale();
    const nextFvgs: OverlayGeometry['fvgs'] = [];
    const nextIfvgs: OverlayGeometry['ifvgs'] = [];
    const nextObs: OverlayGeometry['obs'] = [];
    const nextStructureLines: OverlayGeometry['structureLines'] = [];
    const nextLines: OverlayGeometry['trendLines'] = [];

    if (analysis) {
      if (indVis.fvg) {
        for (const f of [...analysis.smc.activeBullishFvgs, ...analysis.smc.activeBearishFvgs]) {
          const x1Raw = timeScale.timeToCoordinate(f.startTime as Time);
          const yTop = series.priceToCoordinate(f.top);
          const yBot = series.priceToCoordinate(f.bottom);
          if (yTop === null || yBot === null) continue;
          const x1 = x1Raw !== null ? Math.max(0, x1Raw) : 0;
          const w = Math.max(12, width - x1 - 56);
          nextFvgs.push({
            x1,
            y1: Math.min(yTop, yBot),
            y2: Math.max(yTop, yBot),
            w,
            dir: f.direction,
            inverted: f.inverted,
          });
        }
      }

      if (indVis.ifvg) {
        for (const f of analysis.smc.ifvgs) {
          const x1Raw = timeScale.timeToCoordinate((f.inversionTime ?? f.startTime) as Time);
          const yTop = series.priceToCoordinate(f.top);
          const yBot = series.priceToCoordinate(f.bottom);
          if (yTop === null || yBot === null) continue;
          const x1 = x1Raw !== null ? Math.max(0, x1Raw) : 0;
          const w = Math.max(16, width - x1 - 56);
          nextIfvgs.push({
            x1,
            y1: Math.min(yTop, yBot),
            y2: Math.max(yTop, yBot),
            w,
            dir: f.direction,
          });
        }
      }

      if (indVis.bullishOb || indVis.bearishOb) {
        for (const ob of analysis.smc.orderBlocks) {
          if (ob.direction === 'bullish' && !indVis.bullishOb) continue;
          if (ob.direction === 'bearish' && !indVis.bearishOb) continue;
          const x1Raw = timeScale.timeToCoordinate(ob.time as Time);
          const yTop = series.priceToCoordinate(ob.top);
          const yBot = series.priceToCoordinate(ob.bottom);
          if (yTop === null || yBot === null) continue;
          const x1 = x1Raw !== null ? Math.max(0, x1Raw) : 0;
          const w = Math.max(20, width - x1 - 56);
          nextObs.push({
            x1,
            y1: Math.min(yTop, yBot),
            y2: Math.max(yTop, yBot),
            w,
            dir: ob.direction,
          });
        }
      }

      if (indVis.trendLines) {
        for (const tl of analysis.trendLines) {
          const x1 = timeScale.timeToCoordinate(tl.startTime as Time);
          const y1 = series.priceToCoordinate(tl.startPrice);
          const x2 = timeScale.timeToCoordinate(tl.endTime as Time);
          const y2 = series.priceToCoordinate(tl.endPrice);
          if (x1 === null || y1 === null || x2 === null || y2 === null) continue;
          nextLines.push({
            x1,
            y1,
            x2,
            y2,
            color: tl.direction === 'ascending' ? 'rgba(16, 185, 129, 0.75)' : 'rgba(239, 68, 68, 0.75)',
            dashed: true,
          });
        }
      }

      if (indVis.bos || indVis.choch) {
        for (const ev of analysis.marketStructure.events.slice(-6)) {
          if (ev.type === 'BOS' && !indVis.bos) continue;
          if (ev.type === 'CHoCH' && !indVis.choch) continue;
          const y = series.priceToCoordinate(ev.price);
          const x1Raw = timeScale.timeToCoordinate(ev.brokenLevelTime as Time);
          const x2Raw = timeScale.timeToCoordinate(ev.time as Time);
          if (y === null || x2Raw === null) continue;
          const x1 = x1Raw !== null ? Math.max(0, x1Raw) : Math.max(0, x2Raw - 60);
          if (x2Raw < 0 || x1 > width - 50) continue;
          nextStructureLines.push({
            x1,
            x2: Math.min(x2Raw, width - 58),
            y,
            type: ev.type,
            dir: ev.direction,
            color:
              ev.type === 'CHoCH'
                ? '#e879f9'
                : ev.direction === 'bullish'
                  ? '#38bdf8'
                  : '#fb923c',
          });
        }
      }
    }

    for (const d of symbolDrawings) {
      if (d.kind === 'horizontal') {
        const y = series.priceToCoordinate(d.startPrice);
        if (y === null) continue;
        nextLines.push({
          id: d.id,
          x1: 0,
          y1: y,
          x2: Math.max(0, width - 56),
          y2: y,
          color: d.color,
          label: d.label || formatPrice(d.startPrice, symbol),
        });
      } else {
        const x1 = timeScale.timeToCoordinate(d.startTime as Time);
        const y1 = series.priceToCoordinate(d.startPrice);
        const x2 = timeScale.timeToCoordinate(d.endTime as Time);
        const y2 = series.priceToCoordinate(d.endPrice);
        if (x1 === null || y1 === null || x2 === null || y2 === null) continue;
        nextLines.push({
          id: d.id,
          x1,
          y1,
          x2,
          y2,
          color: d.color,
          label: d.label,
        });
      }
    }

    let draftLine: OverlayGeometry['draftLine'] = null;
    if (tool === 'trendline' && pendingPoint && hoverPoint) {
      const x1 = timeScale.timeToCoordinate(pendingPoint.time as Time);
      const y1 = series.priceToCoordinate(pendingPoint.price);
      if (x1 !== null && y1 !== null) {
        draftLine = { x1, y1, x2: hoverPoint.x, y2: hoverPoint.y };
      }
    }

    setOverlay({
      fvgs: nextFvgs,
      ifvgs: nextIfvgs,
      obs: nextObs,
      structureLines: nextStructureLines,
      trendLines: nextLines,
      draftLine,
    });
  }, [
    analysis,
    indVis.fvg,
    indVis.ifvg,
    indVis.bullishOb,
    indVis.bearishOb,
    indVis.trendLines,
    indVis.bos,
    indVis.choch,
    symbolDrawings,
    tool,
    pendingPoint,
    hoverPoint,
    symbol,
  ]);

  useEffect(() => {
    recomputeOverlayRef.current = recomputeOverlay;
  }, [recomputeOverlay]);

  // Initialize main candlestick chart
  useEffect(() => {
    const el = mainChartElRef.current;
    if (!el) return;

    const chart = createChart(el, {
      layout: {
        background: { type: ColorType.Solid, color: '#0a0d14' },
        textColor: '#8b95a7',
        fontFamily: '"JetBrains Mono", monospace',
        fontSize: 11,
      },
      grid: {
        vertLines: { color: '#141923' },
        horzLines: { color: '#141923' },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: { color: '#334155', width: 1, style: LineStyle.Dashed, labelBackgroundColor: '#1e293b' },
        horzLine: { color: '#334155', width: 1, style: LineStyle.Dashed, labelBackgroundColor: '#1e293b' },
      },
      rightPriceScale: {
        borderColor: '#1e2533',
        scaleMargins: { top: 0.1, bottom: 0.22 },
      },
      timeScale: {
        borderColor: '#1e2533',
        timeVisible: true,
        secondsVisible: false,
      },
      width: el.clientWidth,
      height: el.clientHeight,
    });

    const candleSeries = chart.addSeries(CandlestickSeries, {
      upColor: '#10b981',
      downColor: '#ef4444',
      borderVisible: false,
      wickUpColor: '#10b981',
      wickDownColor: '#ef4444',
    });

    // Attach native TradingView Lightweight Charts v5 Series Primitive for shaded LONG/SHORT Position Box
    const positionPrimitive = new PositionBoxPrimitive();
    candleSeries.attachPrimitive(positionPrimitive);
    positionPrimitiveRef.current = positionPrimitive;

    const volumeSeries = chart.addSeries(HistogramSeries, {
      priceFormat: { type: 'volume' },
      priceScaleId: '',
    });
    volumeSeries.priceScale().applyOptions({
      scaleMargins: { top: 0.82, bottom: 0 },
    });

    const ema20Series = chart.addSeries(LineSeries, {
      color: '#38bdf8',
      lineWidth: 1,
      priceLineVisible: false,
      lastValueVisible: false,
    });
    const ema50Series = chart.addSeries(LineSeries, {
      color: '#f59e0b',
      lineWidth: 1,
      priceLineVisible: false,
      lastValueVisible: false,
    });
    const ema200Series = chart.addSeries(LineSeries, {
      color: '#a78bfa',
      lineWidth: 2,
      priceLineVisible: false,
      lastValueVisible: false,
    });

    chartRef.current = chart;
    candleSeriesRef.current = candleSeries;
    volumeSeriesRef.current = volumeSeries;
    ema20SeriesRef.current = ema20Series;
    ema50SeriesRef.current = ema50Series;
    ema200SeriesRef.current = ema200Series;

    chart.subscribeCrosshairMove((param) => {
      if (!param.time || !param.seriesData) {
        setCrosshairCandle(null);
        return;
      }
      const data = param.seriesData.get(candleSeries) as
        | { open?: number; high?: number; low?: number; close?: number }
        | undefined;
      if (data && data.open !== undefined && data.close !== undefined) {
        setCrosshairCandle({
          time: Number(param.time),
          open: data.open,
          high: data.high ?? data.open,
          low: data.low ?? data.open,
          close: data.close,
          volume: 0,
        });
      }
    });

    chart.timeScale().subscribeVisibleLogicalRangeChange((range) => {
      if (!syncingRef.current && range && rsiChartRef.current) {
        syncingRef.current = true;
        rsiChartRef.current.timeScale().setVisibleLogicalRange(range);
        syncingRef.current = false;
      }
      recomputeOverlayRef.current();
    });

    const ro = new ResizeObserver(() => {
      if (!mainChartElRef.current) return;
      chart.applyOptions({
        width: mainChartElRef.current.clientWidth,
        height: mainChartElRef.current.clientHeight,
      });
      recomputeOverlayRef.current();
    });
    ro.observe(el);

    return () => {
      ro.disconnect();
      if (positionPrimitiveRef.current) {
        try {
          candleSeries.detachPrimitive(positionPrimitiveRef.current);
        } catch {
          // chart already removing
        }
        positionPrimitiveRef.current = null;
      }
      chart.remove();
      chartRef.current = null;
      candleSeriesRef.current = null;
    };
  }, []);

  // Initialize / tear down RSI oscillator pane (visual only — RSI calculation always runs!)
  useEffect(() => {
    if (!indVis.rsi || compact) {
      if (rsiChartRef.current) {
        rsiChartRef.current.remove();
        rsiChartRef.current = null;
        rsiSeriesRef.current = null;
      }
      return;
    }

    const el = rsiChartElRef.current;
    if (!el) return;

    const rsiChart = createChart(el, {
      layout: {
        background: { type: ColorType.Solid, color: '#0a0d14' },
        textColor: '#8b95a7',
        fontFamily: '"JetBrains Mono", monospace',
        fontSize: 10,
      },
      grid: {
        vertLines: { color: '#141923' },
        horzLines: { color: '#141923' },
      },
      rightPriceScale: {
        borderColor: '#1e2533',
        scaleMargins: { top: 0.12, bottom: 0.12 },
      },
      timeScale: {
        borderColor: '#1e2533',
        visible: false,
      },
      width: el.clientWidth,
      height: el.clientHeight,
    });

    const rsiSeries = rsiChart.addSeries(LineSeries, {
      color: '#38bdf8',
      lineWidth: 2,
      priceFormat: { type: 'custom', formatter: (v: number) => v.toFixed(1) },
    });
    rsiSeries.createPriceLine({ price: 70, color: 'rgba(239,68,68,0.5)', lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: true, title: '' });
    rsiSeries.createPriceLine({ price: 30, color: 'rgba(16,185,129,0.5)', lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: true, title: '' });
    rsiSeries.createPriceLine({ price: 50, color: 'rgba(148,163,184,0.2)', lineWidth: 1, lineStyle: LineStyle.Dotted, axisLabelVisible: false, title: '' });

    rsiChartRef.current = rsiChart;
    rsiSeriesRef.current = rsiSeries;

    if (analysis?.rsiSeries.length) {
      rsiSeries.setData(analysis.rsiSeries.map((p) => ({ time: p.time as Time, value: p.value })));
    }

    const mainRange = chartRef.current?.timeScale().getVisibleLogicalRange();
    if (mainRange) {
      rsiChart.timeScale().setVisibleLogicalRange(mainRange);
    }

    rsiChart.timeScale().subscribeVisibleLogicalRangeChange((range) => {
      if (syncingRef.current || !range || !chartRef.current) return;
      syncingRef.current = true;
      chartRef.current.timeScale().setVisibleLogicalRange(range);
      syncingRef.current = false;
      recomputeOverlayRef.current();
    });

    const ro = new ResizeObserver(() => {
      if (!rsiChartElRef.current) return;
      rsiChart.applyOptions({
        width: rsiChartElRef.current.clientWidth,
        height: rsiChartElRef.current.clientHeight,
      });
    });
    ro.observe(el);

    return () => {
      ro.disconnect();
      rsiChart.remove();
      rsiChartRef.current = null;
      rsiSeriesRef.current = null;
    };
  }, [indVis.rsi, compact]);

  // Populate series data: use incremental .update() on live ticks / new bar appends so zoom & scroll stay untouched!
  useEffect(() => {
    const candleSeries = candleSeriesRef.current;
    const volumeSeries = volumeSeriesRef.current;
    const ema20Series = ema20SeriesRef.current;
    const ema50Series = ema50SeriesRef.current;
    const ema200Series = ema200SeriesRef.current;
    if (!candleSeries || !volumeSeries || !ema20Series || !ema50Series || !ema200Series) return;

    candleSeries.applyOptions({
      priceFormat: { type: 'price', precision, minMove: Number((10 ** -precision).toFixed(precision)) },
    });

    const seriesKey = `${symbol}:${timeframe}`;
    if (candles.length === 0) {
      candleSeries.setData([]);
      volumeSeries.setData([]);
      ema20Series.setData([]);
      ema50Series.setData([]);
      ema200Series.setData([]);
      if (rsiSeriesRef.current) rsiSeriesRef.current.setData([]);
      lastSeriesSyncRef.current = null;
      return;
    }

    const first = candles[0];
    const last = candles[candles.length - 1];
    const prevSync = lastSeriesSyncRef.current;
    const canIncremental =
      prevSync !== null &&
      prevSync.key === seriesKey &&
      prevSync.len > 0 &&
      prevSync.firstTime === first.time &&
      candles.length >= prevSync.len &&
      candles.length <= prevSync.len + 2 &&
      last.time >= prevSync.lastTime;

    if (canIncremental) {
      // Update only the latest 1-2 bars so Lightweight Charts preserves zoom, scroll, and crosshair cleanly
      const startIdx = Math.max(0, prevSync.len - 1);
      for (let i = startIdx; i < candles.length; i++) {
        const c = candles[i];
        candleSeries.update({
          time: c.time as Time,
          open: c.open,
          high: c.high,
          low: c.low,
          close: c.close,
        });
        volumeSeries.update({
          time: c.time as Time,
          value: c.volume,
          color: c.close >= c.open ? 'rgba(16, 185, 129, 0.28)' : 'rgba(239, 68, 68, 0.28)',
        });
      }

      if (analysis) {
        const updateTail = (
          series: ISeriesApi<'Line'>,
          pts: { time: number; value: number }[],
          prevLen: number
        ) => {
          if (pts.length === 0) return;
          if (prevLen > 0 && pts.length >= prevLen && pts.length <= prevLen + 2) {
            for (let i = Math.max(0, prevLen - 1); i < pts.length; i++) {
              const p = pts[i];
              series.update({ time: p.time as Time, value: p.value });
            }
          } else {
            series.setData(pts.map((p) => ({ time: p.time as Time, value: p.value })));
          }
        };
        updateTail(ema20Series, analysis.emaSeries.ema20, prevSync.ema20Len);
        updateTail(ema50Series, analysis.emaSeries.ema50, prevSync.ema50Len);
        updateTail(ema200Series, analysis.emaSeries.ema200, prevSync.ema200Len);
        if (rsiSeriesRef.current) {
          updateTail(rsiSeriesRef.current, analysis.rsiSeries, prevSync.rsiLen);
        }
      }
    } else {
      candleSeries.setData(
        candles.map((c) => ({
          time: c.time as Time,
          open: c.open,
          high: c.high,
          low: c.low,
          close: c.close,
        }))
      );

      volumeSeries.setData(
        candles.map((c) => ({
          time: c.time as Time,
          value: c.volume,
          color: c.close >= c.open ? 'rgba(16, 185, 129, 0.28)' : 'rgba(239, 68, 68, 0.28)',
        }))
      );

      ema20Series.setData(
        analysis ? analysis.emaSeries.ema20.map((p) => ({ time: p.time as Time, value: p.value })) : []
      );
      ema50Series.setData(
        analysis ? analysis.emaSeries.ema50.map((p) => ({ time: p.time as Time, value: p.value })) : []
      );
      ema200Series.setData(
        analysis ? analysis.emaSeries.ema200.map((p) => ({ time: p.time as Time, value: p.value })) : []
      );

      if (rsiSeriesRef.current && analysis) {
        rsiSeriesRef.current.setData(analysis.rsiSeries.map((p) => ({ time: p.time as Time, value: p.value })));
      }
    }

    lastSeriesSyncRef.current = {
      key: seriesKey,
      len: candles.length,
      firstTime: first.time,
      lastTime: last.time,
      ema20Len: analysis?.emaSeries.ema20.length ?? 0,
      ema50Len: analysis?.emaSeries.ema50.length ?? 0,
      ema200Len: analysis?.emaSeries.ema200.length ?? 0,
      rsiLen: analysis?.rsiSeries.length ?? 0,
    };

    recomputeOverlayRef.current();
  }, [candles, analysis, precision, symbol, timeframe]);

  // Zero-cost rendering visibility toggles (never recalculates indicators or fetches market data!)
  useEffect(() => {
    volumeSeriesRef.current?.applyOptions({ visible: indVis.volume });
    ema20SeriesRef.current?.applyOptions({ visible: indVis.ema20 });
    ema50SeriesRef.current?.applyOptions({ visible: indVis.ema50 });
    ema200SeriesRef.current?.applyOptions({ visible: indVis.ema200 });
  }, [indVis.volume, indVis.ema20, indVis.ema50, indVis.ema200]);

  // Fit content on symbol/timeframe change (preserving future projection space when a Position Box is active)
  useEffect(() => {
    setPendingPoint(null);
    const id = window.setTimeout(() => {
      const chart = chartRef.current;
      if (!chart) return;
      if (positionPrimitiveRef.current?.getActivePosition() && candles.length > 0) {
        const len = candles.length;
        chart.timeScale().applyOptions({ rightOffset: DEFAULT_PROJECTION_BARS + 4 });
        chart.timeScale().setVisibleLogicalRange({
          from: Math.max(0, len - 95),
          to: len + DEFAULT_PROJECTION_BARS + 4,
        });
      } else {
        chart.timeScale().fitContent();
      }
      recomputeOverlayRef.current();
    }, 60);
    return () => window.clearTimeout(id);
  }, [symbol, timeframe]);

  // Support, resistance & liquidity price lines
  useEffect(() => {
    const candleSeries = candleSeriesRef.current;
    if (!candleSeries) return;

    for (const line of priceLinesRef.current) {
      try {
        candleSeries.removePriceLine(line);
      } catch {
        // already removed
      }
    }
    priceLinesRef.current = [];

    const addLine = (price: number, color: string, title: string, style: LineStyle) => {
      const pl = candleSeries.createPriceLine({
        price,
        color,
        lineWidth: 1,
        lineStyle: style,
        axisLabelVisible: true,
        title,
      });
      priceLinesRef.current.push(pl);
    };

    if (analysis) {
      if (indVis.resistances) {
        for (const r of analysis.levels.resistances.slice(0, 2)) {
          addLine(r.price, 'rgba(239, 68, 68, 0.65)', 'RES', LineStyle.Dotted);
        }
      }
      if (indVis.supports) {
        for (const s of analysis.levels.supports.slice(0, 2)) {
          addLine(s.price, 'rgba(16, 185, 129, 0.65)', 'SUP', LineStyle.Dotted);
        }
      }
      if (indVis.bsl) {
        for (const l of analysis.smc.buySideLiquidity.slice(0, 1)) {
          addLine(l.price, 'rgba(245, 158, 11, 0.75)', 'BSL', LineStyle.Dashed);
        }
      }
      if (indVis.ssl) {
        for (const l of analysis.smc.sellSideLiquidity.slice(0, 1)) {
          addLine(l.price, 'rgba(56, 189, 248, 0.75)', 'SSL', LineStyle.Dashed);
        }
      }
    }

    // Native right-axis labels for active Position Box signal (strictly independent of Hide All Indicators!)
    if (showPositionBox && isPositionDirectionVisible && isEligiblePositionSignal(positionSignal, symbol)) {
      const addPosLine = (price: number, color: string, title: string, style: LineStyle, lineWidth: 1 | 2) => {
        const pl = candleSeries.createPriceLine({
          price,
          color,
          lineWidth,
          lineStyle: style,
          axisLabelVisible: true,
          title,
        });
        priceLinesRef.current.push(pl);
      };
      if (posVis.showEntryLine) addPosLine(positionSignal.entryPrice, '#38bdf8', 'ENTRY', LineStyle.Solid, 1);
      if (posVis.showSlLine) addPosLine(positionSignal.stopLoss, '#ef4444', 'SL', LineStyle.Solid, 1);
      if (posVis.showTp1Line) addPosLine(positionSignal.tp1, '#22c55e', 'TP1', LineStyle.Dashed, 1);
      if (posVis.showTp2Line) addPosLine(positionSignal.tp2, '#10b981', 'TP2', LineStyle.Dashed, 1);
      if (posVis.showTp3Line) addPosLine(positionSignal.tp3, '#4ade80', 'TP3', LineStyle.Solid, 1);
    }

    recomputeOverlay();
  }, [
    analysis,
    indVis.resistances,
    indVis.supports,
    indVis.bsl,
    indVis.ssl,
    showPositionBox,
    isPositionDirectionVisible,
    posVis.showEntryLine,
    posVis.showSlLine,
    posVis.showTp1Line,
    posVis.showTp2Line,
    posVis.showTp3Line,
    positionSignal,
    symbol,
    recomputeOverlay,
  ]);

  // Synchronize native PositionBoxPrimitive (shaded green/red rectangles) with active PositionOverlayState
  useEffect(() => {
    const primitive = positionPrimitiveRef.current;
    const chart = chartRef.current;
    if (!primitive || !chart) return;

    primitive.setPosition(positionOverlay, symbol, {
      showEntryLine: posVis.showEntryLine,
      showSlLine: posVis.showSlLine,
      showTp1Line: posVis.showTp1Line,
      showTp2Line: posVis.showTp2Line,
      showTp3Line: posVis.showTp3Line,
    });

    if (positionOverlay && positionOverlay.visible && candles.length > 0) {
      // Reserve horizontal space on the right so ~20 projected future candles remain immediately visible
      chart.timeScale().applyOptions({ rightOffset: positionOverlay.projectionBars + 4 });

      // Auto-frame once when a NEW signal ID mounts so BOTH shaded green/red zones & ~20 future bars are clearly visible
      if (lastCenteredSignalIdRef.current !== positionOverlay.signalId) {
        lastCenteredSignalIdRef.current = positionOverlay.signalId;
        chart.priceScale('right').applyOptions({ autoScale: true });
        const len = candles.length;
        chart.timeScale().setVisibleLogicalRange({
          from: Math.max(0, len - 95),
          to: len + positionOverlay.projectionBars + 4,
        });
      }
    } else {
      lastCenteredSignalIdRef.current = null;
      chart.timeScale().applyOptions({ rightOffset: 4 });
    }
  }, [
    positionOverlay,
    posVis.showEntryLine,
    posVis.showSlLine,
    posVis.showTp1Line,
    posVis.showTp2Line,
    posVis.showTp3Line,
    symbol,
    candles.length,
  ]);

  useEffect(() => {
    recomputeOverlay();
  }, [symbolDrawings, pendingPoint, hoverPoint, recomputeOverlay]);

  // Fullscreen handler
  const toggleFullscreen = async () => {
    const node = containerRef.current;
    if (!node) return;
    if (!document.fullscreenElement) {
      try {
        await node.requestFullscreen();
        setIsFullscreen(true);
      } catch {
        setIsFullscreen((prev) => !prev);
      }
    } else {
      try {
        await document.exitFullscreen();
      } catch {
        // ignore
      }
      setIsFullscreen(false);
    }
  };

  useEffect(() => {
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const handleZoom = (direction: 'in' | 'out') => {
    const chart = chartRef.current;
    if (!chart) return;
    const range = chart.timeScale().getVisibleLogicalRange();
    if (!range) return;
    const span = range.to - range.from;
    const factor = direction === 'in' ? 0.75 : 1.3;
    const nextSpan = Math.max(15, Math.min(500, span * factor));
    const center = (range.from + range.to) / 2;
    chart.timeScale().setVisibleLogicalRange({
      from: center - nextSpan / 2,
      to: center + nextSpan / 2,
    });
    recomputeOverlay();
  };

  const handleResetView = () => {
    chartRef.current?.timeScale().fitContent();
    recomputeOverlay();
  };

  // Interactive drawing layer click handler
  const handleOverlayClick = async (e: React.MouseEvent<HTMLDivElement>) => {
    if (tool === 'cursor' || !chartRef.current || !candleSeriesRef.current || !mainChartElRef.current) return;
    const rect = mainChartElRef.current.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const price = candleSeriesRef.current.coordinateToPrice(y);
    const timeVal = chartRef.current.timeScale().coordinateToTime(x);
    if (price === null || price <= 0) return;

    const fallbackTime = lastCandle ? lastCandle.time : Math.floor(Date.now() / 1000);
    const clickedTime = timeVal ? Number(timeVal) : fallbackTime;

    if (tool === 'horizontal') {
      await onAddDrawing({
        symbol,
        timeframe,
        kind: 'horizontal',
        startTime: clickedTime,
        startPrice: Number(price.toFixed(precision)),
        endTime: clickedTime,
        endPrice: Number(price.toFixed(precision)),
        color: '#f59e0b',
        label: formatPrice(price, symbol),
      });
      setTool('cursor');
      return;
    }

    if (tool === 'trendline') {
      if (!pendingPoint) {
        setPendingPoint({ time: clickedTime, price: Number(price.toFixed(precision)) });
      } else {
        await onAddDrawing({
          symbol,
          timeframe,
          kind: 'trendline',
          startTime: pendingPoint.time,
          startPrice: pendingPoint.price,
          endTime: clickedTime,
          endPrice: Number(price.toFixed(precision)),
          color: '#38bdf8',
          label: 'Trend',
        });
        setPendingPoint(null);
        setHoverPoint(null);
        setTool('cursor');
      }
    }
  };

  const handleOverlayMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (tool !== 'trendline' || !pendingPoint || !mainChartElRef.current) return;
    const rect = mainChartElRef.current.getBoundingClientRect();
    setHoverPoint({ x: e.clientX - rect.left, y: e.clientY - rect.top });
  };

  const clearSymbolDrawings = async () => {
    for (const d of symbolDrawings) {
      await onDeleteDrawing(d.id);
    }
  };

  const mainHeightClass = isFullscreen
    ? 'h-[calc(100vh-140px)]'
    : compact
      ? 'h-[300px] sm:h-[340px]'
      : indVis.rsi
        ? 'h-[360px] sm:h-[430px] lg:h-[480px]'
        : 'h-[420px] sm:h-[520px] lg:h-[560px]';

  return (
    <div
      ref={containerRef}
      className={`rounded-xl border border-[#1e2533] bg-[#0a0d14] flex flex-col overflow-hidden ${
        isFullscreen ? 'p-2 bg-[#080a0f]' : ''
      }`}
    >
      {/* Chart toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b border-[#1e2533] bg-[#0e1118]">
        {/* Timeframe buttons */}
        <div className="flex items-center gap-0.5 overflow-x-auto no-scrollbar">
          {TIMEFRAMES.map((tf) => (
            <button
              key={tf.value}
              onClick={() => onTimeframeChange(tf.value)}
              className={`px-2.5 py-1 text-xs font-mono font-medium rounded-md transition whitespace-nowrap shrink-0 ${
                timeframe === tf.value
                  ? 'bg-[#1c2434] text-emerald-400'
                  : 'text-[#8b95a7] hover:text-[#e6eaf2] hover:bg-[#141923]'
              }`}
            >
              {tf.label}
            </button>
          ))}
        </div>

        {/* Drawing & view controls */}
        <div className="flex items-center gap-1">
          {!compact && (
            <>
              <div className="flex items-center gap-0.5 pr-1.5 mr-1 border-r border-[#1e2533]">
                <button
                  onClick={() => {
                    setTool('cursor');
                    setPendingPoint(null);
                  }}
                  title="Crosshair cursor"
                  className={`p-1.5 rounded-md transition ${
                    tool === 'cursor' ? 'bg-[#1c2434] text-white' : 'text-[#8b95a7] hover:text-white'
                  }`}
                >
                  <MousePointer2 className="w-3.5 h-3.5" />
                </button>
                <button
                  onClick={() => {
                    setTool('trendline');
                    setPendingPoint(null);
                  }}
                  title="Draw trend line (click 2 points)"
                  className={`p-1.5 rounded-md transition ${
                    tool === 'trendline' ? 'bg-sky-500/20 text-sky-300' : 'text-[#8b95a7] hover:text-white'
                  }`}
                >
                  <TrendingUp className="w-3.5 h-3.5" />
                </button>
                <button
                  onClick={() => {
                    setTool('horizontal');
                    setPendingPoint(null);
                  }}
                  title="Draw horizontal support/resistance line"
                  className={`p-1.5 rounded-md transition ${
                    tool === 'horizontal' ? 'bg-amber-500/20 text-amber-300' : 'text-[#8b95a7] hover:text-white'
                  }`}
                >
                  <Minus className="w-3.5 h-3.5" />
                </button>
                {symbolDrawings.length > 0 && (
                  <button
                    onClick={() => void clearSymbolDrawings()}
                    title={`Clear ${symbolDrawings.length} drawing(s)`}
                    className="p-1.5 rounded-md text-[#8b95a7] hover:text-red-400 transition"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </>
          )}

          {/* New Eye/EyeOff Indicator Visibility Control Button (available on desktop & mobile, full & compact charts) */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setShowOverlayMenu((v) => !v)}
              title={
                allIndHidden
                  ? 'Indicators hidden — click to manage visibility'
                  : `${visibleIndCount}/16 indicators visible — click to manage`
              }
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md transition whitespace-nowrap ${
                allIndHidden
                  ? 'text-amber-300 bg-amber-500/10 border border-amber-500/35 hover:bg-amber-500/20'
                  : 'text-[#cbd5e1] hover:bg-[#141923] border border-transparent'
              }`}
            >
              {allIndHidden ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5 text-emerald-400" />}
              <span className="hidden sm:inline">Indicators</span>
              <span className="font-mono text-[10px] text-[#8b95a7] tabular-nums">{visibleIndCount}</span>
            </button>
            <IndicatorVisibilityPanel
              open={showOverlayMenu}
              onClose={() => setShowOverlayMenu(false)}
              indicatorVisibility={indVis}
              positionVisibility={posVis}
              visibleCount={visibleIndCount}
              totalCount={16}
              onToggleIndicator={(k) => {
                if (onToggleIndicator) {
                  onToggleIndicator(k);
                } else {
                  const legacyMap: Partial<Record<IndicatorVisibilityKey, 'showVolume' | 'showEma20' | 'showEma50' | 'showEma200' | 'showRsi' | 'showSmc'>> = {
                    volume: 'showVolume',
                    ema20: 'showEma20',
                    ema50: 'showEma50',
                    ema200: 'showEma200',
                    rsi: 'showRsi',
                    fvg: 'showSmc',
                  };
                  const leg = legacyMap[k];
                  if (leg) onTogglePref(leg);
                }
              }}
              onShowAll={() => onShowAllIndicators?.()}
              onHideAll={() => onHideAllIndicators?.()}
              onResetDefault={() => onResetIndicatorsToDefault?.()}
              onTogglePositionControl={(k) => onTogglePositionControl?.(k)}
            />
          </div>

          {hasEligiblePosition && onTogglePositionBox && (
            <div className="flex items-center gap-0.5 pr-1.5 mr-0.5 border-r border-[#1e2533]">
              <button
                onClick={onTogglePositionBox}
                title={showPositionBox ? 'Hide position box overlay' : 'Show position box overlay'}
                className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium transition whitespace-nowrap ${
                  showPositionBox
                    ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/35'
                    : 'text-[#8b95a7] hover:text-white hover:bg-[#141923]'
                }`}
              >
                {showPositionBox ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                <span className="hidden sm:inline">{showPositionBox ? 'Hide Box' : 'Show Box'}</span>
              </button>
              {onRemovePositionBox && (
                <button
                  onClick={onRemovePositionBox}
                  title="Remove position box from chart"
                  className="p-1 rounded-md text-[#8b95a7] hover:text-red-400 hover:bg-[#141923] transition"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          )}

          <button
            onClick={() => handleZoom('in')}
            title="Zoom in"
            className="p-1.5 rounded-md text-[#8b95a7] hover:text-white hover:bg-[#141923] transition"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={() => handleZoom('out')}
            title="Zoom out"
            className="p-1.5 rounded-md text-[#8b95a7] hover:text-white hover:bg-[#141923] transition"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={handleResetView}
            title="Reset zoom"
            className="p-1.5 rounded-md text-[#8b95a7] hover:text-white hover:bg-[#141923] transition"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={() => void toggleFullscreen()}
            title={isFullscreen ? 'Exit fullscreen' : 'Fullscreen chart'}
            className="p-1.5 rounded-md text-[#8b95a7] hover:text-white hover:bg-[#141923] transition"
          >
            {isFullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>

      {/* Main chart viewport */}
      <div className={`relative w-full ${mainHeightClass}`}>
        <div ref={mainChartElRef} className="w-full h-full" />

        {/* Synchronized SVG overlay for FVG, Order Blocks, Trendlines & Drawings */}
        {chartDims.width > 0 && (
          <svg
            className="absolute inset-0 pointer-events-none"
            width={chartDims.width}
            height={chartDims.height}
          >
            {overlay.fvgs.map((z, i) => (
              <rect
                key={`fvg-${i}`}
                x={z.x1}
                y={z.y1}
                width={z.w}
                height={Math.max(2, z.y2 - z.y1)}
                fill={z.dir === 'bullish' ? 'rgba(16, 185, 129, 0.11)' : 'rgba(239, 68, 68, 0.11)'}
                stroke={z.dir === 'bullish' ? 'rgba(16, 185, 129, 0.35)' : 'rgba(239, 68, 68, 0.35)'}
                strokeWidth={0.75}
                strokeDasharray="3 3"
              />
            ))}
            {overlay.ifvgs.map((z, i) => (
              <rect
                key={`ifvg-${i}`}
                x={z.x1}
                y={z.y1}
                width={z.w}
                height={Math.max(2, z.y2 - z.y1)}
                fill="rgba(245, 158, 11, 0.10)"
                stroke="rgba(245, 158, 11, 0.50)"
                strokeWidth={0.9}
                strokeDasharray="4 2"
              />
            ))}
            {overlay.obs.map((ob, i) => (
              <rect
                key={`ob-${i}`}
                x={ob.x1}
                y={ob.y1}
                width={ob.w}
                height={Math.max(3, ob.y2 - ob.y1)}
                fill={ob.dir === 'bullish' ? 'rgba(16, 185, 129, 0.18)' : 'rgba(239, 68, 68, 0.18)'}
                stroke={ob.dir === 'bullish' ? 'rgba(16, 185, 129, 0.55)' : 'rgba(239, 68, 68, 0.55)'}
                strokeWidth={1}
              />
            ))}
            {overlay.structureLines.map((st, i) => (
              <g key={`st-${st.type}-${i}`}>
                <line
                  x1={st.x1}
                  y1={st.y}
                  x2={st.x2}
                  y2={st.y}
                  stroke={st.color}
                  strokeWidth={st.type === 'CHoCH' ? 1.5 : 1.1}
                  strokeDasharray={st.type === 'CHoCH' ? undefined : '3 3'}
                />
                <text
                  x={Math.max(6, Math.min((st.x1 + st.x2) / 2 - 12, chartDims.width - 96))}
                  y={Math.max(12, st.y - 3)}
                  fill={st.color}
                  fontSize={9}
                  fontWeight={700}
                  fontFamily="JetBrains Mono, monospace"
                >
                  {st.type}
                </text>
              </g>
            ))}
            {overlay.trendLines.map((ln, i) => (
              <g key={ln.id || `tl-${i}`}>
                <line
                  x1={ln.x1}
                  y1={ln.y1}
                  x2={ln.x2}
                  y2={ln.y2}
                  stroke={ln.color}
                  strokeWidth={ln.dashed ? 1.4 : 1.8}
                  strokeDasharray={ln.dashed ? '5 4' : undefined}
                />
                {ln.label && (
                  <text
                    x={Math.max(8, Math.min(ln.x1 + 6, chartDims.width - 120))}
                    y={Math.max(14, ln.y1 - 4)}
                    fill={ln.color}
                    fontSize={10}
                    fontFamily="JetBrains Mono, monospace"
                  >
                    {ln.label}
                  </text>
                )}
              </g>
            ))}
            {overlay.draftLine && (
              <line
                x1={overlay.draftLine.x1}
                y1={overlay.draftLine.y1}
                x2={overlay.draftLine.x2}
                y2={overlay.draftLine.y2}
                stroke="#38bdf8"
                strokeWidth={1.5}
                strokeDasharray="4 4"
              />
            )}
          </svg>
        )}

        {/* Interactive drawing capture plane when tool != cursor */}
        {tool !== 'cursor' && (
          <div
            onClick={(e) => void handleOverlayClick(e)}
            onMouseMove={handleOverlayMove}
            className="absolute inset-0 z-10 cursor-crosshair"
            title={
              tool === 'horizontal'
                ? 'Click to place horizontal line'
                : pendingPoint
                  ? 'Click second point to finish trend line'
                  : 'Click first point to start trend line'
            }
          />
        )}

        {/* Floating OHLC readout */}
        {activeBar && (
          <div className="pointer-events-none absolute top-2 left-3 z-20 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-mono tabular-nums bg-[#0a0d14]/80 px-2 py-1 rounded">
            <span className="text-[#e6eaf2] font-semibold">{shownSymbol}</span>
            <span className="text-[#8b95a7]">O <span className="text-[#e6eaf2]">{formatPrice(activeBar.open, symbol)}</span></span>
            <span className="text-[#8b95a7]">H <span className="text-[#e6eaf2]">{formatPrice(activeBar.high, symbol)}</span></span>
            <span className="text-[#8b95a7]">L <span className="text-[#e6eaf2]">{formatPrice(activeBar.low, symbol)}</span></span>
            <span className="text-[#8b95a7]">
              C{' '}
              <span className={activeBar.close >= activeBar.open ? 'text-emerald-400' : 'text-red-400'}>
                {formatPrice(activeBar.close, symbol)}
              </span>
            </span>
            {indVis.ema20 && analysis?.ema20 !== null && analysis?.ema20 !== undefined && (
              <span className="text-sky-400">EMA20 {formatPrice(analysis.ema20, symbol)}</span>
            )}
            {indVis.ema50 && analysis?.ema50 !== null && analysis?.ema50 !== undefined && (
              <span className="text-amber-400">EMA50 {formatPrice(analysis.ema50, symbol)}</span>
            )}
            {indVis.ema200 && analysis?.ema200 !== null && analysis?.ema200 !== undefined && (
              <span className="text-violet-400">EMA200 {formatPrice(analysis.ema200, symbol)}</span>
            )}
          </div>
        )}

        {tool !== 'cursor' && (
          <div className="pointer-events-none absolute bottom-3 left-3 z-20 rounded bg-[#0e1118]/90 border border-[#2a3448] px-2.5 py-1 text-[11px] text-sky-300">
            {tool === 'horizontal'
              ? 'Horizontal line mode — click on chart to place'
              : pendingPoint
                ? 'Trend line mode — click end point'
                : 'Trend line mode — click start point'}
          </div>
        )}

        {loading && candles.length === 0 && (
          <div className="absolute inset-0 z-20 flex items-center justify-center bg-[#0a0d14]/90 text-sm text-[#8b95a7]">
            Loading verified OHLCV candles for {shownSymbol}…
          </div>
        )}

        {!loading && candles.length === 0 && (error || limitation) && (
          <div className="absolute inset-0 z-20 flex flex-col items-center justify-center bg-[#0a0d14] p-6 text-center space-y-2">
            <p className="text-sm font-medium text-amber-300">Chart feed unavailable for {shownSymbol}</p>
            {error && <p className="text-xs text-[#cbd5e1] max-w-md">{error}</p>}
            {limitation && <p className="text-xs text-[#8b95a7] max-w-md">{limitation}</p>}
          </div>
        )}
      </div>

      {/* Synchronized RSI(14) Oscillator Pane (hidden visually when RSI toggle is off; still calculated!) */}
      {indVis.rsi && !compact && (
        <div className="border-t border-[#1e2533] relative">
          <div className="pointer-events-none absolute top-1.5 left-3 z-10 text-[10px] font-mono text-[#8b95a7] tabular-nums">
            RSI (14){' '}
            {analysis?.rsi14 !== null && analysis?.rsi14 !== undefined ? (
              <span
                className={
                  analysis.rsi14 >= 70
                    ? 'text-red-400'
                    : analysis.rsi14 <= 30
                      ? 'text-emerald-400'
                      : 'text-sky-400'
                }
              >
                {analysis.rsi14.toFixed(1)}
              </span>
            ) : (
              '—'
            )}
          </div>
          <div ref={rsiChartElRef} className="w-full h-[110px]" />
        </div>
      )}

      {/* Legend strip when any SMC/structure overlay is visible */}
      {(indVis.fvg || indVis.ifvg || indVis.bullishOb || indVis.bearishOb || indVis.bsl || indVis.ssl || indVis.bos || indVis.choch) && !compact && analysis && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-3 py-1.5 border-t border-[#1e2533] bg-[#0e1118] text-[11px] text-[#8b95a7] font-mono">
          {(indVis.fvg || indVis.bullishOb) && (
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 bg-emerald-500/20 border border-emerald-500/50 rounded-[2px]" />
              Bull FVG/OB ({analysis.smc.activeBullishFvgs.length}/
              {analysis.smc.orderBlocks.filter((o) => o.direction === 'bullish').length})
            </span>
          )}
          {(indVis.fvg || indVis.bearishOb) && (
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 bg-red-500/20 border border-red-500/50 rounded-[2px]" />
              Bear FVG/OB ({analysis.smc.activeBearishFvgs.length}/
              {analysis.smc.orderBlocks.filter((o) => o.direction === 'bearish').length})
            </span>
          )}
          {indVis.ifvg && <span>IFVG ({analysis.smc.ifvgs.length})</span>}
          {indVis.bsl && (
            <span>
              BSL {analysis.smc.buySideLiquidity[0] ? formatPrice(analysis.smc.buySideLiquidity[0].price, symbol) : '—'}
            </span>
          )}
          {indVis.ssl && (
            <span>
              SSL {analysis.smc.sellSideLiquidity[0] ? formatPrice(analysis.smc.sellSideLiquidity[0].price, symbol) : '—'}
            </span>
          )}
          <span>
            EQ {formatPrice(analysis.smc.equilibrium, symbol)} ({analysis.smc.zone})
          </span>
        </div>
      )}
    </div>
  );
};
