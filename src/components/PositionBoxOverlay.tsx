import React from 'react';
import type { IChartApi, ISeriesApi, Time } from 'lightweight-charts';
import type { Candle, SignalSetup } from '../types/trading';
import { formatInstrumentPrice } from '../lib/formatters';
import { formatLifecycleLabel } from '../lib/engines/signalLifecycleTracker';

export interface PositionBoxGeometry {
  symbol: string;
  action: 'BUY' | 'SELL';
  x1: number;
  x2: number;
  yEntry: number;
  ySl: number;
  yTp1: number;
  yTp2: number;
  yTp3: number;
  entryPrice: number;
  stopLoss: number;
  tp1: number;
  tp2: number;
  tp3: number;
  rr1: number;
  rr2: number;
  rr3: number;
  lifecycleLabel: string;
  tp1Hit: boolean;
  tp2Hit: boolean;
  tp3Hit: boolean;
  slHit: boolean;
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

export function computePositionBoxGeometry(params: {
  chart: IChartApi;
  series: ISeriesApi<'Candlestick'>;
  signal: SignalSetup | null | undefined;
  activeSymbol: string;
  candles: Candle[];
  chartWidth: number;
  chartHeight: number;
}): PositionBoxGeometry | null {
  const { chart, series, signal, activeSymbol, candles, chartWidth } = params;
  if (!isEligiblePositionSignal(signal, activeSymbol)) return null;
  if (candles.length === 0 || chartWidth <= 120) return null;

  const yEntry = series.priceToCoordinate(signal.entryPrice);
  const ySl = series.priceToCoordinate(signal.stopLoss);
  const yTp1 = series.priceToCoordinate(signal.tp1);
  const yTp2 = series.priceToCoordinate(signal.tp2);
  const yTp3 = series.priceToCoordinate(signal.tp3);

  if (yEntry === null || ySl === null || yTp1 === null || yTp2 === null || yTp3 === null) {
    return null;
  }

  const timeScale = chart.timeScale();
  const rightEdge = Math.max(80, chartWidth - 68);

  // Anchor box start near the signal creation candle (or last 16 bars if generated on latest bar)
  const sigSec = Math.floor(signal.generatedAt / 1000);
  let anchorTime = candles[Math.max(0, candles.length - 16)].time;
  for (let i = candles.length - 1; i >= 0; i--) {
    if (candles[i].time <= sigSec) {
      anchorTime = candles[Math.max(0, i - 6)].time;
      break;
    }
  }

  const xRaw = timeScale.timeToCoordinate(anchorTime as Time);
  let x1 = xRaw !== null ? Math.max(12, Math.min(xRaw, rightEdge - 110)) : Math.max(12, rightEdge - 220);
  const x2 = rightEdge;
  if (x2 - x1 < 90) {
    x1 = Math.max(12, x2 - 140);
  }

  const risk = Math.max(Math.abs(signal.entryPrice - signal.stopLoss), 1e-9);
  const rr1 = signal.rr1 ?? Number((Math.abs(signal.tp1 - signal.entryPrice) / risk).toFixed(2));
  const rr2 = signal.rr2 ?? Number((Math.abs(signal.tp2 - signal.entryPrice) / risk).toFixed(2));
  const rr3 = signal.rr3 ?? Number((Math.abs(signal.tp3 - signal.entryPrice) / risk).toFixed(2));

  return {
    symbol: activeSymbol,
    action: signal.action,
    x1,
    x2,
    yEntry,
    ySl,
    yTp1,
    yTp2,
    yTp3,
    entryPrice: signal.entryPrice,
    stopLoss: signal.stopLoss,
    tp1: signal.tp1,
    tp2: signal.tp2,
    tp3: signal.tp3,
    rr1,
    rr2,
    rr3,
    lifecycleLabel: formatLifecycleLabel(signal.lifecycle?.status),
    tp1Hit: Boolean(signal.lifecycle?.tp1Hit),
    tp2Hit: Boolean(signal.lifecycle?.tp2Hit),
    tp3Hit: Boolean(signal.lifecycle?.tp3Hit),
    slHit: Boolean(signal.lifecycle?.slHit),
  };
}

interface PositionBoxSvgProps {
  box: PositionBoxGeometry;
  chartHeight: number;
}

export const PositionBoxSvg: React.FC<PositionBoxSvgProps> = ({ box, chartHeight }) => {
  const width = Math.max(20, box.x2 - box.x1);
  const isLong = box.action === 'BUY';

  const profitTop = Math.min(box.yEntry, box.yTp3);
  const profitHeight = Math.max(2, Math.abs(box.yTp3 - box.yEntry));

  const riskTop = Math.min(box.yEntry, box.ySl);
  const riskHeight = Math.max(2, Math.abs(box.ySl - box.yEntry));

  const clampY = (y: number) => Math.max(12, Math.min(chartHeight - 10, y));
  const labelX = box.x1 + 8;

  const badgeColor = isLong ? '#10b981' : '#ef4444';
  const entryColor = '#38bdf8';

  return (
    <g>
      {/* Green Profit Zone (Entry -> TP3) */}
      <rect
        x={box.x1}
        y={profitTop}
        width={width}
        height={profitHeight}
        fill="rgba(16, 185, 129, 0.14)"
        stroke="rgba(34, 197, 94, 0.45)"
        strokeWidth={1}
      />

      {/* Red Risk Zone (Entry -> SL) */}
      <rect
        x={box.x1}
        y={riskTop}
        width={width}
        height={riskHeight}
        fill="rgba(239, 68, 68, 0.16)"
        stroke="rgba(239, 68, 68, 0.5)"
        strokeWidth={1}
      />

      {/* TP3 line (bright green) */}
      <line
        x1={box.x1}
        y1={box.yTp3}
        x2={box.x2}
        y2={box.yTp3}
        stroke="#4ade80"
        strokeWidth={1.6}
      />
      {/* TP2 line */}
      <line
        x1={box.x1}
        y1={box.yTp2}
        x2={box.x2}
        y2={box.yTp2}
        stroke="#10b981"
        strokeWidth={1.2}
        strokeDasharray="5 3"
      />
      {/* TP1 line */}
      <line
        x1={box.x1}
        y1={box.yTp1}
        x2={box.x2}
        y2={box.yTp1}
        stroke="#22c55e"
        strokeWidth={1.2}
        strokeDasharray="3 3"
      />

      {/* Entry line */}
      <line
        x1={box.x1}
        y1={box.yEntry}
        x2={box.x2}
        y2={box.yEntry}
        stroke={entryColor}
        strokeWidth={1.8}
      />
      <circle cx={box.x1} cy={box.yEntry} r={3.5} fill={entryColor} stroke="#0a0d14" strokeWidth={1.5} />

      {/* Stop Loss line */}
      <line
        x1={box.x1}
        y1={box.ySl}
        x2={box.x2}
        y2={box.ySl}
        stroke="#ef4444"
        strokeWidth={1.6}
      />

      {/* Compact inline labels inside the box */}
      {width >= 115 && (
        <>
          <text
            x={labelX}
            y={clampY(box.yTp3 + (isLong ? 12 : -5))}
            fill="#4ade80"
            fontSize={10}
            fontFamily="JetBrains Mono, monospace"
            fontWeight={600}
          >
            {`TP3 ${formatInstrumentPrice(box.tp3, box.symbol)} (1:${box.rr3})${box.tp3Hit ? ' ✓' : ''}`}
          </text>
          {Math.abs(box.yTp2 - box.yTp3) > 15 && Math.abs(box.yTp2 - box.yEntry) > 14 && (
            <text
              x={labelX}
              y={clampY(box.yTp2 + (isLong ? 11 : -4))}
              fill="#10b981"
              fontSize={9.5}
              fontFamily="JetBrains Mono, monospace"
            >
              {`TP2 ${formatInstrumentPrice(box.tp2, box.symbol)} (1:${box.rr2})${box.tp2Hit ? ' ✓' : ''}`}
            </text>
          )}
          {Math.abs(box.yTp1 - box.yTp2) > 14 && Math.abs(box.yTp1 - box.yEntry) > 14 && (
            <text
              x={labelX}
              y={clampY(box.yTp1 + (isLong ? 11 : -4))}
              fill="#22c55e"
              fontSize={9.5}
              fontFamily="JetBrains Mono, monospace"
            >
              {`TP1 ${formatInstrumentPrice(box.tp1, box.symbol)} (1:${box.rr1})${box.tp1Hit ? ' ✓' : ''}`}
            </text>
          )}
          <text
            x={labelX}
            y={clampY(box.ySl + (isLong ? -5 : 12))}
            fill="#f87171"
            fontSize={10}
            fontFamily="JetBrains Mono, monospace"
            fontWeight={600}
          >
            {`SL ${formatInstrumentPrice(box.stopLoss, box.symbol)}${box.slHit ? ' ✕' : ''}`}
          </text>
        </>
      )}

      {/* Entry direction tag + lifecycle status */}
      <g transform={`translate(${box.x1 + 8}, ${clampY(box.yEntry - 10)})`}>
        <rect
          x={0}
          y={-9}
          width={Math.min(Math.max(120, (box.lifecycleLabel.length + 12) * 5.8), Math.max(80, width - 16))}
          height={15}
          rx={3}
          fill="#0a0d14"
          fillOpacity={0.92}
          stroke={badgeColor}
          strokeWidth={0.9}
        />
        <text
          x={6}
          y={2}
          fill={badgeColor}
          fontSize={9.5}
          fontFamily="JetBrains Mono, monospace"
          fontWeight={700}
        >
          {`${isLong ? 'LONG' : 'SHORT'} · ${box.lifecycleLabel}`}
        </text>
      </g>
    </g>
  );
};
