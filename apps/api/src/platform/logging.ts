import { captureServerError } from './sentry.js';

/**
 * Structured log line for errors in background work (no request is open to report them to).
 *
 * Logs the error's name and code only, plus the caller's context (ids such as a shop or invoice
 * id). Never the error message, request bodies, names or phone numbers: messages can carry
 * customer data.
 */
export function logBackground(error: unknown, context: Record<string, string>): void {
  const code =
    error && typeof error === 'object' && typeof (error as { code?: unknown }).code === 'string'
      ? (error as { code: string }).code
      : undefined;
  const name = error instanceof Error ? error.name : typeof error;
  captureServerError(error, {
    ...(context['shopId'] ? { shopId: context['shopId'] } : {}),
    route: context['route'] ?? context['job'] ?? 'background',
  });
  console.error(
    JSON.stringify({
      level: 'error',
      event: 'background_error',
      time: new Date().toISOString(),
      errorName: name,
      ...(code ? { errorCode: code } : {}),
      ...context,
    }),
  );
}
