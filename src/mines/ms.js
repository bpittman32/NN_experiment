// Mine Lab core: Minesweeper engine, local-patch neural network, backprop and evolution trainers, baselines.
// Browser: window.MS ; Node: module.exports
(function (root) {
  'use strict';

  function rng(seed) {
    let a = seed >>> 0;
    const r = function () { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    r.gauss = function () { let u = 0, v = 0; while (!u) u = r(); while (!v) v = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
    r.int = n => Math.floor(r() * n);
    return r;
  }

  const SIZES = {
    beginner: { name: 'Beginner', W: 9, H: 9, M: 10 },
    intermediate: { name: 'Intermediate', W: 16, H: 16, M: 40 },
    expert: { name: 'Expert', W: 30, H: 16, M: 99 }
  };

  // ---------- game ----------
  function newGame(W, H, M, R) {
    const N = W * H;
    return { W, H, M, N, R, mine: new Uint8Array(N), adj: new Uint8Array(N), open: new Uint8Array(N), flag: new Uint8Array(N),
      nOpen: 0, status: 'playing', started: false, moves: 0, risky: 0, last: -1, boom: -1 };
  }
  function nbrs(g, i, f) {
    const x = i % g.W, y = (i / g.W) | 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      if (!dx && !dy) continue;
      const nx = x + dx, ny = y + dy;
      if (nx >= 0 && ny >= 0 && nx < g.W && ny < g.H) f(ny * g.W + nx);
    }
  }
  function placeMines(g, first) {
    const fx = first % g.W, fy = (first / g.W) | 0, ok = [];
    for (let i = 0; i < g.N; i++) { const x = i % g.W, y = (i / g.W) | 0; if (Math.abs(x - fx) > 1 || Math.abs(y - fy) > 1) ok.push(i); }
    for (let k = 0; k < g.M; k++) { const j = k + g.R.int(ok.length - k); const t = ok[k]; ok[k] = ok[j]; ok[j] = t; g.mine[ok[k]] = 1; }
    for (let i = 0; i < g.N; i++) { let c = 0; nbrs(g, i, j => { c += g.mine[j]; }); g.adj[i] = c; }
    g.started = true;
  }
  // reveal a cell; flood-fills zeros. Returns false if it was a mine.
  function click(g, i) {
    if (g.status !== 'playing' || g.open[i]) return true;
    if (!g.started) placeMines(g, i);
    g.moves++; g.last = i;
    if (g.mine[i]) { g.status = 'lost'; g.boom = i; return false; }
    const stack = [i];
    while (stack.length) {
      const c = stack.pop();
      if (g.open[c]) continue;
      g.open[c] = 1; g.flag[c] = 0; g.nOpen++;
      if (g.adj[c] === 0) nbrs(g, c, j => { if (!g.open[j]) stack.push(j); });
    }
    if (g.nOpen === g.N - g.M) g.status = 'won';
    return true;
  }
  const cleared = g => g.nOpen / (g.N - g.M);

  // ---------- features: the patch of board around one hidden cell ----------
  // each neighbor in a (2r+1)^2 patch -> 12 values: off-board, hidden, or shown number 0..8 (one-hot),
  // and for a shown number, how many hidden squares touch it (what a player counts by eye)
  // plus 2 board-wide values: mine density among hidden cells, fraction revealed
  const PER = 13;
  function nInputs(r) { const s = 2 * r + 1; return (s * s - 1) * PER + 2; }
  // belief (optional): the network's own earlier estimate for each hidden square, like a mental flag
  function features(g, i, r, out, off, belief) {
    const x0 = i % g.W, y0 = (i / g.W) | 0;
    let k = off;
    for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
      if (!dx && !dy) continue;
      for (let q = 0; q < PER; q++) out[k + q] = 0;
      const x = x0 + dx, y = y0 + dy;
      if (x < 0 || y < 0 || x >= g.W || y >= g.H) out[k] = 1;
      else { const j = y * g.W + x; if (!g.open[j]) { out[k + 1] = 1; out[k + 12] = belief ? belief[j] : g.M / Math.max(1, g.N - g.nOpen); } else { out[k + 2 + g.adj[j]] = 1; if (g.adj[j]) { let h = 0; nbrs(g, j, q => { if (!g.open[q]) h++; }); out[k + 11] = h / 8; } } }
      k += PER;
    }
    const hidden = g.N - g.nOpen;
    out[k] = g.M / Math.max(1, hidden); out[k + 1] = g.nOpen / g.N;
  }
  function nearOpen(g, i, r) {
    const x0 = i % g.W, y0 = (i / g.W) | 0;
    for (let dy = -r; dy <= r; dy++) { const y = y0 + dy; if (y < 0 || y >= g.H) continue;
      for (let dx = -r; dx <= r; dx++) { const x = x0 + dx; if (x < 0 || x >= g.W) continue; if (g.open[y * g.W + x]) return true; } }
    return false;
  }

  // ---------- network: hidden layers use leaky ReLU, output is a sigmoid "chance of mine" ----------
  function Net(layers, R, w) {
    let n = 0; for (let l = 0; l < layers.length - 1; l++) n += (layers[l] + 1) * layers[l + 1];
    const net = { layers, n, w: w ? Float32Array.from(w) : new Float32Array(n) };
    if (!w) { let o = 0; for (let l = 0; l < layers.length - 1; l++) { const ni = layers[l], no = layers[l + 1], sc = Math.sqrt(2 / ni); for (let j = 0; j < no; j++) { for (let i = 0; i < ni; i++) net.w[o++] = R.gauss() * sc; net.w[o++] = 0; } } }
    const acts = layers.map(s => new Float32Array(s)), pre = layers.map(s => new Float32Array(s));
    net.acts = acts;
    net.forward = function (x, xo) {
      const W = net.w; let o = 0;
      const a0 = acts[0]; for (let i = 0; i < layers[0]; i++) a0[i] = x[xo + i];
      for (let l = 0; l < layers.length - 1; l++) {
        const ni = layers[l], no = layers[l + 1], a = acts[l], b = acts[l + 1], z = pre[l + 1], last = l === layers.length - 2;
        for (let j = 0; j < no; j++) {
          let s = W[o + ni];
          for (let i = 0; i < ni; i++) { const v = a[i]; if (v !== 0) s += W[o + i] * v; }
          z[j] = s; b[j] = last ? 1 / (1 + Math.exp(-s)) : (s > 0 ? s : 0.01 * s);
          o += ni + 1;
        }
      }
      return acts[layers.length - 1][0];
    };
    // gradient of binary cross-entropy for one sample, added into G
    const delta = layers.map(s => new Float32Array(s));
    net.backward = function (y, G) {
      const W = net.w, L = layers.length - 1;
      delta[L][0] = acts[L][0] - y;
      let o = net.n;
      for (let l = L - 1; l >= 0; l--) {
        const ni = layers[l], no = layers[l + 1], a = acts[l], d = delta[l + 1], dPrev = delta[l];
        o -= (ni + 1) * no;
        if (l > 0) dPrev.fill(0);
        for (let j = 0; j < no; j++) {
          const base = o + j * (ni + 1), dj = d[j];
          if (dj === 0) continue;
          for (let i = 0; i < ni; i++) { const v = a[i]; if (v !== 0) G[base + i] += dj * v; if (l > 0) dPrev[i] += W[base + i] * dj; }
          G[base + ni] += dj;
        }
        if (l > 0) { const z = pre[l]; for (let i = 0; i < ni; i++) dPrev[i] *= z[i] > 0 ? 1 : 0.01; }
      }
    };
    return net;
  }

  // probabilities for every hidden cell; cells far from anything shown share one estimate
  function assess(g, net, r, buf, passes) {
    passes = passes || 1;
    let belief = null, out = null;
    for (let pass = 0; pass < passes; pass++) {
      const P = new Float32Array(g.N).fill(-1), front = [];
      let far = -1, best = -1, bp = 2;
      for (let i = 0; i < g.N; i++) {
        if (g.open[i]) continue;
        let p;
        if (nearOpen(g, i, r)) { features(g, i, r, buf, 0, belief); p = net.forward(buf, 0); front.push(i); }
        else { if (far < 0) { features(g, i, r, buf, 0, belief); far = net.forward(buf, 0); } p = far; }
        P[i] = p;
        if (p < bp) { bp = p; best = i; }
      }
      out = { P, best, bp, front, belief };
      belief = P;
    }
    return out;
  }

  // ---------- baselines ----------
  function rulePick(g) {
    let changed = true;
    while (changed) {
      changed = false;
      for (let i = 0; i < g.N; i++) {
        if (!g.open[i] || g.adj[i] === 0) continue;
        const cov = []; let fl = 0;
        nbrs(g, i, j => { if (!g.open[j]) { if (g.flag[j]) fl++; else cov.push(j); } });
        if (!cov.length) continue;
        if (g.adj[i] - fl === cov.length) { for (const j of cov) g.flag[j] = 1; changed = true; }
        else if (g.adj[i] === fl) return { cell: cov[0], guess: false };
      }
    }
    const hid = []; for (let i = 0; i < g.N; i++) if (!g.open[i] && !g.flag[i]) hid.push(i);
    return { cell: hid[g.R.int(hid.length)], guess: true };
  }
  function randomPick(g) { const hid = []; for (let i = 0; i < g.N; i++) if (!g.open[i]) hid.push(i); return { cell: hid[g.R.int(hid.length)], guess: true }; }
  const firstCell = g => ((g.H / 2) | 0) * g.W + ((g.W / 2) | 0);

  // ---------- trainer ----------
  const DEFAULTS = { size: 'beginner', method: 'backprop', radius: 2, hidden: [64], passes: 2, lr: 0.003, batch: 32, buffer: 6000,
    pop: 24, gamesPer: 6, mutRate: 0.05, mutSize: 0.1, elite: 2, block: 20, seed: 1 };

  function Trainer(cfgIn, saved) {
    const cfg = Object.assign({}, DEFAULTS, cfgIn || {});
    let S = SIZES[cfg.size]; const R = rng(cfg.seed), r = cfg.radius, nIn = nInputs(r);
    const layers = [nIn].concat(cfg.hidden, [1]);
    const T = { cfg, layers, nIn, size: S, games: saved && saved.games || 0, wins: saved && saved.wins || 0, hist: saved && saved.hist ? saved.hist.slice() : [], blk: null, gen: saved && saved.gen || 0, R };
    T.net = Net(layers, R, saved && saved.w);
    const buf = new Float32Array(nIn);
    // backprop state
    const cap = Math.max(500, Math.min(cfg.buffer, Math.floor(4e6 / nIn)));
    const RX = new Float32Array(cap * nIn), RY = new Uint8Array(cap); let rn = 0, rp = 0;
    const G = new Float32Array(T.net.n), Mo = new Float32Array(T.net.n), Ve = new Float32Array(T.net.n); let at = 0;
    let lossSum = 0, lossN = 0;
    function addSample(g, i, bel) { features(g, i, r, RX, rp * nIn, bel); RY[rp] = g.mine[i]; rp = (rp + 1) % cap; if (rn < cap) rn++; }
    function trainBatch() {
      if (rn < cfg.batch) return;
      G.fill(0); let loss = 0;
      for (let b = 0; b < cfg.batch; b++) {
        const k = R.int(rn), p = T.net.forward(RX, k * nIn), y = RY[k];
        loss += -(y ? Math.log(Math.max(1e-7, p)) : Math.log(Math.max(1e-7, 1 - p)));
        T.net.backward(y, G);
      }
      at++; const b1 = 0.9, b2 = 0.999, lr = cfg.lr * Math.sqrt(1 - b2 ** at) / (1 - b1 ** at), W = T.net.w, inv = 1 / cfg.batch;
      for (let i = 0; i < W.length; i++) { const gi = G[i] * inv; Mo[i] = b1 * Mo[i] + (1 - b1) * gi; Ve[i] = b2 * Ve[i] + (1 - b2) * gi * gi; W[i] -= lr * Mo[i] / (Math.sqrt(Ve[i]) + 1e-8); }
      lossSum += loss / cfg.batch; lossN++;
    }
    // evolution state
    let pop = null, fit = null, who = 0, played = 0, seeds = null;
    if (cfg.method === 'evolve') {
      // a population seeded from the current brain if there is one, otherwise random brains
      pop = Array.from({ length: cfg.pop }, (_, k) => k === 0 ? Float32Array.from(T.net.w) : saved && saved.w ? (() => { const w = Float32Array.from(T.net.w); for (let i = 0; i < w.length; i++) if (R() < cfg.mutRate) w[i] += R.gauss() * cfg.mutSize; return w; })() : Net(layers, R).w);
      fit = new Float64Array(cfg.pop); seeds = Array.from({ length: cfg.gamesPer }, () => R.int(1e9));
      T.net.w.set(pop[0]);
    }
    T.pop = pop;
    function newRound() {
      const seed = cfg.method === 'evolve' ? seeds[played] : R.int(1e9);
      T.g = newGame(S.W, S.H, S.M, rng(seed)); T.look = null;
    }
    function record(g) {
      T.games++; if (g.status === 'won') T.wins++;
      if (!T.blk) T.blk = { g0: T.games, n: 0, win: 0, clr: 0, risky: 0, moves: 0 };
      const B = T.blk; B.n++; B.win += g.status === 'won' ? 1 : 0; B.clr += cleared(g); B.risky += g.risky; B.moves += g.moves;
      if (B.n >= cfg.block) {
        T.hist.push({ g: T.games, win: B.win / B.n, clr: B.clr / B.n, risky: B.risky / B.n, loss: lossN ? lossSum / lossN : null, gen: cfg.method === 'evolve' ? T.gen : undefined });
        if (T.hist.length > 5000) T.hist.splice(0, T.hist.length - 5000);
        T.blk = null; lossSum = 0; lossN = 0;
      }
    }
    function evolveNext(g) {
      fit[who] += cleared(g) + (g.status === 'won' ? 1 : 0);
      played++;
      if (played < cfg.gamesPer) return;
      played = 0; who++;
      if (who < cfg.pop) { T.net.w.set(pop[who]); return; }
      // breed
      const order = Array.from(fit.keys()).sort((a, b) => fit[b] - fit[a]);
      T.genBest = fit[order[0]] / cfg.gamesPer; T.genAvg = fit.reduce((s, v) => s + v, 0) / cfg.pop / cfg.gamesPer;
      const next = order.slice(0, cfg.elite).map(k => Float32Array.from(pop[k]));
      const pick = () => { let b = -1; for (let q = 0; q < 3; q++) { const k = R.int(cfg.pop); if (b < 0 || fit[k] > fit[b]) b = k; } return pop[b]; };
      while (next.length < cfg.pop) {
        const a = pick(), b = pick(), w = new Float32Array(a.length);
        for (let i = 0; i < w.length; i++) { w[i] = R() < 0.5 ? a[i] : b[i]; if (R() < cfg.mutRate) w[i] += R.gauss() * cfg.mutSize; }
        next.push(w);
      }
      T.best = Float32Array.from(pop[order[0]]);
      for (let k = 0; k < cfg.pop; k++) pop[k] = next[k];
      fit.fill(0); who = 0; T.gen++; seeds = Array.from({ length: cfg.gamesPer }, () => R.int(1e9));
      T.net.w.set(pop[0]);
    }
    T.who = () => who;
    T.setSize = function (key) { cfg.size = key; S = T.size = SIZES[key]; newRound(); };
    T.inspect = function (i) { if (!T.g || T.g.open[i]) return null; const a = assess(T.g, T.net, r, buf, cfg.passes); return a.P[i]; };
    // one move; learn=false just plays. Returns 'won' | 'lost' | null
    T.step = function (learn = true) {
      if (!T.g || T.g.status !== 'playing') newRound();
      const g = T.g;
      let cell, p = 0;
      if (!g.started) { cell = firstCell(g); T.look = null; }
      else {
        const a = assess(g, T.net, r, buf, cfg.passes); T.look = a; cell = a.best; p = a.bp;
        if (learn && cfg.method === 'backprop') {
          const fr = a.front; const take = Math.min(fr.length, 12);
          for (let k = 0; k < take; k++) addSample(g, fr[fr.length <= 12 ? k : R.int(fr.length)], a.belief);
          trainBatch();
        }
        if (p > 0.15) g.risky++;
      }
      T.lastP = p;
      click(g, cell);
      if (g.status !== 'playing') {
        if (learn || cfg.method !== 'evolve') record(g);
        if (learn && cfg.method === 'evolve') evolveNext(g);
        return g.status;
      }
      return null;
    };
    T.bestWeights = () => cfg.method === 'evolve' ? (T.best || pop[0]) : T.net.w;
    T.export = () => ({ app: 'minelab', v: 1, layers, radius: r, hidden: cfg.hidden, passes: cfg.passes, size: cfg.size, method: cfg.method, games: T.games, w: Array.from(T.bestWeights(), v => +v.toFixed(5)) });
    newRound();
    return T;
  }

  // play n games with a fixed policy, no learning
  function bench(kind, sizeKey, n, seed, netCfg) {
    const S = SIZES[sizeKey], R = rng(seed);
    let net = null, r = 2, buf = null;
    if (kind === 'net') { r = netCfg.radius; net = Net(netCfg.layers, R, netCfg.w); buf = new Float32Array(netCfg.layers[0]); }
    let wins = 0, clr = 0;
    for (let k = 0; k < n; k++) {
      const g = newGame(S.W, S.H, S.M, rng(R.int(1e9)));
      click(g, firstCell(g));
      while (g.status === 'playing') {
        const c = kind === 'net' ? assess(g, net, r, buf, netCfg.passes || 1).best : kind === 'rules' ? rulePick(g).cell : randomPick(g).cell;
        click(g, c);
      }
      if (g.status === 'won') wins++; clr += cleared(g);
    }
    return { win: wins / n, cleared: clr / n, n };
  }

  const api = { rng, SIZES, newGame, click, cleared, features, nInputs, Net, assess, rulePick, randomPick, firstCell, Trainer, bench, DEFAULTS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.MS = api;
})(typeof window !== 'undefined' ? window : globalThis);
