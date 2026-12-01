const assert = require('node:assert/strict');
const { convert } = require('../capture_to_csv.cjs');

function readRows(text) {
  assert.ok(text.startsWith('\ufeff'));
  const records = text.slice(1).trimEnd().split('\r\n').map(line =>
    Array.from(line.matchAll(/(?:^|,)(?:"((?:[^"]|"")*)"|([^",]*))/g),
      ([, quoted, unquoted]) => quoted === undefined ? unquoted : quoted.replaceAll('""', '"')));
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
assert.equal(base.camera_source, '');
assert.equal(base.primary_camera_status, '');
assert.equal(base.layer7_joints_json, '');

const joints = [
  { name: 'Hip', status: 'read', position: { x: 0, y: 1, z: 2 }, layer_joint_index: 0, getJointBlendRate: 0 },
  { name: 'L_Arm_Hand', status: 'unavailable' },
];
const dual = readRows(convert({ schema, version: '0.3.0', samples: [
  {
    sample_index: 1, layer_count: 9,
    camera: { source: 'getPlayerCameraController().get_Camera()', status: 'read', primary_match: false,
      position: { x: 3, y: 4, z: 5 }, fov: 40 },
    primary_camera: { source: 'sdk.get_primary_camera()', status: 'read', object_type: 'via.Camera',
      transform_source: 'get_GameObject().get_Transform()', position: { x: 9, y: 8, z: 7 },
      rotation: { x: 0, y: 0, z: 1, w: 0 }, fov: 55, fov_getter: 'get_FOV' },
    layers: Array.from({ length: 9 }, (_, index) => index === 7
      ? { index, get_JointMaskID: 0, get_ActiveJointMaskID: 11, get_BlendMode: 2, get_AppendBlendMode: 'PreAdd_candidate',
          get_AppendBlendRate: 0, get_WorldRotationBlend: false, joints }
      : { index }),
  },
  {
    sample_index: 2, status: 'player_unavailable', layers: [],
    camera: { source: 'getPlayerCameraController().get_Camera()', status: 'unavailable' },
    primary_camera: { source: 'sdk.get_primary_camera()', status: 'partial', position: { x: 6, y: 0, z: 0 } },
  },
] }));
assert.deepEqual(dual.header.slice(0, 38), next.header.slice(0, 38));
assert.deepEqual(dual.rows.slice(0, 9).map(row => row.layer_index), ['0', '1', '2', '3', '4', '5', '6', '7', '8']);
for (const row of dual.rows.slice(0, 9)) {
  assert.deepEqual([row.camera_source, row.camera_primary_match, row.camera_fov, row.primary_camera_source],
    ['getPlayerCameraController().get_Camera()', 'false', '40', 'sdk.get_primary_camera()']);
  assert.deepEqual([row.primary_camera_transform_source, row.primary_camera_object_type, row.primary_camera_status,
    row.primary_camera_x, row.primary_camera_rotation_w, row.primary_camera_fov, row.primary_camera_fov_getter],
  ['get_GameObject().get_Transform()', 'via.Camera', 'read', '9', '0', '55', 'get_FOV']);
  if (row.layer_index !== '7') assert.equal(row.layer7_joints_json, '');
}
const masked = dual.rows[7];
assert.deepEqual([masked.layer7_get_JointMaskID, masked.layer7_get_ActiveJointMaskID, masked.layer7_get_BlendMode,
  masked.layer7_get_AppendBlendMode, masked.layer7_get_AppendBlendRate, masked.layer7_get_WorldRotationBlend,
  masked.layer7_get_JointMaskIDMode], ['0', '11', '2', 'PreAdd_candidate', '0', 'false', '']);
assert.deepEqual(JSON.parse(masked.layer7_joints_json), joints);
assert.deepEqual([dual.rows[9].layer_index, dual.rows[9].camera_status, dual.rows[9].primary_camera_status,
  dual.rows[9].primary_camera_x, dual.rows[9].primary_camera_fov], ['', 'unavailable', 'partial', '6', '']);

const projection = [[1.1, 0, 0, 0], [0, 1.8, 0, 0], [0, 0, 1, 1], [0, 0, -0.1, 0]];
const rawKeys = { aim: false, reload: true };
const edges = [{ control: 'aim', edge: 'released' }, { control: 'reload', edge: 'pressed' }];
const v4 = readRows(convert({ schema, version: '0.4.0',
  timing: { input_edges: { source: 'test poll', unit: 'callback', validation: 'polled_state_transition' } },
  field_status: { root_rotation: 'player root transform' },
  samples: [
    {
      sample_index: 1, root_rotation: { x: 0, y: 1, z: 0, w: 0 },
      primary_camera: { fov: 25, projection_status: 'read', projection_source: 'get_ProjectionMatrix',
        projection_matrix: projection },
      render_view: { source: 'get_MainView.get_Size', status: 'read', width_px: 2560, height_px: 1080, aspect: 2560 / 1080 },
      input_raw: { source: 'test VK', status: 'read', menu_open: false, keys: rawKeys, edges },
      action_acceptance_status: 'unavailable', ammo_status: 'hud_required',
      layers: [{ index: 0 }, { index: 7, get_ActiveJointMaskID: 20, joints }],
    },
    { sample_index: 2, primary_camera: { projection_status: 'unavailable' }, render_view: { status: 'unavailable' },
      input_raw: { status: 'unavailable' }, action_acceptance_status: 'unavailable', ammo_status: 'hud_required', layers: [] },
  ],
}));
assert.deepEqual(v4.header.slice(0, v4.header.indexOf('root_rotation_x')),
  dual.header.slice(0, dual.header.indexOf('root_rotation_x')));
for (const row of v4.rows.slice(0, 2)) {
  assert.deepEqual([row.root_rotation_x, row.root_rotation_y, row.root_rotation_z, row.root_rotation_w,
    row.root_rotation_source], ['0', '1', '0', '0', 'player root transform']);
  assert.deepEqual([row.primary_camera_projection_status, row.primary_camera_projection_source], ['read', 'get_ProjectionMatrix']);
  assert.deepEqual(JSON.parse(row.primary_camera_projection_matrix_json), projection);
  assert.deepEqual([row.render_view_status, row.render_view_source, row.render_width_px, row.render_height_px, row.render_aspect],
    ['read', 'get_MainView.get_Size', '2560', '1080', String(2560 / 1080)]);
  assert.deepEqual([row.input_raw_source, row.input_menu_open, row.input_edges_source, row.input_edges_unit, row.input_edges_validation],
    ['test VK', 'false', 'test poll', 'callback', 'polled_state_transition']);
  assert.deepEqual(JSON.parse(row.input_keys_json), rawKeys);
  assert.deepEqual(JSON.parse(row.input_edges_json), edges);
  assert.deepEqual([row.action_acceptance_status, row.action_acceptance_json, row.ammo_status, row.ammo_magazine, row.ammo_reserve],
    ['unavailable', '', 'hud_required', '', '']);
}
assert.equal(v4.rows[1].layer7_get_ActiveJointMaskID, '20');
assert.deepEqual(JSON.parse(v4.rows[1].layer7_joints_json), joints);
assert.deepEqual([v4.rows[2].root_rotation_source, v4.rows[2].primary_camera_projection_matrix_json,
  v4.rows[2].render_width_px, v4.rows[2].input_keys_json, v4.rows[2].input_edges_json], ['', '', '', '', '']);
assert.equal(dual.rows[0].input_edges_json, '');
assert.equal(dual.rows[0].root_rotation_w, '');

assert.throws(() => convert({}));
assert.ok(convert({ schema, samples: [{ status: 'a,"b"' }] }).includes('"a,""b"""'));
console.log('PASS: CSV preserves old columns and exports v0.4 camera, root, raw input and separate evidence gaps');
