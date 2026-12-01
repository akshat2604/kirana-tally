// Automatic sync (owner, 2026-12-01): when the app opens, when it returns to the front, and every
// few minutes while it is in use. Pure (no React Native imports) so it runs under vitest.

export const AUTO_SYNC_INTERVAL_MS = 150_000;

export function startAutoSync(deps: {
  sync: () => Promise<void>;
  /** React Native AppState: 'active' means the app is in front. */
  currentState: () => string;
  onStateChange: (listener: (state: string) => void) => { remove: () => void };
  intervalMs?: number;
}): () => void {
  // Silent: a failed sync is shown by the sync status, and the next trigger tries again.
  const run = () => void deps.sync().catch(() => {});
  run();
  const subscription = deps.onStateChange((state) => {
    if (state === 'active') run();
  });
  const timer = setInterval(() => {
    if (deps.currentState() === 'active') run();
  }, deps.intervalMs ?? AUTO_SYNC_INTERVAL_MS);
  return () => {
    clearInterval(timer);
    subscription.remove();
  };
}

/**
 * Wraps a task so it never runs twice at once (two syncs could send a queued recording twice).
 * A call made while it runs asks for one more run afterwards, so work queued meanwhile still goes.
 */
export function singleFlight(task: () => Promise<void>): () => Promise<void> {
  let current: Promise<void> | null = null;
  let again = false;
  return () => {
    if (current) {
      again = true;
      return current;
    }
    current = (async () => {
      try {
        do {
          again = false;
          await task();
        } while (again);
      } finally {
        current = null;
      }
    })();
    return current;
  };
}
