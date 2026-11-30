/**
 * Scores the shop's practice bills (HELD_PRACTICE) against the real Tally sales in a
 * Transactions.xml export.
 *
 *   npm run kacha:score -- --shop <shopId> <Transactions.xml>
 *
 * Uses DATABASE_URL from the environment (same repository as the API). Prints counts and numbers
 * only; customer names are never printed.
 */
import { readFile } from 'node:fs/promises';
import { parseTallyTransactionsXml } from '@kirana/tally-xml';
import { loadConfig } from '../src/config.js';
import { createRepository } from '../src/db/index.js';
import { scoreAgainstTally } from '../src/services/kachaScore.js';

function usage(message?: string): never {
  if (message) console.error(message);
  console.error('Usage: npm run kacha:score -- --shop <shopId> <Transactions.xml>');
  process.exit(2);
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const shopFlag = args.indexOf('--shop');
  if (shopFlag === -1 || !args[shopFlag + 1]) usage('Missing --shop <shopId>');
  const shopId = args[shopFlag + 1]!;
  const files = args.filter((_, i) => i !== shopFlag && i !== shopFlag + 1);
  if (files.length !== 1) usage('Expected one file: <Transactions.xml>');
  const transactionsPath = files[0]!;

  const transactionsXml = await readFile(transactionsPath);
  const vouchers = parseTallyTransactionsXml(transactionsXml).filter(
    (voucher) => /^sales/i.test(voucher.voucherType),
  );

  const repo = await createRepository(loadConfig());
  try {
    const shop = await repo.getShop(shopId);
    if (!shop) throw new Error(`Shop "${shopId}" not found`);

    const held = await repo.listTallySyncEvents(shopId, {
      entityType: 'INVOICE',
      status: 'HELD_PRACTICE',
    });
    const heldIds = new Set(held.map((event) => event.entityId));
    const invoices = (await repo.listInvoices(shopId)).filter((invoice) =>
      heldIds.has(invoice.id),
    );

    const parties = await repo.listParties(shopId);
    const partyTallyNames = Object.fromEntries(parties.map((party) => [party.id, party.tallyName]));

    const rows = scoreAgainstTally(invoices, vouchers, partyTallyNames);
    const matchedRows = rows.filter((row) => row.matched);
    const lineTotal = rows.reduce((sum, row) => sum + row.lineAccuracy, 0);
    const exactBills = rows.filter(
      (row) => row.matched && row.lineAccuracy === 1 && row.totalDiffPaise === 0,
    ).length;

    for (const row of rows) {
      console.log(
        JSON.stringify({
          invoiceId: row.invoiceId,
          tallyVoucherNumber: row.tallyVoucherNumber ?? null,
          matched: row.matched,
          lineAccuracy: Number(row.lineAccuracy.toFixed(3)),
          totalDiffPaise: row.totalDiffPaise,
          diffs: row.diffs,
        }),
      );
    }

    const pct = (n: number, d: number): string => (d === 0 ? 'n/a' : `${((100 * n) / d).toFixed(1)}%`);
    console.log(
      JSON.stringify(
        {
          practiceBills: rows.length,
          tallySalesVouchers: vouchers.length,
          matchedToTally: matchedRows.length,
          unmatched: rows.length - matchedRows.length,
          overallLineAccuracy: pct(lineTotal, rows.length),
          exactBillRate: pct(exactBills, rows.length),
        },
        null,
        2,
      ),
    );
  } finally {
    await repo.close();
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
