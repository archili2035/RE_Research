import json,sys
from PIL import Image, ImageDraw, ImageFont
d=json.load(open("guimaparea_m030.user.3.json",encoding="utf-8"))
mi=d["Objects"][0]["Fields"]["_MapInfo"]["Fields"]
out={}
for fl in mi["_FloorInfo"]:
  F=fl["Fields"]; secs=[]
  for s in F["_SectionInfoList"]:
    S=s["Fields"]
    for vi,v in enumerate(S["_VariationList"]):
      V=v["Fields"]; pts={p["Fields"]["_Id"]:(p["Fields"]["_Point"]["X"],p["Fields"]["_Point"]["Y"]) for p in V["_SectionPointList"]}
      poly=[pts[i] for i in V["_SectionPointIdList"] if i in pts]
      secs.append({"id":S["_SectionId"],"var":vi,"poly":poly})
  out[F["_FloorId"]]=secs
json.dump(out,open("m030_sections.json","w"),indent=0)
for fid in ["M030_001","M030_002"]:
  secs=out[fid]
  xs=[p[0] for s in secs for p in s["poly"]]; ys=[p[1] for s in secs for p in s["poly"]]
  print(fid,min(xs),max(xs),min(ys),max(ys))
  W=2000; sc=W/(max(xs)-min(xs)+40); H=int((max(ys)-min(ys)+40)*sc)
  img=Image.new("RGB",(W,H),"white"); dr=ImageDraw.Draw(img)
  font=ImageFont.truetype("arial.ttf",18)
  f=lambda p:((p[0]-min(xs)+20)*sc,(p[1]-min(ys)+20)*sc)
  for s in secs:
    if len(s["poly"])>=3: dr.polygon([f(p) for p in s["poly"]],outline="black",fill=(220,230,240) if s["var"]==0 else None)
  for s in secs:
    if len(s["poly"])<3 or s["var"]>0: continue
    cx=sum(p[0] for p in s["poly"])/len(s["poly"]); cy=sum(p[1] for p in s["poly"])/len(s["poly"])
    dr.text(f((cx,cy)),s["id"][-3:],fill="red",font=font)
  img.save(fid+"_sections.png"); print(W,H)
