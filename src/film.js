// Draws every byte of a transaction as one square: the X-ray film.
const HOT = /amount|address/;

export const COLORS = {
  hot: { name: 'Money and addresses', hue: 42, sat: 100, light: [58, 72] },
  public: { name: 'Readable by anyone', hue: 176, sat: 80, light: [52, 74] },
  locked: { name: 'Encrypted note', hue: 252, sat: 34, light: [16, 46] },
  noise: { name: 'Random-looking code', hue: 214, sat: 30, light: [14, 38] },
  proof: { name: 'Math proof', hue: 272, sat: 28, light: [12, 30] },
  sig: { name: 'Signature on hidden money', hue: 310, sat: 22, light: [18, 36] },
  frame: { name: 'Packaging', hue: 200, sat: 8, light: [30, 44] },
};

export const groupOf = (span) => (span.kind === 'public' && HOT.test(span.label) ? 'hot' : span.kind);

/** Picks a square size so the whole transaction fills the box. */
export function layout(total, width, maxHeight) {
  const wanted = Math.min(22, Math.sqrt((width * maxHeight) / total));
  let cols = Math.max(1, Math.ceil(width / wanted));
  let cell = width / cols;
  while (Math.ceil(total / cols) * cell > maxHeight + 0.5) { cols += 1; cell = width / cols; }
  const rows = Math.ceil(total / cols);
  return { cell, cols, rows, width, height: rows * cell };
}

export function paint(ctx, tx, bytes, box, { x = 0, y = 0, focus = null, flipped = null } = {}) {
  const { cell, cols } = box;
  const gap = cell >= 6 ? 1 : 0;
  // Tiny squares get a hair of overlap so fractional sizes leave no seams.
  const size = gap ? cell - gap : cell + 0.3;
  for (const span of tx.spans) {
    const group = groupOf(span);
    const c = COLORS[group];
    const dim = focus && focus !== group;
    for (let i = span.start; i < span.end; i++) {
      const light = c.light[0] + ((c.light[1] - c.light[0]) * bytes[i]) / 255;
      ctx.fillStyle = 'hsl(' + c.hue + ' ' + c.sat + '% ' + light + '%' + (dim ? ' / 0.24' : '') + ')';
      ctx.fillRect(x + (i % cols) * cell, y + Math.floor(i / cols) * cell, size, size);
    }
  }
  if (flipped != null) {
    ctx.strokeStyle = '#ff4d6d';
    ctx.lineWidth = 2;
    ctx.strokeRect(x + (flipped % cols) * cell - 2, y + Math.floor(flipped / cols) * cell - 2, cell + 3, cell + 3);
  }
}

/** Fits the canvas to its container and paints it. Returns the grid used, for hit testing. */
export function drawFilm(canvas, tx, bytes, { maxHeight = 420, ...options } = {}) {
  const width = Math.max(200, Math.floor(canvas.parentElement.clientWidth));
  const box = layout(bytes.length, width, maxHeight);
  const ratio = Math.min(2, globalThis.devicePixelRatio || 1);
  canvas.width = box.width * ratio;
  canvas.height = box.height * ratio;
  canvas.style.width = box.width + 'px';
  canvas.style.height = box.height + 'px';
  const ctx = canvas.getContext('2d');
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.clearRect(0, 0, box.width, box.height);
  paint(ctx, tx, bytes, box, options);
  return box;
}

export function byteAt(canvas, box, event) {
  const r = canvas.getBoundingClientRect();
  const col = Math.floor(((event.clientX - r.left) / r.width) * box.cols);
  const row = Math.floor(((event.clientY - r.top) / r.height) * box.rows);
  if (col < 0 || col >= box.cols || row < 0) return null;
  return row * box.cols + col;
}
