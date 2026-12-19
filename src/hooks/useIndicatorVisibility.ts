import { useCallback, useMemo, useState } from 'react';
import {
  ALL_HIDDEN_INDICATOR_VISIBILITY,
  areAllIndicatorsHidden,
  countVisibleIndicators,
  DEFAULT_INDICATOR_VISIBILITY,
  DEFAULT_POSITION_BOX_VISIBILITY,
  INDICATOR_VISIBILITY_KEYS,
  type IndicatorVisibility,
  type IndicatorVisibilityKey,
  type PositionBoxVisibility,
  type PositionBoxVisibilityKey,
} from '../types/visibility';

const INDICATOR_STORAGE_KEY = 'tt_indicator_visibility_v1';
const POSITION_STORAGE_KEY = 'tt_position_visibility_v1';

function readStoredIndicatorVisibility(): IndicatorVisibility {
  try {
    const raw = window.localStorage.getItem(INDICATOR_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_INDICATOR_VISIBILITY };
    const parsed = JSON.parse(raw) as Partial<Record<IndicatorVisibilityKey, unknown>>;
    const next: IndicatorVisibility = { ...DEFAULT_INDICATOR_VISIBILITY };
    for (const key of INDICATOR_VISIBILITY_KEYS) {
      if (typeof parsed?.[key] === 'boolean') {
        next[key] = parsed[key] as boolean;
      }
    }
    return next;
  } catch {
    return { ...DEFAULT_INDICATOR_VISIBILITY };
  }
}

function writeStoredIndicatorVisibility(v: IndicatorVisibility): void {
  try {
    window.localStorage.setItem(INDICATOR_STORAGE_KEY, JSON.stringify(v));
  } catch {
    // ignore storage errors
  }
}

function readStoredPositionVisibility(): PositionBoxVisibility {
  try {
    const raw = window.localStorage.getItem(POSITION_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_POSITION_BOX_VISIBILITY };
    const parsed = JSON.parse(raw) as Partial<Record<PositionBoxVisibilityKey, unknown>>;
    const next: PositionBoxVisibility = { ...DEFAULT_POSITION_BOX_VISIBILITY };
    (Object.keys(DEFAULT_POSITION_BOX_VISIBILITY) as PositionBoxVisibilityKey[]).forEach((key) => {
      if (typeof parsed?.[key] === 'boolean') {
        next[key] = parsed[key] as boolean;
      }
    });
    return next;
  } catch {
    return { ...DEFAULT_POSITION_BOX_VISIBILITY };
  }
}

function writeStoredPositionVisibility(v: PositionBoxVisibility): void {
  try {
    window.localStorage.setItem(POSITION_STORAGE_KEY, JSON.stringify(v));
  } catch {
    // ignore storage errors
  }
}

/**
 * Pure rendering-visibility state persisted in localStorage.
 * Completely isolated from the Indicator Calculation Engine and AI Analysis Engine.
 * Toggling any switch never triggers market data fetches or indicator recalculations.
 */
export function useIndicatorVisibility() {
  const [indicatorVisibility, setIndicatorVisibility] = useState<IndicatorVisibility>(
    readStoredIndicatorVisibility
  );
  const [positionVisibility, setPositionVisibility] = useState<PositionBoxVisibility>(
    readStoredPositionVisibility
  );

  const toggleIndicator = useCallback((key: IndicatorVisibilityKey) => {
    setIndicatorVisibility((prev) => {
      const next = { ...prev, [key]: !prev[key] };
      writeStoredIndicatorVisibility(next);
      return next;
    });
  }, []);

  // Show All affects ONLY technical indicators (leaves independent position box controls untouched)
  const showAllIndicators = useCallback(() => {
    const next = { ...DEFAULT_INDICATOR_VISIBILITY };
    writeStoredIndicatorVisibility(next);
    setIndicatorVisibility(next);
  }, []);

  // Hide All affects ONLY technical indicators (never hides or deletes AI Position Boxes!)
  const hideAllIndicators = useCallback(() => {
    const next = { ...ALL_HIDDEN_INDICATOR_VISIBILITY };
    writeStoredIndicatorVisibility(next);
    setIndicatorVisibility(next);
  }, []);

  const resetIndicatorsToDefault = useCallback(() => {
    const nextInd = { ...DEFAULT_INDICATOR_VISIBILITY };
    const nextPos = { ...DEFAULT_POSITION_BOX_VISIBILITY };
    writeStoredIndicatorVisibility(nextInd);
    writeStoredPositionVisibility(nextPos);
    setIndicatorVisibility(nextInd);
    setPositionVisibility(nextPos);
  }, []);

  const togglePositionControl = useCallback((key: PositionBoxVisibilityKey) => {
    setPositionVisibility((prev) => {
      const next = { ...prev, [key]: !prev[key] };
      writeStoredPositionVisibility(next);
      return next;
    });
  }, []);

  const visibleIndicatorCount = useMemo(
    () => countVisibleIndicators(indicatorVisibility),
    [indicatorVisibility]
  );
  const allIndicatorsHidden = useMemo(
    () => areAllIndicatorsHidden(indicatorVisibility),
    [indicatorVisibility]
  );

  return {
    indicatorVisibility,
    positionVisibility,
    toggleIndicator,
    showAllIndicators,
    hideAllIndicators,
    resetIndicatorsToDefault,
    togglePositionControl,
    visibleIndicatorCount,
    totalIndicatorCount: INDICATOR_VISIBILITY_KEYS.length,
    allIndicatorsHidden,
  };
}
