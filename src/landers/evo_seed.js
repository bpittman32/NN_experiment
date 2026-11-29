const L=require('./lander.js');const fs=require('fs');
const cfg=JSON.parse(process.argv[2]);const G=+process.argv[3];const src=JSON.parse(fs.readFileSync(process.argv[5]));
Object.assign(cfg,{rays:src.rays,windSensor:!!src.windSensor,memory:src.memory||0,act:src.act,nLayers:src.hidden.length});
src.hidden.forEach((n,i)=>cfg['n'+(i+1)]=n);cfg.gravSensor=true;
let w=src.w;if(src.gravSensor===undefined){w=L.addGravityInput(src.layers,src.w).w;}
const ev=L.Evolver(cfg,{w});let lines=[];
for(let g=0;g<G;g++){const r=ev.runGen();if((g+1)%(G/5)===0){const b=L.bench(cfg,ev.best,200,77);lines.push(`gen ${r.gen+1}: bench ${b.landPct.toFixed(1)}%`);console.error(lines.at(-1));fs.writeFileSync(process.argv[4]+'.'+(g+1),JSON.stringify(ev.export()));}}
const s=L.bench(cfg,L.Evolver(cfg,{w:src.gravSensor===undefined?w:src.w}).best,300,99),b=L.bench(cfg,ev.best,300,99),a=L.bench(cfg,'auto',300,99);
console.log(lines.join('\n')+`\nstart ${s.landPct.toFixed(1)}% -> trained ${b.landPct.toFixed(1)}% (autopilot ${a.landPct.toFixed(1)}%)`);
fs.writeFileSync(process.argv[4],JSON.stringify(ev.export()));
