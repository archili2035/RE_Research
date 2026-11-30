const assert = require('node:assert/strict');
const { convert } = require('../capture_to_csv.cjs');

function readRows(text) {
  assert.ok(text.startsWith('\ufeff'));
  const records = text.slice(1).trimEnd().split('\r\n').map(line =>
    line.split(',').map(cell => cell.replace(/^"|"$/g, '')));
  const [header, ...rows] = records;
  return {
    header,
    rows: rows.map(row => {
      assert.equal(row.length, header.length);
      return Object.fromEntries(header.map((column, index) => [column, row[index]]));
    }),
  };
}
const schema = 're9-3c-capture/1';
const old = readRows(convert({ schema, version: '0.1.0', samples: [
  { sample_index: 1, status: 'player_unavailable' },
  { sample_index: 2, layers: [{ index: 0, get_Frame: 0, get_Weight: 0.25 }] },
] }));
assert.deepEqual(old.header.slice(0, 16), [
  'sample_index', 'unix_seconds', 'status', 'character_hint', 'updater_type', 'x', 'y', 'z',
  'layer_index', 'layer_status', 'motion_bank', 'motion_id', 'motion_frame', 'end_frame', 'speed', 'weight',
]);
assert.equal(old.rows.length, 2);
assert.equal(old.rows[0].status, 'player_unavailable');
assert.equal(old.rows[0].layer_index, '');
assert.equal(old.rows[1].motion_frame, '0');
assert.equal(old.rows[1].weight, '0.25');
assert.equal(old.rows[1].get_BlendRate, '');
assert.equal(old.rows[1].layer_count, '');
assert.equal(old.rows[1].camera_x, '');
assert.equal(old.rows[1].game_delta_source, '');

const source = 'app.AppBehaviorBase.get_DeltaSecond (player updater)';
const next = readRows(convert({ schema, version: '0.2.0',
  timing: { game_delta: { source, unit: 'seconds', validation: 'unverified' } },
  samples: [
    {
      sample_index: 1, unix_seconds: 1796041574, game_delta: 0,
      layer_count: 3, layer_limit: 16, layer_count_status: 'read', layer_truncated: false,
      camera_type: 'app.PlayerTPSCameraController',
      camera: {
        status: 'read', object_type: 'via.Camera', primary_match: false,
        position: { x: 0, y: 2, z: 3 }, rotation: { x: 0, y: 0, z: 0, w: 1 },
        fov: 46, fov_getter: 'get_FOV',
      },
      layers: [
        { index: 0, status: 'found', get_MotionBankID: 10, get_MotionID: 140, get_BlendRate: 0 },
        { index: 1, status: 'unavailable' },
        { index: 2, status: 'found', get_Frame: 12.5, get_Speed: 1 },
      ],
    },
    { sample_index: 2, layer_count: 0, layer_limit: 16, layer_count_status: 'read', layer_truncated: false, layers: {} },
    {
      sample_index: 3, layer_limit: 16, layer_count_status: 'read_failed',
      camera: { status: 'partial', position: { x: 5, y: 2, z: 3 } },
      layers: [{ index: 0, status: 'unavailable' }],
    },
  ],
}));
assert.deepEqual(next.rows.map(row => [row.sample_index, row.layer_index, row.layer_status]), [
  ['1', '0', 'found'], ['1', '1', 'unavailable'], ['1', '2', 'found'], ['2', '', ''], ['3', '0', 'unavailable'],
]);
const [base, missing, overlay, empty, fallback] = next.rows;
assert.deepEqual([base.motion_bank, base.motion_id, base.get_BlendRate, base.weight], ['10', '140', '0', '']);
assert.deepEqual([overlay.motion_frame, overlay.speed, overlay.get_BlendRate], ['12.5', '1', '']);
for (const row of [base, missing, overlay]) {
  assert.deepEqual([row.layer_count, row.layer_limit, row.layer_truncated], ['3', '16', 'false']);
  assert.deepEqual([row.camera_x, row.camera_rotation_w, row.camera_fov, row.camera_fov_getter, row.camera_primary_match],
    ['0', '1', '46', 'get_FOV', 'false']);
  assert.deepEqual([row.unix_seconds, row.game_delta, row.game_delta_source, row.game_delta_unit, row.game_delta_validation],
    ['1796041574', '0', source, 'seconds', 'unverified']);
}
assert.deepEqual([empty.layer_count, empty.layer_count_status, empty.game_delta], ['0', 'read', '']);
assert.deepEqual([fallback.layer_count, fallback.layer_count_status, fallback.layer_truncated], ['', 'read_failed', '']);
assert.deepEqual([fallback.camera_status, fallback.camera_x, fallback.camera_fov], ['partial', '5', '']);
assert.throws(() => convert({}));
assert.ok(convert({ schema, samples: [{ status: 'a,"b"' }] }).includes('"a,""b"""'));
console.log('PASS: CSV preserves v0.1 columns, v0.2 layers/camera/delta, and missing versus zero/false');
