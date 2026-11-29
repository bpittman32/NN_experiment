const M=require('./ms.js');const cfg=JSON.parse(process.argv[2]);const G=+process.argv[3];const out=[];
const T=M.Trainer(Object.assign({size:'beginner'},cfg));let k=0;const t0=Date.now();
while(k<G){if(T.step(true)){k++;if(k%(G/8)===0){const b=M.bench('net','beginner',300,77,{radius:T.cfg.radius,layers:T.layers,w:T.bestWeights(),passes:T.cfg.passes});out.push(`games ${k}: win ${(b.win*100).toFixed(1)}% cleared ${(b.cleared*100).toFixed(0)}% (${((Date.now()-t0)/1000).toFixed(0)}s)`);require('fs').writeFileSync(process.argv[4],out.join('\n')+'\n');}}}
require('fs').writeFileSync(process.argv[4]+'.brain.json',JSON.stringify(T.export()));
