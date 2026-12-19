export function formatPrice(price: number | null | undefined, symbol?: string): string {
  if (price === null || price === undefined || !Number.isFinite(price)) return '—';
  const abs = Math.abs(price);
  if (symbol && /^[A-Z]{6}$/.test(symbol) && !symbol.endsWith('USDT') && !symbol.startsWith('XAU') && !symbol.startsWith('XAG')) {
    const decimals = symbol.includes('JPY') ? 3 : 5;
    return price.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
  }
  if (abs >= 1000) {
    return price.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  if (abs >= 10) {
    return price.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 3 });
  }
  if (abs >= 1) {
    return price.toLocaleString('en-US', { minimumFractionDigits: 3, maximumFractionDigits: 4 });
  }
  if (abs >= 0.01) {
    return price.toLocaleString('en-US', { minimumFractionDigits: 4, maximumFractionDigits: 5 });
  }
  return price.toLocaleString('en-US', { minimumFractionDigits: 5, maximumFractionDigits: 6 });
}

export function formatInstrumentPrice(price: number | null | undefined, symbol?: string): string {
  if (price === null || price === undefined || !Number.isFinite(price)) return '—';
  const isFx = Boolean(symbol && /^[A-Z]{6}$/.test(symbol) && !symbol.endsWith('USDT') && !symbol.startsWith('XAU') && !symbol.startsWith('XAG'));
  if (isFx) return formatPrice(price, symbol);
  return `$${formatPrice(price, symbol)}`;
}

export function formatUsd(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  return `$${formatPrice(value)}`;
}

export function formatSignedPct(pct: number | null | undefined): string {
  if (pct === null || pct === undefined || !Number.isFinite(pct)) return '—';
  const sign = pct > 0 ? '+' : '';
  return `${sign}${pct.toFixed(2)}%`;
}

export function formatCompactVolume(vol: number | null | undefined): string {
  if (vol === null || vol === undefined || !Number.isFinite(vol) || vol === 0) return '—';
  if (vol >= 1e9) return `$${(vol / 1e9).toFixed(2)}B`;
  if (vol >= 1e6) return `$${(vol / 1e6).toFixed(2)}M`;
  if (vol >= 1e3) return `$${(vol / 1e3).toFixed(1)}K`;
  return `$${vol.toFixed(0)}`;
}

export function formatTimeInZone(timestampMs: number | null | undefined, timeZone = 'UTC'): string {
  if (!timestampMs || !Number.isFinite(timestampMs)) return '—';
  try {
    return new Date(timestampMs).toLocaleTimeString('en-US', {
      hour12: false,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      timeZone,
    });
  } catch {
    return new Date(timestampMs).toLocaleTimeString('en-US', {
      hour12: false,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  }
}

export function formatTimeUtc(timestampMs: number | null | undefined): string {
  return formatTimeInZone(timestampMs, 'UTC');
}

export function formatDateTime(timestampMs: number | null | undefined, timeZone = 'UTC'): string {
  if (!timestampMs || !Number.isFinite(timestampMs)) return '—';
  try {
    return new Date(timestampMs).toLocaleString('en-US', {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
      timeZone,
    });
  } catch {
    return new Date(timestampMs).toLocaleString('en-US', {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
  }
}

export function formatSignedUsd(value: number): string {
  const sign = value > 0 ? '+' : value < 0 ? '-' : '';
  return `${sign}$${formatPrice(Math.abs(value))}`;
}

export function formatTimeframeLabel(tf: string): string {
  const map: Record<string, string> = {
    '1m': '1m',
    '5m': '5m',
    '15m': '15m',
    '30m': '30m',
    '1h': '1H',
    '4h': '4H',
    '1d': '1D',
    '1w': '1W',
  };
  return map[tf] || tf;
}

export function pricePrecision(price: number, symbol?: string): number {
  if (symbol && /^[A-Z]{6}$/.test(symbol) && !symbol.endsWith('USDT') && !symbol.startsWith('XAU') && !symbol.startsWith('XAG')) {
    return symbol.includes('JPY') ? 3 : 5;
  }
  const abs = Math.abs(price);
  if (abs >= 1000) return 2;
  if (abs >= 10) return 3;
  if (abs >= 1) return 4;
  if (abs >= 0.01) return 5;
  return 6;
}
