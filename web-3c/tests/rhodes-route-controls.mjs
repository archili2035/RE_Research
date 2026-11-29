import route from '../fixtures/rhodes-route.json' with { type: 'json' };

const LOOK_RAD_PER_PX = 0.0022;

export function createRhodesNavigator(doorCenter) {
  const points = route.waypoints;
  let index = 1;
  return {
    get index() { return index; },
    input(state, doorOpened, tick) {
      const p = state.character.position;
      while (index < points.length - 1 && Math.hypot(points[index].x - p.x, points[index].z - p.z) < 0.5) index++;
      const waypoint = points[index];
      const desired = Math.atan2(-(waypoint.x - p.x), -(waypoint.z - p.z));
      const delta = desired - state.camera.yawRad;
      const turn = Math.atan2(Math.sin(delta), Math.cos(delta));
      const nearDoor = Math.hypot(doorCenter.x - p.x, doorCenter.z - p.z) < 1.4;
      return { lookDeltaX: -turn / LOOK_RAD_PER_PX, moveY: Math.abs(turn) > 0.6 ? 0 : 1,
        interactPressed: nearDoor && !doorOpened && tick % 20 === 0 };
    },
    reached(position) {
      const waypoint = points[index];
      return index === points.length - 1 && Math.hypot(waypoint.x - position.x, waypoint.z - position.z) < 0.5;
    },
  };
}

