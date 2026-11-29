import json,os
t=open('template.html').read()
pre={}
for k,f in (('std','pilot_std.json'),('hard','pilot_hard.json'),('world','pilot_world.json')):
    if os.path.exists(f): pre[k]=json.load(open(f))
t=t.replace('/*LL*/',open('lander.js').read()).replace('/*PILOTS*/',json.dumps(pre,separators=(',',':')))
open('index.html','w').write(t)
