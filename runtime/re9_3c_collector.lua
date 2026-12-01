-- RE9 research collector v0.4. Read-only game queries.
local C = { active = false, frames = {}, status = 'Ready (runtime fields unverified)',
    limit = 3600, tick = 0, sequence = 0, pending = false }
local VERSION = '0.4.0'
local LAYER_LIMIT = 16
local LAYER_GETTERS = {'get_MotionBankID', 'get_MotionID', 'get_Frame', 'get_EndFrame', 'get_Speed', 'get_BlendRate'}
local LAYER7_GETTERS = {'get_JointMaskID', 'get_ActiveJointMaskID', 'get_JointMaskIDMode',
    'get_BlendMode', 'get_AppendBlendMode', 'get_AppendBlendRate', 'get_BaseLayerNo', 'get_WorldRotationBlend', 'get_JointCount'}
local JOINTS = {'Hip', 'Spine_2', 'L_Arm_Hand', 'R_Arm_Hand', 'L_Leg_Toes', 'R_Leg_Toes',
    'L_Hand_Palm', 'R_Hand_Palm', 'L_Hand_IndexF_1', 'R_Hand_IndexF_1'}
local FOV_GETTERS = {'get_FOV', 'get_Fov', 'get_FieldOfView'}
local CONTROLLER_CAMERA_SOURCE = 'getPlayerCameraController().get_Camera()'
local PRIMARY_CAMERA_SOURCE = 'sdk.get_primary_camera()'
local VIEW_SOURCE = 'via.SceneManager.get_MainView().get_Size()'
local RAW_INPUT_SOURCE = 'REFramework reframework:is_key_down (Windows virtual keys)'
local INPUT_KEYS = {
    {control='aim', vk=0x02}, {control='fire', vk=0x01}, {control='reload', vk=0x52},
    {control='forward', vk=0x57}, {control='left', vk=0x41}, {control='back', vk=0x53}, {control='right', vk=0x44},
}
local TIMING = {
    sample_index={source='REFramework re.on_frame', unit='callback', validation='callback_counter'},
    unix_seconds={source='Lua os.time()', unit='seconds', validation='coarse_wall_clock'},
    input_edges={source=RAW_INPUT_SOURCE .. '; adjacent re.on_frame observations',
        unit='callback', validation='polled_state_transition'},
    game_delta={source='app.AppBehaviorBase.get_DeltaSecond (player updater)', unit='seconds', validation='unverified'},
}
local function attempt(fn)
    local ok, value = pcall(fn)
    if ok then return value end
    return nil
end
local function typename(obj)
    return attempt(function() return obj:get_type_definition():get_full_name() end)
end
-- Only explicitly named read methods are called. Missing/throwing methods stay missing.
local function read(obj, name, ...)
    if not obj then return nil end
    local args = {...}
    return attempt(function()
        local method = obj:get_type_definition():get_method(name)
        if not method or method:is_static() or method:get_num_params() ~= #args then return nil end
        return method:call(obj, table.unpack(args))
    end)
end
local function finite(v)
    if type(v) == 'number' and v == v and math.abs(v) < math.huge then return v end
end
local function components(v, keys)
    if not v then return nil end
    return attempt(function()
        local result = {}
        for _, key in ipairs(keys) do
            local value = finite(v[key])
            if value == nil then return nil end
            result[key] = value
        end
        return result
    end)
end
local XYZ, XYZW = {'x', 'y', 'z'}, {'x', 'y', 'z', 'w'}

local function nonnegative_integer(value)
    value = finite(value)
    if value and value >= 0 and value % 1 == 0 then return value end
end

local function read_input(previous)
    local keys, edges, count = {}, {}, 0
    for _, key in ipairs(INPUT_KEYS) do
        local down = attempt(function() return reframework:is_key_down(key.vk) end)
        local control = key.control
        if type(down) == 'boolean' then
            keys[control] = down
            count = count + 1
            if previous and previous[control] ~= nil and previous[control] ~= down then
                edges[#edges + 1] = {control=control, edge=down and 'pressed' or 'released'}
            end
        end
    end
    local result = {source=RAW_INPUT_SOURCE,
        status=count == #INPUT_KEYS and 'read' or (count > 0 and 'partial' or 'unavailable')}
    local menu = attempt(function() return reframework:is_drawing_ui() end)
    if type(menu) == 'boolean' then result.menu_open = menu end
    if count > 0 then result.keys = keys end
    if #edges > 0 then result.edges = edges end
    return result
end

local function main_view()
    return attempt(function()
        local manager = sdk.get_native_singleton('via.SceneManager')
        local td = sdk.find_type_definition('via.SceneManager')
        if not manager or not td then return nil end
        local method = td:get_method('get_MainView')
        if not method or method:is_static() or method:get_num_params() ~= 0 then return nil end
        return sdk.call_native_func(manager, td, 'get_MainView')
    end)
end

local function collect_view(view)
    local result = {source=VIEW_SOURCE, status='unavailable'}
    local size = read(view, 'get_Size')
    local dimensions = components(size, {'w', 'h'}) or components(size, {'x', 'y'})
    if dimensions then
        local width = nonnegative_integer(dimensions.w or dimensions.x)
        local height = nonnegative_integer(dimensions.h or dimensions.y)
        if width and height and width > 0 and height > 0 then
            result.width_px, result.height_px, result.aspect = width, height, width / height
            result.status = 'read'
        end
    end
    return result
end

local function projection_matrix(camera)
    local matrix = read(camera, 'get_ProjectionMatrix')
    if not matrix then return nil end
    return attempt(function()
        local result = {}
        for i=0,3 do
            local column = components(matrix[i], XYZW)
            if not column then return nil end
            result[i + 1] = {column.x, column.y, column.z, column.w}
        end
        return result
    end)
end

local function game_delta(updater)
    local delta = finite(read(updater, 'get_DeltaSecond'))
    if delta and delta >= 0 then return delta end
end

local function collect_layers(motion, result, visit)
    result.layer_limit = LAYER_LIMIT
    result.layers = {}
    if not motion then
        result.layer_count_status = 'motion_unavailable'
        return
    end

    local count = finite(read(motion, 'getLayerCount'))
    local to_scan = 1
    if count and count >= 0 and count % 1 == 0 then
        result.layer_count = count
        result.layer_count_status = 'read'
        result.layer_truncated = count > LAYER_LIMIT
        to_scan = math.min(count, LAYER_LIMIT)
    else
        -- A single fallback read can still recover data. Its result cannot establish the layer count.
        result.layer_count_status = 'read_failed'
    end
    for i = 0, to_scan - 1 do
        local layer = read(motion, 'getLayer', i)
        local row = {index=i, status=layer and 'found' or 'unavailable'}
        if layer then visit(layer, row) end
        result.layers[#result.layers + 1] = row
    end
end

local function camera_transform(camera)
    return read(read(camera, 'get_GameObject'), 'get_Transform')
end

local function collect_camera(camera, transform, source)
    local result = {status='unavailable', source=source}
    if not camera then return result end

    result.object_type = typename(camera)
    if transform then result.transform_source = 'get_GameObject().get_Transform()' end
    result.position = components(read(transform, 'get_Position'), XYZ)
    result.rotation = components(read(transform, 'get_Rotation'), XYZW)
    for _, name in ipairs(FOV_GETTERS) do
        local fov = finite(read(camera, name))
        if fov ~= nil then
            result.fov = fov
            result.fov_getter = name
            break
        end
    end
    if result.position and result.rotation and result.fov ~= nil then
        result.status = 'read'
    elseif result.position or result.rotation or result.fov ~= nil then
        result.status = 'partial'
    else
        result.status = 'values_unavailable'
    end
    return result
end
local function collect_cameras(objects, result)
    local camera, primary = objects.camera_object, objects.primary_camera
    result.camera = collect_camera(camera, objects.camera_transform, CONTROLLER_CAMERA_SOURCE)
    result.primary_camera = collect_camera(primary, objects.primary_camera_transform, PRIMARY_CAMERA_SOURCE)
    local projection = projection_matrix(primary)
    result.primary_camera.projection_matrix = projection
    result.primary_camera.projection_status = projection and 'read' or 'unavailable'
    if projection then result.primary_camera.projection_source = 'via.Camera.get_ProjectionMatrix()' end
    -- Compare the two objects sampled here without storing addresses.
    if camera and primary then
        result.camera.primary_match = attempt(function()
            local address, primary_address = camera:get_address(), primary:get_address()
            if address and address ~= 0 and primary_address and primary_address ~= 0 then
                return address == primary_address
            end
        end)
    end
end

local function layer7_fields(layer, row)
    for _, name in ipairs(LAYER7_GETTERS) do
        local value = read(layer, name)
        if type(value) == 'boolean' or type(value) == 'string' then
            row[name] = value
        else
            row[name] = finite(value)
        end
    end
end

local function layer_joint_weight(joint, layer, joint_count, row, read_weight)
    local hash = nonnegative_integer(read(joint, 'get_NameHash'))
    if not hash or hash > 4294967295 or not joint_count or joint_count == 0 then return end
    local index = nonnegative_integer(read(layer, 'getJointIndexByNameHash', hash))
    -- Validate the index in the layer's namespace before passing it back to the engine.
    if index and index < joint_count and index < 4294967295 then
        row.layer_joint_index = index
        if read_weight then row.getJointBlendRate = finite(read(layer, 'getJointBlendRate', index)) end
    end
end

local function collect_joints(transform, layer, joint_count, read_weight, inspect)
    local result = {}
    joint_count = nonnegative_integer(joint_count)
    for _, name in ipairs(JOINTS) do
        local joint = read(transform, 'getJointByName', name)
        local row = {name=name, status='unavailable'}
        if joint then
            row.position = components(read(joint, 'get_Position'), XYZ)
            row.rotation = components(read(joint, 'get_Rotation'), XYZW)
            row.status = row.position and row.rotation and 'read'
                or ((row.position or row.rotation) and 'partial' or 'values_unavailable')
            if inspect then inspect(joint) end

            layer_joint_weight(joint, layer, joint_count, row, read_weight)
        end
        result[#result + 1] = row
    end
    return result
end

local function resolve()
    local cm = attempt(function() return sdk.get_managed_singleton('app.CharacterManager') end)
    local pc = read(cm, 'get_PlayerContextFast')
    local updater = read(pc, 'get_Updater')
    local go = read(updater, 'get_GameObject')
    local transform = read(go, 'get_Transform')
    local motion_type = attempt(function() return sdk.typeof('via.motion.Motion') end)
    local motion = motion_type and read(go, 'getComponent(System.Type)', motion_type) or nil
    local camera = read(updater, 'getPlayerCameraController')
    local camera_object = read(camera, 'get_Camera')
    local primary_camera = attempt(function() return sdk.get_primary_camera() end)
    return {manager=cm, context=pc, updater=updater, game_object=go, transform=transform,
        motion=motion, camera=camera, camera_object=camera_object, camera_transform=camera_transform(camera_object),
        primary_camera=primary_camera, primary_camera_transform=camera_transform(primary_camera)}
end
local function inventory_type(td)
    local result = {type=td and (attempt(function() return td:get_full_name() end) or 'unavailable') or 'unavailable',
        methods={}}
    attempt(function()
        local seen = {}
        for depth=1,8 do
            if not td then break end
            for _, m in ipairs(td:get_methods()) do
                local name = m:get_name()
                local item={name=name, params=m:get_num_params(), declaring_type=td:get_full_name(),
                    is_static=m:is_static()}
                item.return_type=attempt(function() return m:get_return_type():get_full_name() end)
                item.parameter_types=attempt(function()
                    local parameters = {}
                    for i, parameter in ipairs(m:get_param_types()) do parameters[i]=parameter:get_full_name() end
                    return parameters
                end)
                local signature = item.parameter_types and table.concat(item.parameter_types, ',') or ''
                local key = item.declaring_type .. ':' .. name .. ':' .. item.params .. ':' .. signature
                if not seen[key] then
                    seen[key]=true
                    result.methods[#result.methods+1]=item
                end
            end
            td = td:get_parent_type()
        end
    end)
    return result
end
local function inventory(obj)
    return inventory_type(attempt(function() return obj:get_type_definition() end))
end

local function numeric_weight_signature(layer)
    return attempt(function()
        local method = layer:get_type_definition():get_method('getJointBlendRate')
        if not method or method:is_static() or method:get_num_params() ~= 1 then return false end
        local parameter = method:get_param_types()[1]:get_full_name()
        local returns = method:get_return_type():get_full_name()
        return (parameter == 'System.Int32' or parameter == 'System.UInt32' or
            parameter == 'System.Int16' or parameter == 'System.UInt16') and
            (returns == 'System.Single' or returns == 'System.Double')
    end) == true
end

local function collect_mask20_probe(objects, layer, record)
    local result = {active_mask_id=record.get_ActiveJointMaskID, motion_id=finite(read(layer, 'get_MotionID')),
        table_source='via.motion.Motion.get_JointMaskIdTbl()', status='mask20_not_observed'}
    local mask_table = read(objects.motion, 'get_JointMaskIdTbl')
    result.table_type = typename(mask_table)
    result.table_size = nonnegative_integer(attempt(function() return mask_table:get_size() end))
    -- Probe the returned object's interface without treating mask IDs as array indices.
    if result.table_size and result.table_size > 0 then
        local entry = attempt(function() return mask_table:get_element(0) end)
        result.table_first_element_type = typename(entry)
    end
    local table_inventory = inventory(mask_table)
    if record.get_ActiveJointMaskID ~= 20 then return result, table_inventory end

    local array = read(objects.transform, 'get_Joints')
    local count = nonnegative_integer(attempt(function() return array:get_size() end))
    result.joint_source = 'via.Transform.get_Joints(); layer 7 index by name hash; getJointBlendRate'
    result.joint_count, result.limit = count, 128
    result.status = 'skeleton_unavailable'
    if not count then return result, table_inventory end

    local joint_count = nonnegative_integer(record.get_JointCount)
    local weight_supported = numeric_weight_signature(layer)
    result.weight_signature_status = weight_supported and 'numeric_signature' or 'signature_unverified'
    result.joints = {}
    result.truncated = count > result.limit
    result.weights_read = 0
    for i=0,math.min(count, result.limit)-1 do
        local joint = attempt(function() return array:get_element(i) end)
        if joint then
            local name = read(joint, 'get_Name')
            local row = {skeleton_index=i, name=type(name) == 'string' and name or nil,
                name_hash=nonnegative_integer(read(joint, 'get_NameHash'))}
            layer_joint_weight(joint, layer, joint_count, row, weight_supported)
            if row.getJointBlendRate ~= nil then result.weights_read = result.weights_read + 1 end
            result.joints[#result.joints + 1] = row
        end
    end
    result.status = result.weights_read > 0 and 'candidate_weights' or 'weights_unavailable'
    return result, table_inventory
end

local function probe_actions_and_ammo(updater, report)
    for key, getter in pairs({input_driver='get_InputDriver', input_unit='get_InputUnit', state_unit='get_StateUnit',
        equipped_weapon='get_EquipWeapon', inventory_weapon='getInventoryEquipWeapon'}) do
        report.objects[key] = inventory(read(updater, getter))
    end
    report.ammo_probe = {
        source='app.PlayerUpdaterBase.getAmmoLoadingCount()',
        raw=nonnegative_integer(read(updater, 'getAmmoLoadingCount')),
        equipped_weapon_id=nonnegative_integer(read(updater, 'get_EquipWeaponID')),
        unit='unverified', validation='compare_with_HUD',
    }
end

local function unique(prefix)
    repeat
        C.sequence=C.sequence+1
        C.path=prefix .. '_' .. os.date('!%Y%m%dT%H%M%SZ') .. '_' .. C.sequence .. '.json'
    until not json.load_file(C.path)
    return C.path
end
local function dump(path, payload)
    local ok, result=pcall(json.dump_file, path, payload, 2)
    return ok and result == true
end
function C.probe()
    local objects=resolve()
    local report={schema='re9-3c-probe/1',version=VERSION,objects={},
        note='Method inventory and selected read-only candidates. Runtime meaning requires validation.',
        timing=TIMING, game_delta=game_delta(objects.updater), input_bindings=INPUT_KEYS,
        input_raw=read_input(), root_rotation=components(read(objects.transform, 'get_Rotation'), XYZW)}
    local view = main_view()
    report.objects.main_view = inventory(view)
    report.render_view = collect_view(view)
    probe_actions_and_ammo(objects.updater, report)
    for _,name in ipairs({'manager','context','updater','game_object','transform','motion','camera',
        'camera_object','camera_transform','primary_camera','primary_camera_transform'}) do
        report.objects[name]=inventory(objects[name])
    end
    collect_layers(objects.motion, report, function(layer, row)
        row.type=typename(layer)
        if row.index == 0 then report.objects.layer0=inventory(layer) end
        if row.index == 7 then
            report.objects.layer7=inventory(layer)
            layer7_fields(layer, row)
            row.joints=collect_joints(objects.transform, layer, row.get_JointCount, numeric_weight_signature(layer), function(joint)
                if not report.objects.joint then report.objects.joint=inventory(joint) end
            end)
            report.mask20, report.objects.joint_mask_table=collect_mask20_probe(objects, layer, row)
        end
    end)
    for _,name in ipairs({'layer0','layer7','joint'}) do
        if not report.objects[name] then report.objects[name]=inventory(nil) end
    end
    collect_cameras(objects, report)
    local path=unique('re9_3c_probe')
    C.status=dump(path, report) and ('Probe saved: '..path) or 'Probe save failed; retry'
    return report
end
function C.start()
    if C.active or C.pending then return false end
    C.frames={}; C.tick=0; C.active=true; C.started=os.date('!%Y-%m-%dT%H:%M:%SZ')
    C.previous_keys=nil
    C.session_path=unique('re9_3c_capture')
    C.status='Recording (max 3600 samples)'
    return true
end
function C.save()
    C.active=false
    if not C.session_path then return false end
    C.pending=true
    local payload={schema='re9-3c-capture/1',version=VERSION,started_utc=C.started,
        clock='sample_index: on_frame callback; unix_seconds: coarse wall clock; no latency measurement',
        timing=TIMING, input_bindings=INPUT_KEYS,
        field_status={motion='candidate getters; validate with video',position='candidate get_Position',
            root_rotation='player GameObject.get_Transform().get_Rotation() XYZW; validate with video',
            render_view=VIEW_SOURCE .. '; main-view pixels; compare with video',
            projection='primary camera raw REFramework Matrix4x4f indexing; FOV axis unverified',
            layer_blend='get_BlendRate is an unverified layer getter',
            direction_weights='unavailable; motion-tree direction weights were not identified',
            ammo='unverified; use synchronized video HUD',
            input='raw Windows key observations only',
            action_acceptance='unavailable; game acceptance interface not verified',
            camera='controller and engine primary camera read in the same on_frame callback; render timing unverified',
            layer7='raw mask and composition getters; enum and weight meanings unverified',
            layer7_joints='player skeleton pose candidates and separate layer-local getJointBlendRate; unverified'},
        samples=C.frames}
    if dump(C.session_path,payload) then
        C.pending=false; C.status='Saved: '..C.session_path; C.session_path=nil
        return true
    end
    C.status='SAVE FAILED: buffer retained; press Retry save before reset/exit'
    return false
end
function C.sample()
    if not C.active then return end
    C.tick=C.tick+1
    local row={sample_index=C.tick,unix_seconds=os.time(),status='unavailable',layers={}}
    row.input_raw=read_input(C.previous_keys)
    C.previous_keys=row.input_raw.keys
    row.action_acceptance_status='unavailable'
    row.ammo_status='hud_required'
    local ok, err=pcall(function()
        local o=resolve()
        row.updater_type=typename(o.updater)
        row.character_hint=row.updater_type == 'app.Cp_A000Updater' and 'Leon_candidate'
            or (row.updater_type == 'app.Cp_A100Updater' and 'Grace_candidate' or 'unknown')
        row.status=o.updater and 'player_found' or 'player_unavailable'
        row.position=components(read(o.transform,'get_Position'), XYZ)
        row.root_rotation=components(read(o.transform,'get_Rotation'), XYZW)
        row.render_view=collect_view(main_view())
        row.camera_type=typename(o.camera)
        collect_cameras(o, row)
        row.game_delta=game_delta(o.updater)
        collect_layers(o.motion, row, function(layer, record)
            for _, name in ipairs(LAYER_GETTERS) do
                record[name]=finite(read(layer, name))
            end
            if record.index == 7 then
                layer7_fields(layer, record)
                record.joints=collect_joints(o.transform, layer, record.get_JointCount, numeric_weight_signature(layer))
            end
        end)
    end)
    if not ok then row.status='sample_error'; row.error=tostring(err) end
    C.frames[#C.frames+1]=row
    if #C.frames>=C.limit then C.save() end
end
re.on_frame(C.sample)
re.on_draw_ui(function()
    if not imgui.tree_node('RE9 3C Collector v'..VERSION) then return end
    imgui.text(C.status)
    imgui.text('Samples: '..#C.frames..' / '..C.limit)
    imgui.text('Primary projection, raw keys, root pose and layer 7. Keep input overlay and ammo HUD in video.')
    if not C.active and not C.pending and imgui.button('Probe interfaces') then C.probe() end
    if not C.active and not C.pending and imgui.button('Start capture') then C.start() end
    if C.active and imgui.button('Stop and save') then C.save() end
    if C.pending and imgui.button('Retry save') then C.save() end
    imgui.tree_pop()
end)
re.on_script_reset(function() if C.active or C.pending then C.save() end end)
return C
