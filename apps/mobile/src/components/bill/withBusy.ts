/**
 * Runs `task` with a busy flag set. The flag is always cleared afterwards, whether the task
 * resolves, rejects or throws, so a failed request can never leave a spinner stuck on screen.
 */
export async function withBusy<T>(setBusy: (busy: boolean) => void, task: () => Promise<T>): Promise<T> {
  setBusy(true);
  try {
    return await task();
  } finally {
    setBusy(false);
  }
}
