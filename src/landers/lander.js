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
  const AIR = { venus: 1, earth: 1, mars: 1, titan: 1 };   // worlds with an atmosphere: the only ones with real wind
  const TERRAIN = { flat: { name: 'Flat', amp: 2 }, hills: { name: 'Hills', amp: 14 }, mountains: { name: 'Mountains', amp: 32 } };
  const WIND = { off: { name: 'Off', base: 0, gust: 0 }, light: { name: 'Light', base: 3, gust: 2 }, gusty: { name: 'Gusty', base: 6, gust: 5 } };
  // 'random' in a setting picks a new value for every mission
  const pickKey = (table, v, R) => { if (v !== 'random') return v; const k = Object.keys(table); return k[Math.floor(R() * k.length)]; };

  const DEFAULTS = {
    gravity: 'moon', terrain: 'hills', wind: 'light', padW: 16, acc: 0, fuel: 1, start: 'random', scen: 3,
    rays: 5, fan: 80, windSensor: false, gravSensor: true, hidden: [12], act: 'tanh', memory: 0,
    pop: 50, elite: 3, tour: 3, mutRate: 0.12, mutSize: 0.35, anneal: false, annealMin: 0.05, wFuel: 1, wSoft: 1,
    dt: 1 / 30, maxTime: 60, touch: 1, plan: 'land', wHover: 1, seed: 1, method: 'fixed', nAddNode: 0.05, nAddConn: 0.15, nSpecies: 6, nStale: 20, nInit: 'sparse'
  };
  const LANDING = { vy: 2.5, vx: 1.5, ang: 0.25 };   // standard touchdown limits: m/s down, m/s sideways, radians of tilt
  const LANDING_STRICT = { vy: 2.5, vx: 0.3, ang: 0.07 };   // realistic: straight down, barely any sideways speed, under 4° of tilt
  // touch 0 = standard, 1 = realistic; the manager uses values in between to tighten it gradually
  function landLimits(cfg) { const k = Math.max(0, Math.min(1, cfg && cfg.touch != null ? +cfg.touch : 1)); return { vy: LANDING.vy, vx: LANDING.vx + (LANDING_STRICT.vx - LANDING.vx) * k, ang: LANDING.ang + (LANDING_STRICT.ang - LANDING.ang) * k }; }
  // how far the ship's centre may be from the pad centre: accuracy 0 = anywhere with both legs on the pad, 100 = within 1 m
  function targetTol(cfg) { const full = Math.max(1, cfg.padW / 2 - 2), a = (cfg.acc || 0) / 100; return full * (1 - a) + 1 * a; }

  // ---------- mission: terrain, pad, start, wind ----------
  const nearestBody = g => { let best = 'moon', bd = 1e9; for (const k in GRAVITY) { const dd = Math.abs(Math.log(GRAVITY[k].g / g)); if (dd < bd) { bd = dd; best = k; } } return best; };
  // slot (optional) spreads a generation's missions evenly: slot.i of slot.n, with shuffled orders pg/pt/pw so gravity, ground and wind don't move in step
  function makeMission(cfg, seed, slot) {
    const R = rng(seed), q = p => slot ? (slot[p][slot.i] + R()) / slot.n : R(), pick = (table, v, p) => {
      if (v !== 'random' || !slot) return pickKey(table, v, R);
      const ks = Object.keys(table); return ks[(slot[p][slot.i] + slot.off) % ks.length];
    };
    let body, g;
    if (cfg.gRange) { const [lo, hi] = cfg.gRange; g = Math.exp(Math.log(lo) + (Math.log(hi) - Math.log(lo)) * q('pg')); body = nearestBody(g); }   // practice gravity: anywhere in a band
    else { body = pick(GRAVITY, cfg.gravity, 'pg'); g = GRAVITY[body].g; }
    let terr = pick(TERRAIN, cfg.terrain, 'pt');
    let windKey, wind;
    if (cfg.windMax != null) { const s = cfg.windMax * q('pw'); wind = { base: 6 * s, gust: 5 * s }; windKey = s < 0.08 ? 'off' : s < 0.6 ? 'light' : 'gusty'; }   // practice wind: a strength dial up to full gusts
    else { windKey = pick(WIND, cfg.wind, 'pw'); wind = WIND[windKey]; }
    // the manager's extra practice: some missions are swapped for the kind the champion fails most (own random stream, so other missions are unchanged)
    if (cfg.focus) {
      const F = rng((seed ^ 0x5bd1e995) >>> 0), fo = cfg.focus;
      if (F() < (fo.p || 0.35)) {
        if (fo.bodies) { body = fo.bodies[Math.floor(F() * fo.bodies.length)]; g = GRAVITY[body].g; if (cfg.gRange) g = Math.min(cfg.gRange[1], Math.max(cfg.gRange[0], g)); }
        if (fo.terrain) terr = fo.terrain;
        if (fo.wind) {
          if (cfg.windMax != null) { const s = cfg.windMax * (fo.wind === 'gusty' ? 0.6 + 0.4 * F() : fo.wind === 'light' ? 0.08 + 0.52 * F() : 0); wind = { base: 6 * s, gust: 5 * s }; }
          else wind = WIND[fo.wind];
          windKey = fo.wind;
        }
      }
    }
    if (cfg.realWind && !AIR[body]) { wind = WIND.off; windKey = 'off'; }   // realistic test: no wind without air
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
    // hover point for the hover and round-trip plans (own random stream, so the rest of the mission is unchanged)
    let way = null;
    if (cfg.plan === 'hover' || cfg.plan === 'round') {
      const P = rng((seed ^ 0x2545f491) >>> 0), dir = P() < 0.5 ? -1 : 1, off = 40 + P() * 80;
      let wx = padX + dir * off; if (wx < 25 || wx > W - 25) wx = padX - dir * off; wx = Math.max(25, Math.min(W - 25, wx));
      let gmax = -1e9; for (let x = wx - 12; x <= wx + 12; x += step) { const i = Math.max(0, Math.min(n - 1, Math.round(x / step))); gmax = Math.max(gmax, ground[i]); }
      way = { x: wx, y: Math.min(WORLD.H - 30, gmax + (cfg.plan === 'hover' && cfg.hoverH ? cfg.hoverH : 16 + P() * 16)) };
      if (cfg.plan === 'hover' && cfg.from === 'pad' && cfg.hoverAt === 'pad') way = { x: padX, y: padY + (cfg.hoverH || 12) };   // take off and hold above the pad
      else if (cfg.plan === 'hover' && cfg.from !== 'pad') {   // hover missions from the sky: a point below and near the start, so the first job is just to stop and hold
        const hx = Math.max(20, Math.min(W - 20, sx + (P() * 2 - 1) * 30)), i = Math.max(0, Math.min(n - 1, Math.round(hx / step)));
        way = { x: hx, y: Math.max(ground[i] + 16, 108 - 20 - P() * 25) };
      }
    }
    const wsign = R() < 0.5 ? -1 : 1;
    // the manager's physics shake-up: engine and turning strength vary a little per mission, and the sensors get a little noise (own random stream)
    let kT = 1, kR = 1, noise = 0;
    if (cfg.jitter > 0) { const J = rng((seed ^ 0x9e3779b9) >>> 0); kT = 1 + cfg.jitter * 1.5 * (2 * J() - 1); kR = 1 + cfg.jitter * 2 * (2 * J() - 1); noise = cfg.jitter * 0.4; }
    return {
      seed, step, ground, padX, padW, padY, W, H: WORLD.H, body, g, terrain: terr, windKey, kT, kR, noise, way, plan: cfg.plan || 'land',
      start: cfg.plan === 'round' || (cfg.plan === 'hover' && cfg.from === 'pad') ? { x: padX, y: padY + 2, vx: 0, vy: 0, a: 0, onPad: true } : Object.assign({ x: sx, y: 108, vy: -2 }, startPush(cfg, R, slot)),
      wind: { base: wsign * wind.base * (0.5 + 0.5 * R()), gust: wind.gust, ph: R() * 6 }
    };
  }
  // the starting drift and tilt: none for 'center', full by default, or scaled by the manager's push dial
  function startPush(cfg, R, slot) {
    if (cfg.start === 'center') return { vx: 0, a: 0 };
    const pm = cfg.pushMax != null ? cfg.pushMax : 1;
    if (cfg.pushMax != null && slot && slot.pp) { const mag = (slot.pp[slot.i] + R()) / slot.n, sgn = R() < 0.5 ? -1 : 1; return { vx: sgn * mag * 5 * pm, a: (R() * 2 - 1) * 0.3 * pm }; }
    const vx = (R() * 2 - 1) * 5 * pm; return { vx, a: (R() * 2 - 1) * 0.3 * pm };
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
    if (w && w.neat) return neatRun(w, x);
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
    const plan = m.plan || 'land';
    return { x: s.x, y: s.y, vx: s.vx, vy: s.vy, a: s.a, w: 0, fuel: cfg.fuel * (cfg.fuelX || 1) * (plan === 'round' ? 1.6 : 1), t: 0,
      phase: plan === 'land' ? 2 : 0, air: !m.start.onPad, inT: 0, qT: 0, wStart: null, hold: 0, maxHold: 0, nearT: 0, bestD: 1e9, gate: false, thr: 0, rot: 0, brain,
      state: 'flying', impact: 0, up: 0, mem: new Array(cfg.memory).fill(0), radar: null, lastIn: null, burn: 0 };
  }
  // what the pilot can sense: pad direction and height, own motion and attitude, fuel, a downward radar fan
  // radar beam angle from straight down: spread evenly across the fan (total width in degrees, default 80°, so 40° either side)
  function rayAng(cfg, r, n) { const h = (cfg.fan != null ? +cfg.fan : 80) / 2 * Math.PI / 180; return n === 1 ? 0 : -h + 2 * h * r / (n - 1); }
  function sense(m, s, cfg) {
    const rays = [], n = cfg.rays;
    for (let r = 0; r < n; r++) {
      const ang = rayAng(cfg, r, n), dx = Math.sin(ang), dy = -Math.cos(ang);
      let d = 120; for (let t = 2; t < 120; t += 2) { const px = s.x + dx * t, py = s.y + dy * t; if (py <= groundAt(m, px)) { d = t; break; } }
      rays.push(d);
    }
    s.radar = rays;
    const tx = s.phase < 2 && m.way ? m.way.x : m.padX, ty = s.phase < 2 && m.way ? m.way.y : m.padY;   // the target: the hover point until the hover is done, then the pad
    const x = [(tx - s.x) / 100, (s.y - ty) / 100, s.vx / 20, s.vy / 20, Math.sin(s.a), Math.cos(s.a), s.w / 2, s.fuel / Math.max(0.01, cfg.fuel)];
    if (cfg.gravSensor) x.push(m.g / 10);
    for (const d of rays) x.push(d / 120);
    if (cfg.windSensor) x.push(windAt(m, s.t) / 10);
    for (const v of s.mem) x.push(v);
    if (m.noise) for (let i = 0; i < x.length - s.mem.length; i++) x[i] += m.noise * Math.sin(s.t * (17.3 + 3.1 * i) + i * 2.7 + m.seed % 97);   // jittery sensors
    return x;
  }

  function step(m, cfg, s, L, controller, rec) {
    if (s.state !== 'flying') return;
    const dt = cfg.dt, G = m.g, Tmax = 2.4 * G * (m.kT || 1), Rmax = 1.4 * (m.kR || 1);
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
    if (!s.air && s.y - m.start.y > 1) s.air = true;   // lifted off the pad
    if (s.phase < 2 && m.way) {   // fly to the hover point and hold still there for 3 s
      const d = Math.hypot(s.x - m.way.x, s.y - m.way.y); s.bestD = Math.min(s.bestD, d); if (d < 12 && s.air) s.nearT += dt * (1 - d / 12) / (1 + Math.hypot(s.vx, s.vy) / 3) * Math.max(0, Math.cos(s.a)) ** 4;   // only counts while upright
      const tilt = Math.abs(Math.atan2(Math.sin(s.a), Math.cos(s.a)));
      // a real hover: close to the point, nearly still, upright (under 10° of tilt) and not spinning
      if (s.air && d < (cfg.holdR || 4) && Math.hypot(s.vx, s.vy) < (cfg.holdV || 1) && tilt < (cfg.holdTilt || 0.17) && Math.abs(s.w) < 0.5) s.hold += dt; else s.hold = 0;
      s.maxHold = Math.max(s.maxHold, s.hold);
      if (m.plan === 'hover') {
        // a hover flight: the clock starts the first time it is in the window, then every moment inside scores,
        // more for being closer, stiller and more level. Held = in the window at least 80 % of the time.
        const R = cfg.holdR || 4, V = cfg.holdV || 1, Tl = cfg.holdTilt || 0.17, W = cfg.holdFor || 15, v = Math.hypot(s.vx, s.vy);
        const inWin = s.air && d < R && v < V && tilt < Tl && Math.abs(s.w) < 0.5;
        if (inWin && s.wStart == null) s.wStart = s.t;
        if (s.wStart != null) {
          if (inWin) { s.inT += dt; s.qT += dt * (0.4 + 0.6 * ((1 - d / R) + (1 - v / V) + (1 - tilt / Tl)) / 3); }
          if (s.t - s.wStart >= W) { s.state = s.inT >= 0.8 * W ? 'held' : 'drift'; return; }
        }
      } else if (s.hold >= 3) s.phase = 2;
    }
    if (s.phase === 2) { const alt = s.y - m.padY; if (alt > 2.5 && alt < 10 && Math.abs(s.x - m.padX) < m.padW / 2 && Math.abs(s.vx) < 0.5 && Math.abs(s.vy) < 1.5) s.gate = true; }   // paused above the pad before the final drop
    // touchdown: legs 2 m either side, 2 m below the centre (rotated with the ship)
    const c = Math.cos(s.a), sn = Math.sin(s.a);
    const legs = [[-2, -2], [2, -2]].map(([lx, ly]) => [s.x + lx * c - ly * sn, s.y + lx * sn + ly * c]);
    const touch = legs.some(([lx, ly]) => ly <= groundAt(m, lx)) || s.y - 0.5 <= groundAt(m, s.x);
    if (touch && !s.air) {   // still sitting on the pad before take-off
      if (s.y < m.start.y) s.y = m.start.y; s.vy = Math.max(0, s.vy); s.vx = 0; s.w *= 0.5; s.a *= 0.9;
      if (s.t > 8) s.state = 'timeout';
    } else if (touch) {
      s.impact = Math.hypot(s.vx, s.vy);
      const lim = landLimits(cfg), tl = Math.abs(Math.atan2(sn, c));
      const soft = -s.vy < lim.vy && Math.abs(s.vx) < lim.vx && tl < lim.ang;
      s.touchQ = Math.min(1, lim.vy / Math.max(0.01, -s.vy)) * Math.min(1, lim.vx / Math.max(0.01, Math.abs(s.vx))) * Math.min(1, lim.ang / Math.max(0.001, tl));   // how close to a soft touchdown
      const onPad = legs.every(([lx]) => Math.abs(lx - m.padX) <= m.padW / 2);
      s.state = soft && onPad ? (Math.abs(s.x - m.padX) <= targetTol(cfg) ? 'landed' : 'missed') : soft ? 'offpad' : 'crashed';
      if (s.phase < 2 && s.state !== 'crashed') s.state = 'offpad';   // came down before doing the hover
    } else if (s.x < 0 || s.x > m.W || s.y > m.H) s.state = 'lost';   // leaving the visible area counts as flying off
    else if (s.t >= cfg.maxTime * (m.plan === 'round' ? 1.6 : 1)) s.state = 'timeout';
  }

  // Score for one flight. Landing is worth far more than anything else; crashing close and slow beats crashing far and fast.
  function score(m, cfg, s) {
    const plan = m.plan || 'land', wh = cfg.wHover != null ? cfg.wHover : 1;
    const pre = () => 250 * (1 - Math.min(1, s.bestD / 100)) + 200 * Math.min(1, s.nearT / 4) + 300 * Math.min(1, s.maxHold / 3);   // getting to the hover point, lingering slowly near it, then holding there
    const gate = () => s.gate ? (s.state === 'landed' ? 80 : s.state === 'crashed' ? 50 * Math.max(0, 1 - Math.abs(s.x - m.padX) / 120) ** 2 : 30) * wh : 0;
    if (plan === 'hover') {   // getting there, then every second held in the window, weighted by how steady it was
      const W = cfg.holdFor || 15, reach = 200 * (1 - Math.min(1, s.bestD / 100)) + 100 * Math.min(1, s.nearT / 4);
      return s.wStart == null ? reach : 300 + 500 * Math.min(1, s.inT / W) + 400 * Math.min(1, s.qT / W) - (s.state === 'crashed' ? 150 : 0);
    }
    if (plan === 'round') return s.phase < 2 ? pre() : 600 + 0.6 * (landScore(m, cfg, s) + gate());
    return landScore(m, cfg, s) + gate();
  }
  function landScore(m, cfg, s) {
    const d = Math.min(1, Math.abs(s.x - m.padX) / 120), tilt = Math.min(1, Math.abs(Math.atan2(Math.sin(s.a), Math.cos(s.a))));
    const near = 1 - d, slow = 1 / (1 + s.impact / 4);   // keeps rewarding every bit of slowing, even at high speed
    const upright = 150 * s.up / Math.max(1, s.t);           // tumbling end over end is not flying
    switch (s.state) {
      case 'landed': return 1000 + 300 * cfg.wFuel * (s.fuel / Math.max(0.01, cfg.fuel)) - 60 * cfg.wSoft * s.impact + 150 * (cfg.wCenter || 0) * Math.max(0, 1 - Math.abs(s.x - m.padX) / (m.padW / 2));
      case 'missed': return 700 + 250 * Math.max(0, 1 - Math.abs(s.x - m.padX) / (m.padW / 2));   // on the pad, outside the target zone
      case 'offpad': return 300 + 300 * near + upright;
      case 'crashed': return 250 * near * near + 450 * slow * slow * near * near - 50 * tilt + upright + 100 * (s.touchQ || 0) * near * near;   // nearly soft counts for something
      case 'timeout': { const h = Math.min(1, Math.abs(s.y - m.padY) / 100); return 300 * near * near * (1 - h) + 50 + upright; }
      default: return -100;
    }
  }

  // ---------- hand-tuned autopilot (PID-style), for comparison ----------
  function autopilot(m, s, cfg) {
    if (s.phase < 2 && m.way) {   // go to the hover point and hold there
      const G = m.g, Tmax = 2.4 * G, dx = m.way.x - s.x, dy = m.way.y - s.y, clear = s.radar ? Math.min(...s.radar) : 100;
      const vxT = Math.max(-6, Math.min(6, dx * 0.4)), aT = Math.max(-0.4, Math.min(0.4, -(vxT - s.vx) * 0.35));
      const rot = Math.max(-1, Math.min(1, (aT - s.a) * 4 - s.w * 2.5));
      const vyT = Math.max(-3, Math.min(3, dy * 0.6 + (clear < 12 ? (12 - clear) * 0.5 : 0)));
      return [Math.max(0, Math.min(1, (G + (vyT - s.vy) * 1.8) / (Tmax * Math.max(0.3, Math.cos(s.a))))), rot];
    }
    const G = m.g, Tmax = 2.4 * G, dx = m.padX - s.x, alt = s.y - m.padY;
    const clear = s.radar ? Math.min(...s.radar) : 100;                           // closest ground in the radar fan
    const vMax = Math.min(10, Math.sqrt(2 * 0.5 * G * 2.4 * 0.35 * Math.abs(dx)) + 0.5);
    const vxT = Math.sign(dx) * Math.min(vMax, Math.abs(dx) * 0.35);             // drift toward the target, slowing as it nears
    const lim = landLimits(cfg), fine = alt < 6;   // last few metres: stop drifting with small leans, then level out
    const aT = alt < 3 ? Math.max(-lim.ang * 0.5, Math.min(lim.ang * 0.5, s.vx * 0.3)) : fine ? Math.max(-0.3, Math.min(0.3, s.vx * 0.5)) : Math.max(-0.5, Math.min(0.5, -(vxT - s.vx) * 0.35));
    const rot = Math.max(-1, Math.min(1, (aT - s.a) * 4 - s.w * 2.5));
    // far away: hold 25 m above the pad and clear of hills; over the pad but off target: hover at 8 m and line up; on target: come down
    const tol = targetTol(cfg), aligned = Math.abs(dx) < Math.max(0.45, tol * 0.7), nearPad = Math.abs(dx) < m.padW / 2 + 2;
    const vyT = !nearPad ? Math.max(-4, Math.min(3, (25 - alt) * 0.3 + (clear < 15 ? (15 - clear) * 0.5 : 0)))
      : !aligned ? Math.max(-1.5, Math.min(1.5, (8 - alt) * 0.4))
      : alt < 6 && alt > 3 && Math.abs(s.vx) > lim.vx * 0.5 ? Math.max(-0.5, Math.min(0.5, (4.5 - alt) * 0.5)) : alt <= 3 ? -1.8 : -Math.max(1.0, Math.min(6, alt * 0.15));   // too much drift: hold above the pad until it's gone, then drop in briskly   // too much drift: hold just above the pad until it's gone
    const thr = Math.max(0, Math.min(1, (G + (vyT - s.vy) * 1.8) / (Tmax * Math.max(0.3, Math.cos(s.a)))));
    return [thr, rot];
  }

  // ---------- evolution ----------
  // selection fitness: the average score, minus a penalty for uneven results when the manager asks for steadiness
  // success on the step's own missions (review missions left out): share of all ships' flights, and the best single ship
  function succ(ev, st) {
    let bestOk = 0; for (const v of ev.ok) bestOk = Math.max(bestOk, v);
    return { failHeldS: st.fhN ? st.fhT / st.fhN : null, frontPct: st.fN ? 100 * (st.fOk || 0) / st.fN : 100 * st.landed / Math.max(1, st.n), bestOk, fM: ev.fM, bestPerfect: ev.fM > 0 && bestOk === ev.fM };
  }
  // fly a slice of the population through a generation's missions, one ship at a time (used by the background workers;
  // ships never meet, so this gives exactly the same results as flying them all together)
  function newStats() { return { landed: 0, held: 0, drift: 0, missed: 0, crashed: 0, offpad: 0, timeout: 0, lost: 0, impact: 0, fuel: 0, n: 0, fN: 0, fOk: 0, fhT: 0, fhN: 0 }; }
  function evalChunk(cfg, L, pilots, missions) {
    const n = pilots.length, tot = new Float64Array(n), sq = new Float64Array(n), ok = new Int32Array(n), st = newStats();
    for (const m of missions) for (let i = 0; i < n; i++) {
      const s = newShip(m, pilots[i], cfg); while (s.state === 'flying') step(m, cfg, s, L);
      const sc = score(m, cfg, s); tot[i] += sc; sq[i] += sc * sc; st[s.state]++; st.n++;
      if (!m.rev) { if (m.plan === 'hover' && s.state !== 'held') { st.fhT += s.inT || 0; st.fhN++; } st.fN++; if (s.state === 'landed' || s.state === 'held') { st.fOk++; ok[i]++; } }
      if (s.state === 'landed') { st.impact += s.impact; st.fuel += s.fuel / Math.max(0.01, cfg.fuel); }
    }
    return { tot, sq, ok, st };
  }
  // put the workers' results together and breed the next generation
  function applyEval(ev, parts) {
    const n = ev.brains.length; ev.tot = new Float64Array(n); ev.sq = new Float64Array(n); ev.ok = new Int32Array(n); ev.stats = newStats();
    for (const p of parts) {
      ev.tot.set(p.tot, p.i0); ev.sq.set(p.sq, p.i0); ev.ok.set(p.ok, p.i0);
      for (const k in p.st) ev.stats[k] += p.st[k];
    }
    ev.fM = ev.missions.filter(m => !m.rev).length; ev.k = ev.cfg.scen;
    return ev.breed();
  }
  function steadyFit(tot, sq, cfg) {
    const n = cfg.scen, k = cfg.steady || 0, f = new Float64Array(tot.length);
    for (let i = 0; i < tot.length; i++) { const mu = tot[i] / n; f[i] = k > 0 && sq ? mu - k * Math.sqrt(Math.max(0, sq[i] / n - mu * mu)) : mu; }
    return f;
  }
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
      ev.token = (ev.token || 0) + 1;
      ev.missions = missionSet(cfg, cfg.scen, R);
      ev.k = 0; ev.tot = new Float64Array(cfg.pop); ev.sq = new Float64Array(cfg.pop); ev.ok = new Int32Array(cfg.pop); ev.fM = 0; ev.stats = { landed: 0, held: 0, drift: 0, missed: 0, crashed: 0, offpad: 0, timeout: 0, lost: 0, impact: 0, fuel: 0, n: 0 };
      ev.startMission();
    };
    ev.startMission = function () { ev.m = ev.missions[ev.k]; ev.ships = ev.brains.map(b => newShip(ev.m, b, cfg)); };
    ev.flying = () => ev.ships.reduce((n, s) => n + (s.state === 'flying' ? 1 : 0), 0);
    ev.tick = function () { for (const s of ev.ships) step(ev.m, cfg, s, L); };
    // call when nobody is flying; returns a generation record when the generation is complete
    ev.endMission = function () {
      ev.ships.forEach((s, i) => {
        const sc = score(ev.m, cfg, s); ev.tot[i] += sc; ev.sq[i] += sc * sc;
        const st = ev.stats; st[s.state]++; st.n++;
        if (!ev.m.rev) { if (ev.m.plan === 'hover' && s.state !== 'held') { st.fhT = (st.fhT || 0) + (s.inT || 0); st.fhN = (st.fhN || 0) + 1; } st.fN = (st.fN || 0) + 1; if (s.state === 'landed' || s.state === 'held') { st.fOk = (st.fOk || 0) + 1; ev.ok[i]++; } }
        if (s.state === 'landed') { st.impact += s.impact; st.fuel += s.fuel / Math.max(0.01, cfg.fuel); }
      });
      if (!ev.m.rev) ev.fM++;
      ev.k++;
      if (ev.k < cfg.scen) { ev.startMission(); return null; }
      return ev.breed();
    };
    ev.breed = function () {
      const n = cfg.pop, order = Array.from(ev.tot.keys()).sort((a, b) => ev.tot[b] - ev.tot[a]), st = ev.stats;
      const rec = { gen: ev.gen, best: ev.tot[order[0]] / cfg.scen, avg: ev.tot.reduce((s, v) => s + v, 0) / n / cfg.scen,
        landPct: 100 * st.landed / st.n, heldPct: 100 * st.held / st.n, driftPct: 100 * st.drift / st.n, missPct: 100 * st.missed / st.n, crashPct: 100 * st.crashed / st.n, offPct: 100 * st.offpad / st.n, timePct: 100 * (st.timeout + st.lost) / st.n,
        impact: st.landed ? st.impact / st.landed : null, fuel: st.landed ? 100 * st.fuel / st.landed : null, mut: ev.mutNow,
        cond: { gravity: cfg.gravity, terrain: cfg.terrain, wind: cfg.wind }, ...succ(ev, st) };
      ev.hist.push(rec); if (ev.hist.length > 5000) ev.hist.splice(0, ev.hist.length - 5000);
      ev.best = Float64Array.from(ev.brains[order[0]]);
      ev.mutNow = cfg.anneal ? Math.max(cfg.annealMin, ev.mutNow * 0.97) : cfg.mutSize;
      const fit = steadyFit(ev.tot, ev.sq, cfg), ord = Array.from(fit.keys()).sort((a, b) => fit[b] - fit[a]);
      const nI = Math.max(1, Math.min(4, cfg.islands || 1)), isl = k => k % nI;
      // tune-up mode: every child is a small variation of the champion
      const pick = I => { if (cfg.local) return ev.brains[ord[0]]; let b = -1; for (let q = 0; q < (cfg.tour || 3); q++) { let k = Math.floor(R() * n); if (nI > 1) k = Math.min(n - 1, I + nI * Math.floor(R() * Math.ceil((n - I) / nI))); if (b < 0 || fit[k] > fit[b]) b = k; } return ev.brains[b]; };
      const next = new Array(n);
      // elites: the best of each group keep their places, so groups stay separate
      for (let I = 0; I < nI; I++) { const mem = ord.filter(k => isl(k) === I), e = nI > 1 ? Math.max(1, Math.round(cfg.elite / nI)) : Math.min(cfg.elite, n); let slot = I; for (let q = 0; q < e && q < mem.length; q++) { while (slot < n && next[slot]) slot += nI; if (slot < n) next[slot] = Float64Array.from(ev.brains[mem[q]]); } }
      if (nI > 1 && ev.gen % 20 === 19) for (let I = 0; I < nI; I++) { if (isl(ord[0]) === I) continue; let slot = I; while (slot < n && next[slot]) slot += nI; if (slot < n) next[slot] = Float64Array.from(ev.brains[ord[0]]); }   // every 20 generations the overall champion visits each group
      for (let j = 0; j < n; j++) {
        if (next[j]) continue;
        const a = pick(isl(j)), b = pick(isl(j)), w = new Float64Array(nW);
        for (let i = 0; i < nW; i++) { w[i] = R() < 0.5 ? a[i] : b[i]; if (R() < cfg.mutRate) w[i] += R.gauss() * ev.mutNow; }
        next[j] = w;
      }
      ev.brains = next; ev.gen++;
      ev.newGen();
      return rec;
    };
    ev.runGen = function () { let r = null; while (!r) { while (ev.flying()) ev.tick(); r = ev.endMission(); } return r; };
    ev.slice = (i0, i1) => ({ kind: 'w', brains: ev.brains.slice(i0, i1).map(b => Float64Array.from(b)) });
    ev.export = () => ({ app: 'landerlab', v: 1, layers: L, hidden: cfg.hidden, act: cfg.act, memory: cfg.memory, rays: cfg.rays, fan: cfg.fan, windSensor: !!cfg.windSensor, gravSensor: !!cfg.gravSensor, gen: ev.gen,
      w: Array.from(ev.best || ev.brains[0], v => +v.toFixed(4)) });
    ev.newGen();
    return ev;
  }


  // ---------- NEAT: brains that grow their own wiring ----------
  // node ids: inputs 0..nIn-1, bias nIn, outputs nIn+1.., hidden after that; connections carry innovation numbers so different shapes can still be crossed
  const cloneGenome = g => ({ nodes: g.nodes.map(n => ({ id: n.id, t: n.t })), conns: g.conns.map(c => ({ a: c.a, b: c.b, w: c.w, on: c.on, inn: c.inn })), fit: g.fit || 0, sp: g.sp });
  function compileNeat(g, nI) {
    const idx = new Map(); g.nodes.forEach((n, i) => idx.set(n.id, i));
    const nN = g.nodes.length, inc = Array.from({ length: nN }, () => []);
    for (const c of g.conns) if (c.on && idx.has(c.a) && idx.has(c.b)) inc[idx.get(c.b)].push(idx.get(c.a), c.w);
    const order = [], st = new Uint8Array(nN);
    const visit = i => { if (st[i]) return; st[i] = 1; const l = inc[i]; for (let k = 0; k < l.length; k += 2) visit(l[k]); if (g.nodes[i].t === 'h' || g.nodes[i].t === 'o') order.push(i); };
    g.nodes.forEach((n, i) => { if (n.t === 'o') visit(i); });
    return { neat: true, genome: g, nN, order, inc, inIdx: Array.from({ length: nI }, (_, i) => idx.get(i)), biasIdx: idx.get(nI), outIdx: g.nodes.map((n, i) => n.t === 'o' ? i : -1).filter(i => i >= 0), val: new Float64Array(nN) };
  }
  function neatRun(net, x) {
    const v = net.val; for (let i = 0; i < x.length; i++) if (net.inIdx[i] != null) v[net.inIdx[i]] = x[i]; v[net.biasIdx] = 1;
    for (const i of net.order) { const l = net.inc[i]; let s = 0; for (let k = 0; k < l.length; k += 2) s += v[l[k]] * l[k + 1]; v[i] = Math.tanh(s); }
    return net.outIdx.map(i => v[i]);
  }
  // a brain to keep: weights for a fixed-shape brain, the genome for a NEAT one
  const brainSnap = b => b && b.neat ? cloneGenome(b.genome) : Array.from(b || []);
  function NeatPop(nI, nO, cfg, R, ev, saved) {
    const BIAS = nI, OUT0 = nI + 1;
    const N = { gen: 0, nextNode: OUT0 + nO, nextInnov: 0, innov: new Map(), splits: new Map(), species: [], nextSpecies: 1, compat: 1.6, genomes: [], champ: null };
    const innovOf = (a, b) => { const k = a + '>' + b; let v = N.innov.get(k); if (v == null) { v = N.nextInnov++; N.innov.set(k, v); } return v; };
    const baseNodes = () => { const ns = []; for (let i = 0; i < nI; i++) ns.push({ id: i, t: 'i' }); ns.push({ id: BIAS, t: 'b' }); for (let o = 0; o < nO; o++) ns.push({ id: OUT0 + o, t: 'o' }); return ns; };
    const shuffle = n => { const a = Array.from({ length: n }, (_, i) => i); for (let i = n - 1; i > 0; i--) { const j = Math.floor(R() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
    const pick = a => a[Math.floor(R() * a.length)];
    N.newGenome = function () {
      const g = { nodes: baseNodes(), conns: [], fit: 0 };
      for (let o = 0; o < nO; o++) {
        const srcs = cfg.nInit === 'full' ? Array.from({ length: nI + 1 }, (_, i) => i) : [BIAS].concat(shuffle(nI).slice(0, 3));   // sparse: each control hears the bias and 3 random senses
        for (const s of srcs) g.conns.push({ a: s, b: OUT0 + o, w: R.gauss(), on: true, inn: innovOf(s, OUT0 + o) });
      }
      return g;
    };
    function createsCycle(g, a, b) {
      if (a === b) return true;
      const out = new Map(); for (const c of g.conns) { if (!out.has(c.a)) out.set(c.a, []); out.get(c.a).push(c.b); }
      const st = [b], seen = new Set();
      while (st.length) { const x = st.pop(); if (x === a) return true; if (seen.has(x)) continue; seen.add(x); for (const y of out.get(x) || []) st.push(y); }
      return false;
    }
    function addConn(g) {
      const from = g.nodes.filter(n => n.t !== 'o'), to = g.nodes.filter(n => n.t === 'h' || n.t === 'o');
      for (let k = 0; k < 20; k++) { const a = pick(from).id, b = pick(to).id; if (g.conns.some(c => c.a === a && c.b === b) || createsCycle(g, a, b)) continue; g.conns.push({ a, b, w: R.gauss() * 0.5, on: true, inn: innovOf(a, b) }); return; }
    }
    function addNode(g) {
      const on = g.conns.filter(c => c.on); if (!on.length) return;
      const c = pick(on); c.on = false;
      let id = N.splits.get(c.inn);
      if (id == null || g.nodes.some(n => n.id === id)) { id = N.nextNode++; if (!N.splits.has(c.inn)) N.splits.set(c.inn, id); }
      g.nodes.push({ id, t: 'h' });
      g.conns.push({ a: c.a, b: id, w: 1, on: true, inn: innovOf(c.a, id) }, { a: id, b: c.b, w: c.w, on: true, inn: innovOf(id, c.b) });
    }
    // mutation size and rate come from the usual Training settings (and the manager), so annealing and boosts work the same
    N.mutate = function (g) {
      const pw = Math.min(0.9, cfg.mutRate * 5), size = ev.mutNow;
      for (const c of g.conns) { if (R() < 0.02) c.w = R.gauss(); else if (R() < pw) c.w += R.gauss() * size; c.w = Math.max(-8, Math.min(8, c.w)); }
      if (R() < cfg.nAddConn) addConn(g);
      if (R() < cfg.nAddNode) addNode(g);
      if (R() < 0.01 && g.conns.length) { const c = pick(g.conns); c.on = !c.on; }
    };
    function crossover(p1, p2) {
      const m2 = new Map(p2.conns.map(c => [c.inn, c]));
      const conns = p1.conns.map(c => { const d = m2.get(c.inn), src = d && R() < 0.5 ? d : c, n = { a: c.a, b: c.b, w: src.w, on: true, inn: c.inn }; if ((!c.on || (d && !d.on)) && R() < 0.75) n.on = false; return n; });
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
      const nrm = Math.max(1, g1.conns.length, g2.conns.length);
      return (exc + dis) / nrm + 0.5 * (match ? wd / match : 0);
    }
    N.speciate = function () {
      for (const s of N.species) s.members = [];
      for (const g of N.genomes) {
        let sp = null; for (const s of N.species) if (distance(g, s.rep) < N.compat) { sp = s; break; }
        if (!sp) { sp = { id: N.nextSpecies, hue: (N.nextSpecies * 137.508 + 190) % 360, rep: g, members: [], best: -Infinity, stale: 0, born: N.gen }; N.nextSpecies++; N.species.push(sp); }
        sp.members.push(g); g.sp = sp.id;
      }
      N.species = N.species.filter(s => s.members.length);
      if (N.species.length < cfg.nSpecies) N.compat = Math.max(0.2, N.compat * 0.92); else if (N.species.length > cfg.nSpecies) N.compat = Math.min(20, N.compat * 1.08);
    };
    // forget innovation and split records for connections no living genome carries any more (numbers keep counting up, so nothing clashes)
    N.prune = function () {
      const keep = new Set(), gs = N.genomes.concat(N.species.map(s => s.rep).filter(Boolean), N.champ ? [N.champ] : []);
      for (const g of gs) for (const c of g.conns) keep.add(c.inn);
      for (const [k, v] of N.innov) if (!keep.has(v)) N.innov.delete(k);
      for (const k of N.splits.keys()) if (!keep.has(k)) N.splits.delete(k);
    };
    N.epoch = function () {
      const gs = N.genomes; let best = gs[0]; for (const g of gs) if (g.fit > best.fit) best = g;
      N.champ = cloneGenome(best);
      for (const s of N.species) { const m = Math.max(...s.members.map(g => g.fit)); if (m > s.best) { s.best = m; s.stale = 0; } else s.stale++; }
      const ranked = N.species.slice().sort((a, b) => b.best - a.best);
      const alive = N.species.filter(s => s.stale < cfg.nStale || ranked.indexOf(s) < 2);
      const adj = alive.map(s => { const a = s.members.reduce((t, g) => t + g.fit, 0) / s.members.length; s.ema = s.ema == null ? a : s.ema * 0.6 + a * 0.4; return s.ema; });
      const lo = Math.min(...adj); for (let i = 0; i < adj.length; i++) adj[i] = adj[i] - lo + Math.max(1, 0.1 * Math.abs(lo));
      const tot = adj.reduce((a, b) => a + b, 0) || 1, want = adj.map(a => a / tot * cfg.pop), shares = want.map(Math.floor);
      let left = cfg.pop - shares.reduce((a, b) => a + b, 0);
      want.map((w, i) => [w - Math.floor(w), i]).sort((a, b) => b[0] - a[0]).forEach(([, i]) => { if (left > 0) { shares[i]++; left--; } });
      const next = [];
      alive.forEach((s, i) => {
        const n = shares[i]; if (!n) return;
        const ms = s.members.slice().sort((a, b) => b.fit - a.fit), pool = ms.slice(0, Math.max(1, Math.ceil(ms.length * 0.3)));
        let made = 0; if (ms.length >= 3) { next.push(cloneGenome(ms[0])); made++; }
        while (made < n) {
          let child;
          if (R() < 0.75) { const a = pick(pool), b = R() < 0.02 && alive.length > 1 ? pick(pick(alive).members) : pick(pool); child = a.fit >= b.fit ? crossover(a, b) : crossover(b, a); }
          else child = cloneGenome(pick(pool));
          N.mutate(child); next.push(child); made++;
        }
      });
      while (next.length < cfg.pop) { const c = cloneGenome(best); N.mutate(c); next.push(c); }
      next.length = cfg.pop;
      for (const s of alive) s.rep = pick(s.members);
      N.species = alive; N.genomes = next; N.gen++; N.speciate();
    };
    N.export = () => ({ gen: N.gen, nextNode: N.nextNode, nextInnov: N.nextInnov, compat: N.compat, nextSpecies: N.nextSpecies, innov: Array.from(N.innov), splits: Array.from(N.splits),
      genomes: N.genomes.map(cloneGenome), champ: N.champ, species: N.species.map(s => ({ id: s.id, hue: s.hue, best: isFinite(s.best) ? s.best : null, stale: s.stale, born: s.born, rep: cloneGenome(s.rep), ema: s.ema })) });
    // learn the numbering of a genome we were handed, so new genes don't clash with its old ones
    const absorb = g => { for (const n of g.nodes) N.nextNode = Math.max(N.nextNode, n.id + 1); for (const c of g.conns) { N.innov.set(c.a + '>' + c.b, c.inn); N.nextInnov = Math.max(N.nextInnov, c.inn + 1); } };
    if (saved && saved.genomes) {
      Object.assign(N, { gen: saved.gen || 0, nextNode: saved.nextNode, nextInnov: saved.nextInnov, compat: saved.compat || 1.6, nextSpecies: saved.nextSpecies || 1, champ: saved.champ || null });
      N.innov = new Map(saved.innov || []); N.splits = new Map(saved.splits || []);
      N.genomes = saved.genomes.map(cloneGenome); for (const g of N.genomes) absorb(g);
      N.species = (saved.species || []).map(s => Object.assign({ members: [] }, s, { best: s.best == null ? -Infinity : s.best }));
      while (N.genomes.length < cfg.pop) { const c = cloneGenome(pick(N.genomes)); N.mutate(c); N.genomes.push(c); }
      N.genomes.length = cfg.pop;
    } else if (saved && saved.seed) {   // a whole population grown from one genome (a loaded pilot or the manager's best brain)
      absorb(saved.seed);
      for (let i = 0; i < cfg.pop; i++) { const c = cloneGenome(saved.seed); if (i > 0) N.mutate(c); N.genomes.push(c); }
      N.champ = cloneGenome(saved.seed);
    } else for (let i = 0; i < cfg.pop; i++) N.genomes.push(N.newGenome());
    N.speciate();
    return N;
  }
  // same interface as Evolver, so missions, the manager, Compare and Watch all work unchanged
  function NeatEvolver(cfgIn, saved) {
    const cfg = Object.assign({}, DEFAULTS, cfgIn || {});
    const R = rng(cfg.seed), nI = nIn(cfg), nO = 2 + cfg.memory;
    const ev = { cfg, L: null, neatMode: true, gen: saved && saved.gen || 0, hist: saved && saved.hist ? saved.hist.slice() : [], best: null, mutNow: cfg.anneal && saved && saved.mutNow ? saved.mutNow : cfg.mutSize };
    const seed = saved && saved.w && !Array.isArray(saved.w) && saved.w.conns ? saved.w : null;
    const N = NeatPop(nI, nO, cfg, R, ev, saved && saved.neat ? saved.neat : seed ? { seed } : null);
    ev.neat = N; if (saved && saved.gen != null) N.gen = saved.gen;
    const compileAll = () => { ev.brains = N.genomes.map(g => compileNeat(g, nI)); };
    compileAll();
    if (N.champ) ev.best = compileNeat(N.champ, nI);
    ev.newGen = function () {
      ev.token = (ev.token || 0) + 1;
      ev.missions = missionSet(cfg, cfg.scen, R);
      ev.k = 0; ev.tot = new Float64Array(ev.brains.length); ev.sq = new Float64Array(ev.brains.length); ev.ok = new Int32Array(ev.brains.length); ev.fM = 0; ev.stats = { landed: 0, held: 0, drift: 0, missed: 0, crashed: 0, offpad: 0, timeout: 0, lost: 0, impact: 0, fuel: 0, n: 0 };
      ev.startMission();
    };
    ev.startMission = function () { ev.m = ev.missions[ev.k]; ev.ships = ev.brains.map(b => newShip(ev.m, b, cfg)); };
    ev.flying = () => ev.ships.reduce((n, s) => n + (s.state === 'flying' ? 1 : 0), 0);
    ev.tick = function () { for (const s of ev.ships) step(ev.m, cfg, s, null); };
    ev.endMission = function () {
      ev.ships.forEach((s, i) => { const sc = score(ev.m, cfg, s); ev.tot[i] += sc; ev.sq[i] += sc * sc; const st = ev.stats; st[s.state]++; st.n++; if (!ev.m.rev) { if (ev.m.plan === 'hover' && s.state !== 'held') { st.fhT = (st.fhT || 0) + (s.inT || 0); st.fhN = (st.fhN || 0) + 1; } st.fN = (st.fN || 0) + 1; if (s.state === 'landed' || s.state === 'held') { st.fOk = (st.fOk || 0) + 1; ev.ok[i]++; } } if (s.state === 'landed') { st.impact += s.impact; st.fuel += s.fuel / Math.max(0.01, cfg.fuel); } });
      if (!ev.m.rev) ev.fM++;
      ev.k++;
      if (ev.k < cfg.scen) { ev.startMission(); return null; }
      return ev.breed();
    };
    ev.breed = function () {
      const n = ev.brains.length, st = ev.stats; let bi = 0; for (let i = 1; i < n; i++) if (ev.tot[i] > ev.tot[bi]) bi = i;
      const fit = steadyFit(ev.tot, ev.sq, cfg); N.genomes.forEach((g, i) => { g.fit = fit[i]; });
      const champ = N.genomes[bi];
      const rec = { gen: ev.gen, best: ev.tot[bi] / cfg.scen, avg: ev.tot.reduce((s, v) => s + v, 0) / n / cfg.scen,
        landPct: 100 * st.landed / st.n, heldPct: 100 * st.held / st.n, driftPct: 100 * st.drift / st.n, missPct: 100 * st.missed / st.n, crashPct: 100 * st.crashed / st.n, offPct: 100 * st.offpad / st.n, timePct: 100 * (st.timeout + st.lost) / st.n,
        impact: st.landed ? st.impact / st.landed : null, fuel: st.landed ? 100 * st.fuel / st.landed : null, mut: ev.mutNow,
        cond: { gravity: cfg.gravity, terrain: cfg.terrain, wind: cfg.wind }, ...succ(ev, st),
        nSpecies: N.species.length, hidden: champ.nodes.filter(x => x.t === 'h').length, conns: champ.conns.filter(c => c.on).length,
        avgHidden: N.genomes.reduce((t, g) => t + g.nodes.filter(x => x.t === 'h').length, 0) / n };
      ev.hist.push(rec); if (ev.hist.length > 5000) ev.hist.splice(0, ev.hist.length - 5000);
      ev.best = compileNeat(cloneGenome(champ), nI);
      ev.mutNow = cfg.anneal ? Math.max(cfg.annealMin, ev.mutNow * 0.97) : cfg.mutSize;
      N.epoch(); if (ev.gen % 10 === 0) N.prune(); compileAll(); ev.gen++;
      ev.newGen();
      return rec;
    };
    ev.runGen = function () { let r = null; while (!r) { while (ev.flying()) ev.tick(); r = ev.endMission(); } return r; };
    ev.slice = (i0, i1) => ({ kind: 'neat', nI, brains: N.genomes.slice(i0, i1).map(g => ({ nodes: g.nodes, conns: g.conns })) });
    ev.export = () => ({ app: 'landerlab', v: 1, method: 'neat', memory: cfg.memory, rays: cfg.rays, fan: cfg.fan, windSensor: !!cfg.windSensor, gravSensor: !!cfg.gravSensor, gen: ev.gen,
      genome: brainSnap(ev.best || ev.brains[0]) });
    ev.newGen();
    return ev;
  }

  // fly n fresh missions with one pilot (brain weights or 'auto'), no learning
  function shuffled(n, R) { const a = Array.from({ length: n }, (_, i) => i); for (let i = n - 1; i > 0; i--) { const j = Math.floor(R() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
  // n missions spread evenly over everything 'random' or banded in cfg (cfg.strat === false: plain random)
  const markRev = m => { m.rev = true; return m; };
  function missionSet(cfg, n, R) {
    const sl = cfg.strat === false ? null : { n, off: Math.floor(R() * 8), pg: shuffled(n, R), pt: shuffled(n, R), pw: shuffled(n, R), pp: shuffled(n, R) };
    const ms = Array.from({ length: n }, (_, i) => makeMission(cfg, Math.floor(R() * 1e9), sl && Object.assign({ i }, sl)));
    // the manager's extras: some slots become review missions (earlier stages), a preview of the next stage, or replays of missions the champion failed
    if (cfg.review || cfg.replay) {
      const pos = shuffled(n, R), plain = { review: null, replay: null, focus: null };
      let k = 0; const take = p => Math.min(n - k, Math.floor(n * p + R()));
      if (cfg.replay && cfg.replay.seeds.length) for (let c = take(cfg.replay.p); c > 0; c--) ms[pos[k++]] = markRev(makeMission(Object.assign({}, cfg, plain), cfg.replay.seeds[Math.floor(R() * cfg.replay.seeds.length)]));
      if (cfg.review && cfg.review.sets.length && cfg.reviewP > 0) for (let c = take(cfg.reviewP); c > 0; c--) ms[pos[k++]] = markRev(makeMission(Object.assign({}, cfg, cfg.review.sets[Math.floor(R() * cfg.review.sets.length)], plain), Math.floor(R() * 1e9)));
      if (cfg.review && cfg.review.next && cfg.reviewP > 0) for (let c = take(cfg.reviewP / 2); c > 0; c--) ms[pos[k++]] = markRev(makeMission(Object.assign({}, cfg, cfg.review.next, plain), Math.floor(R() * 1e9)));
    }
    return ms;
  }
  // like bench, but on an evenly spread, repeatable set of missions: the manager's yardstick
  function benchSet(cfgIn, pilot, n, seed) {
    const cfg = Object.assign({}, DEFAULTS, cfgIn), L = layersFor(cfg), ms = missionSet(Object.assign({}, cfg, { strat: true }), n, rng(seed));
    let landed = 0;
    for (const m of ms) { const s = newShip(m, pilot, cfg); while (s.state === 'flying') step(m, cfg, s, L, null); if (s.state === 'landed') landed++; }
    return 100 * landed / n;
  }
  // the same test, broken down by world, wind and ground: where the champion fails
  function benchDetail(cfgIn, pilot, n, seed) {
    const cfg = Object.assign({}, DEFAULTS, cfgIn), L = layersFor(cfg), ms = missionSet(Object.assign({}, cfg, { strat: true }), n, rng(seed));
    const by = { body: {}, wind: {}, terrain: {} }; let landed = 0;
    const add = (t, k, ok) => { const e = t[k] || (t[k] = [0, 0]); e[0] += ok; e[1]++; };
    for (const m of ms) {
      const s = newShip(m, pilot === 'auto' ? null : pilot, cfg); while (s.state === 'flying') step(m, cfg, s, L, pilot === 'auto' ? autopilot : null);
      const ok = s.state === 'landed' ? 1 : 0; landed += ok;
      add(by.body, m.body, ok); add(by.wind, m.windKey, ok); add(by.terrain, m.terrain, ok);
    }
    return { pct: 100 * landed / n, by };
  }
  function bench(cfgIn, pilot, n, seed) {
    const cfg = Object.assign({}, DEFAULTS, cfgIn), R = rng(seed), L = layersFor(cfg);
    const out = { landed: 0, held: 0, drift: 0, missed: 0, crashed: 0, offpad: 0, timeout: 0, lost: 0, impact: 0, fuel: 0, n };
    for (let k = 0; k < n; k++) {
      const m = makeMission(cfg, Math.floor(R() * 1e9)), s = newShip(m, pilot === 'auto' ? null : pilot, cfg);
      while (s.state === 'flying') step(m, cfg, s, L, pilot === 'auto' ? autopilot : null);
      out[s.state]++; if (s.state === 'landed') { out.impact += s.impact; out.fuel += s.fuel / cfg.fuel; }
    }
    out.landPct = 100 * (out.landed + out.held) / n;   // a held hover counts as a success out.avgImpact = out.landed ? out.impact / out.landed : null; out.avgFuel = out.landed ? 100 * out.fuel / out.landed : null;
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
  const WINDMAX = { off: 0, light: 0.5, gusty: 1, random: 1 };   // goal wind as a strength dial (light is about half of gusty)
  // gravity widens as a band (always keeping the easy end), wind strength rises in small steps
  // The ladder is built one change at a time. Each skill has its own steps, easiest first, and the skills take turns moving up one notch:
  // ground, gravity, starting drift, wind, landing pad, touchdown, flight plan, accuracy. Every step changes exactly one thing.
  const GOAL_DEFAULTS = { plan: 'land', touch: 1, scen: 3, pop: 50, mutRate: 0.12, wFuel: 1, wSoft: 1, maxTime: 60 };
  const MKEYS = ['gRange', 'gravity', 'terrain', 'wind', 'windMax', 'padW', 'acc', 'pushMax', 'touch', 'plan'];
  const TURNS = ['terrain', 'grav', 'push', 'wind', 'grav', 'pad', 'touch', 'plan', 'grav', 'wind', 'acc'];
  function buildLadder(goal) {
    goal = Object.assign({}, GOAL_DEFAULTS, goal);
    const gHi = goal.gravity === 'random' ? 9.81 : GRAVITY[goal.gravity].g, wMax = WINDMAX[goal.wind];
    const uniq = a => a.filter((v, i) => i === 0 || JSON.stringify(v) !== JSON.stringify(a[i - 1]));
    const terr = goal.terrain === 'flat' ? ['flat'] : goal.terrain === 'hills' ? ['flat', 'hills'] : ['flat', 'hills', goal.terrain];
    const grav = uniq([1.75, 1.9, 3.0, 4.5, 6.5, 9.81].map(h => Math.min(h, gHi)).map((h, i) => i === 0 ? [Math.min(1.5, h), h] : [Math.min(1.3, h), h]));
    const LEVELS = {
      terrain: terr, grav, push: goal.start === 'center' ? [0] : [0, 0.5, 1],
      wind: uniq([0, 0.25, 0.5, 0.75, 1].map(w => Math.min(w, wMax))), pad: uniq([26, 22, 18, goal.padW].map(p => Math.max(p, goal.padW))),
      touch: uniq([0, 0.5, 1].map(t => Math.min(t, +goal.touch))), plan: goal.plan === 'round' ? ['land', 'round'] : goal.plan === 'hover' ? ['land', 'hover'] : ['land'],
      acc: goal.acc > 0 ? [0, goal.acc] : [0],
    };
    const at = {}; for (const k in LEVELS) at[k] = 0;
    const T = () => at.wind > 0 || at.plan > 0 ? 55 : 45;
    const setOf = () => ({ gRange: LEVELS.grav[at.grav], gravity: 'random', terrain: LEVELS.terrain[at.terrain], wind: 'random', windMax: LEVELS.wind[at.wind], pushMax: LEVELS.push[at.push],
      start: goal.start || 'random', padW: LEVELS.pad[at.pad], touch: LEVELS.touch[at.touch], plan: LEVELS.plan[at.plan], acc: LEVELS.acc[at.acc],
      scen: Math.min(8, 4 + at.grav + (at.wind > 0 ? 1 : 0)), maxTime: Math.min(T(), goal.maxTime), pop: goal.pop, mutRate: goal.mutRate, wFuel: 0, wSoft: 0 });
    const NAME = {
      terrain: v => v === 'hills' ? 'Hills' : v === 'mountains' ? 'Mountains' : 'All kinds of ground', grav: v => `Gravity up to ${v[1].toFixed(1)} m/s²`, push: v => v === 1 ? 'Full starting drift' : 'Some starting drift',
      wind: v => `Wind ${Math.round(v * 100)} %`, pad: v => `${v} m pad`, touch: v => v >= 1 ? 'Realistic touchdown' : 'Stricter touchdown', plan: v => v === 'hover' ? 'Hovering' : 'Round trips', acc: () => 'Precision',
    };
    const out = [{ name: 'Moon, flat, calm', set: setOf(), pass: 85 }];
    for (let guard = 0; guard < 60; guard++) {
      let moved = false;
      for (const k of TURNS) {
        if (at[k] < LEVELS[k].length - 1) {
          at[k]++;
          if (k === 'plan' && LEVELS.plan[at.plan] === 'round') out.push({ name: 'Hovering', dim: k, set: Object.assign(setOf(), { plan: 'hover' }), pass: null });   // one lesson in holding a hover, then the full trip
          out.push({ name: NAME[k](LEVELS[k][at[k]]), dim: k, set: setOf(), pass: null }); moved = true;
        }
      }
      if (!moved) break;
    }
    const gset = { gRange: null, pushMax: null, start: goal.start || 'random', gravity: goal.gravity, terrain: goal.terrain, wind: goal.wind, windMax: null, padW: goal.padW, acc: goal.acc, touch: +goal.touch, plan: goal.plan,
      scen: goal.gravity === 'random' ? Math.max(8, goal.scen) : Math.max(4, goal.scen), maxTime: goal.maxTime, pop: goal.pop, mutRate: goal.mutRate, wFuel: 0, wSoft: 0 };
    const polish = goal.wFuel > 0 || goal.wSoft > 0;
    out.push({ name: 'Goal', set: gset, pass: polish ? 60 : null });
    if (polish) out.push({ name: 'Polish', set: Object.assign({}, gset, { wFuel: goal.wFuel, wSoft: goal.wSoft }), pass: null });
    return out;
  }
  const STAGES = [{ name: 'Moon, flat, calm' }];
  function sensorsFor(ladder) { return { grav: ladder.some(s => s.set.gRange ? s.set.gRange[0] !== s.set.gRange[1] : s.set.gravity === 'random'), wind: ladder.some(s => s.set.windMax != null ? s.set.windMax > 0 : s.set.wind !== 'off') }; }
  // widen hidden layer h (1-based index into the layer list) by k neurons; the new neurons start with zero outgoing weights, so the brain flies exactly as before
  function widenLayer(L, w, h, k, R) {
    const out = [], L2 = L.slice(); L2[h] += k; let o = 0;
    for (let l = 0; l < L.length - 1; l++) {
      const ni = L[l], no = L[l + 1];
      for (let j = 0; j < no; j++) {
        const row = Array.from(w.slice(o, o + ni + 1)); o += ni + 1;
        if (l === h) row.splice(ni, 0, ...new Array(k).fill(0));
        out.push(...row);
      }
      if (l === h - 1) for (let j = 0; j < k; j++) for (let i = 0; i <= ni; i++) out.push(R.gauss() * 0.3);
    }
    return { layers: L2, w: out };
  }
  // add one memory neuron: a new output that is fed back as a new input, both with zero weights, so the brain flies exactly as before
  function addMemory(L, w) {
    const L2 = L.slice(); L2[0]++; L2[L2.length - 1]++; const out = []; let o = 0;
    for (let l = 0; l < L.length - 1; l++) {
      const ni = L[l], no = L[l + 1];
      for (let j = 0; j < no; j++) { const row = Array.from(w.slice(o, o + ni + 1)); o += ni + 1; if (l === 0) row.splice(ni, 0, 0); out.push(...row); }
      if (l === L.length - 2) out.push(...new Array(L2[l] + 1).fill(0));
    }
    return { layers: L2, w: out };
  }
  const TEST_N = 128, TEST_EVERY = 10, TRIAL = 4;
  // levers the manager can pull when progress stalls. One at a time: tried for TRIAL tests, kept if the champion's tests rise, undone if not.
  // It keeps score, so levers that have paid off get tried again first.
  const LEVERS = {
    scenUp:    { say: 'more missions per brain, so less luck in who gets picked', ok: c => c.scen < 24, tune: c => ({ scen: Math.min(24, Math.ceil(c.scen * 1.5)) }) },
    scenDown:  { say: 'fewer missions per brain, for faster generations', ok: (c, S) => c.scen > S.set.scen, tune: (c, S) => ({ scen: Math.max(S.set.scen, Math.floor(c.scen / 1.5)) }) },
    popUp:     { say: 'a bigger population', ok: c => c.pop < 200, tune: c => ({ pop: Math.min(200, Math.round(c.pop * 1.5 / 5) * 5) }) },
    popDown:   { say: 'a smaller population, for more generations per minute', ok: c => c.pop > 30, tune: c => ({ pop: Math.max(30, Math.round(c.pop / 1.5 / 5) * 5) }) },
    rateDown:  { say: 'rarer mutations', ok: c => c.mutRate > 0.03, tune: c => ({ mutRate: +Math.max(0.03, c.mutRate * 0.6).toFixed(3) }) },
    rateUp:    { say: 'more frequent mutations', ok: c => c.mutRate < 0.35, tune: c => ({ mutRate: +Math.min(0.35, c.mutRate * 1.6).toFixed(3) }) },
    finer:     { say: 'finer mutations from the best brain', ok: c => c.annealMin > 0.01, tune: c => ({ annealMin: +Math.max(0.01, c.annealMin * 0.5).toFixed(3) }), mut: (m, c) => Math.min(m, c.annealMin * 1.5), restore: true },
    bolder:    { say: 'bolder mutations from the best brain', ok: c => c.annealMin < 0.2, tune: c => ({ annealMin: +Math.min(0.2, c.annealMin * 1.6).toFixed(3) }), mut: m => Math.min(0.6, Math.max(0.25, m * 2.5)), restore: true },
    eliteUp:   { say: 'keeping more of the best brains unchanged each generation', ok: c => c.method !== 'neat' && c.elite < Math.min(10, c.pop / 5), tune: c => ({ elite: c.elite + 2 }) },
    eliteDown: { say: 'keeping fewer brains unchanged each generation', ok: c => c.method !== 'neat' && c.elite > 2, tune: c => ({ elite: Math.max(2, c.elite - 2) }) },
    grow:      { say: 'a bigger brain', ok: c => c.method === 'neat' ? c.nAddNode < 0.3 : c.hidden.length > 0 && Math.min(...c.hidden) < 32,
                 tune: c => c.method === 'neat' ? { nAddNode: +Math.min(0.3, c.nAddNode * 2).toFixed(3), nAddConn: +Math.min(0.5, c.nAddConn * 1.5).toFixed(3) } : null },
    pickier:   { say: 'pickier parent choice (only the stronger brains breed)', ok: c => c.method !== 'neat' && (c.tour || 3) < 7, tune: c => ({ tour: (c.tour || 3) + 1 }) },
    looser:    { say: 'looser parent choice (more variety breeds)', ok: c => c.method !== 'neat' && (c.tour || 3) > 2, tune: c => ({ tour: (c.tour || 3) - 1 }) },
    memory:    { say: 'a memory neuron (it can carry information from one moment to the next, e.g. about gusts)', ok: c => c.method !== 'neat' && c.memory < 2 },
    lessReward:{ say: 'lighter fuel and soft-landing rewards, so landing at all counts for more', ok: (c, S) => S.set.wFuel + S.set.wSoft > 0 && c.wFuel + c.wSoft > 0.3 * (S.set.wFuel + S.set.wSoft), tune: c => ({ wFuel: +(c.wFuel * 0.6).toFixed(2), wSoft: +(c.wSoft * 0.6).toFixed(2) }) },
    moreReward:{ say: 'stronger fuel and soft-landing rewards', ok: (c, S) => S.set.wFuel + S.set.wSoft > 0 && c.wFuel + c.wSoft < S.set.wFuel + S.set.wSoft - 0.01, tune: (c, S) => ({ wFuel: +Math.min(S.set.wFuel, c.wFuel / 0.6).toFixed(2), wSoft: +Math.min(S.set.wSoft, c.wSoft / 0.6).toFixed(2) }) },
    patience:  { say: 'more patience before NEAT retires a species', ok: c => c.method === 'neat' && c.nStale < 60, tune: c => ({ nStale: Math.min(60, c.nStale + 10) }) },
    replay:    { say: 'replaying the exact missions the champion failed', ok: () => true },
    reviewOff: { say: 'dropping the review of earlier stages', ok: () => false, tune: () => ({ reviewP: 0 }) },
    reviewOn:  { say: 'mixing in review missions from earlier stages', ok: () => false, tune: () => ({ reviewP: 0.2 }) },
    harder:    { say: 'practising on a narrower pad than the test uses', ok: (c, S) => c.padW > Math.max(8, S.set.padW - 6), tune: (c, S) => ({ padW: Math.max(8, Math.min(c.padW, S.set.padW) - 3) }) },
    jitterUp:  { say: 'small random changes to engine power and turning, and noisier sensors', ok: c => (c.jitter || 0) < 0.15, tune: c => ({ jitter: +Math.min(0.15, (c.jitter || 0) + 0.05).toFixed(2) }) },
    jitterDown:{ say: 'steadier physics in practice', ok: c => c.jitter > 0, tune: c => ({ jitter: +Math.max(0, c.jitter - 0.05).toFixed(2) }) },
    tight:     { say: 'less fuel and a shorter time limit in practice', ok: c => (c.fuelX || 1) > 0.65 && c.maxTime > 30, tune: c => ({ fuelX: +Math.max(0.6, (c.fuelX || 1) * 0.85).toFixed(2), maxTime: Math.max(30, Math.round(c.maxTime * 0.85 / 5) * 5) }) },
    steadyUp:  { say: 'scoring brains on steadiness, not just their average', ok: c => (c.steady || 0) < 1.5, tune: c => ({ steady: +Math.min(1.5, (c.steady || 0) + 0.5).toFixed(1) }) },
    steadyDown:{ say: 'less weight on steadiness', ok: c => c.steady > 0, tune: c => ({ steady: +Math.max(0, c.steady - 0.5).toFixed(1) }) },
    tuneup:    { say: 'a careful tune-up: every new brain is a small variation of the champion', ok: (c, S, m, M) => c.method !== 'neat' && !c.local && (S.pass == null || M.bestB >= 70), tune: c => ({ local: true, scen: Math.max(c.scen, 16), annealMin: 0.02 }), mut: m => Math.min(m, 0.05), restore: true },
    explore:   { say: 'ending the tune-up: back to breeding from the whole population', ok: c => !!c.local, tune: () => ({ local: false }), mut: m => Math.max(m, 0.12) },
    islandsUp: { say: 'splitting the population into separate groups that share their champion now and then', ok: c => c.method !== 'neat' && (c.islands || 1) < 4 && c.pop >= 40, tune: c => ({ islands: (c.islands || 1) + 1 }) },
    islandsDown:{ say: 'fewer separate groups', ok: c => c.islands > 1, tune: c => ({ islands: c.islands - 1 }) },
    species:   { say: 'more species, so more ideas survive side by side', ok: c => c.method === 'neat' && c.nSpecies < 16, tune: c => ({ nSpecies: c.nSpecies + 2 }) },
    focus:     { say: 'extra practice on its weakest missions', ok: () => true },
  };
  const NOTUNE = ['focus', 'replay', 'wFuel', 'wSoft', 'padW', 'maxTime', 'fuelX', 'local'];   // practice settings that belong to one stage
  const PLAIN = { focus: null, review: null, reviewP: 0, replay: null, jitter: 0, fuelX: 1 };   // the champion's test is always flown in plain goal conditions
  // the realistic test: every world and ground, wind only where there is air, realistic touchdown, full starting drift; pad and accuracy from the goal
  function realCfg(c, goal) {
    return Object.assign({}, c, PLAIN, { gravity: 'random', terrain: 'random', wind: 'random', realWind: true, touch: 1, start: 'random', gRange: null, windMax: null, pushMax: null,
      plan: goal && goal.plan ? goal.plan : (c.plan || 'land'), padW: goal && goal.padW != null ? goal.padW : c.padW, acc: goal && goal.acc != null ? goal.acc : c.acc, maxTime: goal && goal.maxTime ? goal.maxTime : c.maxTime });
  }
  const BODY_NAME = b => GRAVITY[b] ? GRAVITY[b].name : b;
  // pairs of changes that undo each other: after one is kept, its opposite waits a few trials
  const OPP = { scenUp: 'scenDown', scenDown: 'scenUp', popUp: 'popDown', popDown: 'popUp', rateUp: 'rateDown', rateDown: 'rateUp', finer: 'bolder', bolder: 'finer',
    eliteUp: 'eliteDown', eliteDown: 'eliteUp', pickier: 'looser', looser: 'pickier', lessReward: 'moreReward', moreReward: 'lessReward', reviewOff: 'reviewOn', reviewOn: 'reviewOff',
    jitterUp: 'jitterDown', jitterDown: 'jitterUp', steadyUp: 'steadyDown', steadyDown: 'steadyUp', tuneup: 'explore', explore: 'tuneup', islandsUp: 'islandsDown', islandsDown: 'islandsUp' };
  const LEVER_IDS = Object.keys(LEVERS), FEAT_N = 23;
  // the manager's own small neural network: from a snapshot of the situation and a change, predict how many points the tests will move.
  // It learns from every trial it has ever run (kept in the browser between runs), so it gets better the more it is used.
  function Learner(hist) {
    // a shared hidden layer reads the situation; each change has its own output on top of it, so "this helps when that" is easy to learn
    const NL = LEVER_IDS.length, H = 10, R = rng(77);
    const W1 = Float64Array.from({ length: H * (FEAT_N + 1) }, () => R.gauss() * 0.3), V = Float64Array.from({ length: NL * (H + 1) }, () => R.gauss() * 0.05), h = new Float64Array(H);
    const me = { hist: (hist || []).filter(x => x && x.f && x.f.length === FEAT_N && LEVER_IDS.includes(x.id)).slice(-2000) };
    me.past = me.hist.length;
    const fwd = (f, li) => {
      const v = li * (H + 1); let o = V[v + H];
      for (let j = 0; j < H; j++) { const r = j * (FEAT_N + 1); let a = W1[r + FEAT_N]; for (let i = 0; i < FEAT_N; i++) a += W1[r + i] * f[i]; h[j] = Math.tanh(a); o += V[v + j] * h[j]; }
      return o;
    };
    me.predict = (f, id) => fwd(f, LEVER_IDS.indexOf(id)) * 10;   // in test points
    me.train = n => {
      const N = me.hist.length; if (!N) return; const lr = 0.05;
      for (let k = 0; k < n; k++) {
        const x = me.hist[N > 64 && R() < 0.5 ? N - 1 - Math.floor(R() * 64) : Math.floor(R() * N)], li = LEVER_IDS.indexOf(x.id), v = li * (H + 1);   // half the time from the most recent trials
        const err = fwd(x.f, li) - Math.max(-15, Math.min(15, x.g)) / 10;
        for (let j = 0; j < H; j++) {
          const gh = err * V[v + j] * (1 - h[j] * h[j]), r = j * (FEAT_N + 1); V[v + j] -= lr * err * h[j];
          W1[r + FEAT_N] -= lr * 0.3 * gh; for (let i = 0; i < FEAT_N; i++) W1[r + i] -= lr * 0.3 * gh * x.f[i];
        }
        V[v + H] -= lr * err;
      }
    };
    me.add = (f, id, g) => { me.hist.push({ f: f.map(v => +v.toFixed(3)), id, g: +g.toFixed(2) }); if (me.hist.length > 2000) me.hist.shift(); me.train(600); me.dirty = true; };
    me.count = id => { let n = 0; for (const x of me.hist) if (x.id === id) n++; return n; };
    me.train(Math.min(40000, me.hist.length * 80));
    return me;
  }
  function Manager(goal, passOv, learnHist) {
    goal = Object.assign({}, GOAL_DEFAULTS, goal);
    const ladder = buildLadder(goal);
    for (const s of ladder) s.auto = s.pass == null && s.name !== 'Goal' && s.name !== 'Polish';
    if (passOv) for (const s of ladder) if (passOv[s.name] != null && (s.pass != null || s.auto)) { s.pass = passOv[s.name]; s.auto = false; }
    const M = { goal, ladder, achieved: [], stage: 0, total: 0, passed: [], championW: null, championB: -1, championH: null, tuned: {}, lev: {}, expN: 0, block: {}, kept: null };
    M.learner = Learner(learnHist);
    M.autoPass = i => i === 0 ? 85 : Math.max(45, Math.min(85, Math.round(0.92 * (M.achieved[i - 1] != null ? M.achieved[i - 1] : 85))));
    M.enterStage = function (i) {
      Object.assign(M, { kept: null, popHist: [], trend: null, stage: i, gens: 0, recent: [], fitRecent: [], sigMode: M.sigMode || 'score', tests: [], lastB: null, prevB: null, bestB: -1, bestRoll: -1, bestW: null, bestH: null, sinceB: 0, fails: 0, low: 0, exp: null, lastLever: null });
      const st = M.ladder[i], set = st.set, mk = x => { const o = {}; for (const k of MKEYS.concat(['pushMax', 'start'])) if (x[k] !== undefined) o[k] = x[k]; return o; };
      // pass mark: set from how well the step before went (a new condition handled nearly as well as the old ones), between 45 and 85 %
      if (st.auto) st.pass = M.autoPass(i);
      // practice mix: the step before comes up most often, older steps now and then
      const prev = i > 0 ? [mk(M.ladder[i - 1].set), mk(M.ladder[i - 1].set), mk(M.ladder[i - 1].set)] : [];
      const review = { sets: prev.concat(M.ladder.slice(Math.max(0, i - 4), Math.max(0, i - 1)).map(x => mk(x.set))), next: null };
      M.consol = i === 0 ? 0 : st.pass == null ? 0.2 : 0.4; M.consolidating = false; M.grewHere = false;
      M.stand = M.stand || {};
      // settings the manager has learned carry over from stage to stage; practice extras start fresh
      return Object.assign({}, set, { jitter: 0, steady: 0, islands: 1 }, M.tuned, { reviewP: M.consol, scen: Math.max(set.scen, M.tuned.scen || 0), focus: null, replay: null, review, fuelX: 1, local: false });
    };
    M.enterStage(0);
    M.popAvg = () => M.recent.length ? M.recent.reduce((a, b) => a + b, 0) / M.recent.length : null;
    M.avg = () => M.lastB;
    const mean = a => a.reduce((x, y) => x + y, 0) / a.length;
    // least-squares slope of a series, in points per test (per 10 generations)
    const slopeStat = a => {   // least-squares slope per test, with its standard error
      const n = a.length; if (n < 3) return { b: 0, se: 1e9, n };
      const mx = (n - 1) / 2, my = mean(a); let sxy = 0, sxx = 0; for (let i = 0; i < n; i++) { sxy += (i - mx) * (a[i] - my); sxx += (i - mx) ** 2; }
      const b = sxy / sxx; let r = 0; for (let i = 0; i < n; i++) r += (a[i] - my - b * (i - mx)) ** 2;
      return { b, se: Math.sqrt(r / Math.max(1, n - 2) / sxx), n };
    };
    const slope = a => { const n = a.length; if (n < 3) return 0; const mx = (n - 1) / 2, my = mean(a); let sxy = 0, sxx = 0; for (let i = 0; i < n; i++) { sxy += (i - mx) * (a[i] - my); sxx += (i - mx) ** 2; } return sxy / sxx; };
    M.roll = () => M.tests.length ? mean(M.tests.slice(-3)) : null;
    // pick the next lever: the best record so far, with a nudge toward ones not tried much
    // a snapshot of the situation, for the learner
    M.feat = function (c, S, mutNow) {
      const t = M.tests.slice(-6), r = M.roll() || 0, slope = t.length >= 4 ? (mean(t.slice(-3)) - mean(t.slice(0, Math.min(3, t.length - 3)))) / 10 : 0, land = M.sigMode === 'land';
      return [M.stage / Math.max(1, M.ladder.length - 1), S.pass == null ? 1 : 0, land ? r / 100 : 0, land ? 0 : 1, Math.max(-1, Math.min(1, slope)), land && S.pass != null ? Math.max(-1, Math.min(1, (r - S.pass) / 50)) : 0,
        Math.max(-2, Math.min(2, Math.log(Math.max(0.005, mutNow) / 0.1))), Math.log(c.pop / 50), c.scen / 12, c.mutRate * 5, c.method === 'neat' ? 1 : 0, c.plan === 'round' ? 1 : 0, c.plan === 'hover' ? 1 : 0,
        +c.touch || 0, (c.memory || 0) / 2, c.local ? 1 : 0, (c.islands || 1) / 4, c.focus ? 1 : 0, c.replay ? 1 : 0, (c.jitter || 0) * 7, (c.steady || 0) / 1.5, Math.min(1, M.fails / 8), Math.min(1, M.gens / 1000)];
    };
    // how much the tests bounce from noise alone: the bar a trial must clear
    M.noise = function () {
      const t = M.tests.slice(-10); if (t.length < 5) return 2.5;
      let d = 0; for (let i = 1; i < t.length; i++) d += (t[i] - t[i - 1]) ** 2;
      const sd = Math.sqrt(d / (t.length - 1) / 2);   // spread of one test
      return Math.max(2.5, Math.min(8, 1.4 * sd * Math.sqrt(2 / 3)));   // 1.4 × the spread of the difference between two 3-test averages
    };
    M.pick = function (c, S, mutNow) {
      const f = M.feat(c, S, mutNow), Ln = M.learner, n = Ln.hist.length, w = Math.min(1, n / 60), tot = Object.values(M.lev).reduce((k, l) => k + l.tries, 0) + n;
      let best = null, bs = -1e9;
      for (const id in LEVERS) {
        if (id === M.lastLever || (M.block[id] || 0) > M.expN || !LEVERS[id].ok(c, S, mutNow, M)) continue;
        const l = M.lev[id] || { tries: 0, wins: 0 }, prior = ((l.wins + 0.5) / (l.tries + 1) - 0.5) * 6;   // this run's scoreboard, in rough test points
        const est = (1 - w) * prior + w * Ln.predict(f, id), cnt = l.tries + Ln.count(id);
        const sc = est + 2.5 * Math.sqrt(Math.log(tot + 2) / (cnt + 1)) + (id === M.momentum ? 1.5 : 0) + Math.random() * 0.4;
        if (sc > bs) { bs = sc; best = id; }
      }
      return best;
    };
    // look at one finished generation; every TEST_EVERY generations test the champion on a fixed, evenly spread set of missions and decide
    M.step = function (rec, best, mutNow, brainCfg) {
      const act = { log: [] }, S = M.ladder[M.stage], say = t => act.log.push(t), c = brainCfg;
      M.gens++; M.total++; M.recent.push(rec.landPct); if (M.recent.length > 10) M.recent.shift();
      M.fitRecent = M.fitRecent || []; M.fitRecent.push(rec.best); if (M.fitRecent.length > 10) M.fitRecent.shift();
      if (M.gens % TEST_EVERY !== 0 || !best) return act;
      const rb = benchSet(realCfg(c, M.goal), best, TEST_N, 4242);   // shown, not used for decisions
      M.realB = rb; if (rb > (M.realBest == null ? -1 : M.realBest)) M.realBest = rb;
      const testCfg = Object.assign({}, c, S.set, PLAIN), b = benchSet(testCfg, best, TEST_N, 1000 + M.stage * 17);
      M.prevB = M.lastB; M.lastB = b;
      // what trials are judged on: the landing rate, or, while the champion hardly lands at all, the best brain's flight score (a landing scores 1000, so /10 reads like a %)
      const mode = Math.max(b, M.bestB) >= 5 ? 'land' : 'score';
      if (mode !== M.sigMode) { M.sigMode = mode; M.tests = []; M.bestRoll = -1e9; M.sinceB = 0; if (M.exp) { M.exp = null; } if (mode === 'land') say(`First landings in the test (${b.toFixed(0)} %): judging by landing rate from now on.`); }
      const sig = mode === 'land' ? b : mean(M.fitRecent) / 10;
      M.tests.push(sig); if (M.tests.length > 30) M.tests.shift();
      // before the first landings, keep the mutations big enough to keep searching (annealing would otherwise shrink them to the floor and freeze the search)
      if (mode === 'score' && mutNow < 0.15) act.mutNow = 0.2;
      const shape = c.method === 'neat' ? null : c.hidden.slice();
      if (b > M.bestB) { M.bestB = b; M.bestW = brainSnap(best); M.bestH = shape; M.bestM = c.memory || 0; }
      // at the goal, a brain near the top of the regular test is checked on 256 missions it has never been tested on: that score, not the
      // regular test (which many brains are measured against, so the best of them is partly lucky), decides the champion
      const mem = c.memory || 0;
      if (S.pass == null && b >= M.bestB - 2) {
        const v = benchSet(testCfg, best, 256, 50000 + M.total);
        if (v > M.championB) { M.championReal = benchSet(realCfg(c, M.goal), best, 256, 60000 + M.total); M.championB = v; M.championW = brainSnap(best); M.championH = shape; M.championM = mem; if (M.gens > TEST_EVERY) say(`New best champion at the goal: ${v.toFixed(0)} % on 256 fresh missions (${b.toFixed(0)} % on the regular test, ${M.championReal.toFixed(0)} % in realistic conditions).`); }
      }
      // progress is judged on the average of the last three tests, so one lucky test doesn't count
      const roll = M.roll();
      // the population's own progress, measured the same way: its landing rate (or flight score before any landings) over the last 10 generations
      M.popHist = M.popHist || []; M.popHist.push(M.sigMode === 'land' ? M.popAvg() : mean(M.fitRecent) / 10); if (M.popHist.length > 30) M.popHist.shift();
      // progress: a new high in the 3-test average, or a rising trend in the tests or in the population (fitted over the last 80 generations)
      // a trend only counts when it is clearly bigger than the noise: slope more than twice its standard error
      const ts = slopeStat(M.tests.slice(-8)), ps = slopeStat(M.popHist.slice(-8));
      M.trend = { t: ts.b, p: ps.b, tSig: ts.n >= 5 && ts.b > 0.15 && ts.b > 2 * ts.se, pSig: ps.n >= 5 && ps.b > 0.3 && ps.b > 2 * ps.se };
      const climbing = M.trend.tSig || M.trend.pSig;
      if (M.tests.length >= 3 && roll >= M.bestRoll + Math.max(2, M.noise() * 0.8)) { M.bestRoll = roll; M.sinceB = 0; } else if (M.tests.length >= 3 && roll > M.bestRoll) { M.bestRoll = roll; if (climbing) M.sinceB = 0; else M.sinceB++; } else if (climbing) M.sinceB = 0; else M.sinceB++;
      // practice mix follows progress: less review once it is nearly passing, back to normal after extra practice has helped
      if (S.pass != null && M.stage > 0) {
        const want = M.consolidating ? 0.6 : roll >= S.pass * 0.85 ? 0.25 : 0.4;
        if (M.consolidating && M.sinceB === 0) M.consolidating = false;
        if (Math.abs(want - (c.reviewP || 0)) > 0.01) { M.consol = want; act.tune = Object.assign(act.tune || {}, { reviewP: want }); }
      }
      const restoreBest = () => { if (M.bestW && M.bestB >= 5) { act.restoreW = M.bestW; if (M.bestH && M.bestH.join() !== (shape || []).join()) act.shape = M.bestH; if (M.bestM != null && M.bestM !== (c.memory || 0)) act.memory = M.bestM; } };
      // move up: passed twice in a row, or clearly passed once
      const passed = S.pass != null && (b >= S.pass + 6 || (b >= S.pass && M.prevB != null && M.prevB >= S.pass - 4));
      const close = S.pass != null && M.gens >= 250 && M.bestB >= S.pass * 0.85 && roll >= S.pass * 0.8;
      if (passed || close) {
        if (M.exp) M.endExp(true, act, c, say, true);
        M.passed[M.stage] = (M.passed[M.stage] || 0) + 1; M.achieved[M.stage] = Math.max(b, roll);
        const next = M.stage + 1;
        say((passed ? `Champion passed “${S.name}”: ${b.toFixed(0)} % (needed ${S.pass} %).` : `Close enough on “${S.name}” after ${M.gens} generations (best ${M.bestB.toFixed(0)} %, pass ${S.pass} %).`) + ` Moving up to “${M.ladder[next].name}”.`);
        if (!passed) restoreBest();
        act.set = M.enterStage(next); act.mutNow = 0.2; return act;
      }
      // collapse: two poor tests in a row well below this stage's best
      M.low = M.bestB >= 25 && b < M.bestB * 0.6 ? M.low + 1 : 0;
      if (M.low >= 2 && M.bestW) {
        if (M.exp) M.endExp(false, act, c, say);
        say(`Champion fell from ${M.bestB.toFixed(0)} % to ${b.toFixed(0)} %. Bringing back this stage’s best brain and calming the mutations.`);
        restoreBest(); act.mutNow = Math.min(mutNow, 0.1); M.low = 0; M.sinceB = 0; return act;
      }
      // standing practice: once weak-spot practice has helped, keep a lighter dose on, re-aimed every 50 generations
      if (M.tests.length % 5 === 0) {
        if (M.lev.focus && M.lev.focus.wins > 0 && !(M.exp && M.exp.id === 'focus')) {
          const fo = M.diagnose(c, S, best, 0.2), was = JSON.stringify(c.focus || null), now = JSON.stringify(fo ? fo.focus : null);
          if (was !== now) { act.tune = Object.assign(act.tune || {}, { focus: fo ? fo.focus : null }); say(fo ? `Standing practice re-aimed at${fo.note}.` : 'No clear weak spot now: standing practice paused.'); }
        }
        if (M.lev.replay && M.lev.replay.wins > 0 && !(M.exp && M.exp.id === 'replay')) act.tune = Object.assign(act.tune || {}, { replay: M.failBank(c, S, best, 0.2) });   // refresh the failed-mission bank
      }
      // a change kept recently: watch 4 more tests, and undo it if the gain has gone (it was luck)
      if (M.kept && !M.exp) {
        const k = M.kept; k.tests.push(sig);
        if (k.tests.length >= 4) {
          const m4 = mean(k.tests); M.kept = null;
          if (m4 < k.base + 0.5) {
            const undo = Object.assign({}, k.undo); delete undo.focus; delete undo.replay;
            for (const key in undo) if (!NOTUNE.includes(key)) { if (undo[key] == null) delete M.tuned[key]; else M.tuned[key] = undo[key]; }
            act.tune = Object.assign(act.tune || {}, undo); M.block[OPP[k.id]] = 0;
            const l = M.lev[k.id]; if (l) l.wins = Math.max(0, l.wins - 1);
            if (k.f) M.learner.add(k.f, k.id, m4 - k.base);
            say(`Took back ${LEVERS[k.id].say}: the gain didn't last (${k.base.toFixed(0)} → ${m4.toFixed(0)}${M.sigMode === 'land' ? ' %' : ''} over the next 40 generations).`);
          }
        }
      }
      // a trial under way: judge it once it has had TRIAL tests
      if (M.exp) {
        M.exp.tests.push(sig);
        const early = M.exp.tests.length >= 2 && mean(M.exp.tests) < M.exp.base - 8;   // clearly worse: stop now rather than waste 20 more generations
        if (early || M.exp.tests.length >= TRIAL) {
          const after = early ? mean(M.exp.tests) : mean(M.exp.tests.slice(1)), win = !early && after >= M.exp.base + (M.exp.thr || 2.5);
          M.endExp(win, act, c, say, false, after);
          if (!win && after < M.bestRoll - 3) { restoreBest(); act.mutNow = Math.max(mutNow, 0.1); }
          M.sinceB = 0;
        }
        return act;
      }
      // stalled for 40 generations: try a lever
      if (M.sinceB >= 4 && M.tests.length >= 3) {
        M.sinceB = 0;
        if (S.pass != null && M.fails >= 8 && M.stage > 0 && M.bestB < S.pass * 0.5) {
          const back = M.stage - 1; say(`Stuck on “${S.name}” (best ${M.bestB.toFixed(0)} %) after ${M.fails} tries. Going back to “${M.ladder[back].name}” to practise.`);
          act.set = M.enterStage(back); act.mutNow = 0.2; return act;
        }
        if (S.pass != null && M.stage > 0 && !M.consolidating && (c.reviewP || 0) < 0.55) {   // first answer to a plateau: more practice on what it already knows
          M.consolidating = true; M.consol = 0.6; act.tune = Object.assign(act.tune || {}, { reviewP: 0.6 });
          say(`No clear progress on “${S.name}” for 40 generations (tests ${roll.toFixed(0)} %, needs ${S.pass} %). More practice on the steps before it: 60 % of missions are review for now.`);
          return act;
        }
        M.startExp(act, c, S, best, mutNow, roll, say, restoreBest);
      }
      return act;
    };
    // fly the champion on 64 fresh missions and keep the ones it failed, to fly again in training
    M.failBank = function (c, S, best, p) {
      const cfg = Object.assign({}, DEFAULTS, c, S.set, PLAIN), L = layersFor(cfg), R = rng(9001 + M.total * 13), seeds = [];
      for (let k = 0; k < 64 && seeds.length < 16; k++) {
        const sd = Math.floor(R() * 1e9), m = makeMission(cfg, sd), sh = newShip(m, best, cfg);
        while (sh.state === 'flying') step(m, cfg, sh, L, null);
        if (sh.state !== 'landed') seeds.push(sd);
      }
      return seeds.length ? { seeds, p } : null;
    };
    M.diagnose = function (c, S, best, p) {
      const d = benchDetail(Object.assign({}, c, S.set, PLAIN), best, TEST_N, 7000 + M.stage * 31 + M.tests.length), worst = [];
      for (const k of ['body', 'wind', 'terrain']) for (const v in d.by[k]) { const [l, n] = d.by[k][v]; if (n >= 8) worst.push({ k, v, r: 100 * l / n }); }
      worst.sort((x, y) => x.r - y.r);
      const w = worst[0];
      if (!w || w.r > d.pct - 8) return null;
      const fo = { p };
      if (w.k === 'body') fo.bodies = worst.filter(x => x.k === 'body' && x.r <= w.r + 8).slice(0, 2).map(x => x.v);
      else if (w.k === 'wind') fo.wind = w.v; else fo.terrain = w.v;
      return { focus: fo, note: ` ${w.k === 'body' ? fo.bodies.map(BODY_NAME).join(' and ') : w.k === 'wind' ? w.v + ' wind' : w.v + ' ground'} (${w.r.toFixed(0)} % landed, against ${d.pct.toFixed(0)} % overall)` };
    };
    M.startExp = function (act, c, S, best, mutNow, roll, say, restoreBest) {
      let id = M.pick(c, S, mutNow);
      // a bigger brain comes first when it can't land at all yet, when NEAT is stuck low, or when two trials haven't helped
      const lowStart = M.sigMode === 'score' || (c.method === 'neat' && roll < 30);
      if ((lowStart || M.fails >= 2) && !M.grewHere && LEVERS.grow.ok(c, S, mutNow, M)) { id = 'grow'; M.grewHere = true; }
      if (!id) return;
      const L = LEVERS[id], undo = {}, e = { id, base: roll, tests: [], undo, note: '' };
      let tune = L.tune ? L.tune(c, S) : null;
      if (id === 'replay') {
        const rp = M.failBank(c, S, best, 0.3);
        if (!rp) { M.lastLever = 'replay'; return M.startExp(act, c, S, best, mutNow, roll, say, restoreBest); }
        tune = { replay: rp }; e.note = ` (${rp.seeds.length} failed missions in the bank)`;
      }
      if (id === 'focus') {   // find the kind of mission it fails most
        const fo = M.diagnose(c, S, best, 0.35);
        if (!fo) { M.lev.focus = M.lev.focus || { tries: 0, wins: 0 }; M.lastLever = 'focus'; return M.startExp(act, c, S, best, mutNow, roll, say, restoreBest); }
        tune = { focus: fo.focus }; e.note = ':' + fo.note;
      }
      if (id === 'grow' && c.method !== 'neat') {   // widen the smallest hidden layer by 4: what it already knows is kept
        const Lc = layersFor(c), hs = c.hidden, h = hs.indexOf(Math.min(...hs)) + 1, k = Math.min(4, 32 - hs[h - 1]);
        const cv = widenLayer(Lc, best, h, k, rng((Math.random() * 1e9) | 0));
        act.restoreW = cv.w; act.shape = cv.layers.slice(1, -1); e.grew = true;
        if (M.bestW && M.bestH && M.bestH.join() === hs.join()) { M.bestW = widenLayer(Lc, M.bestW, h, k, rng(5)).w; M.bestH = act.shape.slice(); }
        e.note = ` (hidden layers ${hs.join('·')} → ${act.shape.join('·')})`;
      }
      if (id === 'memory') {
        const Lc = layersFor(c), cv = addMemory(Lc, best);
        act.restoreW = cv.w; act.memory = c.memory + 1; e.grew = true;
        if (M.bestW && M.bestW.length === best.length) M.bestW = addMemory(Lc, M.bestW).w; else M.bestW = cv.w;
        M.bestM = act.memory; e.note = ` (${c.memory} → ${act.memory})`;
      }
      if (tune) { for (const k in tune) undo[k] = c[k] === undefined ? null : c[k]; act.tune = Object.assign(act.tune || {}, tune); }
      if (L.restore) restoreBest();
      if (L.mut) act.mutNow = L.mut(mutNow, Object.assign({}, c, tune));
      e.f = M.feat(c, S, mutNow); e.thr = M.noise();
      M.exp = e; M.expN++;
      const desc = tune ? Object.keys(tune).filter(k => k !== 'focus' && k !== 'replay').map(k => `${k} ${c[k]} → ${tune[k]}`).join(', ') : '';
      say(`No clear progress for 40 generations (${M.sigMode === 'land' ? `tests averaging ${roll.toFixed(0)} %` : `no landings yet; flight score ${roll.toFixed(0)}`}). Trying ${L.say}${e.note}${desc ? ` [${desc}]` : ''} for ${TRIAL * TEST_EVERY} generations.`);
    };
    M.endExp = function (win, act, c, say, quiet, after) {
      const e = M.exp, L = LEVERS[e.id], l = M.lev[e.id] = M.lev[e.id] || { tries: 0, wins: 0 };
      l.tries++; if (win) l.wins++; M.exp = null; M.lastLever = win ? null : e.id;
      if (after != null && e.f && !quiet) M.learner.add(e.f, e.id, after - e.base);   // the learner remembers what this change did here
      if (win && OPP[e.id]) M.block[OPP[e.id]] = M.expN + 3;   // don't undo it straight away by trying its opposite
      if (win && !quiet && Object.keys(e.undo).some(k => k !== 'focus' && k !== 'replay')) M.kept = { id: e.id, undo: Object.assign({}, e.undo), base: e.base, f: e.f, tests: [] }; M.momentum = win && e.id !== 'grow' ? e.id : null;   // a change that helped is tried again in the same direction
      if (e.id === 'focus') act.tune = Object.assign(act.tune || {}, { focus: win && c.focus ? Object.assign({}, c.focus, { p: 0.2 }) : null });
      if (e.id === 'replay') act.tune = Object.assign(act.tune || {}, { replay: win && c.replay ? Object.assign({}, c.replay, { p: 0.2 }) : null });   // after a win it stays on, refreshed every 50 generations   // after a win it stays on as a lighter standing practice
      if (win) {
        M.fails = 0;
        for (const k in e.undo) if (!NOTUNE.includes(k)) M.tuned[k] = c[k];
        if (!quiet) say(`Kept ${L.say}: ${M.sigMode === 'land' ? 'tests' : 'flight score'} went from ${e.base.toFixed(0)} to ${after.toFixed(0)}${M.sigMode === 'land' ? ' %' : ''}.`);
      } else {
        M.fails++;
        const undo = Object.assign({}, e.undo); delete undo.focus; delete undo.replay;
        if (Object.keys(undo).length) act.tune = Object.assign(act.tune || {}, undo);
        if (!quiet) say(`Undid ${L.say}: ${after == null ? 'the champion collapsed during the trial' : `${M.sigMode === 'land' ? 'tests' : 'flight score'} ${e.base.toFixed(0)} → ${after.toFixed(0)}${M.sigMode === 'land' ? ' %' : ''}, no real gain`}.${e.grew ? ' The added neurons stay (taking them out would throw away what it learned).' : ''}`);
      }
    };
    return M;
  }


  // ============================================================================================================
  // THE COACH: a training manager built around a plain curriculum.
  // Every flight starts sitting on the pad. Three skills, in order: hover over the pad, hover at a target, hover at a target then
  // come back and land. Each skill is taught on the Moon first (flat, calm), then on rougher ground, then in wind, then on heavier
  // worlds, one small step at a time. Then back to the Moon for the next skill. Landing ends with a shrinking pad and a tighter touchdown.
  // A step is passed when at least the pass mark of ALL ships succeed on its missions, 10 generations in a row.
  // Every step already passed keeps coming back in the practice mix, so nothing is forgotten.
  // ============================================================================================================
  const SKILLS = {
    hoverPad: { name: 'Hover over the pad', plan: 'hover', from: 'pad', hoverAt: 'pad', T: 45, heights: [3, 6, 12, 24] },
    hoverTarget: { name: 'Hover at a target', plan: 'hover', from: 'pad', hoverAt: 'target', T: 60, heights: [6, 12, 24] },
    round: { name: 'Hover, then land', plan: 'round', T: 60 },
  };
  const COACH_DEFAULTS = { plan: 'round', gravity: 'random', terrain: 'random', wind: 'random', padW: 16, acc: 0, touch: 1, pass: 75, finalPass: 90 };
  function coachSteps(goal) {
    goal = Object.assign({}, COACH_DEFAULTS, goal);
    const gHi = goal.gravity === 'random' ? 9.81 : GRAVITY[goal.gravity].g, wMax = WINDMAX[goal.wind] != null ? WINDMAX[goal.wind] : 1;
    const skills = goal.plan === 'hover' ? ['hoverPad', 'hoverTarget'] : ['hoverPad', 'hoverTarget', 'round'];
    const terrains = goal.terrain === 'flat' ? [] : goal.terrain === 'hills' ? ['hills'] : goal.terrain === 'mountains' ? ['hills', 'mountains'] : ['hills', 'random'];
    const winds = [0.25, 0.5, 0.75, 1].map(w => +(w * wMax).toFixed(2)).filter((w, i, a) => w > 0 && a.indexOf(w) === i);
    const gravs = [2.5, 3.7, 6, 9.81].map(g => Math.min(g, gHi)).filter((g, i, a) => g > 1.75 && a.indexOf(g) === i);
    const TW = { hills: 'hills', mountains: 'mountains', random: 'all kinds of ground' };
    const out = [];
    for (const sk of skills) {
      const S = SKILLS[sk], landing = sk === 'round';
      let cond = { gRange: [1.62, 1.62], terrain: 'flat', windMax: 0 };   // exactly the Moon
      const push = (what, extra) => {
        const set = Object.assign({ plan: S.plan, from: S.from || null, hoverAt: S.hoverAt || null, gravity: 'random', wind: 'random', start: 'random', pushMax: 0, acc: 0,
          padW: 30, touch: 0, holdR: 4, holdV: 1, holdTilt: 0.17, holdFor: 15, hoverH: S.heights ? S.heights[0] : null, heights: S.heights || null, wCenter: landing ? 1 : 0, wFuel: 0, wSoft: 0, maxTime: S.T }, cond, extra || {});
        set.scen = Math.min(8, 4 + (set.terrain !== 'flat' ? 1 : 0) + (set.windMax > 0 ? 1 : 0) + (set.gRange[1] > 1.75 ? 2 : 0));
        out.push({ skill: sk, name: `${S.name}: ${what}`, set });
      };
      push('Moon, flat, calm');
      for (const t of terrains) { cond = Object.assign({}, cond, { terrain: t }); push(`Moon, ${TW[t]}`); }
      for (const w of winds) { cond = Object.assign({}, cond, { windMax: w }); push(`wind ${Math.round(w * 100)} %`); }
      for (const g of gravs) { cond = Object.assign({}, cond, { gRange: [1.3, g] }); push(`gravity up to ${g.toFixed(1)} m/s²`); }
      if (landing) {   // the pad shrinks, the touchdown gets stricter, the target zone gets smaller
        let extra = {};
        for (const p of [26, 22, 18, goal.padW].filter((p, i, a) => p >= goal.padW && a.indexOf(p) === i && p < 30)) { extra = Object.assign({}, extra, { padW: p }); push(`${p} m pad`, extra); }
        for (const t of [0.5, 1].filter(t => t <= +goal.touch)) { extra = Object.assign({}, extra, { touch: t }); push(t >= 1 ? 'realistic touchdown' : 'stricter touchdown', extra); }
        if (goal.acc > 0) { extra = Object.assign({}, extra, { acc: goal.acc }); push('land in the target zone', extra); }
      }
    }
    // the goal itself: the real worlds, the user's ground, wind and pad
    const last = out[out.length - 1].set;
    out.push({ skill: 'goal', name: 'Goal: everything at once', final: true, set: Object.assign({}, last, { gRange: null, windMax: null, gravity: goal.gravity, terrain: goal.terrain, wind: goal.wind, padW: goal.padW, touch: +goal.touch, acc: goal.acc, scen: 8 }) });
    return out;
  }
  const REMEDIES = [
    { id: 'practice', say: 'more practice on the steps already passed (50 % of missions)' },
    { id: 'grow', say: 'a bigger brain' },
    { id: 'pop', say: 'a bigger population' },
    { id: 'scen', say: 'more missions per brain, so luck counts for less' },
    { id: 'shake', say: 'bigger mutations for a while, to shake it out of a rut' },
  ];
  function Coach(goalIn, saved) {
    const goal = Object.assign({}, COACH_DEFAULTS, goalIn), steps = coachSteps(goal);
    const C = Object.assign({ goal, step: 0, gens: 0, streak: 0, rates: [], fits: [], rem: null, remI: 0, total: 0, paused: false, passOv: {}, done: false }, saved || {});
    C.goal = goal; C.steps = steps; if (C.step >= steps.length) C.step = steps.length - 1;
    const MK = ['gRange', 'gravity', 'terrain', 'wind', 'windMax', 'padW', 'acc', 'pushMax', 'touch', 'plan', 'from', 'hoverAt', 'holdR', 'holdV', 'holdTilt', 'holdFor', 'start', 'maxTime'];
    const mk = x => { const o = {}; for (const k of MK) if (x[k] !== undefined) o[k] = x[k]; return o; };
    const mean = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0;
    C.raiseAt = () => C.passOv.raise != null ? C.passOv.raise : 45;
    C.passFor = i => steps[i].final ? (C.passOv.final != null ? C.passOv.final : goal.finalPass) : (C.passOv.step != null ? C.passOv.step : goal.pass);
    C.review = i => {   // every step passed so far, the most recent ones a little more often
      const prev = steps.slice(0, i).map(x => Object.assign(mk(x.set), x.set.heights ? { hoverH: x.set.heights[x.set.heights.length - 1] } : {})), recent = prev.slice(-3);
      return { sets: prev.concat(recent, recent), next: null };
    };
    C.settings = function (i) {   // what to fly on step i
      const st = steps[i].set, H = st.heights ? st.heights[Math.min(C.hIdx || 0, st.heights.length - 1)] : null;
      return Object.assign({}, st, H ? { hoverH: H } : {}, { review: C.review(i), reviewP: i === 0 ? 0 : (C.rem && C.rem.id === 'practice' ? 0.5 : 0.3), focus: null, replay: null, jitter: 0, steady: 0, islands: 1, local: false, fuelX: 1 });
    };
    C.enter = function (i, say) {
      C.step = i; C.hIdx = 0; C.hStreak = 0; C.gens = 0; C.streak = 0; C.rates = []; C.fits = []; C.perf = []; C.rem = null; C.remI = 0; C.steady = 1;
      if (say) say(`Step ${i + 1} of ${steps.length}: “${steps[i].name}”. Passes when ${C.passFor(i)} % of all ships succeed${steps[i].final ? ' and the best ship succeeds on every mission' : ''}, 10 generations in a row.`);
      const st = C.settings(i); if (C.base) Object.assign(st, C.base); return st;
    };
    // the measure of progress: share of ships succeeding; before any succeed, the best flight score
    C.level = n => { const r = mean(C.rates.slice(-n)); return r >= 1 ? r : mean(C.fits.slice(-n)) / 100; };
    // one finished generation
    C.step1 = function (rec, cfg, mutNow) {
      const act = { log: [] }, say = t => act.log.push(t), S = steps[C.step];
      C.gens++; C.total++; if (C.rem) C.rem.n = (C.rem.n || 0) + 1;   // a remedy counts its own generations
      const rate = rec.frontPct || 0; C.rates.push(rate); C.fits.push(rec.best || 0); if (C.rates.length > 400) { C.rates.shift(); C.fits.shift(); }
      const pass = C.passFor(C.step), H = S.set.heights, atTop = !H || (C.hIdx || 0) >= H.length - 1;
      // hovering: once 45 % of all ships hold it for 10 generations in a row, the hover point doubles in height
      if (!atTop) {
        C.hStreak = rate >= C.raiseAt() ? (C.hStreak || 0) + 1 : 0;
        if (C.hStreak >= 10) {
          C.hIdx = (C.hIdx || 0) + 1; C.hStreak = 0; C.streak = 0; C.rates = []; C.fits = []; C.perf = []; C.gens = 0;
          if (C.rem) { const R = REMEDIES.find(r => r.id === C.rem.id); say(`The hover point is going up, so ${R.say} ends here${C.rem.id === 'grow' ? ' (the brain keeps its size)' : ''}.`); Object.assign(act, C.undo()); C.rem = null; }
          say(`${C.raiseAt()} % of ships held the hover 10 generations in a row: the hover point goes up to ${H[C.hIdx]} m.`);
          act.set = Object.assign(C.settings(C.step), C.base || {}, act.tune || {}); delete act.tune; return act;
        }
      }
      const ok = atTop && rate >= pass && (!S.final || rec.bestPerfect);
      C.streak = ok ? C.streak + 1 : 0;
      if (C.streak >= 10) {
        if (S.final) { if (!C.done) say(`Goal reached: ${rate.toFixed(0)} % of all ships succeeding and the best ship perfect, 10 generations in a row.`); C.done = true; C.streak = 0; return act; }
        say(`Passed “${S.name}”: at least ${pass} % of ships succeeded 10 generations in a row (${C.gens} generations on this step).`);
        if (C.rem && C.rem.id !== 'grow') Object.assign(act, C.undo());   // a remedy that was running ends with the step (a bigger brain stays)
        act.set = C.enter(C.step + 1, say); act.mutNow = 0.2; return act;
      }
      // keep searching while nothing succeeds yet
      if (rate < 1 && mutNow < 0.15) act.mutNow = 0.2;   // nobody succeeding yet: keep the mutations big enough to keep searching
      // steady hands near the pass mark: the closer the population gets, the fewer and gentler the changes to each child,
      // so most ships end up carrying what works (judged on the last 10 generations)
      C.base = C.base || { mutRate: cfg.mutRate, nAddNode: cfg.nAddNode, nAddConn: cfg.nAddConn, nSpecies: cfg.nSpecies || 6 };
      if (C.base.nSpecies == null) C.base.nSpecies = cfg.nSpecies || 6;
      C.perf = (C.perf || []).concat(rec.bestPerfect ? 1 : 0).slice(-10);
      // if the best ship has the skill (perfect in most of the last 10 generations), the rest of the shortfall is mutation noise: go gentle at once
      const r10 = mean(C.rates.slice(-10)), skilled = C.perf.length >= 5 && mean(C.perf) >= 0.7;
      const k = skilled ? 0.2 : Math.max(0.2, Math.min(1, (pass + 10 - r10) / 40));
      if (!C.rem || C.rem.id !== 'shake') {
        // with NEAT, fewer species near the mark: more of the population comes from the line of brains that works
        const want = { mutRate: +(C.base.mutRate * k).toFixed(3), nAddNode: +((C.base.nAddNode || 0.05) * k).toFixed(3), nAddConn: +((C.base.nAddConn || 0.15) * k).toFixed(3), nSpecies: skilled ? 2 : Math.max(2, Math.round(C.base.nSpecies * k)) };
        if (Math.abs(want.mutRate - cfg.mutRate) > 0.1 * C.base.mutRate || want.nSpecies !== cfg.nSpecies) { act.tune = Object.assign(act.tune || {}, want); C.steady = k; }
      }
      // a remedy under way: after 100 generations keep it if things improved, otherwise undo it
      if (C.rem) {
        if ((C.rem.n || 0) >= 100) {
          const now = C.level(30), gain = now - C.rem.base, R = REMEDIES.find(r => r.id === C.rem.id);
          if (gain >= 3) { say(`Kept ${R.say}: success went from ${C.rem.base.toFixed(0)} to ${now.toFixed(0)} %.`); C.rem = null; }
          else { say(`${R.say[0].toUpperCase() + R.say.slice(1)} didn't help (${C.rem.base.toFixed(0)} → ${now.toFixed(0)} %)${C.rem.id === 'grow' ? '; the brain keeps its new size' : ', so it is undone'}.`); Object.assign(act, C.undo()); C.rem = null; }
        }
        return act;
      }
      // stuck: no real improvement over the last 100 generations on this step
      if (C.gens >= 120 && C.gens % 20 === 0) {
        const now = C.level(30), before = mean(C.rates.slice(-130, -100)) >= 1 ? mean(C.rates.slice(-130, -100)) : mean(C.fits.slice(-130, -100)) / 100;
        if (now - before < 3) {
          const R = REMEDIES[C.remI % REMEDIES.length]; C.remI++;
          C.rem = { id: R.id, at: C.gens, base: now, undo: {} };
          if (R.id === 'practice' && C.step === 0) { C.rem = null; return act; }   // nothing to practise yet: the next stall tries the next remedy
          if (R.id === 'practice') { act.tune = { reviewP: 0.5 }; C.rem.undo = { reviewP: 0.3 }; }
          if (R.id === 'grow') { if (cfg.method === 'neat') { C.base.nAddNode = +Math.min(0.3, (C.base.nAddNode || 0.05) * 2).toFixed(3); C.base.nAddConn = +Math.min(0.5, (C.base.nAddConn || 0.15) * 1.5).toFixed(3); act.tune = { nAddNode: C.base.nAddNode, nAddConn: C.base.nAddConn }; } else act.grow = true; }
          if (R.id === 'pop') { const p = Math.min(300, Math.round(cfg.pop * 1.5 / 5) * 5); act.tune = { pop: p }; C.rem.undo = { pop: cfg.pop }; }
          if (R.id === 'scen') { const n = Math.min(16, cfg.scen + 2); act.tune = { scen: n }; C.rem.undo = { scen: cfg.scen }; }
          if (R.id === 'shake') act.mutNow = 0.45;
          say(`No real progress on “${S.name}” for 100 generations (${now.toFixed(0)} % succeeding, needs ${pass} %). Trying ${R.say} for 100 generations.`);
        }
      }
      return act;
    };
    C.undo = function () { const u = C.rem ? C.rem.undo : {}; return Object.keys(u).length ? { tune: Object.assign({}, u) } : {}; };
    C.save = () => ({ hIdx: C.hIdx, hStreak: C.hStreak, perf: C.perf, base: C.base, steady: C.steady, step: C.step, gens: C.gens, streak: C.streak, rates: C.rates.slice(-200), fits: C.fits.slice(-200), rem: C.rem, remI: C.remI, total: C.total, paused: C.paused, passOv: C.passOv, done: C.done });
    return C;
  }

  const api = { evalChunk, applyEval, Coach, coachSteps, SKILLS, Learner, FEAT_N, rayAng, realCfg, AIR, landLimits, LANDING_STRICT, addMemory, widenLayer, benchDetail, LEVERS, NeatEvolver, compileNeat, brainSnap, cloneGenome, STAGE_NAMES: STAGES.map(s => s.name), missionSet, benchSet, nearestBody, insertInput, buildLadder, sensorsFor, Manager, rng, WORLD, GRAVITY, TERRAIN, WIND, DEFAULTS, LANDING, targetTol, addGravityInput, pickKey, makeMission, groundAt, windAt, nIn, layersFor, netSize, forward, newShip, sense, step, score, autopilot, Evolver, bench };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.LL = api;
})(typeof window !== 'undefined' ? window : globalThis);
