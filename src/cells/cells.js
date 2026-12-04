// Cell Lab engine: neural cellular automata (after Mordvintsev et al., "Growing Neural Cellular Automata", Distill 2020).
// Every cell holds CH numbers: red, green, blue, alpha (premultiplied colour) and 12 hidden "chemical" channels.
// Each tick a cell senses its 3x3 neighbourhood (its own value plus Sobel x/y gradients of every channel),
// runs the shared network (PIN -> HID relu -> CH) and adds the result to itself. Only about half the cells
// update each tick (random), and a cell is alive only while some neighbour has alpha > 0.1.
// This file is plain JavaScript (no TensorFlow): it runs a trained brain anywhere, phones included.
// Training (TensorFlow.js) lives in the page and uses the exact same rule.
const CL = (() => {
  'use strict';
  const CH = 16, HID = 64, TS = 32, PAD = 6, N = TS + 2 * PAD, NN = N * N, PIN = CH * 3, FIRE = 0.5;
  const SX = [-1, 0, 1, -2, 0, 2, -1, 0, 1].map(v => v / 8);   // [ky*3+kx], correlation like TF
  const SY = [-1, -2, -1, 0, 0, 0, 1, 2, 1].map(v => v / 8);
  const SHAPES = ['fish', 'lizard', 'smiley', 'custom'];
  const LABEL = { fish: 'Fish', lizard: 'Lizard', smiley: 'Smiley', custom: 'Your drawing' };

  // perception kernel for tf.depthwiseConv2d, shape [3,3,CH,3]; output channel c*3+m = identity, Sobel x, Sobel y
  function kernel() {
    const k = new Float32Array(9 * CH * 3);
    for (let t = 0; t < 9; t++) for (let c = 0; c < CH; c++) {
      const o = (t * CH + c) * 3;
      k[o] = t === 4 ? 1 : 0; k[o + 1] = SX[t]; k[o + 2] = SY[t];
    }
    return k;
  }

  // ---------- the built-in shapes, drawn at TS x TS ----------
  function drawPreset(name, x) {
    x.clearRect(0, 0, TS, TS);
    x.lineCap = 'round'; x.lineJoin = 'round';
    if (name === 'fish') {
      x.fillStyle = '#ff8a1f';
      x.beginPath(); x.moveTo(8, 16); x.lineTo(1.5, 9); x.lineTo(4, 16); x.lineTo(1.5, 23); x.closePath(); x.fill();   // tail
      x.beginPath(); x.moveTo(12, 9.6); x.quadraticCurveTo(16, 4.2, 21, 8.7); x.closePath(); x.fill();                 // top fin
      x.beginPath(); x.ellipse(17, 16, 12, 8, 0, 0, Math.PI * 2); x.fill();                                              // body
      x.save(); x.beginPath(); x.ellipse(17, 16, 12, 8, 0, 0, Math.PI * 2); x.clip();
      x.fillStyle = '#ffffff';
      x.fillRect(19, 6, 3, 20); x.fillRect(11.5, 6, 2.6, 20);                                                            // stripes
      x.restore();
      x.fillStyle = '#1b1b1b'; x.beginPath(); x.arc(25.2, 14.2, 1.6, 0, Math.PI * 2); x.fill();                          // eye
    } else if (name === 'lizard') {
      const g = '#3fae4a';
      x.strokeStyle = g; x.fillStyle = g;
      x.lineWidth = 1.7;
      x.beginPath(); x.moveTo(14, 12.5); x.lineTo(9.5, 10.5); x.lineTo(8.2, 7.5); x.stroke();                            // front legs
      x.beginPath(); x.moveTo(18, 12.5); x.lineTo(22.5, 10.5); x.lineTo(23.8, 7.5); x.stroke();
      x.beginPath(); x.moveTo(14, 20.5); x.lineTo(9.5, 22.5); x.lineTo(8.2, 25.5); x.stroke();                           // back legs
      x.beginPath(); x.moveTo(18, 20.5); x.lineTo(22.5, 22.5); x.lineTo(23.8, 25.5); x.stroke();
      for (const [a, b] of [[8.2, 7.5], [23.8, 7.5], [8.2, 25.5], [23.8, 25.5]]) { x.beginPath(); x.arc(a, b, 1.3, 0, Math.PI * 2); x.fill(); }
      x.lineWidth = 2.6; x.beginPath(); x.moveTo(16, 22); x.quadraticCurveTo(16, 29.5, 22.5, 29.8); x.stroke();        // tail
      x.beginPath(); x.ellipse(16, 16.5, 3.4, 7, 0, 0, Math.PI * 2); x.fill();                                           // body
      x.beginPath(); x.ellipse(16, 7.6, 3, 3.6, 0, 0, Math.PI * 2); x.fill();                                            // head
      x.fillStyle = '#c8e64a';
      for (const [a, b] of [[16, 13.5], [15, 17], [17, 19.8]]) { x.beginPath(); x.arc(a, b, 0.95, 0, Math.PI * 2); x.fill(); }  // spots
      x.fillStyle = '#16301a';
      for (const a of [14.5, 17.5]) { x.beginPath(); x.arc(a, 6.6, 0.75, 0, Math.PI * 2); x.fill(); }                    // eyes
    } else if (name === 'smiley') {
      x.fillStyle = '#ffd21f'; x.beginPath(); x.arc(16, 16, 13.2, 0, Math.PI * 2); x.fill();
      x.strokeStyle = '#e09a00'; x.lineWidth = 1.2; x.beginPath(); x.arc(16, 16, 12.8, 0, Math.PI * 2); x.stroke();
      x.fillStyle = '#3a2a10';
      x.beginPath(); x.ellipse(11.6, 12.4, 1.6, 2.6, 0, 0, Math.PI * 2); x.fill();
      x.beginPath(); x.ellipse(20.4, 12.4, 1.6, 2.6, 0, 0, Math.PI * 2); x.fill();
      x.strokeStyle = '#3a2a10'; x.lineWidth = 1.8; x.beginPath(); x.arc(16, 16.5, 7.4, 0.16 * Math.PI, 0.84 * Math.PI); x.stroke();
    }
  }

  // RGBA bytes (TS*TS*4) -> premultiplied float target on the full N x N grid (NN*4)
  function targetFrom(px) {
    const t = new Float32Array(NN * 4);
    for (let y = 0; y < TS; y++) for (let x = 0; x < TS; x++) {
      const s = (y * TS + x) * 4, a = px[s + 3] / 255, o = ((y + PAD) * N + x + PAD) * 4;
      t[o] = px[s] / 255 * a; t[o + 1] = px[s + 1] / 255 * a; t[o + 2] = px[s + 2] / 255 * a; t[o + 3] = a;
    }
    return t;
  }

  function newWeights() {
    const w1 = new Float32Array(PIN * HID), lim = Math.sqrt(6 / (PIN + HID));
    for (let i = 0; i < w1.length; i++) w1[i] = (Math.random() * 2 - 1) * lim;
    return { w1, b1: new Float32Array(HID), w2: new Float32Array(HID * CH) };   // w2 starts at zero: nothing changes until it learns
  }

  // one cell grid = Float32Array(NN*CH); `off` lets the same code work on a slot inside a pool
  function seed(st, off = 0) {
    st.fill(0, off, off + NN * CH);
    const o = off + ((N >> 1) * N + (N >> 1)) * CH;
    for (let c = 3; c < CH; c++) st[o + c] = 1;
  }
  function aliveMap(st, out) {
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      let m = 0;
      for (let yy = Math.max(0, y - 1); yy <= Math.min(N - 1, y + 1); yy++)
        for (let xx = Math.max(0, x - 1); xx <= Math.min(N - 1, x + 1); xx++) { const a = st[(yy * N + xx) * CH + 3]; if (a > m) m = a; }
      out[y * N + x] = m > 0.1 ? 1 : 0;
    }
  }
  // round cut: zero every channel within r cells of (cx, cy)
  function cut(st, cx, cy, r, off = 0) {
    const r2 = r * r;
    for (let y = Math.max(0, Math.floor(cy - r)); y <= Math.min(N - 1, Math.ceil(cy + r)); y++)
      for (let x = Math.max(0, Math.floor(cx - r)); x <= Math.min(N - 1, Math.ceil(cx + r)); x++)
        if ((x + 0.5 - cx) ** 2 + (y + 0.5 - cy) ** 2 <= r2) st.fill(0, off + (y * N + x) * CH, off + (y * N + x + 1) * CH);
  }
  // mean squared error of the visible channels against the target
  function loss(st, tgt, off = 0) {
    let s = 0;
    for (let i = 0; i < NN; i++) for (let c = 0; c < 4; c++) { const d = st[off + i * CH + c] - tgt[i * 4 + c]; s += d * d; }
    return s / (NN * 4);
  }

  // a grid that runs a brain forward in plain JS
  function Grid() {
    let a = new Float32Array(NN * CH), b = new Float32Array(NN * CH);
    const pre = new Uint8Array(NN), post = new Uint8Array(NN), p = new Float32Array(PIN), h = new Float32Array(HID);
    const g = { age: 0, get st() { return a; } };
    g.seed = () => { seed(a); g.age = 0; };
    g.cut = (cx, cy, r) => cut(a, cx, cy, r);
    g.step = W => {
      const st = a, nx = b, { w1, b1, w2 } = W;
      aliveMap(st, pre);
      for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
        const i = y * N + x, o = i * CH;
        if (!pre[i]) { nx.fill(0, o, o + CH); continue; }                             // dead: stays empty
        if (Math.random() >= FIRE) { for (let c = 0; c < CH; c++) nx[o + c] = st[o + c]; continue; }   // not its turn
        for (let c = 0; c < CH; c++) {
          let gx = 0, gy = 0;
          for (let ky = 0; ky < 3; ky++) {
            const yy = y + ky - 1; if (yy < 0 || yy >= N) continue;
            for (let kx = 0; kx < 3; kx++) {
              const xx = x + kx - 1; if (xx < 0 || xx >= N) continue;
              const v = st[(yy * N + xx) * CH + c], t = ky * 3 + kx; gx += v * SX[t]; gy += v * SY[t];
            }
          }
          p[c * 3] = st[o + c]; p[c * 3 + 1] = gx; p[c * 3 + 2] = gy;
        }
        for (let j = 0; j < HID; j++) { let s = b1[j]; for (let k = 0; k < PIN; k++) s += p[k] * w1[k * HID + j]; h[j] = s > 0 ? s : 0; }
        for (let c = 0; c < CH; c++) { let s = 0; for (let j = 0; j < HID; j++) s += h[j] * w2[j * CH + c]; nx[o + c] = st[o + c] + s; }
      }
      aliveMap(nx, post);
      for (let i = 0; i < NN; i++) if (!post[i]) nx.fill(0, i * CH, (i + 1) * CH);
      a = nx; b = st; g.age++;
    };
    g.seed();
    return g;
  }

  // draw a grid (at slot offset `off`) into ImageData at (ox, oy), composited over the dish colour
  const DISH = [0.92, 0.94, 0.95];
  function paint(st, img, ox, oy, off = 0) {
    const d = img.data, W = img.width;
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const o = off + (y * N + x) * CH, a = Math.min(1, Math.max(0, st[o + 3])), q = ((oy + y) * W + ox + x) * 4;
      for (let c = 0; c < 3; c++) d[q + c] = 255 * Math.min(1, Math.max(0, st[o + c] + (1 - a) * DISH[c]));
      d[q + 3] = 255;
    }
  }

  return { CH, HID, TS, PAD, N, NN, PIN, FIRE, SHAPES, LABEL, kernel, drawPreset, targetFrom, newWeights, seed, cut, loss, Grid, paint, DISH };
})();
if (typeof module !== 'undefined') module.exports = CL;
