import type { InputSnapshot } from './contracts.ts';

const directionKeys = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD']);
const controls = new Set([...directionKeys, 'ShiftLeft', 'ShiftRight', 'KeyR', 'KeyE']);
// 窗口重新聚焦或系统重定位光标时，指针锁定可能报告一次异常的大位移。丢弃此类事件。
// Pointer-lock movement occasionally reports a single huge jump (window refocus, OS cursor warp). Drop such events.
export const MAX_LOOK_EVENT_PX = 400;

export function createInputBuffer() {
  const keys = new Set<string>();
  const directionPresses = new Set<string>();
  let aimHeld = false;
  let fireHeld = false;
  let firePressed = false;
  let reloadPressed = false;
  let interactPressed = false;
  let lookDeltaX = 0;
  let lookDeltaY = 0;

  function direction(positive: string, negative: string) {
    // Preserve a tap wholly between simulation steps when that axis has no held input.
    const active = keys.has(positive) || keys.has(negative) ? keys : directionPresses;
    return Number(active.has(positive)) - Number(active.has(negative));
  }

  return {
    keyDown(code: string, repeat: boolean) {
      if (repeat || !controls.has(code) || keys.has(code)) return;
      keys.add(code);
      if (directionKeys.has(code)) directionPresses.add(code);
      if (code === 'KeyR') reloadPressed = true;
      if (code === 'KeyE') interactPressed = true;
    },
    keyUp(code: string) {
      keys.delete(code);
    },
    button(button: number, down: boolean) {
      if (button === 2) aimHeld = down;
      if (button === 0) {
        if (down && !fireHeld) firePressed = true;
        fireHeld = down;
      }
    },
    look(dx: number, dy: number) {
      if (Math.abs(dx) > MAX_LOOK_EVENT_PX || Math.abs(dy) > MAX_LOOK_EVENT_PX) return;
      lookDeltaX += dx;
      lookDeltaY += dy;
    },
    clear() {
      keys.clear();
      directionPresses.clear();
      aimHeld = fireHeld = firePressed = reloadPressed = interactPressed = false;
      lookDeltaX = lookDeltaY = 0;
    },
    sample(tick: number): InputSnapshot {
      const snapshot = Object.freeze({
        tick,
        moveX: direction('KeyD', 'KeyA'),
        moveY: direction('KeyW', 'KeyS'),
        lookDeltaX, lookDeltaY, firePressed, reloadPressed, interactPressed, aimHeld,
        sprintHeld: keys.has('ShiftLeft') || keys.has('ShiftRight'),
      });
// 每次采样消耗鼠标增量和单次按下状态，持续按住的状态保留给下一步。
// Each sample consumes mouse deltas and press edges. Held state carries into the next tick.
      lookDeltaX = lookDeltaY = 0;
      firePressed = reloadPressed = interactPressed = false;
      directionPresses.clear();
      return snapshot;
    },
  };
}

export function bindInput(surface: HTMLElement, onLockChange: (locked: boolean) => void) {
  const buffer = createInputBuffer();
  const locked = () => document.pointerLockElement === surface;

  document.addEventListener('pointerlockchange', () => {
    const active = locked();
    // 指针锁定生效后，输入可能早于锁定状态变更事件到达。
    // Input can arrive after the lock becomes active and before its change event.
    if (!active) buffer.clear();
    onLockChange(active);
  });
  window.addEventListener('blur', buffer.clear);
  document.addEventListener('visibilitychange', buffer.clear);
  window.addEventListener('keydown', (event) => {
    if (!locked() || !controls.has(event.code)) return;
    event.preventDefault();
    buffer.keyDown(event.code, event.repeat);
  });
  window.addEventListener('keyup', (event) => buffer.keyUp(event.code));
  document.addEventListener('mousemove', (event) => {
    if (locked()) buffer.look(event.movementX, event.movementY);
  });
  document.addEventListener('mousedown', (event) => {
    if (locked()) buffer.button(event.button, true);
  });
  document.addEventListener('mouseup', (event) => buffer.button(event.button, false));
  surface.addEventListener('contextmenu', (event) => event.preventDefault());

  return buffer;
}
