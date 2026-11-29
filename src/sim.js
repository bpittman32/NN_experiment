// RaceSim core: track, car physics, sensors, neural net, evolution.
// Runs in the browser (window.RaceSim) and in Node (module.exports).
(function (root) {
  'use strict';

  // ---------- RNG (seedable, so headless runs are repeatable) ----------
  function rng(seed) {
    let a = seed >>> 0;
    const r = function () {
      a = (a + 0x6D2B79F5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    r.gauss = function () {
      let u = 0, v = 0;
      while (u === 0) u = r();
      while (v === 0) v = r();
      return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
    };
    return r;
  }

  // ---------- Tracks ----------
  // Control points of a closed centerline (world units ~ px, world 1000x700).
  const TRACKS = {
    oval: { name: 'Oval', width: 80, pts: [[200,350],[230,200],[350,130],[650,130],[770,200],[800,350],[770,500],[650,570],[350,570],[230,500]] },
    kidney: { name: 'Kidney', width: 74, pts: [[170,330],[220,170],[380,110],[560,170],[605,265],[675,265],[740,170],[860,200],[880,380],[800,560],[600,600],[420,520],[300,590],[180,500]] },
    technical: { name: 'Technical', width: 66, pts: [[130,420],[140,200],[260,110],[400,170],[440,300],[540,330],[600,200],[720,110],[860,160],[880,320],[790,375],[790,445],[860,520],[760,620],[560,580],[505,465],[425,465],[360,600],[200,600]] },
    speedway: { name: 'Speedway', width: 90, pts: [[100,360],[150,150],[500,100],[850,150],[900,360],[850,570],[500,620],[150,570]] },
    triangle: { name: 'Triangle', width: 76, pts: [[150,600],[325,350],[500,100],[675,350],[850,600],[500,610]] },
    chicane: { name: 'Chicanes', width: 70, pts: [[150,350],[200,180],[320,120],[420,165],[500,110],[580,165],[680,120],[800,180],[850,350],[800,520],[680,580],[580,535],[500,590],[420,535],[320,580],[200,520]] },
    notch: { name: 'Notch', width: 70, pts: [[120,600],[120,120],[880,120],[880,600],[620,600],[620,340],[380,340],[380,600]] },
    mountain: { name: 'Mountain', width: 66, pts: [[120,500],[150,250],[280,120],[400,250],[480,150],[620,100],[760,200],[700,330],[860,380],[880,560],[700,640],[540,520],[380,640],[220,620]] },
    hairpin: { name: 'Hairpins', width: 64, pts: [[100,600],[100,160],[195,80],[290,160],[290,460],[370,540],[450,460],[450,160],[545,80],[640,160],[640,460],[720,540],[800,460],[800,160],[870,100],[925,200],[925,600],[820,670],[500,670],[180,670]] }
  };

  function catmull(p0, p1, p2, p3, t) {
    const t2 = t * t, t3 = t2 * t;
    return [
      0.5 * ((2 * p1[0]) + (-p0[0] + p2[0]) * t + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3),
      0.5 * ((2 * p1[1]) + (-p0[1] + p2[1]) * t + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3)
    ];
  }

  function buildTrack(def, widthScale) {
    const width = def.width * (widthScale || 1);
    const P = def.pts, n = P.length, raw = [];
    for (let i = 0; i < n; i++) {
      const p0 = P[(i - 1 + n) % n], p1 = P[i], p2 = P[(i + 1) % n], p3 = P[(i + 2) % n];
      const seg = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
      const steps = Math.max(4, Math.round(seg / 6));
      for (let s = 0; s < steps; s++) raw.push(catmull(p0, p1, p2, p3, s / steps));
    }
    // resample to even spacing (~8 units)
    const spacing = 8, c = [raw[0]];
    let acc = 0;
    for (let i = 1; i <= raw.length; i++) {
      const a = raw[i - 1], b = raw[i % raw.length];
      let d = Math.hypot(b[0] - a[0], b[1] - a[1]), t0 = 0;
      while (acc + d * (1 - t0) >= spacing) {
        const need = spacing - acc;
        t0 += need / d;
        c.push([a[0] + (b[0] - a[0]) * t0, a[1] + (b[1] - a[1]) * t0]);
        acc = 0;
      }
      acc += d * (1 - t0);
    }
    if (Math.hypot(c[c.length - 1][0] - c[0][0], c[c.length - 1][1] - c[0][1]) < spacing * 0.5) c.pop();
    const N = c.length, hw = width / 2;
    const left = [], right = [], tan = [], s = new Float64Array(N);
    let L = 0;
    for (let i = 0; i < N; i++) {
      const a = c[(i - 1 + N) % N], b = c[(i + 1) % N];
      let tx = b[0] - a[0], ty = b[1] - a[1];
      const tl = Math.hypot(tx, ty); tx /= tl; ty /= tl;
      tan.push([tx, ty]);
      left.push([c[i][0] - ty * hw, c[i][1] + tx * hw]);
      right.push([c[i][0] + ty * hw, c[i][1] - tx * hw]);
      if (i > 0) L += Math.hypot(c[i][0] - c[i - 1][0], c[i][1] - c[i - 1][1]);
      s[i] = L;
    }
    L += Math.hypot(c[0][0] - c[N - 1][0], c[0][1] - c[N - 1][1]);
    // inner walls of tight corners fold over themselves: cut those little loops out
    function clean(poly) {
      let p = poly.slice(), changed = true;
      while (changed) {
        changed = false;
        const n = p.length;
        outer: for (let i = 0; i < n; i++) {
          const a = p[i], b = p[(i + 1) % n];
          for (let k = 2; k < 40; k++) {
            const j = (i + k) % n, cc = p[j], d = p[(j + 1) % n];
            const den = (b[0] - a[0]) * (d[1] - cc[1]) - (b[1] - a[1]) * (d[0] - cc[0]);
            if (!den) continue;
            const t = ((cc[0] - a[0]) * (d[1] - cc[1]) - (cc[1] - a[1]) * (d[0] - cc[0])) / den;
            const u = ((cc[0] - a[0]) * (b[1] - a[1]) - (cc[1] - a[1]) * (b[0] - a[0])) / den;
            if (t > 0 && t < 1 && u > 0 && u < 1) {
              const X = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
              const keep = [];
              for (let m = 0; m < n; m++) {
                const off = (m - i - 1 + n) % n;
                if (off < k) { if (off === 0) keep.push(X); } else keep.push(p[m]);
              }
              p = keep; changed = true; break outer;
            }
          }
        }
      }
      return p;
    }
    const leftW = clean(left), rightW = clean(right);
    // wall segments + spatial grid
    const segs = [];
    for (const w of [leftW, rightW]) for (let i = 0; i < w.length; i++) {
      const j = (i + 1) % w.length;
      segs.push([w[i][0], w[i][1], w[j][0], w[j][1]]);
    }
    const cell = 60, grid = new Map();
    const key = (gx, gy) => gx * 10007 + gy;
    segs.forEach((g, k) => {
      const x0 = Math.floor(Math.min(g[0], g[2]) / cell), x1 = Math.floor(Math.max(g[0], g[2]) / cell);
      const y0 = Math.floor(Math.min(g[1], g[3]) / cell), y1 = Math.floor(Math.max(g[1], g[3]) / cell);
      for (let gx = x0; gx <= x1; gx++) for (let gy = y0; gy <= y1; gy++) {
        const kk = key(gx, gy);
        if (!grid.has(kk)) grid.set(kk, []);
        grid.get(kk).push(k);
      }
    });
    return { name: def.name, def, width, hw, center: c, left: leftW, right: rightW, tan, s, L, N, segs, grid, cell, key };
  }


  // ---------- Track checks + random generator ----------
  // A track is valid if no two far-apart stretches of centerline come closer than ~1.5 widths.
  function trackOK(t) {
    const c = t.center, N = t.N, minD = t.width * 1.5, skip = Math.ceil(t.width * 2.2 / 8);
    for (let i = 0; i < N; i += 2) for (let j = i + skip; j < N; j += 2) {
      if (N - (j - i) < skip) continue;
      if ((c[i][0] - c[j][0]) ** 2 + (c[i][1] - c[j][1]) ** 2 < minD * minD) return false;
    }
    for (const w of [t.left, t.right]) for (const p of w) if (p[0] < 10 || p[0] > 990 || p[1] < 10 || p[1] > 715) return false;
    return true;
  }
  function randomTrackDef(seed) {
    const R = rng(seed);
    for (let tries = 0; tries < 200; tries++) {
      const K = 8 + Math.floor(R() * 9), width = 60 + Math.floor(R() * 22), pts = [];
      const rot = R() * Math.PI * 2;
      for (let k = 0; k < K; k++) {
        const a = rot + (k + (R() - 0.5) * 0.6) * 2 * Math.PI / K;
        const r = 0.3 + R() * 0.7;
        pts.push([Math.cos(a) * r, Math.sin(a) * r]);
      }
      // stretch to fill the field
      const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
      const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
      for (const p of pts) { p[0] = Math.round(110 + (p[0] - x0) / (x1 - x0) * 780); p[1] = Math.round(95 + (p[1] - y0) / (y1 - y0) * 540); }
      const def = { name: 'Random ' + (seed % 10000), width, pts, random: true };
      if (trackOK(buildTrack(def))) return def;
    }
    return TRACKS.oval;
  }

  // ---------- Neural net ----------
  // layers: [inputs, ...hidden, outputs]. Hidden neurons use the chosen activation; outputs are always tanh (-1..1).
  const ACT = {
    tanh: Math.tanh,
    relu: x => x > 0 ? x : 0,
    leaky: x => x > 0 ? x : 0.1 * x,
    sigmoid: x => 1 / (1 + Math.exp(-x)),
    sine: Math.sin,
    step: x => x > 0 ? 1 : -1
  };
  function netSize(layers) {
    let n = 0;
    for (let i = 0; i < layers.length - 1; i++) n += (layers[i] + 1) * layers[i + 1];
    return n;
  }
  // record: optional array that receives every layer's activations (for the neuron view)
  function netForward(layers, w, input, act, record) {
    const f = ACT[act] || Math.tanh;
    let x = input, o = 0;
    if (record) { record.length = 0; record.push(input); }
    for (let l = 0; l < layers.length - 1; l++) {
      const nin = layers[l], nout = layers[l + 1], y = new Array(nout), last = l === layers.length - 2;
      for (let j = 0; j < nout; j++) {
        let sum = w[o + nin]; // bias
        for (let i = 0; i < nin; i++) sum += w[o + i] * x[i];
        y[j] = last ? Math.tanh(sum) : f(sum);
        o += nin + 1;
      }
      x = y;
      if (record) record.push(y);
    }
    return x;
  }

  // ---------- Config ----------
  const SURFACES = { dry: { name: 'Dry', grip: 1, drag: 1 }, wet: { name: 'Wet', grip: 0.6, drag: 1.15 }, ice: { name: 'Ice', grip: 0.25, drag: 0.8 } };
  const DEFAULTS = {
    track: 'kidney',
    rays: 7, fov: 150, rayRange: 220,     // "eyes": distance rays across a field of view (degrees)
    hidden: [10], act: 'tanh', memory: 0, pedals: 'combined', handbrake: false, // pedals: one gas/brake output or separate; optional handbrake output  // brain: hidden layer sizes, neuron type, memory neurons fed back next tick
    pop: 60, elite: 4, mutRate: 0.12, mutSize: 0.35,
    select: 'tournament', tourK: 3, cross: 'uniform', anneal: false, annealMin: 0.05,
    wSpeed: 1, wSmooth: 0, wSafe: 0,      // scoring weights
    dt: 1 / 60, maxTime: 60, laps: 3, stallTime: 2.5,
    // physics
    accel: 260, brake: 520, drag: 0.35, roll: 12, maxSteer: 0.55, wheelbase: 18,
    grip: 520, steerRate: 6, radius: 7,
    surface: 'dry', width: 1, oil: 0, physics: 'simple',   // physics: simple (one grip limit) or drift (front and rear tires)
    seed: 1
  };

  function makeConfig(over) { return Object.assign({}, DEFAULTS, over || {}); }
  function nCtl(cfg) { return (cfg.pedals === 'separate' ? 3 : 2) + (cfg.handbrake ? 1 : 0); }
  function layersFor(cfg) { return [cfg.rays + 3 + cfg.memory].concat(cfg.hidden, [nCtl(cfg) + cfg.memory]); }
  // Turn a one-pedal brain into a two-pedal brain that drives identically:
  // gas = old throttle, brake = minus old throttle (each pedal reads only its positive half).
  function toSeparatePedals(layers, w) {
    const nin = layers[layers.length - 2], nout = layers[layers.length - 1], row = nin + 1;
    const start = w.length - nout * row, out = Array.from(w.slice(0, start));
    for (let j = 0; j < nout; j++) {
      const r = Array.from(w.slice(start + j * row, start + (j + 1) * row));
      out.push(...r);
      if (j === 1) out.push(...r.map(v => -v));
    }
    return { layers: layers.slice(0, -1).concat([nout + 1]), weights: out };
  }
  // Add a handbrake output that starts firmly released (zero weights, bias -2), so driving is unchanged.
  function addHandbrake(layers, w, nCtlBefore) {
    const nin = layers[layers.length - 2], nout = layers[layers.length - 1], row = nin + 1;
    const start = w.length - nout * row, out = Array.from(w.slice(0, start));
    for (let j = 0; j < nout; j++) {
      if (j === nCtlBefore) { for (let i = 0; i < nin; i++) out.push(0); out.push(-2); }
      out.push(...Array.from(w.slice(start + j * row, start + (j + 1) * row)));
    }
    if (nout === nCtlBefore) { for (let i = 0; i < nin; i++) out.push(0); out.push(-2); }
    return { layers: layers.slice(0, -1).concat([nout + 1]), weights: out };
  }

  // Oil patches: low-grip spots scattered along the track (never near the start line)
  function makeOil(track, n, seed) {
    const R = rng(seed), out = [];
    for (let k = 0; k < n; k++) {
      const i = Math.floor(track.N * (0.12 + 0.8 * R())), c = track.center[i], t = track.tan[i];
      const off = (R() * 2 - 1) * track.hw * 0.55;
      out.push({ x: c[0] - t[1] * off, y: c[1] + t[0] * off, r: 12 + R() * 10 });
    }
    return out;
  }

  // ---------- Car ----------
  function newCar(track, brain, cfg) {
    const c = track.center[0], t = track.tan[0];
    return {
      x: c[0], y: c[1], h: Math.atan2(t[1], t[0]), vx: 0, vy: 0, steer: 0, yawRate: 0,
      alive: true, idx: 0, laps: 0, progress: 0, best: 0, lastImprove: 0, t: 0,
      lapTimes: [], finished: false, brain, rays: null, out: [0, 0], slip: 0,
      mem: new Array((cfg && cfg.memory) || 0).fill(0), jerk: 0, close: 0, lastCmd: 0, onOil: false, crashed: false
    };
  }

  function nearestIdx(track, car) {
    let best = car.idx, bd = Infinity;
    for (let k = -12; k <= 12; k++) {
      const i = (car.idx + k + track.N) % track.N, p = track.center[i];
      const d = (p[0] - car.x) ** 2 + (p[1] - car.y) ** 2;
      if (d < bd) { bd = d; best = i; }
    }
    return [best, Math.sqrt(bd)];
  }

  function castRays(track, cfg, car) {
    const out = new Array(cfg.rays), R = cfg.rayRange;
    const cand = new Set(), cell = track.cell;
    const gx0 = Math.floor((car.x - R) / cell), gx1 = Math.floor((car.x + R) / cell);
    const gy0 = Math.floor((car.y - R) / cell), gy1 = Math.floor((car.y + R) / cell);
    for (let gx = gx0; gx <= gx1; gx++) for (let gy = gy0; gy <= gy1; gy++) {
      const lst = track.grid.get(track.key(gx, gy));
      if (lst) for (const k of lst) cand.add(k);
    }
    const fov = cfg.fov * Math.PI / 180;
    for (let r = 0; r < cfg.rays; r++) {
      const a = car.h + (cfg.rays === 1 ? 0 : -fov / 2 + fov * r / (cfg.rays - 1));
      const dx = Math.cos(a), dy = Math.sin(a);
      let best = R;
      for (const k of cand) {
        const g = track.segs[k];
        const ex = g[2] - g[0], ey = g[3] - g[1];
        const den = dx * ey - dy * ex;
        if (Math.abs(den) < 1e-9) continue;
        const qx = g[0] - car.x, qy = g[1] - car.y;
        const t = (qx * ey - qy * ex) / den, u = (qx * dy - qy * dx) / den;
        if (t > 0 && t < best && u >= 0 && u <= 1) best = t;
      }
      out[r] = best;
    }
    return out;
  }

  // Two-axle ("bicycle") model. Front and rear tires each have a grip limit set by the weight on them,
  // grip falls off once a tire slides past its peak, the rear is driven (throttle eats rear grip),
  // braking shifts weight forward, and the handbrake locks the rear. This is what lets a car drift.
  function tireForce(alpha, cap, B) { return -cap * Math.sin(1.5 * Math.atan(B * alpha)); }
  function driftPhysics(cfg, car, surf, grip, gas, brk, hb, u, v) {
    const n = 4, h = cfg.dt / n, L = cfg.wheelbase, a = L * 0.5, b = L * 0.5, Iz = a * b;
    const delta = car.steer * cfg.maxSteer, cd = Math.cos(delta), sd = Math.sin(delta);
    let r = car.yawRate;
    for (let k = 0; k < n; k++) {
      const drive = gas * cfg.accel, braking = brk * cfg.brake;
      const ax = drive - braking - hb * 150;
      const Nf = Math.max(0.2, Math.min(0.8, b / L - 0.22 * ax / grip)), Nr = 1 - Nf;
      const Rf = grip * Nf, Rr = grip * Nr, LONG = 1.4;            // tires take more force lengthwise than sideways
      let FxF = -0.6 * braking, FxR = drive - 0.4 * braking - hb * 150;
      FxF = Math.max(-LONG * Rf * .98, FxF);
      FxR = Math.max(-LONG * Rr * .98, Math.min(LONG * Rr * .98, FxR)); // wheelspin / lockup cap
      const latF = Rf * Math.sqrt(Math.max(0, 1 - (FxF / (LONG * Rf)) ** 2));
      const latR = Rr * Math.sqrt(Math.max(0, 1 - (FxR / (LONG * Rr)) ** 2)) * (1 - 0.75 * hb);
      const us = Math.max(u, 5);
      const af = Math.atan2(v + a * r, us) - delta, ar = Math.atan2(v - b * r, us);
      const Fyf = tireForce(af, latF, 12), Fyr = tireForce(ar, latR, 12.5);
      const du = FxR + FxF * cd - Fyf * sd - cfg.drag * surf.drag * u - (u > 0 ? cfg.roll : 0) + v * r;
      const dv = Fyf * cd + FxF * sd + Fyr - u * r;
      const dr = (a * (Fyf * cd + FxF * sd) - b * Fyr) / Iz;
      u = Math.max(0, u + du * h); v += dv * h; r += dr * h;
      // at walking pace tire models misbehave: blend toward simple rolling geometry
      const w = Math.max(0, Math.min(1, (u - 20) / 40));
      if (w < 1) { r = w * r + (1 - w) * u * Math.tan(delta) / L; v *= w; }
      car.h += r * h;
      const c = Math.cos(car.h), s = Math.sin(car.h);
      car.vx = u * c - v * s; car.vy = u * s + v * c;
      car.x += car.vx * h; car.y += car.vy * h;
    }
    car.yawRate = r; car.slip = v;
  }

  // controller(car, sensors) -> [steer, throttle]; default is the neural net
  function step(track, cfg, car, layers, controller, record) {
    if (!car.alive) return;
    const dt = cfg.dt, surf = SURFACES[cfg.surface] || SURFACES.dry;
    car.rays = castRays(track, cfg, car);
    const ch = Math.cos(car.h), sh = Math.sin(car.h);
    let vf = car.vx * ch + car.vy * sh;
    let vl = -car.vx * sh + car.vy * ch;
    const sensors = {
      rays: car.rays.map(d => d / cfg.rayRange),
      speed: vf / 400, yaw: car.yawRate / 3, slip: vl / 100
    };
    let out;
    if (controller) out = controller(car, sensors);
    else { car.lastIn = sensors.rays.concat([sensors.speed, sensors.yaw, sensors.slip], car.mem); out = netForward(layers, car.brain, car.lastIn, cfg.act, record); }
    const nc = nCtl(cfg);
    if (car.mem.length) car.mem = out.slice(nc, nc + car.mem.length);
    car.out = out;
    const steerCmd = Math.max(-1, Math.min(1, out[0]));
    let gas, brk;
    if (cfg.pedals === 'separate') { gas = Math.max(0, Math.min(1, out[1])); brk = Math.max(0, Math.min(1, out[2])); }
    else { const thr = Math.max(-1, Math.min(1, out[1])); gas = Math.max(0, thr); brk = Math.max(0, -thr); }
    const hb = cfg.handbrake ? Math.max(0, Math.min(1, out[nc - 1])) : 0;
    car.gas = gas; car.brk = brk; car.hb = hb;
    car.jerk += Math.abs(steerCmd - car.lastCmd); car.lastCmd = steerCmd;
    if (Math.min(...car.rays) < 18) car.close += dt;
    // steering servo has finite speed
    const ds = steerCmd - car.steer, maxd = cfg.steerRate * dt;
    car.steer += Math.max(-maxd, Math.min(maxd, ds));
    let grip = cfg.grip * surf.grip;
    car.onOil = false;
    if (track.oil) for (const o of track.oil) if ((o.x - car.x) ** 2 + (o.y - car.y) ** 2 < o.r * o.r) { grip *= 0.15; car.onOil = true; break; }
    if (cfg.physics === 'drift') driftPhysics(cfg, car, surf, grip, gas, brk, hb, vf, vl);
    else {
      // longitudinal
      let a = gas * cfg.accel - brk * cfg.brake - hb * 150;   // both pedals at once is allowed
      a -= cfg.drag * surf.drag * vf + (vf > 0 ? cfg.roll : 0);
      vf = Math.max(0, vf + a * dt);
      const wx = vf * ch - vl * sh, wy = vf * sh + vl * ch; // world velocity before turning
      // yaw from steering geometry
      car.yawRate = vf * Math.tan(car.steer * cfg.maxSteer) / cfg.wheelbase;
      car.h += car.yawRate * dt;
      // re-express velocity in the new heading; tires can only cancel so much
      // sideways velocity per step (grip limit) -> car slides wide when too fast
      const ch2 = Math.cos(car.h), sh2 = Math.sin(car.h);
      vf = wx * ch2 + wy * sh2;
      vl = -wx * sh2 + wy * ch2;
      const maxFix = grip * (1 - 0.6 * hb) * dt;
      vl -= Math.max(-maxFix, Math.min(maxFix, vl));
      vf = Math.max(0, vf);
      car.slip = vl;
      car.vx = vf * ch2 - vl * sh2;
      car.vy = vf * sh2 + vl * ch2;
      car.x += car.vx * dt; car.y += car.vy * dt;
    }
    car.slideAng = Math.atan2(Math.abs(car.slip), Math.max(1, Math.hypot(car.vx, car.vy)));
    car.t += dt;
    // progress
    const prev = car.idx;
    const [idx, dist] = nearestIdx(track, car);
    if (prev > track.N * 0.8 && idx < track.N * 0.2) car.laps++;
    else if (prev < track.N * 0.2 && idx > track.N * 0.8) car.laps--;
    car.idx = idx;
    car.progress = car.laps * track.L + track.s[idx];
    if (car.laps > car.lapTimes.length && car.laps > 0) car.lapTimes.push(car.t);
    if (car.progress > car.best + 1) { car.best = car.progress; car.lastImprove = car.t; }
    // crash / stall / done
    if (dist > track.hw - cfg.radius) { car.alive = false; car.crashed = true; }
    else if (car.t - car.lastImprove > cfg.stallTime) car.alive = false;
    else if (car.t >= cfg.maxTime) car.alive = false;
    else if (car.laps >= cfg.laps) { car.alive = false; car.finished = true; }
  }

  // Score = distance covered, plus weighted rewards and penalties the user can tune.
  function fitness(track, cfg, car) {
    let f = car.best;
    if (car.finished) f += (cfg.maxTime - car.t) * 200 * cfg.wSpeed;  // finishing sooner
    f -= cfg.wSmooth * car.jerk * 4;                                     // twitchy steering
    f -= cfg.wSafe * (car.close * 120 + (car.crashed ? 600 : 0));        // brushing walls, crashing
    return f;
  }
  function scoreParts(track, cfg, car) {
    return {
      distance: car.best,
      speed: car.finished ? (cfg.maxTime - car.t) * 200 * cfg.wSpeed : 0,
      smooth: -cfg.wSmooth * car.jerk * 4,
      safe: -cfg.wSafe * (car.close * 120 + (car.crashed ? 600 : 0))
    };
  }

  // ---------- Evolution ----------
  function Evolver(cfgIn) {
    const cfg = makeConfig(cfgIn);
    const R = rng(cfg.seed);
    const layers = layersFor(cfg), nW = netSize(layers);
    const mk = def => { const t = buildTrack(def, cfg.width); t.oil = cfg.oil ? makeOil(t, cfg.oil, cfg.seed * 7 + 3) : []; return t; };
    let track = mk(cfg.trackDef || TRACKS[cfg.track]);
    const scale = cfg.act === 'relu' || cfg.act === 'leaky' ? 0.4 : 0.6;
    const randBrain = () => { const w = new Float64Array(nW); for (let i = 0; i < nW; i++) w[i] = R.gauss() * scale; return w; };
    const ev = {
      cfg, layers, track, gen: 0, history: [], bestEver: null, bestFit: -Infinity, bestCar: null, mutNow: cfg.mutSize, stale: 0,
      brains: Array.from({ length: cfg.pop }, randBrain), cars: null
    };
    ev.reset = function () { ev.cars = ev.brains.map(b => newCar(track, b, cfg)); };
    ev.setTrack = function (def) { track = mk(def); ev.track = track; ev.bestFit = -Infinity; ev.reset(); };
    ev.rebuildTrack = function () { ev.setTrack(track.def); };
    ev.alive = () => ev.cars.reduce((n, c) => n + (c.alive ? 1 : 0), 0);
    ev.tick = function () { for (const c of ev.cars) step(track, cfg, c, layers); };
    ev.runGen = function () { ev.reset(); while (ev.alive() > 0) ev.tick(); return ev.nextGen(); };
    ev.nextGen = function () {
      const scored = ev.cars.map(c => ({ c, f: fitness(track, cfg, c) })).sort((a, b) => b.f - a.f);
      const top = scored[0], avg = scored.reduce((s, x) => s + x.f, 0) / scored.length;
      const n0 = scored.length;
      const rec = {
        gen: ev.gen, best: top.f, avg, track: track.name, mut: ev.mutNow,
        bestLaps: Math.min(cfg.laps, Math.max(...scored.map(x => x.c.best)) / track.L),
        avgLaps: scored.reduce((s, x) => s + Math.min(cfg.laps, x.c.best / track.L), 0) / scored.length,
        finishers: scored.filter(x => x.c.finished).length,
        bestLap: Math.min(...scored.flatMap(x => x.c.lapTimes.map((t, i) => t - (i ? x.c.lapTimes[i - 1] : 0))).concat([Infinity])),
        parts: scoreParts(track, cfg, top.c)
      };
      // how each car's run ended, how different the brains are, how fast the leader went, what the road was like
      { const e = { crash: 0, stall: 0, time: 0, finish: 0 };
        for (const x of scored) { const c = x.c; if (c.finished) e.finish++; else if (c.crashed) e.crash++; else if (c.t >= cfg.maxTime - 1e-6) e.time++; else e.stall++; }
        rec.ends = e; rec.pop = n0;
        let sd = 0; const step = Math.max(1, Math.floor(nW / 400));
        for (let i = 0; i < nW; i += step) { let m = 0, q = 0; for (const x of scored) m += x.c.brain[i]; m /= n0; for (const x of scored) q += (x.c.brain[i] - m) ** 2; sd += Math.sqrt(q / n0); }
        rec.diversity = sd / Math.ceil(nW / step);
        rec.topSpeed = top.c.best / Math.max(0.1, top.c.t);
        rec.cond = { surface: cfg.surface, oil: cfg.oil, physics: cfg.physics }; }
      // the car with the fastest single lap this generation (may not be the top scorer)
      { let bl = Infinity, who = null;
        for (const x of scored) x.c.lapTimes.forEach((t, i) => { const l = t - (i ? x.c.lapTimes[i - 1] : 0); if (l < bl) { bl = l; who = x.c; } });
        if (who) rec.lapBrain = Float64Array.from(who.brain); }
      ev.history.push(rec);
      if (top.f > ev.bestFit) { ev.bestFit = top.f; ev.bestEver = Float64Array.from(top.c.brain); ev.bestCar = { lapTimes: top.c.lapTimes.slice(), t: top.c.t, finished: top.c.finished }; ev.stale = 0; }
      else ev.stale++;
      // annealing: mutations get smaller as the population settles, down to a floor
      ev.mutNow = cfg.anneal ? Math.max(cfg.annealMin, ev.mutNow * 0.97) : cfg.mutSize;
      // parent selection
      const n = scored.length, fmin = scored[n - 1].f;
      const total = scored.reduce((s, x) => s + (x.f - fmin + 1e-6), 0);
      const pick = () => {
        if (cfg.select === 'roulette') {           // chance in proportion to score
          let r = R() * total;
          for (const x of scored) { r -= x.f - fmin + 1e-6; if (r <= 0) return x.c.brain; }
          return scored[0].c.brain;
        }
        if (cfg.select === 'truncation')            // only the top quarter breed
          return scored[Math.floor(R() * Math.max(2, Math.round(n * 0.25)))].c.brain;
        let b = null;                               // tournament: best of k random entrants
        for (let k = 0; k < cfg.tourK; k++) { const x = scored[Math.floor(R() * n)]; if (!b || x.f > b.f) b = x; }
        return b.c.brain;
      };
      const next = scored.slice(0, Math.min(cfg.elite, cfg.pop)).map(x => Float64Array.from(x.c.brain));
      while (next.length < cfg.pop) {
        const a = pick(), b = pick(), w = new Float64Array(nW);
        const cut = Math.floor(R() * nW);
        for (let i = 0; i < nW; i++) {
          w[i] = cfg.cross === 'none' ? a[i] : cfg.cross === 'onepoint' ? (i < cut ? a[i] : b[i]) : (R() < 0.5 ? a[i] : b[i]);
          if (R() < cfg.mutRate) w[i] += R.gauss() * ev.mutNow;
        }
        next.push(w);
      }
      ev.brains = next; ev.gen++;
      return rec;
    };
    ev.exportBrain = () => JSON.stringify({ layers, act: cfg.act, memory: cfg.memory, pedals: cfg.pedals, handbrake: !!cfg.handbrake, rays: cfg.rays, fov: cfg.fov, weights: Array.from(ev.bestEver || ev.brains[0]).map(v => +v.toFixed(4)) });
    ev.importBrain = function (json) {
      const o = typeof json === 'string' ? JSON.parse(json) : json;
      if (o.layers.join() !== layers.join()) throw new Error('Brain shape ' + o.layers.join('-') + ' does not match current ' + layers.join('-'));
      if (!!o.handbrake !== !!cfg.handbrake) throw new Error('Brain ' + (o.handbrake ? 'has' : 'has no') + ' handbrake output; current setting ' + (cfg.handbrake ? 'has one' : 'has none'));
      if ((o.pedals || 'combined') !== cfg.pedals) throw new Error('Brain uses ' + (o.pedals || 'combined') + ' pedals; current setting is ' + cfg.pedals);
      if ((o.act || 'tanh') !== cfg.act) throw new Error('Brain uses ' + (o.act || 'tanh') + ' neurons; current setting is ' + cfg.act);
      const w = Float64Array.from(o.weights);
      ev.brains = ev.brains.map((b, i) => i === 0 ? w : (() => { const v = Float64Array.from(w); for (let k = 0; k < nW; k++) if (R() < cfg.mutRate) v[k] += R.gauss() * cfg.mutSize; return v; })());
      ev.bestEver = Float64Array.from(w);
    };
    ev.reset();
    return ev;
  }

  const api = { rng, TRACKS, SURFACES, ACT, toSeparatePedals, addHandbrake, nCtl, buildTrack, trackOK, randomTrackDef, makeOil, netSize, netForward, makeConfig, layersFor, newCar, step, fitness, scoreParts, Evolver, DEFAULTS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.RaceSim = api;
})(typeof window !== 'undefined' ? window : globalThis);
