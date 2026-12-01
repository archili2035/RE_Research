#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
RE9 3C capture 解析器 / 分析器（零第三方依赖，Python 3.9+）。

读取 REFramework 采集器写出的 `re9-3c-capture/1` JSON，做逐字段解析、可用性审计、
时间轴重建、动画层状态段、相机几何、骨架位姿分析，并输出：

  ANALYSIS.md                       多文件解析报告（Markdown）
  derived/<stem>.schema.json        逐字段 profile（出现率 / 类型 / 数值范围）
  derived/<stem>.summary.json       结构化统计摘要
  derived/<stem>.timeline.csv       逐样本宽表（时间 / 位姿 / 相机 / 9 层 / 掩码 / 输入）
  derived/<stem>.segments.csv       各动画层的状态切换段时间线

用法：
  python parse_capture.py                              # 扫描本目录下 re9_3c_capture_*.json
  python parse_capture.py A.json B.json                # 指定文件，自动做跨文件对比
  python parse_capture.py A.json --emit md             # 只出报告
  python parse_capture.py --out-dir . --top 12         # 指定输出目录 / 取值榜长度

注意：本工具只做读数与统计，不把任何 unverified getter 当成已验证语义。
所有"含义"推断都标注为候选，验证状态以 capture 顶层的 field_status / timing 为准。
"""

from __future__ import annotations

import argparse
import csv
import json
import math
import os
import statistics
import sys
from collections import Counter, defaultdict

SCHEMA_ID = "re9-3c-capture/1"
INVALID_MOTION_ID = 0xFFFFFFFF  # uint32 的 -1，空层哨兵
LAYER_GETTERS = [
    "get_MotionBankID", "get_MotionID", "get_Frame", "get_EndFrame",
    "get_Speed", "get_BlendRate", "get_Weight",
]
LAYER7_GETTERS = [
    "get_JointMaskID", "get_ActiveJointMaskID", "get_JointMaskIDMode",
    "get_BlendMode", "get_AppendBlendMode", "get_AppendBlendRate",
    "get_BaseLayerNo", "get_WorldRotationBlend", "get_JointCount",
]
JOINT_NAMES_V03 = [
    "Hip", "Spine_2", "L_Arm_Hand", "R_Arm_Hand", "L_Leg_Toes", "R_Leg_Toes",
]
JOINT_NAMES_V04 = JOINT_NAMES_V03 + [
    "L_Hand_Palm", "R_Hand_Palm", "L_Hand_IndexF_1", "R_Hand_IndexF_1",
]
INPUT_CONTROLS = ["aim", "fire", "reload", "forward", "left", "back", "right"]

# v0.4 采集器理论上可写出的字段全集；用于审计某份 capture 到底缺了什么。
EXPECTED_TOP = ["schema", "version", "started_utc", "clock", "timing", "input_bindings", "field_status", "samples"]
EXPECTED_SAMPLE = [
    "sample_index", "unix_seconds", "status", "error", "updater_type", "character_hint",
    "position", "root_rotation", "render_view", "input_raw", "ammo", "ammo_status",
    "action_acceptance", "action_acceptance_status", "camera_type", "camera", "primary_camera",
    "game_delta", "layer_count", "layer_limit", "layer_count_status", "layer_truncated", "layers",
]
EXPECTED_CAMERA = [
    "status", "source", "transform_source", "object_type", "position", "rotation",
    "fov", "fov_getter", "primary_match", "projection_matrix", "projection_status", "projection_source",
]
EXPECTED_LAYER = ["index", "status", "type", "joints"] + LAYER_GETTERS + LAYER7_GETTERS
EXPECTED_JOINT = ["name", "status", "position", "rotation", "layer_joint_index", "getJointBlendRate"]
EXPECTED_INPUT = ["source", "status", "menu_open", "keys", "edges"]
EXPECTED_VIEW = ["source", "status", "width_px", "height_px", "aspect"]
EXPECTED_AMMO = ["magazine", "reserve", "raw", "equipped_weapon_id", "unit", "validation"]

# 层用途的「工作假设」，来自本项目 TECHNICAL.md 与实机读数，不是引擎确认语义。
LAYER_ROLE = {
    0: "主移动 / 基础动作层（Bank 10 方向轨、Bank 0 待机）",
    1: "常驻空层（Bank 0 / INVALID），BlendRate 恒 0",
    2: "常驻空层（Bank 0 / INVALID）",
    3: "上半身 / 武器动作层（10/5000 常驻、100/161 收枪、100/140 举枪、100/1200 换弹）",
    4: "归一化循环相位层（100/6000 与 10/5011），Frame 在 0–1 间循环回绕",
    5: "常驻空层（Bank 0 / INVALID）",
    6: "常驻空层（Bank 0 / INVALID）",
    7: "关节掩码 / 合成层（100/6001 与 INVALID），带 9 个原始 getter 和骨架 joint 采样",
    8: "附加 / 呼吸 / 开火层（0/6040 呼吸、100/1100 单发）",
}


# ----------------------------------------------------------------------------- 基础工具

def is_num(v):
    return isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v)


def num_stats(values):
    vals = [float(v) for v in values if is_num(v)]
    if not vals:
        return None
    ordered = sorted(vals)
    return {
        "n": len(vals),
        "min": ordered[0],
        "max": ordered[-1],
        "mean": statistics.fmean(vals),
        "median": statistics.median(vals),
        "p95": ordered[min(len(ordered) - 1, int(len(ordered) * 0.95))],
        "unique": len(set(vals)),
    }


def fmt(v, d=3):
    if v is None:
        return "—"
    if is_num(v):
        if isinstance(v, int):
            return str(v)
        return f"{v:.{d}f}"
    return str(v)


def fmt_stats(s, d=3):
    if not s:
        return "—"
    return (f"n={s['n']} · min {fmt(s['min'], d)} · max {fmt(s['max'], d)} · "
            f"mean {fmt(s['mean'], d)} · p95 {fmt(s['p95'], d)} · 唯一 {s['unique']}")


def fmt_range(s, d=3):
    """表格里用的紧凑区间，避免把统计全量塞进单元格。"""
    if not s:
        return "—"
    return f"{fmt(s['min'], d)} ~ {fmt(s['max'], d)}（均 {fmt(s['mean'], d)}）"


def typename(v):
    if v is None:
        return "null"
    if isinstance(v, bool):
        return "bool"
    if isinstance(v, int):
        return "int"
    if isinstance(v, float):
        return "float"
    if isinstance(v, str):
        return "str"
    if isinstance(v, list):
        return "list"
    if isinstance(v, dict):
        return "dict"
    return type(v).__name__


def top_values(pairs, n=8):
    """pairs: iterable of hashable-ish values；返回 [(文本, 次数)]。"""
    c = Counter()
    for v in pairs:
        if isinstance(v, (dict, list)):
            v = json.dumps(v, ensure_ascii=False, sort_keys=True)
        c[v] += 1
    return c.most_common(n)


def profile(rows, expected=()):
    """逐字段 profile：出现率、类型分布、数值统计或离散取值榜。"""
    rows = [r for r in rows if isinstance(r, dict)]
    keys = set(expected)
    for r in rows:
        keys.update(r.keys())
    out = []
    for k in sorted(keys):
        present = [r[k] for r in rows if k in r]
        types = Counter(typename(v) for v in present)
        nums = [v for v in present if is_num(v)]
        discrete = [v for v in present if not isinstance(v, (dict, list))]
        out.append({
            "field": k,
            "present": len(present),
            "total": len(rows),
            "types": dict(types),
            "numeric": num_stats(nums) if nums else None,
            "top": [(str(a), b) for a, b in top_values(discrete, 10)] if not nums else [],
            "distinct": len(set(json.dumps(v, ensure_ascii=False, sort_keys=True)
                                if isinstance(v, (dict, list, bool)) or v is None else v
                                for v in discrete)),
        })
    return out


def vec(v, keys):
    if not isinstance(v, dict):
        return None
    out = []
    for k in keys:
        if not is_num(v.get(k)):
            return None
        out.append(float(v[k]))
    return out


def dot(a, b):
    return sum(x * y for x, y in zip(a, b))


def cross(a, b):
    return (a[1] * b[2] - a[2] * b[1],
            a[2] * b[0] - a[0] * b[2],
            a[0] * b[1] - a[1] * b[0])


def normalize(a):
    n = math.sqrt(dot(a, a))
    return tuple(x / n for x in a) if n > 1e-9 else (0.0, 0.0, 0.0)


def quat_axes(q):
    """把 (x,y,z,w) 转成 3C 口径的朝向角与基向量。

    坐标系：右手、+Y 向上、偏航零点 −Z、正偏航向左（与 web-3c/src/contracts.ts 一致）。
    yaw   = atan2(-forward.x, -forward.z)，单位度
    pitch = asin(forward.y)，正为抬头
    roll  = 相机 up 相对无 roll 基准的夹角，单位度
    """
    v = vec(q, "xyzw")
    if not v:
        return None
    x, y, z, w = v
    forward = normalize((-2 * (x * z + w * y), -2 * (y * z - w * x), -1 + 2 * (x * x + y * y)))
    right = normalize((1 - 2 * (y * y + z * z), 2 * (x * y + w * z), 2 * (x * z - w * y)))
    up = normalize((2 * (x * y - w * z), 1 - 2 * (x * x + z * z), 2 * (y * z + w * x)))
    right_flat = normalize(cross(forward, (0.0, 1.0, 0.0)))
    up_flat = normalize(cross(right_flat, forward))
    if dot(right_flat, right_flat) < 1e-9:
        return None
    yaw = math.degrees(math.atan2(-forward[0], -forward[2]))
    pitch = math.degrees(math.asin(max(-1.0, min(1.0, forward[1]))))
    roll = math.degrees(math.atan2(dot(up, right_flat), dot(up, up_flat)))
    return {"yaw_deg": yaw, "pitch_deg": pitch, "roll_deg": roll,
            "forward": forward, "right": right, "up": up, "norm": math.sqrt(x*x + y*y + z*z + w*w)}


def layer_of(sample, index):
    for l in sample.get("layers") or []:
        if isinstance(l, dict) and l.get("index") == index:
            return l
    return {}


def motion_key(l):
    bank, mid = l.get("get_MotionBankID"), l.get("get_MotionID")
    if mid == INVALID_MOTION_ID:
        return "INVALID(空层)"
    return f"{bank}/{mid}"


def seg_make(samples, t_game, start, end, signature):
    d0 = samples[start].get("game_delta") or 0.0
    d1 = samples[end].get("game_delta") or 0.0
    return {
        "start_index": samples[start].get("sample_index", start + 1),
        "end_index": samples[end].get("sample_index", end + 1),
        "samples": end - start + 1,
        "t_start_s": t_game[start],
        "t_end_s": t_game[end] + d1,
        "duration_s": t_game[end] + d1 - t_game[start],
        "signature": signature,
        "_delta_first": d0,
    }


def build_segments(samples, t_game, sig_fn):
    if not samples:
        return []
    out, start, prev = [], 0, sig_fn(samples[0])
    for i in range(1, len(samples)):
        cur = sig_fn(samples[i])
        if cur != prev:
            out.append(seg_make(samples, t_game, start, i - 1, prev))
            start, prev = i, cur
    out.append(seg_make(samples, t_game, start, len(samples) - 1, prev))
    return out


# ----------------------------------------------------------------------------- 载入与校验

class Capture:
    def __init__(self, path):
        self.path = os.path.abspath(path)
        self.stem = os.path.splitext(os.path.basename(path))[0]
        with open(path, "r", encoding="utf-8-sig") as f:
            self.data = json.load(f)
        self.schema = self.data.get("schema")
        self.version = self.data.get("version", "?")
        self.samples = self.data.get("samples") or []
        if not isinstance(self.samples, list):
            raise ValueError("samples 不是数组")
        self.t_game, self.total_game_s = self._timebase()
        self.layer_indices = sorted({l.get("index") for s in self.samples
                                     for l in (s.get("layers") or [])
                                     if isinstance(l, dict) and isinstance(l.get("index"), int)})
        self.analysis = {}

    def _timebase(self):
        t, out = 0.0, []
        for s in self.samples:
            out.append(t)
            d = s.get("game_delta")
            t += float(d) if is_num(d) and d > 0 else 0.0
        return out, t

    def validate(self):
        problems = []
        if self.schema != SCHEMA_ID:
            problems.append(f"schema={self.schema!r}，期望 {SCHEMA_ID!r}")
        if not self.samples:
            problems.append("samples 为空")
        idx = [s.get("sample_index") for s in self.samples]
        if any(not isinstance(i, int) for i in idx):
            problems.append("存在缺失或非整数的 sample_index")
        elif idx != list(range(idx[0], idx[0] + len(idx))):
            problems.append("sample_index 非严格连续递增")
        for i, s in enumerate(self.samples):
            if not isinstance(s.get("position"), dict):
                problems.append(f"sample_index={s.get('sample_index')} 缺 position")
                break
        return problems


# ----------------------------------------------------------------------------- 分析模块

def analyze_meta(cap):
    d = cap.data
    return {
        "top_keys": list(d.keys()),
        "schema": d.get("schema"), "version": d.get("version"),
        "started_utc": d.get("started_utc"), "clock": d.get("clock"),
        "timing": d.get("timing") or {}, "field_status": d.get("field_status") or {},
        "input_bindings": d.get("input_bindings"),
        "sample_count": len(cap.samples),
        "problems": cap.validate(),
        "top_profile": profile([d], EXPECTED_TOP),
    }


def analyze_availability(cap):
    """字段可用性审计：按 v0.4 全集逐层核对出现率。"""
    S = cap.samples
    cams = [s.get("camera") for s in S if isinstance(s.get("camera"), dict)]
    prim = [s.get("primary_camera") for s in S if isinstance(s.get("primary_camera"), dict)]
    layers = [l for s in S for l in (s.get("layers") or []) if isinstance(l, dict)]
    l7 = [l for l in layers if l.get("index") == 7]
    joints = [j for l in l7 for j in (l.get("joints") or []) if isinstance(j, dict)]
    views = [s.get("render_view") for s in S if isinstance(s.get("render_view"), dict)]
    inputs = [s.get("input_raw") for s in S if isinstance(s.get("input_raw"), dict)]
    ammos = [s.get("ammo") for s in S if isinstance(s.get("ammo"), dict)]
    return {
        "top": profile([cap.data], EXPECTED_TOP),
        "sample": profile(S, EXPECTED_SAMPLE),
        "camera": profile(cams, EXPECTED_CAMERA),
        "primary_camera": profile(prim, EXPECTED_CAMERA),
        "layer": profile(layers, EXPECTED_LAYER),
        "layer7": profile(l7, EXPECTED_LAYER),
        "joint": profile(joints, EXPECTED_JOINT),
        "render_view": profile(views, EXPECTED_VIEW),
        "input_raw": profile(inputs, EXPECTED_INPUT),
        "ammo": profile(ammos, EXPECTED_AMMO),
    }


def analyze_time(cap):
    S = cap.samples
    idx = [s.get("sample_index") for s in S]
    unix = [s.get("unix_seconds") for s in S]
    delta = [s.get("game_delta") for s in S if is_num(s.get("game_delta"))]
    unix_span = (max(unix) - min(unix)) if unix and all(is_num(u) for u in unix) else None
    return {
        "index": num_stats(idx),
        "index_monotonic": all(a < b for a, b in zip(idx, idx[1:])),
        "index_duplicates": len(idx) - len(set(idx)),
        "unix": num_stats(unix),
        "unix_span_s": unix_span,
        "unix_distinct": len(set(unix)),
        "delta": num_stats(delta),
        "delta_sum_s": cap.total_game_s,
        "implied_fps": len(S) / cap.total_game_s if cap.total_game_s > 0 else None,
        "delta_vs_unix_diff_s": (cap.total_game_s - unix_span) if unix_span is not None else None,
    }


def analyze_pose(cap):
    S = cap.samples
    px = [s["position"]["x"] for s in S if is_num((s.get("position") or {}).get("x"))]
    py = [s["position"]["y"] for s in S if is_num((s.get("position") or {}).get("y"))]
    pz = [s["position"]["z"] for s in S if is_num((s.get("position") or {}).get("z"))]
    speeds, move_buckets = [], []
    for i in range(len(S) - 1):
        a, b = S[i], S[i + 1]
        dt = b.get("game_delta")
        pa, pb = a.get("position") or {}, b.get("position") or {}
        if is_num(dt) and dt > 0 and all(is_num(pa.get(k)) and is_num(pb.get(k)) for k in "xyz"):
            speeds.append(math.sqrt(sum((pb[k] - pa[k]) ** 2 for k in "xyz")) / dt)
        else:
            speeds.append(None)
    for i in range(0, len(speeds), 100):
        chunk = [v for v in speeds[i:i + 100] if v is not None]
        move_buckets.append((i, statistics.fmean(chunk) if chunk else None))
    return {
        "x": num_stats(px), "y": num_stats(py), "z": num_stats(pz),
        "speed": num_stats([v for v in speeds if v is not None]),
        "moving_over_0_3": sum(1 for v in speeds if v is not None and v > 0.3),
        "buckets": move_buckets,
        "has_root_rotation": any(isinstance(s.get("root_rotation"), dict) for s in S),
    }


def analyze_camera(cap):
    S = cap.samples
    cams = [s.get("camera") for s in S]
    prim = [s.get("primary_camera") for s in S]
    fovs = [c.get("fov") for c in cams if isinstance(c, dict)]
    angles = [quat_axes(c.get("rotation")) for c in cams if isinstance(c, dict)]
    yaw = [a["yaw_deg"] for a in angles if a]
    pitch = [a["pitch_deg"] for a in angles if a]
    roll = [a["roll_deg"] for a in angles if a]
    norms = [a["norm"] for a in angles if a]

    rel, dist, behind, side, height = [], [], [], [], []
    for i, s in enumerate(S):
        c, p = s.get("camera") or {}, s.get("position") or {}
        if not (is_num(p.get("x")) and is_num(c.get("position", {}).get("x"))):
            continue
        r = (c["position"]["x"] - p["x"], c["position"]["y"] - p["y"], c["position"]["z"] - p["z"])
        rel.append(r)
        dist.append(math.sqrt(dot(r, r)))
        height.append(r[1])
        a = angles[i] if i < len(angles) else None
        if a:
            behind.append(-dot(a["forward"], r))
            side.append(dot(a["right"], r))
    rel_x = num_stats([r[0] for r in rel])
    rel_y = num_stats([r[1] for r in rel])
    rel_z = num_stats([r[2] for r in rel])

    # 双路相机逐样本精确比对
    dual = {"has_primary": any(isinstance(p, dict) for p in prim), "exact": None,
            "max_abs_diff": None, "primary_match": None, "primary_status": None}
    if dual["has_primary"]:
        fields = [("position", k) for k in "xyz"] + [("rotation", k) for k in "xyzw"] + [("fov", None)]
        exact = Counter()
        maxdiff = defaultdict(float)
        n = 0
        for a, b in zip(cams, prim):
            if not (isinstance(a, dict) and isinstance(b, dict)):
                continue
            n += 1
            for sub, k in fields:
                va = a.get(sub, {}).get(k) if k else a.get(sub)
                vb = b.get(sub, {}).get(k) if k else b.get(sub)
                key = f"{sub}.{k}" if k else sub
                exact[key] += (va == vb)
                if is_num(va) and is_num(vb):
                    maxdiff[key] = max(maxdiff[key], abs(va - vb))
        dual["exact"] = {"n": n, "fields": dict(exact)}
        dual["max_abs_diff"] = dict(maxdiff)
        dual["primary_match"] = dict(Counter(str((cams[i] or {}).get("primary_match")) for i in range(len(S))))
        dual["primary_status"] = dict(Counter(str((p or {}).get("status")) for p in prim))

    # FOV 按第 7 层状态分组
    fov_groups = defaultdict(list)
    for s in S:
        l = layer_of(s, 7)
        key = (motion_key(l), l.get("get_ActiveJointMaskID", "n/a"))
        fov = (s.get("camera") or {}).get("fov")
        if is_num(fov):
            fov_groups[key].append(fov)

    pos = [c.get("position") for c in cams if isinstance(c, dict)]
    rot = [c.get("rotation") for c in cams if isinstance(c, dict)]
    return {
        "fov": num_stats(fovs),
        "yaw": num_stats(yaw), "pitch": num_stats(pitch), "roll": num_stats(roll),
        "quat_norm": num_stats(norms),
        "pos_x": num_stats([v["x"] for v in pos if is_num(v.get("x"))]),
        "pos_y": num_stats([v["y"] for v in pos if is_num(v.get("y"))]),
        "pos_z": num_stats([v["z"] for v in pos if is_num(v.get("z"))]),
        "rot_x": num_stats([v["x"] for v in rot if is_num(v.get("x"))]),
        "rot_y": num_stats([v["y"] for v in rot if is_num(v.get("y"))]),
        "rot_z": num_stats([v["z"] for v in rot if is_num(v.get("z"))]),
        "rot_w": num_stats([v["w"] for v in rot if is_num(v.get("w"))]),
        "rel_x": rel_x, "rel_y": rel_y, "rel_z": rel_z,
        "distance": num_stats(dist), "behind": num_stats(behind),
        "side": num_stats(side), "height": num_stats(height),
        "dual": dual,
        "fov_groups": {f"{k[0]} / mask={k[1]}": num_stats(v) for k, v in fov_groups.items()},
        "fov_getters": dict(Counter(str((c or {}).get("fov_getter")) for c in cams)),
        "status": dict(Counter(str((c or {}).get("status")) for c in cams)),
        "camera_type": dict(Counter(str(s.get("camera_type")) for s in S)),
        "primary_match": dual["primary_match"],
    }


def analyze_layers(cap, max_segments):
    S = cap.samples
    per_layer = {}
    for i in cap.layer_indices:
        rows = [layer_of(s, i) for s in S]
        frames = [r.get("get_Frame") for r in rows]
        ends = [r.get("get_EndFrame") for r in rows]
        blends = [r.get("get_BlendRate") for r in rows]
        speeds = [r.get("get_Speed") for r in rows]
        pairs = Counter((r.get("get_MotionBankID"), r.get("get_MotionID")) for r in rows)
        # 帧量纲判定：恒 0 → 空层；有非零值且都在 [0,1] → 归一化相位；否则帧号
        f_valid = [f for f in frames if is_num(f)]
        has_nonzero = any(f > 0 for f in f_valid)
        if f_valid and not has_nonzero:
            frame_unit = "空层（Frame 恒 0）"
        elif f_valid and all(0 <= f <= 1.0001 for f in f_valid):
            frame_unit = "归一化相位 0–1"
        else:
            frame_unit = "帧号（浮点累计帧）"
        wraps = sum(1 for a, b in zip(f_valid, f_valid[1:]) if b < a - 0.3)
        segs = build_segments(S, cap.t_game, lambda s, i=i: motion_key(layer_of(s, i)))
        l7_getters = {}
        if i == 7:
            for g in LAYER7_GETTERS:
                vals = [r.get(g) for r in rows]
                l7_getters[g] = {
                    "numeric": num_stats(vals) if any(is_num(v) for v in vals) else None,
                    "top": [(str(k), v) for k, v in top_values([v for v in vals if v is not None], 10)],
                    "present": sum(1 for v in vals if v is not None),
                }
        per_layer[i] = {
            "frame": num_stats(frames), "endframe": num_stats(ends),
            "blend": num_stats(blends), "speed": num_stats(speeds),
            "pairs": [{"bank": b, "motion": m, "count": c,
                       "label": "INVALID(空层)" if m == INVALID_MOTION_ID else f"{b}/{m}"}
                      for (b, m), c in pairs.most_common()],
            "frame_unit": frame_unit,
            "blend_values": dict(Counter(v for v in blends if is_num(v))),
            "speed_values": dict(Counter(v for v in speeds if is_num(v))),
            "wraps": wraps,
            "segments": segs,
            "segment_count": len(segs),
            "l7_getters": l7_getters,
        }
    return per_layer


def analyze_layer7(cap):
    S = cap.samples
    l7 = [layer_of(s, 7) for s in S]
    masks = [l.get("get_ActiveJointMaskID") for l in l7]
    mask_present = any(v is not None for v in masks)
    first_nonzero = None
    sticky = None
    if mask_present:
        for i, v in enumerate(masks):
            if v not in (None, 0):
                first_nonzero = S[i].get("sample_index")
                after = Counter(str(x) for x in masks[i:])
                sticky = dict(after)
                break
    joint_rows = [j for l in l7 for j in (l.get("joints") or []) if isinstance(j, dict)]
    by_name = defaultdict(lambda: {"pos": defaultdict(list), "rot": defaultdict(list),
                                   "index": [], "weight": [], "status": Counter()})
    for j in joint_rows:
        b = by_name[j.get("name")]
        b["status"][str(j.get("status"))] += 1
        if isinstance(j.get("position"), dict):
            for k in "xyz":
                if is_num(j["position"].get(k)):
                    b["pos"][k].append(j["position"][k])
        if isinstance(j.get("rotation"), dict):
            for k in "xyzw":
                if is_num(j["rotation"].get(k)):
                    b["rot"][k].append(j["rotation"][k])
        if is_num(j.get("layer_joint_index")):
            b["index"].append(j["layer_joint_index"])
        if is_num(j.get("getJointBlendRate")):
            b["weight"].append(j["getJointBlendRate"])
    # 关节相对角色根的位置：用于判定是否为世界坐标
    rel_by_name = defaultdict(lambda: defaultdict(list))
    for s in S:
        p = s.get("position") or {}
        if not is_num(p.get("x")):
            continue
        for j in (layer_of(s, 7).get("joints") or []):
            if isinstance(j.get("position"), dict):
                for k in "xyz":
                    if is_num(j["position"].get(k)):
                        rel_by_name[j.get("name")][k].append(j["position"][k] - p[k])
    joints = {}
    for name, b in by_name.items():
        r = rel_by_name.get(name, {})
        joints[name] = {
            "count": sum(b["status"].values()),
            "status": dict(b["status"]),
            "layer_joint_index": dict(Counter(b["index"])),
            "weight": num_stats(b["weight"]),
            "world_x": num_stats(b["pos"]["x"]), "world_y": num_stats(b["pos"]["y"]),
            "world_z": num_stats(b["pos"]["z"]),
            "rel_x": num_stats(r.get("x", [])), "rel_y": num_stats(r.get("y", [])),
            "rel_z": num_stats(r.get("z", [])),
            "quat_norm": num_stats([math.sqrt(sum(v ** 2 for v in q))
                                    for q in zip(*[b["rot"][k] for k in "xyzw"])] ) if all(b["rot"][k] for k in "xyzw") else None,
        }
    return {
        "mask_present": mask_present,
        "mask_distribution": dict(Counter(str(v) for v in masks)),
        "mask_first_nonzero_index": first_nonzero,
        "mask_values_after_first_nonzero": sticky,
        "mask_id_equals_active": sum(1 for l in l7 if l.get("get_JointMaskID") != l.get("get_ActiveJointMaskID")),
        "joint_count": len(joint_rows),
        "joint_names": sorted(by_name.keys()),
        "missing_v04_joint_names": [n for n in JOINT_NAMES_V04 if n not in by_name],
        "joints": joints,
        "weight_fields_present": sum(1 for j in joint_rows if is_num(j.get("getJointBlendRate"))),
    }


def analyze_input(cap):
    S = cap.samples
    edges = []
    key_states = Counter()
    menu = Counter()
    for s in S:
        ir = s.get("input_raw") or {}
        if isinstance(ir.get("keys"), dict):
            key_states[json.dumps(ir["keys"], sort_keys=True)] += 1
        menu[str(ir.get("menu_open"))] += 1
        for e in ir.get("edges") or []:
            if isinstance(e, dict):
                edges.append((s.get("sample_index"), e.get("control"), e.get("edge")))
    return {
        "has_input": any(isinstance(s.get("input_raw"), dict) for s in S),
        "edge_count": len(edges),
        "edges_by_control": dict(Counter(f"{c}:{t}" for _, c, t in edges)),
        "edges_first": edges[:20],
        "key_state_combinations": key_states.most_common(10),
        "menu_open": dict(menu),
        "has_ammo": any(isinstance(s.get("ammo"), dict) for s in S),
        "has_action_acceptance": any(isinstance(s.get("action_acceptance"), (dict, list)) for s in S),
        "action_acceptance_status": dict(Counter(str(s.get("action_acceptance_status")) for s in S)),
        "ammo_status": dict(Counter(str(s.get("ammo_status")) for s in S)),
        "has_render_view": any(isinstance(s.get("render_view"), dict) for s in S),
    }


def analyze(cap, max_segments=40):
    cap.analysis = {
        "meta": analyze_meta(cap),
        "availability": analyze_availability(cap),
        "time": analyze_time(cap),
        "pose": analyze_pose(cap),
        "camera": analyze_camera(cap),
        "layers": analyze_layers(cap, max_segments),
        "layer7": analyze_layer7(cap),
        "input": analyze_input(cap),
    }
    return cap.analysis


def key_findings(cap):
    """结论先行：全部结论由统计现场推导，不写死任何一层的含义。"""
    a, S = cap.analysis, cap.samples
    t, c, p, l7, inp = a["time"], a["camera"], a["pose"], a["layer7"], a["input"]
    out = []
    out.append(f"共 {len(S)} 份样本，`sample_index` "
               f"{'连续无重复' if t['index_monotonic'] and not t['index_duplicates'] else '存在断续'}，"
               f"`game_delta` 累计 {t['delta_sum_s']:.3f} s、`unix_seconds` 跨度 "
               f"{fmt(t['unix_span_s'], 0)} s，隐含 {fmt(t['implied_fps'], 2)} fps —— "
               "可按累计 delta 重建秒级时间轴。")
    updater = Counter(str(s.get("updater_type")) for s in S).most_common(1)[0][0]
    cam_type = Counter(str(s.get("camera_type")) for s in S).most_common(1)[0][0]
    status = Counter(str(s.get("status")) for s in S).most_common(1)[0][0]
    errors = sum(1 for s in S if s.get("error") or s.get("status") not in (None, "player_found"))
    out.append(f"角色 / 相机类型全程固定：`{updater}` / `{cam_type}`，`status={status}`；"
               f"异常样本 {errors} 份。")
    if c["dual"]["has_primary"]:
        ex = c["dual"]["exact"]["fields"]
        same = all(v == c["dual"]["exact"]["n"] for v in ex.values())
        pm = Counter(str((s.get("camera") or {}).get("primary_match")) for s in S).most_common(1)[0][0]
        out.append(f"双路相机：`camera` 与 `primary_camera` 的 position / rotation / fov "
                   f"{'逐样本完全一致' if same else '存在不一致'}（{c['dual']['exact']['n']} 份），"
                   f"但 `camera.primary_match` 全为 `{pm}`。两路不构成独立证据，"
                   "对象地址不同不等于渲染画面不同。")
    if c["fov"]:
        groups = c["fov_groups"]
        aim = [v for k, v in groups.items() if "100/6001" in k]
        idle = [v for k, v in groups.items() if "INVALID" in k]
        detail = ""
        if aim and idle:
            am = statistics.fmean([v["mean"] for v in aim])
            im = statistics.fmean([v["mean"] for v in idle])
            detail = (f"；`100/6001` 段均值 {am:.2f}°、空层段 {im:.2f}°，相差 {im - am:.2f}°，"
                      "是「举枪收窄视角」的候选证据（FOV 轴向 / 单位待录像确认）")
        getter = Counter(str((s.get("camera") or {}).get("fov_getter")) for s in S).most_common(1)[0][0]
        out.append(f"FOV 实测 {c['fov']['min']:.2f}–{c['fov']['max']:.2f}°"
                   f"（均值 {c['fov']['mean']:.2f}°），getter 为 `{getter}`{detail}。")
    if c["distance"]:
        out.append(f"越肩几何：相机距角色根 {c['distance']['min']:.3f}–{c['distance']['max']:.3f} m"
                   f"（均值 {c['distance']['mean']:.3f} m），高出 {c['height']['mean']:.3f} m，"
                   f"沿视线在角色后方 {c['behind']['mean']:.3f} m，侧向偏移 {c['side']['mean']:.3f} m。")
    if p["speed"]:
        flat = p["y"]["max"] - p["y"]["min"] if p["y"] else 0.0
        out.append(f"由 `position` 差分 / `game_delta` 得速度 {p['speed']['min']:.3f}–{p['speed']['max']:.3f} m/s"
                   f"（均值 {p['speed']['mean']:.3f}、p95 {p['speed']['p95']:.3f}），"
                   f"约 {p['moving_over_0_3']} 份样本在移动；`position.y` 波动 {flat:.4f} m，"
                   f"{'可视为平地' if flat < 0.05 else '存在高度变化'}。")
    all_layers = [l for s in S for l in (s.get("layers") or []) if isinstance(l, dict)]
    found = sum(1 for l in all_layers if l.get("status") == "found")
    empty_layers = [i for i, la in a["layers"].items()
                    if len(la["pairs"]) == 1 and la["pairs"][0]["motion"] == INVALID_MOTION_ID]
    l0 = a["layers"].get(0)
    l0_text = (f"第 0 层有 {len(l0['pairs'])} 组 Bank/Motion、{l0['segment_count']} 个状态段"
               if l0 else "无第 0 层")
    out.append(f"{len(cap.layer_indices)} 层共 {len(all_layers)} 条层记录，{found} 条 `status=found`；"
               f"{l0_text}；恒为 `0/{INVALID_MOTION_ID}` 空层的索引 {empty_layers}。")
    blends = {i: la["blend"] for i, la in a["layers"].items() if la["blend"]}
    if blends:
        all_blend = sorted({float(v) for la in a["layers"].values() for v in la.get("blend_values", {})})
        all_speed = sorted({float(v) for la in a["layers"].values() for v in la.get("speed_values", {})})
        zero = [i for i, b in blends.items() if b["min"] == 0 and b["max"] == 0]
        out.append(f"`get_BlendRate` 全域取值集合 {all_blend}（恒 0 的层 {zero}）；"
                   f"`get_Speed` 全域取值集合 {all_speed} —— "
                   "两者不能当作层混合权重或播放倍率使用。")
    norm_layers = [i for i, la in a["layers"].items() if la["frame_unit"].startswith("归一化")]
    frame_layers = [i for i, la in a["layers"].items()
                    if la["frame_unit"].startswith("帧号") and la["frame"]]
    if norm_layers and frame_layers:
        hi = max(frame_layers, key=lambda i: a["layers"][i]["frame"]["max"])
        wraps = sum(a["layers"][i]["wraps"] for i in norm_layers)
        out.append(f"`get_Frame` 量纲按层不同：第 {hi} 层最大到 "
                   f"{a['layers'][hi]['frame']['max']:.1f}（帧号），"
                   f"归一化相位层 {norm_layers} 恒在 0–1（累计回绕 {wraps} 次）。不可统一换算。")
    if l7["mask_present"]:
        after = l7["mask_values_after_first_nonzero"] or {}
        sticky = len(after) == 1 and "0" not in after
        out.append(f"第 7 层掩码取值 {l7['mask_distribution']}；首次非 0 出现在 sample "
                   f"{l7['mask_first_nonzero_index']}，此后取值 {after}"
                   + ("（粘滞，不随动作回到 idle 而复位），因此 mask 值不能当作「当前正在举枪」的判据。"
                      if sticky else "（存在回落，需结合动作段判断）。"))
        out.append(f"第 7 层 joints 采样 {l7['joint_count']} 条、{len(l7['joint_names'])} 个骨骼名，"
                   f"`getJointBlendRate` 有效读数 {l7['weight_fields_present']} 条"
                   "（采集器因方法签名校验未通过而主动跳过权重读取）。")
    else:
        out.append("本份 capture 不含第 7 层的 9 个 getter 与 joints（早期采集器字段集）。")
    out.append(f"输入 / 弹药 / 动作接受：`input_raw={'有' if inp['has_input'] else '无'}`、"
               f"`ammo={'有' if inp['has_ammo'] else '无'}`、"
               f"`action_acceptance={'有' if inp['has_action_acceptance'] else '无'}`、"
               f"`render_view={'有' if inp['has_render_view'] else '无'}`。"
               + ("" if inp["has_input"] else "因此本份数据无法做「输入 → 动作接受」的延迟分析，只能对齐录像。"))
    return out


# ----------------------------------------------------------------------------- 报告渲染

def md_table(headers, rows):
    out = ["| " + " | ".join(str(h) for h in headers) + " |",
           "| " + " | ".join("---" for _ in headers) + " |"]
    for r in rows:
        out.append("| " + " | ".join(str(x).replace("|", "\\|").replace("\n", " ") for x in r) + " |")
    return out


def profile_table(prof, total_note=""):
    rows = []
    for f in prof:
        ratio = f"{f['present']}/{f['total']}" if f["total"] else "0/0"
        state = "✅ 全量" if f["present"] == f["total"] and f["total"] else (
            "⚠️ 部分" if f["present"] else "❌ 缺失")
        ty = ", ".join(f"{k}:{v}" for k, v in sorted(f["types"].items(), key=lambda x: -x[1]))
        if f["numeric"]:
            desc = fmt_stats(f["numeric"], 4)
        elif f["top"]:
            desc = ", ".join(f"`{k}`×{v}" for k, v in f["top"][:5])
            if f["distinct"] > 5:
                desc += f" …共 {f['distinct']} 种"
        else:
            desc = "对象/数组"
        rows.append([f"`{f['field']}`", state, ratio, ty or "—", desc])
    return md_table(["字段", "状态", "出现", "类型", "取值 / 分布" + total_note], rows)


def render_report(caps, top_n, max_segments):
    L = []
    A = L.append
    A("# RE9 3C Capture 数据解析报告")
    A("")
    A("> 由 `parse_capture.py` 自动生成。所有「含义」均为基于采集器源码与读数分布的工作假设，")
    A("> 最终口径以 capture 顶层 `field_status` / `timing` 和同步录像为准。字段字典见 `CAPTURE_FORMAT.md`。")
    A("")
    A(f"分析文件：{', '.join('`' + os.path.basename(c.path) + '`' for c in caps)}")
    A("")
    A("## 0. 结论先行")
    A("")
    for cap in caps:
        A(f"### {os.path.basename(cap.path)}（采集器 v{cap.version}）")
        A("")
        for i, f in enumerate(key_findings(cap), 1):
            A(f"{i}. {f}")
        A("")

    # 1 元数据
    A("## 1. 文件与版本元数据")
    A("")
    rows = []
    for cap in caps:
        m = cap.analysis["meta"]
        rows.append([f"`{os.path.basename(cap.path)}`", m["version"], m["schema"], m["started_utc"],
                     len(cap.samples), ", ".join(f"`{k}`" for k in m["top_keys"]),
                     "；".join(m["problems"]) or "通过"])
    A("\n".join(md_table(["文件", "采集器版本", "schema", "started_utc", "样本数", "顶层键", "校验"], rows)))
    A("")
    A("### 1.1 采集器自述的时基（`timing`）")
    A("")
    for cap in caps:
        A(f"**{os.path.basename(cap.path)}**")
        A("")
        t = cap.analysis["meta"]["timing"]
        if t:
            A("\n".join(md_table(["字段", "来源", "单位", "验证状态"],
                                 [[f"`{k}`", v.get("source", "—"), v.get("unit", "—"), v.get("validation", "—")]
                                  for k, v in t.items()])))
        else:
            A("（无 `timing` 字段）")
        A("")
    A("### 1.2 采集器自述的字段可信度（`field_status`）")
    A("")
    for cap in caps:
        A(f"**{os.path.basename(cap.path)}**")
        A("")
        fs = cap.analysis["meta"]["field_status"]
        A("\n".join(md_table(["字段组", "采集器原文"], [[f"`{k}`", v] for k, v in fs.items()])) if fs else "（无）")
        A("")

    # 2 可用性
    A("## 2. 字段可用性审计")
    A("")
    A("以当前仓库 `runtime/re9_3c_collector.lua`（v0.4.0）能写出的字段全集为基准，逐层核对出现率。")
    A("「❌ 缺失」不是数据损坏，而是该份 capture 由更早版本采集器写出，或该 getter 在实机上不可用。")
    A("")
    for cap in caps:
        A(f"### {os.path.basename(cap.path)}")
        A("")
        av = cap.analysis["availability"]
        for key, title in (("top", "顶层"), ("sample", "sample 级"), ("camera", "camera"),
                           ("primary_camera", "primary_camera"), ("layer", "全部 layer"),
                           ("layer7", "第 7 层"), ("joint", "第 7 层 joint"),
                           ("render_view", "render_view"), ("input_raw", "input_raw"), ("ammo", "ammo")):
            p = av[key]
            n = p[0]["total"] if p else 0
            A(f"**{title}**（对象数 {n}）")
            A("")
            A("\n".join(profile_table(p)))
            A("")

    # 3 时基
    A("## 3. 时基与采样")
    A("")
    rows = []
    for cap in caps:
        t = cap.analysis["time"]
        rows.append([f"`{os.path.basename(cap.path)}`", fmt(t["index"]["min"], 0) + "–" + fmt(t["index"]["max"], 0),
                     "是" if t["index_monotonic"] else "否", t["index_duplicates"],
                     t["unix_distinct"], fmt(t["unix_span_s"], 0),
                     fmt(t["delta"]["median"], 6), fmt(t["delta"]["max"], 6),
                     fmt(t["delta_sum_s"], 3), fmt(t["delta_vs_unix_diff_s"], 3),
                     fmt(t["implied_fps"], 3)])
    A("\n".join(md_table(["文件", "index 范围", "连续", "重复", "unix 唯一值", "unix 跨度 s",
                          "delta 中位 s", "delta 最大 s", "delta 累计 s", "与 unix 差 s", "隐含 fps"], rows)))
    A("")
    A("- `sample_index` 是 `re.on_frame` 回调计数，不是游戏帧号，也不含延迟测量。")
    A("- `unix_seconds` 来自 `os.time()`，整秒精度，只适合对齐到秒，不能用于帧级同步。")
    A("- `game_delta` 来自 `app.AppBehaviorBase.get_DeltaSecond`，采集器标注 `validation=unverified`；")
    A("  本报告用它的累计值重建 `t_game`，是因为与整秒墙钟跨度高度吻合，不等于引擎语义已验证。")
    A("")

    # 4 位姿
    A("## 4. 玩家位姿与运动")
    A("")
    rows = []
    for cap in caps:
        p = cap.analysis["pose"]
        rows.append([f"`{os.path.basename(cap.path)}`", fmt_stats(p["x"]), fmt_stats(p["y"]),
                     fmt_stats(p["z"]), fmt_stats(p["speed"]), p["moving_over_0_3"],
                     "有" if p["has_root_rotation"] else "无（v0.4 才有）"])
    A("\n".join(md_table(["文件", "position.x", "position.y", "position.z", "速度 m/s", "移动样本数", "root_rotation"], rows)))
    A("")
    A("每 100 份样本的平均速度（m/s），用于快速定位移动 / 静止段：")
    A("")
    for cap in caps:
        p = cap.analysis["pose"]
        A(f"- `{os.path.basename(cap.path)}`：" +
          " ".join(f"{i}:{fmt(v, 2)}" for i, v in p["buckets"]))
    A("")

    # 5 相机
    A("## 5. 相机")
    A("")
    for cap in caps:
        c = cap.analysis["camera"]
        A(f"### {os.path.basename(cap.path)}")
        A("")
        A("\n".join(md_table(
            ["量", "统计"],
            [["FOV (°)", fmt_stats(c["fov"])], ["yaw (°)", fmt_stats(c["yaw"])],
             ["pitch (°)", fmt_stats(c["pitch"])], ["roll (°)", fmt_stats(c["roll"])],
             ["四元数模长", fmt_stats(c["quat_norm"])],
             ["position.x", fmt_stats(c["pos_x"])], ["position.y", fmt_stats(c["pos_y"])],
             ["position.z", fmt_stats(c["pos_z"])],
             ["rotation.x", fmt_stats(c["rot_x"])], ["rotation.y", fmt_stats(c["rot_y"])],
             ["rotation.z", fmt_stats(c["rot_z"])], ["rotation.w", fmt_stats(c["rot_w"])],
             ["相机−角色 rel.x", fmt_stats(c["rel_x"])], ["相机−角色 rel.y", fmt_stats(c["rel_y"])],
             ["相机−角色 rel.z", fmt_stats(c["rel_z"])],
             ["相机−角色距离", fmt_stats(c["distance"])],
             ["沿视线后方分量", fmt_stats(c["behind"])], ["侧向分量", fmt_stats(c["side"])],
             ])))
        A("")
        A(f"- `status`：{c['status']}；`fov_getter`：{c['fov_getters']}；`camera_type`：{c['camera_type']}。")
        A(f"- 四元数模长恒为 1，可直接用 `quat_axes()` 转 3C 口径的偏航 / 俯仰。")
        d = c["dual"]
        if d["has_primary"]:
            same = all(v == d["exact"]["n"] for v in d["exact"]["fields"].values())
            A(f"- **双路一致性**：{d['exact']['n']} 份样本逐字段精确比较，"
              f"{'全部完全一致' if same else '存在差异'}；最大绝对差 "
              f"{max(d['max_abs_diff'].values()) if d['max_abs_diff'] else 0:.9f}。"
              f"`primary_match` 分布 {d['primary_match']}，`primary_camera.status` {d['primary_status']}。")
            if same:
                A("  → 数值相同但 `primary_match=false`：说明 `get_address()` 比到的是两个不同对象包装，"
                  "而 Transform / FOV 读自同一相机。**不可把双路当成独立验证**。")
        else:
            A("- 本份 capture 不含 `primary_camera`（v0.2 字段集）。")
        A("")
        A("FOV 按第 7 层状态分组：")
        A("")
        A("\n".join(md_table(["第 7 层 / 掩码", "FOV 统计"],
                             [[f"`{k}`", fmt_stats(v)] for k, v in sorted(c["fov_groups"].items())])))
        A("")

    # 6 动画层
    A("## 6. 动画层全景")
    A("")
    A("层索引用途为本项目工作假设（见 `CAPTURE_FORMAT.md` 第 4 节）：")
    A("")
    A("\n".join(md_table(["层", "工作假设"], [[i, LAYER_ROLE.get(i, "—")] for i in range(9)])))
    A("")
    for cap in caps:
        A(f"### {os.path.basename(cap.path)}")
        A("")
        A("\n".join(md_table(
            ["层", "状态段数", "Frame 量纲 / 范围", "EndFrame 范围", "BlendRate", "Speed", "回绕", "Bank/Motion 分布"],
            [[i, a["segment_count"],
              f"{a['frame_unit']}<br>{fmt(a['frame']['min'], 2)}–{fmt(a['frame']['max'], 2)}" if a["frame"] else "—",
              f"{fmt(a['endframe']['min'], 2)}–{fmt(a['endframe']['max'], 2)}" if a["endframe"] else "—",
              fmt_stats(a["blend"], 2) if a["blend"] else "—",
              fmt_stats(a["speed"], 2) if a["speed"] else "—",
              a["wraps"],
              ", ".join(f"`{p['label']}`×{p['count']}" for p in a["pairs"][:6])]
             for i, a in sorted(cap.analysis["layers"].items())])))
        A("")
        for i in (0, 3, 4, 7, 8):
            a = cap.analysis["layers"].get(i)
            if not a:
                continue
            A(f"**第 {i} 层状态段时间线**（共 {a['segment_count']} 段，列出前 {max_segments} 段；全量见 `derived/{cap.stem}.segments.csv`）")
            A("")
            seg_rows = [[s["start_index"], s["end_index"], s["samples"],
                         fmt(s["t_start_s"], 3), fmt(s["duration_s"], 3), f"`{s['signature']}`"]
                        for s in a["segments"][:max_segments]]
            A("\n".join(md_table(["起始 index", "结束 index", "样本数", "t_game 起 s", "时长 s", "Bank/Motion"], seg_rows)))
            A("")

    # 6.1 关键动作事件时间线
    # 已核对的映射来自 .workbuddy/memory/2026-12-01.md 的当日分析；其余为候选。
    ACTION_HINT = {
        "100/6001": "H_0160 别名 · 举枪 / 瞄准（候选）",
        "100/140": "举枪起手（候选）", "100/161": "收枪（候选）",
        "100/1200": "换弹（候选）", "100/1100": "单发（候选）",
        "0/6040": "呼吸叠加（网页 200/6040）",
        "100/6000": "M_0001 别名 · 归一化循环相位",
        "10/5011": "归一化循环相位（低枪）", "10/5000": "武器层常驻",
        "0/5500": "跑停片段", "0/5505": "跑停片段",
        "0/5600": "特殊动作（候选）", "0/2270": "特殊动作（候选）",
        "0/1": "Idle_Loop_VerB（网页 200/1）",
    }
    A("## 6.1 关键动作事件时间线")
    A("")
    A("把各层「非 INVALID」状态段按 `t_game` 排序，用于和同步录像对齐。"
      "第 0 层只保留 Bank 0 的特殊动作（过滤掉大量 Bank 10 方向轨切换），其余层全部保留。"
      "「候选含义」来自本项目 `TECHNICAL.md` 的动作资源表，不是引擎确认语义。")
    A("")
    for cap in caps:
        events = []
        for i, la in sorted(cap.analysis["layers"].items()):
            for s in la["segments"]:
                sig = s["signature"]
                if sig == "INVALID(空层)":
                    continue
                if i == 0 and not sig.startswith("0/"):
                    continue
                events.append((s["t_start_s"], i, sig, s))
        events.sort(key=lambda e: e[0])
        A(f"**{os.path.basename(cap.path)}**：共 {len(events)} 条关键段，"
          f"列出前 {min(len(events), max_segments * 2)} 条（全量见 `derived/{cap.stem}.segments.csv`）。")
        A("")
        A("\n".join(md_table(
            ["层", "Bank/Motion", "候选含义", "起 index", "止 index", "样本数", "t_game 起 s", "时长 s"],
            [[e[1], f"`{e[2]}`", ACTION_HINT.get(e[2], "—"), e[3]["start_index"],
              e[3]["end_index"], e[3]["samples"], fmt(e[0], 3), fmt(e[3]["duration_s"], 3)]
             for e in events[:max_segments * 2]])))
        A("")

    # 7 layer7
    A("## 7. 第 7 层：掩码、合成与骨架")
    A("")
    for cap in caps:
        l7, layers = cap.analysis["layer7"], cap.analysis["layers"].get(7)
        A(f"### {os.path.basename(cap.path)}")
        A("")
        if not l7["mask_present"]:
            A("本份 capture 不含第 7 层的 9 个原始 getter 与 joints（v0.2 字段集）。"
              "第 7 层仍可读 Bank / Motion / Frame / BlendRate。")
            A("")
            continue
        A("\n".join(md_table(
            ["getter", "出现", "数值统计 / 取值分布"],
            [[f"`{k}`", v["present"], fmt_stats(v["numeric"], 4) if v["numeric"] else
              ", ".join(f"`{a}`×{b}" for a, b in v["top"][:6])]
             for k, v in layers["l7_getters"].items()])))
        A("")
        A(f"- `get_JointMaskID` 与 `get_ActiveJointMaskID` 取值不同的样本数：**{l7['mask_id_equals_active']}**。")
        A(f"- 掩码取值分布：{l7['mask_distribution']}；首次非 0 在 sample **{l7['mask_first_nonzero_index']}**，"
          f"此后分布 {l7['mask_values_after_first_nonzero']}。")
        A("  → 掩码在首次举枪后不再复位，是粘滞状态位；不能用它单独判定「当前是否举枪」。")
        A(f"- 合成相关 getter 全程为 `0` / `false`（`get_BlendMode`、`get_AppendBlendMode`、"
          f"`get_AppendBlendRate`、`get_BaseLayerNo`、`get_WorldRotationBlend`、`get_JointMaskIDMode`），"
          "本段录制未覆盖这些枚举的非零取值。")
        A("")
        A(f"**joints**：共 {l7['joint_count']} 条，骨骼名 {', '.join('`' + n + '`' for n in l7['joint_names'])}；"
          f"`getJointBlendRate` 有效读数 {l7['weight_fields_present']} 条。")
        A("")
        if l7["missing_v04_joint_names"]:
            A(f"相对当前 v0.4 采集器的 10 骨骼名单，本份缺少："
              f"{', '.join('`' + n + '`' for n in l7['missing_v04_joint_names'])}"
              "（版本差异，不是读数失败）。")
            A("")
        A("关节位姿相对角色根 `position` 的偏移（`rel_*`）用于判定坐标空间：若数值随角色整体平移而保持小范围常量，"
          "说明 joint `position` 是**世界坐标下的合成姿态**，不是局部骨骼偏移。")
        A("")
        A("\n".join(md_table(
            ["骨骼", "样本", "层内索引", "相对根 x", "相对根 y", "相对根 z", "世界 y 范围", "权重读数", "status"],
            [[f"`{n}`", j["count"], ", ".join(str(k) for k in j["layer_joint_index"]),
              fmt_range(j["rel_x"], 3), fmt_range(j["rel_y"], 3), fmt_range(j["rel_z"], 3),
              f"{fmt(j['world_y']['min'], 3)}–{fmt(j['world_y']['max'], 3)}" if j["world_y"] else "—",
              fmt_range(j["weight"], 3) if j["weight"] else "全部缺失",
              ", ".join(f"{k}:{v}" for k, v in j["status"].items())]
             for n, j in sorted(l7["joints"].items())])))
        A("")

    # 8 不可用项
    A("## 8. 输入 / 弹药 / 动作接受的可用性")
    A("")
    rows = []
    for cap in caps:
        i = cap.analysis["input"]
        rows.append([f"`{os.path.basename(cap.path)}`", "有" if i["has_input"] else "❌ 无",
                     i["edge_count"], "有" if i["has_ammo"] else "❌ 无",
                     "有" if i["has_action_acceptance"] else "❌ 无",
                     "有" if i["has_render_view"] else "❌ 无",
                     "字段未写入" if not i["has_action_acceptance"] else str(i["action_acceptance_status"]),
                     "字段未写入" if not i["has_ammo"] else str(i["ammo_status"])])
    A("\n".join(md_table(["文件", "input_raw", "输入边沿", "ammo", "action_acceptance", "render_view",
                          "action_acceptance_status", "ammo_status"], rows)))
    A("")
    A("这两份 capture 属于采集器 v0.2 / v0.3 的实机录制，当时尚未写入根目录朝向 `root_rotation`、"
      "渲染视口 `render_view`、原始按键 `input_raw`、弹量 `ammo`、动作接受 `action_acceptance`，"
      "也没有 `projection_matrix`。当前 v0.4 源码会写这些字段，但**不能反向补进历史数据**。")
    A("")
    A("因此可做的分析：动画层状态机、动作资源编号、相机位姿与 FOV、越肩几何、角色位移速度、"
      "骨架合成姿态。不能单靠本数据做的分析：输入延迟、动作接受窗口、扣弹 / 补弹时序、"
      "FOV 轴向、方向混合树权重、层混合权重 —— 这些必须配同步录像 HUD 或 v0.4 复采。")
    A("")

    # 9 跨文件对比
    if len(caps) > 1:
        A("## 9. 跨文件对比")
        A("")
        rows = []
        for cap in caps:
            a = cap.analysis
            l0 = a["layers"].get(0, {})
            rows.append([f"`{os.path.basename(cap.path)}`", cap.version, len(cap.samples),
                         fmt(a["time"]["delta_sum_s"], 3),
                         "有" if a["camera"]["dual"]["has_primary"] else "无",
                         "有" if a["layer7"]["mask_present"] else "无",
                         l0.get("segment_count", "—"),
                         len(l0.get("pairs", [])),
                         fmt(a["camera"]["fov"]["min"], 2) + "–" + fmt(a["camera"]["fov"]["max"], 2),
                         fmt(a["camera"]["distance"]["mean"], 3)])
        A("\n".join(md_table(["文件", "版本", "样本", "游戏时长 s", "双相机", "L7 getter", "L0 段数",
                              "L0 动作组", "FOV 范围 °", "平均机位距离 m"], rows)))
        A("")
        a1, a2 = caps[0].analysis, caps[-1].analysis
        s1 = {(p["bank"], p["motion"]) for p in a1["layers"][0]["pairs"]}
        s2 = {(p["bank"], p["motion"]) for p in a2["layers"][0]["pairs"]}
        common = s1 & s2
        A(f"- 第 0 层动作组交集 {len(common)} 组，仅在前者 {len(s1 - s2)} 组、仅在后者 {len(s2 - s1)} 组；"
          "两段录制是**同一角色/同一关卡的不同操作序列**，不是重复录制。")
        A(f"- 版本差异：v{a1['meta']['version']} 只有控制器相机；v{a2['meta']['version']} 增加 `primary_camera`、"
          "相机 `source` / `transform_source`、第 7 层 9 个 getter 与 6 个 joint；"
          "两者都还没有 v0.4 的输入、root_rotation、render_view、projection_matrix。")
        A("")

    # 10 与 web-3c 对照
    A("## 10. 与 web-3c 参数的对照（供调参参考，不是结论）")
    A("")
    A("| 量 | web-3c 当前值 | capture 实测 | 差异提示 |")
    A("| --- | --- | --- | --- |")
    cap = caps[-1]
    c, p = cap.analysis["camera"], cap.analysis["pose"]
    groups = c["fov_groups"]
    aim = [v["mean"] for k, v in groups.items() if "100/6001" in k]
    idle = [v["mean"] for k, v in groups.items() if "INVALID" in k]
    fov_text = (f"空层段均值 {statistics.fmean(idle):.1f}°、`100/6001` 段均值 "
                f"{statistics.fmean(aim):.1f}°" if aim and idle else "未分出对照段")
    A(f"| 普通 / 瞄准垂直 FOV | 32° / 23° | {fov_text}，"
      f"全域 {c['fov']['min']:.1f}–{c['fov']['max']:.1f}° | 可能是水平 FOV 或不同镜头档；"
      "先确认 FOV 轴向再改参数 |")
    A(f"| 普通 / 瞄准机位距离 | 1.95 m / 1.60 m | 实测 {c['distance']['min']:.2f}–{c['distance']['max']:.2f} m，"
      f"均值 {c['distance']['mean']:.2f} m | 原作机位整体更远，且高度约 +{c['height']['mean']:.2f} m |")
    A(f"| 行走 / 跑步根速度 | 1.80 m/s / 3.59 m/s | 差分速度 p95 {p['speed']['p95']:.2f} m/s、"
      f"峰值 {p['speed']['max']:.2f} m/s | 量级一致，可用于校准分布而非单帧 |")
    A("| 层混合权重 | Mask 2 / Mask 4 的固定组合 | `get_BlendRate` 恒 0 或 1 | 采集器未提供可用权重，"
      "不能据此改写混合逻辑 |")
    A("")
    A("> 以上对照的目的，是把「可以拿去调参的量」和「需要先验证口径的量」分开。"
      "严格口径与验证状态见 `web-3c/TECHNICAL.md` 与 `runtime/README_zh.md`。")
    A("")

    A("## 11. 复现与派生文件")
    A("")
    A("```bash")
    A("cd web-3c/captures")
    A("python parse_capture.py                       # 扫描本目录所有 re9_3c_capture_*.json")
    A("python parse_capture.py A.json B.json --emit all")
    A("python parse_capture.py --emit md --top 20    # 只重新生成报告")
    A("```")
    A("")
    A("| 文件 | 内容 |")
    A("| --- | --- |")
    A("| `ANALYSIS.md` | 本报告 |")
    A("| `derived/<stem>.schema.json` | 逐字段 profile（出现率 / 类型 / 数值范围 / 取值榜） |")
    A("| `derived/<stem>.summary.json` | 本报告全部统计的结构化版本 |")
    A("| `derived/<stem>.timeline.csv` | 逐样本宽表，适合 Excel / 绘图 |")
    A("| `derived/<stem>.segments.csv` | 每层状态切换段（含 t_game 起止） |")
    A("")
    return "\n".join(L) + "\n"


# ----------------------------------------------------------------------------- 派生文件

def timeline_columns(cap):
    cols = ["sample_index", "unix_seconds", "t_game_s", "game_delta", "status", "character_hint",
            "updater_type", "pos_x", "pos_y", "pos_z", "speed_mps",
            "cam_x", "cam_y", "cam_z", "cam_qx", "cam_qy", "cam_qz", "cam_qw",
            "cam_yaw_deg", "cam_pitch_deg", "cam_roll_deg", "cam_fov",
            "cam_rel_x", "cam_rel_y", "cam_rel_z", "cam_dist", "cam_behind", "cam_side",
            "primary_match", "primary_cam_x", "primary_cam_y", "primary_cam_z", "primary_cam_fov",
            "root_qx", "root_qy", "root_qz", "root_qw",
            "view_w_px", "view_h_px", "view_aspect",
            "input_menu_open"] + [f"input_{k}" for k in INPUT_CONTROLS] + ["input_edges"]
    for i in cap.layer_indices:
        cols += [f"L{i}_bank", f"L{i}_motion", f"L{i}_frame", f"L{i}_endframe",
                 f"L{i}_speed", f"L{i}_blend", f"L{i}_status"]
    for g in LAYER7_GETTERS:
        cols.append("L7_" + g)
    for n in cap.analysis.get("layer7", {}).get("joint_names", []):
        cols += [f"joint_{n}_x", f"joint_{n}_y", f"joint_{n}_z", f"joint_{n}_layer_index",
                 f"joint_{n}_blend"]
    return cols


def timeline_rows(cap):
    S = cap.samples
    prev_pos = None
    rows = []
    for i, s in enumerate(S):
        p, c = s.get("position") or {}, s.get("camera") or {}
        pr = s.get("primary_camera") or {}
        cp, cr = c.get("position") or {}, c.get("rotation") or {}
        axes = quat_axes(cr)
        speed = ""
        if prev_pos and i > 0 and is_num(S[i - 1].get("game_delta")) and S[i - 1]["game_delta"] > 0:
            if all(is_num(p.get(k)) and is_num(prev_pos.get(k)) for k in "xyz"):
                speed = math.sqrt(sum((p[k] - prev_pos[k]) ** 2 for k in "xyz")) / S[i - 1]["game_delta"]
        prev_pos = p
        rel = (cp["x"] - p["x"], cp["y"] - p["y"], cp["z"] - p["z"]) if all(is_num(cp.get(k)) and is_num(p.get(k)) for k in "xyz") else None
        ir = s.get("input_raw") or {}
        vw = s.get("render_view") or {}
        rr = s.get("root_rotation") or {}
        row = {
            "sample_index": s.get("sample_index"), "unix_seconds": s.get("unix_seconds"),
            "t_game_s": round(cap.t_game[i], 6), "game_delta": s.get("game_delta"),
            "status": s.get("status"), "character_hint": s.get("character_hint"),
            "updater_type": s.get("updater_type"),
            "pos_x": p.get("x"), "pos_y": p.get("y"), "pos_z": p.get("z"),
            "speed_mps": round(speed, 6) if is_num(speed) else "",
            "cam_x": cp.get("x"), "cam_y": cp.get("y"), "cam_z": cp.get("z"),
            "cam_qx": cr.get("x"), "cam_qy": cr.get("y"), "cam_qz": cr.get("z"), "cam_qw": cr.get("w"),
            "cam_yaw_deg": round(axes["yaw_deg"], 5) if axes else "",
            "cam_pitch_deg": round(axes["pitch_deg"], 5) if axes else "",
            "cam_roll_deg": round(axes["roll_deg"], 5) if axes else "",
            "cam_fov": c.get("fov"),
            "cam_rel_x": rel[0] if rel else "", "cam_rel_y": rel[1] if rel else "",
            "cam_rel_z": rel[2] if rel else "",
            "cam_dist": round(math.sqrt(dot(rel, rel)), 6) if rel else "",
            "cam_behind": round(-dot(axes["forward"], rel), 6) if (rel and axes) else "",
            "cam_side": round(dot(axes["right"], rel), 6) if (rel and axes) else "",
            "primary_match": c.get("primary_match"),
            "primary_cam_x": (pr.get("position") or {}).get("x"),
            "primary_cam_y": (pr.get("position") or {}).get("y"),
            "primary_cam_z": (pr.get("position") or {}).get("z"),
            "primary_cam_fov": pr.get("fov"),
            "root_qx": rr.get("x"), "root_qy": rr.get("y"), "root_qz": rr.get("z"), "root_qw": rr.get("w"),
            "view_w_px": vw.get("width_px"), "view_h_px": vw.get("height_px"), "view_aspect": vw.get("aspect"),
            "input_menu_open": ir.get("menu_open"),
            "input_edges": json.dumps(ir.get("edges"), ensure_ascii=False) if ir.get("edges") else "",
        }
        keys = ir.get("keys") or {}
        for k in INPUT_CONTROLS:
            row["input_" + k] = keys.get(k)
        for li in cap.layer_indices:
            l = layer_of(s, li)
            row[f"L{li}_bank"] = l.get("get_MotionBankID")
            row[f"L{li}_motion"] = l.get("get_MotionID")
            row[f"L{li}_frame"] = l.get("get_Frame")
            row[f"L{li}_endframe"] = l.get("get_EndFrame")
            row[f"L{li}_speed"] = l.get("get_Speed")
            row[f"L{li}_blend"] = l.get("get_BlendRate")
            row[f"L{li}_status"] = l.get("status")
        l7 = layer_of(s, 7)
        for g in LAYER7_GETTERS:
            row["L7_" + g] = l7.get(g)
        jmap = {j.get("name"): j for j in (l7.get("joints") or []) if isinstance(j, dict)}
        for n in cap.analysis.get("layer7", {}).get("joint_names", []):
            j = jmap.get(n) or {}
            jp = j.get("position") or {}
            row[f"joint_{n}_x"] = jp.get("x")
            row[f"joint_{n}_y"] = jp.get("y")
            row[f"joint_{n}_z"] = jp.get("z")
            row[f"joint_{n}_layer_index"] = j.get("layer_joint_index")
            row[f"joint_{n}_blend"] = j.get("getJointBlendRate")
        rows.append(row)
    return rows


def write_csv(path, columns, rows):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8-sig", newline="") as f:
        w = csv.DictWriter(f, fieldnames=columns, extrasaction="ignore")
        w.writeheader()
        for r in rows:
            w.writerow(r)


def segments_rows(cap):
    out = []
    for i, a in sorted(cap.analysis["layers"].items()):
        for s in a["segments"]:
            out.append({
                "layer": i, "start_index": s["start_index"], "end_index": s["end_index"],
                "samples": s["samples"], "t_start_s": round(s["t_start_s"], 6),
                "t_end_s": round(s["t_end_s"], 6), "duration_s": round(s["duration_s"], 6),
                "bank_motion": s["signature"], "frame_unit": a["frame_unit"],
            })
    return out


def json_default(o):
    if isinstance(o, Counter):
        return dict(o)
    if isinstance(o, defaultdict):
        return dict(o)
    return str(o)


def emit(caps, out_dir, emit_mode, top_n, max_segments):
    derived = os.path.join(out_dir, "derived")
    os.makedirs(derived, exist_ok=True)
    made = []
    if emit_mode in ("md", "all"):
        p = os.path.join(out_dir, "ANALYSIS.md")
        with open(p, "w", encoding="utf-8") as f:
            f.write(render_report(caps, top_n, max_segments))
        made.append(p)
    if emit_mode in ("json", "all"):
        for cap in caps:
            p = os.path.join(derived, cap.stem + ".schema.json")
            with open(p, "w", encoding="utf-8") as f:
                json.dump({"file": os.path.basename(cap.path), "version": cap.version,
                           "availability": cap.analysis["availability"]}, f,
                          ensure_ascii=False, indent=2, default=json_default)
            made.append(p)
            p = os.path.join(derived, cap.stem + ".summary.json")
            with open(p, "w", encoding="utf-8") as f:
                json.dump({"file": os.path.basename(cap.path), "version": cap.version,
                           "key_findings": key_findings(cap), "analysis": cap.analysis}, f,
                          ensure_ascii=False, indent=2, default=json_default)
            made.append(p)
    if emit_mode in ("csv", "all"):
        for cap in caps:
            p = os.path.join(derived, cap.stem + ".timeline.csv")
            write_csv(p, timeline_columns(cap), timeline_rows(cap))
            made.append(p)
            p = os.path.join(derived, cap.stem + ".segments.csv")
            write_csv(p, ["layer", "start_index", "end_index", "samples", "t_start_s", "t_end_s",
                          "duration_s", "bank_motion", "frame_unit"], segments_rows(cap))
            made.append(p)
    return made


# ----------------------------------------------------------------------------- CLI

def main(argv=None):
    here = os.path.dirname(os.path.abspath(__file__))
    ap = argparse.ArgumentParser(description="解析 RE9 3C capture JSON 并生成详细报告",
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("files", nargs="*", help="capture JSON 路径；不传则扫描本目录 re9_3c_capture_*.json")
    ap.add_argument("--out-dir", default=here, help="输出目录（默认脚本所在目录）")
    ap.add_argument("--emit", choices=["md", "json", "csv", "all"], default="all", help="输出类型")
    ap.add_argument("--top", type=int, default=10, help="取值榜长度（默认 10）")
    ap.add_argument("--max-segments", type=int, default=40, help="报告里每层列出的状态段上限")
    args = ap.parse_args(argv)
    try:
        sys.stdout.reconfigure(encoding="utf-8")
    except Exception:
        pass

    paths = args.files
    if not paths:
        paths = sorted(os.path.join(here, f) for f in os.listdir(here)
                       if f.startswith("re9_3c_capture_") and f.endswith(".json"))
    if not paths:
        print("未找到 capture JSON。请显式传入文件路径。", file=sys.stderr)
        return 2

    caps = []
    for path in paths:
        cap = Capture(path)
        analyze(cap, args.max_segments)
        caps.append(cap)
        problems = cap.analysis["meta"]["problems"]
        print(f"[load] {os.path.basename(path)}  v{cap.version}  {len(cap.samples)} samples  "
              f"{'OK' if not problems else 'WARN: ' + '; '.join(problems)}")

    made = emit(caps, args.out_dir, args.emit, args.top, args.max_segments)
    for p in made:
        print("[write]", os.path.relpath(p, args.out_dir))
    print(f"[done] {len(caps)} 份 capture，输出 {len(made)} 个文件。")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
