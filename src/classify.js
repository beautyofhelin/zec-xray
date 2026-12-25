// Turns a parsed transaction into what a stranger can and cannot read. No network here.
import { bytesToHex, KINDS } from './parse.js';

export const TYPES = {
  shielded: { title: 'Fully shielded', short: 'Shielded', line: 'Hidden money moved to hidden money. A stranger sees that something happened, not who or how much.' },
  in: { title: 'Going into the shield', short: 'Going in', line: 'Open coins walked into the shielded pool. The door is made of glass: the sender side and the amount show.' },
  out: { title: 'Coming out of the shield', short: 'Coming out', line: 'Coins left the shielded pool for an open address. Where they land, and how much, is public.' },
  move: { title: 'Moving between pools', short: 'Pool move', line: 'Hidden money changed rooms. The amount that crossed between pools is public.' },
  open: { title: 'Out in the open', short: 'Open', line: 'A plain transparent payment. It reads like a Bitcoin transaction: addresses and amounts for everyone.' },
  mined: { title: 'Freshly mined', short: 'Mined', line: 'This one pays out a new block. It is public by design.' },
};

export function formatZec(zatoshi) {
  let v = BigInt(zatoshi);
  const sign = v < 0n ? '-' : '';
  if (v < 0n) v = -v;
  const whole = (v / 100000000n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const frac = (v % 100000000n).toString().padStart(8, '0').replace(/0+$/, '');
  return sign + whole + (frac ? '.' + frac : '') + ' ZEC';
}

/** What kind of output script this is, and the 20-byte hash inside it. */
export function readScript(script) {
  if (script.length === 25 && script[0] === 0x76 && script[1] === 0xa9 && script[2] === 20 && script[23] === 0x88 && script[24] === 0xac) {
    return { type: 'p2pkh', hash: script.subarray(3, 23) };
  }
  if (script.length === 23 && script[0] === 0xa9 && script[1] === 20 && script[22] === 0x87) {
    return { type: 'p2sh', hash: script.subarray(2, 22) };
  }
  return { type: script[0] === 0x6a ? 'data' : 'other', hash: null };
}

const ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

export async function tAddress(script) {
  const { type, hash } = readScript(script);
  if (!hash) return null;
  const sha = async (b) => new Uint8Array(await crypto.subtle.digest('SHA-256', b));
  const body = Uint8Array.of(0x1c, type === 'p2pkh' ? 0xb8 : 0xbd, ...hash);
  const check = (await sha(await sha(body))).subarray(0, 4);
  let n = BigInt('0x' + bytesToHex(body) + bytesToHex(check));
  let out = '';
  while (n > 0n) { out = ALPHABET[Number(n % 58n)] + out; n /= 58n; }
  return out;
}

export const shorten = (s) => (s && s.length > 12 ? s.slice(0, 5) + '…' + s.slice(-4) : s);

export function byteShares(tx) {
  const bytes = Object.fromEntries(Object.keys(KINDS).map((k) => [k, 0]));
  for (const s of tx.spans) bytes[s.kind] += s.end - s.start;
  return bytes;
}

/**
 * @param tx parsed transaction
 * @param extra { inputs: [{ value }] } values of the coins being spent, which are not inside the bytes
 */
export function describe(tx, extra = {}) {
  const { vin, vout, pqIn, pqOut } = tx.transparent;
  const nIn = vin.length + pqIn.length;
  const nOut = vout.length + pqOut.length;
  const pools = [
    ['Sapling', tx.sapling, tx.sapling.spends.length + tx.sapling.outputs.length],
    ['Orchard', tx.orchard, tx.orchard.actions.length],
    ['Ironwood', tx.ironwood, tx.ironwood.actions.length],
  ].filter(([, , n]) => n > 0).map(([name, p]) => ({ name, out: p.valueBalance }));
  // Positive: value left the pool. Negative: value went in.
  const net = pools.reduce((a, p) => a + p.out, 0n);

  let kind;
  if (tx.coinbase) kind = 'mined';
  else if (!pools.length) kind = 'open';
  else if (!nIn && !nOut) kind = pools.some((p) => p.out > 0n) && pools.some((p) => p.out < 0n) ? 'move' : 'shielded';
  else if (nIn && !nOut) kind = 'in';
  else if (!nIn && nOut) kind = 'out';
  else kind = net < 0n ? 'in' : 'out';

  const openOut = [...vout, ...pqOut].reduce((a, o) => a + o.value, 0n);
  const inputs = extra.inputs ?? [];
  const knowIn = !nIn || (inputs.length === nIn && inputs.every((i) => i.value != null));
  const openIn = knowIn ? inputs.slice(0, nIn).reduce((a, i) => a + BigInt(i.value), 0n) : null;
  let fee = tx.fee;
  if (tx.coinbase) fee = null;
  else if (fee == null && knowIn) fee = openIn + net - openOut;

  const hiddenIn = tx.sapling.spends.length + tx.orchard.actions.length + tx.ironwood.actions.length;
  const hiddenOut = tx.sapling.outputs.length + tx.orchard.actions.length + tx.ironwood.actions.length;
  const bytes = byteShares(tx);
  return { kind, nIn, nOut, openIn, openOut, fee, pools, net, hiddenIn, hiddenOut, bytes };
}

/** The questions a nosy stranger would ask, with honest answers. */
export function strangerAnswers(tx, d) {
  const rows = [];
  const hidden = d.pools.length > 0;
  const addresses = (n) => (n === 1 ? '1 open address' : n + ' open addresses');
  if (d.kind === 'mined') {
    rows.push({ q: 'Who sent it?', state: 'seen', a: 'Nobody. These are new coins plus fees, paid out for mining a block.' });
  } else if (d.nIn) {
    rows.push({ q: 'Who sent it?', state: hidden && d.net > 0n ? 'partly' : 'seen', a: 'The ' + (d.nIn === 1 ? 'open coin being spent points' : d.nIn + ' open coins being spent point') + ' straight at where it came from.' });
  } else {
    rows.push({ q: 'Who sent it?', state: 'hidden', a: 'No sender address anywhere in these bytes.' });
  }

  if (d.nOut && hidden) rows.push({ q: 'Who got it?', state: 'partly', a: addresses(d.nOut) + ' shown. Anything that stayed shielded has no address on show.' });
  else if (d.nOut) rows.push({ q: 'Who got it?', state: 'seen', a: addresses(d.nOut) + ', right there.' });
  else rows.push({ q: 'Who got it?', state: 'hidden', a: 'The receiver is inside the encrypted note.' });

  if (!hidden) {
    rows.push({ q: 'How much?', state: 'seen', a: formatZec(d.openOut) + ' in total, to the last zatoshi.' });
  } else {
    const crossings = d.pools.filter((p) => p.out !== 0n)
      .map((p) => formatZec(p.out < 0n ? -p.out : p.out) + (p.out < 0n ? ' into ' : ' out of ') + p.name);
    if (d.kind === 'shielded') {
      rows.push({ q: 'How much?', state: 'hidden', a: 'The payment amount is sealed. Only the fee leaves the pool.' });
    } else {
      rows.push({ q: 'How much?', state: 'partly', a: 'Public: ' + (crossings.join(', ') || 'the open amounts') + (d.nOut ? ', and ' + formatZec(d.openOut) + ' to open addresses' : '') + '. What happens inside the shield stays sealed.' });
    }
  }

  if (hidden) rows.push({ q: 'What did the memo say?', state: 'hidden', a: 'Memos travel inside the encrypted note. Only someone with the right key reads them.' });
  else rows.push({ q: 'What did the memo say?', state: 'none', a: 'A transparent payment has no private memo at all.' });

  if (d.kind !== 'mined') {
    rows.push(d.fee == null
      ? { q: 'What was the fee?', state: 'seen', a: 'Public, but it needs the values of the spent coins, which this source did not send.' }
      : { q: 'What was the fee?', state: 'seen', a: formatZec(d.fee) + '.' });
  }
  rows.push({ q: 'Did it happen, and when?', state: 'seen', a: 'Yes. Everyone sees the block, the time and the size (' + tx.size.toLocaleString('en-US') + ' bytes).' });
  return rows;
}
