import React from 'react';
import { Eye, EyeOff, RotateCcw, ShieldCheck, X } from 'lucide-react';
import type {
  IndicatorVisibility,
  IndicatorVisibilityKey,
  PositionBoxVisibility,
  PositionBoxVisibilityKey,
} from '../types/visibility';

interface IndicatorVisibilityPanelProps {
  open: boolean;
  onClose: () => void;
  indicatorVisibility: IndicatorVisibility;
  positionVisibility: PositionBoxVisibility;
  visibleCount: number;
  totalCount: number;
  onToggleIndicator: (key: IndicatorVisibilityKey) => void;
  onShowAll: () => void;
  onHideAll: () => void;
  onResetDefault: () => void;
  onTogglePositionControl: (key: PositionBoxVisibilityKey) => void;
}

const INDICATOR_GROUPS: Array<{
  title: string;
  items: Array<{ key: IndicatorVisibilityKey; label: string; color: string }>;
}> = [
  {
    title: 'Moving Averages & Oscillators',
    items: [
      { key: 'ema20', label: 'EMA 20', color: '#38bdf8' },
      { key: 'ema50', label: 'EMA 50', color: '#f59e0b' },
      { key: 'ema200', label: 'EMA 200', color: '#a78bfa' },
      { key: 'rsi', label: 'RSI (14)', color: '#38bdf8' },
      { key: 'volume', label: 'Volume', color: '#64748b' },
    ],
  },
  {
    title: 'Smart Money Zones',
    items: [
      { key: 'fvg', label: 'Fair Value Gap (FVG)', color: '#10b981' },
      { key: 'ifvg', label: 'Inverted FVG (IFVG)', color: '#f59e0b' },
      { key: 'bullishOb', label: 'Bullish Order Blocks', color: '#22c55e' },
      { key: 'bearishOb', label: 'Bearish Order Blocks', color: '#ef4444' },
    ],
  },
  {
    title: 'Liquidity, Levels & Structure',
    items: [
      { key: 'bsl', label: 'Buy-side Liquidity (BSL)', color: '#f59e0b' },
      { key: 'ssl', label: 'Sell-side Liquidity (SSL)', color: '#38bdf8' },
      { key: 'supports', label: 'Support Levels', color: '#10b981' },
      { key: 'resistances', label: 'Resistance Levels', color: '#ef4444' },
      { key: 'trendLines', label: 'Trend Lines', color: '#34d399' },
      { key: 'bos', label: 'BOS (Break of Structure)', color: '#38bdf8' },
      { key: 'choch', label: 'CHoCH (Change of Character)', color: '#e879f9' },
    ],
  },
];

const POSITION_ITEMS: Array<{ key: PositionBoxVisibilityKey; label: string; color: string }> = [
  { key: 'showLongBox', label: 'AI Long Position Box', color: '#10b981' },
  { key: 'showShortBox', label: 'AI Short Position Box', color: '#ef4444' },
  { key: 'showEntryLine', label: 'Entry Line', color: '#38bdf8' },
  { key: 'showSlLine', label: 'Stop Loss Line', color: '#ef4444' },
  { key: 'showTp1Line', label: 'TP1 Line', color: '#22c55e' },
  { key: 'showTp2Line', label: 'TP2 Line', color: '#10b981' },
  { key: 'showTp3Line', label: 'TP3 Line', color: '#4ade80' },
];

const ToggleRow: React.FC<{
  label: string;
  color: string;
  checked: boolean;
  onToggle: () => void;
}> = ({ label, color, checked, onToggle }) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    onClick={onToggle}
    className={`w-full flex items-center justify-between gap-3 px-2.5 py-2 rounded-lg text-xs transition ${
      checked ? 'bg-[#141b28] text-[#e6eaf2]' : 'text-[#8b95a7] hover:bg-[#121722]'
    }`}
  >
    <span className="flex items-center gap-2 min-w-0">
      <span
        className="w-2.5 h-2.5 rounded-[3px] shrink-0 transition-opacity"
        style={{ backgroundColor: color, opacity: checked ? 1 : 0.3 }}
      />
      <span className="truncate">{label}</span>
    </span>
    <span
      className={`w-8 h-4.5 rounded-full relative transition-colors shrink-0 ${
        checked ? 'bg-emerald-600' : 'bg-[#263042]'
      }`}
    >
      <span
        className={`absolute top-0.5 w-3.5 h-3.5 rounded-full bg-white transition-transform ${
          checked ? 'left-4' : 'left-0.5'
        }`}
      />
    </span>
  </button>
);

export const IndicatorVisibilityPanel: React.FC<IndicatorVisibilityPanelProps> = ({
  open,
  onClose,
  indicatorVisibility,
  positionVisibility,
  visibleCount,
  totalCount,
  onToggleIndicator,
  onShowAll,
  onHideAll,
  onResetDefault,
  onTogglePositionControl,
}) => {
  if (!open) return null;

  return (
    <>
      {/* Backdrop for mobile sheet & click-outside dismiss */}
      <div
        className="fixed inset-0 z-40 bg-black/50 sm:bg-transparent"
        onClick={onClose}
        aria-hidden="true"
      />

      <div
        role="dialog"
        aria-label="Indicator Visibility Settings"
        className="fixed inset-x-3 bottom-3 max-h-[80vh] sm:inset-auto sm:right-0 sm:top-9 sm:w-80 sm:max-h-[520px] z-50 rounded-xl border border-[#2a3448] bg-[#0e1118] shadow-2xl flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div className="px-3.5 py-2.5 border-b border-[#1e2533] flex items-center justify-between gap-2 bg-[#0b0e14]">
          <div className="min-w-0">
            <div className="text-xs font-semibold text-[#e6eaf2]">Indicator Visibility</div>
            <div className="text-[10px] font-mono text-[#8b95a7] tabular-nums">
              {visibleCount}/{totalCount} visible · AI always active
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close indicator settings"
            className="p-1 rounded-md text-[#8b95a7] hover:text-white hover:bg-[#141923] transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Main Quick Actions */}
        <div className="px-3 py-2.5 border-b border-[#1e2533] grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={onShowAll}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1.5 text-[11px] font-semibold text-emerald-300 hover:bg-emerald-500/20 transition whitespace-nowrap"
          >
            <Eye className="w-3.5 h-3.5" />
            SHOW ALL
          </button>
          <button
            type="button"
            onClick={onHideAll}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#2a3448] bg-[#141923] px-2.5 py-1.5 text-[11px] font-semibold text-[#cbd5e1] hover:bg-[#1c2434] transition whitespace-nowrap"
          >
            <EyeOff className="w-3.5 h-3.5" />
            HIDE ALL
          </button>
        </div>

        {/* Scrollable Individual Switches */}
        <div className="flex-1 overflow-y-auto p-3 space-y-4">
          {INDICATOR_GROUPS.map((group) => (
            <div key={group.title} className="space-y-1">
              <div className="px-1 text-[10px] font-semibold uppercase tracking-wider text-[#8b95a7]">
                {group.title}
              </div>
              <div className="space-y-0.5">
                {group.items.map((item) => (
                  <ToggleRow
                    key={item.key}
                    label={item.label}
                    color={item.color}
                    checked={indicatorVisibility[item.key]}
                    onToggle={() => onToggleIndicator(item.key)}
                  />
                ))}
              </div>
            </div>
          ))}

          {/* Protected Independent AI Position Box Controls */}
          <div className="space-y-1 pt-3 border-t border-[#1e2533]">
            <div className="px-1 flex items-center justify-between gap-2">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-sky-300 inline-flex items-center gap-1">
                <ShieldCheck className="w-3 h-3" />
                AI Position Box (Independent)
              </span>
            </div>
            <p className="px-1 text-[10px] text-[#8b95a7] leading-snug pb-1">
              Protected from Hide All Indicators. Controls trade overlays without deleting signals.
            </p>
            <div className="space-y-0.5">
              {POSITION_ITEMS.map((item) => (
                <ToggleRow
                  key={item.key}
                  label={item.label}
                  color={item.color}
                  checked={positionVisibility[item.key]}
                  onToggle={() => onTogglePositionControl(item.key)}
                />
              ))}
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-3 py-2 border-t border-[#1e2533] bg-[#0b0e14] flex items-center justify-between gap-2">
          <span className="text-[10px] text-[#8b95a7] truncate">
            Calculations continue while hidden
          </span>
          <button
            type="button"
            onClick={onResetDefault}
            className="inline-flex items-center gap-1 rounded-md border border-[#2a3448] px-2 py-1 text-[10px] font-medium text-[#cbd5e1] hover:bg-[#141923] transition shrink-0"
          >
            <RotateCcw className="w-3 h-3" />
            Reset to Default
          </button>
        </div>
      </div>
    </>
  );
};
