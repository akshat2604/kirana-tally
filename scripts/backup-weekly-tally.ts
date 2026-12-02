// Weekly Tally XML backup for one shop.
//
// Calls the read-only export endpoints and writes dated XML files:
//   <BACKUP_DIR>/masters.xml   (GET /api/shops/:shopId/tally/export-masters)
//   <BACKUP_DIR>/vouchers.xml  (GET /api/shops/:shopId/tally/export-vouchers)
//
// Required env:
//   API_BASE_URL  e.g. https://kiran-api-xxxxx.ondigitalocean.app
//   API_TOKEN     Bearer token from POST /api/auth/verify-otp (any role can read)
//   SHOP_ID       e.g. shop-demo-rajasthan
// Optional env:
//   BACKUP_DIR    output directory (default ./backups/<YYYY-MM-DD>)
//
// Usage:  API_BASE_URL=... API_TOKEN=... SHOP_ID=... npx tsx scripts/backup-weekly-tally.ts
// Never passes markExported, so the backup does not change export state.
// TODO: email the files to the owner (not implemented yet; see docs/DEPLOY.md).

import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { loadResolvedConfig } from '../apps/api/src/platform/config/index.js';

// Settings come from the config loader (ADR 0005): scripts.weeklyTallyBackup.* and database.backup.dir (loaded inside main).
function required(name: string, value: string | undefined): string {
  if (!value) {
    console.error(`Missing required setting ${name}`);
    process.exit(1);
  }
  return value;
}

function localDateStamp(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

async function fetchXml(baseUrl: string, token: string, path: string) {
  const response = await fetch(`${baseUrl}${path}`, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/xml',
    },
  });
  if (!response.ok) {
    const body = await response.text().catch(() => '');
    throw new Error(`GET ${path} failed (${response.status}): ${body.slice(0, 300)}`);
  }
  return response.text();
}

async function main() {
  const { settings } = loadResolvedConfig();
  const w = settings.scripts.weeklyTallyBackup;
  const baseUrl = required('API_BASE_URL', w.apiBaseUrl).replace(/\/+$/, '');
  const token = required('API_TOKEN', w.apiToken);
  const shopId = required('SHOP_ID', w.shopId);
  const outDir = resolve(settings.database.backup.dir || join('backups', localDateStamp()));

  await mkdir(outDir, { recursive: true });

  const shopPath = `/api/shops/${encodeURIComponent(shopId)}/tally`;
  const masters = await fetchXml(baseUrl, token, `${shopPath}/export-masters`);
  await writeFile(join(outDir, 'masters.xml'), masters, 'utf8');
  console.log(`Wrote ${join(outDir, 'masters.xml')} (${masters.length} chars)`);

  const vouchers = await fetchXml(baseUrl, token, `${shopPath}/export-vouchers`);
  await writeFile(join(outDir, 'vouchers.xml'), vouchers, 'utf8');
  console.log(`Wrote ${join(outDir, 'vouchers.xml')} (${vouchers.length} chars)`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
