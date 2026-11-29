// node driftexp.js track physics handbrake gens seed
const S=require('./sim.js');const [tk,ph,hbs,gs,sd]=process.argv.slice(2);const hb=hbs==='1';
const ev=S.Evolver({track:tk,physics:ph,handbrake:hb,pedals:'separate',seed:+sd||4,anneal:true});
for(let g=0;g<+gs;g++)ev.runGen();
const best=Math.min(...ev.history.map(h=>h.bestLap));
// replay the best-lap brain of the whole run: re-run every elite in last gen and keep fastest
let rec=null;for(const b of ev.brains.slice(0,8)){const c=S.newCar(ev.track,b,ev.cfg);let n=0,sl=0,hbt=0,mx=0;while(c.alive){S.step(ev.track,ev.cfg,c,ev.layers);n++;if(c.slideAng>0.17)sl++;if(c.hb>0.2)hbt++;mx=Math.max(mx,c.slideAng);}
 const lap=c.lapTimes.length?Math.min(...c.lapTimes.map((t,i)=>t-(i?c.lapTimes[i-1]:0))):Infinity;if(!rec||lap<rec.lap)rec={lap,slide:sl/n,hb:hbt/n,mx,fin:c.finished};}
console.log(`${tk.padEnd(9)} ${ph.padEnd(6)} hb=${hb?1:0}  best lap seen ${best.toFixed(2)}  | elite replay: lap ${isFinite(rec.lap)?rec.lap.toFixed(2):'-'} finished ${rec.fin}  slides>10° ${(rec.slide*100).toFixed(0)}% of time  max ${(rec.mx*57.3).toFixed(0)}°  handbrake ${(rec.hb*100).toFixed(0)}%`);
