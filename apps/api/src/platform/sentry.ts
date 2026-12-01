import * as Sentry from '@sentry/node';
import type { Event, StackFrame } from '@sentry/node';

/**
 * Error reporting, off unless SENTRY_DSN is set. Events are scrubbed before they leave the
 * server: no request bodies, messages, names, query strings or breadcrumbs (they can carry
 * customer data). Only error types, stack frames, request id, shop id, route and user id remain.
 */

let active = false;

const KEPT_TAGS = ['requestId', 'shopId', 'route'];
const KEPT_HEADERS = ['user-agent', 'x-request-id'];
const KEPT_CONTEXTS = ['runtime', 'os'];

export function scrubEvent(event: Event): Event {
  // Allowlist: build the output from scratch so any field not named here is dropped.
  const out: Event = {};
  if (event.event_id !== undefined) out.event_id = event.event_id;
  if (event.timestamp !== undefined) out.timestamp = event.timestamp;
  if (event.platform !== undefined) out.platform = event.platform;
  if (event.level !== undefined) out.level = event.level;
  if (event.release !== undefined) out.release = event.release;
  if (event.environment !== undefined) out.environment = event.environment;
  if (event.sdk !== undefined) out.sdk = event.sdk;

  if (event.exception?.values) {
    out.exception = {
      values: event.exception.values.map((v) => {
        const kept: { type?: string; stacktrace?: { frames: StackFrame[] } } = {};
        if (v.type !== undefined) kept.type = v.type;
        if (v.stacktrace?.frames) {
          kept.stacktrace = {
            frames: v.stacktrace.frames.map((f) => {
              const { vars: _vars, ...rest } = f;
              return rest;
            }),
          };
        }
        return kept;
      }),
    };
  }

  if (event.tags) {
    out.tags = Object.fromEntries(
      Object.entries(event.tags).filter(([k]) => KEPT_TAGS.includes(k)),
    );
  }
  if (event.user) {
    out.user = event.user.id !== undefined ? { id: event.user.id } : {};
  }
  if (event.contexts) {
    out.contexts = Object.fromEntries(
      Object.entries(event.contexts).filter(([k]) => KEPT_CONTEXTS.includes(k)),
    );
  }
  if (event.request) {
    const headers = Object.fromEntries(
      Object.entries(event.request.headers ?? {}).filter(([k]) =>
        KEPT_HEADERS.includes(k.toLowerCase()),
      ),
    );
    const req: NonNullable<Event['request']> = { headers };
    if (event.request.method) req.method = event.request.method;
    if (event.request.url) req.url = event.request.url.split(/[?#]/)[0] ?? '';
    out.request = req;
  }
  return out;
}

/** Starts Sentry when a DSN is given. Returns whether it is on. */
export function initSentry(dsn: string | undefined, release?: string): boolean {
  if (!dsn) return false;
  Sentry.init({
    dsn,
    ...(release ? { release } : {}),
    maxBreadcrumbs: 0,
    tracesSampleRate: 0,
    beforeSend: (event) => scrubEvent(event) as typeof event,
    beforeBreadcrumb: () => null,
  });
  active = true;
  return true;
}

/** Reports a server-side failure (5xx or background). No-op when Sentry is off. */
export function captureServerError(
  error: unknown,
  tags: { requestId?: string; shopId?: string; route?: string },
): void {
  if (!active) return;
  try {
    Sentry.withScope((scope) => {
      for (const [k, v] of Object.entries(tags)) if (v) scope.setTag(k, v);
      Sentry.captureException(error);
    });
  } catch {
    // reporting must never break the request
  }
}
