import json,sys
from PIL import Image, ImageDraw, ImageFont
sl=json.load(open(sys.argv[1])); secs=json.load(open("m030_sections.json"))[sys.argv[6] if len(sys.argv)>6 else "M030_001"]
x0,x1,z0,z1=[float(v) for v in sys.argv[2].split(",")]
hyp=sys.argv[3]; out=sys.argv[4]; S=float(sys.argv[5]) if len(sys.argv)>5 else 12
W=int((x1-x0)*S); H=int((z1-z0)*S)
img=Image.new("RGB",(W,H),"white"); dr=ImageDraw.Draw(img); font=ImageFont.truetype("arial.ttf",14)
P=lambda x,z:((x-x0)*S,(z-z0)*S)  # +Z down in image
def tw(px,py):
  if hyp=="A": return px/20.5+0.40001282, py/20.5+38.60003
  if hyp=="B": return px/20.5+0.40001282, -py/20.5+38.60003
  if hyp=="C": return -px/20.5+0.40001282, py/20.5+38.60003
  if hyp=="D": return -px/20.5+0.40001282, -py/20.5+38.60003
for s in secs:
  if s["var"]>0 or len(s["poly"])<3: continue
  pl=[P(*tw(*p)) for p in s["poly"]]
  dr.polygon(pl,fill=(225,238,250),outline=(80,140,220))
for a in sl["segs"]:
  col=(200,0,0) if a[4].endswith("_t") else (30,30,30)
  dr.line([P(a[0],a[1]),P(a[2],a[3])],fill=col,width=1)
for s in secs:
  if s["var"]>0 or len(s["poly"])<3: continue
  cx=sum(p[0] for p in s["poly"])/len(s["poly"]); cy=sum(p[1] for p in s["poly"])/len(s["poly"])
  dr.text(P(*tw(cx,cy)),s["id"][-3:],fill=(0,90,220),font=font)
# grid
for gx in range(int(x0)//10*10,int(x1)+1,10):
  dr.line([P(gx,z0),P(gx,z1)],fill=(235,235,235)); dr.text(P(gx,z0+0.5),str(gx),fill="gray",font=font)
for gz in range(int(z0)//10*10,int(z1)+1,10):
  dr.text(P(x0+0.5,gz),str(gz),fill="gray",font=font)
img.save(out); print(W,H)