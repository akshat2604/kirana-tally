/**
 * @kirana/knowledge — everything that learns from a shop's data.
 *
 * Boundary rules (so this can move to its own repo):
 * - Depends only on @kirana/shared. Never imports from apps/api or apps/mobile.
 * - Storage is reached through the small interfaces in ./ports.ts; apps/api implements them.
 * - Modules: voice training log (./voice-log/), knowledge base (./kb/), recommendations (./reco/).
 */
export * from './ports.js';
export * from './voice-log/index.js';
export * from './kb/index.js';
export * from './reco/index.js';
