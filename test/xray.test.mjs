// Fixtures are real mainnet transactions saved on 24 December 2026, with the values a block explorer
// decoded for them. The BLAKE2b vectors were produced with Python's hashlib.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseTransaction, hexToBytes, bytesToHex, KINDS } from '../src/parse.js';
import { computeTxid } from '../src/txid.js';
import { blake2b256 } from '../src/blake2b.js';
import { describe, strangerAnswers, formatZec, tAddress, TYPES } from '../src/classify.js';
import { layout } from '../src/film.js';

const load = (p) => JSON.parse(readFileSync(new URL(p, import.meta.url)));
const real = load('./fixtures/real.json');
const snapshot = load('../data/snapshot.json');

test('BLAKE2b-256 with personalisation matches Python', () => {
  for (const v of load('./fixtures/blake2b.json')) {
    const data = Uint8Array.from({ length: v.len }, (_, i) => (i * 7 + 3) % 256);
    assert.equal(bytesToHex(blake2b256(data, v.person)), v.hex, 'length ' + v.len);
  }
});

test('every byte of each real transaction is accounted for exactly once', () => {
  for (const f of real) {
    const tx = parseTransaction(f.hex);
    let at = 0;
    for (const s of tx.spans) {
      assert.equal(s.start, at, f.txid);
      assert.ok(KINDS[s.kind], s.kind);
      at = s.end;
    }
    assert.equal(at, f.size, f.txid);
  }
});

test('values, counts and fee agree with the explorer', () => {
  for (const f of real) {
    const tx = parseTransaction(f.hex);
    const d = describe(tx, f);
    assert.deepEqual([String(tx.sapling.valueBalance), tx.sapling.spends.length, tx.sapling.outputs.length], [f.sapling[0], f.sapling[1], f.sapling[2]], f.txid);
    assert.deepEqual([String(tx.orchard.valueBalance), tx.orchard.actions.length], f.orchard, f.txid);
    assert.deepEqual([String(tx.ironwood.valueBalance), tx.ironwood.actions.length], f.ironwood, f.txid);
    assert.equal(tx.coinbase, f.coinbase, f.txid);
    if (!f.coinbase) assert.equal(String(d.fee), String(f.fee), 'fee of ' + f.txid);
  }
});

test('transparent addresses and amounts agree with the explorer', async () => {
  let checked = 0;
  for (const f of real) {
    const { vout } = parseTransaction(f.hex).transparent;
    for (const [i, out] of vout.entries()) {
      const address = await tAddress(out.script);
      if (!address) continue;
      assert.equal(address, f.outputs[i].address);
      assert.equal(String(out.value), String(f.outputs[i].value));
      checked += 1;
    }
  }
  assert.ok(checked > 3);
});

test('version 5 and 6 transaction ids rebuild from the bytes', () => {
  const versions = new Set();
  for (const f of real) {
    const tx = parseTransaction(f.hex);
    if (tx.version === 7) { assert.equal(computeTxid(tx), null); continue; }
    versions.add(tx.version);
    assert.equal(computeTxid(tx), f.txid);
  }
  assert.deepEqual([...versions].sort(), [5, 6]);
});

test('changing an amount or a note changes the id; changing a proof does not', () => {
  const example = snapshot.examples.shielded;
  const flipped = (kind, match = /./) => {
    const bytes = hexToBytes(example.hex);
    const span = parseTransaction(bytes).spans.find((s) => s.kind === kind && match.test(s.label));
    bytes[span.start] ^= 1;
    return computeTxid(parseTransaction(bytes));
  };
  assert.notEqual(flipped('public', /amount/), example.txid);
  assert.notEqual(flipped('locked'), example.txid);
  assert.equal(flipped('proof'), example.txid);
  assert.equal(flipped('sig'), example.txid);
});

test('the four saved examples are what they say they are', () => {
  for (const [kind, record] of Object.entries(snapshot.examples)) {
    const tx = parseTransaction(record.hex);
    const d = describe(tx, record);
    assert.equal(d.kind, kind);
    assert.ok(TYPES[kind]);
    assert.equal(computeTxid(tx), record.txid);
  }
});

test('a fully shielded example keeps sender, receiver, amount and memo sealed', () => {
  const record = snapshot.examples.shielded;
  const tx = parseTransaction(record.hex);
  const answers = Object.fromEntries(strangerAnswers(tx, describe(tx, record)).map((r) => [r.q, r.state]));
  assert.equal(answers['Who sent it?'], 'hidden');
  assert.equal(answers['Who got it?'], 'hidden');
  assert.equal(answers['How much?'], 'hidden');
  assert.equal(answers['What did the memo say?'], 'hidden');
  assert.equal(answers['What was the fee?'], 'seen');
});

test('broken input is refused, not guessed at', () => {
  const hex = snapshot.examples.open.hex;
  assert.throws(() => parseTransaction(hex.slice(0, -2)), /ends early/);
  assert.throws(() => parseTransaction(hex + '00'), /left over/);
  assert.throws(() => parseTransaction('04000080' + hex.slice(8)), /version 4/);
  assert.throws(() => parseTransaction('xyz'), /not hex/);
});

test('amounts print exactly', () => {
  assert.equal(formatZec(1n), '0.00000001 ZEC');
  assert.equal(formatZec(100000000n), '1 ZEC');
  assert.equal(formatZec(-123456789012345n), '-1,234,567.89012345 ZEC');
});

test('the film always fits its box', () => {
  for (const total of [1, 250, 9166, 120000]) {
    for (const [w, h] of [[150, 170], [358, 460], [1000, 440]]) {
      const box = layout(total, w, h);
      assert.ok(box.cols * box.rows >= total);
      assert.ok(box.height <= h + 1);
    }
  }
});
