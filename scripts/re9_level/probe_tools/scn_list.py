import json,sys
for b in sys.argv[1:]:
  d=json.load(open(b+".scn.json"))
  print("==",b,len(d))
  if d: print(json.dumps(d[0])[:600])
  for g in d:
    t=g["Transform"]; pos=None
    if t:
      f=t["Fields"]; k=[x for x in f if "Position" in x]
      pos=[round(v,2) for v in f[k[0]][:3]] if k and isinstance(f[k[0]],list) else None
    print(g["Path"][-60:], pos, (g["Prefab"] or "")[-45:])
