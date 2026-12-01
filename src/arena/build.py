t=open('template.html').read().replace('/*AL*/',open('arena.js').read())
open('index.html','w').write(t)
