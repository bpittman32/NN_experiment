import json,os
t=open('template.html').read()
pre={}
for k,f in (('std','pilot_std.json'),('hard','pilot_hard.json'),('world','pilot_world.json')):
    if os.path.exists(f): pre[k]=json.load(open(f))
src=open('lander.js').read()
t=t.replace('/*LLSRC*/',json.dumps(src)).replace('/*LL*/',src).replace('/*PILOTS*/',json.dumps(pre,separators=(',',':')))
open('index.html','w').write(t)
