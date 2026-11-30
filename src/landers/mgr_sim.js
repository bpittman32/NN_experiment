// headless managed run: node mgr_sim.js '<goal json>' maxGens seed
const L = require('./lander.js'), fs = require('fs');
const goal = JSON.parse(process.argv[2]), G = +process.argv[3], seed = +(process.argv[4] || 1);
const M = L.Manager(Object.assign({ pop: 50, mutRate: 0.12, wFuel: 1, wSoft: 1, maxTime: 60 }, goal)), sn = L.sensorsFor(M.ladder);
let cfg = Object.assign({}, L.DEFAULTS, { nLayers: 1, n1: 12, n2: 8, n3: 6, act: 'tanh', rays: 5, memory: 0, pop: 50, elite: 3, mutRate: 0.12, mutSize: 0.35, gravSensor: sn.grav, windSensor: sn.wind, anneal: true, seed }, M.enterStage(0));
cfg.hidden = [cfg.n1, cfg.n2, cfg.n3].slice(0, cfg.nLayers);
let ev = L.Evolver(cfg, null); ev.mutNow = 0.3;
const t0 = Date.now();
const MAXSEC = +(process.env.MAXSEC || 1e9);
for (let g = 0; g < G; g++) {
  if ((Date.now() - t0) / 1000 > MAXSEC) { console.log(`time budget reached at gen ${g}`); break; }
  const rec = ev.runGen(), act = M.step(rec, ev.best, ev.mutNow, ev.cfg);
  for (const l of act.log) console.log(`gen ${rec.gen + 1} [${M.ladder[M.stage].name}] ${l}`);
  const mn = ev.mutNow;
  if (act.set) Object.assign(ev.cfg, act.set);
  if (act.tune) Object.assign(ev.cfg, act.tune);
  if (act.restoreW) { const c2 = Object.assign({}, ev.cfg, { seed: g * 7 + 1 }); ev = L.Evolver(c2, { w: act.restoreW, gen: ev.gen, hist: ev.hist }); }
  else if (ev.brains.length !== ev.cfg.pop) { const c2 = Object.assign({}, ev.cfg, { seed: g * 7 + 3 }); ev = L.Evolver(c2, { w: ev.best, gen: ev.gen, hist: ev.hist }); }
  else if (act.set) ev.newGen();
  ev.mutNow = act.mutNow != null ? act.mutNow : mn;
  if ((g + 1) % 100 === 0) console.log(`  gen ${g + 1}: stage ${M.stage + 1}/${M.ladder.length} ${M.ladder[M.stage].name}, champ ${M.lastB == null ? '-' : M.lastB.toFixed(0)}% (best ${M.bestB.toFixed(0)}), pop avg ${(M.popAvg() || 0).toFixed(0)}%, mut ${ev.mutNow.toFixed(2)}, pop ${ev.cfg.pop}, rate ${ev.cfg.mutRate}, t ${ev.cfg.maxTime}, rew ${ev.cfg.wFuel}/${ev.cfg.wSoft}, ${((Date.now() - t0) / 1000).toFixed(0)} s`);
}
const fin = M.championW ? Float64Array.from(M.championW) : ev.best, b = L.bench(Object.assign({}, ev.cfg), fin, 300, 99), a = L.bench(Object.assign({}, ev.cfg), 'auto', 300, 99);
console.log(`final at stage ${M.ladder[M.stage].name}: brain ${b.landPct.toFixed(1)}% vs autopilot ${a.landPct.toFixed(1)}% on ${JSON.stringify(ev.cfg.gravity)}/${ev.cfg.terrain}/${ev.cfg.wind}`);
fs.writeFileSync(process.env.OUT || 'mgr_out.json', JSON.stringify(Object.assign(ev.export(), M.championW ? { w: Array.from(M.championW) } : {})));
