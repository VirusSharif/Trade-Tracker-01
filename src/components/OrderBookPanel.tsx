import React from 'react';
import { formatPrice, formatTimeInZone } from '../lib/formatters';
import type { OrderBookSnapshot } from '../types/trading';

interface Props {
  orderBook: OrderBookSnapshot | null;
  note: string | null;
  timeZone: string;
}

export const OrderBookPanel: React.FC<Props> = ({ orderBook, note, timeZone }) => {
  if (!orderBook) {
    return (
      <div className="rounded-xl border border-[#1e2533] bg-[#0e1118] p-4 flex flex-col justify-center text-xs text-[#8b95a7] min-h-[180px]">
        <div className="font-semibold text-[#e6eaf2] mb-1">Order Book Depth</div>
        <p>{note || 'Waiting for order book feed…'}</p>
      </div>
    );
  }

  const maxTotal = Math.max(
    orderBook.asks[orderBook.asks.length - 1]?.total || 1,
    orderBook.bids[orderBook.bids.length - 1]?.total || 1
  );

  return (
    <div className="rounded-xl border border-[#1e2533] bg-[#0e1118] overflow-hidden flex flex-col">
      <div className="px-3.5 py-2.5 border-b border-[#1e2533] flex items-center justify-between text-xs">
        <span className="font-semibold text-[#e6eaf2]">Order Book ({orderBook.symbol})</span>
        <span className="text-[11px] font-mono text-[#8b95a7]">
          Binance · {formatTimeInZone(orderBook.updatedAt, timeZone)}
        </span>
      </div>

      <div className="grid grid-cols-3 px-3.5 py-1.5 text-[10px] text-[#8b95a7] font-mono border-b border-[#141923]">
        <span>Price</span>
        <span className="text-right">Size</span>
        <span className="text-right">Total</span>
      </div>

      {/* Asks (reversed so lowest ask sits adjacent to spread) */}
      <div className="divide-y divide-[#0c0f15] font-mono tabular-nums text-[11px]">
        {orderBook.asks
          .slice()
          .reverse()
          .slice(-8)
          .map((level, i) => {
            const pct = Math.min(100, (level.total / maxTotal) * 100);
            return (
              <div key={`ask-${i}`} className="relative grid grid-cols-3 px-3.5 py-1">
                <div
                  className="absolute inset-y-0 right-0 bg-red-500/12 pointer-events-none"
                  style={{ width: `${pct}%` }}
                />
                <span className="relative text-red-400">{formatPrice(level.price, orderBook.symbol)}</span>
                <span className="relative text-right text-[#cbd5e1]">{level.quantity.toFixed(4)}</span>
                <span className="relative text-right text-[#8b95a7]">{level.total.toFixed(3)}</span>
              </div>
            );
          })}
      </div>

      {/* Spread */}
      <div className="px-3.5 py-1.5 bg-[#080a0f] border-y border-[#1e2533] flex items-center justify-between text-[11px] font-mono tabular-nums">
        <span className="text-[#8b95a7]">Spread</span>
        <span className="text-[#e6eaf2]">
          {formatPrice(orderBook.spread, orderBook.symbol)} ({orderBook.spreadPct.toFixed(4)}%)
        </span>
      </div>

      {/* Bids */}
      <div className="divide-y divide-[#0c0f15] font-mono tabular-nums text-[11px]">
        {orderBook.bids.slice(0, 8).map((level, i) => {
          const pct = Math.min(100, (level.total / maxTotal) * 100);
          return (
            <div key={`bid-${i}`} className="relative grid grid-cols-3 px-3.5 py-1">
              <div
                className="absolute inset-y-0 right-0 bg-emerald-500/12 pointer-events-none"
                style={{ width: `${pct}%` }}
              />
              <span className="relative text-emerald-400">{formatPrice(level.price, orderBook.symbol)}</span>
              <span className="relative text-right text-[#cbd5e1]">{level.quantity.toFixed(4)}</span>
              <span className="relative text-right text-[#8b95a7]">{level.total.toFixed(3)}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
};
