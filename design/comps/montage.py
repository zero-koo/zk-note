import sys
from PIL import Image
out=sys.argv[1]; ims=[Image.open(p) for p in sys.argv[2:]]
w=sum(i.width for i in ims)+10*(len(ims)-1); h=max(i.height for i in ims)
o=Image.new('RGB',(w,h),(128,128,128)); x=0
for i in ims: o.paste(i,(x,0)); x+=i.width+10
o.save(out)
