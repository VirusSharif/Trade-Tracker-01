import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  BarChart3,
  BookOpen,
  CandlestickChart,
  FlaskConical,
  LayoutDashboard,
  ListChecks,
  LogIn,
  Menu,
  Settings,
  Star,
  X,
} from 'lucide-react';
import { ErrorBoundary } from './components/ErrorBoundary';
import { ConnectionStatus } from './components/ConnectionStatus';
import { MarketDataStatusPanel } from './components/MarketDataStatusPanel';
import { MarketSelector } from './components/MarketSelector';
import { OfflineIndicator } from './components/OfflineIndicator';
import { OrderBookPanel } from './components/OrderBookPanel';
import { PWAInstallButton } from './components/PWAInstallButton';
import { TradingChart } from './components/TradingChart';
import { FirebaseProvider, useFirebase } from './contexts/FirebaseContext';
import { useMarketData } from './hooks/useMarketData';
import { useIndicatorVisibility } from './hooks/useIndicatorVisibility';
import { useStrategyLab } from './hooks/useStrategyLab';
import { useUserFirestoreData } from './hooks/useUserFirestoreData';
import { formatInstrumentPrice, formatSignedPct } from './lib/formatters';
import { MARKET_MAP, SUPPORTED_TIMEZONES, TRACKED_MARKETS } from './lib/markets';
import type {
  ChartDrawingRecord,
  NavSection,
  ProviderPreference,
  Timeframe,
} from './types/trading';
import { AnalysisView } from './views/AnalysisView';
import { DashboardView } from './views/DashboardView';
import { JournalView } from './views/JournalView';
import { SettingsView } from './views/SettingsView';
import { SignalsView } from './views/SignalsView';
import { StrategyLabView } from './views/StrategyLabView';
import { WatchlistView } from './views/WatchlistView';

const NAV_ITEMS: { id: NavSection; label: string; icon: React.FC<{ className?: string }> }[] = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'charts', label: 'Charts', icon: CandlestickChart },
  { id: 'analysis', label: 'AI Analysis', icon: Activity },
  { id: 'signals', label: 'Signals', icon: ListChecks },
  { id: 'strategy-lab', label: 'AI Strategy Lab', icon: FlaskConical },
  { id: 'watchlist', label: 'Watchlist', icon: Star },
  { id: 'journal', label: 'Trade Journal', icon: BookOpen },
  { id: 'settings', label: 'Settings', icon: Settings },
];

const PROVIDER_PREF_KEY = 'tt_provider_pref';
const TIMEZONE_KEY = 'tt_timezone';

function readStoredProviderPref(): ProviderPreference {
  try {
    const val = window.localStorage.getItem(PROVIDER_PREF_KEY);
    if (val === 'auto' || val === 'binance' || val === 'twelvedata' || val === 'alphavantage') {
      return val;
    }
  } catch {
    // ignore storage errors
  }
  return 'auto';
}

function readStoredTimeZone(): string {
  try {
    const val = window.localStorage.getItem(TIMEZONE_KEY);
    if (val && SUPPORTED_TIMEZONES.some((t) => t.value === val)) {
      return val;
    }
    const browserTz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (browserTz && SUPPORTED_TIMEZONES.some((t) => t.value === browserTz)) {
      return browserTz;
    }
  } catch {
    // ignore
  }
  return 'UTC';
}

const TerminalShell: React.FC = () => {
  const { user, preferences, signIn, updatePreferences } = useFirebase();
  const [activeNav, setActiveNav] = useState<NavSection>('dashboard');
  const [symbol, setSymbol] = useState<string>(preferences.defaultSymbol || 'BTCUSDT');
  const [timeframe, setTimeframe] = useState<Timeframe>(preferences.defaultTimeframe || '1h');
  const [providerPref, setProviderPref] = useState<ProviderPreference>(readStoredProviderPref);
  const [timeZone, setTimeZone] = useState<string>(readStoredTimeZone);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [localDrawings, setLocalDrawings] = useState<ChartDrawingRecord[]>([]);

  const {
    indicatorVisibility,
    positionVisibility,
    toggleIndicator,
    showAllIndicators,
    hideAllIndicators,
    resetIndicatorsToDefault,
    togglePositionControl,
  } = useIndicatorVisibility();

  const strategyLab = useStrategyLab();

  const activeTfStrategy = strategyLab.activeByTimeframe[timeframe] ?? null;

  const {
    providers,
    instruments,
    tickers,
    tickersLoading,
    tickersError,
    tickersUpdatedAt,
    candles,
    candlesLoading,
    candlesError,
    candlesLimitation,
    candlesSource,
    candlesUpdatedAt,
    dataStatus,
    validation,
    orderBook,
    orderBookNote,
    activeTicker,
    activeMeta,
    analysis,
    onDemandSignal,
    onDemandCommentary,
    signalIsHistorical,
    signalHistory,
    signalBuckets,
    lastDiagnostics,
    activePositionSignal,
    showPositionBox,
    togglePositionBox,
    removePositionBox,
    revealPositionBox,
    signalLoading,
    signalError,
    confirmationMethod,
    setConfirmationMethod,
    runAiAnalysis,
    connectionState,
    wsConnected,
    dataDelayMs,
    streamMode,
    refresh,
    fetchProviders,
  } = useMarketData(symbol, timeframe, providerPref, activeTfStrategy);

  const strategyHealthReport = useMemo(() => {
    if (activeNav !== 'strategy-lab' || !strategyLab.activeStrategy) return null;
    return strategyLab.evaluateHealth(candles, symbol, timeframe, signalHistory);
  }, [activeNav, candles, signalHistory, strategyLab, symbol, timeframe]);

  const handleRunAnalysis = async () => {
    try {
      await runAiAnalysis();
    } catch {
      // Error surfaced via signalError state
    }
  };

  const {
    favorites,
    journal,
    journalLoading,
    savedSignals,
    drawings: remoteDrawings,
    toggleFavorite,
    addJournalEntry,
    closeJournalEntry,
    deleteJournalEntry,
    saveSignal,
    deleteSavedSignal,
    addDrawing,
    deleteDrawing,
  } = useUserFirestoreData();

  useEffect(() => {
    if (preferences.defaultSymbol && TRACKED_MARKETS.some((m) => m.symbol === preferences.defaultSymbol)) {
      setSymbol(preferences.defaultSymbol);
    }
  }, [preferences.defaultSymbol]);

  const handleProviderPrefChange = (pref: ProviderPreference) => {
    setProviderPref(pref);
    try {
      window.localStorage.setItem(PROVIDER_PREF_KEY, pref);
    } catch {
      // ignore
    }
  };

  const handleTimeZoneChange = (tz: string) => {
    setTimeZone(tz);
    try {
      window.localStorage.setItem(TIMEZONE_KEY, tz);
    } catch {
      // ignore
    }
  };

  const effectiveDrawings = user ? remoteDrawings : localDrawings;

  const handleAddDrawing = async (d: Omit<ChartDrawingRecord, 'id' | 'uid'>) => {
    const created = await addDrawing(d);
    if (!user && created) {
      setLocalDrawings((prev) => [...prev, created]);
    }
    return created;
  };

  const handleDeleteDrawing = async (id: string) => {
    if (!user || id.startsWith('local-')) {
      setLocalDrawings((prev) => prev.filter((d) => d.id !== id));
      return;
    }
    await deleteDrawing(id);
  };

  const handleTogglePref = (
    key: 'showVolume' | 'showEma20' | 'showEma50' | 'showEma200' | 'showRsi' | 'showSmc'
  ) => {
    void updatePreferences({ [key]: !preferences[key] });
  };

  const handleSelectSymbol = (sym: string, goChart = false) => {
    setSymbol(sym);
    if (goChart) setActiveNav('charts');
  };

  const activeNavMeta = NAV_ITEMS.find((n) => n.id === activeNav) || NAV_ITEMS[0];
  const displaySymbol = activeMeta?.displaySymbol || MARKET_MAP.get(symbol)?.displaySymbol || symbol;

  const statusPanelNode = (
    <MarketDataStatusPanel
      meta={activeMeta}
      ticker={activeTicker}
      providerName={candlesSource}
      dataStatus={dataStatus}
      connectionState={connectionState}
      lastUpdated={candlesUpdatedAt || tickersUpdatedAt}
      delayMs={dataDelayMs}
      streamMode={streamMode}
      timeZone={timeZone}
      validation={validation}
      providers={providers}
      wsConnected={wsConnected}
      warning={candlesLimitation || candlesError}
    />
  );

  return (
    <div className="min-h-screen bg-[#080a0f] text-[#e6eaf2] flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:w-60 lg:flex-col lg:fixed lg:inset-y-0 border-r border-[#1e2533] bg-[#0b0e14] z-30">
        <div className="h-14 px-5 flex items-center gap-2.5 border-b border-[#1e2533]">
          <BarChart3 className="w-5 h-5 text-emerald-400 shrink-0" />
          <span className="text-sm font-bold tracking-wide text-[#e6eaf2] whitespace-nowrap">
            TRADE TRACKER
          </span>
        </div>

        <nav className="flex-1 p-3 space-y-1 overflow-y-auto">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeNav === item.id;
            return (
              <button
                key={item.id}
                onClick={() => setActiveNav(item.id)}
                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition whitespace-nowrap ${
                  active
                    ? 'bg-[#161e2e] text-emerald-400'
                    : 'text-[#8b95a7] hover:text-[#e6eaf2] hover:bg-[#121722]'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-3 border-t border-[#1e2533] space-y-2.5">
          {!user ? (
            <button
              onClick={() => void signIn()}
              className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-[#141923] border border-[#2a3448] px-3 py-2 text-xs font-medium text-[#e6eaf2] hover:bg-[#1c2434] transition"
            >
              <LogIn className="w-3.5 h-3.5" />
              Sign In with Google
            </button>
          ) : (
            <button
              onClick={() => setActiveNav('settings')}
              className="w-full flex items-center gap-2.5 px-2 py-1.5 rounded-lg hover:bg-[#121722] transition text-left"
            >
              {user.photoURL ? (
                <img
                  src={user.photoURL}
                  alt={user.displayName || 'Trader'}
                  referrerPolicy="no-referrer"
                  className="w-7 h-7 rounded-full object-cover shrink-0"
                />
              ) : (
                <div className="w-7 h-7 rounded-full bg-[#1c2434] flex items-center justify-center text-xs font-semibold shrink-0">
                  {(user.displayName || 'T')[0]}
                </div>
              )}
              <div className="min-w-0">
                <div className="text-xs font-medium text-[#e6eaf2] truncate">
                  {user.displayName || 'Trader'}
                </div>
                <div className="text-[11px] text-[#8b95a7] truncate">Cloud Sync Active</div>
              </div>
            </button>
          )}
        </div>
      </aside>

      {/* Mobile Drawer Navigation */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-black/70"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative w-64 max-w-[82vw] bg-[#0b0e14] border-r border-[#1e2533] flex flex-col h-full z-10">
            <div className="h-14 px-4 flex items-center justify-between border-b border-[#1e2533]">
              <div className="flex items-center gap-2">
                <BarChart3 className="w-5 h-5 text-emerald-400" />
                <span className="text-sm font-bold tracking-wide">TRADE TRACKER</span>
              </div>
              <button
                onClick={() => setMobileMenuOpen(false)}
                className="p-1.5 text-[#8b95a7] hover:text-white"
                aria-label="Close menu"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <nav className="flex-1 p-3 space-y-1 overflow-y-auto">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const active = activeNav === item.id;
                return (
                  <button
                    key={item.id}
                    onClick={() => {
                      setActiveNav(item.id);
                      setMobileMenuOpen(false);
                    }}
                    className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition ${
                      active
                        ? 'bg-[#161e2e] text-emerald-400'
                        : 'text-[#8b95a7] hover:text-[#e6eaf2] hover:bg-[#121722]'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>
            <div className="p-3 border-t border-[#1e2533]">
              <PWAInstallButton variant="panel" />
            </div>
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 lg:pl-60 flex flex-col min-w-0">
        {/* Top Terminal Bar */}
        <header className="sticky top-0 z-20 h-14 px-3 sm:px-5 border-b border-[#1e2533] bg-[#0b0e14]/95 backdrop-blur flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-1.5 rounded-md text-[#8b95a7] hover:text-white hover:bg-[#141923]"
              aria-label="Open navigation"
            >
              <Menu className="w-5 h-5" />
            </button>
            <h1 className="text-sm font-semibold text-[#e6eaf2] whitespace-nowrap truncate hidden sm:block">
              {activeNavMeta.label}
            </h1>
            <span className="hidden sm:inline text-[#334155]" aria-hidden="true">
              /
            </span>
            <MarketSelector
              activeSymbol={symbol}
              instruments={instruments}
              tickers={tickers}
              favorites={favorites}
              onSelect={(sym) => handleSelectSymbol(sym)}
              onToggleFavorite={(sym) => void toggleFavorite(sym)}
            />
            {activeTicker && (
              <div className="hidden md:flex items-center gap-2 text-xs font-mono tabular-nums whitespace-nowrap">
                <span className="text-[#e6eaf2] font-semibold">
                  {formatInstrumentPrice(activeTicker.price, symbol)}
                </span>
                <span className={activeTicker.priceChangePercent >= 0 ? 'text-emerald-400' : 'text-red-400'}>
                  {formatSignedPct(activeTicker.priceChangePercent)}
                </span>
              </div>
            )}
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <ConnectionStatus
              state={connectionState}
              lastUpdated={candlesUpdatedAt || tickersUpdatedAt}
              delayMs={dataDelayMs}
              timeZone={timeZone}
              onRefresh={() => void refresh()}
            />
            <div className="hidden sm:block">
              <PWAInstallButton variant="compact" />
            </div>
          </div>
        </header>

        {/* Active View */}
        <main className="flex-1 p-3 sm:p-5 pb-24 lg:pb-6 max-w-[1600px] w-full mx-auto">
          {activeNav === 'dashboard' && (
            <DashboardView
              symbol={symbol}
              displaySymbol={displaySymbol}
              timeframe={timeframe}
              instruments={instruments}
              tickers={tickers}
              tickersLoading={tickersLoading}
              tickersError={tickersError}
              activeTicker={activeTicker}
              candles={candles}
              candlesLoading={candlesLoading}
              candlesError={candlesError}
              candlesLimitation={candlesLimitation}
              analysis={analysis}
              onDemandSignal={onDemandSignal}
              signalIsHistorical={signalIsHistorical}
              signalLoading={signalLoading}
              onRunAnalysis={handleRunAnalysis}
              favorites={favorites}
              timeZone={timeZone}
              onSelectSymbol={(s) => handleSelectSymbol(s, false)}
              onTimeframeChange={setTimeframe}
              onToggleFavorite={(s) => void toggleFavorite(s)}
              onNavigate={setActiveNav}
              showVolume={preferences.showVolume}
              showEma20={preferences.showEma20}
              showEma50={preferences.showEma50}
              showEma200={preferences.showEma200}
              showRsi={preferences.showRsi}
              showSmc={preferences.showSmc}
              onTogglePref={handleTogglePref}
              drawings={effectiveDrawings}
              onAddDrawing={handleAddDrawing}
              onDeleteDrawing={handleDeleteDrawing}
              positionSignal={activePositionSignal}
              showPositionBox={showPositionBox}
              onTogglePositionBox={togglePositionBox}
              onRemovePositionBox={removePositionBox}
              indicatorVisibility={indicatorVisibility}
              positionVisibility={positionVisibility}
              onToggleIndicator={toggleIndicator}
              onShowAllIndicators={showAllIndicators}
              onHideAllIndicators={hideAllIndicators}
              onResetIndicatorsToDefault={resetIndicatorsToDefault}
              onTogglePositionControl={togglePositionControl}
              statusPanel={statusPanelNode}
            />
          )}

          {activeNav === 'charts' && (
            <div className="space-y-4">
              {statusPanelNode}
              <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
                <div className="xl:col-span-9 min-w-0">
                  <TradingChart
                    symbol={symbol}
                    displaySymbol={displaySymbol}
                    timeframe={timeframe}
                    onTimeframeChange={setTimeframe}
                    candles={candles}
                    analysis={analysis}
                    loading={candlesLoading}
                    error={candlesError}
                    limitation={candlesLimitation}
                    showVolume={preferences.showVolume}
                    showEma20={preferences.showEma20}
                    showEma50={preferences.showEma50}
                    showEma200={preferences.showEma200}
                    showRsi={preferences.showRsi}
                    showSmc={preferences.showSmc}
                    onTogglePref={handleTogglePref}
                    drawings={effectiveDrawings}
                    onAddDrawing={handleAddDrawing}
                    onDeleteDrawing={handleDeleteDrawing}
                    positionSignal={activePositionSignal}
                    showPositionBox={showPositionBox}
                    onTogglePositionBox={togglePositionBox}
                    onRemovePositionBox={removePositionBox}
                    indicatorVisibility={indicatorVisibility}
                    positionVisibility={positionVisibility}
                    onToggleIndicator={toggleIndicator}
                    onShowAllIndicators={showAllIndicators}
                    onHideAllIndicators={hideAllIndicators}
                    onResetIndicatorsToDefault={resetIndicatorsToDefault}
                    onTogglePositionControl={togglePositionControl}
                  />
                </div>
                <div className="xl:col-span-3 min-w-0">
                  <OrderBookPanel
                    orderBook={orderBook}
                    note={orderBookNote}
                    timeZone={timeZone}
                  />
                </div>
              </div>
            </div>
          )}

          {activeNav === 'analysis' && (
            <AnalysisView
              symbol={symbol}
              displaySymbol={displaySymbol}
              timeframe={timeframe}
              providerPref={providerPref}
              timeZone={timeZone}
              onTimeframeChange={setTimeframe}
              analysis={analysis}
              loading={candlesLoading}
              commentary={onDemandCommentary}
              aiLoading={signalLoading}
              aiError={signalError}
              onRunAnalysis={handleRunAnalysis}
            />
          )}

          {activeNav === 'signals' && (
            <SignalsView
              symbol={symbol}
              displaySymbol={displaySymbol}
              timeframe={timeframe}
              timeZone={timeZone}
              onTimeframeChange={setTimeframe}
              signal={onDemandSignal}
              signalIsHistorical={signalIsHistorical}
              signalHistory={signalHistory}
              signalBuckets={signalBuckets}
              diagnostics={lastDiagnostics}
              showPositionBox={showPositionBox}
              onTogglePositionBox={togglePositionBox}
              onViewOnChart={() => {
                revealPositionBox();
                setActiveNav('charts');
              }}
              signalLoading={signalLoading}
              signalError={signalError}
              canRunAnalysis={candles.length >= 30}
              onRunAnalysis={handleRunAnalysis}
              confirmationMethod={confirmationMethod}
              onConfirmationMethodChange={setConfirmationMethod}
              savedSignals={savedSignals}
              isSignedIn={Boolean(user)}
              onSaveSignal={async () => {
                if (!onDemandSignal) return;
                await saveSignal(symbol, onDemandSignal, onDemandSignal.source || candlesSource);
              }}
              onDeleteSavedSignal={deleteSavedSignal}
              onSignInPrompt={signIn}
              activeStrategyName={activeTfStrategy?.strategy.name}
              activeStrategyVersion={activeTfStrategy?.version}
              onOpenStrategyLab={() => setActiveNav('strategy-lab')}
            />
          )}

          {activeNav === 'strategy-lab' && (
            <StrategyLabView
              activeSymbol={symbol}
              activeTimeframe={timeframe}
              timeZone={timeZone}
              candles={candles}
              signalHistory={signalHistory}
              state={strategyLab.state}
              isRunning={strategyLab.isRunning}
              progress={strategyLab.progress}
              error={strategyLab.error}
              statusMessage={strategyLab.statusMessage}
              healthReport={strategyHealthReport}
              onRunDeepBacktest={strategyLab.runDeepBacktest}
              onDiscoverNew={strategyLab.discoverNewStrategies}
              onResetResearch={strategyLab.resetResearch}
            />
          )}

          {activeNav === 'watchlist' && (
            <WatchlistView
              instruments={instruments}
              tickers={tickers}
              tickersLoading={tickersLoading}
              tickersError={tickersError}
              favorites={favorites}
              activeSymbol={symbol}
              onToggleFavorite={(s) => void toggleFavorite(s)}
              onOpenChart={(s) => handleSelectSymbol(s, true)}
            />
          )}

          {activeNav === 'journal' && (
            <JournalView
              entries={journal}
              loading={journalLoading}
              defaultSymbol={symbol}
              defaultTimeframe={timeframe}
              isSignedIn={Boolean(user)}
              onSignIn={signIn}
              onAddEntry={addJournalEntry}
              onCloseEntry={closeJournalEntry}
              onDeleteEntry={deleteJournalEntry}
            />
          )}

          {activeNav === 'settings' && (
            <SettingsView
              connectionState={connectionState}
              source={candlesSource}
              lastUpdated={candlesUpdatedAt || tickersUpdatedAt}
              wsConnected={wsConnected}
              providers={providers}
              instruments={instruments}
              providerPref={providerPref}
              onProviderPrefChange={handleProviderPrefChange}
              timeZone={timeZone}
              onTimeZoneChange={handleTimeZoneChange}
              onRefreshProviders={fetchProviders}
            />
          )}
        </main>
      </div>

      {/* Mobile Bottom Tab Navigation */}
      <nav className="lg:hidden fixed bottom-0 inset-x-0 z-30 border-t border-[#1e2533] bg-[#0b0e14]/95 backdrop-blur grid grid-cols-5 safe-pb">
        {(
          [
            ['dashboard', 'Home', LayoutDashboard],
            ['charts', 'Charts', CandlestickChart],
            ['analysis', 'AI', Activity],
            ['signals', 'Signals', ListChecks],
            ['journal', 'Journal', BookOpen],
          ] as const
        ).map(([id, label, Icon]) => {
          const active = activeNav === id;
          return (
            <button
              key={id}
              onClick={() => setActiveNav(id)}
              className={`flex flex-col items-center justify-center py-2 gap-1 text-[10px] font-medium transition ${
                active ? 'text-emerald-400' : 'text-[#8b95a7]'
              }`}
            >
              <Icon className="w-4 h-4" />
              <span>{label}</span>
            </button>
          );
        })}
      </nav>

      <OfflineIndicator />
    </div>
  );
};

export default function App() {
  return (
    <ErrorBoundary>
      <FirebaseProvider>
        <TerminalShell />
      </FirebaseProvider>
    </ErrorBoundary>
  );
}
