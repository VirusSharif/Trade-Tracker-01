export interface IndicatorVisibility {
  ema20: boolean;
  ema50: boolean;
  ema200: boolean;
  rsi: boolean;
  volume: boolean;
  fvg: boolean;
  ifvg: boolean;
  bullishOb: boolean;
  bearishOb: boolean;
  bsl: boolean;
  ssl: boolean;
  supports: boolean;
  resistances: boolean;
  trendLines: boolean;
  bos: boolean;
  choch: boolean;
}

export type IndicatorVisibilityKey = keyof IndicatorVisibility;

export interface PositionBoxVisibility {
  showLongBox: boolean;
  showShortBox: boolean;
  showEntryLine: boolean;
  showSlLine: boolean;
  showTp1Line: boolean;
  showTp2Line: boolean;
  showTp3Line: boolean;
}

export type PositionBoxVisibilityKey = keyof PositionBoxVisibility;

export const INDICATOR_VISIBILITY_KEYS: readonly IndicatorVisibilityKey[] = [
  'ema20',
  'ema50',
  'ema200',
  'rsi',
  'volume',
  'fvg',
  'ifvg',
  'bullishOb',
  'bearishOb',
  'bsl',
  'ssl',
  'supports',
  'resistances',
  'trendLines',
  'bos',
  'choch',
];

export const DEFAULT_INDICATOR_VISIBILITY: IndicatorVisibility = {
  ema20: true,
  ema50: true,
  ema200: true,
  rsi: true,
  volume: true,
  fvg: true,
  ifvg: true,
  bullishOb: true,
  bearishOb: true,
  bsl: true,
  ssl: true,
  supports: true,
  resistances: true,
  trendLines: true,
  bos: true,
  choch: true,
};

export const ALL_HIDDEN_INDICATOR_VISIBILITY: IndicatorVisibility = {
  ema20: false,
  ema50: false,
  ema200: false,
  rsi: false,
  volume: false,
  fvg: false,
  ifvg: false,
  bullishOb: false,
  bearishOb: false,
  bsl: false,
  ssl: false,
  supports: false,
  resistances: false,
  trendLines: false,
  bos: false,
  choch: false,
};

export const DEFAULT_POSITION_BOX_VISIBILITY: PositionBoxVisibility = {
  showLongBox: true,
  showShortBox: true,
  showEntryLine: true,
  showSlLine: true,
  showTp1Line: true,
  showTp2Line: true,
  showTp3Line: true,
};

export function countVisibleIndicators(v: IndicatorVisibility): number {
  return INDICATOR_VISIBILITY_KEYS.reduce((acc, k) => acc + (v[k] ? 1 : 0), 0);
}

export function areAllIndicatorsHidden(v: IndicatorVisibility): boolean {
  return countVisibleIndicators(v) === 0;
}
