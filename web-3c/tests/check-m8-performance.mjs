import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { preview } from 'vite';
import { createInputBuffer } from '../src/input.ts';
import { createTestRoom } from '../src/level.ts';
import { createSimulation } from '../src/simulation.ts';
import manifest from '../public/assets/clips.json' with { type: 'json' };
import rhodesLevel from '../src/levels/rhodes-1f.json' with { type: 'json' };
import rhodesFixture from '../fixtures/rhodes-route.json' with { type: 'json' };
import corridorFixture from '../fixtures/route.replay.json' with { type: 'json' };
import { createRhodesNavigator } from './rhodes-route-controls.mjs';
import { checkRoute, chromium, evidenceDirectory, project, viewport } from './m8-browser-route.mjs';

async function recordRhodes() {
  const room = await createTestRoom(rhodesLevel, manifest);
  const door = rhodesLevel.colliders.find(({ id }) => id === rhodesFixture.door);
  const navigator = createRhodesNavigator(door.center);
  const neutral = createInputBuffer().sample(0);
  const events = [];
  const route = [];
  let controls = {};
  let doorOpened = false;
  const step = createSimulation(room.initial, room.queries, {
    ...room.stages,
    sampleInput: tick => ({ ...neutral, ...controls, tick }),
    publish(_state, _input, batch) {
      events.push(...batch);
      doorOpened ||= batch.some(event => event.type === 'door.changed' && event.subjectId === rhodesFixture.door && event.open);
    },
  });
  // 录制路线前先在出生点稳定下来。浏览器预热时也在此处空跑。
  // Settle at the spawn before recording the route. The browser also idles there during warmup.
  let state = room.initial;
  for (let i = 0; i < 120; i++) state = step();
  const startTick = state.tick;
  events.length = 0;
  for (let i = 0; i < 7200 && !navigator.reached(state.character.position); i++) {
    controls = navigator.input(state, doorOpened, i);
    route.push([i === 0 ? 'start' : null, 1, controls]);
    state = step();
  }
  assert.ok(doorOpened && navigator.reached(state.character.position), 'Rhodes must finish in the medication room');
  route.at(-1)[0] = 'medication-room';
  // 逐步输入记录中只需要最后一个检查点。
  // Only the final checkpoint is needed from the per-tick input recording.
  const end = state.character.position;
  return {
    route,
    fixed: { tickCount: state.tick - startTick, events: events.map(event => ({ ...event, tick: event.tick - startTick })) },
    verifyPoints(points) {
      const [name, snapshot, ammo] = points.at(-1);
      assert.equal(name, 'medication-room');
      const [x, y, z] = snapshot.match(/坐标 ([^,]+), ([^,]+), ([\d.-]+)/).slice(1).map(Number);
      assert.ok(Math.hypot(x - end.x, z - end.z) < 0.6 && Math.abs(y - end.y) < 0.2, snapshot);
      assert.equal(ammo, '8 / 16');
    },
  };
}

function summarize(samples, field) {
  const values = samples.map(sample => sample[field]).sort((a, b) => a - b);
  return {
    p50: values[Math.ceil(values.length * 0.5) - 1],
    p95: values[Math.ceil(values.length * 0.95) - 1],
    mean: values.reduce((sum, value) => sum + value, 0) / values.length,
    max: values.at(-1),
  };
}

const reading = /^\d+ FPS · \d+\.\d ms$/;
async function verifyHud(page, url, level) {
  const context = page.context();
  let background;
  try {
    await page.bringToFront();
    await page.goto(url);
    await page.waitForFunction(() => !document.querySelector('#enter').disabled &&
      document.querySelector('#player-appearance').value === 'leon');
    assert.equal(await page.locator('#level-select').inputValue(), level);
    const readFps = () => page.evaluate(() => document.querySelector('#frame-rate').value);
    async function waitReading() {
      await page.waitForFunction(pattern => new RegExp(pattern).test(document.querySelector('#frame-rate').value), reading.source);
      return readFps();
    }
    const leon = await waitReading();
    await page.locator('#player-appearance').selectOption('graybox');
    await page.waitForTimeout(550);
    const original = await waitReading();
    await page.locator('#player-appearance').selectOption('leon');
    const unobstructed = await page.evaluate(() => {
      const viewport = document.querySelector('#viewport').getBoundingClientRect();
      const badge = document.querySelector('#frame-rate').getBoundingClientRect();
      const feedback = document.querySelector('#scene-feedback');
      const hint = document.querySelector('#door-hint');
      feedback.textContent = '命中练习靶';
      hint.textContent = '按 E 开门';
      const away = ['.crosshair', '#ammo', '#door-hint', '#scene-feedback'].every(selector => {
        const rect = document.querySelector(selector).getBoundingClientRect();
        return badge.right <= rect.left || rect.right <= badge.left || badge.bottom <= rect.top || rect.bottom <= badge.top;
      });
      return away && badge.top >= viewport.top && badge.right <= viewport.right;
    });
    assert.ok(unobstructed, level + ' HUD overlaps existing indicators');
    await page.evaluate(() => {
      window.fpsVisibility = [];
      document.addEventListener('visibilitychange', () => {
        window.fpsVisibility.push([document.visibilityState, document.querySelector('#frame-rate').value]);
      });
    });
    const opened = context.waitForEvent('page');
    await page.evaluate(() => { window.open('about:blank', '_blank'); });
    background = await opened;
    await background.bringToFront();
    await page.waitForFunction(() => document.hidden, null, { polling: 50 });
    const initialHidden = await readFps();
    await background.waitForTimeout(650);
    const hidden = await page.evaluate(() => ({
      state: document.visibilityState, value: document.querySelector('#frame-rate').value, transitions: window.fpsVisibility,
    }));
    assert.equal(hidden.state, 'hidden');
    assert.ok(hidden.value === '—' || hidden.value === initialHidden, JSON.stringify(hidden));
    await page.bringToFront();
    await page.waitForFunction(() => !document.hidden);
    const resumed = await waitReading();
    assert.ok(Number(resumed.match(/· ([\d.]+)/)[1]) < 100, 'Background interval leaked into FPS average');
    const visibility = await page.evaluate(() => window.fpsVisibility);
    assert.deepEqual(visibility.at(-1), ['visible', '—']);
    return { level, leon, original, resumed, hidden, visibility, unobstructed };
  } finally {
    await background?.close();
  }
}

const build = JSON.parse(await readFile(new URL('dist/build-info.json', project), 'utf8'));
const corridor = { fixed: { tickCount: corridorFixture.inputs.length, events: corridorFixture.events } };
const rhodes = await recordRhodes();
const server = await preview({ root: fileURLToPath(project), preview: { host: '127.0.0.1', port: 0 } });
const tempRoot = await realpath(tmpdir());
const profile = await mkdtemp(join(tempRoot, 'web-3c-m8-'));
let chrome;
let exited;
try {
  // 常规启动 Chromium 时，默认上下文会保留真实的标签页可见性。
  // A normal Chromium launch preserves genuine tab visibility in its default context.
  chrome = spawn(process.env.CHROMIUM_EXECUTABLE || chromium.executablePath(), [
    '--user-data-dir=' + profile, '--remote-debugging-port=0', '--no-first-run',
    '--window-size=1500,1120', '--window-position=40,40', 'about:blank',
  ], { stdio: 'ignore' });
  let startupError;
  chrome.on('error', error => { startupError = error; });
  exited = new Promise(resolve => chrome.once('close', resolve));
  let port;
  const deadline = Date.now() + 10000;
  while (!port) {
    if (startupError) throw startupError;
    if (chrome.exitCode !== null || Date.now() > deadline) throw new Error('Chromium did not start its CDP listener');
    port = (await readFile(join(profile, 'DevToolsActivePort'), 'utf8').catch(error => {
      if (error.code !== 'ENOENT') throw error;
      return '';
    })).split(/\r?\n/)[0];
    if (!port) await delay(100);
  }
  const browser = await chromium.connectOverCDP('http://127.0.0.1:' + port, { noDefaults: true });
  try {
    const session = await browser.newBrowserCDPSession();
    const { gpu } = await session.send('SystemInfo.getInfo');
    const warmup = 2000;
    const out = { ...build, chromium: browser.version(), headless: false, gpu, viewport, warmupMs: warmup, results: [], hudChecks: [] };
    const base = 'http://127.0.0.1:' + server.httpServer.address().port + '/';
    for (const [level, benchmark, modes] of [
      ['test-room', corridor, ['original', 'leon']], ['rhodes', rhodes, ['leon', 'original']],
    ]) {
      const url = base + '?level=' + level;
      console.log(`Checking HUD: ${level}`);
      out.hudChecks.push(await verifyHud(browser.contexts()[0].pages()[0], url, level));
      console.log('HUD passed: ' + level);
      for (const mode of modes) {
        const { fixed, route, verifyPoints } = benchmark;
        const result = await checkRoute(browser, url, mode, fixed, { warmup, route, verifyPoints, profile: true });
        assert.equal(result.cfg.buildId, build.buildId);
        assert.equal(result.cfg.level, level);
        assert.equal(result.cfg.appearance, mode === 'leon' ? 'leon' : 'graybox');
        assert.equal(result.cfg.visibility, 'visible');
        assert.match(result.cfg.hud, reading);
        assert.deepEqual(result.cfg.viewport, [viewport.width, viewport.height]);
        assert.ok(Math.abs(result.cfg.dpr - 1) < 1e-4, 'Expected DPR 1');
        assert.equal(result.unfocusedFrames, 0, 'The Chromium window lost focus during ' + level + '/' + mode);
        const first = out.results[0];
        if (first) {
          assert.deepEqual(result.cfg.canvas, first.cfg.canvas);
          assert.equal(result.renderer, first.renderer);
        }
        const summary = Object.fromEntries(['simulationMs', 'renderSampleMs', 'actorMs', 'submitMs', 'fixedSteps', 'calls', 'triangles']
          .map(field => [field, summarize(result.measurements, field)]));
        assert.ok(summary.calls.p50 > 0 && summary.triangles.p50 > 0);
        assert.ok(result.measurements[0].tick + fixed.tickCount - 3 <= result.measurements.at(-1).tick);
        const steps = {};
        for (const { fixedSteps } of result.measurements) steps[fixedSteps] = (steps[fixedSteps] ?? 0) + 1;
        out.results.push({ ...result, level, routeTicks: fixed.tickCount, summary, steps });
        console.log(JSON.stringify({
          level, mode, p50: result.p50, p95: result.p95, max: result.max,
          samples: result.samples, over50: result.over50, windows: result.cfg, renderer: result.renderer, summary, steps,
        }));
      }
    }
    await mkdir(evidenceDirectory, { recursive: true });
    await writeFile(new URL('performance-baseline.json', evidenceDirectory), JSON.stringify(out, null, 2) + '\n');
  } finally {
    await browser.close();
  }
} finally {
  if (chrome) {
    chrome.kill();
    await exited;
  }
  await server.close();
  assert.equal(dirname(await realpath(profile)), tempRoot);
  await rm(profile, { force: true, recursive: true, maxRetries: 4 });
}

