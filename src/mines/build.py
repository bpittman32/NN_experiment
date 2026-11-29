import json,os
t=open('template.html').read()
pre={}
if os.path.exists('brain_bp.json'): pre['bp']=json.load(open('brain_bp.json'))
t=t.replace('/*MS*/',open('ms.js').read()).replace('/*BRAINS*/',json.dumps(pre,separators=(',',':')))
open('index.html','w').write(t)
