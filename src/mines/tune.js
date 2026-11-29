const M=require('./ms.js');const cfg=JSON.parse(process.argv[2]);const G=+process.argv[3]||2500;
const T=M.Trainer(Object.assign({size:'beginner',method:'backprop'},cfg));const t0=Date.now();
const orig=T.step;let k=0;while(k<G){if(T.step(true))k++;}
const b=M.bench('net','beginner',400,77,{radius:T.cfg.radius,layers:T.layers,w:T.net.w,passes:T.cfg.passes});
console.log(JSON.stringify(cfg).padEnd(46),'bench win',(b.win*100).toFixed(1)+'%','cleared',(b.cleared*100).toFixed(0)+'%',((Date.now()-t0)/1000).toFixed(0)+'s');
