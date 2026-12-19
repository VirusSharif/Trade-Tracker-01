import React, { useState } from 'react';
import {
  Activity,
  CheckCircle2,
  Database,
  Globe2,
  KeyRound,
  Loader2,
  LogIn,
  LogOut,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { useFirebase } from '../contexts/FirebaseContext';
import { SUPPORTED_TIMEZONES, TIMEFRAMES, TRACKED_MARKETS } from '../lib/markets';
import { formatTimeInZone } from '../lib/formatters';
import { PWAInstallButton } from '../components/PWAInstallButton';
import type {
  ConnectionState,
  InstrumentVerificationResult,
  MarketSymbolMeta,
  ProviderId,
  ProviderPreference,
  ProviderStatusInfo,
  ProviderTestResult,
  Timeframe,
} from '../types/trading';

interface SettingsViewProps {
  connectionState: ConnectionState;
  source: string;
  lastUpdated: number | null;
  wsConnected: boolean;
  providers: ProviderStatusInfo[];
  instruments: MarketSymbolMeta[];
  providerPref: ProviderPreference;
  onProviderPrefChange: (pref: ProviderPreference) => void;
  timeZone: string;
  onTimeZoneChange: (tz: string) => void;
  onRefreshProviders: () => Promise<void>;
}

const PROVIDER_PREF_OPTIONS: { value: ProviderPreference; label: string; desc: string }[] = [
  { value: 'auto', label: 'Auto (Recommended)', desc: 'Binance for crypto, Twelve Data for FX/stocks, Alpha Vantage daily fallback.' },
  { value: 'binance', label: 'Binance Vision', desc: 'Public crypto market data, order book, and live WebSocket streams.' },
  { value: 'twelvedata', label: 'Twelve Data', desc: 'Forex, metals, US stocks, and supported crypto (requires server key).' },
  { value: 'alphavantage', label: 'Alpha Vantage', desc: 'Daily-only free-tier fallback (25 req/day limit; requires server key).' },
];

export const SettingsView: React.FC<SettingsViewProps> = ({
  connectionState,
  source,
  lastUpdated,
  wsConnected,
  providers,
  instruments,
  providerPref,
  onProviderPrefChange,
  timeZone,
  onTimeZoneChange,
  onRefreshProviders,
}) => {
  const { user, preferences, signIn, signOut, updatePreferences, authError } = useFirebase();
  const [testingProvider, setTestingProvider] = useState<ProviderId | null>(null);
  const [testResults, setTestResults] = useState<Partial<Record<ProviderId, ProviderTestResult>>>({});
  const [verifyingAll, setVerifyingAll] = useState(false);
  const [verifyResults, setVerifyResults] = useState<InstrumentVerificationResult[] | null>(null);
  const [verifyError, setVerifyError] = useState<string | null>(null);

  const handleVerifyMarkets = async () => {
    setVerifyingAll(true);
    setVerifyError(null);
    try {
      const res = await fetch('/api/market/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          timeframe: '1d',
          symbols: [
            'BTCUSDT', 'ETHUSDT',
            'EURUSD', 'GBPUSD', 'USDJPY', 'AUDUSD', 'USDCAD', 'XAUUSD',
            'AAPL', 'MSFT', 'NVDA', 'TSLA', 'AMZN', 'GOOGL', 'META',
          ],
        }),
      });
      const json = (await res.json()) as { results?: InstrumentVerificationResult[]; error?: string };
      if (!res.ok || !Array.isArray(json.results)) {
        throw new Error(json.error || `HTTP ${res.status}`);
      }
      setVerifyResults(json.results);
    } catch (err) {
      setVerifyError(err instanceof Error ? err.message : 'Verification failed.');
    } finally {
      setVerifyingAll(false);
      await onRefreshProviders();
    }
  };

  const handleTestProvider = async (providerId: ProviderId) => {
    setTestingProvider(providerId);
    try {
      const res = await fetch('/api/market/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider: providerId }),
      });
      const json = (await res.json()) as ProviderTestResult;
      setTestResults((prev) => ({ ...prev, [providerId]: json }));
    } catch (err) {
      setTestResults((prev) => ({
        ...prev,
        [providerId]: {
          provider: providerId,
          ok: false,
          latencyMs: 0,
          message: err instanceof Error ? err.message : 'Unable to reach provider test endpoint.',
          testedAt: Date.now(),
        },
      }));
    } finally {
      setTestingProvider(null);
      await onRefreshProviders();
    }
  };

  const displayInstruments = instruments.length > 0 ? instruments : TRACKED_MARKETS;
  const classSummary = (['CRYPTO', 'FOREX', 'STOCKS'] as const).map((ac) => {
    const items = displayInstruments.filter((m) => m.assetClass === ac);
    const availableCount = items.filter((m) => m.available !== false).length;
    return { assetClass: ac, total: items.length, available: availableCount };
  });

  return (
    <div className="space-y-5 max-w-5xl">
      <div>
        <h2 className="text-base font-semibold text-[#e6eaf2]">Settings & Market Data Configuration</h2>
        <p className="text-xs text-[#8b95a7] mt-0.5">
          Manage your account, multi-market data providers, API usage, display timezone, and PWA settings.
        </p>
      </div>

      {/* Market Data Configuration */}
      <div className="rounded-xl border border-[#1e2533] bg-[#0e1118] p-5 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 text-sm font-semibold text-[#e6eaf2]">
              <Database className="w-4 h-4 text-emerald-400" />
              <span>Market Data Configuration</span>
            </div>
            <p className="text-xs text-[#8b95a7] mt-1">
              All API requests are proxied server-side. Private keys are never entered, stored, or exposed in the browser.
            </p>
          </div>
          <div className="flex items-center gap-2 text-xs">
            <Globe2 className="w-3.5 h-3.5 text-[#8b95a7]" />
            <label htmlFor="tz-select" className="text-[#8b95a7]">Timezone</label>
            <select
              id="tz-select"
              value={timeZone}
              onChange={(e) => onTimeZoneChange(e.target.value)}
              className="rounded-lg bg-[#080a0f] border border-[#1e2533] px-2.5 py-1.5 text-xs text-[#e6eaf2]"
            >
              {SUPPORTED_TIMEZONES.map((tz) => (
                <option key={tz.value} value={tz.value}>
                  {tz.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Provider Preference */}
        <div className="space-y-2">
          <div className="text-xs font-medium text-[#cbd5e1]">Active Provider Selection</div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
            {PROVIDER_PREF_OPTIONS.map((opt) => {
              const active = providerPref === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => onProviderPrefChange(opt.value)}
                  className={`text-left p-3 rounded-lg border transition ${
                    active
                      ? 'border-emerald-500/50 bg-emerald-500/10'
                      : 'border-[#1e2533] bg-[#080a0f] hover:border-[#2a3448]'
                  }`}
                >
                  <div className={`text-xs font-semibold ${active ? 'text-emerald-300' : 'text-[#e6eaf2]'}`}>
                    {opt.label}
                  </div>
                  <div className="text-[11px] text-[#8b95a7] mt-1 leading-snug">{opt.desc}</div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Provider Cards + Connection Test + API Usage */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-3.5">
          {providers.map((p) => {
            const testResult = testResults[p.id];
            const isTesting = testingProvider === p.id;
            const statusTone =
              p.status === 'ready'
                ? 'text-emerald-400'
                : p.status === 'missing-key'
                  ? 'text-amber-300'
                  : 'text-red-400';
            const statusLabel =
              p.status === 'ready'
                ? 'Configured'
                : p.status === 'missing-key'
                  ? 'Key Required'
                  : p.status === 'rate-limited'
                    ? 'Cooldown'
                    : 'Error';
            const dailyPct =
              p.usage.dailyLimit && p.usage.dailyLimit > 0
                ? Math.min(100, Math.round((p.usage.dailyCount / p.usage.dailyLimit) * 100))
                : null;
            const minPct =
              p.usage.minuteLimit > 0
                ? Math.min(100, Math.round((p.usage.minuteCount / p.usage.minuteLimit) * 100))
                : 0;

            return (
              <div
                key={p.id}
                className="rounded-lg border border-[#1e2533] bg-[#080a0f] p-4 flex flex-col justify-between gap-3"
              >
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="text-sm font-semibold text-[#e6eaf2]">{p.name}</div>
                      <div className="text-[11px] font-mono text-[#64748b] truncate">
                        {p.supportedAssetClasses.join(' · ')}
                      </div>
                    </div>
                    <span className={`text-[11px] font-mono font-semibold shrink-0 ${statusTone}`}>
                      {statusLabel}
                    </span>
                  </div>

                  <div className="text-[11px] text-[#8b95a7] leading-relaxed">{p.rateLimitNote}</div>

                  {p.requiresKey && (
                    <div className="rounded-md border border-[#1e2533] bg-[#0e1118] p-2.5 text-[11px] space-y-1">
                      <div className="flex items-center gap-1.5 text-[#cbd5e1] font-medium">
                        <KeyRound className="w-3 h-3 text-amber-300 shrink-0" />
                        <span>Server Env Var: </span>
                        <code className="font-mono text-emerald-300">{p.envVarName}</code>
                      </div>
                      <div className="text-[#8b95a7]">
                        {p.configured
                          ? 'Configured securely on the server.'
                          : p.configurationHint ||
                            `Add ${p.envVarName} in Settings > Secrets, then restart or test connection.`}
                      </div>
                    </div>
                  )}

                  {/* Usage Meters */}
                  <div className="space-y-2 pt-1 font-mono tabular-nums text-[11px]">
                    <div>
                      <div className="flex justify-between text-[#8b95a7]">
                        <span>Per-minute</span>
                        <span className="text-[#cbd5e1]">
                          {p.usage.minuteCount} / {p.usage.minuteLimit}
                        </span>
                      </div>
                      <div className="h-1 mt-1 rounded-full bg-[#1a2130] overflow-hidden">
                        <div
                          className="h-full bg-emerald-500 transition-all"
                          style={{ width: `${minPct}%` }}
                        />
                      </div>
                    </div>

                    {dailyPct !== null && (
                      <div>
                        <div className="flex justify-between text-[#8b95a7]">
                          <span>Daily (UTC)</span>
                          <span className="text-[#cbd5e1]">
                            {p.usage.dailyCount} / {p.usage.dailyLimit}
                          </span>
                        </div>
                        <div className="h-1 mt-1 rounded-full bg-[#1a2130] overflow-hidden">
                          <div
                            className={`h-full transition-all ${dailyPct >= 80 ? 'bg-amber-400' : 'bg-sky-400'}`}
                            style={{ width: `${dailyPct}%` }}
                          />
                        </div>
                      </div>
                    )}

                    <div className="grid grid-cols-3 gap-2 pt-1 text-[10px]">
                      <div className="rounded bg-[#0e1118] border border-[#1a2130] px-2 py-1.5">
                        <div className="text-[#64748b] font-sans">Requests</div>
                        <div className="text-[#e6eaf2] font-semibold">{p.usage.totalRequests}</div>
                      </div>
                      <div className="rounded bg-[#0e1118] border border-[#1a2130] px-2 py-1.5">
                        <div className="text-[#64748b] font-sans">Success</div>
                        <div className="text-emerald-400 font-semibold">{p.usage.successCount}</div>
                      </div>
                      <div className="rounded bg-[#0e1118] border border-[#1a2130] px-2 py-1.5">
                        <div className="text-[#64748b] font-sans">Failed</div>
                        <div className={p.usage.failureCount > 0 ? 'text-red-400 font-semibold' : 'text-[#cbd5e1] font-semibold'}>
                          {p.usage.failureCount}
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-x-3 gap-y-1 text-[10px] text-[#64748b]">
                      <span>Cache hits: {p.usage.cacheHits}</span>
                      <span>Deduped: {p.usage.deduplicatedCount}</span>
                      <span>Throttled: {p.usage.throttledCount}</span>
                    </div>
                    {p.usage.lastError && (
                      <div className="text-[10px] text-amber-300/90 break-words">
                        Last issue: {p.usage.lastError}
                      </div>
                    )}
                  </div>
                </div>

                <div className="space-y-2">
                  <button
                    type="button"
                    disabled={isTesting}
                    onClick={() => void handleTestProvider(p.id)}
                    className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#2a3448] bg-[#141923] px-3 py-2 text-xs font-medium text-[#e6eaf2] hover:bg-[#1c2434] disabled:opacity-50 transition"
                  >
                    {isTesting ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Activity className="w-3.5 h-3.5" />
                    )}
                    {isTesting ? 'Testing…' : 'Test Connection'}
                  </button>

                  {testResult && (
                    <div
                      className={`rounded-md px-2.5 py-2 text-[11px] flex items-start gap-1.5 ${
                        testResult.ok
                          ? 'bg-emerald-500/10 text-emerald-300 border border-emerald-500/30'
                          : 'bg-red-500/10 text-red-300 border border-red-500/30'
                      }`}
                    >
                      {testResult.ok ? (
                        <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                      ) : (
                        <XCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                      )}
                      <div className="min-w-0">
                        <div>{testResult.message}</div>
                        <div className="text-[10px] font-mono opacity-80 mt-0.5">
                          {testResult.latencyMs}ms · {formatTimeInZone(testResult.testedAt, timeZone)}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        {/* Data Availability Matrix + Live Instrument Verification */}
        <div className="pt-2 border-t border-[#1e2533] space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs font-medium text-[#cbd5e1]">Instrument Data Availability</div>
            <button
              type="button"
              disabled={verifyingAll}
              onClick={() => void handleVerifyMarkets()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#2a3448] bg-[#141923] px-3 py-1.5 text-xs font-medium text-[#e6eaf2] hover:bg-[#1c2434] disabled:opacity-50 transition"
            >
              {verifyingAll ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Activity className="w-3.5 h-3.5" />}
              {verifyingAll ? 'Verifying…' : 'Verify Crypto, Forex & Stocks'}
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs font-mono">
            {classSummary.map((row) => (
              <div
                key={row.assetClass}
                className="rounded-lg bg-[#080a0f] border border-[#1a2130] px-3.5 py-2.5 flex items-center justify-between"
              >
                <span className="text-[#8b95a7] font-sans">{row.assetClass}</span>
                <span className={row.available > 0 ? 'text-emerald-400' : 'text-amber-300'}>
                  {row.available} / {row.total} ready
                </span>
              </div>
            ))}
          </div>
          {verifyError && <div className="text-xs text-red-400">{verifyError}</div>}
          {verifyResults && (
            <div className="overflow-x-auto rounded-lg border border-[#1a2130] bg-[#080a0f]">
              <table className="w-full text-[11px] font-mono tabular-nums">
                <thead className="border-b border-[#1a2130] text-[#8b95a7] font-sans">
                  <tr>
                    <th className="text-left px-3 py-2">Symbol</th>
                    <th className="text-left px-3 py-2">Class</th>
                    <th className="text-left px-3 py-2">Provider</th>
                    <th className="text-right px-3 py-2">Candles</th>
                    <th className="text-left px-3 py-2">Status</th>
                    <th className="text-left px-3 py-2">Result / Error</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#141923]">
                  {verifyResults.map((r) => (
                    <tr key={r.symbol}>
                      <td className="px-3 py-1.5 text-[#e6eaf2]">{r.displaySymbol}</td>
                      <td className="px-3 py-1.5 text-[#8b95a7]">{r.assetClass}</td>
                      <td className="px-3 py-1.5 text-[#cbd5e1]">{r.provider}</td>
                      <td className="px-3 py-1.5 text-right text-[#cbd5e1]">{r.candleCount}</td>
                      <td className={`px-3 py-1.5 ${r.ok ? 'text-emerald-400' : 'text-amber-300'}`}>
                        {r.dataStatus}
                      </td>
                      <td className={`px-3 py-1.5 font-sans ${r.ok ? 'text-emerald-400' : 'text-red-300'}`}>
                        {r.ok ? `OK (OHLC valid, last close ${r.price})` : r.error || 'Failed'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* Account */}
      <div className="rounded-xl border border-[#1e2533] bg-[#0e1118] p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          {user?.photoURL ? (
            <img
              src={user.photoURL}
              alt={user.displayName || 'Account'}
              referrerPolicy="no-referrer"
              className="w-10 h-10 rounded-full object-cover border border-[#2a3448]"
            />
          ) : (
            <div className="w-10 h-10 rounded-full bg-[#141923] border border-[#2a3448] flex items-center justify-center text-sm font-semibold text-[#cbd5e1]">
              {(user?.displayName || 'G')[0]}
            </div>
          )}
          <div className="min-w-0">
            <div className="text-sm font-semibold text-[#e6eaf2] truncate">
              {user ? user.displayName || 'Signed In Trader' : 'Guest Session'}
            </div>
            <div className="text-xs text-[#8b95a7] truncate">
              {user
                ? `${user.email || ''} · Cloud Firestore sync active`
                : 'Sign in with Google to sync watchlists, drawings, signals, and trade journal.'}
            </div>
            {authError && <div className="text-xs text-red-400 mt-1">{authError}</div>}
          </div>
        </div>

        {user ? (
          <button
            onClick={() => void signOut()}
            className="inline-flex items-center gap-2 rounded-lg border border-[#2a3448] bg-[#141923] px-4 py-2 text-xs font-medium text-[#e6eaf2] hover:bg-[#1c2434] transition"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sign Out
          </button>
        ) : (
          <button
            onClick={() => void signIn()}
            className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-medium text-white hover:bg-emerald-500 transition"
          >
            <LogIn className="w-3.5 h-3.5" />
            Sign In with Google
          </button>
        )}
      </div>

      {/* Default Chart & Analysis Preferences */}
      <div className="rounded-xl border border-[#1e2533] bg-[#0e1118] p-5 space-y-4">
        <h3 className="text-sm font-semibold text-[#e6eaf2]">Chart & Terminal Defaults</h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
          <label className="space-y-1.5">
            <span className="text-[#8b95a7]">Default Market Symbol</span>
            <select
              value={preferences.defaultSymbol}
              onChange={(e) => void updatePreferences({ defaultSymbol: e.target.value })}
              className="w-full rounded-lg bg-[#080a0f] border border-[#1e2533] px-3 py-2 text-[#e6eaf2]"
            >
              {TRACKED_MARKETS.map((m) => (
                <option key={m.symbol} value={m.symbol}>
                  {m.displaySymbol} ({m.assetClass}) — {m.name}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1.5">
            <span className="text-[#8b95a7]">Default Timeframe</span>
            <select
              value={preferences.defaultTimeframe}
              onChange={(e) => void updatePreferences({ defaultTimeframe: e.target.value as Timeframe })}
              className="w-full rounded-lg bg-[#080a0f] border border-[#1e2533] px-3 py-2 text-[#e6eaf2]"
            >
              {TIMEFRAMES.map((t) => (
                <option key={t.value} value={t.value}>
                  {t.label}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 pt-2">
          {(
            [
              ['showVolume', 'Volume Histogram'],
              ['showEma20', 'EMA 20'],
              ['showEma50', 'EMA 50'],
              ['showEma200', 'EMA 200'],
              ['showRsi', 'RSI (14) Pane'],
              ['showSmc', 'SMC & S/R Zones'],
            ] as const
          ).map(([key, label]) => {
            const active = preferences[key];
            return (
              <button
                key={key}
                onClick={() => void updatePreferences({ [key]: !active })}
                className={`flex items-center justify-between px-3 py-2.5 rounded-lg border text-xs transition ${
                  active
                    ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                    : 'border-[#1e2533] bg-[#080a0f] text-[#8b95a7] hover:text-white'
                }`}
              >
                <span>{label}</span>
                <span className="font-mono text-[10px]">{active ? 'ON' : 'OFF'}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* PWA Install Card */}
      <div className="rounded-xl border border-[#1e2533] bg-[#0e1118] p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h3 className="text-sm font-semibold text-[#e6eaf2]">Install Trade Tracker (PWA)</h3>
          <p className="text-xs text-[#8b95a7] mt-0.5">
            Run Trade Tracker standalone on Android, iPhone, iPad, Windows, Mac, or Linux with offline app-shell caching.
          </p>
        </div>
        <PWAInstallButton variant="panel" />
      </div>

      {/* Data Integration Diagnostics */}
      <div className="rounded-xl border border-[#1e2533] bg-[#0e1118] p-5 space-y-3">
        <div className="flex items-center gap-2 text-sm font-semibold text-[#e6eaf2]">
          <ShieldCheck className="w-4 h-4 text-emerald-400" />
          <span>Active Feed Summary</span>
        </div>
        <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs font-mono">
          <div className="p-3 rounded-lg bg-[#080a0f] border border-[#1a2130]">
            <dt className="text-[#8b95a7] font-sans">Active Provider</dt>
            <dd className="text-[#e6eaf2] mt-1">{source}</dd>
          </div>
          <div className="p-3 rounded-lg bg-[#080a0f] border border-[#1a2130]">
            <dt className="text-[#8b95a7] font-sans">Connection State</dt>
            <dd className="text-[#e6eaf2] mt-1 uppercase">{connectionState}</dd>
          </div>
          <div className="p-3 rounded-lg bg-[#080a0f] border border-[#1a2130]">
            <dt className="text-[#8b95a7] font-sans">WebSocket Stream</dt>
            <dd className={`mt-1 ${wsConnected ? 'text-emerald-400' : 'text-amber-300'}`}>
              {wsConnected ? 'Connected (Binance kline stream)' : 'REST / on-demand active'}
            </dd>
          </div>
          <div className="p-3 rounded-lg bg-[#080a0f] border border-[#1a2130]">
            <dt className="text-[#8b95a7] font-sans">Last Verified Update ({timeZone})</dt>
            <dd className="text-[#e6eaf2] mt-1 tabular-nums">{formatTimeInZone(lastUpdated, timeZone)}</dd>
          </div>
        </dl>
      </div>
    </div>
  );
};
