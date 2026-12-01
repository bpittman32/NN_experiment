const A = require('./arena.js');
const cfg = Object.assign({}, A.ARENA_DEFAULTS, JSON.parse(process.argv[2] || '{}'));
const ncfg = Object.assign({}, A.NEAT_DEFAULTS, JSON.parse(process.argv[3] || '{}'));
const G = +(process.argv[4] || 60);
const N = A.Neat(A.NIN, A.NOUT, ncfg, 7);
const t0 = Date.now();
for (let g = 0; g < G; g++) {
  const w = A.newRound(N, cfg, 1000 + g);
  while (!A.step(w, 1 / 30)) {}
  const r = A.finishRound(N, w);
  if (g % 5 === 0 || g === G - 1) console.log(`gen ${String(r.gen).padStart(3)} best ${r.best.toFixed(0).padStart(5)} avg ${r.avg.toFixed(1).padStart(6)} | orbs/ship ${r.orbs.toFixed(2)} kills ${r.kills} hurt/ship ${r.hurt.toFixed(2)} alive ${r.alivePct.toFixed(0)}% | species ${r.nSpecies} (compat ${N.compat.toFixed(2)}) champ hidden ${r.hidden} conns ${r.conns} avgHidden ${r.avgHidden.toFixed(2)} | ${((Date.now() - t0) / 1000).toFixed(0)}s`);
}
