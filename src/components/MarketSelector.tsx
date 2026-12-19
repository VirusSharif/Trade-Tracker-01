import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Lock, Search, Star, X } from 'lucide-react';
import { ASSET_CLASSES, TRACKED_MARKETS } from '../lib/markets';
import { formatInstrumentPrice, formatSignedPct } from '../lib/formatters';
import type { AssetClass, MarketSymbolMeta, Ticker24h } from '../types/trading';

interface MarketSelectorProps {
  activeSymbol: string;
  instruments: MarketSymbolMeta[];
  tickers: Ticker24h[];
  favorites: string[];
  onSelect: (symbol: string) => void;
  onToggleFavorite: (symbol: string) => void;
}

const PROVIDER_SHORT: Record<string, string> = {
  binance: 'Binance',
  twelvedata: 'Twelve Data',
  alphavantage: 'Alpha Vantage',
};

export const MarketSelector: React.FC<MarketSelectorProps> = ({
  activeSymbol,
  instruments,
  tickers,
  favorites,
  onSelect,
  onToggleFavorite,
}) => {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [classFilter, setClassFilter] = useState<'ALL' | AssetClass>('ALL');
  const rootRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const list = instruments.length > 0 ? instruments : TRACKED_MARKETS;

  const tickerMap = useMemo(() => {
    const map = new Map<string, Ticker24h>();
    for (const t of tickers) map.set(t.symbol, t);
    return map;
  }, [tickers]);

  const activeMeta = useMemo(
    () => list.find((m) => m.symbol === activeSymbol) || TRACKED_MARKETS.find((m) => m.symbol === activeSymbol),
    [list, activeSymbol]
  );

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKeyDown);
    const timer = window.setTimeout(() => inputRef.current?.focus(), 20);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKeyDown);
      window.clearTimeout(timer);
    };
  }, [open]);

  const grouped = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = list.filter((m) => {
      if (classFilter !== 'ALL' && m.assetClass !== classFilter) return false;
      if (!q) return true;
      return (
        m.symbol.toLowerCase().includes(q) ||
        m.displaySymbol.toLowerCase().includes(q) ||
        m.name.toLowerCase().includes(q) ||
        m.category.toLowerCase().includes(q) ||
        m.assetClass.toLowerCase().includes(q)
      );
    });

    const groups: { id: AssetClass; label: string; items: MarketSymbolMeta[] }[] = [];
    for (const ac of ASSET_CLASSES) {
      const items = filtered.filter((m) => m.assetClass === ac.id);
      if (items.length > 0) {
        groups.push({ id: ac.id, label: ac.id, items });
      }
    }
    return groups;
  }, [list, query, classFilter]);

  const totalMatches = grouped.reduce((acc, g) => acc + g.items.length, 0);

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label="Select trading market"
        className="inline-flex items-center gap-2 rounded-md bg-[#141923] border border-[#2a3448] px-2.5 py-1.5 text-xs font-mono font-semibold text-[#e6eaf2] hover:border-emerald-500/60 transition whitespace-nowrap"
      >
        <span>{activeMeta?.displaySymbol || activeSymbol}</span>
        <span className="hidden sm:inline text-[10px] font-sans font-normal text-[#8b95a7]">
          {activeMeta?.assetClass || 'CRYPTO'}
        </span>
        <ChevronDown className="w-3.5 h-3.5 text-[#8b95a7]" />
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Market selector"
          className="fixed sm:absolute left-3 right-3 sm:left-0 sm:right-auto top-14 sm:top-10 z-50 sm:w-[430px] rounded-xl border border-[#2a3448] bg-[#0e1118] shadow-2xl overflow-hidden flex flex-col max-h-[75vh]"
        >
          {/* Search Header */}
          <div className="p-3 border-b border-[#1e2533] space-y-2.5 bg-[#0a0d14]">
            <div className="flex items-center gap-2">
              <div className="relative flex-1">
                <Search className="w-3.5 h-3.5 text-[#8b95a7] absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  ref={inputRef}
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search Forex, Crypto, Stocks…"
                  className="w-full rounded-lg bg-[#080a0f] border border-[#1e2533] pl-8 pr-7 py-1.5 text-xs text-[#e6eaf2] placeholder:text-[#64748b] focus:outline-none focus:border-emerald-500/60"
                />
                {query && (
                  <button
                    type="button"
                    onClick={() => setQuery('')}
                    aria-label="Clear search"
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-[#64748b] hover:text-[#e6eaf2]"
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="p-1.5 rounded-md text-[#8b95a7] hover:text-white hover:bg-[#141923] sm:hidden"
                aria-label="Close selector"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex items-center gap-1 overflow-x-auto">
              {(['ALL', 'CRYPTO', 'FOREX', 'STOCKS'] as const).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setClassFilter(tab)}
                  className={`px-2.5 py-1 text-[11px] font-medium rounded-md transition whitespace-nowrap ${
                    classFilter === tab
                      ? 'bg-[#1c2434] text-emerald-400'
                      : 'text-[#8b95a7] hover:text-[#e6eaf2] hover:bg-[#141923]'
                  }`}
                >
                  {tab === 'ALL' ? 'All Markets' : tab}
                </button>
              ))}
            </div>
          </div>

          {/* Grouped Market List */}
          <div className="overflow-y-auto flex-1 divide-y divide-[#141923]">
            {totalMatches === 0 && (
              <div className="p-6 text-center text-xs text-[#8b95a7]">
                No instruments match &ldquo;{query}&rdquo;.
              </div>
            )}

            {grouped.map((group) => (
              <div key={group.id}>
                <div className="sticky top-0 z-10 px-3 py-1.5 bg-[#0a0d14] border-b border-[#141923] flex items-center justify-between text-[10px] font-mono tracking-wider text-[#8b95a7]">
                  <span>{group.label}</span>
                  <span>{group.items.length}</span>
                </div>
                <div className="divide-y divide-[#121722]">
                  {group.items.map((item) => {
                    const isSelected = item.symbol === activeSymbol;
                    const isFav = favorites.includes(item.symbol);
                    const ticker = tickerMap.get(item.symbol);
                    const isAvailable = item.available !== false;
                    const providerLabel = item.activeProvider
                      ? PROVIDER_SHORT[item.activeProvider] || item.activeProvider
                      : item.supportedProviders.map((p) => PROVIDER_SHORT[p] || p).join(' / ');

                    return (
                      <button
                        key={item.symbol}
                        type="button"
                        onClick={() => {
                          onSelect(item.symbol);
                          setOpen(false);
                        }}
                        className={`w-full px-3 py-2.5 flex items-center justify-between gap-2 text-left transition ${
                          isSelected ? 'bg-[#161e2e]' : 'hover:bg-[#121722]'
                        }`}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            role="button"
                            tabIndex={0}
                            onClick={(e) => {
                              e.stopPropagation();
                              onToggleFavorite(item.symbol);
                            }}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.stopPropagation();
                                e.preventDefault();
                                onToggleFavorite(item.symbol);
                              }
                            }}
                            aria-label={`Favorite ${item.displaySymbol}`}
                            className="p-0.5 text-[#64748b] hover:text-amber-400 shrink-0"
                          >
                            <Star
                              className={`w-3.5 h-3.5 ${isFav ? 'fill-amber-400 text-amber-400' : ''}`}
                            />
                          </span>
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="text-xs font-mono font-semibold text-[#e6eaf2] truncate">
                                {item.displaySymbol}
                              </span>
                              {isSelected && <Check className="w-3 h-3 text-emerald-400 shrink-0" />}
                              {!isAvailable && (
                                <span
                                  title={item.availabilityReason || 'API key required'}
                                  className="inline-flex items-center gap-0.5 text-[10px] font-sans text-amber-300"
                                >
                                  <Lock className="w-2.5 h-2.5" />
                                  Key Req.
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] text-[#8b95a7] truncate">
                              {item.name} · {providerLabel}
                            </div>
                          </div>
                        </div>

                        <div className="text-right font-mono tabular-nums shrink-0">
                          {ticker ? (
                            <>
                              <div className="text-xs text-[#e6eaf2]">
                                {formatInstrumentPrice(ticker.price, item.symbol)}
                              </div>
                              <div
                                className={`text-[10px] ${
                                  ticker.priceChangePercent >= 0 ? 'text-emerald-400' : 'text-red-400'
                                }`}
                              >
                                {formatSignedPct(ticker.priceChangePercent)}
                              </div>
                            </>
                          ) : isAvailable ? (
                            <span className="text-[10px] text-[#8b95a7]">On demand</span>
                          ) : (
                            <span className="text-[10px] text-amber-300/90">Unconfigured</span>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>

          <div className="px-3 py-2 border-t border-[#1e2533] bg-[#0a0d14] text-[10px] text-[#8b95a7] flex items-center justify-between">
            <span>Only provider-confirmed instruments shown as live.</span>
            <span className="font-mono">{totalMatches} pairs</span>
          </div>
        </div>
      )}
    </div>
  );
};
