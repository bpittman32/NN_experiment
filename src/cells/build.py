t=open('template.html').read().replace('/*CL*/',open('cells.js').read())
open('../../cells/index.html','w').write(t)
