local callbacks, stored, fail = {}, {}, false
re={on_frame=function(f) callbacks.frame=f end,on_draw_ui=function(f) callbacks.ui=f end,
    on_script_reset=function(f) callbacks.reset=f end}
json={load_file=function(p) return stored[p] end,
    dump_file=function(p,v) if fail then return false end stored[p]=v return true end}

local arity = {getLayer=1, ['getComponent(System.Type)']=1, getJointByName=1,
    getJointIndexByNameHash=1, getJointBlendRate=1}
local function tdef(name)
    return {get_full_name=function() return name end}
end
local function obj(name, methods, address, parent, signatures)
    local td = {get_full_name=function() return name end, get_parent_type=function() return parent end}
    local declared = {}
    for name, fn in pairs(methods) do
        declared[name] = {
            get_name=function() return name end,
            get_num_params=function() return arity[name] or 0 end,
            is_static=function() return false end,
            get_return_type=function()
                local shape = signatures and signatures[name]
                if shape then return tdef(shape[2]) end
            end,
            get_param_types=function()
                local shape = signatures and signatures[name]
                return shape and {tdef(shape[1])} or {}
            end,
            call=function(_, self, ...) return fn(...) end,
        }
    end
    function td:get_method(name)
        return declared[name] or (parent and parent:get_method(name))
    end
    function td:get_methods()
        local list = {}
        for _, method in pairs(declared) do list[#list + 1] = method end
        return list
    end
    return {get_type_definition=function() return td end, get_address=function() return address end}
end
local function has_method(inventory, name)
    for _, method in ipairs(inventory.methods) do
        if method.name == name then return true end
    end
    return false
end
local function disabled()
    error('unsupported read')
end

local manager, primary, view
local keys, menu = {}
reframework={is_key_down=function(_, vk) return keys[vk] end, is_drawing_ui=function() return menu end}
local primary_calls = 0
sdk={get_managed_singleton=function() return manager end,typeof=function(n) return n end,
    get_primary_camera=function() primary_calls = primary_calls + 1; return primary end,
    get_native_singleton=function(name) assert(name == 'via.SceneManager'); return view and {} end,
    find_type_definition=function()
        return obj('via.SceneManager', {get_MainView=function() return view end}):get_type_definition()
    end,
    call_native_func=function(_, _, name) assert(name == 'get_MainView'); return view end}
local C=dofile('runtime/re9_3c_collector.lua')
local function latest()
    callbacks.frame()
    return C.frames[#C.frames]
end

assert(C.start())
local missing = latest()
assert(missing.sample_index == 1 and type(missing.unix_seconds) == 'number')
assert(missing.status == 'player_unavailable')
assert(missing.layer_count_status == 'motion_unavailable' and missing.layer_limit == 16)
assert(missing.layer_count == nil and missing.layer_truncated == nil and #missing.layers == 0)
assert(missing.camera.status == 'unavailable' and missing.game_delta == nil)
assert(missing.primary_camera.status == 'unavailable' and missing.primary_camera.source == 'sdk.get_primary_camera()')
assert(C.save())

local base = obj('via.motion.TreeLayer', {
    get_MotionBankID=function() return 10 end, get_MotionID=function() return 140 end,
    get_Frame=function() return 0 end, get_EndFrame=function() return 222 end,
    get_Speed=function() return 1 end, get_BlendRate=function() return 0 end,
})
local overlay = obj('via.motion.TreeLayer', {
    get_MotionBankID=function() return 100 end, get_MotionID=function() return 1200 end,
    get_Frame=function() return 12.5 end, get_EndFrame=disabled,
    get_Speed=function() return math.huge end, get_BlendRate=disabled,
})
local count, indices = 3, {}
local function get_layer(index)
    indices[#indices + 1] = index
    if index == 0 then return base end
    if index == 1 then return disabled() end
    if index == 2 then return overlay end
end
local motion = obj('via.motion.Motion', {getLayerCount=function() return count end,getLayer=get_layer})
local player_transform = obj('via.Transform',{get_Position=function() return {x=1,y=2,z=3} end})
local go = obj('via.GameObject',{
    ['getComponent(System.Type)']=function() return motion end,
    get_Transform=function() return player_transform end,
})
local cam_pos, cam_rot, fov = {x=0,y=4,z=6}, {x=0,y=0.5,z=0,w=0.866}, 58
local camera_transform = obj('via.Transform', {
    get_Position=function() return cam_pos end, get_Rotation=function() return cam_rot end,
})
local camera_go = obj('via.GameObject', {get_Transform=function() return camera_transform end})
local camera = obj('via.Camera', {get_GameObject=function() return camera_go end,
    get_Fov=disabled, get_FOV=function() return fov end}, 120)
primary = obj('via.Camera', {}, 120)
local controller_root = obj('app.CameraControllerRoot', {get_Camera=function() return camera end})
local controller = obj('app.PlayerTPSCameraController', {}, nil, controller_root:get_type_definition())
local delta = 0.016
local updater = obj('app.Cp_A000Updater', {
    get_GameObject=function() return go end, getPlayerCameraController=function() return controller end,
    get_DeltaSecond=function() return delta end,
    getAmmoLoadingCount=function() return 0 end,
    get_EquipWeaponID=function() return 4 end,
    get_EquipWeapon=function() return obj('app.WeaponCandidate', {}) end,
    get_InputDriver=function() return obj('app.InputDriver', {}) end,
})
local context = obj('app.PlayerContext', {get_Updater=function() return updater end})
manager = obj('app.CharacterManager', {get_PlayerContextFast=function() return context end})

local probe = C.probe()
assert(probe.version == '0.4.0' and probe.schema == 're9-3c-probe/1')
assert(probe.layer_count == 3 and #probe.layers == 3 and probe.layers[2].status == 'unavailable')
assert(probe.layers[3].type == 'via.motion.TreeLayer')
assert(has_method(probe.objects.layer0, 'get_BlendRate'))
assert(probe.objects.camera.type == 'app.PlayerTPSCameraController' and has_method(probe.objects.camera, 'get_Camera'))
assert(probe.objects.camera_object.type == 'via.Camera' and has_method(probe.objects.camera_object, 'get_FOV'))
assert(probe.objects.camera_transform.type == 'via.Transform')
assert(probe.camera.fov == 58 and probe.camera.primary_match == true and probe.game_delta == delta)
assert(probe.timing.game_delta.validation == 'unverified')
assert(stored[C.path] == probe)

indices = {}
assert(C.start())
local sample = latest()
assert(sample.character_hint == 'Leon_candidate' and sample.position.y == 2)
assert(sample.layer_count == 3 and sample.layer_count_status == 'read' and sample.layer_truncated == false)
assert(table.concat(indices, ',') == '0,1,2')
assert(sample.layers[1].index == 0 and sample.layers[1].status == 'found')
assert(sample.layers[1].get_MotionBankID == 10 and sample.layers[1].get_MotionID == 140)
assert(sample.layers[1].get_Frame == 0 and sample.layers[1].get_EndFrame == 222 and sample.layers[1].get_Speed == 1)
assert(sample.layers[1].get_BlendRate == 0 and sample.layers[1].get_Weight == nil)
assert(sample.layers[1].direction_weights == nil)
assert(sample.layers[2].index == 1 and sample.layers[2].status == 'unavailable')
assert(sample.layers[2].get_MotionID == nil)
assert(sample.layers[3].index == 2 and sample.layers[3].get_MotionID == 1200 and sample.layers[3].get_Frame == 12.5)
assert(sample.layers[3].get_EndFrame == nil and sample.layers[3].get_Speed == nil and sample.layers[3].get_BlendRate == nil)
assert(sample.camera_type == 'app.PlayerTPSCameraController' and sample.camera.object_type == 'via.Camera')
assert(sample.camera.status == 'read' and sample.camera.position.x == 0 and sample.camera.position.y == 4)
assert(sample.camera.rotation.y == 0.5 and sample.camera.rotation.w == 0.866)
assert(sample.camera.fov == 58 and sample.camera.fov_getter == 'get_FOV' and sample.camera.primary_match == true)
assert(sample.game_delta == delta)
assert(sample.camera.source == 'getPlayerCameraController().get_Camera()')
assert(sample.primary_camera.status == 'values_unavailable' and sample.primary_camera.position == nil)

count, indices = 0, {}
cam_pos, cam_rot, fov = {x=5,y=4,z=6}, {x=0,y=0,z=0}, 46
delta, primary = 0, obj('via.Camera', {}, 121)
local empty = latest()
assert(empty.layer_count == 0 and empty.layer_count_status == 'read' and empty.layer_truncated == false)
assert(#empty.layers == 0 and #indices == 0)
assert(empty.camera.status == 'partial' and empty.camera.position.x == 5 and empty.camera.rotation == nil)
assert(empty.camera.fov == 46 and empty.camera.primary_match == false and empty.game_delta == 0)
assert(sample.camera.position.x == 0 and sample.camera.fov == 58)

count, indices = 200, {}
cam_pos, cam_rot, fov, delta = nil, {x=0,y=0,z=0,w=0/0}, nil, -1
primary = nil
local capped = latest()
assert(capped.layer_count == 200 and capped.layer_limit == 16 and capped.layer_truncated == true)
assert(#capped.layers == 16 and #indices == 16 and indices[16] == 15)
assert(capped.layers[16].index == 15 and capped.layers[16].status == 'unavailable')
assert(capped.camera.status == 'values_unavailable' and capped.camera.object_type == 'via.Camera')
assert(capped.camera.fov == nil and capped.camera.fov_getter == nil and capped.camera.primary_match == nil)
assert(capped.game_delta == nil)

local function assert_fallback()
    indices = {}
    local fallback = latest()
    assert(fallback.layer_count == nil and fallback.layer_truncated == nil and fallback.layer_limit == 16)
    assert(fallback.layer_count_status == 'read_failed' and #fallback.layers == 1)
    assert(#indices == 1 and indices[1] == 0 and fallback.layers[1].get_MotionID == 140)
end
for _, invalid in ipairs({-1, 1.5, math.huge, 0/0, '3', false}) do
    count = invalid
    assert_fallback()
end
motion = obj('via.motion.Motion',{getLayer=get_layer})
assert_fallback()
motion = obj('via.motion.Motion',{getLayerCount=disabled,getLayer=get_layer})
assert_fallback()
motion = nil
camera = nil
primary = obj('via.Camera', {}, 121)
local unavailable = latest()
assert(unavailable.layer_count_status == 'motion_unavailable' and #unavailable.layers == 0)
assert(unavailable.camera_type == 'app.PlayerTPSCameraController' and unavailable.camera.status == 'unavailable')

local joint_hashes = {Hip=41, Spine_2=42, R_Arm_Hand=43, L_Leg_Toes=44, R_Leg_Toes=45}
local bone_reads, joint_array = {}
local function bone(name)
    local hash = joint_hashes[name]
    if not hash then return nil end
    return obj('via.Joint', {
        get_Name=function() return name end,
        get_NameHash=function() return hash end,
        get_Position=function() return {x=0,y=hash,z=1} end,
        get_Rotation=function()
            if name == 'R_Arm_Hand' then return {x=0,y=0,z=0} end
            return {x=0,y=0,z=0,w=1}
        end,
    })
end
joint_hashes.L_Hand_Palm = 42
player_transform = obj('via.Transform', {
    get_Position=function() return {x=1,y=2,z=3} end,
    get_Rotation=function() return {x=0,y=0,z=0,w=1} end,
    get_Joints=function() return joint_array end,
    getJointByName=function(name)
        bone_reads[#bone_reads + 1] = name
        return bone(name)
    end,
})
local joint_count, rate_reads, active_mask = 3, {}, 11
local weight_signature = {'System.Int32','System.Single'}
local mask_table_type = obj('via.motion.MaskTable', {}):get_type_definition()
local layer7 = obj('via.motion.TreeLayer', {
    get_MotionBankID=function() return 100 end,
    get_MotionID=function() return 6001 end,
    get_BlendRate=function() return 1 end,
    get_JointMaskID=function() return 0 end,
    get_ActiveJointMaskID=function() return active_mask end,
    get_JointMaskIDMode=disabled,
    get_BlendMode=function() return 2 end,
    get_AppendBlendMode=function() return 'PreAdd_candidate' end,
    get_AppendBlendRate=function() return 0 end,
    get_BaseLayerNo=function() return 0 end,
    get_WorldRotationBlend=function() return false end,
    get_JointCount=function() return joint_count end,
    getJointIndexByNameHash=function(hash)
        return ({[41]=0, [42]=3, [43]=2, [44]=4294967295, [45]=-1})[hash]
    end,
    getJointBlendRate=function(index)
        rate_reads[#rate_reads + 1] = index
        if index == 2 then return disabled() end
        return 0
    end,
}, nil, nil, {getJointBlendRate=weight_signature})
indices = {}
motion = obj('via.motion.Motion', {getLayerCount=function() return 9 end, getLayer=function(i)
    indices[#indices + 1] = i
    return i == 7 and layer7 or base
end})
camera = obj('via.Camera', {get_GameObject=function() return camera_go end,
    get_FOV=function() return 40 end, get_Fov=function() return 999 end}, 120)
cam_pos, cam_rot = {x=3,y=4,z=6}, {x=0,y=0,z=0,w=1}
local primary_fov, matrix_readback = 55
local primary_transform = obj('via.Transform', {
    get_Position=function() return {x=9,y=8,z=7} end,
    get_Rotation=function() return {x=0,y=1,z=0,w=0} end,
})
local primary_go = obj('via.GameObject', {get_Transform=function() return primary_transform end})
primary = obj('via.Camera', {get_GameObject=function() return primary_go end,
    get_FOV=function() return primary_fov end,
    get_ProjectionMatrix=function() return matrix_readback end}, 121)
delta = 0.017
local calls_before = primary_calls
local nine = latest()
assert(primary_calls == calls_before + 1)
assert(nine.layer_count == 9 and #nine.layers == 9 and nine.layer_truncated == false)
assert(table.concat(indices, ',') == '0,1,2,3,4,5,6,7,8')
assert(nine.camera.fov == 40 and nine.camera.fov_getter == 'get_FOV' and nine.camera.primary_match == false)
assert(nine.camera.position.x == 3 and nine.primary_camera.position.x == 9 and nine.primary_camera.rotation.y == 1)
assert(nine.primary_camera.fov == 55 and nine.primary_camera.status == 'read')
assert(nine.primary_camera.source == 'sdk.get_primary_camera()')
assert(nine.primary_camera.transform_source == nine.camera.transform_source)
local layer = nine.layers[8]
assert(layer.index == 7 and layer.get_MotionID == 6001 and layer.get_BlendRate == 1)
assert(layer.get_JointMaskID == 0 and layer.get_ActiveJointMaskID == 11 and layer.get_JointMaskIDMode == nil)
assert(layer.get_BlendMode == 2 and layer.get_AppendBlendMode == 'PreAdd_candidate' and layer.get_AppendBlendRate == 0)
assert(layer.get_BaseLayerNo == 0 and layer.get_WorldRotationBlend == false and layer.get_JointCount == 3)
assert(nine.layers[7].joints == nil and nine.layers[9].joints == nil)
assert(table.concat(bone_reads, ',') == 'Hip,Spine_2,L_Arm_Hand,R_Arm_Hand,L_Leg_Toes,R_Leg_Toes,L_Hand_Palm,R_Hand_Palm,L_Hand_IndexF_1,R_Hand_IndexF_1')
assert(#layer.joints == 10 and layer.joints[1].name == 'Hip')
assert(layer.joints[1].status == 'read' and layer.joints[1].position.x == 0 and layer.joints[1].rotation.w == 1)
assert(layer.joints[1].layer_joint_index == 0 and layer.joints[1].getJointBlendRate == 0)
assert(layer.joints[2].status == 'read' and layer.joints[2].layer_joint_index == nil)
assert(layer.joints[3].status == 'unavailable' and layer.joints[3].position == nil)
assert(layer.joints[4].status == 'partial' and layer.joints[4].layer_joint_index == 2)
assert(layer.joints[4].getJointBlendRate == nil)
assert(layer.joints[5].layer_joint_index == nil and layer.joints[6].layer_joint_index == nil)
assert(table.concat(rate_reads, ',') == '0,2')

local details = C.probe()
assert(details.objects.layer7.type == 'via.motion.TreeLayer' and has_method(details.objects.layer7, 'get_ActiveJointMaskID'))
assert(details.objects.joint.type == 'via.Joint' and has_method(details.objects.joint, 'get_NameHash'))
assert(details.objects.primary_camera.type == 'via.Camera' and details.objects.primary_camera_transform.type == 'via.Transform')
assert(details.layers[8].joints[1].layer_joint_index == 0)

joint_count, rate_reads, primary_fov = nil, {}, nil
local partial = latest()
assert(partial.layers[8].joints[1].status == 'read' and partial.layers[8].joints[1].getJointBlendRate == nil)
assert(#rate_reads == 0 and partial.layers[8].get_JointCount == nil)
assert(partial.primary_camera.status == 'partial' and partial.primary_camera.fov == nil)
assert(partial.camera.status == 'read' and partial.camera.fov == 40)
assert(nine.primary_camera.fov == 55)

local joint_array_reads = 0
joint_array = {
    get_size=function() return 130 end,
    get_element=function(_, index)
        joint_array_reads = joint_array_reads + 1
        assert(index < 128, 'skeleton probe must be bounded')
        if index == 0 then return bone('Hip') end
        if index == 1 then return bone('L_Hand_Palm') end
    end,
}
local mask_table_reads = {}
motion = obj('via.motion.Motion', {
    getLayerCount=function() return 9 end,
    getLayer=function(i) return i == 7 and layer7 or base end,
    get_JointMaskIdTbl=function() return {
        get_size=function() return 60 end,
        get_element=function(_, index)
            mask_table_reads[#mask_table_reads+1] = index
            return obj('via.motion.MaskEntry', {})
        end,
        get_type_definition=function() return mask_table_type end,
    } end,
})
joint_count, active_mask, rate_reads = 3, 20, {}
local mask_probe = C.probe()
assert(mask_probe.mask20.active_mask_id == 20 and mask_probe.mask20.motion_id == 6001)
assert(mask_probe.mask20.table_size == 60 and table.concat(mask_table_reads, ',') == '0')
assert(mask_probe.mask20.table_first_element_type == 'via.motion.MaskEntry')
assert(mask_probe.mask20.weight_signature_status == 'numeric_signature' and mask_probe.mask20.status == 'candidate_weights')
assert(mask_probe.mask20.joint_count == 130 and mask_probe.mask20.truncated == true and joint_array_reads == 128)
assert(mask_probe.mask20.weights_read == 1 and mask_probe.mask20.joints[1].getJointBlendRate == 0)
assert(mask_probe.mask20.joints[2].name == 'L_Hand_Palm' and mask_probe.mask20.joints[2].getJointBlendRate == nil)
assert(mask_probe.objects.equipped_weapon.type == 'app.WeaponCandidate')
assert(mask_probe.objects.input_driver.type == 'app.InputDriver')
assert(mask_probe.ammo_probe.raw == 0 and mask_probe.ammo_probe.unit == 'unverified')
assert(mask_probe.ammo_probe.equipped_weapon_id == 4)
weight_signature[1] = 'System.Boolean'
joint_array_reads, rate_reads = 0, {}
local unverified_mask = C.probe()
assert(unverified_mask.mask20.weight_signature_status == 'signature_unverified')
assert(unverified_mask.mask20.weights_read == 0 and unverified_mask.mask20.status == 'weights_unavailable')
assert(unverified_mask.mask20.joints[1].layer_joint_index == 0 and #rate_reads == 0)
weight_signature[1] = 'System.Int32'

local proj = {
    [0]={x=1.1,y=0,z=0,w=0}, [1]={x=0,y=1.8,z=0,w=0},
    [2]={x=0,y=0,z=1,w=1}, [3]={x=0,y=0,z=-0.1,w=0},
}
matrix_readback = proj
local view_size = {w=2560,h=1080}
view = obj('via.SceneView', {get_Size=function() return view_size end})
menu = false
keys = {[0x02]=true,[0x01]=false,[0x52]=false,[0x57]=false,[0x41]=true,[0x53]=false,[0x44]=false}
local inputs_start = latest()
assert(inputs_start.input_raw.status == 'read' and inputs_start.input_raw.keys.aim and inputs_start.input_raw.menu_open == false)
assert(inputs_start.input_raw.edges == nil)
assert(inputs_start.root_rotation.x == 0 and inputs_start.root_rotation.w == 1)
assert(inputs_start.render_view.width_px == 2560 and inputs_start.render_view.height_px == 1080)
assert(inputs_start.render_view.aspect == 2560 / 1080 and inputs_start.render_view.status == 'read')
assert(inputs_start.primary_camera.projection_status == 'read')
assert(inputs_start.primary_camera.projection_matrix[3][4] == 1)
assert(inputs_start.primary_camera.projection_matrix[4][3] == -0.1 and inputs_start.camera.projection_matrix == nil)
assert(inputs_start.ammo == nil and inputs_start.ammo_status == 'hud_required')
assert(inputs_start.action_acceptance == nil and inputs_start.action_acceptance_status == 'unavailable')

keys[0x02], keys[0x01], keys[0x52], keys[0x41], keys[0x44] = false, nil, true, false, true
proj[3].z = math.huge
view_size = {x=1920,y=1080}
local transition = latest()
assert(transition.sample_index == inputs_start.sample_index + 1 and transition.input_raw.status == 'partial')
assert(transition.input_raw.keys.fire == nil and #transition.input_raw.edges == 4)
assert(transition.input_raw.edges[1].control == 'aim' and transition.input_raw.edges[1].edge == 'released')
assert(transition.input_raw.edges[2].control == 'reload' and transition.input_raw.edges[2].edge == 'pressed')
assert(transition.input_raw.edges[3].control == 'left' and transition.input_raw.edges[3].edge == 'released')
assert(transition.input_raw.edges[4].control == 'right' and transition.input_raw.edges[4].edge == 'pressed')
assert(transition.render_view.width_px == 1920 and transition.primary_camera.projection_matrix == nil)
assert(transition.primary_camera.projection_status == 'unavailable' and inputs_start.primary_camera.projection_matrix[4][3] == -0.1)

keys[0x01] = true
view_size = {x=1920,y=0}
local after_gap = latest()
assert(after_gap.input_raw.keys.fire == true and after_gap.input_raw.edges == nil)
assert(after_gap.render_view.status == 'unavailable' and after_gap.render_view.aspect == nil)
keys[0x01] = false
local fire_release = latest()
assert(#fire_release.input_raw.edges == 1 and fire_release.input_raw.edges[1].control == 'fire')
assert(fire_release.input_raw.edges[1].edge == 'released' and fire_release.action_acceptance == nil)
keys[0x01] = true
local fire_press = latest()
assert(fire_press.input_raw.edges[1].edge == 'pressed')

local first, n = C.session_path, #C.frames
fail=true; assert(not C.save()); assert(C.pending and #C.frames == n)
assert(not C.start())
fail=false; assert(C.save()); assert(not C.pending)
local capture = stored[first]
assert(capture.schema == 're9-3c-capture/1' and capture.version == '0.4.0' and #capture.samples == n)
assert(capture.timing.game_delta.source:find('get_DeltaSecond', 1, true))
assert(capture.timing.game_delta.unit == 'seconds' and capture.timing.game_delta.validation == 'unverified')
assert(capture.field_status.layer_blend ~= capture.field_status.direction_weights)
assert(capture.timing.sample_index.unit == 'callback' and capture.timing.unix_seconds.validation == 'coarse_wall_clock')
assert(capture.timing.input_edges.validation == 'polled_state_transition' and capture.input_bindings[1].vk == 2)

C.limit=2; keys[0x01]=false; assert(C.start()); assert(C.session_path ~= first)
assert(latest().input_raw.edges == nil); manager=nil; latest()
assert(not C.active and not C.pending and #C.frames == 2)
assert(C.frames[2].status == 'player_unavailable')
assert(C.frames[2].camera.status == 'unavailable' and C.frames[2].primary_camera.position.x == 9)
local missing_probe = C.probe()
assert(missing_probe.objects.updater.type == 'unavailable')
assert(missing_probe.objects.camera_object.type == 'unavailable')
assert(missing_probe.layer_count_status == 'motion_unavailable' and #missing_probe.layers == 0)
assert(C.start()); latest(); callbacks.reset(); assert(not C.active)
print('PASS: nine layers, Mask 20 probe, primary projection and view, root pose, raw key edges, evidence gaps, delta and save lifecycle')
