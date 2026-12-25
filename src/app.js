import { parseTransaction, hexToBytes, bytesToHex } from './parse.js';
import { describe, strangerAnswers, formatZec, tAddress, shorten, TYPES } from './classify.js';
import { computeTxid, txidTree, hexId } from './txid.js';
import { fetchRecent, fetchTransaction, isTxid } from './data.js';
import { COLORS, groupOf, drawFilm, byteAt, layout, paint } from './film.js';

const $ = (s) => document.querySelector(s);
const el = (tag, attrs = {}, ...kids) => {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') node.className = v;
    else if (k === 'style') node.style.cssText = v;
    else node.setAttribute(k, v);
  }
  node.append(...kids.filter((x) => x != null && x !== false));
  return node;
};

const TILE = { shielded: '#6e5fc4', in: '#ffc44d', out: '#ff8f5c', move: '#4f8dff', open: '#5cf2df', mined: '#3a4a5e' };
const STATE_WORD = { seen: 'PUBLIC', hidden: 'SEALED', partly: 'PARTLY', none: 'NO MEMO' };
const dateText = (ms) => new Date(ms).toISOString().slice(0, 16).replace('T', ' ') + ' UTC';

let snapshot = null;
let current = null; // the transaction on the light box
let loadSeq = 0;
const duelData = {};

const readShare = (d, size) => {
  const pct = (d.bytes.public / size) * 100;
  return pct < 10 ? pct.toFixed(1) : String(Math.round(pct));
};

function prepare(record) {
  const bytes = hexToBytes(record.hex);
  const tx = parseTransaction(bytes);
  return { record, bytes, tx, d: describe(tx, record), tree: txidTree(tx) };
}

function drawDuel() {
  for (const [kind, item] of Object.entries(duelData)) {
    const canvas = document.querySelector('[data-duel="' + kind + '"]');
    drawFilm(canvas, item.tx, item.bytes, { maxHeight: canvas.parentElement.clientHeight || 240 });
  }
}

/* ---------- the light box ---------- */

function fieldText(span) {
  const bytes = current.shown.subarray(span.start, span.end);
  const label = span.label;
  if (/^amount|amount sent|amount put|net amount|^fee$|newly mined|new coins|set aside/.test(label) && bytes.length === 8) {
    let v = 0n;
    for (let i = 7; i >= 0; i--) v = (v << 8n) | BigInt(bytes[i]);
    return formatZec(BigInt.asIntN(64, v));
  }
  if (label === 'receiving address') return current.addresses.get(span.start) ?? 'a script';
  const hex = bytesToHex(bytes.subarray(0, 12));
  return hex + (bytes.length > 12 ? '…' : '');
}

const EXPLAIN = {
  hot: 'Plain as day. Anyone with a block explorer reads this.',
  public: 'Readable by anyone.',
  locked: 'Encrypted. Without the right key this is just static.',
  noise: 'Anyone can copy it, but it says nothing about who or how much.',
  proof: 'Math that shows the rules were followed without showing the numbers.',
  sig: 'Shows someone was allowed to do this, without saying who.',
  frame: 'Structure: counts, lengths and labels that tell software how to read the rest.',
};

function showByte(offset) {
  if (!current || offset == null || offset < 0 || offset >= current.shown.length) return;
  current.at = offset;
  const span = current.tx.spans.find((s) => offset >= s.start && offset < s.end);
  const group = groupOf(span);
  const size = span.end - span.start;
  mark(span);
  $('#readout').replaceChildren(
    el('b', {}, span.label), el('br'),
    'byte ' + offset.toLocaleString('en-US') + ' · field of ' + size.toLocaleString('en-US') + (size === 1 ? ' byte' : ' bytes') + ' · value ' + current.shown[offset].toString(16).padStart(2, '0'), el('br'),
    group === 'locked' || group === 'proof' || group === 'sig' ? 'starts ' + fieldText(span) : fieldText(span), el('br'),
    EXPLAIN[group],
  );
}

/** Outlines the squares of one field, on its own layer so the film is not repainted. */
function mark(span) {
  const film = $('#film');
  const layer = $('#marks');
  const box = current.box;
  const ratio = Math.min(2, window.devicePixelRatio || 1);
  layer.width = box.width * ratio;
  layer.height = box.height * ratio;
  layer.style.width = box.width + 'px';
  layer.style.height = box.height + 'px';
  layer.style.left = film.offsetLeft + 'px';
  layer.style.top = film.offsetTop + 'px';
  if (!span) return;
  const g = layer.getContext('2d');
  g.setTransform(ratio, 0, 0, ratio, 0, 0);
  // A light wash for long fields, so they stay readable underneath.
  g.fillStyle = 'rgb(255 255 255 / ' + (span.end - span.start > 200 ? 0.16 : 0.6) + ')';
  for (let i = span.start; i < span.end; i++) {
    g.fillRect((i % box.cols) * box.cell, Math.floor(i / box.cols) * box.cell, box.cell + 0.3, box.cell + 0.3);
  }
}

const PLAIN = {
  'amount sent in the open': 'Amount paid out',
  'receiving address': 'Paid to',
  'signature and public key of the sender': 'Sender’s signature and key',
  'which earlier coin is being spent': 'Money comes from this earlier coin',
  'expiry block': 'Expires at block',
  'lock time': 'Lock time',
  'note written by the miner': 'Miner’s note',
};

function decodedValue(span) {
  const bytes = current.shown.subarray(span.start, span.end);
  if (span.label === 'expiry block' || span.label === 'lock time' || span.label === 'block number') {
    return bytes.reduceRight((v, x) => v * 256 + x, 0).toLocaleString('en-US');
  }
  if (span.label.endsWith('on/off switches')) return bytes[0].toString(2).padStart(8, '0');
  if (span.label === 'which earlier coin is being spent') {
    return 'tx ' + bytesToHex(bytes.subarray(0, 32).slice().reverse()).slice(0, 12) + '… output ' + bytes[32];
  }
  return fieldText(span);
}

function renderDecoded() {
  const spans = current.tx.spans.filter((s) => s.kind === 'public');
  const chips = spans.slice(0, 18).map((s) => {
    const color = COLORS[groupOf(s)];
    const button = el('button', { type: 'button', style: '--c:hsl(' + color.hue + ' ' + color.sat + '% ' + color.light[1] + '%)' },
      el('span', {}, PLAIN[s.label] ?? s.label[0].toUpperCase() + s.label.slice(1)), decodedValue(s));
    button.addEventListener('click', () => { showByte(s.start); $('#film-wrap').scrollIntoView({ block: 'center' }); });
    return el('li', {}, button);
  });
  if (spans.length > chips.length) chips.push(el('li', {}, '+ ' + (spans.length - chips.length) + ' more in the field list below'));
  $('#decoded').replaceChildren(...chips);
}

function drawMain() {
  if (!current) return;
  const narrow = window.innerWidth < 720;
  current.box = drawFilm($('#film'), current.tx, current.shown, { maxHeight: narrow ? 460 : 440, focus: current.focus, flipped: current.flipped });
  mark(null);
}

function renderLegend() {
  const totals = {};
  for (const s of current.tx.spans) totals[groupOf(s)] = (totals[groupOf(s)] ?? 0) + s.end - s.start;
  $('#legend').replaceChildren(...Object.entries(COLORS).filter(([k]) => totals[k]).map(([key, c]) => {
    const b = el('button', { type: 'button', 'aria-pressed': String(current.focus === key) },
      el('i', { style: '--c:hsl(' + c.hue + ' ' + c.sat + '% ' + c.light[1] + '%)' }),
      c.name + ' · ' + totals[key].toLocaleString('en-US'));
    b.addEventListener('click', () => {
      current.focus = current.focus === key ? null : key;
      for (const other of $('#legend').children) other.setAttribute('aria-pressed', 'false');
      b.setAttribute('aria-pressed', String(current.focus === key));
      drawMain();
    });
    return b;
  }));
}

function renderFlow() {
  const { tx, d, record, addresses } = current;
  const room = (title, rows, emptyText) => el('div', { class: rows.length ? 'room' : 'room empty' },
    el('h4', {}, title),
    rows.length ? el('ul', {}, ...rows) : el('p', {}, emptyText));
  const row = (a, b) => el('li', {}, el('span', {}, a), el('b', {}, b));
  const limit = (rows, total) => (total > 4 ? [...rows.slice(0, 4), el('li', {}, '+ ' + (total - 4) + ' more')] : rows);

  const inputs = [...tx.transparent.vin, ...tx.transparent.pqIn];
  const inRows = d.kind === 'mined' ? [row('new coins', 'block reward')] : inputs.slice(0, 4).map((_, i) => {
    const value = record.inputs?.[i]?.value;
    return row(current.senders.get(i) ?? 'earlier coin', value == null ? '?' : formatZec(value));
  });
  const outs = [...tx.transparent.vout, ...tx.transparent.pqOut];
  const outRows = outs.slice(0, 4).map((o) => row(addresses.get(o) ?? (o.script.length === 34 ? 'post-quantum address' : 'script'), formatZec(o.value)));

  const vault = el('div', { class: d.pools.length ? 'room vault' : 'room empty' }, el('h4', {}, 'Shielded pool'));
  if (d.pools.length) {
    vault.append(
      el('p', {}, 'Who: sealed. Split: sealed. Memo: sealed.'),
      el('ul', {}, ...d.pools.map((p) => row(p.name + (p.out === 0n ? '' : p.out > 0n ? ' lets out' : ' takes in'), p.out === 0n ? 'nothing shows' : formatZec(p.out < 0n ? -p.out : p.out)))),
    );
  } else vault.append(el('p', {}, 'Not used. Nothing here is hidden.'));

  const intoVault = d.pools.some((p) => p.out < 0n) && d.nIn > 0;
  const outOfVault = d.pools.some((p) => p.out > 0n) && d.nOut > 0;
  const straight = !d.pools.length;
  $('#flow').replaceChildren(
    room('Open side: from', d.kind === 'mined' ? inRows : limit(inRows, inputs.length), 'No sender on show'),
    el('div', { class: intoVault || straight ? 'pipe on' : 'pipe', 'aria-hidden': 'true' }),
    vault,
    el('div', { class: outOfVault || straight ? 'pipe on' : 'pipe', 'aria-hidden': 'true' }),
    room('Open side: to', limit(outRows, outs.length), 'No receiver on show'),
  );
}

let fieldsShown = 150;
function renderFields() {
  const rows = current.tx.spans.slice(0, fieldsShown).map((s) => {
    const go = el('button', { type: 'button' }, s.label);
    go.addEventListener('click', () => { showByte(s.start); $('#readout').scrollIntoView({ block: 'center' }); });
    return el('tr', {}, el('td', {}, String(s.start)), el('td', {}, String(s.end - s.start)), el('td', {}, go), el('td', {}, fieldText(s)));
  });
  $('#fields').replaceChildren(...rows);
  $('#more-fields').hidden = current.tx.spans.length <= fieldsShown;
}

/* ---------- checking the id ---------- */

function treeNode(node, original) {
  const changed = original && hexId(node) !== hexId(original);
  const item = el('li', changed ? { class: 'changed' } : {}, el('span', {}, node.name + ' · hashes ' + node.bytes.toLocaleString('en-US') + ' bytes → '), el('code', {}, bytesToHex(node.digest).slice(0, 16) + '…'));
  if (node.children.length) item.append(el('ul', {}, ...node.children.map((c, i) => treeNode(c, original?.children[i]))));
  return item;
}

function renderProof(tree) {
  const { record } = current;
  const ids = $('#ids');
  $('#tamper').hidden = !current.tree;
  $('#tree').parentElement.hidden = !current.tree;
  if (!current.tree) {
    $('#proof-line').textContent = 'This one uses the brand new version ' + current.tx.version + ' format. The page reads its bytes, but does not recompute its ID yet.';
    ids.hidden = true;
    return;
  }
  ids.hidden = false;
  $('#proof-line').textContent = 'A transaction ID is a fingerprint of what the transaction does. Your browser just rebuilt it from the raw bytes above.';
  const mine = tree ? hexId(tree) : null;
  const ok = mine === record.txid;
  ids.classList.toggle('broken', !ok);
  ids.replaceChildren(
    el('span', {}, 'ID we asked for'), el('code', {}, record.txid),
    el('span', {}, 'ID rebuilt here'), el('code', { class: 'mine' }, mine ?? 'the bytes no longer make sense'),
    el('strong', {}, ok ? '✓ Match. These bytes belong to that ID.' : '✗ No match. These are not the same transaction.'),
  );
  $('#tree').replaceChildren(...(tree ? [treeNode(tree, current.tree)] : []));
}

function flip(kind) {
  current.shown = current.bytes.slice();
  current.flipped = null;
  let line = 'Back to the real bytes.';
  let tree = current.tree;
  if (kind !== 'none') {
    // The first field of that kind, leaving counts alone so the layout still reads.
    const pick = current.tx.spans.find((s) => s.kind === kind && (kind !== 'public' || /amount/.test(s.label)))
      ?? current.tx.spans.find((s) => s.kind === kind);
    if (!pick) {
      $('#tamper-line').textContent = 'This transaction has no byte of that kind. Try the fully shielded example.';
      drawMain();
      renderProof(current.tree);
      return;
    }
    current.flipped = pick.start;
    current.shown[pick.start] ^= 1;
    try { tree = txidTree(parseTransaction(current.shown)); } catch { tree = null; }
    const same = tree && hexId(tree) === current.record.txid;
    line = 'Flipped one bit in “' + pick.label + '” (byte ' + pick.start + '). '
      + (same
        ? 'The ID did not move. That is on purpose: proofs and signatures are left out of the ID (ZIP 244), so nobody can rename your transaction by re-signing it. The network still checks them, and a broken one gets rejected.'
        : 'The ID changed completely. Change what the transaction does and it is a different transaction.');
  }
  $('#tamper-line').textContent = line;
  drawMain();
  renderProof(tree);
  if (current.flipped != null) showByte(current.flipped);
}

/* ---------- loading ---------- */

async function render(item, fromSaved) {
  const { tx, d, record } = item;
  const addresses = new Map();
  for (const span of tx.spans.filter((s) => s.label === 'receiving address')) {
    const a = await tAddress(item.bytes.subarray(span.start, span.end));
    if (a) addresses.set(span.start, shorten(a));
  }
  for (const out of [...tx.transparent.vout]) {
    const a = await tAddress(out.script);
    if (a) addresses.set(out, shorten(a));
  }
  const senders = new Map();
  tx.transparent.vin.forEach((input, i) => senders.set(i, 'coin ' + bytesToHex(input.prevout.subarray(0, 32).slice().reverse()).slice(0, 8) + '…'));

  current = { ...item, shown: item.bytes.slice(), addresses, senders, focus: null, flipped: null, box: null, at: 0 };
  fieldsShown = 150;
  const type = TYPES[d.kind];
  $('#result').hidden = false;
  $('#kind').textContent = type.title;
  $('#kind-line').textContent = type.line;
  $('#meta').textContent = [
    'tx ' + record.txid,
    record.height ? 'block ' + record.height.toLocaleString('en-US') : 'block not reported',
    record.time ? dateText(record.time * 1000) : null,
    'version ' + tx.version,
    fromSaved ? 'saved copy taken ' + dateText(Date.parse(snapshot.takenAt)) : 'fetched now from ' + record.source,
  ].filter(Boolean).join(' · ');
  $('#answers').replaceChildren(...strangerAnswers(tx, d).map((r) => el('div', { class: r.state },
    el('dt', {}, r.q, el('span', { class: 'tag' }, STATE_WORD[r.state])),
    el('dd', {}, r.a))));
  $('#share').textContent = readShare(d, tx.size) + '% readable: ' + d.bytes.public.toLocaleString('en-US') + ' of ' + tx.size.toLocaleString('en-US') + ' bytes';
  renderFlow();
  renderLegend();
  renderFields();
  renderDecoded();
  $('#tamper-line').textContent = '';
  renderProof(current.tree);
  drawMain();
  $('#film').setAttribute('aria-label', 'Byte map of this transaction, ' + tx.size + ' bytes, ' + readShare(d, tx.size) + ' percent readable');
  $('#readout').textContent = 'Tap or hover any square. With a keyboard: focus the film and use the arrow keys.';
  const wrap = $('#film-wrap');
  wrap.classList.remove('developing');
  void wrap.offsetWidth;
  wrap.classList.add('developing');
}

async function load(what, { push = true, scroll = false } = {}) {
  const seq = ++loadSeq;
  const status = $('#status');
  status.textContent = '';
  const example = snapshot?.examples[what];
  const txid = example ? example.txid : String(what).trim().toLowerCase();
  const saved = example ?? Object.values(snapshot?.examples ?? {}).find((e) => e.txid === txid);
  for (const b of document.querySelectorAll('.specimens button')) b.setAttribute('aria-pressed', String(snapshot?.examples[b.dataset.load]?.txid === txid));
  if (!saved && !isTxid(txid)) {
    status.textContent = 'That is not a transaction ID. It should be 64 characters, 0-9 and a-f.';
    return;
  }
  try {
    let record = saved;
    if (!record) {
      status.textContent = 'Fetching the raw bytes…';
      record = await fetchTransaction(txid);
    }
    if (seq !== loadSeq) return;
    await render(prepare(record), Boolean(saved));
    if (seq !== loadSeq) return;
    status.textContent = '';
    if (push) history.replaceState(null, '', example ? '?x=' + what : '?tx=' + txid);
    if (scroll) $(saved ? '#bench' : '#result').scrollIntoView();
  } catch (error) {
    if (seq !== loadSeq) return;
    $('#result').hidden = true;
    current = null;
    status.textContent = /version|ends early|bytes|bundle|count/.test(error.message)
      ? 'Could not read this one: ' + error.message
      : 'Could not fetch that transaction. Check the ID, or the data sources may be down. The examples above still work.';
  }
}

/* ---------- live strip ---------- */

function renderRecent(items, line) {
  $('#live-line').textContent = line;
  const counts = {};
  for (const t of items) counts[t.kind] = (counts[t.kind] ?? 0) + 1;
  const kinds = Object.keys(TYPES).filter((k) => counts[k]);
  $('#mix').replaceChildren(...kinds.map((k) => el('span', { style: 'flex:' + counts[k] + ';background:' + TILE[k], title: TYPES[k].title + ': ' + counts[k] })));
  let keys = $('#keys');
  if (!keys) { keys = el('div', { class: 'keys', id: 'keys' }); $('#mix').after(keys); }
  keys.replaceChildren(...kinds.map((k) => el('span', {}, el('i', { style: '--c:' + TILE[k] }), TYPES[k].short + ' ' + counts[k])));
  $('#tiles').replaceChildren(...items.map((t) => {
    const label = TYPES[t.kind].title + ', block ' + t.height + ', ' + t.size.toLocaleString('en-US') + ' bytes';
    const b = el('button', { type: 'button', style: '--c:' + TILE[t.kind], title: label, 'aria-label': 'X-ray: ' + label });
    b.addEventListener('click', () => load(t.txid, { scroll: true }));
    return b;
  }));
}

async function loadRecent() {
  const button = $('#refresh');
  button.disabled = true;
  try {
    const live = await fetchRecent(100);
    const blocks = live.items.map((t) => t.height);
    renderRecent(live.items, 'The last ' + live.items.length + ' transactions, blocks ' + Math.min(...blocks).toLocaleString('en-US') + ' to ' + Math.max(...blocks).toLocaleString('en-US') + ', live from ' + live.source + ' at ' + dateText(Date.now()) + '. Tap a square.');
  } catch {
    if (snapshot) renderRecent(snapshot.recent, 'Live source did not answer. This is a saved copy from ' + dateText(Date.parse(snapshot.takenAt)) + ', not the current chain.');
    else $('#live-line').textContent = 'Live source did not answer. Try again in a minute.';
  }
  button.disabled = false;
}

/* ---------- picture and link ---------- */

function savePicture() {
  const { tx, d, shown, record } = current;
  const c = document.createElement('canvas');
  c.width = 1200;
  c.height = 675;
  const g = c.getContext('2d');
  g.fillStyle = '#05080d';
  g.fillRect(0, 0, 1200, 675);
  g.fillStyle = '#dbe9f6';
  g.font = '700 46px system-ui, sans-serif';
  g.fillText(TYPES[d.kind].title, 50, 82);
  g.font = '24px system-ui, sans-serif';
  g.fillStyle = '#5cf2df';
  g.fillText(readShare(d, tx.size) + '% of this Zcash transaction is readable', 50, 122);
  const box = layout(shown.length, 660, 450);
  paint(g, tx, shown, box, { x: 50, y: 155, flipped: current.flipped });
  let y = 180;
  for (const r of strangerAnswers(tx, d).slice(0, 5)) {
    g.fillStyle = '#dbe9f6';
    g.font = '600 22px system-ui, sans-serif';
    g.fillText(r.q, 750, y);
    g.fillStyle = { seen: '#5cf2df', hidden: '#a59ad8', partly: '#ffc44d', none: '#8ea4bb' }[r.state];
    g.font = '700 20px ui-monospace, monospace';
    g.fillText(STATE_WORD[r.state], 750, y + 30);
    y += 85;
  }
  g.fillStyle = '#8ea4bb';
  g.font = '17px ui-monospace, monospace';
  g.fillText('ZEC X-RAY · tx ' + record.txid.slice(0, 24) + '…' + (current.flipped != null ? ' · ONE BIT CHANGED ON PURPOSE' : ''), 50, 645);
  c.toBlob((blob) => {
    const a = el('a', { href: URL.createObjectURL(blob), download: 'zec-xray-' + record.txid.slice(0, 8) + '.png' });
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  });
}

/* ---------- wiring ---------- */

document.addEventListener('click', (e) => {
  const trigger = e.target.closest('[data-load]');
  if (trigger) load(trigger.dataset.load, { scroll: trigger.classList.contains('plate') });
  const flipper = e.target.closest('[data-flip]');
  if (flipper && current) flip(flipper.dataset.flip);
});
$('#lookup').addEventListener('submit', (e) => { e.preventDefault(); load($('#txid').value); });
const film = $('#film');
for (const type of ['pointermove', 'pointerdown']) {
  film.addEventListener(type, (e) => { if (current) showByte(byteAt(film, current.box, e)); });
}
film.addEventListener('keydown', (e) => {
  const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: current?.box.cols, ArrowUp: -current?.box.cols }[e.key];
  if (!current || !step) return;
  e.preventDefault();
  showByte(Math.max(0, Math.min(current.shown.length - 1, current.at + step)));
});
$('#copy').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(location.href);
    $('#copy').textContent = 'Copied';
  } catch {
    $('#copy').textContent = 'Copy it from the address bar';
  }
  setTimeout(() => { $('#copy').textContent = 'Copy link'; }, 2000);
});
$('#save').addEventListener('click', savePicture);
$('#more-fields').addEventListener('click', () => { fieldsShown = Infinity; renderFields(); });
$('#refresh').addEventListener('click', loadRecent);
let resizeTimer;
let lastWidth = window.innerWidth;
window.addEventListener('resize', () => {
  if (window.innerWidth === lastWidth) return;
  lastWidth = window.innerWidth;
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => { drawDuel(); drawMain(); }, 150);
});

async function start() {
  const params = new URLSearchParams(location.search);
  try {
    const res = await fetch('data/snapshot.json');
    if (!res.ok) throw new Error('no snapshot');
    snapshot = await res.json();
    for (const kind of ['open', 'shielded']) {
      const item = prepare(snapshot.examples[kind]);
      duelData[kind] = item;
      document.querySelector('[data-share="' + kind + '"]').replaceChildren(readShare(item.d, item.tx.size) + '%', el('small', {}, 'readable, of ' + item.tx.size.toLocaleString('en-US') + ' bytes'));
    }
    drawDuel();
    $('#stamp').textContent = 'Two real transactions, saved ' + dateText(Date.parse(snapshot.takenAt)) + ' from ' + snapshot.source + '. Tap one to open it up.';
  } catch {
    $('#stamp').textContent = 'The saved examples did not load. Try refreshing the page.';
  }
  const tx = params.get('tx');
  const x = params.get('x');
  if (tx) await load(tx, { push: false, scroll: true });
  else await load(snapshot?.examples[x] ? x : 'shielded', { push: false, scroll: Boolean(x) });
  loadRecent();
}
start();
