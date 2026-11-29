/** Port the Kiran API listens on (apps/api PORT default). */
export const API_PORT = 4000;

/** Used when the dev-server host is unknown (e.g. a standalone build): the Simulator can reach the Mac this way. */
export const FALLBACK_API_URL = `http://localhost:${API_PORT}`;

/**
 * Picks the API URL from the Expo dev server's host (`Constants.expoConfig.hostUri`, e.g.
 * "192.168.1.12:8083"). The phone/simulator already loads the app's code from that machine,
 * so the API on the same machine is reachable at the same address. Saves testers from
 * typing their Mac's LAN IP, which changes between networks.
 */
export function apiUrlFromDevHost(hostUri: string | null | undefined): string {
  if (!hostUri) return FALLBACK_API_URL;
  const withoutScheme = hostUri.replace(/^[a-z]+:\/\//i, '');
  const hostPort = withoutScheme.split('/')[0] ?? '';
  // IPv6 "[::1]:8081" or "host:8081" -> host
  const host = hostPort.startsWith('[')
    ? hostPort.slice(0, hostPort.indexOf(']') + 1)
    : hostPort.split(':')[0];
  if (!host) return FALLBACK_API_URL;
  // Tunnels (exp.direct / ngrok) don't forward the API port.
  if (/\.(exp\.direct|ngrok\.io|ngrok-free\.app)$/i.test(host)) return FALLBACK_API_URL;
  return `http://${host}:${API_PORT}`;
}
