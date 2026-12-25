// Reads a raw Zcash transaction (version 5, 6 or 7) and records what every byte is.
// Layouts: ZIP 225 (v5), ZIP 229 (v6), ZIP 248 and ZIP 273 (v7).

// What a stranger gets out of a byte.
export const KINDS = {
  public: 'Readable by anyone',
  locked: 'Encrypted note',
  noise: 'Random-looking code',
  proof: 'Math proof',
  sig: 'Signature on hidden money',
  frame: 'Packaging (counts and labels)',
};

export function hexToBytes(hex) {
  const clean = String(hex).trim();
  if (clean.length % 2 || !/^[0-9a-f]*$/i.test(clean)) throw new Error('not hex');
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(clean.substr(i * 2, 2), 16);
  return out;
}

export const bytesToHex = (b) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');

class Reader {
  constructor(bytes) {
    this.b = bytes;
    this.at = 0;
    this.spans = [];
  }
  take(n, kind, label) {
    if (!Number.isSafeInteger(n) || n < 0 || this.at + n > this.b.length) throw new Error('transaction ends early (' + label + ')');
    const out = this.b.subarray(this.at, this.at + n);
    if (n) this.spans.push({ start: this.at, end: this.at + n, kind, label });
    this.at += n;
    return out;
  }
  u(n, kind, label) {
    const s = this.take(n, kind, label);
    let v = 0n;
    for (let i = n - 1; i >= 0; i--) v = (v << 8n) | BigInt(s[i]);
    return v;
  }
  u32(kind, label) { return Number(this.u(4, kind, label)); }
  i64(label, kind = 'public') { return BigInt.asIntN(64, this.u(8, kind, label)); }
  size(label) {
    const first = this.u(1, 'frame', label);
    if (first < 253n) return Number(first);
    const width = first === 253n ? 2 : first === 254n ? 4 : 8;
    const v = this.u(width, 'frame', label);
    if (v > BigInt(this.b.length)) throw new Error('impossible count (' + label + ')');
    return Number(v);
  }
  many(label, fn) {
    const n = this.size(label);
    if (n > this.b.length) throw new Error('impossible count (' + label + ')');
    return Array.from({ length: n }, (_, i) => fn(i));
  }
  script(label, kind = 'public') {
    return this.take(this.size('length of ' + label), kind, label);
  }
}

const readInput = (r) => ({
  prevout: r.take(36, 'public', 'which earlier coin is being spent'),
});

function readOutput(r) {
  const value = r.i64('amount sent in the open');
  const script = r.script('receiving address');
  return { value, script };
}

function emptySapling() { return { spends: [], outputs: [], valueBalance: 0n, anchor: null }; }
function emptyActions() { return { actions: [], flags: 0, valueBalance: 0n, anchor: null }; }

function readSaplingSpend(r) {
  return {
    cv: r.take(32, 'noise', 'sealed amount (Sapling)'),
    nullifier: r.take(32, 'noise', 'spent-note tag (Sapling)'),
    rk: r.take(32, 'noise', 'one-time key (Sapling)'),
  };
}

function readSaplingOutput(r) {
  return {
    cv: r.take(32, 'noise', 'sealed amount (Sapling)'),
    cmu: r.take(32, 'noise', 'new-note tag (Sapling)'),
    epk: r.take(32, 'noise', 'one-time key (Sapling)'),
    enc: r.take(580, 'locked', 'encrypted note and memo (Sapling)'),
    out: r.take(80, 'locked', 'encrypted sender copy (Sapling)'),
  };
}

function readAction(r, pool) {
  return {
    cv: r.take(32, 'noise', 'sealed amount (' + pool + ')'),
    nullifier: r.take(32, 'noise', 'spent-note tag (' + pool + ')'),
    rk: r.take(32, 'noise', 'one-time key (' + pool + ')'),
    cmx: r.take(32, 'noise', 'new-note tag (' + pool + ')'),
    epk: r.take(32, 'noise', 'one-time key (' + pool + ')'),
    enc: r.take(580, 'locked', 'encrypted note and memo (' + pool + ')'),
    out: r.take(80, 'locked', 'encrypted sender copy (' + pool + ')'),
  };
}

// The Sapling part of a v5 or v6 transaction.
function readSaplingV5(r) {
  const s = emptySapling();
  s.spends = r.many('number of Sapling spends', () => readSaplingSpend(r));
  s.outputs = r.many('number of Sapling outputs', () => readSaplingOutput(r));
  const any = s.spends.length + s.outputs.length > 0;
  if (any) s.valueBalance = r.i64('net amount crossing the Sapling wall');
  if (s.spends.length) s.anchor = r.take(32, 'noise', 'tree snapshot (Sapling)');
  s.spends.forEach(() => r.take(192, 'proof', 'proof for a Sapling spend'));
  s.spends.forEach(() => r.take(64, 'sig', 'signature (Sapling)'));
  s.outputs.forEach(() => r.take(192, 'proof', 'proof for a Sapling output'));
  if (any) r.take(64, 'sig', 'balance signature (Sapling)');
  return s;
}

// The Orchard or Ironwood part of a v5 or v6 transaction.
function readActionsV5(r, pool) {
  const o = emptyActions();
  o.actions = r.many('number of ' + pool + ' actions', () => readAction(r, pool));
  if (!o.actions.length) return o;
  o.flags = Number(r.u(1, 'public', pool + ' on/off switches'));
  o.valueBalance = r.i64('net amount crossing the ' + pool + ' wall');
  o.anchor = r.take(32, 'noise', 'tree snapshot (' + pool + ')');
  r.take(r.size('proof length'), 'proof', 'one proof covering the ' + pool + ' actions');
  o.actions.forEach(() => r.take(64, 'sig', 'signature (' + pool + ')'));
  r.take(64, 'sig', 'balance signature (' + pool + ')');
  return o;
}

function parseV5V6(r, tx) {
  tx.lockTime = r.u32('public', 'lock time');
  tx.expiryHeight = r.u32('public', 'expiry block');
  const t = tx.transparent;
  t.vin = r.many('number of open inputs', () => {
    const input = readInput(r);
    input.scriptSig = r.script('signature and public key of the sender');
    input.sequence = r.take(4, 'frame', 'sequence number');
    return input;
  });
  t.vout = r.many('number of open outputs', () => readOutput(r));
  tx.sapling = readSaplingV5(r);
  tx.orchard = readActionsV5(r, 'Orchard');
  if (tx.version === 6) tx.ironwood = readActionsV5(r, 'Ironwood');
}

function readSighashInfo(r) {
  r.take(r.size('signature type length'), 'frame', 'signature type');
}

const POOL_OF_BUNDLE = { 3: 'Orchard', 4: 'Ironwood' };

// Version 7 is a set of labelled bundles. Effects first, then the proofs and signatures.
function parseV7(r, tx) {
  tx.expiryHeight = r.u32('public', 'expiry block');
  const bundleId = (what) => {
    const type = r.size('bundle type');
    const variant = r.size('bundle variant');
    if (variant !== 0 || type > 6) throw new Error('unknown ' + what + ' bundle ' + type + '/' + variant);
    return type;
  };
  const deltas = new Map();
  r.many('number of value changes', () => {
    const type = bundleId('value');
    const label = type === 5 ? 'fee' : type === 6 ? 'amount set aside' : type === 1 ? 'newly mined amount' : 'net amount in or out of a pool';
    deltas.set(type, r.i64(label));
  });
  const bundle = (what, fn) => {
    const type = bundleId(what);
    const length = r.size('bundle length');
    const end = r.at + length;
    fn(type);
    if (r.at !== end) throw new Error(what + ' bundle ' + type + ' has the wrong length');
  };
  const t = tx.transparent;
  r.many('number of bundles', () => bundle('effects', (type) => {
    if (type === 0) {
      const inputs = () => r.many('number of inputs', () => {
        const input = readInput(r);
        input.sequence = r.take(4, 'frame', 'sequence number');
        return input;
      });
      t.vin = inputs();
      t.vout = r.many('number of open outputs', () => readOutput(r));
      t.pqIn = inputs();
      t.pqOut = r.many('number of post-quantum outputs', () => ({
        value: r.i64('amount sent in the open'),
        script: r.take(34, 'public', 'post-quantum address'),
      }));
      if (t.vin.length + t.pqIn.length) tx.lockTime = r.u32('public', 'lock time');
    } else if (type === 1) {
      tx.coinbase = true;
      tx.blockHeight = r.u32('public', 'block number');
      r.u(8, 'public', 'new coins created by this block');
      r.many('number of fund deposits', () => { r.size('fund number'); r.u(8, 'public', 'amount put into a fund'); });
      r.script('note written by the miner');
      const signals = r.many('number of miner votes', () => r.take(2, 'public', 'miner vote'));
      if (signals.length) r.take(16, 'public', 'which vote this is');
    } else if (type === 2) {
      tx.sapling.spends = r.many('number of Sapling spends', () => readSaplingSpend(r));
      tx.sapling.outputs = r.many('number of Sapling outputs', () => readSaplingOutput(r));
    } else if (type === 3 || type === 4) {
      const pool = POOL_OF_BUNDLE[type];
      const o = type === 3 ? tx.orchard : tx.ironwood;
      o.actions = r.many('number of ' + pool + ' actions', () => readAction(r, pool));
      if (o.actions.length) o.flags = Number(r.u(1, 'public', pool + ' on/off switches'));
    } else throw new Error('bundle ' + type + ' cannot carry data');
  }));
  r.many('number of proof bundles', () => bundle('proof', (type) => {
    if (type === 0) {
      [...t.vin, ...t.pqIn].forEach((input) => {
        readSighashInfo(r);
        input.scriptSig = r.script('signature and public key of the sender');
      });
    } else if (type === 2) {
      const s = tx.sapling;
      if (s.spends.length) s.anchor = r.take(32, 'noise', 'tree snapshot (Sapling)');
      s.spends.forEach(() => r.take(192, 'proof', 'proof for a Sapling spend'));
      s.spends.forEach(() => { readSighashInfo(r); r.take(64, 'sig', 'signature (Sapling)'); });
      s.outputs.forEach(() => r.take(192, 'proof', 'proof for a Sapling output'));
      readSighashInfo(r);
      r.take(64, 'sig', 'balance signature (Sapling)');
    } else if (type === 3 || type === 4) {
      const pool = POOL_OF_BUNDLE[type];
      const o = type === 3 ? tx.orchard : tx.ironwood;
      o.anchor = r.take(32, 'noise', 'tree snapshot (' + pool + ')');
      r.take(r.size('proof length'), 'proof', 'one proof covering the ' + pool + ' actions');
      o.actions.forEach(() => { readSighashInfo(r); r.take(64, 'sig', 'signature (' + pool + ')'); });
      readSighashInfo(r);
      r.take(64, 'sig', 'balance signature (' + pool + ')');
    } else throw new Error('bundle ' + type + ' cannot carry proofs');
  }));
  tx.sapling.valueBalance = deltas.get(2) ?? 0n;
  tx.orchard.valueBalance = deltas.get(3) ?? 0n;
  tx.ironwood.valueBalance = deltas.get(4) ?? 0n;
  tx.fee = -(deltas.get(5) ?? 0n);
}

export function parseTransaction(input) {
  const bytes = typeof input === 'string' ? hexToBytes(input) : input;
  const r = new Reader(bytes);
  const header = r.u32('frame', 'version');
  const version = header & 0x7fffffff;
  if (!(header >>> 31) || version < 5 || version > 7) {
    throw new Error('This page reads version 5, 6 and 7 transactions. This one is version ' + version + ' (older format).');
  }
  const tx = {
    version,
    header,
    size: bytes.length,
    versionGroupId: r.u32('frame', 'format label'),
    branchId: r.u32('frame', 'network rules label'),
    lockTime: 0,
    expiryHeight: 0,
    coinbase: false,
    fee: null,
    transparent: { vin: [], vout: [], pqIn: [], pqOut: [] },
    sapling: emptySapling(),
    orchard: emptyActions(),
    ironwood: emptyActions(),
  };
  if (version === 7) parseV7(r, tx);
  else parseV5V6(r, tx);
  if (r.at !== bytes.length) throw new Error('bytes left over after reading the transaction');
  const first = tx.transparent.vin[0];
  if (version < 7 && tx.transparent.vin.length === 1 && first.prevout.subarray(0, 32).every((x) => x === 0)) {
    tx.coinbase = true;
    r.spans.forEach((s) => { if (s.label === 'signature and public key of the sender') s.label = 'note written by the miner'; });
  }
  tx.spans = r.spans;
  return tx;
}
