// headless coach run: node coach_sim.js '<goal json>' maxSeconds seed [method]
const L = require('./lander.js');
const goal = JSON.parse(process.argv[2] || '{}'), MAXSEC = +(process.argv[3] || 120), seed = +(process.argv[4] || 1), method = process.argv[5] || 'neat';
const C = L.Coach(goal);
let cfg = Object.assign({}, L.DEFAULTS, { method, hidden: [12], act: 'tanh', rays: 5, memory: 0, pop: 50, elite: 3, mutRate: 0.12, mutSize: 0.35, gravSensor: true, windSensor: true, anneal: true, annealMin: 0.05, seed }, C.enter(0, t => console.log('  ' + t)));
const MK = (c, sv) => c.method === 'neat' ? L.NeatEvolver(c, sv) : L.Evolver(c, sv);
let ev = MK(cfg, null); ev.mutNow = 0.3;
const t0 = Date.now(); let lastStep = -1;
while ((Date.now() - t0) / 1000 < MAXSEC) {
  const r = ev.runGen(), act = C.step1(r, ev.cfg, ev.mutNow);
  for (const t of act.log) console.log(`gen ${ev.gen} ${t}`);
  if (act.set) Object.assign(ev.cfg, act.set); if (act.tune) Object.assign(ev.cfg, act.tune);
  if (act.mutNow != null) ev.mutNow = act.mutNow;
  if (act.grow) { const Lc = L.layersFor(ev.cfg), hs = ev.cfg.hidden, h = hs.indexOf(Math.min(...hs)) + 1, cv = L.widenLayer(Lc, ev.best, h, 4, L.rng(ev.gen)); ev.cfg.hidden = cv.layers.slice(1, -1); ev = MK(Object.assign({}, ev.cfg, { seed: ev.gen }), { w: cv.w, gen: ev.gen, hist: ev.hist }); }
  else if (!ev.neatMode && ev.brains.length !== ev.cfg.pop) ev = MK(Object.assign({}, ev.cfg), { w: ev.best, gen: ev.gen, hist: ev.hist });
  else if (act.set || act.tune) ev.newGen();
  if (ev.gen % 50 === 0) console.log(`  gen ${ev.gen}: step ${C.step + 1} ${C.steps[C.step].name}, ${r.frontPct.toFixed(0)} % succeeding, streak ${C.streak}, best ${r.bestOk}/${r.fM}, mut ${ev.mutNow.toFixed(2)}${r.nSpecies ? `, species ${r.nSpecies}, champ hidden ${r.hidden} conns ${r.conns}` : ''}, ${((Date.now() - t0) / 1000).toFixed(0)} s`);
}
