// npm run share: opens a Cloudflare quick tunnel to the local API (port 4000), then starts Expo
// through its own tunnel with EXPO_PUBLIC_API_URL set to that API address. The app's login
// default and any saved tunnel/LAN address then point at today's tunnel
// (apps/mobile/src/services/defaultApiUrl.ts). Start the API first (npm run admin:local).
// Ctrl+C stops both.
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const mobileDir = fileURLToPath(new URL('../apps/mobile', import.meta.url));
const TUNNEL_RE = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/i;

const tunnel = spawn('cloudflared', ['tunnel', '--no-autoupdate', '--url', 'http://localhost:4000'], {
  stdio: ['ignore', 'pipe', 'pipe'],
});
let expo;

function stopAll(code = 0) {
  expo?.kill('SIGINT');
  tunnel.kill('SIGINT');
  process.exit(code);
}
process.on('SIGINT', () => stopAll(0));
process.on('SIGTERM', () => stopAll(0));

tunnel.on('error', (error) => {
  console.error(`Could not start cloudflared (${error.message}). Install it: brew install cloudflared`);
  process.exit(1);
});
tunnel.on('exit', (code) => {
  console.error(`cloudflared stopped (exit ${code}).`);
  stopAll(1);
});

const timeout = setTimeout(() => {
  console.error('No tunnel address from cloudflared after 60 s.');
  stopAll(1);
}, 60_000);

function onTunnelOutput(chunk) {
  if (expo) return;
  const match = TUNNEL_RE.exec(chunk.toString());
  if (!match) return;
  clearTimeout(timeout);
  const apiUrl = match[0];
  console.log(`\nAPI tunnel: ${apiUrl}\nStarting Expo with EXPO_PUBLIC_API_URL=${apiUrl}\n`);
  expo = spawn('npx', ['expo', 'start', '--tunnel', '--clear'], {
    cwd: mobileDir,
    stdio: 'inherit',
    env: { ...process.env, EXPO_PUBLIC_API_URL: apiUrl },
  });
  expo.on('exit', (code) => stopAll(code ?? 0));
}
tunnel.stdout.on('data', onTunnelOutput);
tunnel.stderr.on('data', onTunnelOutput);
