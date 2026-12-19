import React, { useMemo, useState } from 'react';
import { Check, Plus, Trash2, X } from 'lucide-react';
import { TIMEFRAMES, TRACKED_MARKETS } from '../lib/markets';
import { formatDateTime, formatPrice, formatSignedUsd, formatTimeframeLabel } from '../lib/formatters';
import type { JournalEntryRecord, Timeframe } from '../types/trading';

interface JournalViewProps {
  entries: JournalEntryRecord[];
  loading: boolean;
  defaultSymbol: string;
  defaultTimeframe: Timeframe;
  isSignedIn: boolean;
  onSignIn: () => Promise<void>;
  onAddEntry: (input: {
    symbol: string;
    direction: 'LONG' | 'SHORT';
    timeframe: Timeframe;
    entryPrice: number;
    stopLoss: number;
    takeProfit: number;
    quantity: number;
    strategy: string;
    notes: string;
  }) => Promise<void>;
  onCloseEntry: (entry: JournalEntryRecord, exitPrice: number, notes?: string) => Promise<void>;
  onDeleteEntry: (id: string) => Promise<void>;
}

export const JournalView: React.FC<JournalViewProps> = ({
  entries,
  loading,
  defaultSymbol,
  defaultTimeframe,
  isSignedIn,
  onSignIn,
  onAddEntry,
  onCloseEntry,
  onDeleteEntry,
}) => {
  const [showForm, setShowForm] = useState(false);
  const [symbol, setSymbol] = useState(defaultSymbol);
  const [direction, setDirection] = useState<'LONG' | 'SHORT'>('LONG');
  const [timeframe, setTimeframe] = useState<Timeframe>(defaultTimeframe);
  const [entryPrice, setEntryPrice] = useState('');
  const [stopLoss, setStopLoss] = useState('');
  const [takeProfit, setTakeProfit] = useState('');
  const [quantity, setQuantity] = useState('');
  const [strategy, setStrategy] = useState('SMC BOS Retest');
  const [notes, setNotes] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const [closingId, setClosingId] = useState<string | null>(null);
  const [exitInput, setExitInput] = useState('');

  const metrics = useMemo(() => {
    const closed = entries.filter((e) => e.status === 'CLOSED');
    const open = entries.filter((e) => e.status === 'OPEN');
    const wins = closed.filter((e) => e.pnl > 0);
    const totalPnl = closed.reduce((acc, e) => acc + e.pnl, 0);
    const winRate = closed.length > 0 ? (wins.length / closed.length) * 100 : null;
    return { openCount: open.length, closedCount: closed.length, totalPnl, winRate };
  }, [entries]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const ep = Number(entryPrice);
    const sl = Number(stopLoss) || 0;
    const tp = Number(takeProfit) || 0;
    const qty = Number(quantity);

    if (!Number.isFinite(ep) || ep <= 0) {
      setFormError('Enter a valid positive entry price.');
      return;
    }
    if (!Number.isFinite(qty) || qty <= 0) {
      setFormError('Enter a valid positive position quantity.');
      return;
    }
    if (sl < 0 || tp < 0) {
      setFormError('Stop loss and take profit cannot be negative.');
      return;
    }

    setSubmitting(true);
    try {
      await onAddEntry({ symbol, direction, timeframe, entryPrice: ep, stopLoss: sl, takeProfit: tp, quantity: qty, strategy, notes });
      setEntryPrice('');
      setStopLoss('');
      setTakeProfit('');
      setQuantity('');
      setNotes('');
      setShowForm(false);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to save journal entry.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmClose = async (entry: JournalEntryRecord) => {
    const exitNum = Number(exitInput);
    if (!Number.isFinite(exitNum) || exitNum <= 0) return;
    await onCloseEntry(entry, exitNum);
    setClosingId(null);
    setExitInput('');
  };

  if (!isSignedIn) {
    return (
      <div className="rounded-xl border border-[#1e2533] bg-[#0e1118] p-10 text-center space-y-4">
        <h2 className="text-base font-semibold text-[#e6eaf2]">Private Cloud Trade Journal</h2>
        <p className="text-sm text-[#8b95a7] max-w-md mx-auto">
          Sign in with Google to record entries, stop-loss and take-profit plans, exit prices, and
          realized P&L securely synced to Cloud Firestore.
        </p>
        <button
          onClick={() => void onSignIn()}
          className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-5 py-2.5 text-sm font-medium text-white hover:bg-emerald-500 transition"
        >
          Sign In with Google
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-[#e6eaf2]">Trade Journal</h2>
          <p className="text-xs text-[#8b95a7] mt-0.5">
            Track real executions, manage risk plans, and review verified realized P&L.
          </p>
        </div>

        <button
          onClick={() => setShowForm((v) => !v)}
          className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-medium text-white hover:bg-emerald-500 transition whitespace-nowrap"
        >
          {showForm ? <X className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
          {showForm ? 'Cancel' : 'Log Trade'}
        </button>
      </div>

      {/* KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-xl border border-[#1e2533] bg-[#0e1118] p-4">
          <div className="text-xs text-[#8b95a7]">Open Positions</div>
          <div className="mt-1 text-2xl font-mono font-semibold tabular-nums text-[#e6eaf2]">
            {metrics.openCount}
          </div>
        </div>
        <div className="rounded-xl border border-[#1e2533] bg-[#0e1118] p-4">
          <div className="text-xs text-[#8b95a7]">Closed Trades</div>
          <div className="mt-1 text-2xl font-mono font-semibold tabular-nums text-[#e6eaf2]">
            {metrics.closedCount}
          </div>
        </div>
        <div className="rounded-xl border border-[#1e2533] bg-[#0e1118] p-4">
          <div className="text-xs text-[#8b95a7]">Realized P&L</div>
          <div
            className={`mt-1 text-2xl font-mono font-semibold tabular-nums ${
              metrics.totalPnl > 0
                ? 'text-emerald-400'
                : metrics.totalPnl < 0
                  ? 'text-red-400'
                  : 'text-[#e6eaf2]'
            }`}
          >
            {formatSignedUsd(metrics.totalPnl)}
          </div>
        </div>
        <div className="rounded-xl border border-[#1e2533] bg-[#0e1118] p-4">
          <div className="text-xs text-[#8b95a7]">Journal Win Rate</div>
          <div className="mt-1 text-2xl font-mono font-semibold tabular-nums text-[#e6eaf2]">
            {metrics.winRate !== null ? `${metrics.winRate.toFixed(1)}%` : '—'}
          </div>
        </div>
      </div>

      {/* New entry form */}
      {showForm && (
        <form
          onSubmit={(e) => void handleSubmit(e)}
          className="rounded-xl border border-[#1e2533] bg-[#0e1118] p-5 space-y-4"
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            <label className="space-y-1">
              <span className="text-[#8b95a7]">Symbol</span>
              <select
                value={symbol}
                onChange={(e) => setSymbol(e.target.value)}
                className="w-full rounded-lg bg-[#080a0f] border border-[#1e2533] px-3 py-2 text-[#e6eaf2]"
              >
                {TRACKED_MARKETS.map((m) => (
                  <option key={m.symbol} value={m.symbol}>
                    {m.symbol}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-[#8b95a7]">Direction</span>
              <select
                value={direction}
                onChange={(e) => setDirection(e.target.value as 'LONG' | 'SHORT')}
                className="w-full rounded-lg bg-[#080a0f] border border-[#1e2533] px-3 py-2 text-[#e6eaf2]"
              >
                <option value="LONG">LONG</option>
                <option value="SHORT">SHORT</option>
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-[#8b95a7]">Timeframe</span>
              <select
                value={timeframe}
                onChange={(e) => setTimeframe(e.target.value as Timeframe)}
                className="w-full rounded-lg bg-[#080a0f] border border-[#1e2533] px-3 py-2 text-[#e6eaf2]"
              >
                {TIMEFRAMES.map((t) => (
                  <option key={t.value} value={t.value}>
                    {t.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-[#8b95a7]">Quantity</span>
              <input
                type="number"
                step="any"
                required
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
                placeholder="0.25"
                className="w-full rounded-lg bg-[#080a0f] border border-[#1e2533] px-3 py-2 text-[#e6eaf2] font-mono"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[#8b95a7]">Entry Price</span>
              <input
                type="number"
                step="any"
                required
                value={entryPrice}
                onChange={(e) => setEntryPrice(e.target.value)}
                placeholder="0.00"
                className="w-full rounded-lg bg-[#080a0f] border border-[#1e2533] px-3 py-2 text-[#e6eaf2] font-mono"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[#8b95a7]">Stop Loss</span>
              <input
                type="number"
                step="any"
                value={stopLoss}
                onChange={(e) => setStopLoss(e.target.value)}
                placeholder="0.00"
                className="w-full rounded-lg bg-[#080a0f] border border-[#1e2533] px-3 py-2 text-[#e6eaf2] font-mono"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[#8b95a7]">Take Profit</span>
              <input
                type="number"
                step="any"
                value={takeProfit}
                onChange={(e) => setTakeProfit(e.target.value)}
                placeholder="0.00"
                className="w-full rounded-lg bg-[#080a0f] border border-[#1e2533] px-3 py-2 text-[#e6eaf2] font-mono"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[#8b95a7]">Strategy</span>
              <input
                type="text"
                maxLength={60}
                value={strategy}
                onChange={(e) => setStrategy(e.target.value)}
                className="w-full rounded-lg bg-[#080a0f] border border-[#1e2533] px-3 py-2 text-[#e6eaf2]"
              />
            </label>
          </div>
          <label className="block space-y-1 text-xs">
            <span className="text-[#8b95a7]">Notes & Rationale</span>
            <textarea
              rows={2}
              maxLength={1200}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Document structure, confirmation, and risk management…"
              className="w-full rounded-lg bg-[#080a0f] border border-[#1e2533] px-3 py-2 text-[#e6eaf2]"
            />
          </label>
          {formError && <p className="text-xs text-red-400">{formError}</p>}
          <div className="flex justify-end">
            <button
              type="submit"
              disabled={submitting}
              className="rounded-lg bg-emerald-600 px-5 py-2 text-xs font-medium text-white hover:bg-emerald-500 disabled:opacity-50 transition"
            >
              {submitting ? 'Saving…' : 'Save Trade Entry'}
            </button>
          </div>
        </form>
      )}

      {/* Entries table */}
      <div className="rounded-xl border border-[#1e2533] bg-[#0e1118] overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-[#0a0d14] border-b border-[#1e2533] text-[#8b95a7]">
              <tr>
                <th className="text-left px-4 py-3 font-medium">Pair / TF</th>
                <th className="text-left px-3 py-3 font-medium">Side</th>
                <th className="text-left px-3 py-3 font-medium">Status</th>
                <th className="text-right px-3 py-3 font-medium">Entry</th>
                <th className="text-right px-3 py-3 font-medium">SL / TP</th>
                <th className="text-right px-3 py-3 font-medium">Qty</th>
                <th className="text-right px-3 py-3 font-medium">P&L</th>
                <th className="text-left px-3 py-3 font-medium hidden md:table-cell">Date</th>
                <th className="text-right px-4 py-3 font-medium">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#141923] font-mono tabular-nums">
              {loading && (
                <tr>
                  <td colSpan={9} className="px-4 py-8 text-center text-[#8b95a7] font-sans">
                    Loading journal entries…
                  </td>
                </tr>
              )}
              {!loading && entries.length === 0 && (
                <tr>
                  <td colSpan={9} className="px-4 py-8 text-center text-[#8b95a7] font-sans">
                    No trades logged yet. Click &ldquo;Log Trade&rdquo; to record your first setup.
                  </td>
                </tr>
              )}
              {entries.map((entry) => (
                <tr key={entry.id} className="hover:bg-[#121722]">
                  <td className="px-4 py-3 text-[#e6eaf2] whitespace-nowrap">
                    <div className="font-semibold">{entry.symbol}</div>
                    <div className="text-[11px] text-[#8b95a7] font-sans">
                      {formatTimeframeLabel(entry.timeframe)} · {entry.strategy || 'Discretionary'}
                    </div>
                  </td>
                  <td
                    className={`px-3 py-3 font-semibold ${
                      entry.direction === 'LONG' ? 'text-emerald-400' : 'text-red-400'
                    }`}
                  >
                    {entry.direction}
                  </td>
                  <td className="px-3 py-3 text-[#cbd5e1]">{entry.status}</td>
                  <td className="px-3 py-3 text-right text-[#e6eaf2]">${formatPrice(entry.entryPrice)}</td>
                  <td className="px-3 py-3 text-right text-[#8b95a7]">
                    {entry.stopLoss > 0 ? `$${formatPrice(entry.stopLoss)}` : '—'} /{' '}
                    {entry.takeProfit > 0 ? `$${formatPrice(entry.takeProfit)}` : '—'}
                  </td>
                  <td className="px-3 py-3 text-right text-[#cbd5e1]">{entry.quantity}</td>
                  <td
                    className={`px-3 py-3 text-right font-semibold ${
                      entry.status === 'CLOSED'
                        ? entry.pnl >= 0
                          ? 'text-emerald-400'
                          : 'text-red-400'
                        : 'text-[#64748b]'
                    }`}
                  >
                    {entry.status === 'CLOSED' ? formatSignedUsd(entry.pnl) : 'Open'}
                  </td>
                  <td className="px-3 py-3 text-[#8b95a7] whitespace-nowrap hidden md:table-cell">
                    {formatDateTime(entry.createdAtMs)}
                  </td>
                  <td className="px-4 py-3 text-right whitespace-nowrap">
                    {entry.status === 'OPEN' && closingId === entry.id ? (
                      <div className="inline-flex items-center gap-1">
                        <input
                          type="number"
                          step="any"
                          value={exitInput}
                          onChange={(e) => setExitInput(e.target.value)}
                          placeholder="Exit $"
                          className="w-20 rounded bg-[#080a0f] border border-[#2a3448] px-2 py-1 text-[11px] text-white"
                        />
                        <button
                          onClick={() => void handleConfirmClose(entry)}
                          className="p-1 text-emerald-400 hover:text-emerald-300"
                          title="Confirm close"
                        >
                          <Check className="w-3.5 h-3.5" />
                        </button>
                        <button
                          onClick={() => setClosingId(null)}
                          className="p-1 text-[#8b95a7] hover:text-white"
                          title="Cancel"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ) : (
                      <div className="inline-flex items-center gap-2">
                        {entry.status === 'OPEN' && (
                          <button
                            onClick={() => {
                              setClosingId(entry.id);
                              setExitInput(String(entry.takeProfit || entry.entryPrice));
                            }}
                            className="text-emerald-400 hover:text-emerald-300 font-sans text-[11px]"
                          >
                            Close
                          </button>
                        )}
                        <button
                          onClick={() => void onDeleteEntry(entry.id)}
                          className="p-1 text-[#64748b] hover:text-red-400 transition"
                          title="Delete entry"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
