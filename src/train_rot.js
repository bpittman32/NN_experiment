// node train_rot.js gens seed out.json  -> new random track every generation
const S=require('./sim.js');const gens=+process.argv[2]||150,seed=+process.argv[3]||3;
const ev=S.Evolver({track:'oval',seed});const R=S.rng(seed*31);let best=null,bestScore=-1;
const testDefs=[...Array(12)].map((_,i)=>S.randomTrackDef(900000+i*13));
function score(w){let fin=0;for(const d of testDefs){const tr=S.buildTrack(d),cfg=S.makeConfig({}),L=S.layersFor(cfg),c=S.newCar(tr,w);while(c.alive)S.step(tr,cfg,c,L);fin+=Math.min(3,c.best/tr.L);}return fin/testDefs.length;}
for(let g=0;g<gens;g++){ev.setTrack(S.randomTrackDef(Math.floor(R()*1e9)));ev.reset();while(ev.alive()>0)ev.tick();
 const champ=ev.cars.slice().sort((a,b)=>S.fitness(ev.track,ev.cfg,b)-S.fitness(ev.track,ev.cfg,a))[0].brain;const r=ev.nextGen();
 if(g%10===9){const sc=score(champ);if(sc>bestScore){bestScore=sc;best=Float64Array.from(champ);}console.log('gen',g,'track',r.track,'best laps',r.bestLaps.toFixed(2),'| held-out avg laps',sc.toFixed(2));}}
require('fs').writeFileSync(process.argv[4]||'brain_random.json',JSON.stringify({layers:ev.layers,rays:7,fov:150,weights:Array.from(best).map(v=>+v.toFixed(4))}));
console.log('kept best held-out',bestScore.toFixed(2));
