const L=require('./lander.js');const cfg=JSON.parse(process.argv[2]||'{}');const G=+process.argv[3]||100;
const ev=L.Evolver(cfg);const t0=Date.now();let lines=[];
for(let g=0;g<G;g++){const r=ev.runGen();if((g+1)%(G/5)===0)lines.push(`gen ${r.gen+1}: land ${r.landPct.toFixed(0)}% crash ${r.crashPct.toFixed(0)}% off ${r.offPct.toFixed(0)}% time ${r.timePct.toFixed(0)}%`);}
const b=L.bench(cfg,ev.best,300,99),a=L.bench(cfg,'auto',300,99);
console.log(JSON.stringify(cfg),((Date.now()-t0)/1000).toFixed(0)+'s\n  '+lines.join('\n  ')+`\n  => best brain on 300 new missions: ${b.landPct.toFixed(1)}% landed (autopilot ${a.landPct.toFixed(1)}%)`);
if(process.argv[4])require('fs').writeFileSync(process.argv[4],JSON.stringify(ev.export()));
