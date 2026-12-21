import { useCallback, useEffect, useState } from 'react';
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { useFirebase } from '../contexts/FirebaseContext';
import {
  db,
  handleFirestoreError,
  isTransientFirestoreUnavailable,
  OperationType,
} from '../lib/firebase';
import type {
  ChartDrawingRecord,
  JournalEntryRecord,
  SavedSignalRecord,
  SignalSetup,
  Timeframe,
} from '../types/trading';

const LOCAL_FAVS_KEY = 'trade-tracker-favorites-v1';

function loadLocalFavorites(): string[] {
  try {
    const raw = localStorage.getItem(LOCAL_FAVS_KEY);
    if (!raw) return ['BTCUSDT', 'ETHUSDT', 'SOLUSDT'];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x) => typeof x === 'string') : ['BTCUSDT', 'ETHUSDT'];
  } catch {
    return ['BTCUSDT', 'ETHUSDT', 'SOLUSDT'];
  }
}

export function useUserFirestoreData() {
  const { user, authReady } = useFirebase();
  const uid = user?.uid;

  const [favorites, setFavorites] = useState<string[]>(loadLocalFavorites);
  const [journal, setJournal] = useState<JournalEntryRecord[]>([]);
  const [savedSignals, setSavedSignals] = useState<SavedSignalRecord[]>([]);
  const [drawings, setDrawings] = useState<ChartDrawingRecord[]>([]);
  const [journalLoading, setJournalLoading] = useState(false);

  // Sync Watchlist favorites
  useEffect(() => {
    if (!authReady) return;
    if (!uid) {
      setFavorites(loadLocalFavorites());
      return;
    }
    const path = `users/${uid}/watchlist`;
    const q = query(collection(db, path), where('uid', '==', uid), limit(100));
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs.map((d) => d.id);
        setFavorites(list);
      },
      (err) => {
        if (isTransientFirestoreUnavailable(err)) {
          console.warn('Firestore temporarily unavailable while syncing watchlist; retrying in background.');
          return;
        }
        handleFirestoreError(err, OperationType.LIST, path);
      }
    );
    return unsub;
  }, [authReady, uid]);

  // Sync Trade Journal
  useEffect(() => {
    if (!authReady || !uid) {
      setJournal([]);
      setJournalLoading(false);
      return;
    }
    setJournalLoading(true);
    const path = `users/${uid}/journal`;
    const q = query(collection(db, path), where('uid', '==', uid), limit(100));
    const unsub = onSnapshot(
      q,
      (snap) => {
        const items: JournalEntryRecord[] = snap.docs
          .map((d) => {
            const data = d.data();
            const createdMs = data.createdAt?.toMillis?.() ?? Date.now();
            const updatedMs = data.updatedAt?.toMillis?.() ?? createdMs;
            return {
              id: d.id,
              uid: String(data.uid || uid),
              symbol: String(data.symbol || ''),
              direction: data.direction === 'SHORT' ? 'SHORT' : 'LONG',
              status: data.status === 'CLOSED' ? 'CLOSED' : 'OPEN',
              timeframe: (data.timeframe as Timeframe) || '1h',
              entryPrice: Number(data.entryPrice) || 0,
              stopLoss: Number(data.stopLoss) || 0,
              takeProfit: Number(data.takeProfit) || 0,
              exitPrice: typeof data.exitPrice === 'number' ? data.exitPrice : undefined,
              quantity: Number(data.quantity) || 0,
              pnl: Number(data.pnl) || 0,
              strategy: String(data.strategy || ''),
              notes: String(data.notes || ''),
              createdAtMs: createdMs,
              updatedAtMs: updatedMs,
            } as JournalEntryRecord;
          })
          .sort((a, b) => b.createdAtMs - a.createdAtMs);
        setJournal(items);
        setJournalLoading(false);
      },
      (err) => {
        setJournalLoading(false);
        if (isTransientFirestoreUnavailable(err)) {
          console.warn('Firestore temporarily unavailable while syncing journal; retrying in background.');
          return;
        }
        handleFirestoreError(err, OperationType.LIST, path);
      }
    );
    return unsub;
  }, [authReady, uid]);

  // Sync Saved Signals
  useEffect(() => {
    if (!authReady || !uid) {
      setSavedSignals([]);
      return;
    }
    const path = `users/${uid}/signals`;
    const q = query(collection(db, path), where('uid', '==', uid), limit(50));
    const unsub = onSnapshot(
      q,
      (snap) => {
        const items: SavedSignalRecord[] = snap.docs
          .map((d) => {
            const data = d.data();
            const action: SavedSignalRecord['action'] =
              data.action === 'BUY' ? 'BUY' : data.action === 'SELL' ? 'SELL' : 'WAIT';
            return {
              id: d.id,
              uid: String(data.uid || uid),
              symbol: String(data.symbol || ''),
              timeframe: (data.timeframe as Timeframe) || '1h',
              action,
              entryPrice: Number(data.entryPrice) || 0,
              stopLoss: Number(data.stopLoss) || 0,
              tp1: Number(data.tp1) || 0,
              tp2: Number(data.tp2) || 0,
              tp3: Number(data.tp3) || 0,
              riskReward: Number(data.riskReward) || 0,
              source: String(data.source || ''),
              summary: String(data.summary || ''),
              createdAtMs: data.createdAt?.toMillis?.() ?? Date.now(),
            };
          })
          .sort((a, b) => b.createdAtMs - a.createdAtMs);
        setSavedSignals(items);
      },
      (err) => {
        if (isTransientFirestoreUnavailable(err)) {
          console.warn('Firestore temporarily unavailable while syncing saved signals; retrying in background.');
          return;
        }
        handleFirestoreError(err, OperationType.LIST, path);
      }
    );
    return unsub;
  }, [authReady, uid]);

  // Sync Chart Drawings
  useEffect(() => {
    if (!authReady || !uid) {
      setDrawings([]);
      return;
    }
    const path = `users/${uid}/drawings`;
    const q = query(collection(db, path), where('uid', '==', uid), limit(100));
    const unsub = onSnapshot(
      q,
      (snap) => {
        const items: ChartDrawingRecord[] = snap.docs.map((d) => {
          const data = d.data();
          return {
            id: d.id,
            uid: String(data.uid || uid),
            symbol: String(data.symbol || ''),
            timeframe: (data.timeframe as Timeframe) || '1h',
            kind: data.kind === 'horizontal' ? 'horizontal' : 'trendline',
            startTime: Number(data.startTime) || 0,
            startPrice: Number(data.startPrice) || 0,
            endTime: Number(data.endTime) || 0,
            endPrice: Number(data.endPrice) || 0,
            color: String(data.color || '#38bdf8'),
            label: String(data.label || ''),
          };
        });
        setDrawings(items);
      },
      (err) => {
        if (isTransientFirestoreUnavailable(err)) {
          console.warn('Firestore temporarily unavailable while syncing chart drawings; retrying in background.');
          return;
        }
        handleFirestoreError(err, OperationType.LIST, path);
      }
    );
    return unsub;
  }, [authReady, uid]);

  const toggleFavorite = useCallback(
    async (symbol: string) => {
      const upper = symbol.toUpperCase();
      const exists = favorites.includes(upper);
      if (!uid) {
        const next = exists ? favorites.filter((s) => s !== upper) : [...favorites, upper];
        setFavorites(next);
        try {
          localStorage.setItem(LOCAL_FAVS_KEY, JSON.stringify(next));
        } catch {
          // ignore
        }
        return;
      }
      if (!user?.emailVerified) return;
      const path = `users/${uid}/watchlist/${upper}`;
      try {
        if (exists) {
          await deleteDoc(doc(db, 'users', uid, 'watchlist', upper));
        } else {
          await setDoc(doc(db, 'users', uid, 'watchlist', upper), {
            uid,
            symbol: upper,
            note: '',
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
      } catch (err) {
        handleFirestoreError(err, exists ? OperationType.DELETE : OperationType.CREATE, path);
      }
    },
    [favorites, uid, user?.emailVerified]
  );

  const addJournalEntry = useCallback(
    async (input: {
      symbol: string;
      direction: 'LONG' | 'SHORT';
      timeframe: Timeframe;
      entryPrice: number;
      stopLoss: number;
      takeProfit: number;
      quantity: number;
      strategy: string;
      notes: string;
    }) => {
      if (!uid || !user?.emailVerified) {
        throw new Error('Sign in with a verified Google account to save journal entries.');
      }
      const path = `users/${uid}/journal`;
      try {
        await addDoc(collection(db, 'users', uid, 'journal'), {
          uid,
          symbol: input.symbol.toUpperCase().slice(0, 20),
          direction: input.direction,
          status: 'OPEN',
          timeframe: input.timeframe,
          entryPrice: input.entryPrice,
          stopLoss: input.stopLoss,
          takeProfit: input.takeProfit,
          quantity: input.quantity,
          pnl: 0,
          strategy: input.strategy.slice(0, 60),
          notes: input.notes.slice(0, 1200),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, path);
      }
    },
    [uid, user?.emailVerified]
  );

  const closeJournalEntry = useCallback(
    async (entry: JournalEntryRecord, exitPrice: number, notes?: string) => {
      if (!uid || !user?.emailVerified) return;
      const diff = entry.direction === 'LONG' ? exitPrice - entry.entryPrice : entry.entryPrice - exitPrice;
      const pnl = Number((diff * entry.quantity).toFixed(2));
      const path = `users/${uid}/journal/${entry.id}`;
      try {
        await updateDoc(doc(db, 'users', uid, 'journal', entry.id), {
          status: 'CLOSED',
          exitPrice,
          pnl,
          notes: (notes ?? entry.notes).slice(0, 1200),
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, path);
      }
    },
    [uid, user?.emailVerified]
  );

  const deleteJournalEntry = useCallback(
    async (id: string) => {
      if (!uid || !user?.emailVerified) return;
      const path = `users/${uid}/journal/${id}`;
      try {
        await deleteDoc(doc(db, 'users', uid, 'journal', id));
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, path);
      }
    },
    [uid, user?.emailVerified]
  );

  const saveSignal = useCallback(
    async (symbol: string, signal: SignalSetup, source: string) => {
      if (!uid || !user?.emailVerified) {
        throw new Error('Sign in with a verified Google account to save signals.');
      }
      const path = `users/${uid}/signals`;
      try {
        await addDoc(collection(db, 'users', uid, 'signals'), {
          uid,
          symbol: symbol.toUpperCase().slice(0, 20),
          timeframe: signal.timeframe,
          action: signal.action,
          entryPrice: signal.entryPrice,
          stopLoss: signal.stopLoss,
          tp1: signal.tp1,
          tp2: signal.tp2,
          tp3: signal.tp3,
          riskReward: signal.riskReward,
          source: source.slice(0, 80),
          summary: signal.rationale.slice(0, 800),
          createdAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, path);
      }
    },
    [uid, user?.emailVerified]
  );

  const deleteSavedSignal = useCallback(
    async (id: string) => {
      if (!uid || !user?.emailVerified) return;
      const path = `users/${uid}/signals/${id}`;
      try {
        await deleteDoc(doc(db, 'users', uid, 'signals', id));
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, path);
      }
    },
    [uid, user?.emailVerified]
  );

  const addDrawing = useCallback(
    async (drawing: Omit<ChartDrawingRecord, 'id' | 'uid'>) => {
      if (!uid || !user?.emailVerified) {
        return {
          ...drawing,
          id: `local-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          uid: 'local',
        };
      }
      const path = `users/${uid}/drawings`;
      try {
        const ref = await addDoc(collection(db, 'users', uid, 'drawings'), {
          uid,
          symbol: drawing.symbol.toUpperCase().slice(0, 20),
          timeframe: drawing.timeframe,
          kind: drawing.kind,
          startTime: drawing.startTime,
          startPrice: drawing.startPrice,
          endTime: drawing.endTime,
          endPrice: drawing.endPrice,
          color: drawing.color,
          label: drawing.label.slice(0, 60),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        return { ...drawing, id: ref.id, uid };
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, path);
      }
    },
    [uid, user?.emailVerified]
  );

  const deleteDrawing = useCallback(
    async (id: string) => {
      if (!uid || !user?.emailVerified || id.startsWith('local-')) return;
      const path = `users/${uid}/drawings/${id}`;
      try {
        await deleteDoc(doc(db, 'users', uid, 'drawings', id));
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, path);
      }
    },
    [uid, user?.emailVerified]
  );

  return {
    favorites,
    journal,
    journalLoading,
    savedSignals,
    drawings,
    toggleFavorite,
    addJournalEntry,
    closeJournalEntry,
    deleteJournalEntry,
    saveSignal,
    deleteSavedSignal,
    addDrawing,
    deleteDrawing,
  };
}
