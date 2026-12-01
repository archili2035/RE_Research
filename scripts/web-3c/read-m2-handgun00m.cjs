const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createHash } = require('node:crypto');
const MotionMath = require('../../docs/player/math.js');

const ids = [6040, 5500, 5505];
const evidence = 'runtime/web-3c-m2-handgun00m.tmp';
const captureSource = 'web-3c/captures/re9_3c_capture_20261130T163608Z_1.json';
const baseSource = 'docs/player/motions.js';
const extraSource = 'docs/player/motions-extra.js';
const motionSource = 'natives/stm/animation/ch/ch01/ch0100/motlist/ch0100_handgun00m.motlist.1047';
const jointMapSource = 'reports/phase2/parsed/cp_a0jointmap_forconvert.jmap.28.json';
const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const hash = (file) => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const distanceXZ = (a, b) => Math.hypot(a[0] - b[0], a[2] - b[2]);
const angle = ([x, y, z, w]) => 2 * Math.atan2(Math.hypot(x, y, z), Math.abs(w)) * 180 / Math.PI;
const distance = (a, b) => Math.hypot(...a.map((value, i) => value - b[i]));
const input = path.join(evidence, 'local-tracks.json');
const decoded = readJson(input);
assert.deepEqual([...decoded.clips.map(({ id }) => id)].sort(), [...ids].sort());
assert.equal(hash(decoded.source), decoded.sha256);
const jointNames = new Map(readJson(jointMapSource).Groups.find(({ ID }) => ID === 0).Joints
  .filter(({ Name }) => Name !== '?').map(({ Hash, Name }) => [Hash, Name]));
const trackName = (clip, track) => clip.bones[track.bone]?.name ?? jointNames.get(track.hash) ?? null;

function windows(capture, id) {
  const byLayer = new Map();
  for (const [i, sample] of capture.samples.entries()) {
    for (const layer of sample.layers.filter((layer) => layer.get_MotionID === id)) {
      const key = `${layer.index}/${layer.get_MotionBankID}`;
      const intervals = byLayer.get(key) ?? [];
      const current = intervals.at(-1);
      if (current?.at(-1)?.i === i - 1) current.push({ i, layer });
      else intervals.push([{ i, layer }]);
      byLayer.set(key, intervals);
    }
  }
  const state = (s) => s && ({
    sample: s.sample_index,
    layer0: s.layers[0] && [s.layers[0].get_MotionBankID, s.layers[0].get_MotionID],
    layer3: s.layers[3] && [s.layers[3].get_MotionBankID, s.layers[3].get_MotionID],
    layer8: s.layers[8] && [s.layers[8].get_MotionBankID, s.layers[8].get_MotionID],
  });
  return [...byLayer.values()].flat().map((interval) => {
    const first = interval[0], last = interval.at(-1);
    return {
      first: capture.samples[first.i].sample_index, last: capture.samples[last.i].sample_index,
      count: interval.length, bank: first.layer.get_MotionBankID, layer: first.layer.index,
      startFrame: first.layer.get_Frame, lastFrame: last.layer.get_Frame,
      maxFrame: Math.max(...interval.map(({ layer }) => layer.get_Frame)),
      endFrames: [...new Set(interval.map(({ layer }) => layer.get_EndFrame))],
      blendReadings: [...new Set(interval.map(({ layer }) => layer.get_BlendRate))],
      wraps: interval.slice(1).flatMap(({ i, layer }, j) => {
        const previous = interval[j].layer.get_Frame;
        return layer.get_Frame < previous ? [{ sample: capture.samples[i].sample_index, previous, next: layer.get_Frame }] : [];
      }),
      before: state(capture.samples[first.i - 1]), firstState: state(capture.samples[first.i]),
      lastState: state(capture.samples[last.i]), after: state(capture.samples[last.i + 1]),
    };
  }).sort((a, b) => a.first - b.first);
}

function span(channel, magnitude) {
  if (!channel) return null;
  const sizes = channel.values.map(magnitude);
  const max = Math.max(...sizes);
  return {
    keys: sizes.length, firstFrame: channel.frames[0], lastFrame: channel.frames.at(-1),
    first: channel.values[0], last: channel.values.at(-1),
    firstMagnitude: sizes[0], lastMagnitude: sizes.at(-1),
    max, maxAtFrame: channel.frames[sizes.indexOf(max)],
  };
}

function runStop(clip, captureWindows) {
  // Integer MOT frames. A track FPS of zero falls back to the clip-header FPS.
  const channel = (track) => track && ({
    times: track.frames.map((frame) => frame * clip.fps / (track.fps || clip.fps)),
    values: track.values,
  });
  const motion = { ...clip, tracks: clip.tracks.filter(({ bone }) => bone >= 0).map((track) => ({
    bone: track.bone, position: channel(track.position), rotation: channel(track.rotation), scale: channel(track.scale),
  })) };
  const at = new Map(clip.bones.map(({ name }, i) => [name, i]));
  const footTargets = ['L_Leg_IK', 'R_Leg_IK'].map((name) => {
    const track = clip.tracks.find((track) => trackName(clip, track) === name);
    assert.ok(track?.position);
    return channel(track.position);
  });
  const rootStart = MotionMath.pose(motion, 0)[at.get('root')].p;
  const raw = Array.from({ length: clip.frames + 1 }, (_, frame) => {
    const pose = MotionMath.pose(motion, frame);
    const position = (name) => pose[at.get(name)].p;
    const root = position('root');
    return { frame, timeS: frame / clip.fps, root,
      rootDelta: root.map((value, i) => value - rootStart[i]),
      toes: { L: position('L_Leg_Toes'), R: position('R_Leg_Toes') },
      ankles: { L: position('L_Leg_Ankle'), R: position('R_Leg_Ankle') },
      footTargetsLocal: {
        L: MotionMath.sample(footTargets[0], frame, []),
        R: MotionMath.sample(footTargets[1], frame, []),
      } };
  });
  const heights = raw.flatMap(({ toes }) => [toes.L[1], toes.R[1]]);
  const floorM = Math.min(...heights);
  let accumulated = 0;
  const samples = raw.map((sample, i) => {
    const { toes, root } = sample;
    const previous = raw[i - 1];
    const distance = previous ? distanceXZ(root, previous.root) : 0;
    accumulated += distance;
    const toeSpeed = previous && {
      L: distanceXZ(toes.L, previous.toes.L) * clip.fps,
      R: distanceXZ(toes.R, previous.toes.R) * clip.fps,
    };
    const nearFloor = (['L', 'R']).filter((side) => toes[side][1] <= floorM + 0.022);
    const slowNearFloor = toeSpeed ? nearFloor.filter((side) => toeSpeed[side] <= 0.8) : [];
    return { ...sample, rootDistanceXZ: distanceXZ(root, rootStart), rootPathXZ: accumulated,
      rootSpeedMps: previous && distance * clip.fps, toeSpeed, nearFloor, slowNearFloor };
  });
  const end = samples.at(-1);
  const stableFrame = samples.find(({ frame }) => samples.slice(frame)
    .every(({ root }) => distanceXZ(root, end.root) <= 0.001)).frame;
  const summarize = (field) => {
    const intervals = [];
    for (const frame of samples) {
      const value = frame[field].join('') || 'none';
      const last = intervals.at(-1);
      if (last?.value === value) last.last = frame.frame;
      else intervals.push({ first: frame.frame, last: frame.frame, value });
    }
    return intervals;
  };
  assert.ok(samples.every(({ root, toes }) => [...root, ...toes.L, ...toes.R].every(Number.isFinite)));
  const captureLastFrames = captureWindows.map(({ last, lastFrame }) => {
    const root = MotionMath.pose(motion, lastFrame)[at.get('root')].p;
    const distance = distanceXZ(root, rootStart);
    return { sample: last, frame: lastFrame, rootDistanceXZ: distance, fractionOfFullXZ: distance / end.rootDistanceXZ };
  });
  return { rootStart, rootEnd: end.root, displacement: end.rootDelta, distanceXZ: end.rootDistanceXZ,
    pathXZ: end.rootPathXZ, stableFrame, floorM, nearFloor: summarize('nearFloor'), slowNearFloor: summarize('slowNearFloor'),
    anchors: [0, 4, 6, 8, 10, 14, 18, 20, 22, 23, 24, 30, 32, 40, 60, clip.frames].map((frame) => samples[frame]),
    captureLastFrames,
    samples };
}

function browserList(file, variable) {
  const context = { window: {} };
  vm.runInNewContext(fs.readFileSync(file, 'utf8'), context, { filename: file });
  return context.window[variable];
}

const capture = readJson(captureSource);
const browserBase = browserList(baseSource, 'MOTION_DATA');
const browserExtra = browserList(extraSource, 'MOTION_EXTRA_DATA');
const browserMatches = (list, id) =>
  list.clips.filter((clip) => clip.id === id).map(({ bank, id, name }) => ({ bank, id, name }));
const effectiveFile = readJson('reports/phase2/effective_files.json').find(({ Path }) => Path === motionSource);
assert.ok(effectiveFile);
const clips = ids.map((id) => {
  const clip = decoded.clips.find((clip) => clip.id === id);
  const coverage = {
    declaredBones: clip.declaredBones, resolvedSkeletonBones: clip.bones.length, tracks: clip.tracks.length,
    named: clip.tracks.filter(({ bone }) => bone >= 0).map(({ bone }) => clip.bones[bone].name),
    outsideSharedSkeleton: clip.tracks.filter(({ bone }) => bone < 0)
      .map((track) => ({ hash: track.hash, sourceIndex: track.sourceIndex, jointMapName: trackName(clip, track) })),
    channels: Object.fromEntries(['position', 'rotation', 'scale'].map((name) =>
      [name, clip.tracks.filter((track) => track[name]).length])),
  };
  const data = {
    id, name: clip.name, slot: clip.slot, switch: clip.switch, catalogOffset: clip.catalogOffset, fps: clip.fps, frames: clip.frames,
    clipDurationS: clip.frames / clip.fps, attributes: clip.attributes, motionListFlags: clip.motionListFlags,
    jointMaskId: clip.jointMaskId, coverage, embedded: clip.embedded,
    captureWindows: windows(capture, id),
    browserBase: browserMatches(browserBase, id), browserExtra: browserMatches(browserExtra, id),
  };
  if (id !== 6040) return { ...data, runStop: runStop(clip, data.captureWindows) };
  const localDelta = clip.tracks.map((track) => ({
    name: trackName(clip, track), hash: track.hash,
    position: span(track.position, (value) => Math.hypot(...value)), rotation: span(track.rotation, angle),
    loopTranslationError: track.position && distance(track.position.values[0], track.position.values.at(-1)),
    loopRotationErrorDeg: track.rotation && angle(MotionMath.mul(
      track.rotation.values[0].map((value, i) => i < 3 ? -value : value), track.rotation.values.at(-1))),
  }));
  return { ...data, localDelta, hipBindPosition: clip.bones.find(({ name }) => name === 'Hip').position };
});
const output = path.join(evidence, 'readback.json');
fs.writeFileSync(output, JSON.stringify({
  source: { path: motionSource, package: effectiveFile.Pak, local: decoded.source, sha256: decoded.sha256, catalog: decoded.catalog },
  jointMap: { path: jointMapSource, sha256: hash(jointMapSource), group: 0 },
  capture: { path: captureSource, sha256: hash(captureSource), version: capture.version, samples: capture.samples.length },
  browserBase: { path: baseSource, sha256: hash(baseSource), clips: browserBase.clips.length },
  browserExtra: { path: extraSource, sha256: hash(extraSource), clips: browserExtra.clips.length },
  samples: { coordinate: 'MOT source XYZ; root and toes evaluated by local transforms + FK; IK target channels remain local',
    interpolation: 'MotionMath linear positions and quaternion spherical interpolation; integer source frames incl. endpoint',
    supportHeuristic: 'Near floor = toe within 0.022 m of common minimum Y; slow near floor <= 0.8 m/s horizontal; geometric cue only' },
  clips,
}, null, 2) + '\n');
console.log(`${output}: ${clips.length} motions; ${capture.samples.length} capture rows; ${browserExtra.clips.length} current extra clips`);
