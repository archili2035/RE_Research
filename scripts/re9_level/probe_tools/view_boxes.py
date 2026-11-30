import json,sys
from PIL import Image, ImageDraw, ImageFont
d=json.load(open(sys.argv[1])); out=sys.argv[2]; ymax=float(sys.argv[3]) if len(sys.argv)>3 else 99
x0,x1,z0,z1=-26,16,16,60; S=24
img=Image.new("RGB",(int((x1-x0)*S),int((z1-z0)*S)),(20,20,20)); dr=ImageDraw.Draw(img); font=ImageFont.truetype("arial.ttf",14)
items=[b for b in d["render"] if b["position"]["y"]+b["size"]["y"]/2<=ymax+0.01]
items.sort(key=lambda b:b["position"]["y"]+b["size"]["y"]/2)
for b in items:
  p,s=b["position"],b["size"]
  if b["id"].startswith("ceil"): continue
  X0=(p["x"]-s["x"]/2-x0)*S; X1=(p["x"]+s["x"]/2-x0)*S; Z0=(p["z"]-s["z"]/2-z0)*S; Z1=(p["z"]+s["z"]/2-z0)*S
  c=b["color"].lstrip("#"); col=tuple(int(c[i:i+2],16) for i in (0,2,4))
  top=p["y"]+s["y"]/2
  if b["id"].startswith("floor"):
    f=min(1,max(0,(top-1.3)/6.2)); col=(int(60+150*f),int(90+60*(1-f)),int(160-100*f))
  dr.rectangle([X0,Z0,X1-1,Z1-1],fill=col,outline=(0,0,0))
for gx in range(x0,x1+1,2): dr.text(((gx-x0)*S+2,2),str(gx),fill="white",font=font)
for gz in range(z0,z1+1,2): dr.text((2,(gz-z0)*S+2),str(gz),fill="white",font=font)
img.save(out)
