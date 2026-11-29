#!/usr/bin/env node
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
// Usage:  API_BASE_URL=... API_TOKEN=... SHOP_ID=... node scripts/backup-weekly-tally.mjs
// Never passes markExported, so the backup does not change export state.
// TODO: email the files to the owner (not implemented yet; see docs/DEPLOY.md).

import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

function requireEnv(name) {
  const value = process.env[name]?.trim();
  if (!value) {
    console.error(`Missing required env var ${name}`);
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

async function fetchXml(baseUrl, token, path) {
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
  const baseUrl = requireEnv('API_BASE_URL').replace(/\/+$/, '');
  const token = requireEnv('API_TOKEN');
  const shopId = requireEnv('SHOP_ID');
  const outDir = resolve(
    process.env.BACKUP_DIR?.trim() || join('backups', localDateStamp()),
  );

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
