// Lander Lab core: physics, terrain, sensors, neural pilot, evolution, PID autopilot.
// Browser: window.LL ; Node: module.exports
(function (root) {
  'use strict';
  function rng(seed) {
    let a = seed >>> 0;
    const r = function () { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    r.gauss = function () { let u = 0, v = 0; while (!u) u = r(); while (!v) v = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
    return r;
  }

  const WORLD = { W: 240, H: 150 };   // metres
  // worlds, lightest gravity first (m/s²)
  const GRAVITY = {
    europa: { name: 'Europa', g: 1.31 }, titan: { name: 'Titan', g: 1.35 }, moon: { name: 'Moon', g: 1.62 }, io: { name: 'Io', g: 1.80 },
    mercury: { name: 'Mercury', g: 3.70 }, mars: { name: 'Mars', g: 3.71 }, venus: { name: 'Venus', g: 8.87 }, earth: { name: 'Earth', g: 9.81 }
  };
  const TERRAIN = { flat: { name: 'Flat', amp: 2 }, hills: { name: 'Hills', amp: 14 }, mountains: { name: 'Mountains', amp: 32 } };
  const WIND = { off: { name: 'Off', base: 0, gust: 0 }, light: { name: 'Light', base: 3, gust: 2 }, gusty: { name: 'Gusty', base: 6, gust: 5 } };
  // 'random' in a setting picks a new value for every mission
  const pickKey = (table, v, R) => { if (v !== 'random') return v; const k = Object.keys(table); return k[Math.floor(R() * k.length)]; };

  const DEFAULTS = {
    gravity: 'moon', terrain: 'hills', wind: 'light', padW: 16, acc: 0, fuel: 1, start: 'random', scen: 3,
    rays: 5, windSensor: false, gravSensor: true, hidden: [12], act: 'tanh', memory: 0,
    pop: 50, elite: 3, mutRate: 0.12, mutSize: 0.35, anneal: false, annealMin: 0.05, wFuel: 1, wSoft: 1,
    dt: 1 / 30, maxTime: 60, seed: 1
  };
  const LANDING = { vy: 2.5, vx: 1.5, ang: 0.25 };   // softest allowed touchdown: m/s down, m/s sideways, radians of tilt
  // how far the ship's centre may be from the pad centre: accuracy 0 = anywhere with both legs on the pad, 100 = within 1 m
  function targetTol(cfg) { const full = Math.max(1, cfg.padW / 2 - 2), a = (cfg.acc || 0) / 100; return full * (1 - a) + 1 * a; }

  // ---------- mission: terrain, pad, start, wind ----------
  function makeMission(cfg, seed) {
    const R = rng(seed), body = pickKey(GRAVITY, cfg.gravity, R), terr = pickKey(TERRAIN, cfg.terrain, R), windKey = pickKey(WIND, cfg.wind, R);
    const W = WORLD.W, step = 4, n = W / step + 1, amp = TERRAIN[terr].amp;
    const k = [R() * 6, R() * 6, R() * 6], f = [0.025 + R() * 0.02, 0.06 + R() * 0.04, 0.15 + R() * 0.1];
    const ground = new Float64Array(n);
    for (let i = 0; i < n; i++) { const x = i * step; ground[i] = 22 + amp * (0.6 * Math.sin(f[0] * x + k[0]) + 0.3 * Math.sin(f[1] * x + k[1]) + 0.1 * Math.sin(f[2] * x + k[2])); }
    const padW = cfg.padW, padX = 30 + R() * (W - 60);
    const i0 = Math.floor((padX - padW / 2) / step), i1 = Math.ceil((padX + padW / 2) / step);
    let padY = 0; for (let i = i0; i <= i1; i++) padY += ground[i]; padY /= (i1 - i0 + 1);
    for (let i = i0; i <= i1; i++) ground[i] = padY;
    // ease the ground into the pad so there are no cliffs
    for (let s = 1; s <= 4; s++) { const t = s / 5; if (i0 - s >= 0) ground[i0 - s] = padY * (1 - t) + ground[i0 - s] * t; if (i1 + s < n) ground[i1 + s] = padY * (1 - t) + ground[i1 + s] * t; }
    const sx = cfg.start === 'center' ? W / 2 : 20 + R() * (W - 40);
    const wind = WIND[windKey], wsign = R() < 0.5 ? -1 : 1;
    return {
      seed, step, ground, padX, padW, padY, W, H: WORLD.H, body, g: GRAVITY[body].g, terrain: terr, windKey,
      start: { x: sx, y: 108, vx: cfg.start === 'center' ? 0 : (R() * 2 - 1) * 5, vy: -2, a: cfg.start === 'center' ? 0 : (R() * 2 - 1) * 0.3 },
      wind: { base: wsign * wind.base * (0.5 + 0.5 * R()), gust: wind.gust, ph: R() * 6 }
    };
  }
  function groundAt(m, x) {
    if (x <= 0) return m.ground[0]; if (x >= m.W) return m.ground[m.ground.length - 1];
    const i = Math.floor(x / m.step), t = x / m.step - i; return m.ground[i] * (1 - t) + m.ground[i + 1] * t;
  }
  const windAt = (m, t) => m.wind.base + m.wind.gust * Math.sin(0.6 * t + m.wind.ph) * Math.sin(0.17 * t + 2 * m.wind.ph);

  // ---------- neural net ----------
  const ACT = { tanh: Math.tanh, relu: x => x > 0 ? x : 0, leaky: x => x > 0 ? x : 0.1 * x, sigmoid: x => 1 / (1 + Math.exp(-x)) };
  function nIn(cfg) { return 8 + (cfg.gravSensor ? 1 : 0) + cfg.rays + (cfg.windSensor ? 1 : 0) + cfg.memory; }
  // add the gravity input (position 8) to a brain that never had it, with zero weights so it flies exactly as before
  function addGravityInput(layers, w) {
    const ni = layers[0], no = layers[1], out = [];
    for (let j = 0; j < no; j++) { const row = Array.from(w.slice(j * (ni + 1), (j + 1) * (ni + 1))); row.splice(8, 0, 0); out.push(...row); }
    for (let i = no * (ni + 1); i < w.length; i++) out.push(w[i]);
    return { layers: [ni + 1].concat(layers.slice(1)), w: out };
  }
  function layersFor(cfg) { return [nIn(cfg)].concat(cfg.hidden, [2 + cfg.memory]); }
  function netSize(L) { let n = 0; for (let i = 0; i < L.length - 1; i++) n += (L[i] + 1) * L[i + 1]; return n; }
  function forward(L, w, x, act, rec) {
    const f = ACT[act] || Math.tanh; let o = 0;
    if (rec) { rec.length = 0; rec.push(x); }
    for (let l = 0; l < L.length - 1; l++) {
      const ni = L[l], no = L[l + 1], y = new Array(no), last = l === L.length - 2;
      for (let j = 0; j < no; j++) { let s = w[o + ni]; for (let i = 0; i < ni; i++) s += w[o + i] * x[i]; y[j] = last ? Math.tanh(s) : f(s); o += ni + 1; }
      x = y; if (rec) rec.push(y);
    }
    return x;
  }

  // ---------- lander ----------
  function newShip(m, brain, cfg) {
    const s = m.start;
    return { x: s.x, y: s.y, vx: s.vx, vy: s.vy, a: s.a, w: 0, fuel: cfg.fuel, t: 0, thr: 0, rot: 0, brain,
      state: 'flying', impact: 0, up: 0, mem: new Array(cfg.memory).fill(0), radar: null, lastIn: null, burn: 0 };
  }
  // what the pilot can sense: pad direction and height, own motion and attitude, fuel, a downward radar fan
  function sense(m, s, cfg) {
    const rays = [], n = cfg.rays;
    for (let r = 0; r < n; r++) {
      const ang = n === 1 ? 0 : -0.7 + 1.4 * r / (n - 1), dx = Math.sin(ang), dy = -Math.cos(ang);
      let d = 120; for (let t = 2; t < 120; t += 2) { const px = s.x + dx * t, py = s.y + dy * t; if (py <= groundAt(m, px)) { d = t; break; } }
      rays.push(d);
    }
    s.radar = rays;
    const x = [(m.padX - s.x) / 100, (s.y - m.padY) / 100, s.vx / 20, s.vy / 20, Math.sin(s.a), Math.cos(s.a), s.w / 2, s.fuel / Math.max(0.01, cfg.fuel)];
    if (cfg.gravSensor) x.push(m.g / 10);
    for (const d of rays) x.push(d / 120);
    if (cfg.windSensor) x.push(windAt(m, s.t) / 10);
    for (const v of s.mem) x.push(v);
    return x;
  }

  function step(m, cfg, s, L, controller, rec) {
    if (s.state !== 'flying') return;
    const dt = cfg.dt, G = m.g, Tmax = 2.4 * G, Rmax = 1.4;
    const inp = sense(m, s, cfg); s.lastIn = inp;
    const out = controller ? controller(m, s, cfg) : forward(L, s.brain, inp, cfg.act, rec);
    if (cfg.memory && !controller) s.mem = out.slice(2, 2 + cfg.memory);
    let thr = Math.max(0, Math.min(1, out[0])), rot = Math.max(-1, Math.min(1, out[1]));
    if (s.fuel <= 0) { thr = 0; rot = 0; }
    s.thr = thr; s.rot = rot;
    s.fuel = Math.max(0, s.fuel - dt * (thr + 0.15 * Math.abs(rot)) / 20);   // a full tank is 20 s of full throttle
    s.burn += dt * thr;
    const wind = windAt(m, s.t);
    s.w += (rot * Rmax - 0.4 * s.w) * dt;
    s.a += s.w * dt;
    s.vx += (-Math.sin(s.a) * thr * Tmax + 0.08 * (wind - s.vx)) * dt;
    s.vy += (Math.cos(s.a) * thr * Tmax - G) * dt;
    s.x += s.vx * dt; s.y += s.vy * dt; s.t += dt;
    if (Math.cos(s.a) > 0.8) s.up += dt;   // time spent roughly upright
    // touchdown: legs 2 m either side, 2 m below the centre (rotated with the ship)
    const c = Math.cos(s.a), sn = Math.sin(s.a);
    const legs = [[-2, -2], [2, -2]].map(([lx, ly]) => [s.x + lx * c - ly * sn, s.y + lx * sn + ly * c]);
    const touch = legs.some(([lx, ly]) => ly <= groundAt(m, lx)) || s.y - 0.5 <= groundAt(m, s.x);
    if (touch) {
      s.impact = Math.hypot(s.vx, s.vy);
      const soft = -s.vy < LANDING.vy && Math.abs(s.vx) < LANDING.vx && Math.abs(Math.atan2(sn, c)) < LANDING.ang;
      const onPad = legs.every(([lx]) => Math.abs(lx - m.padX) <= m.padW / 2);
      s.state = soft && onPad ? (Math.abs(s.x - m.padX) <= targetTol(cfg) ? 'landed' : 'missed') : soft ? 'offpad' : 'crashed';
    } else if (s.x < 0 || s.x > m.W || s.y > m.H) s.state = 'lost';   // leaving the visible area counts as flying off
    else if (s.t >= cfg.maxTime) s.state = 'timeout';
  }

  // Score for one flight. Landing is worth far more than anything else; crashing close and slow beats crashing far and fast.
  function score(m, cfg, s) {
    const d = Math.min(1, Math.abs(s.x - m.padX) / 120), tilt = Math.min(1, Math.abs(Math.atan2(Math.sin(s.a), Math.cos(s.a))));
    const near = 1 - d, slow = 1 / (1 + s.impact / 4);   // keeps rewarding every bit of slowing, even at high speed
    const upright = 150 * s.up / Math.max(1, s.t);           // tumbling end over end is not flying
    switch (s.state) {
      case 'landed': return 1000 + 300 * cfg.wFuel * (s.fuel / Math.max(0.01, cfg.fuel)) - 60 * cfg.wSoft * s.impact;
      case 'missed': return 700 + 250 * Math.max(0, 1 - Math.abs(s.x - m.padX) / (m.padW / 2));   // on the pad, outside the target zone
      case 'offpad': return 300 + 300 * near + upright;
      case 'crashed': return 250 * near * near + 450 * slow * slow * near * near - 50 * tilt + upright;
      case 'timeout': { const h = Math.min(1, Math.abs(s.y - m.padY) / 100); return 300 * near * near * (1 - h) + 50 + upright; }
      default: return -100;
    }
  }

  // ---------- hand-tuned autopilot (PID-style), for comparison ----------
  function autopilot(m, s, cfg) {
    const G = m.g, Tmax = 2.4 * G, dx = m.padX - s.x, alt = s.y - m.padY;
    const clear = s.radar ? Math.min(...s.radar) : 100;                           // closest ground in the radar fan
    const vMax = Math.min(10, Math.sqrt(2 * 0.5 * G * 2.4 * 0.35 * Math.abs(dx)) + 0.5);
    const vxT = Math.sign(dx) * Math.min(vMax, Math.abs(dx) * 0.35);             // drift toward the target, slowing as it nears
    const aT = alt < 5 ? 0 : Math.max(-0.5, Math.min(0.5, -(vxT - s.vx) * 0.35));   // lean to change sideways speed; level out for touchdown
    const rot = Math.max(-1, Math.min(1, (aT - s.a) * 4 - s.w * 2.5));
    // far away: hold 25 m above the pad and clear of hills; over the pad but off target: hover at 8 m and line up; on target: come down
    const tol = targetTol(cfg), aligned = Math.abs(dx) < Math.max(0.45, tol * 0.7), nearPad = Math.abs(dx) < m.padW / 2 + 2;
    const vyT = !nearPad ? Math.max(-4, Math.min(3, (25 - alt) * 0.3 + (clear < 15 ? (15 - clear) * 0.5 : 0)))
      : !aligned ? Math.max(-1.5, Math.min(1.5, (8 - alt) * 0.4))
      : -Math.max(1.0, Math.min(6, alt * 0.15));
    const thr = Math.max(0, Math.min(1, (G + (vyT - s.vy) * 1.8) / (Tmax * Math.max(0.3, Math.cos(s.a)))));
    return [thr, rot];
  }

  // ---------- evolution ----------
  function Evolver(cfgIn, saved) {
    const cfg = Object.assign({}, DEFAULTS, cfgIn || {});
    const R = rng(cfg.seed), L = layersFor(cfg), nW = netSize(L);
    const scale = cfg.act === 'relu' || cfg.act === 'leaky' ? 0.4 : 0.6;
    const rand = () => { const w = new Float64Array(nW); for (let i = 0; i < nW; i++) w[i] = R.gauss() * scale; return w; };
    const ev = { cfg, L, gen: saved && saved.gen || 0, hist: saved && saved.hist ? saved.hist.slice() : [], best: null, mutNow: cfg.anneal && saved && saved.mutNow ? saved.mutNow : cfg.mutSize };
    ev.brains = Array.from({ length: cfg.pop }, (_, i) => {
      if (saved && saved.w) { const w = Float64Array.from(saved.w); if (i > 0) for (let k = 0; k < nW; k++) if (R() < cfg.mutRate) w[k] += R.gauss() * cfg.mutSize; return w; }
      return rand();
    });
    if (saved && saved.w) ev.best = Float64Array.from(saved.w);
    ev.newGen = function () {
      ev.missions = Array.from({ length: cfg.scen }, () => makeMission(cfg, Math.floor(R() * 1e9)));
      ev.k = 0; ev.tot = new Float64Array(cfg.pop); ev.stats = { landed: 0, missed: 0, crashed: 0, offpad: 0, timeout: 0, lost: 0, impact: 0, fuel: 0, n: 0 };
      ev.startMission();
    };
    ev.startMission = function () { ev.m = ev.missions[ev.k]; ev.ships = ev.brains.map(b => newShip(ev.m, b, cfg)); };
    ev.flying = () => ev.ships.reduce((n, s) => n + (s.state === 'flying' ? 1 : 0), 0);
    ev.tick = function () { for (const s of ev.ships) step(ev.m, cfg, s, L); };
    // call when nobody is flying; returns a generation record when the generation is complete
    ev.endMission = function () {
      ev.ships.forEach((s, i) => {
        ev.tot[i] += score(ev.m, cfg, s);
        const st = ev.stats; st[s.state]++; st.n++;
        if (s.state === 'landed') { st.impact += s.impact; st.fuel += s.fuel / Math.max(0.01, cfg.fuel); }
      });
      ev.k++;
      if (ev.k < cfg.scen) { ev.startMission(); return null; }
      return ev.breed();
    };
    ev.breed = function () {
      const n = cfg.pop, order = Array.from(ev.tot.keys()).sort((a, b) => ev.tot[b] - ev.tot[a]), st = ev.stats;
      const rec = { gen: ev.gen, best: ev.tot[order[0]] / cfg.scen, avg: ev.tot.reduce((s, v) => s + v, 0) / n / cfg.scen,
        landPct: 100 * st.landed / st.n, missPct: 100 * st.missed / st.n, crashPct: 100 * st.crashed / st.n, offPct: 100 * st.offpad / st.n, timePct: 100 * (st.timeout + st.lost) / st.n,
        impact: st.landed ? st.impact / st.landed : null, fuel: st.landed ? 100 * st.fuel / st.landed : null, mut: ev.mutNow,
        cond: { gravity: cfg.gravity, terrain: cfg.terrain, wind: cfg.wind } };
      ev.hist.push(rec); if (ev.hist.length > 5000) ev.hist.splice(0, ev.hist.length - 5000);
      ev.best = Float64Array.from(ev.brains[order[0]]);
      ev.mutNow = cfg.anneal ? Math.max(cfg.annealMin, ev.mutNow * 0.97) : cfg.mutSize;
      const pick = () => { let b = -1; for (let q = 0; q < 3; q++) { const k = Math.floor(R() * n); if (b < 0 || ev.tot[k] > ev.tot[b]) b = k; } return ev.brains[b]; };
      const next = order.slice(0, Math.min(cfg.elite, n)).map(k => Float64Array.from(ev.brains[k]));
      while (next.length < n) {
        const a = pick(), b = pick(), w = new Float64Array(nW);
        for (let i = 0; i < nW; i++) { w[i] = R() < 0.5 ? a[i] : b[i]; if (R() < cfg.mutRate) w[i] += R.gauss() * ev.mutNow; }
        next.push(w);
      }
      ev.brains = next; ev.gen++;
      ev.newGen();
      return rec;
    };
    ev.runGen = function () { let r = null; while (!r) { while (ev.flying()) ev.tick(); r = ev.endMission(); } return r; };
    ev.export = () => ({ app: 'landerlab', v: 1, layers: L, hidden: cfg.hidden, act: cfg.act, memory: cfg.memory, rays: cfg.rays, windSensor: !!cfg.windSensor, gravSensor: !!cfg.gravSensor, gen: ev.gen,
      w: Array.from(ev.best || ev.brains[0], v => +v.toFixed(4)) });
    ev.newGen();
    return ev;
  }

  // fly n fresh missions with one pilot (brain weights or 'auto'), no learning
  function bench(cfgIn, pilot, n, seed) {
    const cfg = Object.assign({}, DEFAULTS, cfgIn), R = rng(seed), L = layersFor(cfg);
    const out = { landed: 0, missed: 0, crashed: 0, offpad: 0, timeout: 0, lost: 0, impact: 0, fuel: 0, n };
    for (let k = 0; k < n; k++) {
      const m = makeMission(cfg, Math.floor(R() * 1e9)), s = newShip(m, pilot === 'auto' ? null : pilot, cfg);
      while (s.state === 'flying') step(m, cfg, s, L, pilot === 'auto' ? autopilot : null);
      out[s.state]++; if (s.state === 'landed') { out.impact += s.impact; out.fuel += s.fuel / cfg.fuel; }
    }
    out.landPct = 100 * out.landed / n; out.avgImpact = out.landed ? out.impact / out.landed : null; out.avgFuel = out.landed ? 100 * out.fuel / out.landed : null;
    return out;
  }


  // ---------- manager: a coach that runs training from easy missions up to a goal ----------
  // add a zero-weight input at position idx: the brain behaves exactly as before until training uses it
  function insertInput(layers, w, idx) {
    const ni = layers[0], no = layers[1], out = [];
    for (let j = 0; j < no; j++) { const row = Array.from(w.slice(j * (ni + 1), (j + 1) * (ni + 1))); row.splice(idx, 0, 0); out.push(...row); }
    for (let i = no * (ni + 1); i < w.length; i++) out.push(w[i]);
    return { layers: [ni + 1].concat(layers.slice(1)), w: out };
  }
  const RANK = { terrain: { flat: 0, hills: 1, mountains: 2, random: 3 }, wind: { off: 0, light: 1, gusty: 2, random: 3 } };
  const STAGES = [
    { name: 'First hops', desc: 'Moon, flat ground, still air, wide pad', set: { gravity: 'moon', terrain: 'flat', wind: 'off', padW: 26, acc: 0, scen: 2 }, pass: 65 },
    { name: 'Hills', adds: ['terrain'], desc: 'Moon, hilly ground', set: { gravity: 'moon', terrain: 'hills', wind: 'off', padW: 22, acc: 0, scen: 3 }, pass: 70 },
    { name: 'A breeze', adds: ['wind'], desc: 'Moon, hills, light wind', set: { gravity: 'moon', terrain: 'hills', wind: 'light', padW: 20, acc: 0, scen: 3 }, pass: 65 },
    { name: 'New worlds', adds: ['gravity'], desc: 'A random world each mission', set: { gravity: 'random', terrain: 'hills', wind: 'light', padW: 18, acc: 0, scen: 4 }, pass: 60 },
    { name: 'Rough going', adds: ['terrain', 'wind'], desc: 'Random worlds, ground and wind', set: { gravity: 'random', terrain: 'random', wind: 'random', padW: 16, acc: 0, scen: 4 }, pass: 55 },
    { name: 'Precision', adds: ['acc'], desc: 'Halfway to the target accuracy', set: { gravity: 'random', terrain: 'random', wind: 'random', padW: 16, acc: 'half', scen: 4 }, pass: 50 },
  ];
  // the ladder never asks for more than the goal: each step is the easier of the stage and the goal
  const GOAL_DEFAULTS = { scen: 3, pop: 50, mutRate: 0.12, wFuel: 1, wSoft: 1, maxTime: 60 };
  function buildLadder(goal) {
    goal = Object.assign({}, GOAL_DEFAULTS, goal);
    const out = [], base = { pop: goal.pop, mutRate: goal.mutRate, wFuel: 0, wSoft: 0 };   // rewards for fuel and soft touchdowns wait for the polish stage
    for (const s of STAGES) {
      const set = Object.assign({}, s.set);
      if (goal.gravity !== 'random') set.gravity = goal.gravity;
      for (const k of ['terrain', 'wind']) if (RANK[k][set[k]] > RANK[k][goal[k]]) set[k] = goal[k];
      set.padW = Math.max(set.padW, goal.padW);
      set.acc = set.acc === 'half' ? Math.round(goal.acc / 2) : Math.min(set.acc, goal.acc);
      const key = JSON.stringify(['gravity', 'terrain', 'wind', 'padW', 'acc', 'scen'].map(k => set[k]));
      const mk = o => JSON.stringify(['gravity', 'terrain', 'wind', 'padW', 'acc', 'scen'].map(k => o[k]));
      if (out.length && mk(out[out.length - 1].set) === key) continue;
      if (out.length && s.adds && s.adds.every(k => set[k] === out[out.length - 1].set[k])) continue;   // what this stage adds isn't part of the goal
      if (key === JSON.stringify([goal.gravity, goal.terrain, goal.wind, goal.padW, goal.acc, set.scen]) && s !== STAGES[0]) continue;   // same as the goal: skip
      Object.assign(set, base, { maxTime: Math.min(45, goal.maxTime) });   // good landings take under 45 s: shorter limits waste less time on hoverers
      out.push({ name: s.name, desc: s.desc, set, pass: s.pass });
    }
    const prevScen = out.length ? out[out.length - 1].set.scen : 3, polish = goal.wFuel > 0 || goal.wSoft > 0;
    const gset = { gravity: goal.gravity, terrain: goal.terrain, wind: goal.wind, padW: goal.padW, acc: goal.acc, scen: Math.max(prevScen, goal.scen), maxTime: goal.maxTime };
    out.push({ name: 'Goal', desc: 'Your mission settings', set: Object.assign({}, gset, base), pass: polish ? 60 : null });
    if (polish) out.push({ name: 'Polish', desc: 'Your goal, now also rewarding fuel left and soft touchdowns', set: Object.assign({}, gset, { pop: goal.pop, mutRate: goal.mutRate, wFuel: goal.wFuel, wSoft: goal.wSoft }), pass: null });
    return out;
  }
  function sensorsFor(ladder) { return { grav: ladder.some(s => s.set.gravity === 'random'), wind: ladder.some(s => s.set.wind !== 'off') }; }
  function Manager(goal) {
    goal = Object.assign({}, GOAL_DEFAULTS, goal);
    const M = { boosted: false, polishes: 0, goal, ladder: buildLadder(goal), stage: 0, gens: 0, recent: [], rs: [], bestAvg: 0, markAvg: 0, markScore: -1e9, bestW: null, sinceImp: 0, shakes: 0, cool: 0, total: 0, passed: [], log: [] };
    M.enterStage = function (i) { M.stage = i; M.gens = 0; M.recent = []; M.rs = []; M.bestAvg = 0; M.markAvg = 0; M.markScore = -1e9; M.bestW = null; M.sinceImp = 0; M.shakes = 0; M.cool = 0; M.boosted = false; M.polishes = 0; return Object.assign({}, M.ladder[i].set); };
    // look at one finished generation and decide what to do; returns { set, mutNow, restoreW, log }
    M.step = function (rec, best, mutNow) {
      const act = { log: [] }, S = M.ladder[M.stage], say = t => act.log.push(t);
      M.gens++; M.total++; if (M.cool > 0) M.cool--; M.recent.push(rec.landPct); if (M.recent.length > 10) M.recent.shift();
      const full = M.recent.length >= 10, avg = M.recent.reduce((a, b) => a + b, 0) / M.recent.length;
      M.rs.push(rec.avg); if (M.rs.length > 10) M.rs.shift(); const sc = M.rs.reduce((a, b) => a + b, 0) / M.rs.length;
      // progress means more landings, or (before landings start) a clearly better average score
      // the marks only move on a clear step up, so slow but steady progress still counts
      const better = full && (avg > M.markAvg + 1.5 || (avg < 5 && sc > M.markScore + Math.max(5, Math.abs(M.markScore) * 0.03)));
      if (full && !S.pass && Math.floor(avg / 10) > Math.floor(M.bestAvg / 10) && M.bestAvg > 0) say(`New best at the goal: ${avg.toFixed(0)} % landing over 10 generations.`);
      if (full && avg >= M.bestAvg) { M.bestAvg = avg; M.bestW = Array.from(best); }
      if (better) { M.polishes = 0; M.sinceImp = 0; M.markAvg = Math.max(M.markAvg, avg); M.markScore = Math.max(M.markScore, sc); } else M.sinceImp++;
      const base = { pop: S.set.pop, mutRate: S.set.mutRate };
      if (better && M.boosted) { M.boosted = false; act.tune = base; say(`Progress again (${avg.toFixed(0)} %): population and mutation rate back to ${base.pop} and ${base.mutRate.toFixed(2)}.`); }
      const close = S.pass && M.gens >= 150 && M.bestAvg >= S.pass * 0.85;   // long enough and nearly there: harder missions still teach the basics
      if (S.pass && full && M.gens >= 12 && (avg >= S.pass || close)) {
        M.passed[M.stage] = (M.passed[M.stage] || 0) + 1;
        const next = M.stage + 1;
        say((avg >= S.pass ? `Passed “${S.name}” at ${avg.toFixed(0)} % (needed ${S.pass} %).` : `Close enough on “${S.name}” after ${M.gens} generations (best ${M.bestAvg.toFixed(0)} %, pass ${S.pass} %).`) + ` Moving up to “${M.ladder[next].name}”.`);
        if (avg < S.pass && M.bestW) act.restoreW = M.bestW;
        act.set = M.enterStage(next); act.mutNow = 0.25; return act;
      }
      if (full && M.bestAvg >= 25 && avg < M.bestAvg * 0.5 && M.sinceImp >= 10 && M.bestW && !M.cool) {
        say(`Landing rate fell from ${M.bestAvg.toFixed(0)} % to ${avg.toFixed(0)} %. Bringing back this stage’s best brain and calming the mutations.`);
        act.restoreW = M.bestW; act.mutNow = 0.1; M.recent = []; M.sinceImp = 0; M.cool = 30; M.boosted = false; act.tune = base; return act;
      }
      if (M.sinceImp >= 40) {
        M.shakes++; M.sinceImp = 0;
        if (S.pass && M.shakes >= 3 && M.stage > 0 && avg < S.pass * 0.5) {
          const back = M.stage - 1; say(`Stuck on “${S.name}” at ${avg.toFixed(0)} %. Going back to “${M.ladder[back].name}” to practise.`);
          act.set = M.enterStage(back); act.mutNow = 0.2; return act;
        }
        if (M.bestAvg >= 40 && avg >= M.bestAvg * 0.8 && M.polishes < 3) {   // levelled off near its best: polish rather than shake (three tries, then shake)
          M.polishes++;
          act.mutNow = Math.max(0.05, mutNow * 0.6); act.restoreW = M.bestW; M.cool = 30; M.boosted = false;
          act.tune = { pop: base.pop, mutRate: +Math.max(0.04, base.mutRate * 0.6).toFixed(2) };
          say(`Levelled off near its best (${avg.toFixed(0)} %, best ${M.bestAvg.toFixed(0)} %). Polishing: back to the best brain with smaller, rarer mutations (size ${act.mutNow.toFixed(2)}, rate ${act.tune.mutRate.toFixed(2)}).`);
          M.recent = []; return act;
        }
        M.polishes = 0; if (M.bestW) act.restoreW = M.bestW;   // shake from the best brain, not from wherever the last drift left it
        act.mutNow = Math.min(0.6, Math.max(0.25, mutNow * 2.5)); M.boosted = true;
        act.tune = { pop: Math.min(120, Math.round(base.pop * 1.5 / 5) * 5), mutRate: +Math.min(0.3, base.mutRate * 1.8).toFixed(2) };
        say(`No progress for 40 generations (${avg.toFixed(0)} %). Shaking things up: mutation size ${act.mutNow.toFixed(2)}, mutation rate ${act.tune.mutRate.toFixed(2)}, population ${act.tune.pop}.`);
      }
      return act;
    };
    M.avg = () => M.recent.length ? M.recent.reduce((a, b) => a + b, 0) / M.recent.length : null;
    return M;
  }

  const api = { insertInput, buildLadder, sensorsFor, Manager, rng, WORLD, GRAVITY, TERRAIN, WIND, DEFAULTS, LANDING, targetTol, addGravityInput, pickKey, makeMission, groundAt, windAt, nIn, layersFor, netSize, forward, newShip, sense, step, score, autopilot, Evolver, bench };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.LL = api;
})(typeof window !== 'undefined' ? window : globalThis);
