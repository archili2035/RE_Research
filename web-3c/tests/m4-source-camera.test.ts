import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { test } from 'node:test';
import { createBoxScene } from '../src/box-scene.ts';
import { createCamera } from '../src/camera.ts';
import { STEP_S } from '../src/contracts.ts';
import type { ActionState, CharacterState, SceneHit, SceneQueries, Vec3 } from '../src/contracts.ts';
import { createInputBuffer } from '../src/input.ts';
import { defaultFeel } from '../src/level.ts';

const parameters = {
  ...defaultFeel.camera,
  cameraProfile: { ...defaultFeel.camera.cameraProfile, value: 1 },
};
const floor = { id: 'floor', center: { x: 0, y: -0.15, z: 0 }, size: { x: 20, y: 0.3, z: 20 }, yawRad: 0 };
const wall = { id: 'rear-wall', center: { x: 0, y: 1.5, z: 2.3 }, size: { x: 8, y: 3, z: 0.2 }, yawRad: 0 };
const neutral = createInputBuffer().sample(0);
const ready: ActionState = { id: 'player', phase: 'ready', aiming: false, magazine: 8, reserve: 16 };
const model: CharacterState = { position: { x: 0, y: 0.025, z: 0 }, yawRad: 0, velocity: { x: 0, y: 0, z: 0 }, grounded: true };
const distance = (a: Vec3, b: Vec3) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

async function record(sceneName: 'open' | 'wall') {
  const { queries } = await createBoxScene([], sceneName === 'wall' ? [floor, wall] : [floor]);
  const sweeps: { goalM: number; hit: SceneHit | null }[] = [];
  const scene: SceneQueries = {
    ...queries,
    sweepSphere(from, to, radius) {
      const hit = queries.sweepSphere(from, to, radius);
      sweeps.push({ goalM: distance(from, to), hit });
      return hit;
    },
  };
  const camera = createCamera(model, ready, scene, parameters);
  let pose = camera.initial;
  const rows = [];
  for (let tick = 0; tick <= 660; tick++) {
    const aiming = sceneName === 'open' && tick > 60 && tick <= 180;
    const z = sceneName === 'wall'
      ? 1.7 * Math.max(0, Math.min(1, (tick - 30) / 90, (330 - tick) / 90))
      : 0;
    const character = { ...model, position: { ...model.position, z } };
    if (tick > 0) {
      sweeps.length = 0;
      const action: ActionState = aiming ? { ...ready, aiming, phase: 'aiming' } : ready;
      pose = camera.update({ ...neutral, tick, aimHeld: aiming }, character, action, pose, scene);
    }
    const [hard, preliminary] = sweeps;
    const phase = sceneName === 'open'
      ? tick <= 60 ? 'ready' : tick <= 180 ? 'aim' : 'lower'
      : tick <= 30 ? 'ready' : tick < 120 ? 'approach' : tick <= 240 ? 'against-wall' : 'depart';
    rows.push({ scene: sceneName, phase, tick, seconds: tick * STEP_S, characterZ: z,
      boomM: distance(camera.anchor, pose.position), desiredBoomM: hard.goalM,
      horizontalM: Math.hypot(pose.position.x - character.position.x, pose.position.z - z),
      hardHit: hard.hit?.colliderId ?? '', hardHitM: hard.hit?.distanceM ?? '',
      preliminaryHit: preliminary?.hit?.colliderId ?? '', preliminaryHitM: preliminary?.hit?.distanceM ?? '',
      obstructed: pose.obstructed, verticalFovDeg: pose.verticalFovRad * 180 / Math.PI, nearClipM: pose.nearClipM! });
  }
  return rows;
}

test('M4 source-camera obstruction and recovery', async (t) => {
  const open = await record('open');
  const againstWall = await record('wall');
  const trace = process.env.M4_SOURCE_CAMERA_TRACE;
  if (trace) {
    const header = 'scene,phase,tick,time_s,feet_z_m,boom_m,desired_boom_m,horizontal_m,hard_hit,hard_hit_m,preliminary_hit,preliminary_hit_m,obstructed,v_fov_deg,near_clip_m';
    const rows = [...open, ...againstWall].map((row) => Object.values(row).join(','));
    writeFileSync(trace, [header, ...rows, ''].join('\n'), 'utf8');
  }

  await t.test('clear aim and lower ease the boom without activating avoidance optics', () => {
    const ready = open[60];
    const aimed = open[180];
    assert.ok(ready.boomM - aimed.boomM > 0.5);
    assert.ok(open.some((r) => r.phase === 'lower' && r.desiredBoomM - r.boomM > 0.1));
    for (const row of open) {
      assert.equal(row.hardHit, '');
      assert.equal(row.preliminaryHit, '');
      assert.equal(row.obstructed, false, `unexpected obstruction at tick ${row.tick}`);
      assert.ok(Math.abs(row.verticalFovDeg - ready.verticalFovDeg) < 1e-10);
      assert.ok(Math.abs(row.nearClipM - ready.nearClipM) < 1e-10);
    }
    assert.ok(Math.abs(open.at(-1)!.boomM - ready.boomM) < 0.001);
  });

  await t.test('a real wall compresses the boom and activates both avoidance effects', () => {
    const ready = againstWall[0];
    const wall = againstWall[240];
    const preliminary = againstWall.find((row) => row.preliminaryHit && !row.hardHit);
    assert.ok(preliminary, 'approach must exercise the larger preliminary radius by itself');
    assert.equal(preliminary.obstructed, true);
    assert.ok(preliminary.verticalFovDeg > ready.verticalFovDeg);
    assert.ok(preliminary.nearClipM < ready.nearClipM);
    assert.equal(wall.hardHit, 'rear-wall');
    assert.equal(wall.preliminaryHit, 'rear-wall');
    assert.ok(wall.obstructed && wall.boomM < ready.boomM - 0.5);
    assert.ok(wall.verticalFovDeg > ready.verticalFovDeg + 3);
    assert.ok(wall.nearClipM < ready.nearClipM - 0.07);
    for (const row of againstWall) {
      if (typeof row.hardHitM === 'number') assert.ok(row.boomM <= row.hardHitM + 1e-8);
    }
  });

  await t.test('after the last hit the arm and optical effects recover continuously', () => {
    const lastHitTick = againstWall.findLastIndex((row) => row.hardHit || row.preliminaryHit);
    assert.ok(lastHitTick > 240);
    const ready = againstWall[0];
    const firstClear = againstWall[lastHitTick + 1];
    assert.equal(firstClear.obstructed, false);
    assert.ok(firstClear.desiredBoomM - firstClear.boomM > 0.02);
    assert.ok(firstClear.verticalFovDeg > ready.verticalFovDeg);
    assert.ok(firstClear.nearClipM < ready.nearClipM);
    for (let tick = lastHitTick + 1; tick < againstWall.length; tick++) {
      const row = againstWall[tick];
      const previous = againstWall[tick - 1];
      assert.equal(row.obstructed, false);
      assert.ok(Math.abs(row.boomM - previous.boomM) < 0.04);
      assert.ok(previous.verticalFovDeg - row.verticalFovDeg >= 0 && previous.verticalFovDeg - row.verticalFovDeg < 0.3);
      assert.ok(row.nearClipM - previous.nearClipM >= 0 && row.nearClipM - previous.nearClipM < 0.012);
    }
    const settled = againstWall.at(-1)!;
    assert.ok(Math.abs(settled.boomM - ready.boomM) < 0.001);
    assert.ok(Math.abs(settled.verticalFovDeg - ready.verticalFovDeg) < 0.001);
    assert.ok(Math.abs(settled.nearClipM - ready.nearClipM) < 0.0001);
  });
});
