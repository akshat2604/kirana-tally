import { useEffect } from 'react';
import { AppState } from 'react-native';
import { startAutoSync } from '../../services/autoSync';
import type { StoreCore } from './types';

/** Syncs silently while a real (not demo) login is active. */
export function useAutoSync(core: StoreCore, syncNow: () => Promise<void>): void {
  const { isReady, snapshot } = core;
  const token = snapshot.session && !snapshot.session.isDemoMode ? snapshot.session.token : undefined;

  useEffect(() => {
    if (!isReady || !token) return;
    return startAutoSync({
      sync: syncNow,
      currentState: () => AppState.currentState ?? 'active',
      onStateChange: (listener) => AppState.addEventListener('change', listener),
    });
  }, [isReady, token, syncNow]);
}
