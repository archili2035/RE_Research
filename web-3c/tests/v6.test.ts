import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { test } from 'node:test';
import { createContext, runInContext } from 'node:vm';
import { Matrix4, Quaternion, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import manifest from '../public/assets/clips.json' with { type: 'json' };
import routeJson from '../fixtures/route.replay.json' with { type: 'json' };
import cameraSource from '../src/camera-source.json' with { type: 'json' };
import { reDamping } from '../src/camera.ts';
import type { FeelConfig, GameEvent, InputSnapshot, LevelDefinition, ReplayTrace } from '../src/contracts.ts';
import { createInputBuffer, MAX_LOOK_EVENT_PX } from '../src/input.ts';
import { createTestRoom, defaultFeel, testRoom } from '../src/level.ts';
import { LEON_START_TRAVEL_M, raiseWeights, startLeg } from '../src/leon-locomotion.ts';
import { createLeonView } from '../src/leon-view.ts';
import type { LeonAssets } from '../src/leon-view.ts';
import { createRoutePlayback } from '../src/m7-replay.ts';
import { createPlayerView } from '../src/player-view.ts';
import { createSimulation } from '../src/simulation.ts';
import type { SimulationState } from '../src/simulation.ts';

const neutral = createInputBuffer().sample(0);
const floor = { id: 'floor', size: { x: 40, y: 0.2, z: 40 }, position: { x: 0, y: -0.1, z: 0 } };
const flat: LevelDefinition = {
  id: 'v6-flat', version: 1, spawn: { position: { x: 0, y: 0.025, z: 0 }, yawRad: 0 },
  render: [{ ...floor, kind: 'box', yawRad: 0 }], colliders: [{ id: 'floor', center: floor.position, size: floor.size, yawRad: 0 }],
  doors: [], targets: [],
};
const withMovement = (patch: Partial<Record<string, number>>): FeelConfig => ({
  ...defaultFeel,
  movement: { ...defaultFeel.movement, ...Object.fromEntries(Object.entries(patch).map(([key, value]) =>
    [key, { value: value!, source: 'test', evidence: 'tuned' as const, conditions: 'test' }])) },
});
const withCamera = (patch: Partial<Record<string, number>>): FeelConfig => ({
  ...defaultFeel,
  camera: { ...defaultFeel.camera, ...Object.fromEntries(Object.entries(patch).map(([key, value]) =>
    [key, { value: value!, source: 'test', evidence: 'tuned' as const, conditions: 'test' }])) },
});

async function drive(level: LevelDefinition, course: Partial<InputSnapshot>[], feel = defaultFeel) {
  const room = await createTestRoom(level, manifest, feel);
  const events: GameEvent[] = [];
  const step = createSimulation(room.initial, room.queries, {
    ...room.stages, sampleInput: (tick) => ({ ...neutral, ...course[tick - 1], tick }),
    publish(_state, _input, batch) { events.push(...batch); },
  });
  return { room, run: course.map(() => ({ state: step(), pose: room.readActionPose() })), events };
}

test('movement ramps the intended speed with accelS/decelS and the stop predicts the remaining travel', async () => {
  const course = [...Array.from({ length: 60 }, () => ({ moveY: 1 })), ...Array.from({ length: 40 }, () => ({}))];
  const { run } = await drive(flat, course);
  const speed = (i: number) => Math.hypot(run[i].state.character.velocity.x, run[i].state.character.velocity.z);
  const walk = defaultFeel.movement.walkSpeedMps.value;
  const ramp = Math.ceil(defaultFeel.movement.accelS.value * 60);
  assert.ok(speed(0) > 0 && speed(0) < walk / 4);
  assert.ok(Math.abs(speed(ramp) - walk) < 0.02, `reaches walk speed after ${ramp} steps`);
  assert.ok(speed(61) > 0.5 && speed(61) < walk, 'decelerates instead of stopping');
  assert.ok(speed(60 + ramp + 1) < 1e-3);
  const stop = run[60].pose.walk.transition;
  assert.equal(stop?.kind, 'stop');
  assert.ok(Math.abs(stop!.remainM - walk * defaultFeel.movement.decelS.value / 2) < 0.02);
  const start = run[0].pose.walk.transition;
  assert.equal(start?.kind, 'start');
  assert.equal(start!.dir, 0);
  assert.equal(start!.leg, startLeg(0));
  const lastStart = run.findLastIndex(({ pose }) => pose.walk.transition?.kind === 'start');
  assert.ok(run[lastStart].pose.walk.transition!.distanceM < LEON_START_TRAVEL_M[start!.leg][0]);
});

test('a direction press and release between ticks is sampled once', () => {
  const input = createInputBuffer();
  input.keyDown('KeyW', false);
  input.keyUp('KeyW');
  assert.equal(input.sample(1).moveY, 1);
  assert.equal(input.sample(2).moveY, 0);

  input.keyDown('KeyA', false);
  input.keyDown('KeyD', false);
  input.keyUp('KeyD');
  assert.equal(input.sample(3).moveX, -1, 'held input takes priority on the same axis');
  input.keyUp('KeyA');
  assert.equal(input.sample(4).moveX, 0);

  input.keyDown('KeyS', false);
  input.keyUp('KeyS');
  input.clear();
  assert.equal(input.sample(5).moveY, 0, 'clearing focus discards pending taps');
});

test('lowered WASD taps finish turning to the captured camera-relative heading', async () => {
  const cases = [
    { input: { moveY: 1 }, offset: 0, camera: Math.PI - 0.01 },
    { input: { moveY: 1 }, offset: 0, camera: Math.PI + 0.01 },
    { input: { moveX: -1 }, offset: Math.PI / 2, camera: Math.PI - 0.01 },
    { input: { moveY: -1 }, offset: Math.PI, camera: 0.1 },
    { input: { moveX: 1 }, offset: -Math.PI / 2, camera: Math.PI - 0.01 },
  ];
  const angle = (radians: number) => Math.atan2(Math.sin(radians), Math.cos(radians));
  const lookRate = defaultFeel.camera.lookRadPerPx.value;

  for (const { input, offset, camera } of cases) {
    const course = [
      ...Array.from({ length: 4 }, () => ({ lookDeltaX: -camera / (4 * lookRate) })),
      input,
      { lookDeltaX: 200 },
      ...Array.from({ length: 35 }, () => ({})),
    ];
    const { run } = await drive(flat, course);
    const before = run[3].state;
    const end = run.at(-1)!.state;
    const goal = angle(before.camera.yawRad + offset);
    const side = Math.sign(angle(goal - before.character.yawRad));
    const turnSteps = run.slice(4).map(({ state }, i) => angle(state.character.yawRad - run[i + 3].state.character.yawRad));
    assert.ok(Math.abs(angle(end.character.yawRad - goal)) < 1e-7);
    assert.ok(turnSteps.every((step) => side * step >= -1e-7), 'the turn keeps its direction after release');
    assert.ok(Math.abs(turnSteps[1]) > 0.01, 'the body is still turning after release');
    assert.ok(Math.abs(angle(end.camera.yawRad - before.camera.yawRad)) > 0.1, 'the camera moved after the tap');
    const afterRelease = run[8].state.character.position;
    assert.ok(Math.hypot(end.character.position.x - afterRelease.x, end.character.position.z - afterRelease.z) < 0.001,
      'finishing the turn does not prolong travel');
  }

  const { run } = await drive(flat, [
    ...Array.from({ length: 4 }, () => ({ lookDeltaX: -(Math.PI - 0.01) / (4 * lookRate) })),
    { moveY: 1 }, {}, { moveX: -1 },
    ...Array.from({ length: 35 }, () => ({})),
  ]);
  const lastGoal = run[5].state.camera.yawRad + Math.PI / 2;
  assert.ok(Math.abs(angle(run.at(-1)!.state.character.yawRad - lastGoal)) < 1e-7,
    'a new tap supersedes an unfinished turn');
});

test('walkFacesCamera keeps the heading on the camera, starts by local direction and turns in place past 60°', async () => {
  const feel = withMovement({ walkFacesCamera: 1 });
  const course: Partial<InputSnapshot>[] = [
    ...Array.from({ length: 40 }, () => ({ moveX: 1 })),        // 向右侧移，角色朝向保持与镜头一致 / strafe right: heading stays on the camera
    ...Array.from({ length: 40 }, () => ({})),
    { lookDeltaX: (Math.PI / 2) / defaultFeel.camera.lookRadPerPx.value }, // 镜头向右转 90° / camera swings 90° right
    ...Array.from({ length: 120 }, () => ({})),
  ];
  const { run } = await drive(flat, course, feel);
  assert.ok(Math.abs(run[39].state.character.yawRad) < 1e-6, 'faces the camera while strafing');
  assert.equal(run[0].pose.walk.transition?.dir, 3, 'right-strafe start');
  const turn = run[81].pose.walk.turn ?? run[82].pose.walk.turn;
  assert.ok(turn, 'in-place turn starts');
  assert.equal(turn!.clip, 315, 'R90');
  assert.ok(Math.abs(run[200].state.character.yawRad + Math.PI / 2) < 0.03, 'finishes the turn');
});

test('stopped stance feet settle to full support', async () => {
  // 即时停止（关闭减速）会在触地窗口内各个时点停下。任何仍着地的脚都必须过渡到稳定支撑。
  // Instant stops (no deceleration) land at every point of the contact window; any foot kept planted must settle.
  const { accelS: _a, decelS: _d, ...instant } = defaultFeel.movement;
  void _a; void _d;
  let planted = 0;
  for (let walking = 40; walking <= 60; walking += 1) {
    const course = [...Array.from({ length: 40 }, () => ({ aimHeld: true })),
      ...Array.from({ length: walking }, () => ({ aimHeld: true, moveY: 1 })), ...Array.from({ length: 30 }, () => ({ aimHeld: true }))];
    const { run } = await drive(flat, course, { ...defaultFeel, movement: instant });
    const plants = run.at(-1)!.pose.walk.plants.filter(Boolean);
    planted += plants.length;
    assert.ok(plants.every((plant) => plant!.weight > 0.99), `${walking}: ${JSON.stringify(plants.map((p) => p!.weight))}`);
  }
  assert.ok(planted > 0);
});

test('raise clips blend by the heading change and the shot needs a clear muzzle line', async () => {
  assert.deepEqual(raiseWeights(0), [0, 0, 1, 0, 0]);
  assert.deepEqual(raiseWeights(Math.PI / 2), [0, 0, 0, 1, 0]);
  assert.deepEqual(raiseWeights(-Math.PI).map((w) => +w.toFixed(6)), [1, 0, 0, 0, 0]);
  assert.deepEqual(raiseWeights(Math.PI / 4).map((w) => +w.toFixed(6)), [0, 0, 0.5, 0.5, 0]);
  // 即使镜头能越过柱子看见靶标，枪口与靶标之间的柱子也会挡住子弹。
  // A post between muzzle and target blocks the bullet even when the camera sees the target past it.
  const post = { id: 'post', center: { x: 0.19, y: 1.45, z: -1.2 }, size: { x: 0.06, y: 0.4, z: 0.1 }, yawRad: 0 };
  const face = { id: 'face', center: { x: 0, y: 1.45, z: -6 }, size: { x: 2, y: 2, z: 0.1 }, yawRad: 0 };
  const level: LevelDefinition = { ...flat, id: 'v6-shot', colliders: [...flat.colliders, post, face],
    render: [...flat.render, ...[post, face].map(({ id, center, size }) => ({ id, kind: 'box' as const, position: center, size, yawRad: 0 }))],
    targets: [{ id: 'target', colliderId: 'face', interactionRangeM: 14 }] };
  const room = await createTestRoom(level, manifest, withMovement({ holdYawOffsetRad: 0 }));
  const state = { ...room.initial, character: { ...room.initial.character, yawRad: 0 } } as SimulationState;
  const hit = room.resolveShot({ ...state, camera: { ...state.camera, position: { x: 0.5, y: 1.6, z: 1.5 }, yawRad: 0, pitchRad: 0 } });
  assert.equal(hit?.colliderId, 'post');
});

test('doors open only from the lowered stance and big pointer-lock jumps are dropped', async () => {
  const buffer = createInputBuffer();
  buffer.look(MAX_LOOK_EVENT_PX + 1, 0);
  buffer.look(10, -4);
  const sample = buffer.sample(1);
  assert.deepEqual([sample.lookDeltaX, sample.lookDeltaY], [10, -4]);
  const spawn = { position: { x: 9.25, y: 0.025, z: 0.65 }, yawRad: Math.PI };
  const course = [...Array.from({ length: 40 }, () => ({ aimHeld: true })), { aimHeld: true, interactPressed: true },
    ...Array.from({ length: 30 }, () => ({})), { interactPressed: true }];
  const room = await createTestRoom({ ...testRoom, spawn }, manifest);
  const events: string[] = [];
  const step = createSimulation(room.initial, room.queries, {
    ...room.stages, sampleInput: (tick) => ({ ...neutral, ...course[tick - 1], tick }),
    publish(_state, _input, batch) { events.push(...batch.filter(({ type }) => type === 'door.changed').map(({ tick }) => String(tick))); },
  });
  course.forEach(() => step());
  assert.deepEqual(events, [String(course.length)]);
});

test('seek restores keyframes and matches a linear replay at the same tick', async () => {
  const route = routeJson as ReplayTrace;
  const linearRoom = await createTestRoom(testRoom, manifest);
  const linear = createRoutePlayback(route, linearRoom, defaultFeel, () => {});
  const targetTick = 523;
  while (linear.state.tick < targetTick) linear.step();
  const seekRoom = await createTestRoom(testRoom, manifest);
  const seeking = createRoutePlayback(route, seekRoom, defaultFeel, () => {});
  while (!seeking.done) seeking.step();
  const sought = seeking.seek(targetTick);
  assert.deepEqual(sought, linear.state);
  assert.deepEqual(seekRoom.readActionPose(), linearRoom.readActionPose());
  assert.deepEqual(seeking.trace().events, linear.trace().events);
  seeking.seek(route.inputs.length);
  assert.equal(seeking.trace().events.length, route.events.length);
});

test('source camera profile keeps clearance, times the Hold curve and widens the field when pushed in', async () => {
  assert.ok(Math.abs(reDamping([0.1, 0.9]) - (1 - Math.pow(0.1, (1 / 60) / 0.1))) < 1e-12);
  const feel = withCamera({ cameraProfile: 1 });
  const course: Partial<InputSnapshot>[] = [
    ...Array.from({ length: 392 }, () => ({ moveY: 1 })), ...Array.from({ length: 30 }, () => ({})),
    ...Array.from({ length: 30 }, () => ({ lookDeltaX: -Math.PI / (2 * 30 * defaultFeel.camera.lookRadPerPx.value) })),
    ...Array.from({ length: 60 }, () => ({ aimHeld: true })),
  ];
  const { room, run } = await drive(testRoom, course, feel);
  const radius = cameraSource.normal.collision.radiusM;
  for (const { state } of run) {
    const p = state.camera.position;
    const clearance = Math.min(...testRoom.colliders.map(({ center, size }) => Math.hypot(
      Math.max(0, Math.abs(p.x - center.x) - size.x / 2), Math.max(0, Math.abs(p.y - center.y) - size.y / 2),
      Math.max(0, Math.abs(p.z - center.z) - size.z / 2))));
    assert.ok(clearance >= radius - 1e-3, `clearance ${clearance} at ${state.tick}`);
    assert.ok(Number.isFinite(state.camera.verticalFovRad) && state.camera.nearClipM! > 0);
  }
  const horizontal = 2 * Math.atan(Math.tan(63 * Math.PI / 360) / (16 / 9));
  const open = await drive(flat, Array.from({ length: 30 }, () => ({})), feel);
  const clear = open.run.at(-1)!;
  assert.equal(clear.state.camera.obstructed, false);
  assert.ok(Math.abs(clear.state.camera.verticalFovRad - horizontal) < 1e-6, 'FOV 63 read as horizontal at 16:9');
  assert.ok(Math.abs(clear.state.camera.nearClipM! - cameraSource.normal.fov.nearClipM) < 1e-6);
  // Hold 输入沿 0.5 秒的计时曲线过渡，30 个模拟步后达到 Hold 距离。
  // Hold input: 0.5 s timed curve, so 30 steps reach the Hold distance.
  const aimed = await drive(flat, Array.from({ length: 40 }, () => ({ aimHeld: true })), feel);
  const half = aimed.run[14].state.camera.position;
  const end = aimed.run[39].state.camera.position;
  const start = clear.state.camera.position;
  assert.ok(Math.hypot(half.x - start.x, half.z - start.z) > 0.05 && Math.hypot(end.x - start.x, end.z - start.z) > Math.hypot(half.x - start.x, half.z - start.z));
  const pushed = run.filter(({ state }) => state.camera.obstructed).map(({ state }) => state.camera.verticalFovRad);
  assert.ok(pushed.length && Math.max(...pushed) > horizontal + 0.01, 'avoid FOV widens the field');
  void room;
});

const extraMotions = new URL('../../docs/player/motions-extra.js', import.meta.url);
function loadLeonAssets() {
  const context = createContext({ window: {} }) as unknown as LeonAssets & { window: LeonAssets };
  const files = ['model.js', 'motions.js', 'masks.js', 'math.js', 'skinning.js'];
  if (existsSync(extraMotions)) files.push('motions-extra.js');
  for (const file of files) {
    runInContext(readFileSync(new URL(`../../docs/player/${file}`, import.meta.url), 'utf8'), context, { filename: file });
  }
  return { ...context.window, MotionMath: context.MotionMath, LeonSkinning: context.LeonSkinning };
}

test('Leon low-gun idle uses VerB and retains the older and no-extra fallbacks', async () => {
  const assets = loadLeonAssets();
  const idleSteps = 48, walkSteps = 120, stopSteps = 228, settledSteps = 24, raiseSteps = 40;
  const start = idleSteps + 1;
  const stop = idleSteps + walkSteps + 1;
  const raise = stop + stopSteps + settledSteps;
  const course = Array.from({ length: raise + raiseSteps - 1 }, (_, i) => ({
    moveY: i + 1 >= start && i + 1 < stop ? 1 : 0,
    aimHeld: i + 1 >= raise,
  }));
  const { run } = await drive(flat, course);
  const at = (tick: number) => run[tick - 1];
  const localHip = (view: ReturnType<typeof createLeonView>) =>
    view.readJoint('root')!.invert().multiply(view.readJoint('Hip')!);
  type Motion = LeonAssets['MOTION_DATA']['clips'][number];
  const expectHip = (view: ReturnType<typeof createLeonView>, clip: Motion, tick: number, time: number) => {
    view.draw(at(tick).pose);
    const index = clip.bones.findIndex(({ name }) => name === 'Hip');
    const track = clip.tracks.find(({ bone }) => bone === index)!;
    const bone = clip.bones[index];
    const actual = localHip(view);
    const position = new Vector3().fromArray(assets.MotionMath.sample(track.position, time, bone.position));
    const rotation = new Quaternion().fromArray(assets.MotionMath.sample(track.rotation, time, bone.rotation, true)).normalize();
    assert.ok(new Vector3().setFromMatrixPosition(actual).distanceTo(position) < 1e-6, clip.name);
    assert.ok(new Quaternion().setFromRotationMatrix(actual).normalize().angleTo(rotation) < 1e-6, clip.name);
  };
  const noExtras = createLeonView({ ...assets, MOTION_EXTRA_DATA: undefined });
  const ready = assets.MOTION_DATA.clips.find(({ bank, id }) => bank === 100 && id === 140)!;
  expectHip(noExtras, ready, idleSteps, 0);
  for (const tick of [start + 30, stop + 20, raise + 27]) {
    noExtras.draw(at(tick).pose);
    assert.ok(noExtras.readSkin().bounds);
  }

  const extra = assets.MOTION_EXTRA_DATA;
  if (!extra) return;
  const idleB = extra.clips.find(({ bank, id }) => bank === 200 && id === 1);
  const idleA = extra.clips.find(({ bank, id }) => bank === 200 && id === 0);
  if (!idleB || !idleA) return;
  const preferred = createLeonView(assets);
  const fallback = createLeonView({
    ...assets,
    MOTION_EXTRA_DATA: { clips: extra.clips.filter((clip) => clip !== idleB) },
  });
  for (const tick of [idleSteps, raise - 1]) {
    assert.equal(at(tick).pose.walk.transition, null);
    expectHip(preferred, idleB, tick, 0);
    expectHip(fallback, idleA, tick, at(tick).pose.clockS % idleA.duration);
  }
  assert.equal(at(start).pose.walk.transition?.kind, 'start');
  assert.equal(at(stop).pose.walk.transition?.kind, 'stop');
  assert.equal(at(raise).pose.clip, 'raise');
  assert.equal(at(raise + 27).state.action.phase, 'aiming');
  for (const view of [fallback, preferred]) {
    view.draw(at(raise + 27).pose);
  }
  assert.deepEqual(preferred.readJoint('R_Arm_Hand')!.elements, fallback.readJoint('R_Arm_Hand')!.elements);

  const out = process.env.LEON_IDLE_EVIDENCE;
  if (out) {
    const joints = ['Hip', 'L_Arm_Clavicle', 'R_Arm_Clavicle', 'L_Arm_Upper', 'R_Arm_Upper',
      'L_Arm_Hand', 'R_Arm_Hand', 'L_Leg_Toes', 'R_Leg_Toes'];
    const measure = (view: typeof preferred) => {
      const player = createPlayerView(view);
      return run.map(({ state, pose }) => {
        const { character, camera, tick } = state;
        player.draw(character.position, character.yawRad, pose, camera.position);
        const inverseRoot = player.root.matrixWorld.clone().invert();
        return {
          tick, character, camera, lift: pose.lift, transition: pose.walk.transition,
          joints: Object.fromEntries(joints.map((name) => {
            const world = view.readJoint(name)!;
            const local = inverseRoot.clone().multiply(world);
            return [name, { position: new Vector3().setFromMatrixPosition(world).toArray(),
              rotation: new Quaternion().setFromRotationMatrix(local).normalize().toArray() }];
          })),
        };
      });
    };
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, JSON.stringify({ start, stop, raise, idleCaution: measure(fallback), idleVerB: measure(preferred) }) + '\n');
  }
});

const breathBones = ['root', 'Hip', 'Spine_0', 'Spine_1', 'Spine_2', 'L_Arm_Clavicle', 'R_Arm_Clavicle',
  'L_Arm_Hand', 'R_Arm_Hand', 'L_Leg_Toes', 'R_Leg_Toes', 'R_Wep'] as const;

function compareBreath() {
  const assets = loadLeonAssets();
  const extra = assets.MOTION_EXTRA_DATA!;
  const clip = extra.clips.find(({ bank, id }) => bank === 200 && id === 6040);
  assert.ok(clip, '6040 is exported with the local extra clips');
  const old = { ...assets, MOTION_EXTRA_DATA: { clips: extra.clips.filter((item) => item !== clip) } };
  const views = [old, assets].map((pack) => {
    const leon = createLeonView(pack);
    return { leon, player: createPlayerView(leon) };
  });
  const rotation = (matrix: Matrix4) => new Quaternion().setFromRotationMatrix(matrix).normalize();
  const track = clip.tracks.find(({ bone }) => clip.bones[bone].name === 'Spine_1')!.rotation!;
  const sourceDelta = (clockS: number) => new Quaternion().fromArray(assets.MotionMath.sample(
    track, clockS % clip.duration, [0, 0, 0, 1], true)).normalize();
  const close = (a: Matrix4, b: Matrix4, label: string) => {
    const error = Math.max(...a.elements.map((value, i) => Math.abs(value - b.elements[i])));
    assert.ok(error < 1e-6, `${label}, matrix difference ${error}`);
  };
  function sample({ state, pose }: Awaited<ReturnType<typeof drive>>['run'][number]) {
    const { character, camera } = state;
    const [before, after] = views.map(({ leon, player }) => {
      player.draw(character.position, character.yawRad, pose, camera.position);
      return Object.fromEntries(breathBones.map((name) => [name, leon.readJoint(name)!])) as Record<typeof breathBones[number], Matrix4>;
    });
    for (const name of ['root', 'Hip', 'L_Leg_Toes', 'R_Leg_Toes'] as const) {
      close(before[name], after[name], name);
    }
    const relativeHand = (joints: typeof after, name: 'L_Arm_Hand' | 'R_Wep') =>
      joints.R_Arm_Hand.clone().invert().multiply(joints[name]);
    close(relativeHand(before, 'L_Arm_Hand'), relativeHand(after, 'L_Arm_Hand'), 'two-hand grip');
    close(relativeHand(before, 'R_Wep'), relativeHand(after, 'R_Wep'), 'weapon socket');
    const spineLocal = (joints: typeof after) => rotation(joints.Spine_0.clone().invert().multiply(joints.Spine_1));
    return { tick: state.tick, state, pose, before, after, spineBefore: spineLocal(before), spineAfter: spineLocal(after) };
  }
  return { clip, sample, sourceDelta };
}

test('M5 6040 closes two loops and fades through low-gun start, stop, raise and lower', { skip: !existsSync(extraMotions) }, async () => {
  const { clip, sample, sourceDelta } = compareBreath();
  const start = 575, stop = 675, raise = 920, fire = 960, lower = 990, reload = 1012;
  const { run, events } = await drive(flat, Array.from({ length: reload + 94 }, (_, i) => {
    const tick = i + 1;
    return { moveY: tick >= start && tick < stop ? 1 : 0, aimHeld: tick >= raise && tick < lower,
      firePressed: tick === fire, reloadPressed: tick === reload };
  }));
  const at = (tick: number) => run[tick - 1];
  const observed = (tick: number) => sample(at(tick));
  const loopSteps = Math.round(clip.duration * 60);
  assert.equal(loopSteps, 274);
  for (const tick of [54, 54 + loopSteps]) {
    const { spineBefore, spineAfter, pose } = observed(tick);
    const delta = new Quaternion().slerp(sourceDelta(pose.clockS), 0.35);
    assert.ok(spineAfter.angleTo(spineBefore.clone().multiply(delta)) < 1e-6);
    assert.ok(spineAfter.angleTo(spineBefore) > 0.002);
  }
  for (const seam of [loopSteps, loopSteps * 2]) {
    assert.ok(observed(seam - 1).spineAfter.angleTo(observed(seam + 1).spineAfter) < 0.002, `loop seam ${seam}`);
  }
  assert.equal(at(start).pose.walk.transition?.kind, 'start');
  assert.equal(at(stop).pose.walk.transition?.kind, 'stop');
  assert.equal(at(raise).pose.clip, 'raise');
  assert.equal(at(lower).pose.clip, 'lower');
  const unchangedSpine = (tick: number) => {
    const { spineBefore, spineAfter } = observed(tick);
    assert.ok(spineBefore.angleTo(spineAfter) < 1e-6, `no breath at tick ${tick}`);
  };
  unchangedSpine(start + 50);
  unchangedSpine(raise + 16);
  unchangedSpine(lower + 17);
  for (const tick of [start - 1, start, start + 12, stop, stop + 25, raise - 1, raise, lower, reload, reload + 83, reload + 84]) {
    observed(tick);
  }
  assert.deepEqual(events.filter(({ type }) => type === 'weapon.fired' || type === 'ammo.committed')
    .map((event) => [event.tick, event.order, event.type, ...('magazine' in event ? [event.magazine, event.reserve] : [])]), [
    [fire + 4, 0, 'weapon.fired'], [fire + 4, 1, 'ammo.committed', 7, 16], [reload + 44, 0, 'ammo.committed', 8, 15],
  ]);

  const out = process.env.LEON_BREATH_EVIDENCE;
  if (out) {
    const keyframes = [[54, '呼吸第一轮'], [328, '呼吸第二轮'], [548, '第二次回绕'], [587, '起步'], [700, '停步'],
      [919, '站稳'], [935, '举枪'], [1004, '收枪'], [1095, '换弹尾段'], [1096, '换弹恢复']] as const;
    const samples = run.map(sample);
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, JSON.stringify({ clipDurationS: clip.duration, start, stop, raise, lower, reload, keyframes, samples, events }) + '\n');
  }
});

// v0.2 callbacks 1774–1803 show L8 0/6040 together with L3 100/1200.
test('M5 6040 overlaps the tail of ordinary reload and leaves the weapon and ammo events intact', { skip: !existsSync(extraMotions) }, async () => {
  const { sample, sourceDelta } = compareBreath();
  const lower = 65, reload = 85;
  const { run, events } = await drive(flat, Array.from({ length: reload + 84 }, (_, i) => {
    const tick = i + 1;
    return { aimHeld: tick < lower, firePressed: tick === 37, reloadPressed: tick === reload };
  }));
  const finish = reload + 84;
  const at = (tick: number) => sample(run[tick - 1]);
  const middle = at(reload + 44);
  assert.equal(middle.state.action.phase, 'reloading');
  assert.ok(middle.spineBefore.angleTo(middle.spineAfter) < 1e-6);
  const tail = Array.from({ length: 8 }, (_, i) => at(finish - 8 + i));
  for (const { state, pose, spineBefore, spineAfter } of tail) {
    assert.equal(state.action.phase, 'reloading');
    assert.equal(state.action.aiming, false);
    const weight = 0.35 * (1 - 10 * (1 - pose.progress));
    const expected = new Quaternion().slerp(sourceDelta(pose.clockS), weight).angleTo(new Quaternion());
    assert.ok(Math.abs(spineBefore.angleTo(spineAfter) - expected) < 1e-6);
  }
  const recovered = at(finish);
  assert.equal(recovered.state.action.phase, 'ready');
  const last = tail.at(-1)!;
  const handoff = Math.abs(last.spineAfter.angleTo(recovered.spineAfter) - last.spineBefore.angleTo(recovered.spineBefore));
  assert.ok(handoff < 0.003, `breathing changes reload recovery by ${handoff} rad`);
  assert.ok(tail.some(({ spineBefore, spineAfter }) => spineBefore.angleTo(spineAfter) > 0.001));
  assert.deepEqual(events.filter(({ type }) => type === 'ammo.committed').map(({ tick, magazine, reserve }) =>
    [tick, magazine, reserve]), [[41, 7, 16], [reload + 44, 8, 15]]);
  const out = process.env.LEON_BREATH_OVERLAP;
  if (out) {
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, JSON.stringify({ middle, tail, recovered, handoff, events }, null, 2) + '\n');
  }
});

test('v6 Leon layers: starts, stops, angled raise, 161, reload torso add and weapon clips', { skip: !existsSync(extraMotions) }, async () => {
  const assets = loadLeonAssets();
  const glb = readFileSync(new URL('../../docs/player/wp0100.glb', import.meta.url));
  const { scene: weapon } = await new GLTFLoader().parseAsync(glb.buffer.slice(glb.byteOffset, glb.byteOffset + glb.byteLength), '');
  const leon = createLeonView(assets, weapon);
  const plain = createLeonView(assets, undefined, { sourceLayers: false });
  const course: Partial<InputSnapshot>[] = [
    ...Array.from({ length: 50 }, () => ({ moveY: 1 })), ...Array.from({ length: 60 }, () => ({})),
    { aimHeld: true, lookDeltaX: (Math.PI / 2) / defaultFeel.camera.lookRadPerPx.value }, ...Array.from({ length: 40 }, () => ({ aimHeld: true })),
    { aimHeld: true, firePressed: true }, ...Array.from({ length: 24 }, () => ({ aimHeld: true })),
    { aimHeld: true, reloadPressed: true }, ...Array.from({ length: 40 }, () => ({ aimHeld: true })),
    ...Array.from({ length: 50 }, () => ({ aimHeld: true })), ...Array.from({ length: 30 }, () => ({})),
  ];
  const { run } = await drive(flat, course);
  const hip = (view: typeof leon) => new Quaternion().setFromRotationMatrix(view.readJoint('Hip')!).normalize();
  const spine = (view: typeof leon) => new Quaternion().setFromRotationMatrix(view.readJoint('Spine_2')!).normalize();
  const differs = (index: number, joint = hip) => { leon.draw(run[index].pose); plain.draw(run[index].pose); return joint(leon).angleTo(joint(plain)); };
  const startIndex = run.findIndex(({ pose }) => pose.walk.transition?.kind === 'start' && pose.walk.transition.elapsedS > 0.2);
  const stopIndex = run.findIndex(({ pose }) => pose.walk.transition?.kind === 'stop' && pose.walk.transition.elapsedS > 0.4);
  assert.ok(startIndex >= 0 && differs(startIndex) > 1e-3, 'start clip changes the hips');
  assert.ok(stopIndex >= 0 && differs(stopIndex) > 1e-3, 'stop clip changes the hips');
  const raising = run.findIndex(({ pose }) => pose.clip === 'raise' && Math.abs(pose.raiseTurnRad) > 1);
  assert.ok(raising >= 0, 'raise records the heading change');
  const reloading = run.findIndex(({ pose }) => pose.clip === 'reload' && pose.progress > 0.3);
  assert.ok(differs(reloading, spine) > 1e-4, 'reload torso additive');
  const lowering = run.findIndex(({ pose }) => pose.lowerS > 0.2);
  assert.ok(lowering >= 0 && differs(lowering, spine) > 1e-3, '161 Hold_End');
  // 开火过程中武器套筒会移动。
  // Weapon slide moves during the shot.
  const firing = run.findIndex(({ pose }) => pose.clip === 'fire' && pose.progress > 0.1);
  leon.draw(run[firing - 6].pose);
  const slide = weapon.getObjectByName('Slide')!;
  const rest = slide.position.clone();
  leon.draw(run[firing].pose);
  assert.ok(slide.position.distanceTo(rest) > 1e-4, 'wp0100 slide animates');
});
