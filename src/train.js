// Headless trainer: node train.js [track] [gens] [seed] [out.json]
const S = require('./sim.js');
const track = process.argv[2] || 'kidney';
const gens = +(process.argv[3] || 60);
const seed = +(process.argv[4] || 1);
const out = process.argv[5];
const ev = S.Evolver({ track, seed });
const t0 = Date.now();
for (let g = 0; g < gens; g++) {
  const r = ev.runGen();
  if (g % 5 === 0 || g === gens - 1)
    console.log(`gen ${String(r.gen).padStart(3)}  best ${r.best.toFixed(0).padStart(6)}  avg ${r.avg.toFixed(0).padStart(6)}  finishers ${String(r.finishers).padStart(2)}  bestLap ${isFinite(r.bestLap) ? r.bestLap.toFixed(2) + 's' : '-'}`);
}
console.log(`track ${track} length ${ev.track.L.toFixed(0)}  ${((Date.now() - t0) / 1000).toFixed(1)}s`);
if (out) require('fs').writeFileSync(out, ev.exportBrain());
