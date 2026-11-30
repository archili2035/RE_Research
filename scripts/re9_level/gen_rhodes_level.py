#!/usr/bin/env python3
"""Generate the web-3c greybox level "rhodes-1f" from RE9 st30 collision voxels.

Pipeline (see reports/RE9_levels/rhodes_1f/README.md):
  1. LevelProbe voxel  -> probe/voxel_hall.{bin,json}   (_t + _e mcol, 0.1 m voxels)
  2. LevelProbe user   -> probe/guimaparea_m030.user.3.json -> m030_sections.json (map room polygons)
  3. this script       -> flood-fill walkable surfaces inside chosen rooms, emit merged boxes.
World coordinates are kept as RE world metres (+Y up, map north = -Z, east = +X).
"""
import json, collections, math, sys, os
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
PROBE = os.path.join(ROOT, "reports", "RE9_levels", "rhodes_1f", "probe")
OUT = os.path.join(ROOT, "web-3c", "src", "levels", "rhodes-1f.json")

ROOMS_1F = ["410", "010", "020", "390"]   # Central Hall (stairs), hall south, Guard Office, Medication Room
ROOMS_2F = ["110"]                         # Central Hall 2F gallery
SPLIT_Y = 3.6                              # floors below use 1F room masks, above use 2F masks
SEED = (0.0, 2.35, 38.0)                   # a point on the Central Hall floor
C = 2                                      # output cell = C voxels (0.2 m)
STEP_Q = 0.2                               # stair height quantum (< Rapier autostep 0.25 m)
WALL_TOP_1F, WALL_TOP_2F = 7.0, 10.6
HEAD = 1.75

meta = json.load(open(os.path.join(PROBE, "voxel_hall.json")))
g = open(os.path.join(PROBE, "voxel_hall.bin"), "rb").read()
x0, x1, y0, y1, z0, z1 = meta["bb"]; V = meta["V"]; NX, NY, NZ = meta["NX"], meta["NY"], meta["NZ"]
secs = json.load(open(os.path.join(PROBE, "m030_sections.json")))

def poly(fid, sid):
    for s in secs[fid]:
        if s["id"] == f"{fid}_{sid}" and s["var"] == 0:
            return [(p[0] / 20.5 + 0.40001282, p[1] / 20.5 + 38.60003) for p in s["poly"]]
    raise KeyError(sid)

def inside(x, z, pl):
    c = False
    for a in range(len(pl)):
        xa, za = pl[a]; xb, zb = pl[(a + 1) % len(pl)]
        if (za > z) != (zb > z) and x < (xb - xa) * (z - za) / (zb - za) + xa: c = not c
    return c

M1 = {s: poly("M030_001", s) for s in ROOMS_1F}
M2 = {s: poly("M030_002", s) for s in ROOMS_2F}
def room_at(x, z, y):
    for s, pl in (M1 if y < SPLIT_Y else M2).items():
        if inside(x, z, pl): return s
    return None

def col(i, k):
    o = (k * NX + i) * NY
    return g[o:o + NY]
SOLID, UP = 1 | 4, 2 | 8
hv = lambda j: y0 + (j + 0.5) * V

# 1. walkable voxels (up-facing surface with head room) -----------------------------
floors = {}
for k in range(NZ):
    for i in range(NX):
        c = col(i, k); fl = []
        for j in range(NY - 19):
            if c[j] & UP and not c[j + 1] & SOLID and not any(c[t] & SOLID for t in range(j + 2, j + 2 + int(HEAD / V) - 1)):
                fl.append(j)
        if fl: floors[(i, k)] = fl

# 2. flood fill from the seed, restricted to the chosen map rooms --------------------
si, sk = int((SEED[0] - x0) / V), int((SEED[2] - z0) / V)
sj = min(floors[(si, sk)], key=lambda j: abs(hv(j) - SEED[1]))
reach = {(si, sk, sj)}; q = collections.deque([(si, sk, sj)])
while q:
    i, k, j = q.popleft()
    for di, dk in ((1, 0), (-1, 0), (0, 1), (0, -1)):
        ni, nk = i + di, k + dk
        for nj in floors.get((ni, nk), []):
            key = (ni, nk, nj)
            if abs(nj - j) <= 3 and key not in reach and room_at(x0 + (ni + .5) * V, z0 + (nk + .5) * V, hv(nj)):
                reach.add(key); q.append(key)

# 3. aggregate to output cells, cluster heights per cell -----------------------------
cells = collections.defaultdict(list)
for i, k, j in reach: cells[(i // C, k // C)].append(hv(j))
levels = {}  # (I,K) -> list of heights (cluster tops)
for key, hs in cells.items():
    hs.sort(); cl = [[hs[0]]]
    for h in hs[1:]:
        (cl[-1].append(h) if h - cl[-1][-1] < 0.6 else cl.append([h]))
    levels[key] = [max(c) for c in cl if len(c) >= 2]
levels = {k: v for k, v in levels.items() if v}

def near(key, h, tol):
    return any(abs(o - h) <= tol for o in levels.get(key, []))

def quant(key, h):
    I, K = key; ns = [o for dI in (-1, 0, 1) for dK in (-1, 0, 1) for o in levels.get((I + dI, K + dK), []) if abs(o - h) < 0.6]
    if max(ns) - min(ns) <= 0.12: return round(h / 0.05) * 0.05         # flat floor
    return 0.3 + round((h - 0.3) / STEP_Q) * STEP_Q                      # stair: 0.2 m treads on a 2.3/4.5/7.3 grid

# flat regions: connected cells whose neighbourhood is flat share one median height
flat = {(key, h) for key, hs in levels.items() for h in hs
        if (lambda ns: max(ns) - min(ns) <= 0.12)([o for dI in (-1, 0, 1) for dK in (-1, 0, 1) for o in levels.get((key[0] + dI, key[1] + dK), []) if abs(o - h) < 0.6])}
region_h = {}
seen = set()
for start in flat:
    if start in seen: continue
    comp = [start]; seen.add(start); qq = collections.deque([start])
    while qq:
        (I, K), h = qq.popleft()
        for dI, dK in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            for o in levels.get((I + dI, K + dK), []):
                nb = ((I + dI, K + dK), o)
                if nb in flat and nb not in seen and abs(o - h) <= 0.12:
                    seen.add(nb); comp.append(nb); qq.append(nb)
    hs_sorted = sorted(h for _, h in comp); med = hs_sorted[len(hs_sorted) // 2]
    for item in comp: region_h[item] = round(med / 0.05) * 0.05

def hq_of(key, h):
    return round(region_h.get((key, h), quant(key, h)), 3)

floor_cells = {}
for key, hs in levels.items():
    for h in hs:
        hq = hq_of(key, h)
        lower = [o for o in hs if o < h - 1.8]
        bottom = round(hq - 0.3, 3) if lower else 0.6
        floor_cells.setdefault((hq, bottom), set()).add(key)

# 4. obstacles: neighbours of walkable cells that are not walkable at that height ----
cx = lambda I: x0 + (I + 0.5) * C * V
cz = lambda K: z0 + (K + 0.5) * C * V
obst = collections.defaultdict(set)   # (bottom, top) -> cells
for key, hs in levels.items():
    for h in hs:
        hq = hq_of(key, h)
        for dI, dK in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            n = (key[0] + dI, key[1] + dK)
            if near(n, h, 0.45): continue
            # solid in the body window of neighbour column?
            ja, jb, jt = int((h + 0.25 - y0) / V), int((h + HEAD - y0) / V), int((h + 3.4 - y0) / V)
            tops = []
            for vi in range(n[0] * C, n[0] * C + C):
                for vk in range(n[1] * C, n[1] * C + C):
                    if not (0 <= vi < NX and 0 <= vk < NZ): continue
                    c = col(vi, vk)
                    if any(c[t] & SOLID for t in range(max(0, ja), min(NY, jb))):
                        t = max(0, ja)
                        top = None
                        for tt in range(max(0, ja), min(NY, jt)):
                            if c[tt] & SOLID: top = tt
                        tops.append(hv(top) + 0.05)
            wall_top = WALL_TOP_1F if h < 5.5 else WALL_TOP_2F
            drop_below = any(o < h - 0.45 for o in levels.get(n, []))
            if tops:
                top = max(tops)
                top = wall_top if top > h + 2.4 else round(top / 0.1) * 0.1
                if drop_below:                    # atrium / stair edge: RE uses tall invisible walls here,
                    top = min(top, round(h + 1.05, 2))  # keep a 1.05 m balustrade so the hall stays visible
            else:
                lower = any(o < h - 0.45 for o in levels.get(n, []))
                inmask = room_at(cx(n[0]), cz(n[1]), h) is not None
                if lower and inmask: continue      # open drop (e.g. stair side onto lower floor)
                top = wall_top                       # wall body / out-of-scope opening -> seal
            obst[(round(hq - 0.3, 2), round(top, 2))].add(n)

# 5. ceilings for 1F rooms not under the atrium ---------------------------------------
ceil = set()
for key, hs in levels.items():
    for h in hs:
        if h < 5.5 and not any(o > 5.5 for o in hs) and not room_at(cx(key[0]), cz(key[1]), 6.0) == "110" and not room_at(cx(key[0]), cz(key[1]), 2.0) == "410":
            ceil.add(key)

# 6. greedy rectangle merge ------------------------------------------------------------
def rects(cellset):
    cs = set(cellset); out = []
    for K in sorted({k for _, k in cs}):
        for I in sorted(i for i, k in cs if k == K):
            if (I, K) not in cs: continue
            w = 1
            while (I + w, K) in cs: w += 1
            h = 1
            while all((I + a, K + h) in cs for a in range(w)): h += 1
            for a in range(w):
                for b in range(h): cs.discard((I + a, K + b))
            out.append((I, K, w, h))
    return out

render, colliders = [], []
def box(id_, I, K, w, h, ybot, ytop, color):
    sx, sz = w * C * V, h * C * V
    px, pz = x0 + I * C * V + sx / 2, z0 + K * C * V + sz / 2
    pos = {"x": round(px, 3), "y": round((ybot + ytop) / 2, 3), "z": round(pz, 3)}
    size = {"x": round(sx, 3), "y": round(ytop - ybot, 3), "z": round(sz, 3)}
    render.append({"id": id_, "kind": "box", "position": pos, "yawRad": 0, "size": size, "color": color})
    colliders.append({"id": id_, "center": pos, "size": size, "yawRad": 0})

# 6b. per-cell vertical intervals: resolve overlaps so no two boxes share volume ---------
# Overlapping boxes have coplanar faces and z-fight (flicker) at runtime. Each cell keeps a
# list of disjoint [y0, y1) pieces; higher-priority kinds claim space first.
per_cell = collections.defaultdict(list)   # (I,K) -> [(y0, y1, kind, color)]
def claim(key, y0, y1, kind, color):
    pieces = [(y0, y1)]
    for o0, o1, _, _ in per_cell[key]:
        nxt = []
        for p0, p1 in pieces:
            if o1 <= p0 or o0 >= p1: nxt.append((p0, p1)); continue
            if p0 < o0: nxt.append((p0, o0))
            if o1 < p1: nxt.append((o1, p1))
        pieces = nxt
    for p0, p1 in pieces:
        if p1 - p0 >= 0.02: per_cell[key].append((round(p0, 3), round(p1, 3), kind, color))

for (top, bottom), cs in sorted(floor_cells.items()):
    color = "#3e4d52" if top < 2.5 else ("#4d5a66" if top > 7.0 else "#7a8466")
    for key in cs: claim(key, bottom, top, "floor", color)
for (bottom, top), cs in sorted(obst.items(), key=lambda kv: -(kv[0][1] - kv[0][0])):
    tall = top >= WALL_TOP_1F - 0.01 if bottom < 5 else top >= WALL_TOP_2F - 0.01
    railing = not tall and abs(top - bottom - 1.35) < 0.06
    kind = "wall" if tall else "prop"
    color = "#a9b8bd" if tall else ("#c2a865" if railing else "#a07a52")
    for key in cs: claim(key, bottom, top, kind, color)
for key in ceil: claim(key, 7.0, 7.3, "ceil", "#2c373b")

groups = collections.defaultdict(set)
for key, items in per_cell.items():
    for y0_, y1_, kind, color in items: groups[(kind, y0_, y1_, color)].add(key)
order = {"floor": 0, "wall": 1, "prop": 2, "ceil": 3}
n = 0
for (kind, y0_, y1_, color), cs in sorted(groups.items(), key=lambda kv: (order[kv[0][0]], kv[0][1], kv[0][2], kv[0][3])):
    for r in rects(cs):
        n += 1; box(f"{kind}-{n:04d}", *r, y0_, y1_, color)

# 7. guard-office door, practice target, spawn ------------------------------------------
room_of = lambda key, h: room_at(cx(key[0]), cz(key[1]), h)
portal = []
for key, hs in levels.items():
    for h in hs:
        if h > 3.0 or room_of(key, h) != "020": continue
        for dI, dK in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            n = (key[0] + dI, key[1] + dK)
            for o in levels.get(n, []):
                if abs(o - h) <= 0.45 and room_of(n, o) in ("010", "410"):
                    portal.append((key, n, hq_of(key, h)))
assert portal, "no guard-office doorway found"
across_x = all(a[0] != b[0] for a, b, _ in portal)
ks = [a[1] for a, _, _ in portal] if across_x else [a[0] for a, _, _ in portal]
hdoor = max(h for _, _, h in portal)
if across_x:
    bx = max(max(a[0], b[0]) for a, b, _ in portal) * C * V + x0
    zlo, zhi = z0 + min(ks) * C * V, z0 + (max(ks) + 1) * C * V
    dpos = {"x": round(bx, 3), "y": round(hdoor + 1.1, 3), "z": round((zlo + zhi) / 2, 3)}
    dsize = {"x": 0.18, "y": 2.2, "z": round(zhi - zlo, 3)}
else:
    bz = max(max(a[1], b[1]) for a, b, _ in portal) * C * V + z0
    xlo, xhi = x0 + min(ks) * C * V, x0 + (max(ks) + 1) * C * V
    dpos = {"x": round((xlo + xhi) / 2, 3), "y": round(hdoor + 1.1, 3), "z": round(bz, 3)}
    dsize = {"x": round(xhi - xlo, 3), "y": 2.2, "z": 0.18}
render.append({"id": "door-guard-office", "kind": "box", "position": dpos, "yawRad": 0, "size": dsize, "color": "#396d67"})
colliders.append({"id": "door-guard-office", "center": dpos, "size": dsize, "yawRad": 0})
hpos = dict(dpos, y=round((hdoor + 2.3 + WALL_TOP_1F) / 2, 3)); hsize = dict(dsize, y=round(WALL_TOP_1F - hdoor - 2.3, 3))
box_hdr = {"id": "door-guard-office-header", "kind": "box", "position": hpos, "yawRad": 0, "size": hsize, "color": "#8a9aa0"}
render.append(box_hdr); colliders.append({"id": box_hdr["id"], "center": hpos, "size": hsize, "yawRad": 0})

south = max((k for k, hs in levels.items() for h in hs if room_of(k, h) == "010" and abs(cx(k[0])) < 0.4), key=lambda k: k[1])
th = hq_of(south, levels[south][0])
# sits 5 mm proud of the wall cell so its back face never coincides with the wall face
tpos = {"x": round(cx(south[0]), 3), "y": round(th + 1.44, 3), "z": round(z0 + (south[1] + 1) * C * V - 0.075, 3)}
tsize = {"x": 0.65, "y": 0.75, "z": 0.14}
render.append({"id": "target-practice-face", "kind": "box", "position": tpos, "yawRad": 0, "size": tsize, "color": "#ff955d"})
colliders.append({"id": "target-practice-face", "center": tpos, "size": tsize, "yawRad": 0})

SPAWN_NEAR = (0.0, 43.6)   # middle of the 2F south gallery, facing north over the atrium
sk = min(((k, h) for k, hs in levels.items() for h in hs if h > 7.0),
         key=lambda kh: (cx(kh[0][0]) - SPAWN_NEAR[0]) ** 2 + (cz(kh[0][1]) - SPAWN_NEAR[1]) ** 2)
spawn = {"position": {"x": round(cx(sk[0][0]), 3), "y": round(hq_of(*sk) + 0.025, 3), "z": round(cz(sk[0][1]), 3)}, "yawRad": 0}

level = {
    "id": "rhodes-1f", "version": 1,
    "source": "RE9 st30 mcol (_t+_e) voxelised at 0.1 m; rooms from gui/userdata/map/guimaparea_m030 (1F 410/010/020/390, 2F 110). Generated by scripts/re9_level/gen_rhodes_level.py; RE world metres, north = -Z.",
    "spawn": spawn, "render": render, "colliders": colliders,
    "doors": [{"id": "door-guard-office", "colliderId": "door-guard-office", "interactionRangeM": 1.6}],
    "targets": [{"id": "target-practice", "colliderId": "target-practice-face", "interactionRangeM": 30}],
}
json.dump(level, open(OUT, "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))

# 8. reference route: spawn -> stairs -> hall -> guard office -> medication room ----------
def clear(key, h, r=2):
    for dI in range(-r, r + 1):
        for dK in range(-r, r + 1):
            if dI * dI + dK * dK > r * r + 1: continue
            if not near((key[0] + dI, key[1] + dK), h, 0.5): return False
    return True
nodes = {(k, h) for k, hs in levels.items() for h in hs if clear(k, h)}
def goal_pred(kh):
    (k, h) = kh; return room_of(k, h) == "390" and h < 1.6
start = min(nodes, key=lambda kh: abs(cx(kh[0][0]) - spawn["position"]["x"]) + abs(cz(kh[0][1]) - spawn["position"]["z"]) + 10 * abs(kh[1] - 7.3))
prev = {start: None}; qq = collections.deque([start]); goal = None
while qq:
    cur = qq.popleft()
    if goal_pred(cur) and clear(cur[0], cur[1], 3): goal = cur; break
    (I, K), h = cur
    for dI, dK in ((1, 0), (-1, 0), (0, 1), (0, -1), (1, 1), (1, -1), (-1, 1), (-1, -1)):
        for o in levels.get((I + dI, K + dK), []):
            nb = ((I + dI, K + dK), o)
            if nb in nodes and nb not in prev and abs(o - h) <= 0.45:
                prev[nb] = cur; qq.append(nb)
assert goal, "no route to the medication room"
path = []
while goal: path.append(goal); goal = prev[goal]
path.reverse()
pts = [(round(cx(k[0]), 2), round(hq_of(k, h), 2), round(cz(k[1]), 2)) for k, h in path]
way = [pts[0]]
for p in pts[1:]:
    if math.dist((p[0], p[2]), (way[-1][0], way[-1][2])) >= 0.8: way.append(p)
way.append(pts[-1])
json.dump({"level": "rhodes-1f", "note": "BFS over walkable cells with 0.4 m clearance; generated by gen_rhodes_level.py",
           "door": "door-guard-office", "waypoints": [{"x": x, "y": y, "z": z} for x, y, z in way]},
          open(os.path.join(ROOT, "web-3c", "fixtures", "rhodes-route.json"), "w"), indent=1)

stats = {"route_points": len(way), "door": {"position": dpos, "size": dsize}, "target": tpos, "spawn": spawn, "reach_voxels": len(reach), "cells": len(levels), "boxes": len(render),
         "floors": sum(1 for b in render if b["id"].startswith("floor")),
         "walls": sum(1 for b in render if b["id"].startswith("wall")),
         "props": sum(1 for b in render if b["id"].startswith("prop")),
         "ceilings": sum(1 for b in render if b["id"].startswith("ceil"))}
json.dump({"levels": {f"{k[0]},{k[1]}": v for k, v in levels.items()}}, open(os.path.join(PROBE, "levels_cells.json"), "w"))
json.dump({"render": render, "colliders": colliders, "stats": stats}, open(os.path.join(PROBE, "gen_boxes.json"), "w"))
print(json.dumps(stats))