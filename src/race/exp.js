// quick experiments: node exp.js
const S=require('./sim.js');
function run(name,over,gens=40){const ev=S.Evolver(Object.assign({track:'kidney',seed:3},over));let r;for(let g=0;g<gens;g++)r=ev.runGen();
 const h=ev.history;const fin=h.findIndex(x=>x.finishers>0);const bl=Math.min(...h.map(x=>x.bestLap));
 console.log(name.padEnd(26),'first finish gen',String(fin<0?'-':fin).padStart(3),' best lap',isFinite(bl)?bl.toFixed(2):'-','  last gen best laps',r.bestLaps.toFixed(2),' finishers',r.finishers);}
run('default',{});
run('2 layers 8+6',{hidden:[8,6]});
run('relu',{act:'relu'});
run('step neurons',{act:'step'});
run('memory 2',{memory:2});
run('wet',{surface:'wet'});
run('ice',{surface:'ice'});
run('oil 6',{oil:6});
run('narrow 0.75',{width:0.75});
run('roulette',{select:'roulette'});
run('truncation, no cross',{select:'truncation',cross:'none'});
run('anneal',{anneal:true});
run('smooth weight 1',{wSmooth:1});
run('safe weight 1',{wSafe:1});
