import React, { createContext, useContext, useEffect, useState } from 'react';
import { onAuthStateChanged, User } from 'firebase/auth';
import { doc, getDoc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import {
  auth,
  db,
  handleFirestoreError,
  isTransientFirestoreUnavailable,
  OperationType,
  signInWithGoogle,
  signOutUser,
  testConnection,
} from '../lib/firebase';
import type { Timeframe, UserPreferences } from '../types/trading';

const DEFAULT_PREFS: UserPreferences = {
  defaultTimeframe: '1h',
  defaultSymbol: 'BTCUSDT',
  showVolume: true,
  showEma20: true,
  showEma50: true,
  showEma200: false,
  showRsi: true,
  showSmc: true,
};

interface FirebaseContextValue {
  user: User | null;
  authReady: boolean;
  preferences: UserPreferences;
  signIn: () => Promise<void>;
  signOut: () => Promise<void>;
  updatePreferences: (patch: Partial<UserPreferences>) => Promise<void>;
  authError: string | null;
}

const FirebaseContext = createContext<FirebaseContextValue | null>(null);

const PREFS_STORAGE_KEY = 'trade-tracker-preferences-v1';

function loadLocalPrefs(): UserPreferences {
  try {
    const raw = localStorage.getItem(PREFS_STORAGE_KEY);
    if (!raw) return DEFAULT_PREFS;
    const parsed = JSON.parse(raw) as Partial<UserPreferences>;
    return { ...DEFAULT_PREFS, ...parsed };
  } catch {
    return DEFAULT_PREFS;
  }
}

export const FirebaseProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [preferences, setPreferences] = useState<UserPreferences>(loadLocalPrefs);
  const [authError, setAuthError] = useState<string | null>(null);

  useEffect(() => {
    void testConnection();
    const unsubscribe = onAuthStateChanged(auth, async (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);

      if (nextUser) {
        try {
          const profilePath = `users/${nextUser.uid}`;
          const profileRef = doc(db, 'users', nextUser.uid);
          const snap = await getDoc(profileRef);
          if (snap.exists()) {
            const data = snap.data();
            const merged: UserPreferences = {
              defaultTimeframe: (data.defaultTimeframe as Timeframe) || DEFAULT_PREFS.defaultTimeframe,
              defaultSymbol: typeof data.defaultSymbol === 'string' ? data.defaultSymbol : DEFAULT_PREFS.defaultSymbol,
              showVolume: typeof data.showVolume === 'boolean' ? data.showVolume : DEFAULT_PREFS.showVolume,
              showEma20: typeof data.showEma20 === 'boolean' ? data.showEma20 : DEFAULT_PREFS.showEma20,
              showEma50: typeof data.showEma50 === 'boolean' ? data.showEma50 : DEFAULT_PREFS.showEma50,
              showEma200: typeof data.showEma200 === 'boolean' ? data.showEma200 : DEFAULT_PREFS.showEma200,
              showRsi: typeof data.showRsi === 'boolean' ? data.showRsi : DEFAULT_PREFS.showRsi,
              showSmc: typeof data.showSmc === 'boolean' ? data.showSmc : DEFAULT_PREFS.showSmc,
            };
            setPreferences(merged);
            localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(merged));
          } else if (nextUser.emailVerified) {
            const local = loadLocalPrefs();
            const displayName = (nextUser.displayName || 'Trader').slice(0, 100);
            const profilePayload: Record<string, unknown> = {
              uid: nextUser.uid,
              displayName,
              defaultTimeframe: local.defaultTimeframe,
              defaultSymbol: local.defaultSymbol,
              showVolume: local.showVolume,
              showEma20: local.showEma20,
              showEma50: local.showEma50,
              showEma200: local.showEma200,
              showRsi: local.showRsi,
              showSmc: local.showSmc,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            };
            if (nextUser.photoURL && nextUser.photoURL.length <= 500) {
              profilePayload.photoURL = nextUser.photoURL;
            }
            await setDoc(profileRef, profilePayload);

            if (nextUser.email) {
              const privateRef = doc(db, 'users', nextUser.uid, 'private', 'info');
              await setDoc(privateRef, {
                uid: nextUser.uid,
                email: nextUser.email.slice(0, 254),
                createdAt: serverTimestamp(),
                updatedAt: serverTimestamp(),
              });
            }
          } else {
            console.warn('Signed-in account email is not verified; Firestore profile write deferred.', profilePath);
          }
        } catch (err) {
          if (isTransientFirestoreUnavailable(err)) {
            console.warn('Firestore temporarily unavailable; using local cached preferences until reconnected.');
          } else {
            console.error('Failed loading user profile:', err);
          }
        }
      }
    });
    return () => unsubscribe();
  }, []);

  const signIn = async () => {
    setAuthError(null);
    try {
      await signInWithGoogle();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Sign-in failed.';
      setAuthError(msg);
      throw err;
    }
  };

  const signOut = async () => {
    setAuthError(null);
    await signOutUser();
  };

  const updatePreferences = async (patch: Partial<UserPreferences>) => {
    const next: UserPreferences = { ...preferences, ...patch };
    setPreferences(next);
    try {
      localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage quota issues
    }
    if (user && user.emailVerified) {
      const path = `users/${user.uid}`;
      try {
        await updateDoc(doc(db, 'users', user.uid), {
          defaultTimeframe: next.defaultTimeframe,
          defaultSymbol: next.defaultSymbol,
          showVolume: next.showVolume,
          showEma20: next.showEma20,
          showEma50: next.showEma50,
          showEma200: next.showEma200,
          showRsi: next.showRsi,
          showSmc: next.showSmc,
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, path);
      }
    }
  };

  return (
    <FirebaseContext.Provider
      value={{ user, authReady, preferences, signIn, signOut, updatePreferences, authError }}
    >
      {children}
    </FirebaseContext.Provider>
  );
};

export function useFirebase(): FirebaseContextValue {
  const ctx = useContext(FirebaseContext);
  if (!ctx) throw new Error('useFirebase must be used inside FirebaseProvider');
  return ctx;
}
