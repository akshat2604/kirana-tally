import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Shop } from '@kirana/shared';
import { MockTallyMasterSource } from '../apps/api/src/services/tallyMasterSource.js';

/**
 * Writes the demo Tally "All Masters" export that the seeded demo shop imports, so the
 * sample file a user imports through the app's Tally screen matches the seed data.
 */
const outPath = resolve(
  __dirname,
  '../packages/tally-xml/samples/demo-rajasthan-kirana-masters.xml',
);

const demoShop: Shop = {
  id: 'shop-demo-rajasthan',
  name: 'Shree Ganesh Kirana & General Store',
  tallyCompanyName: 'Shree Ganesh Kirana Store',
  gstin: '08ABCDE1234F1Z5',
  stateCode: '08',
  stateName: 'Rajasthan',
  gstMode: 'REGULAR',
  tallyCashMode: 'INDIVIDUAL',
  phone: '+919829012345',
};

async function main(): Promise<void> {
  const xml = await new MockTallyMasterSource().fetchMastersXml(demoShop);
  writeFileSync(outPath, xml, 'utf8');
  console.log(`Wrote demo Tally masters (${xml.length} bytes) to ${outPath}`);
}

main().catch((err: unknown) => {
  console.error(err);
  process.exitCode = 1;
});
