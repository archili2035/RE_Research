import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';
import { resolve } from 'node:path';
import { Euler, Mesh, PerspectiveCamera, Quaternion, Vector3 } from 'three';
import manifest from '../public/assets/clips.json' with { type: 'json' };
import { STEP_S } from '../src/contracts.ts';
import { createInputBuffer } from '../src/input.ts';
import { createLeonView } from '../src/leon-view.ts';
import { createTestRoom, defaultFeel, testRoom } from '../src/level.ts';
import { createSimulation } from '../src/simulation.ts';

const input = process.argv[2] ?? new URL('../captures/re9_3c_capture_20261130T163608Z_1.json', import.meta.url);
const capture = JSON.parse(readFileSync(input, 'utf8'));
assert.equal(capture.schema, 're9-3c-capture/1');
const usePrimary = capture.started_utc === '2026-11-30T17:03:27Z';
const cameraChannel = usePrimary ? 'primary_camera' : 'camera';
const curveName = usePrimary ? 'primary-curves' : 'controller-curves';
assert.equal(capture.started_utc, usePrimary ? '2026-11-30T17:03:27Z' : '2026-11-30T16:36:08Z',
  'Set reviewed action and steady windows for this capture before comparing it');
const out = resolve(process.argv[3] ?? `reports/web-3c/evidence/m4-${usePrimary ? 'primary' : 'controller'}-camera`);
mkdirSync(out, { recursive: true });
const write = (name, text) => writeFileSync(resolve(out, name), text, 'utf8');
const json = (name, value) => write(name, JSON.stringify(value, null, 2) + '\n');
const degrees = (rad) => rad * 180 / Math.PI;
const vec = ({ x, y, z }) => new Vector3(x, y, z);
const quat = ({ x, y, z, w }) => new Quaternion(x, y, z, w).normalize();
const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  const i = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[i] : (sorted[i - 1] + sorted[i]) / 2;
};
let accumulated = 0;
const samples = capture.samples.map((sample, index) => {
  assert.equal(sample.sample_index, index + 1);
  assert.ok(Number.isFinite(sample.game_delta) && sample.game_delta > 0);
  const camera = sample[cameraChannel];
  assert.equal(camera.status, 'read');
  assert.ok(Number.isFinite(camera.fov));
  if (index > 0) accumulated += sample.game_delta;
  return { ...sample, selectedCamera: camera, captureS: accumulated, relative: vec(camera.position).sub(vec(sample.position)) };
});
const sampleAt = (oneBased) => samples[oneBased - 1];
const primaryMatches = [...new Set(samples.map((r) => r.camera.primary_match))];
const dualCameraComparison = usePrimary ? {
  samePosition: 0, sameRotation: 0, sameFov: 0, sameAll: 0,
} : null;
if (dualCameraComparison) {
  const sameComponents = (a, b, keys) => keys.every((key) => Number.isFinite(a[key]) && a[key] === b[key]);
  for (const { camera, primary_camera: primary } of samples) {
    assert.equal(camera.status, 'read');
    assert.equal(camera.fov_getter, primary.fov_getter);
    const position = sameComponents(camera.position, primary.position, ['x', 'y', 'z']);
    const rotation = sameComponents(camera.rotation, primary.rotation, ['x', 'y', 'z', 'w']);
    const fov = camera.fov === primary.fov;
    dualCameraComparison.samePosition += Number(position);
    dualCameraComparison.sameRotation += Number(rotation);
    dualCameraComparison.sameFov += Number(fov);
    dualCameraComparison.sameAll += Number(position && rotation && fov);
  }
}

// Last sample before the action, first sample with the action marker, and the end of the review window.
const ranges = usePrimary ? [
  ['A1', 'raise', 1298, 1299, 1322, 'layer3 10/7; layer7 100/6001 begins at 1300'],
  ['R1', 'release', 1600, 1601, 1711, 'layer3 100/161; layer8 0/6040 begins at 1632'],
] : [
  ['A1', 'raise', 76, 77, 110, 'layer3 10/6'],
  ['R1', 'release', 133, 134, 182, 'layer3 100/161'],
  ['A2', 'raise', 182, 183, 216, 'layer3 10/6'],
  ['R2', 'release', 222, 223, 280, 'layer3 100/161'],
  ['A3', 'raise', 1285, 1286, 1320, 'layer3 100/140'],
  ['R3', 'release', 1372, 1373, 1406, 'layer3 100/161; interrupted by A4'],
  ['A4', 'raise', 1406, 1407, 1440, 'layer3 100/140; starts during R3'],
  ['R4', 'release', 1488, 1489, 1665, 'layer3 100/161; 100/1200 starts at 1495'],
];
const steadyRanges = usePrimary ? [
  ['L0', 'steady-low', 1, 34],
  ['H1', 'steady-aim', 1590, 1600],
  ['L1', 'steady-recovered', 2115, 2144],
] : [];

function crossing(rows, value, from, to, fraction) {
  if (from === to) return null;
  const progress = (row) => (value(row) - from) / (to - from);
  const i = rows.findIndex((row) => progress(row) >= fraction);
  if (i < 0) return null;
  if (!i) return rows[0].t;
  const a = rows[i - 1], b = rows[i];
  return a.t + (b.t - a.t) * (fraction - progress(a)) / (progress(b) - progress(a));
}

const rawColumns = [
  'clip', 'phase', 'sample_index', 'capture_s', 'aligned_s', 'unix_seconds', 'game_delta_s',
  'controller_type', 'object_type', 'fov_getter', 'primary_match', 'fov_raw',
  'camera_x', 'camera_y', 'camera_z', 'q_x', 'q_y', 'q_z', 'q_w',
  'player_x', 'player_y', 'player_z', 'relative_x', 'relative_y', 'relative_z',
  'relative_horizontal', 'rotation_from_start_deg', 'layer3_bank', 'layer3_motion', 'layer3_frame',
];
if (usePrimary) rawColumns.push('camera_source', 'transform_source');
const raw = [rawColumns.join(',')];
function reviewRows(first, last) {
  const start = sampleAt(first);
  const startQ = quat(start.selectedCamera.rotation);
  return samples.slice(first - 1, last).map((row) => ({
    ...row, t: row.captureS - start.captureS,
    horizontal: Math.hypot(row.relative.x, row.relative.z),
    angleDeg: degrees(startQ.angleTo(quat(row.selectedCamera.rotation))),
  }));
}

function appendRaw(id, phase, rows) {
  for (const r of rows) {
    const c = r.selectedCamera;
    const layer = r.layers.find(({ index }) => index === 3);
    const columns = [id, phase, r.sample_index, r.captureS, r.t, r.unix_seconds, r.game_delta, r.camera_type,
      c.object_type, c.fov_getter, r.camera.primary_match, c.fov, ...vec(c.position), c.rotation.x, c.rotation.y,
      c.rotation.z, c.rotation.w, ...vec(r.position), ...r.relative, r.horizontal, r.angleDeg,
      layer?.get_MotionBankID, layer?.get_MotionID, layer?.get_Frame];
    if (usePrimary) columns.push(c.source, c.transform_source);
    raw.push(columns.join(','));
  }
}

function sampleValues(row) {
  return { sample: row.sample_index, captureS: row.captureS, fov: row.selectedCamera.fov,
    relative: row.relative.toArray(), horizontal: row.horizontal };
}

const steady = steadyRanges.map(([id, phase, first, last]) => {
  const rows = reviewRows(first, last);
  appendRaw(id, phase, rows);
  const minMax = (values) => [Math.min(...values), Math.max(...values)];
  return { id, phase, first, last, startS: rows[0].captureS, endS: rows.at(-1).captureS,
    durationS: rows.at(-1).t, maxPlayerTravel: Math.max(...rows.map((r) => vec(r.position).distanceTo(vec(rows[0].position)))),
    fovRange: minMax(rows.map((r) => r.selectedCamera.fov)),
    relativeMedian: ['x', 'y', 'z'].map((axis) => median(rows.map((r) => r.relative[axis]))),
    horizontalRange: minMax(rows.map((r) => r.horizontal)) };
});
const segments = ranges.map(([id, phase, first, actionStart, last, marker]) => {
  const rows = reviewRows(first, last);
  const start = rows[0];
  const fov0 = start.selectedCamera.fov;
  const goal = phase === 'raise' ? 25 : 40;
  const field = (r) => r.selectedCamera.fov;
  const nearGoal = rows.find((r) => Math.abs(field(r) - goal) <= 0.15);
  const endpoint = nearGoal ?? rows.at(-1);
  const referenceWindow = rows.filter((r) => r.sample_index <= endpoint.sample_index);
  appendRaw(id, phase, rows);
  const net = {
    world: vec(endpoint.selectedCamera.position).sub(vec(start.selectedCamera.position)).toArray(),
    relative: endpoint.relative.clone().sub(start.relative).toArray(),
    horizontal: endpoint.horizontal - rows[0].horizontal,
    rotationDeg: endpoint.angleDeg,
    maxRotationDeg: Math.max(...referenceWindow.map((r) => r.angleDeg)),
    playerTravel: vec(endpoint.position).distanceTo(vec(start.position)),
  };
  const near40 = usePrimary && phase === 'raise' ? rows.find((r) => Math.abs(field(r) - 40) <= 0.15) : null;
  return {
    id, phase, marker, first, actionStart, last, alignedCaptureS: start.captureS,
    actionCaptureS: sampleAt(actionStart).captureS, coarseUnixSeconds: sampleAt(actionStart).unix_seconds,
    fov0, goal, endpointSample: endpoint.sample_index, fovEnd: field(endpoint), tEnd: endpoint.t,
    reachedWithin015: Boolean(nearGoal), t10: crossing(rows, field, fov0, goal, 0.1),
    t90: crossing(rows, field, fov0, goal, 0.9), net,
    ...(usePrimary && { start: sampleValues(start), endpoint: sampleValues(endpoint), windowEnd: sampleValues(rows.at(-1)) }),
    ...(near40 && { near40: sampleValues(near40), near40ToGoalS: endpoint.t - near40.t }),
    curve: rows.map((r) => ({ t: r.t, fov: field(r),
      offsetDelta: r.relative.clone().sub(start.relative).toArray(),
      horizontalDelta: r.horizontal - rows[0].horizontal, angleDeg: r.angleDeg })),
  };
});
write(`${curveName}.csv`, raw.join('\n') + '\n');

const assetDir = new URL('../../docs/player/', import.meta.url);
const context = createContext({ window: {} });
for (const name of ['model.js', 'motions.js', 'masks.js', 'math.js', 'skinning.js', 'motions-extra.js']) {
  runInContext(readFileSync(new URL(name, assetDir), 'utf8'), context, { filename: name });
}
const leon = createLeonView({ ...context.window, MotionMath: context.MotionMath, LeonSkinning: context.LeonSkinning });
const camera = new PerspectiveCamera(32, 16 / 9, 0.045, 45);
const point = new Vector3();
const width = 1280, height = 720;
const verticalFromHorizontal = (deg) => degrees(2 * Math.atan(Math.tan(deg * Math.PI / 360) / camera.aspect));

function framing(state, actionPose, fovDeg) {
  const pose = state.camera;
  leon.root.position.copy(vec(state.character.position));
  leon.root.rotation.y = state.character.yawRad;
  leon.draw(actionPose);
  leon.root.updateMatrixWorld(true);
  camera.position.copy(vec(pose.position));
  camera.rotation.set(pose.pitchRad, pose.yawRad, 0, 'YXZ');
  camera.fov = fovDeg;
  camera.near = pose.nearClipM ?? 0.045;
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();
  const body = { l: Infinity, r: -Infinity, t: Infinity, b: -Infinity };
  const head = { ...body };
  leon.root.traverse((mesh) => {
    if (!(mesh instanceof Mesh)) return;
    const position = mesh.geometry.attributes.position;
    const isHead = mesh.name.startsWith('ch0100_21_');
    for (let i = 0; i < position.count; i++) {
      point.fromBufferAttribute(position, i).applyMatrix4(mesh.matrixWorld).project(camera);
      if (point.z < -1 || point.z > 1) continue;
      const x = (1 + point.x) * width / 2;
      const y = (1 - point.y) * height / 2;
      for (const box of isHead ? [body, head] : [body]) {
        box.l = Math.min(box.l, x); box.r = Math.max(box.r, x);
        box.t = Math.min(box.t, y); box.b = Math.max(box.b, y);
      }
    }
  });
  assert.ok(Number.isFinite(head.l));
  const clamp = (v, limit) => Math.max(0, Math.min(limit, v));
  return {
    characterWidthPct: 100 * (clamp(body.r, width) - clamp(body.l, width)) / width,
    characterHeightPct: 100 * (clamp(body.b, height) - clamp(body.t, height)) / height,
    headWidthPct: 100 * (clamp(head.r, width) - clamp(head.l, width)) / width,
    headCenterXPct: 100 * (head.r + head.l) / (2 * width),
    headTopPct: 100 * head.t / height,
    cropped: { left: body.l < 0, right: body.r > width, top: body.t < 0, bottom: body.b > height },
  };
}

const floor = { id: 'floor', center: { x: 0, y: -0.15, z: 0 }, size: { x: 20, y: 0.3, z: 20 }, yawRad: 0 };
const flat = { ...testRoom, spawn: { position: { x: 0, y: 0.025, z: 0 }, yawRad: 0 },
  colliders: [floor], render: [], targets: [], doors: [] };
const neutral = createInputBuffer().sample(0);
const controlledPitch = defaultFeel.camera.initialPitchRad.value;
const endTick = 660;
const keyTicks = new Map([[60, 'ready'], [90, 'raise05'], [180, 'hold'], [210, 'release05'], [360, 'release3'], [endTick, 'restored']]);
const profiles = [];
const candidateOptics = [];
const webRows = ['profile,tick,simulation_s,camera_x,camera_y,camera_z,q_x,q_y,q_z,q_w,fov_vertical_deg,horizontal_distance_m,pitch_rad,solver_obstructed'];
for (const [label, cameraProfile, sourceFovHorizontal] of [['fit', 0, 1], ['source-H', 1, 1], ['source-V', 1, 0]]) {
  const parameters = { ...defaultFeel, camera: { ...defaultFeel.camera,
    cameraProfile: { ...defaultFeel.camera.cameraProfile, value: cameraProfile },
    sourceFovHorizontal: { ...defaultFeel.camera.sourceFovHorizontal, value: sourceFovHorizontal },
    aimSwayDeg: { ...defaultFeel.camera.aimSwayDeg, value: 0 },
  } };
  const room = await createTestRoom(flat, manifest, parameters);
  const frames = [];
  const marks = {};
  const step = createSimulation(room.initial, room.queries, {
    ...room.stages,
    sampleInput: (tick) => ({ ...neutral, tick, aimHeld: tick > 60 && tick <= 180 }),
    publish(state) {
      const pose = state.camera;
      assert.equal(room.queries.sweepSphere(room.readCameraAnchor(), pose.position, 0.16), null, `${label} tick ${state.tick}`);
      assert.equal(pose.pitchRad, controlledPitch);
      const rel = vec(pose.position).sub(vec(state.character.position));
      const q = new Quaternion().setFromEuler(new Euler(pose.pitchRad, pose.yawRad, 0, 'YXZ'));
      const fov = degrees(pose.verticalFovRad);
      const horizontal = Math.hypot(rel.x, rel.z);
      const time = state.tick * STEP_S;
      webRows.push([label, state.tick, time, ...vec(pose.position), ...q.toArray(), fov, horizontal, pose.pitchRad, pose.obstructed].join(','));
      frames.push({ tick: state.tick, t: time, fov, horizontal, solverObstructed: pose.obstructed });
      const mark = keyTicks.get(state.tick);
      if (!mark) return;
      const actionPose = room.readActionPose();
      marks[mark] = { t: time, fov, horizontal, solverObstructed: pose.obstructed, ...framing(state, actionPose, fov) };
      if (label !== 'fit' || (mark !== 'ready' && mark !== 'hold')) return;
      const rawFov = mark === 'ready' ? 40 : 25;
      for (const [interpretation, equivalentFov] of [['raw-is-vertical', rawFov], ['raw-is-horizontal', verticalFromHorizontal(rawFov)]]) {
        candidateOptics.push({ mark, interpretation, fov: equivalentFov, ...framing(state, actionPose, equivalentFov) });
      }
    },
  });
  for (let i = 0; i < endTick; i++) step();
  const times = (first, last, field) => {
    const slice = frames.slice(first - 1, last).map((r) => ({ ...r, t: (r.tick - first) * STEP_S }));
    const from = slice[0][field];
    const to = slice.at(-1)[field];
    if (Math.abs(from - to) < 0.01) return { t10: null, t90: null };
    return { t10: crossing(slice, (r) => r[field], from, to, 0.1),
      t90: crossing(slice, (r) => r[field], from, to, 0.9) };
  };
  const release = frames.slice(180);
  profiles.push({ label, marks, raiseFov: times(60, 180, 'fov'), releaseFov: times(180, endTick, 'fov'),
    raiseDistance: times(60, 180, 'horizontal'), releaseDistance: times(180, endTick, 'horizontal'),
    peakReleaseFov: Math.max(...release.map((f) => f.fov)),
    releaseSolverFlagTicks: release.filter((f) => f.solverObstructed).length, frames });
}
write('web-curves.csv', webRows.join('\n') + '\n');
json('comparison.json', {
  source: capture.started_utc, sampleCount: samples.length, controllerTypes: [...new Set(samples.map((r) => r.camera_type))],
  objectTypes: [...new Set(samples.map((r) => r.selectedCamera.object_type))],
  fovGetters: [...new Set(samples.map((r) => r.selectedCamera.fov_getter))],
  primaryMatches, sampleClock: capture.timing.game_delta,
  ...(usePrimary && { captureVersion: capture.version, cameraChannel,
    cameraSources: [...new Set(samples.map((r) => r.selectedCamera.source))],
    transformSources: [...new Set(samples.map((r) => r.selectedCamera.transform_source))],
    dualCameraComparison, clockSources: capture.timing, cameraTiming: capture.field_status.camera, steady }),
  medianRaiseToPlateauS: median(segments.filter((s) => s.phase === 'raise').map((s) => s.tEnd)),
  framingSetup: { width, height, playerStart: flat.spawn.position, yawRad: 0, pitchRad: controlledPitch, aimSwayDeg: 0 },
  segments, profiles, candidateOptics,
});

const palette = ['#1264a3', '#b25117', '#21784c', '#8758a8'];
function chart(x, y, title, curves, key, xTicks, yTicks) {
  const w = 546, h = 181;
  const tx = (t) => x + t * w / xTicks.at(-1);
  const ty = (v) => y + h - (v - yTicks[0]) * h / (yTicks.at(-1) - yTicks[0]);
  const path = (points) => points.map((p, i) =>
    (i ? 'L' : 'M') + tx(p.t).toFixed(2) + ' ' + ty(p[key]).toFixed(2)).join(' ');
  const text = (textX, textY, content, extra = '') =>
    `<text x="${textX}" y="${textY}" ${extra}>${content}</text>`;
  const horizontal = (value) =>
    `<path d="M${x} ${ty(value)}h${w}" stroke="#dce5eb"/>` + text(x - 10, ty(value) + 5, value, 'text-anchor="end"');
  const vertical = (value) =>
    `<path d="M${tx(value)} ${y}v${h}" stroke="#dce5eb"/>` + text(tx(value), y + h + 22, value, 'text-anchor="middle"');
  return text(x, y - 16, title, 'font-weight="600" font-size="19"')
    + xTicks.map(vertical).join('') + yTicks.map(horizontal).join('')
    + `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="none" stroke="#77909e"/>`
    + curves.map(({ curve }, i) =>
      `<path d="${path(curve)}" stroke="${palette[i]}" fill="none" stroke-width="2.6"/>`).join('')
    + text(x + w, y + h + 22, 's', 'dx="18"');
}

const raises = segments.filter(({ phase }) => phase === 'raise');
const releases = segments.filter(({ phase }) => phase === 'release');
const legend = palette.slice(0, raises.length).map((color, i) => {
  const x = 74 + i * 112;
  return `<path d="M${x} 118h24" stroke="${color}" stroke-width="3"/><text x="${x + 32}" y="123">A${i + 1} / R${i + 1}</text>`;
}).join('');
const raiseTicks = usePrimary ? [0, 0.1, 0.2, 0.3, 0.4, 0.5] : [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6];
const releaseTicks = usePrimary ? [0, 0.5, 1, 1.5, 2] : [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.2];
function axisTicks(curves, key, step) {
  const values = curves.flatMap(({ curve }) => curve.map((row) => row[key]));
  const first = Math.floor(Math.min(...values) / step);
  const last = Math.max(first + 1, Math.ceil(Math.max(...values) / step));
  return Array.from({ length: last - first + 1 }, (_, i) => Number(((first + i) * step).toFixed(4)));
}
const subtitle = usePrimary
  ? `动作层切换前最后一条采样对齐 · 双通道 XYZ、XYZW 与 FOV 相同 ${dualCameraComparison.sameAll}/${samples.length} 条`
  : '每段从动作层切换前最后一条采样对齐 · 2,104 条 primary_match = false';
const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1300 987" width="1300" height="987" role="img" aria-labelledby="title">
<rect width="1300" height="987" fill="#fafcfd"/>
<g font-family="Microsoft YaHei, sans-serif" fill="#163044" font-size="15">
<text id="title" x="72" y="48" font-size="32" font-weight="700">${usePrimary ? '主相机' : '控制器相机'}举枪与恢复曲线</text>
<text x="72" y="82" font-size="18">${subtitle}</text>
${legend}
${chart(72, 177, '举枪 · get_FOV 原值', raises, 'fov', raiseTicks, [24, 28, 32, 36, 40, 44])}
${chart(702, 177, '收枪 · get_FOV 原值', releases, 'fov', releaseTicks, [24, 28, 32, 36, 40, 44])}
${chart(72, 435, '举枪 · 角色相对水平距离变化', raises, 'horizontalDelta', raiseTicks, usePrimary ? axisTicks(raises, 'horizontalDelta', 0.05) : [-1.4, -1, -0.6, -0.2, 0.2])}
${chart(702, 435, '收枪 · 角色相对水平距离变化', releases, 'horizontalDelta', releaseTicks, usePrimary ? axisTicks(releases, 'horizontalDelta', 0.15) : [-0.2, 0.2, 0.6, 1.0])}
${chart(72, 693, '举枪 · 与起点的四元数夹角（°）', raises, 'angleDeg', raiseTicks, usePrimary ? axisTicks(raises, 'angleDeg', 3) : [0, 1, 2, 3, 4])}
${chart(702, 693, '收枪 · 与起点的四元数夹角（°）', releases, 'angleDeg', releaseTicks, usePrimary ? axisTicks(releases, 'angleDeg', 15) : [0, 5, 10, 15, 20])}
<text x="72" y="948">横轴为累计 game_delta 的候选秒数。${usePrimary ? '放下枪时相机也在转动。' : 'R3 在 A4 前中断，R4 与换弹重叠。'}位置 XYZ 和旋转 XYZW 见逐样本 CSV。</text>
</g></svg>`;
write(`${curveName}.svg`, svg + '\n');
