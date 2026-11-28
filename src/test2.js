const S=require('./sim.js');const fs=require('fs');
const defs=Object.values(S.TRACKS).concat([...Array(20)].map((_,i)=>S.randomTrackDef(500000+i*101)));
for(const f of process.argv.slice(2)){const w=Float64Array.from(JSON.parse(fs.readFileSync(f)).weights);let named=0,rnd=0;
 defs.forEach((d,i)=>{const tr=S.buildTrack(d),cfg=S.makeConfig({}),L=S.layersFor(cfg),c=S.newCar(tr,w);while(c.alive)S.step(tr,cfg,c,L);if(c.finished){if(d.random)rnd++;else named++;}});
 console.log(f.padEnd(22),'named maps finished',named+'/9','  unseen random finished',rnd+'/20');}
