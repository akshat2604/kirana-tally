/**
 * Storage and clock interfaces the knowledge service needs. apps/api implements them on top of
 * its repository; tests use in-memory fakes. Add to these interfaces rather than importing
 * anything from apps/*.
 */
export interface Clock {
  now(): Date;
}

export const systemClock: Clock = { now: () => new Date() };
