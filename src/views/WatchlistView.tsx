import React, { useMemo, useState } from 'react';
import { ArrowDownRight, ArrowUpRight, Lock, Search, Star } from 'lucide-react';
import { TRACKED_MARKETS } from '../lib/markets';
import {
  formatCompactVolume,
  formatInstrumentPrice,
  formatSignedPct,
} from '../lib/formatters';
import type { AssetClass, MarketSymbolMeta, Ticker24h } from '../types/trading';

interface WatchlistViewProps {
  instruments: MarketSymbolMeta[];
  tickers: Ticker24h[];
  tickersLoading: boolean;
  tickersError: string | null;
  favorites: string[];
  activeSymbol: string;
  onToggleFavorite: (symbol: string) => void;
  onOpenChart: (symbol: string) => void;
}

const FILTER_TABS: { id: 'ALL' | 'FAVORITES' | AssetClass; label: string }[] = [
  { id: 'ALL', label: 'All Markets' },
  { id: 'FAVORITES', label: 'Favorites' },
  { id: 'CRYPTO', label: 'Crypto' },
  { id: 'FOREX', label: 'Forex' },
  { id: 'STOCKS', label: 'Stocks' },
];

const PROVIDER_NAME: Record<string, string> = {
  binance: 'Binance',
  twelvedata: 'Twelve Data',
  alphavantage: 'Alpha Vantage',
};

export const WatchlistView: React.FC<WatchlistViewProps> = ({
  instruments,
  tickers,
  tickersLoading,
  tickersError,
  favorites,
  activeSymbol,
  onToggleFavorite,
  onOpenChart,
}) => {
  const [search, setSearch] = useState('');
  const [filterTab, setFilterTab] = useState<'ALL' | 'FAVORITES' | AssetClass>('ALL');
  const [sortBy, setSortBy] = useState<'default' | 'volume' | 'change' | 'price'>('volume');

  const tickerMap = useMemo(() => {
    const map = new Map<string, Ticker24h>();
    for (const t of tickers) map.set(t.symbol, t);
    return map;
  }, [tickers]);

  const list = instruments.length > 0 ? instruments : TRACKED_MARKETS;

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const filtered = list.filter((m) => {
      if (filterTab === 'FAVORITES' && !favorites.includes(m.symbol)) return false;
      if (
        (filterTab === 'CRYPTO' || filterTab === 'FOREX' || filterTab === 'STOCKS') &&
        m.assetClass !== filterTab
      ) {
        return false;
      }
      if (!q) return true;
      return (
        m.symbol.toLowerCase().includes(q) ||
        m.displaySymbol.toLowerCase().includes(q) ||
        m.name.toLowerCase().includes(q) ||
        m.category.toLowerCase().includes(q)
      );
    });

    const mapped = filtered.map((meta) => ({
      meta,
      ticker: tickerMap.get(meta.symbol) || null,
    }));

    if (sortBy === 'default') return mapped;
    return [...mapped].sort((a, b) => {
      if (!a.ticker && !b.ticker) return 0;
      if (!a.ticker) return 1;
      if (!b.ticker) return -1;
      if (sortBy === 'change') return b.ticker.priceChangePercent - a.ticker.priceChangePercent;
      if (sortBy === 'price') return b.ticker.price - a.ticker.price;
      return b.ticker.quoteVolume - a.ticker.quoteVolume;
    });
  }, [list, tickerMap, search, filterTab, favorites, sortBy]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-[#e6eaf2]">Multi-Market Watchlist</h2>
          <p className="text-xs text-[#8b95a7] mt-0.5">
            Track Crypto, Forex, Metals, and US Equities. Live quotes appear only when a provider is configured.
          </p>
        </div>

        <div className="relative w-full sm:w-64">
          <Search className="w-3.5 h-3.5 text-[#8b95a7] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter markets…"
            className="w-full rounded-lg bg-[#0e1118] border border-[#1e2533] pl-8 pr-3 py-2 text-xs text-[#e6eaf2] placeholder:text-[#64748b] focus:outline-none focus:border-emerald-500/60"
          />
        </div>
      </div>

      {/* Asset class & sort bar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1 overflow-x-auto pb-1">
          {FILTER_TABS.map((tab) => (
            <button
              key={tab.id}
              onClick={() => setFilterTab(tab.id)}
              className={`px-3 py-1.5 text-xs rounded-lg transition whitespace-nowrap shrink-0 ${
                filterTab === tab.id
                  ? 'bg-[#1c2434] text-emerald-400 font-medium'
                  : 'bg-[#0e1118] text-[#8b95a7] hover:text-white border border-[#1e2533]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <select
          value={sortBy}
          onChange={(e) => setSortBy(e.target.value as 'default' | 'volume' | 'change' | 'price')}
          className="rounded-lg bg-[#0e1118] border border-[#1e2533] px-3 py-1.5 text-xs text-[#e6eaf2] focus:outline-none"
        >
          <option value="volume">Sort: 24h Volume</option>
          <option value="change">Sort: 24h Change</option>
          <option value="price">Sort: Price</option>
          <option value="default">Sort: Catalog Order</option>
        </select>
      </div>

      {tickersError && (
        <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 px-3.5 py-2 text-xs text-amber-300">
          {tickersError}
        </div>
      )}

      {/* Table */}
      <div className="rounded-xl border border-[#1e2533] bg-[#0e1118] overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-[#0a0d14] border-b border-[#1e2533] text-[#8b95a7]">
              <tr>
                <th className="w-10 px-3 py-3" />
                <th className="text-left px-3 py-3 font-medium">Market</th>
                <th className="text-left px-3 py-3 font-medium hidden md:table-cell">Provider</th>
                <th className="text-right px-3 py-3 font-medium">Price</th>
                <th className="text-right px-3 py-3 font-medium">24h Change</th>
                <th className="text-right px-3 py-3 font-medium hidden sm:table-cell">High / Low</th>
                <th className="text-right px-3 py-3 font-medium hidden lg:table-cell">Volume</th>
                <th className="text-left px-3 py-3 font-medium hidden sm:table-cell">Status</th>
                <th className="text-right px-4 py-3 font-medium">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#141923]">
              {tickersLoading && tickers.length === 0 && (
                <tr>
                  <td colSpan={9} className="px-4 py-8 text-center text-[#8b95a7]">
                    Loading live market feed…
                  </td>
                </tr>
              )}
              {rows.length === 0 && (
                <tr>
                  <td colSpan={9} className="px-4 py-8 text-center text-[#8b95a7]">
                    No markets match your filter.
                  </td>
                </tr>
              )}
              {rows.map(({ meta, ticker }) => {
                const fav = favorites.includes(meta.symbol);
                const pos = (ticker?.priceChangePercent ?? 0) >= 0;
                const isAvailable = meta.available !== false;
                const providerText = ticker
                  ? PROVIDER_NAME[ticker.provider] || ticker.provider
                  : meta.activeProvider
                    ? PROVIDER_NAME[meta.activeProvider] || meta.activeProvider
                    : meta.supportedProviders.map((p) => PROVIDER_NAME[p] || p).join(' / ');

                return (
                  <tr
                    key={meta.symbol}
                    onClick={() => onOpenChart(meta.symbol)}
                    className={`cursor-pointer transition ${
                      meta.symbol === activeSymbol ? 'bg-[#161e2e]' : 'hover:bg-[#121722]'
                    }`}
                  >
                    <td className="px-3 py-3">
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          onToggleFavorite(meta.symbol);
                        }}
                        aria-label={`Favorite ${meta.displaySymbol}`}
                        className="text-[#64748b] hover:text-amber-400 transition"
                      >
                        <Star className={`w-4 h-4 ${fav ? 'fill-amber-400 text-amber-400' : ''}`} />
                      </button>
                    </td>
                    <td className="px-3 py-3 whitespace-nowrap">
                      <div className="font-mono font-semibold text-[#e6eaf2] flex items-center gap-1.5">
                        <span>{meta.displaySymbol}</span>
                        <span className="text-[10px] font-sans font-normal text-[#64748b]">
                          {meta.assetClass}
                        </span>
                      </div>
                      <div className="text-[11px] text-[#8b95a7]">
                        {meta.name} · {meta.category}
                      </div>
                    </td>
                    <td className="px-3 py-3 text-[#8b95a7] hidden md:table-cell whitespace-nowrap">
                      {providerText}
                    </td>
                    <td className="px-3 py-3 text-right font-mono tabular-nums font-medium text-[#e6eaf2]">
                      {ticker ? formatInstrumentPrice(ticker.price, meta.symbol) : '—'}
                    </td>
                    <td
                      className={`px-3 py-3 text-right font-mono tabular-nums ${
                        !ticker ? 'text-[#64748b]' : pos ? 'text-emerald-400' : 'text-red-400'
                      }`}
                    >
                      {ticker ? (
                        <span className="inline-flex items-center justify-end gap-0.5">
                          {pos ? <ArrowUpRight className="w-3 h-3" /> : <ArrowDownRight className="w-3 h-3" />}
                          {formatSignedPct(ticker.priceChangePercent)}
                        </span>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td className="px-3 py-3 text-right font-mono tabular-nums text-[#cbd5e1] hidden sm:table-cell whitespace-nowrap">
                      {ticker && ticker.highPrice > 0
                        ? `${formatInstrumentPrice(ticker.highPrice, meta.symbol)} / ${formatInstrumentPrice(ticker.lowPrice, meta.symbol)}`
                        : '—'}
                    </td>
                    <td className="px-3 py-3 text-right font-mono tabular-nums text-[#cbd5e1] hidden lg:table-cell">
                      {ticker && ticker.quoteVolume > 0 ? formatCompactVolume(ticker.quoteVolume) : '—'}
                    </td>
                    <td className="px-3 py-3 font-mono hidden sm:table-cell whitespace-nowrap">
                      {ticker ? (
                        <span
                          className={
                            ticker.dataStatus === 'LIVE'
                              ? 'text-emerald-400'
                              : ticker.dataStatus === 'DELAYED'
                                ? 'text-amber-300'
                                : ticker.dataStatus === 'STALE'
                                  ? 'text-orange-400'
                                  : ticker.dataStatus === 'DISCONNECTED'
                                    ? 'text-red-400'
                                    : 'text-sky-300'
                          }
                        >
                          {ticker.dataStatus}
                        </span>
                      ) : isAvailable ? (
                        <span className="text-[#8b95a7]">ON DEMAND</span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-amber-300" title={meta.availabilityReason}>
                          <Lock className="w-3 h-3" />
                          KEY REQ.
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          onOpenChart(meta.symbol);
                        }}
                        className="px-2.5 py-1 rounded-md bg-[#141923] border border-[#2a3448] text-[#e6eaf2] hover:border-emerald-500/50 transition whitespace-nowrap"
                      >
                        Chart
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
