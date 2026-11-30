// Pure auth / language snapshot transitions. No React, no React Native.
import type { Shop } from '@kirana/shared';
import { createDemoSnapshot } from '../../data/demoShop';
import { createEmptySnapshot } from '../../db/storage';
import type { Language } from '../../i18n';
import type { AppPersistedSnapshot, AuthSession, DeviceRole } from '../../types';

/** The session when it talks to a real server (not the offline demo shop); otherwise null. */
export function liveSession(snapshot: AppPersistedSnapshot): AuthSession | null {
  return snapshot.session && !snapshot.session.isDemoMode ? snapshot.session : null;
}

export function withLanguage(snapshot: AppPersistedSnapshot, lang: Language): AppPersistedSnapshot {
  return { ...snapshot, language: lang };
}

export interface VerifyOtpResponseLike {
  token: string;
  user: { id: string; phone: string };
  deviceId?: string;
  role: DeviceRole;
  shopId: string;
}

export function buildAuthSession(
  res: VerifyOtpResponseLike,
  apiBaseUrl: string,
  fallbackDeviceId: string,
): AuthSession {
  return {
    token: res.token,
    userId: res.user.id,
    phone: res.user.phone,
    deviceId: res.deviceId || fallbackDeviceId,
    role: res.role,
    shopId: res.shopId,
    isDemoMode: false,
    apiBaseUrl,
  };
}

/** Snapshot a fresh login starts from, before the first sync. */
export function loginInitialSnapshot(
  language: Language,
  session: AuthSession,
  shop: Shop,
): AppPersistedSnapshot {
  return { ...createEmptySnapshot(), language, session, shop };
}

export function demoModeSnapshot(role: DeviceRole, language: Language): AppPersistedSnapshot {
  const demo = createDemoSnapshot(role);
  demo.language = language;
  return demo;
}

export function loggedOutSnapshot(language: Language): AppPersistedSnapshot {
  const empty = createEmptySnapshot();
  empty.language = language;
  return empty;
}
