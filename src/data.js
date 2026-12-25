// Public, key-free sources that a browser can read directly.
export const SOURCES = {
  zecblock: { name: 'zecblock.com', base: 'https://api.zecblock.com/v1' },
  ccnodes: { name: 'ccnodes.net', base: 'https://ccnodes.net/explorer/v1/zcash' },
};

async function get(url, as = 'json') {
  const res = await fetch(url, { signal: AbortSignal.timeout(12000) });
  if (!res.ok) throw new Error(url + ' answered ' + res.status);
  return as === 'json' ? res.json() : (await res.text()).trim();
}

export const isTxid = (s) => /^[0-9a-f]{64}$/i.test(s);

function kindFromSummary(t) {
  if (t.is_coinbase) return 'mined';
  const pools = [t.value_balance_sapling, t.value_balance_orchard, t.value_balance_ironwood].map((v) => BigInt(v || 0));
  const hidden = t.has_sapling || t.has_orchard || t.has_ironwood || t.has_sprout;
  if (!hidden) return 'open';
  if (!t.vin_count && !t.vout_count) {
    return pools.some((v) => v > 0n) && pools.some((v) => v < 0n) ? 'move' : 'shielded';
  }
  if (t.vin_count && !t.vout_count) return 'in';
  if (!t.vin_count && t.vout_count) return 'out';
  return pools.reduce((a, b) => a + b, 0n) < 0n ? 'in' : 'out';
}

export async function fetchRecent(limit = 100) {
  const { data } = await get(SOURCES.zecblock.base + '/transactions?limit=' + limit);
  if (!Array.isArray(data) || !data.length) throw new Error('empty list');
  return {
    source: SOURCES.zecblock.name,
    items: data.map((t) => ({
      txid: t.txid,
      height: Number(t.block_height),
      time: Number(t.block_time),
      size: t.size,
      kind: kindFromSummary(t),
    })),
  };
}

async function fromZecblock(txid) {
  const base = SOURCES.zecblock.base + '/transactions/' + txid;
  const [raw, info] = await Promise.all([get(base + '/raw'), get(base).catch(() => null)]);
  const d = info?.data;
  return {
    txid,
    hex: raw.data.hex,
    height: d ? Number(d.blockHeight) || null : null,
    time: d ? Number(d.blockTime) || null : null,
    inputs: d?.inputs?.length ? d.inputs.map((i) => ({ value: i.value == null ? null : String(i.value) })) : [],
    source: SOURCES.zecblock.name,
  };
}

async function fromCcnodes(txid) {
  const base = SOURCES.ccnodes.base + '/tx/' + txid;
  const [hex, info] = await Promise.all([get(base + '/hex', 'text'), get(base).catch(() => null)]);
  return {
    txid,
    hex,
    height: info?.status?.block_height ?? null,
    time: info?.status?.block_time ?? null,
    inputs: (info?.vin ?? []).filter((i) => !i.is_coinbase).map((i) => ({ value: i.prevout ? String(i.prevout.value) : null })),
    source: SOURCES.ccnodes.name,
  };
}

/** Raw transaction from the first source that answers. */
export async function fetchTransaction(txid) {
  try {
    return await fromZecblock(txid);
  } catch {
    return fromCcnodes(txid);
  }
}
