import json
t=open('template.html').read()
pre={k:json.load(open(f'brain_{k}.json')) for k in ('kidney','technical','hairpin','random')}
t=t.replace('/*SIM*/',open('sim.js').read()).replace('/*BRAINS*/',json.dumps(pre,separators=(',',':')))
open('index.html','w').write(t)
