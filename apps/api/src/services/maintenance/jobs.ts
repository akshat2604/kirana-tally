import type { JobRuntime } from '../../platform/jobs/index.js';
import type { VoiceLogStoreWithAudio } from '../voiceLogStore.js';

const DAY_MS = 86_400_000;
/** Login attempts older than this are useless: the OTP limits only look back an hour. */
const AUTH_ATTEMPT_KEEP_DAYS = 2;

export interface MaintenanceOptions {
  voiceLog?: VoiceLogStoreWithAudio | undefined;
  keepDoneDays: number;
  now?: () => Date;
}

/**
 * `prune.daily`: removes finished jobs older than `keepDoneDays`, login attempts older than 2 days
 * and old voice audio (the per-shop cap, pinned recordings kept). Safe to run again: a second run
 * finds nothing more to delete.
 */
export function registerMaintenanceJobs(jobs: JobRuntime, opts: MaintenanceOptions): void {
  const now = opts.now ?? (() => new Date());
  jobs.register('prune.daily', async (_job, { repo, log }) => {
    const t = now().getTime();
    const doneJobs = await repo.pruneJobs(new Date(t - opts.keepDoneDays * DAY_MS).toISOString());
    const attempts = await repo.pruneAuthAttempts(new Date(t - AUTH_ATTEMPT_KEEP_DAYS * DAY_MS).toISOString());
    let audio = 0;
    if (opts.voiceLog) {
      for (const shop of await repo.listShops()) {
        try {
          audio += await opts.voiceLog.pruneAudio(shop.id);
        } catch (error) {
          log(`prune.daily: audio prune failed for ${shop.id}: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
    }
    log(`prune.daily: ${doneJobs} jobs, ${attempts} login attempts, ${audio} audio files removed`);
  });
}
