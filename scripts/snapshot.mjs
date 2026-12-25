// Saves a dated copy of real transactions so the page still works when live sources are down.
// Run: node scripts/snapshot.mjs
import { writeFile, mkdir } from 'node:fs/promises';
import { fetchRecent, fetchTransaction } from '../src/data.js';
import { parseTransaction } from '../src/parse.js';
import { describe } from '../src/classify.js';
import { computeTxid } from '../src/txid.js';

const WANTED = ['shielded', 'in', 'out', 'open'];
const recent = await fetchRecent(100);
const examples = {};
const pool = recent.items.filter((t) => t.kind !== 'mined' && t.size < 40000);
for (const kind of WANTED) {
  // Prefer a normal-sized example of each kind: enough to look at, not so big it drags.
  const target = { open: 900, shielded: 9200, in: 9500, out: 9500 }[kind];
  const candidates = pool.filter((t) => t.kind === kind).sort((a, b) => Math.abs(a.size - target) - Math.abs(b.size - target));
  for (const c of candidates) {
    const got = await fetchTransaction(c.txid);
    const tx = parseTransaction(got.hex);
    // Only keep formats whose id the page can recompute.
    if (tx.version > 6 || computeTxid(tx) !== c.txid || describe(tx, got).kind !== kind) continue;
    examples[kind] = got;
    break;
  }
  if (!examples[kind]) console.warn('no recent example for', kind);
}
const missing = WANTED.filter((k) => !examples[k]);
if (missing.length) throw new Error('not saving: missing ' + missing.join(', ') + '. Try again in a few minutes.');

await mkdir(new URL('../data/', import.meta.url), { recursive: true });
await writeFile(
  new URL('../data/snapshot.json', import.meta.url),
  JSON.stringify({ takenAt: new Date().toISOString(), source: recent.source, recent: recent.items, examples }, null, 1) + '\n',
);
console.log('saved', recent.items.length, 'recent transactions and', Object.keys(examples).join(', '));
