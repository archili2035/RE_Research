import sys,glob,os
from PIL import Image,ImageDraw,ImageFont
files=sorted(glob.glob(sys.argv[1])); start=float(sys.argv[2]); step=float(sys.argv[3]); out=sys.argv[4]; cols=int(sys.argv[5]) if len(sys.argv)>5 else 5
ims=[Image.open(f) for f in files]; w,h=ims[0].size; rows=(len(ims)+cols-1)//cols
S=Image.new("RGB",(w*cols,h*rows)); d=ImageDraw.Draw(S); font=ImageFont.truetype("arial.ttf",18)
for i,im in enumerate(ims):
  x,y=(i%cols)*w,(i//cols)*h; S.paste(im,(x,y)); t=start+i*step
  d.rectangle([x,y,x+70,y+22],fill="black"); d.text((x+3,y+2),"%d:%02d"%(t//60,t%60),fill="yellow",font=font)
S.save(out)
