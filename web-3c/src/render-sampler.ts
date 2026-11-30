import type { ActionPose, FootPlant, LocoTransition } from './actions.ts';
import { interpolatePosition } from './camera.ts';
import type { CameraPose, CharacterState, SceneQueries, Vec3 } from './contracts.ts';

export interface RenderSnapshot {
  readonly tick: number;
  readonly character: Pick<CharacterState, 'position' | 'yawRad'>;
  readonly camera: CameraPose;
  readonly cameraAnchor: Vec3;
  readonly actionPose: ActionPose;
}

function blendAngle(from: number, to: number, fraction: number) {
  const delta = to - from;
  return from + Math.atan2(Math.sin(delta), Math.cos(delta)) * fraction;
}

function blendPlant(from: FootPlant | null, to: FootPlant | null, fraction: number): FootPlant | null {
// 换锚点时先淡出旧支撑再淡入新支撑，避免把脚拉过两个锚点之间的空间。
// When the anchor changes, fade out the old plant before fading in the new one to avoid dragging the foot between them.
  if (from && to && from.anchor !== to.anchor) {
    return fraction < 0.5 ? { ...from, weight: from.weight * (1 - 2 * fraction) }
      : { ...to, weight: to.weight * (2 * fraction - 1) };
  }
  const plant = to ?? from;
  if (!plant) return null;
  const start = from?.weight ?? 0;
  return { anchor: plant.anchor, weight: start + ((to?.weight ?? 0) - start) * fraction };
}

function blendTransition(from: LocoTransition | null, to: LocoTransition | null, fraction: number): LocoTransition | null {
  if (!to || !from || from.kind !== to.kind || from.dir !== to.dir || from.leg !== to.leg) return to;
  const lerp = (a: number, b: number) => a + (b - a) * fraction;
  return { ...to, distanceM: lerp(from.distanceM, to.distanceM), stillS: lerp(from.stillS, to.stillS), elapsedS: lerp(from.elapsedS, to.elapsedS) };
}

export function createRenderSampler(
  initial: RenderSnapshot, scene: Pick<SceneQueries, 'sweepSphere'>, radiusM: number,
) {
  let previous = initial;
  let current = initial;
  let pendingShot: RenderSnapshot | undefined;
  let displayedTick = initial.tick;

  function present(frame: RenderSnapshot) {
    displayedTick = frame.tick;
    return frame;
  }

  return {
    commit(frame: RenderSnapshot, fired: boolean) {
      previous = current;
      current = frame;
      if (fired) pendingShot = frame;
    },
    sample(alpha: number): RenderSnapshot {
      if (pendingShot) {
        const shot = pendingShot;
        pendingShot = undefined;
        // 渲染出第一帧开火画面前，模拟可能已运行多步。
        // More than one simulation step may run before the first frame that can show the shot.
        if (shot === current || !scene.sweepSphere(shot.cameraAnchor, shot.camera.position, radiusM)) {
          return present(shot);
        }
        return present(current);
      }

      if (previous === current) return current;
      // 开火或碰撞回退若已让画面显示较新的模拟步，后续画面继续向前推进。
      // Keep advancing after a shot or a collision fallback has shown a newer fixed step.
      const fraction = Math.max(alpha, displayedTick - previous.tick);
      if (fraction >= 1) return present(current);

      const position = interpolatePosition(previous.camera.position, current.camera.position, fraction);
      const cameraAnchor = interpolatePosition(previous.cameraAnchor, current.cameraAnchor, fraction);
// 两个端点都可用时，中间的镜头位置仍可能被墙角挡住。
// A corner can obstruct the interpolated camera even when both endpoints are clear.
      if (scene.sweepSphere(cameraAnchor, position, radiusM)) return present(current);

      const lerp = (from: number, to: number) => from + (to - from) * fraction;
      const from = previous.actionPose;
      const to = current.actionPose;
      return present({
        tick: previous.tick + fraction,
        character: {
          position: interpolatePosition(previous.character.position, current.character.position, fraction),
          yawRad: blendAngle(previous.character.yawRad, current.character.yawRad, fraction),
        },
        camera: {
          position,
          yawRad: blendAngle(previous.camera.yawRad, current.camera.yawRad, fraction),
          pitchRad: lerp(previous.camera.pitchRad, current.camera.pitchRad),
          verticalFovRad: lerp(previous.camera.verticalFovRad, current.camera.verticalFovRad),
          ...(current.camera.nearClipM !== undefined ? { nearClipM: lerp(previous.camera.nearClipM ?? current.camera.nearClipM, current.camera.nearClipM) } : {}),
          obstructed: previous.camera.obstructed || current.camera.obstructed,
        },
        cameraAnchor,
        actionPose: {
          ...to,
          aim: {
            idleTimeS: lerp(from.aim.idleTimeS, to.aim.idleTimeS),
            stationaryBlend: lerp(from.aim.stationaryBlend, to.aim.stationaryBlend),
            turn: lerp(from.aim.turn, to.aim.turn),
            turnTimeS: lerp(from.aim.turnTimeS, to.aim.turnTimeS),
            pitchRad: lerp(from.aim.pitchRad, to.aim.pitchRad),
            yawTwistRad: lerp(from.aim.yawTwistRad, to.aim.yawTwistRad),
            turnSpeed: to.aim.turnSpeed,
          },
          lowerS: to.lowerS >= 0 && from.lowerS >= 0 ? lerp(from.lowerS, to.lowerS) : to.lowerS,
          clockS: lerp(from.clockS, to.clockS),
          walk: {
            cycles: lerp(from.walk.cycles, to.walk.cycles),
            blend: lerp(from.walk.blend, to.walk.blend),
            weights: [
              lerp(from.walk.weights[0], to.walk.weights[0]), lerp(from.walk.weights[1], to.walk.weights[1]),
              lerp(from.walk.weights[2], to.walk.weights[2]), lerp(from.walk.weights[3], to.walk.weights[3]),
            ],
            carryCycles: lerp(from.walk.carryCycles, to.walk.carryCycles),
            hold: lerp(from.walk.hold, to.walk.hold),
            run: lerp(from.walk.run, to.walk.run),
            plants: [blendPlant(from.walk.plants[0], to.walk.plants[0], fraction),
              blendPlant(from.walk.plants[1], to.walk.plants[1], fraction)],
            transition: blendTransition(from.walk.transition, to.walk.transition, fraction),
            turn: to.walk.turn && from.walk.turn?.clip === to.walk.turn.clip ? {
              ...to.walk.turn, doneRad: lerp(from.walk.turn.doneRad, to.walk.turn.doneRad),
              elapsedS: lerp(from.walk.turn.elapsedS, to.walk.turn.elapsedS),
            } : to.walk.turn,
          },
        },
      });
    },
  };
}