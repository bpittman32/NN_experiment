// node test.js brain.json -> run one brain on every track, report laps/time
const S=require('./sim.js');const b=JSON.parse(require('fs').readFileSync(process.argv[2]));
for(const k in S.TRACKS){const cfg=S.makeConfig({track:k});const tr=S.buildTrack(S.TRACKS[k]);const L=S.layersFor(cfg);
const car=S.newCar(tr,Float64Array.from(b.weights));while(car.alive)S.step(tr,cfg,car,L);
const laps=car.lapTimes.map((t,i)=>(t-(i?car.lapTimes[i-1]:0)).toFixed(2));
console.log(k.padEnd(10),car.finished?'FINISHED':'crashed  ',`progress ${(car.best/tr.L).toFixed(2)} laps`,'laps',laps.join(' '));}
