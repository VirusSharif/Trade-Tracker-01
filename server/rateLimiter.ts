import type { ProviderId, ProviderUsageStats } from '../src/types/trading.ts';

interface ProviderLimitConfig {
  minuteLimit: number;
  dailyLimit: number | null;
  minIntervalMs: number;
}

const PROVIDER_LIMITS: Record<ProviderId, ProviderLimitConfig> = {
  binance: { minuteLimit: 120, dailyLimit: null, minIntervalMs: 120 },
  twelvedata: { minuteLimit: 8, dailyLimit: 800, minIntervalMs: 750 },
  alphavantage: { minuteLimit: 5, dailyLimit: 25, minIntervalMs: 1200 },
};

interface InternalProviderState {
  totalRequests: number;
  successCount: number;
  failureCount: number;
  minuteTimestamps: number[];
  dailyCount: number;
  dayKey: string;
  cacheHits: number;
  deduplicatedCount: number;
  throttledCount: number;
  lastRequestAt: number | null;
  consecutiveErrors: number;
  cooldownUntil: number | null;
  lastError: string | null;
}

function currentUtcDayKey(): string {
  return new Date().toISOString().slice(0, 10);
}

class RateLimitManager {
  private states = new Map<ProviderId, InternalProviderState>();
  private inFlight = new Map<string, Promise<unknown>>();
  private cache = new Map<string, { value: unknown; expiresAt: number; storedAt: number }>();

  private getState(provider: ProviderId): InternalProviderState {
    const dayKey = currentUtcDayKey();
    let st = this.states.get(provider);
    if (!st) {
      st = {
        totalRequests: 0,
        successCount: 0,
        failureCount: 0,
        minuteTimestamps: [],
        dailyCount: 0,
        dayKey,
        cacheHits: 0,
        deduplicatedCount: 0,
        throttledCount: 0,
        lastRequestAt: null,
        consecutiveErrors: 0,
        cooldownUntil: null,
        lastError: null,
      };
      this.states.set(provider, st);
    }
    if (st.dayKey !== dayKey) {
      st.dayKey = dayKey;
      st.dailyCount = 0;
    }
    const cutoff = Date.now() - 60_000;
    st.minuteTimestamps = st.minuteTimestamps.filter((ts) => ts > cutoff);
    return st;
  }

  getCached<T>(key: string, provider: ProviderId): { value: T; fresh: boolean; storedAt: number } | null {
    const entry = this.cache.get(key);
    if (!entry) return null;
    const fresh = entry.expiresAt > Date.now();
    if (fresh) {
      this.getState(provider).cacheHits += 1;
    }
    return { value: entry.value as T, fresh, storedAt: entry.storedAt };
  }

  setCached<T>(key: string, value: T, ttlMs: number, storedAt = Date.now()): void {
    this.cache.set(key, { value, expiresAt: storedAt + ttlMs, storedAt });
  }

  async execute<T>(
    provider: ProviderId,
    dedupeKey: string,
    fn: () => Promise<T>,
    options?: { bypassCooldown?: boolean }
  ): Promise<T> {
    const existing = this.inFlight.get(dedupeKey);
    if (existing) {
      this.getState(provider).deduplicatedCount += 1;
      return existing as Promise<T>;
    }

    const state = this.getState(provider);
    const limits = PROVIDER_LIMITS[provider];
    const now = Date.now();

    if (!options?.bypassCooldown && state.cooldownUntil && state.cooldownUntil > now) {
      const waitSec = Math.ceil((state.cooldownUntil - now) / 1000);
      state.throttledCount += 1;
      throw new Error(`Provider ${provider} is cooling down after errors. Retry in ${waitSec}s.`);
    }

    if (limits.dailyLimit !== null && state.dailyCount >= limits.dailyLimit) {
      state.throttledCount += 1;
      throw new Error(`Daily free-tier limit reached for ${provider} (${limits.dailyLimit}/day). Resets at 00:00 UTC.`);
    }

    if (state.minuteTimestamps.length >= limits.minuteLimit) {
      state.throttledCount += 1;
      throw new Error(`Per-minute rate limit reached for ${provider} (${limits.minuteLimit}/min). Please wait briefly.`);
    }

    // Gentle per-provider request throttling
    if (state.lastRequestAt && now - state.lastRequestAt < limits.minIntervalMs) {
      const waitMs = limits.minIntervalMs - (now - state.lastRequestAt);
      await new Promise((r) => setTimeout(r, waitMs));
    }

    const task = (async () => {
      const startedAt = Date.now();
      state.lastRequestAt = startedAt;
      state.minuteTimestamps.push(startedAt);
      state.dailyCount += 1;
      state.totalRequests += 1;
      try {
        const result = await fn();
        state.successCount += 1;
        state.consecutiveErrors = 0;
        state.cooldownUntil = null;
        state.lastError = null;
        return result;
      } catch (err) {
        state.failureCount += 1;
        state.consecutiveErrors += 1;
        const msg = err instanceof Error ? err.message : String(err);
        state.lastError = msg;
        const isRateLimit = msg.includes('429') || msg.toLowerCase().includes('limit');
        const backoffMs = isRateLimit
          ? Math.min(120_000, 60_000 * state.consecutiveErrors)
          : Math.min(120_000, 2_000 * 2 ** Math.min(state.consecutiveErrors, 6));
        state.cooldownUntil = Date.now() + backoffMs;
        throw err;
      } finally {
        this.inFlight.delete(dedupeKey);
      }
    })();

    this.inFlight.set(dedupeKey, task);
    return task;
  }

  getUsage(provider: ProviderId): ProviderUsageStats {
    const state = this.getState(provider);
    const limits = PROVIDER_LIMITS[provider];
    return {
      totalRequests: state.totalRequests,
      successCount: state.successCount,
      failureCount: state.failureCount,
      minuteCount: state.minuteTimestamps.length,
      minuteLimit: limits.minuteLimit,
      dailyCount: state.dailyCount,
      dailyLimit: limits.dailyLimit,
      cacheHits: state.cacheHits,
      deduplicatedCount: state.deduplicatedCount,
      throttledCount: state.throttledCount,
      lastRequestAt: state.lastRequestAt,
      cooldownUntil: state.cooldownUntil && state.cooldownUntil > Date.now() ? state.cooldownUntil : null,
      lastError: state.lastError,
    };
  }
}

export const rateLimiter = new RateLimitManager();
