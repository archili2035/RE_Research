// Usage: node runtime/capture_to_csv.cjs capture.json [output.csv]
const fs = require('node:fs');

const layer7Fields = [
  'get_JointMaskID', 'get_ActiveJointMaskID', 'get_JointMaskIDMode', 'get_BlendMode',
  'get_AppendBlendMode', 'get_AppendBlendRate', 'get_BaseLayerNo', 'get_WorldRotationBlend', 'get_JointCount',
];

const header = [
  'sample_index', 'unix_seconds', 'status', 'character_hint', 'updater_type', 'x', 'y', 'z',
  'layer_index', 'layer_status', 'motion_bank', 'motion_id', 'motion_frame', 'end_frame', 'speed', 'weight',
  'layer_count', 'layer_limit', 'layer_count_status', 'layer_truncated', 'get_BlendRate',
  'camera_type', 'camera_object_type', 'camera_status', 'camera_primary_match',
  'camera_x', 'camera_y', 'camera_z', 'camera_rotation_x', 'camera_rotation_y', 'camera_rotation_z',
  'camera_rotation_w', 'camera_fov', 'camera_fov_getter',
  'game_delta', 'game_delta_source', 'game_delta_unit', 'game_delta_validation',
  'camera_source', 'camera_transform_source',
  'primary_camera_source', 'primary_camera_transform_source', 'primary_camera_object_type', 'primary_camera_status',
  'primary_camera_x', 'primary_camera_y', 'primary_camera_z',
  'primary_camera_rotation_x', 'primary_camera_rotation_y', 'primary_camera_rotation_z', 'primary_camera_rotation_w',
  'primary_camera_fov', 'primary_camera_fov_getter',
  ...layer7Fields.map(name => 'layer7_' + name), 'layer7_joints_json',
  'root_rotation_x', 'root_rotation_y', 'root_rotation_z', 'root_rotation_w', 'root_rotation_source',
  'primary_camera_projection_status', 'primary_camera_projection_source', 'primary_camera_projection_matrix_json',
  'render_view_status', 'render_view_source', 'render_width_px', 'render_height_px', 'render_aspect',
  'input_raw_status', 'input_raw_source', 'input_menu_open', 'input_keys_json', 'input_edges_json',
  'input_edges_source', 'input_edges_unit', 'input_edges_validation',
  'action_acceptance_status', 'action_acceptance_json', 'ammo_status', 'ammo_magazine', 'ammo_reserve',
];
function jsonCell(value) {
  return value == null ? undefined : JSON.stringify(value);
}

function convert(data) {
  if (data.schema !== 're9-3c-capture/1' || !Array.isArray(data.samples)) throw Error('Not a collector capture');
  const rows = [header];
  const delta = data.timing?.game_delta;
  const inputTiming = data.timing?.input_edges;
  for (const sample of data.samples) {
    const {
      position, camera, primary_camera: primary, root_rotation: root,
      render_view: view, input_raw: input, ammo,
    } = sample;
    const layers = Array.isArray(sample.layers) && sample.layers.length ? sample.layers : [{}];
    for (const layer of layers) {
      const layer7 = layer.index === 7 ? layer : undefined;
      rows.push([
        sample.sample_index, sample.unix_seconds, sample.status, sample.character_hint, sample.updater_type,
        position?.x, position?.y, position?.z,
        layer.index, layer.status, layer.get_MotionBankID, layer.get_MotionID,
        layer.get_Frame, layer.get_EndFrame, layer.get_Speed, layer.get_Weight,
        sample.layer_count, sample.layer_limit, sample.layer_count_status, sample.layer_truncated, layer.get_BlendRate,
        sample.camera_type, camera?.object_type, camera?.status, camera?.primary_match,
        camera?.position?.x, camera?.position?.y, camera?.position?.z,
        camera?.rotation?.x, camera?.rotation?.y, camera?.rotation?.z, camera?.rotation?.w,
        camera?.fov, camera?.fov_getter,
        sample.game_delta, delta?.source, delta?.unit, delta?.validation,
        camera?.source, camera?.transform_source,
        primary?.source, primary?.transform_source, primary?.object_type, primary?.status,
        primary?.position?.x, primary?.position?.y, primary?.position?.z,
        primary?.rotation?.x, primary?.rotation?.y, primary?.rotation?.z, primary?.rotation?.w,
        primary?.fov, primary?.fov_getter,
        ...layer7Fields.map(name => layer7?.[name]),
        Array.isArray(layer7?.joints) ? JSON.stringify(layer7.joints) : undefined,
        root?.x, root?.y, root?.z, root?.w, root && data.field_status?.root_rotation,
        primary?.projection_status, primary?.projection_source, jsonCell(primary?.projection_matrix),
        view?.status, view?.source, view?.width_px, view?.height_px, view?.aspect,
        input?.status, input?.source, input?.menu_open, jsonCell(input?.keys), jsonCell(input?.edges),
        inputTiming?.source, inputTiming?.unit, inputTiming?.validation,
        sample.action_acceptance_status, jsonCell(sample.action_acceptance), sample.ammo_status, ammo?.magazine, ammo?.reserve,
      ]);
    }
  }
  return '\ufeff' + rows.map(row => row.map(v => v == null ? '' : '"' + String(v).replaceAll('"', '""') + '"').join(',')).join('\r\n') + '\r\n';
}

module.exports = { convert };
if (require.main === module) {
  const [input, output] = process.argv.slice(2);
  if (!input) throw Error('Usage: node runtime/capture_to_csv.cjs capture.json [output.csv]');
  const dest = output || input.replace(/\.json$/i, '') + '.csv';
  fs.writeFileSync(dest, convert(JSON.parse(fs.readFileSync(input, 'utf8').replace(/^\ufeff/, ''))), { flag: 'wx' });
  console.log(dest);
}
