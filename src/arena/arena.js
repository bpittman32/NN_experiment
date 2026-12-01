// Arena Lab core: NEAT (NeuroEvolution of Augmenting Topologies) and the arena it trains in.
// Runs in the browser (window.AL) and in Node (module.exports) so it can be tested headless.
(function (root) {
  'use strict';
  function rng(seed) {
    let s = (seed >>> 0) || 0x9e3779b9;
    const R = () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return (s >>> 0) / 4294967296; };
    R.gauss = () => { let u = 0; while (!u) u = R(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * R()); };
    R.int = n => Math.floor(R() * n);
    R.pick = a => a[Math.floor(R() * a.length)];
    return R;
  }
  const clamp = (v, a, b) => v < a ? a : v > b ? b : v;

  // ======================= NEAT =======================
  const NEAT_DEFAULTS = {
    pop: 60, targetSpecies: 6, c1: 1, c2: 1, c3: 0.5,
    pWeights: 0.8, pReplace: 0.1, wPower: 0.5, pAddConn: 0.12, pAddNode: 0.04, pToggle: 0.01,
    pCross: 0.75, pInterSp: 0.02, stagnation: 15, survival: 0.3, initConn: 'sparse'
  };
  // node ids: inputs 0..nIn-1, bias nIn, outputs nIn+1..nIn+nOut, hidden after that
  function Neat(nIn, nOut, cfg, seed, saved) {
    const R = rng(seed), BIAS = nIn, OUT0 = nIn + 1;
    const N = { nIn, nOut, cfg, R, gen: 0, nextNode: OUT0 + nOut, nextInnov: 0, innov: new Map(), splits: new Map(), species: [], nextSpecies: 1, compat: 3, genomes: [], champ: null, hist: [] };
    const innovOf = (a, b) => { const k = a + '>' + b; let v = N.innov.get(k); if (v == null) { v = N.nextInnov++; N.innov.set(k, v); } return v; };
    const baseNodes = () => { const ns = []; for (let i = 0; i < nIn; i++) ns.push({ id: i, t: 'i' }); ns.push({ id: BIAS, t: 'b' }); for (let o = 0; o < nOut; o++) ns.push({ id: OUT0 + o, t: 'o' }); return ns; };
    const shuffle = n => { const a = Array.from({ length: n }, (_, i) => i); for (let i = n - 1; i > 0; i--) { const j = R.int(i + 1); [a[i], a[j]] = [a[j], a[i]]; } return a; };
    N.newGenome = function () {
      const g = { nodes: baseNodes(), conns: [], fit: 0 };
      for (let o = 0; o < nOut; o++) {
        // sparse start: each output hears the bias and three random inputs, so you can watch which senses get wired in
        const srcs = cfg.initConn === 'full' ? Array.from({ length: nIn + 1 }, (_, i) => i) : [BIAS].concat(shuffle(nIn).slice(0, 3));
        for (const s of srcs) g.conns.push({ a: s, b: OUT0 + o, w: R.gauss(), on: true, inn: innovOf(s, OUT0 + o) });
      }
      return g;
    };
    const clone = g => ({ nodes: g.nodes.map(n => ({ id: n.id, t: n.t })), conns: g.conns.map(c => ({ a: c.a, b: c.b, w: c.w, on: c.on, inn: c.inn })), fit: g.fit, sp: g.sp });
    N.clone = clone;
    function createsCycle(g, a, b) {   // would a → b close a loop (is there already a path b → a)?
      if (a === b) return true;
      const out = new Map(); for (const c of g.conns) { if (!out.has(c.a)) out.set(c.a, []); out.get(c.a).push(c.b); }
      const st = [b], seen = new Set();
      while (st.length) { const x = st.pop(); if (x === a) return true; if (seen.has(x)) continue; seen.add(x); for (const y of out.get(x) || []) st.push(y); }
      return false;
    }
    function addConn(g) {
      const from = g.nodes.filter(n => n.t !== 'o'), to = g.nodes.filter(n => n.t === 'h' || n.t === 'o');
      for (let k = 0; k < 20; k++) {
        const a = R.pick(from).id, b = R.pick(to).id;
        if (g.conns.some(c => c.a === a && c.b === b) || createsCycle(g, a, b)) continue;
        g.conns.push({ a, b, w: R.gauss(), on: true, inn: innovOf(a, b) }); return;
      }
    }
    function addNode(g) {   // split a connection in two with a new neuron in the middle
      const on = g.conns.filter(c => c.on); if (!on.length) return;
      const c = R.pick(on); c.on = false;
      let id = N.splits.get(c.inn);
      if (id == null || g.nodes.some(n => n.id === id)) { id = N.nextNode++; if (!N.splits.has(c.inn)) N.splits.set(c.inn, id); }
      g.nodes.push({ id, t: 'h' });
      g.conns.push({ a: c.a, b: id, w: 1, on: true, inn: innovOf(c.a, id) }, { a: id, b: c.b, w: c.w, on: true, inn: innovOf(id, c.b) });
    }
    N.mutate = function (g) {
      if (R() < cfg.pWeights) for (const c of g.conns) { c.w = R() < cfg.pReplace ? R.gauss() : c.w + R.gauss() * cfg.wPower; c.w = clamp(c.w, -8, 8); }
      if (R() < cfg.pAddConn) addConn(g);
      if (R() < cfg.pAddNode) addNode(g);
      if (R() < cfg.pToggle && g.conns.length) { const c = R.pick(g.conns); c.on = !c.on; }
    };
    function crossover(p1, p2) {   // p1 is the fitter parent: its genes decide the shape
      const m2 = new Map(p2.conns.map(c => [c.inn, c]));
      const conns = p1.conns.map(c => {
        const d = m2.get(c.inn), src = d && R() < 0.5 ? d : c, n = { a: c.a, b: c.b, w: src.w, on: true, inn: c.inn };
        if ((!c.on || (d && !d.on)) && R() < 0.75) n.on = false;
        return n;
      });
      const ids = new Set(); for (const c of conns) { ids.add(c.a); ids.add(c.b); }
      const nodes = baseNodes(); for (const n of p1.nodes) if (n.t === 'h' && ids.has(n.id)) nodes.push({ id: n.id, t: 'h' });
      return { nodes, conns, fit: 0 };
    }
    function distance(g1, g2) {
      const m2 = new Map(g2.conns.map(c => [c.inn, c])), s1 = new Set(g1.conns.map(c => c.inn));
      const max1 = g1.conns.reduce((m, c) => Math.max(m, c.inn), -1), max2 = g2.conns.reduce((m, c) => Math.max(m, c.inn), -1);
      let match = 0, wd = 0, exc = 0, dis = 0;
      for (const c of g1.conns) { const d = m2.get(c.inn); if (d) { match++; wd += Math.abs(c.w - d.w); } else if (c.inn > max2) exc++; else dis++; }
      for (const c of g2.conns) if (!s1.has(c.inn)) { if (c.inn > max1) exc++; else dis++; }
      const nrm = Math.max(1, g1.conns.length, g2.conns.length);   // scaled by genome size, so small networks don't all look like strangers
      return cfg.c1 * exc / nrm + cfg.c2 * dis / nrm + cfg.c3 * (match ? wd / match : 0);
    }
    N.distance = distance;
    N.speciate = function () {
      for (const s of N.species) s.members = [];
      for (const g of N.genomes) {
        let sp = null; for (const s of N.species) if (distance(g, s.rep) < N.compat) { sp = s; break; }
        if (!sp) { sp = { id: N.nextSpecies, hue: (N.nextSpecies * 137.508 + 190) % 360, rep: g, members: [], best: -Infinity, stale: 0, born: N.gen }; N.nextSpecies++; N.species.push(sp); }
        sp.members.push(g); g.sp = sp.id;
      }
      N.species = N.species.filter(s => s.members.length);
      if (N.species.length < cfg.targetSpecies) N.compat = Math.max(0.2, N.compat * 0.92); else if (N.species.length > cfg.targetSpecies) N.compat = Math.min(20, N.compat * 1.08);   // steer toward the target number of species
    };
    // call after every genome has its .fit; breeds the next generation and returns a record
    N.epoch = function (extra) {
      const gs = N.genomes, minF = Math.min(...gs.map(g => g.fit));
      let best = gs[0]; for (const g of gs) if (g.fit > best.fit) best = g;
      N.champ = clone(best);
      const rec = Object.assign({ gen: N.gen, best: best.fit, avg: gs.reduce((t, g) => t + g.fit, 0) / gs.length,
        species: N.species.map(s => [s.id, s.members.length, Math.round(s.hue)]), nSpecies: N.species.length,
        hidden: best.nodes.filter(n => n.t === 'h').length, conns: best.conns.filter(c => c.on).length,
        avgHidden: gs.reduce((t, g) => t + g.nodes.filter(n => n.t === 'h').length, 0) / gs.length }, extra || {});
      N.hist.push(rec); if (N.hist.length > 4000) N.hist.splice(0, N.hist.length - 4000);
      for (const s of N.species) { const m = Math.max(...s.members.map(g => g.fit)); if (m > s.best) { s.best = m; s.stale = 0; } else s.stale++; }
      const ranked = N.species.slice().sort((a, b) => b.best - a.best);
      const alive = N.species.filter(s => s.stale < cfg.stagnation || ranked.indexOf(s) < 2);   // stale species die out, but the best two always survive
      // fitness sharing: a species earns its members' average, smoothed over a few rounds so one lucky round doesn't reshuffle everything
      const adj = alive.map(s => { const a = s.members.reduce((t, g) => t + g.fit, 0) / s.members.length; s.ema = s.ema == null ? a : s.ema * 0.6 + a * 0.4; return s.ema; });
      const lo = Math.min(...adj); for (let i = 0; i < adj.length; i++) adj[i] = adj[i] - lo + Math.max(1, 0.1 * Math.abs(lo));
      const tot = adj.reduce((a, b) => a + b, 0) || 1, want = adj.map(a => a / tot * cfg.pop), shares = want.map(Math.floor);
      let left = cfg.pop - shares.reduce((a, b) => a + b, 0);
      want.map((w, i) => [w - Math.floor(w), i]).sort((a, b) => b[0] - a[0]).forEach(([, i]) => { if (left > 0) { shares[i]++; left--; } });
      const next = [];
      alive.forEach((s, i) => {
        const n = shares[i]; if (!n) return;
        const ms = s.members.slice().sort((a, b) => b.fit - a.fit), pool = ms.slice(0, Math.max(1, Math.ceil(ms.length * cfg.survival)));
        let made = 0;
        if (ms.length >= 3) { next.push(clone(ms[0])); made++; }   // the species champion carries over unchanged
        while (made < n) {
          let child;
          if (R() < cfg.pCross) {
            const a = R.pick(pool), b = R() < cfg.pInterSp && alive.length > 1 ? R.pick(R.pick(alive).members) : R.pick(pool);
            child = a.fit >= b.fit ? crossover(a, b) : crossover(b, a);
          } else child = clone(R.pick(pool));
          N.mutate(child); next.push(child); made++;
        }
      });
      while (next.length < cfg.pop) { const c = clone(best); N.mutate(c); next.push(c); }
      next.length = cfg.pop;
      for (const s of alive) s.rep = R.pick(s.members);
      N.species = alive; N.genomes = next; N.gen++; N.speciate();
      return rec;
    };
    N.export = () => ({ app: 'arenalab', v: 1, nIn, nOut, gen: N.gen, nextNode: N.nextNode, nextInnov: N.nextInnov, compat: N.compat, nextSpecies: N.nextSpecies,
      innov: Array.from(N.innov), splits: Array.from(N.splits), genomes: N.genomes, champ: N.champ, hist: N.hist.slice(-3000),
      species: N.species.map(s => ({ id: s.id, hue: s.hue, best: s.best, stale: s.stale, born: s.born, rep: s.rep, ema: s.ema })) });
    if (saved && saved.genomes && saved.nIn === nIn && saved.nOut === nOut) {
      Object.assign(N, { gen: saved.gen, nextNode: saved.nextNode, nextInnov: saved.nextInnov, compat: saved.compat, nextSpecies: saved.nextSpecies, champ: saved.champ, hist: saved.hist || [] });
      N.innov = new Map(saved.innov); N.splits = new Map(saved.splits);
      N.genomes = saved.genomes.map(clone);
      N.species = (saved.species || []).map(s => Object.assign({ members: [] }, s, { best: s.best == null ? -Infinity : s.best }));
      while (N.genomes.length < cfg.pop) { const c = clone(R.pick(N.genomes)); N.mutate(c); N.genomes.push(c); }
      N.genomes.length = cfg.pop;
    } else {
      N.compat = 1.6;
      for (let i = 0; i < cfg.pop; i++) N.genomes.push(N.newGenome());
    }
    N.speciate();
    return N;
  }
  // turn a genome into something fast to run: neurons in evaluation order with their incoming weights
  function compile(g, nIn) {
    const idx = new Map(); g.nodes.forEach((n, i) => idx.set(n.id, i));
    const nN = g.nodes.length, inc = Array.from({ length: nN }, () => []);
    for (const c of g.conns) if (c.on && idx.has(c.a) && idx.has(c.b)) inc[idx.get(c.b)].push(idx.get(c.a), c.w);
    const order = [], st = new Uint8Array(nN);
    const visit = i => { if (st[i]) return; st[i] = 1; const l = inc[i]; for (let k = 0; k < l.length; k += 2) visit(l[k]); if (g.nodes[i].t === 'h' || g.nodes[i].t === 'o') order.push(i); };
    g.nodes.forEach((n, i) => { if (n.t === 'o') visit(i); });
    return { nN, order, inc, inIdx: Array.from({ length: nIn }, (_, i) => idx.get(i)), biasIdx: idx.get(nIn), outIdx: g.nodes.map((n, i) => n.t === 'o' ? i : -1).filter(i => i >= 0), val: new Float64Array(nN) };
  }
  function activate(net, x) {
    const v = net.val; for (let i = 0; i < x.length; i++) v[net.inIdx[i]] = x[i]; v[net.biasIdx] = 1;
    for (const i of net.order) { const l = net.inc[i]; let s = 0; for (let k = 0; k < l.length; k += 2) s += v[l[k]] * l[k + 1]; v[i] = Math.tanh(s); }
    return net.outIdx.map(i => v[i]);
  }

  // ======================= ARENA =======================
  const W = 1000, H = 640;
  const MAPS = {
    pillars: { name: 'Pillars', obs: [{ c: [500, 320, 60] }, { c: [250, 180, 40] }, { c: [750, 180, 40] }, { c: [250, 460, 40] }, { c: [750, 460, 40] }, { c: [120, 320, 28] }, { c: [880, 320, 28] }] },
    bunkers: { name: 'Bunkers', obs: [{ r: [200, 130, 130, 40] }, { r: [670, 130, 130, 40] }, { r: [200, 470, 130, 40] }, { r: [670, 470, 130, 40] }, { r: [470, 250, 60, 140] }, { c: [120, 320, 30] }, { c: [880, 320, 30] }] },
    open: { name: 'Open field', obs: [{ c: [330, 320, 34] }, { c: [670, 320, 34] }] },
    maze: { name: 'Corridors', obs: [{ r: [160, 0, 34, 230] }, { r: [160, 410, 34, 230] }, { r: [400, 200, 34, 240] }, { r: [580, 0, 34, 200] }, { r: [580, 440, 34, 200] }, { r: [806, 200, 34, 240] }, { c: [490, 110, 26] }, { c: [490, 530, 26] }] },
  };
  const ARENA_DEFAULTS = { map: 'pillars', sentries: 3, orbs: 24, roundTime: 30, wOrb: 1, wFight: 1, wSafe: 1, wTeam: 0.3 };
  const NIN = 22, NOUT = 3, RAYS = [-1.57, -1.05, -0.52, 0, 0.52, 1.05, 1.57], RAYLEN = 220, AR = 10, SR = 16, OR = 9;
  const ACC = 320, DRAG = 1.9, TURN = 3.4, SHOT_V = 520, ESHOT_V = 330;
  function obsOf(key) { return (MAPS[key] || MAPS.pillars).obs.map(o => o.c ? { c: true, x: o.c[0], y: o.c[1], r: o.c[2] } : { c: false, x: o.r[0], y: o.r[1], w: o.r[2], h: o.r[3] }); }
  function blocked(obs, x, y, r) {
    if (x < r || y < r || x > W - r || y > H - r) return true;
    for (const o of obs) {
      if (o.c) { if (Math.hypot(x - o.x, y - o.y) < o.r + r) return true; }
      else if (x > o.x - r && x < o.x + o.w + r && y > o.y - r && y < o.y + o.h + r) return true;
    }
    return false;
  }
  function freeSpot(obs, R, r, avoid, minD) {
    for (let k = 0; k < 200; k++) {
      const x = r + 10 + R() * (W - 2 * r - 20), y = r + 10 + R() * (H - 2 * r - 20);
      if (blocked(obs, x, y, r + 6)) continue;
      if (avoid && avoid.some(p => p.alive !== false && Math.hypot(p.x - x, p.y - y) < minD)) continue;
      return { x, y };
    }
    return { x: W / 2, y: 40 };
  }
  function ray(obs, x, y, dx, dy, max) {   // distance to the first wall or obstacle along a ray
    let t = max;
    if (dx > 0) t = Math.min(t, (W - x) / dx); else if (dx < 0) t = Math.min(t, -x / dx);
    if (dy > 0) t = Math.min(t, (H - y) / dy); else if (dy < 0) t = Math.min(t, -y / dy);
    for (const o of obs) {
      if (o.c) {
        const fx = x - o.x, fy = y - o.y, b = fx * dx + fy * dy, c = fx * fx + fy * fy - o.r * o.r, disc = b * b - c;
        if (disc >= 0) { const h = -b - Math.sqrt(disc); if (h > 0 && h < t) t = h; }
      } else {
        let t0 = 0, t1 = t;
        for (const [p, d, lo, hi] of [[x, dx, o.x, o.x + o.w], [y, dy, o.y, o.y + o.h]]) {
          if (Math.abs(d) < 1e-9) { if (p < lo || p > hi) { t0 = 1; t1 = 0; } continue; }
          let a = (lo - p) / d, b = (hi - p) / d; if (a > b) [a, b] = [b, a]; t0 = Math.max(t0, a); t1 = Math.min(t1, b);
        }
        if (t0 <= t1 && t0 > 0 && t0 < t) t = t0;
      }
    }
    return Math.max(0, t);
  }
  function pushOut(obs, e, r) {   // keep a body out of walls and obstacles; returns true if it bumped
    let hit = false;
    if (e.x < r) { e.x = r; e.vx = Math.abs(e.vx) * 0.3; hit = true; } if (e.x > W - r) { e.x = W - r; e.vx = -Math.abs(e.vx) * 0.3; hit = true; }
    if (e.y < r) { e.y = r; e.vy = Math.abs(e.vy) * 0.3; hit = true; } if (e.y > H - r) { e.y = H - r; e.vy = -Math.abs(e.vy) * 0.3; hit = true; }
    for (const o of obs) {
      let nx, ny, pen;
      if (o.c) { const dx = e.x - o.x, dy = e.y - o.y, d = Math.hypot(dx, dy) || 1; pen = o.r + r - d; nx = dx / d; ny = dy / d; }
      else { const cx = clamp(e.x, o.x, o.x + o.w), cy = clamp(e.y, o.y, o.y + o.h), dx = e.x - cx, dy = e.y - cy, d = Math.hypot(dx, dy); if (d < 1e-6) { nx = 0; ny = -1; pen = r; } else { pen = r - d; nx = dx / d; ny = dy / d; } }
      if (pen > 0) { e.x += nx * pen; e.y += ny * pen; const vn = e.vx * nx + e.vy * ny; if (vn < 0) { e.vx -= 1.6 * vn * nx; e.vy -= 1.6 * vn * ny; e.vx *= 0.6; e.vy *= 0.6; } hit = true; }
    }
    return hit;
  }
  const sightClear = (obs, a, b) => { const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy) || 1; return ray(obs, a.x, a.y, dx / d, dy / d, d) >= d - 2; };
  // a new round: the whole population takes the field together
  function newRound(N, cfg, seed) {
    const R = rng(seed), obs = obsOf(cfg.map === 'random' ? R.pick(Object.keys(MAPS)) : cfg.map);
    const w = { R, obs, t: 0, T: cfg.roundTime, cfg, agents: [], sentries: [], orbs: [], shots: [], events: [], mapKey: cfg.map };
    for (let i = 0; i < N.genomes.length; i++) {
      const p = freeSpot(obs, R, AR + 4, w.agents, 22);
      w.agents.push({ i, g: N.genomes[i], net: compile(N.genomes[i], N.nIn), x: p.x, y: p.y, vx: 0, vy: 0, a: R() * 6.283, hp: 3, alive: true, cd: R(), fit: 0, orbs: 0, hits: 0, kills: 0, hurt: 0, sp: N.genomes[i].sp, thr: 0, turn: 0, flash: 0, team: 0 });
    }
    for (let k = 0; k < cfg.sentries; k++) w.sentries.push(newSentry(w));
    for (let k = 0; k < cfg.orbs; k++) { const p = freeSpot(obs, R, OR + 4); w.orbs.push({ x: p.x, y: p.y, wait: 0, ph: R() * 6 }); }
    return w;
  }
  function newSentry(w) {
    const p = freeSpot(w.obs, w.R, SR + 6, w.agents, 140), q = freeSpot(w.obs, w.R, SR + 6);
    return { x: p.x, y: p.y, vx: 0, vy: 0, hp: 6, hp0: 6, alive: true, wait: 0, gun: w.R() * 6.28, cd: 1 + w.R(), tx: q.x, ty: q.y, flash: 0 };
  }
  const near = (list, x, y, skip) => { let best = null, bd = 1e18; for (const e of list) { if (e === skip || e.alive === false || e.wait > 0) continue; const d = (e.x - x) ** 2 + (e.y - y) ** 2; if (d < bd) { bd = d; best = e; } } return best; };
  function rel(ag, e, max) {   // direction (in the ship's own frame) and closeness of something
    if (!e) return [0, 0, 0];
    const dx = e.x - ag.x, dy = e.y - ag.y, d = Math.hypot(dx, dy), ang = Math.atan2(dy, dx) - ag.a;
    return [Math.sin(ang), Math.cos(ang), 1 - Math.min(d, max) / max];
  }
  function sense(w, ag) {
    const x = [];
    for (const r of RAYS) { const an = ag.a + r; x.push(1 - ray(w.obs, ag.x, ag.y, Math.cos(an), Math.sin(an), RAYLEN) / RAYLEN); }
    x.push(...rel(ag, near(w.orbs, ag.x, ag.y), 600));
    x.push(...rel(ag, near(w.sentries, ag.x, ag.y), 600));
    x.push(...rel(ag, near(w.agents, ag.x, ag.y, ag), 300));
    x.push(...rel(ag, near(w.shots.filter(s => s.foe), ag.x, ag.y), 250));
    x.push((ag.vx * Math.cos(ag.a) + ag.vy * Math.sin(ag.a)) / 170, ag.hp / 3, ag.cd <= 0 ? 1 : 0);
    return x;
  }
  const INPUT_NAMES = ['wall ←←', 'wall ←', 'wall ↖', 'wall ↑', 'wall ↗', 'wall →', 'wall →→', 'orb side', 'orb ahead', 'orb near', 'sentry side', 'sentry ahead', 'sentry near', 'mate side', 'mate ahead', 'mate near', 'bolt side', 'bolt ahead', 'bolt near', 'speed', 'health', 'gun ready'];
  const OUTPUT_NAMES = ['turn', 'thrust', 'fire'];
  function step(w, dt) {
    const cfg = w.cfg, R = w.R; w.t += dt;
    // ships think and move
    for (const ag of w.agents) {
      if (!ag.alive) continue;
      const out = activate(ag.net, sense(w, ag));
      ag.turn = out[0]; ag.thr = (out[1] + 1) / 2; ag.a += ag.turn * TURN * dt;
      ag.vx += Math.cos(ag.a) * ag.thr * ACC * dt; ag.vy += Math.sin(ag.a) * ag.thr * ACC * dt;
      ag.vx -= ag.vx * DRAG * dt; ag.vy -= ag.vy * DRAG * dt;
      ag.x += ag.vx * dt; ag.y += ag.vy * dt;
      if (pushOut(w.obs, ag, AR)) ag.fit -= 0.02;   // scraping walls costs a little
      ag.cd -= dt; ag.flash = Math.max(0, ag.flash - dt);
      if (out[2] > 0.3 && ag.cd <= 0) {
        ag.cd = 0.55; ag.fit -= 0.05;
        w.shots.push({ x: ag.x + Math.cos(ag.a) * 14, y: ag.y + Math.sin(ag.a) * 14, vx: Math.cos(ag.a) * SHOT_V + ag.vx * 0.3, vy: Math.sin(ag.a) * SHOT_V + ag.vy * 0.3, life: 0.8, foe: false, by: ag });
        w.events.push({ k: 'fire', x: ag.x, y: ag.y, a: ag.a, sp: ag.sp });
      }
      for (const o of w.orbs) if (o.wait <= 0 && (o.x - ag.x) ** 2 + (o.y - ag.y) ** 2 < (AR + OR) ** 2) {
        o.wait = 0.4; ag.orbs++; ag.fit += 10 * cfg.wOrb; w.events.push({ k: 'orb', x: o.x, y: o.y, sp: ag.sp });
      }
    }
    // sticking together, checked twice a second
    if (Math.floor(w.t * 2) !== Math.floor((w.t - dt) * 2) && cfg.wTeam) for (const ag of w.agents) {
      if (!ag.alive) continue; const m = near(w.agents, ag.x, ag.y, ag);
      if (m && Math.hypot(m.x - ag.x, m.y - ag.y) < 90) { ag.fit += 0.5 * cfg.wTeam; ag.team++; }
    }
    // orbs come back somewhere else
    for (const o of w.orbs) if (o.wait > 0) { o.wait -= dt; if (o.wait <= 0) { const p = freeSpot(w.obs, R, OR + 4); o.x = p.x; o.y = p.y; } }
    // sentries patrol, aim and fire at the nearest ship they can see
    for (const s of w.sentries) {
      s.flash = Math.max(0, s.flash - dt);
      if (!s.alive) { s.wait -= dt; if (s.wait <= 0) Object.assign(s, newSentry(w)); continue; }
      const dx = s.tx - s.x, dy = s.ty - s.y, d = Math.hypot(dx, dy);
      if (d < 20) { const q = freeSpot(w.obs, R, SR + 6); s.tx = q.x; s.ty = q.y; } else { s.vx += dx / d * 120 * dt; s.vy += dy / d * 120 * dt; }
      s.vx -= s.vx * 2.5 * dt; s.vy -= s.vy * 2.5 * dt; s.x += s.vx * dt; s.y += s.vy * dt;
      if (pushOut(w.obs, s, SR)) { const q = freeSpot(w.obs, R, SR + 6); s.tx = q.x; s.ty = q.y; }
      let tgt = null, td = 380 * 380;
      for (const ag of w.agents) if (ag.alive) { const dd = (ag.x - s.x) ** 2 + (ag.y - s.y) ** 2; if (dd < td && sightClear(w.obs, s, ag)) { td = dd; tgt = ag; } }
      s.cd -= dt;
      if (tgt) {
        const want = Math.atan2(tgt.y - s.y, tgt.x - s.x), diff = Math.atan2(Math.sin(want - s.gun), Math.cos(want - s.gun));
        s.gun += clamp(diff, -2.6 * dt, 2.6 * dt);
        if (Math.abs(diff) < 0.15 && s.cd <= 0) {
          s.cd = 0.85; const an = s.gun + (R() - 0.5) * 0.12;
          w.shots.push({ x: s.x + Math.cos(an) * 20, y: s.y + Math.sin(an) * 20, vx: Math.cos(an) * ESHOT_V, vy: Math.sin(an) * ESHOT_V, life: 1.3, foe: true });
          w.events.push({ k: 'sfire', x: s.x, y: s.y, a: an });
        }
      } else s.gun += 0.5 * dt;
    }
    // bolts fly, hit obstacles, ships and sentries
    const keep = [];
    for (const b of w.shots) {
      b.life -= dt; const ox = b.x, oy = b.y; b.x += b.vx * dt; b.y += b.vy * dt;
      if (b.life <= 0) continue;
      if (blocked(w.obs, b.x, b.y, 1)) { w.events.push({ k: 'spark', x: b.x, y: b.y, foe: b.foe }); continue; }
      let gone = false;
      if (b.foe) {
        for (const ag of w.agents) if (ag.alive && (ag.x - b.x) ** 2 + (ag.y - b.y) ** 2 < (AR + 3) ** 2) {
          ag.hp--; ag.hurt++; ag.flash = 0.25; ag.fit -= 6 * cfg.wSafe; gone = true;
          if (ag.hp <= 0) { ag.alive = false; ag.fit -= 10 * cfg.wSafe; w.events.push({ k: 'die', x: ag.x, y: ag.y, sp: ag.sp }); }
          else w.events.push({ k: 'hit', x: b.x, y: b.y, foe: true });
          break;
        }
      } else {
        for (const s of w.sentries) if (s.alive && (s.x - b.x) ** 2 + (s.y - b.y) ** 2 < (SR + 3) ** 2) {
          s.hp--; s.flash = 0.2; b.by.hits++; b.by.fit += 3 * cfg.wFight; gone = true;
          if (s.hp <= 0) { s.alive = false; s.wait = 3; b.by.kills++; b.by.fit += 15 * cfg.wFight; w.events.push({ k: 'boom', x: s.x, y: s.y }); }
          else w.events.push({ k: 'hit', x: b.x, y: b.y, foe: false });
          break;
        }
      }
      if (!gone) { b.px = ox; b.py = oy; keep.push(b); }
    }
    w.shots = keep;
    return w.t >= w.T || !w.agents.some(a => a.alive);
  }
  // end of round: hand each ship's fitness to its genome and breed
  function finishRound(N, w) {
    let orbs = 0, kills = 0, hurt = 0, alive = 0;
    for (const ag of w.agents) { ag.g.fit = ag.fit; orbs += ag.orbs; kills += ag.kills; hurt += ag.hurt; if (ag.alive) alive++; }
    const n = w.agents.length;
    return N.epoch({ orbs: orbs / n, kills, hurt: hurt / n, alivePct: 100 * alive / n, totalOrbs: orbs });
  }
  const api = { rng, NEAT_DEFAULTS, ARENA_DEFAULTS, Neat, compile, activate, MAPS, W, H, NIN, NOUT, RAYS, RAYLEN, AR, SR, OR, INPUT_NAMES, OUTPUT_NAMES, newRound, step, finishRound, ray, sense };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.AL = api;
})(this);
