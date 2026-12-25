// Recomputes the transaction id from the raw bytes (ZIP 244 for v5, ZIP 229 for v6),
// so the page can tell you the bytes really belong to the id you asked for.
import { blake2b256 } from './blake2b.js';
import { bytesToHex } from './parse.js';

function concat(parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

// Every hash keeps its children, so the page can show the whole tree.
function hash(name, parts = [], person = name) {
  const data = concat(parts.map((p) => p.digest ?? p));
  return { name, digest: blake2b256(data, person), children: parts.filter((p) => p.digest), bytes: data.length };
}

function le(value, width) {
  let v = BigInt.asUintN(width * 8, BigInt(value));
  const out = new Uint8Array(width);
  for (let i = 0; i < width; i++) { out[i] = Number(v & 0xffn); v >>= 8n; }
  return out;
}

function compactSize(n) {
  if (n < 253) return Uint8Array.of(n);
  if (n <= 0xffff) return concat([Uint8Array.of(253), le(n, 2)]);
  return concat([Uint8Array.of(254), le(n, 4)]);
}

function transparentDigest(t) {
  if (!t.vin.length && !t.vout.length) return hash('ZTxIdTranspaHash');
  return hash('ZTxIdTranspaHash', [
    hash('ZTxIdPrevoutHash', t.vin.map((i) => i.prevout)),
    hash('ZTxIdSequencHash', t.vin.map((i) => i.sequence)),
    hash('ZTxIdOutputsHash', t.vout.flatMap((o) => [le(o.value, 8), compactSize(o.script.length), o.script])),
  ]);
}

function saplingDigest(s, v6) {
  if (!s.spends.length && !s.outputs.length) return hash('ZTxIdSaplingHash');
  const spends = s.spends.length
    ? hash('ZTxIdSSpendsHash', [
      hash('ZTxIdSSpendCHash', s.spends.map((x) => x.nullifier)),
      hash(v6 ? 'ZTxIdSSpendNH_v6' : 'ZTxIdSSpendNHash', s.spends.flatMap((x) => (v6 ? [x.cv, x.rk] : [x.cv, s.anchor, x.rk]))),
    ])
    : hash('ZTxIdSSpendsHash');
  const outputs = s.outputs.length
    ? hash('ZTxIdSOutputHash', [
      hash('ZTxIdSOutC__Hash', s.outputs.flatMap((x) => [x.cmu, x.epk, x.enc.subarray(0, 52)])),
      hash('ZTxIdSOutM__Hash', s.outputs.map((x) => x.enc.subarray(52, 564))),
      hash('ZTxIdSOutN__Hash', s.outputs.flatMap((x) => [x.cv, x.enc.subarray(564), x.out])),
    ])
    : hash('ZTxIdSOutputHash');
  return hash('ZTxIdSaplingHash', [spends, outputs, le(s.valueBalance, 8)]);
}

function actionsDigest(o, names, withAnchor) {
  if (!o.actions.length) return hash(names.root);
  const parts = [
    hash(names.compact, o.actions.flatMap((a) => [a.nullifier, a.cmx, a.epk, a.enc.subarray(0, 52)])),
    hash(names.memos, o.actions.map((a) => a.enc.subarray(52, 564))),
    hash(names.rest, o.actions.flatMap((a) => [a.cv, a.rk, a.enc.subarray(564), a.out])),
    Uint8Array.of(o.flags),
    le(o.valueBalance, 8),
  ];
  if (withAnchor) parts.push(o.anchor);
  return hash(names.root, parts);
}

const ORCHARD = { root: 'ZTxIdOrchardHash', compact: 'ZTxIdOrcActCHash', memos: 'ZTxIdOrcActMHash', rest: 'ZTxIdOrcActNHash' };
const ORCHARD_V6 = { ...ORCHARD, root: 'ZTxIdOrchardH_v6' };
const IRONWOOD = { root: 'ZTxIdIronwd_H_v6', compact: 'ZTxIdIrnActCH_v6', memos: 'ZTxIdIrnActMH_v6', rest: 'ZTxIdIrnActNH_v6' };

export const hexId = (node) => bytesToHex(node.digest.slice().reverse());

/** Returns the txid in the usual reversed hex, or null when this format is not checked here. */
export function computeTxid(tx) {
  const tree = txidTree(tx);
  return tree && hexId(tree);
}

/** The whole digest tree behind a v5 or v6 transaction id, or null for other formats. */
export function txidTree(tx) {
  if (tx.version !== 5 && tx.version !== 6) return null;
  const v6 = tx.version === 6;
  const header = hash('ZTxIdHeadersHash', [
    le(tx.header, 4), le(tx.versionGroupId, 4), le(tx.branchId, 4), le(tx.lockTime, 4), le(tx.expiryHeight, 4),
  ]);
  const parts = [
    header,
    transparentDigest(tx.transparent),
    saplingDigest(tx.sapling, v6),
    actionsDigest(tx.orchard, v6 ? ORCHARD_V6 : ORCHARD, !v6),
  ];
  if (v6) parts.push(actionsDigest(tx.ironwood, IRONWOOD, false));
  const person = concat([new TextEncoder().encode('ZcashTxHash_'), le(tx.branchId, 4)]);
  return hash('ZcashTxHash_', parts, person);
}
