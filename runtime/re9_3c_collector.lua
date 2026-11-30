-- RE9 research collector v0.3. Read-only game queries.
local C = { active = false, frames = {}, status = 'Ready (runtime fields unverified)',
    limit = 3600, tick = 0, sequence = 0, pending = false }
local VERSION = '0.3.0'
local LAYER_LIMIT = 16
local LAYER_GETTERS = {'get_MotionBankID', 'get_MotionID', 'get_Frame', 'get_EndFrame', 'get_Speed', 'get_BlendRate'}
local LAYER7_GETTERS = {'get_JointMaskID', 'get_ActiveJointMaskID', 'get_JointMaskIDMode',
    'get_BlendMode', 'get_AppendBlendMode', 'get_AppendBlendRate', 'get_BaseLayerNo', 'get_WorldRotationBlend', 'get_JointCount'}
local JOINTS = {'Hip', 'Spine_2', 'L_Arm_Hand', 'R_Arm_Hand', 'L_Leg_Toes', 'R_Leg_Toes'}
local FOV_GETTERS = {'get_FOV', 'get_Fov', 'get_FieldOfView'}
local CONTROLLER_CAMERA_SOURCE = 'getPlayerCameraController().get_Camera()'
local PRIMARY_CAMERA_SOURCE = 'sdk.get_primary_camera()'
local TIMING = {
    sample_index={source='REFramework re.on_frame', unit='callback', validation='callback_counter'},
    unix_seconds={source='Lua os.time()', unit='seconds', validation='coarse_wall_clock'},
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

local function collect_joints(transform, layer, joint_count, inspect)
    local result = {}
    joint_count = finite(joint_count)
    for _, name in ipairs(JOINTS) do
        local joint = read(transform, 'getJointByName', name)
        local row = {name=name, status='unavailable'}
        if joint then
            row.position = components(read(joint, 'get_Position'), XYZ)
            row.rotation = components(read(joint, 'get_Rotation'), XYZW)
            row.status = row.position and row.rotation and 'read'
                or ((row.position or row.rotation) and 'partial' or 'values_unavailable')
            if inspect then inspect(joint) end

            local hash = finite(read(joint, 'get_NameHash'))
            if hash and hash >= 0 and hash <= 4294967295 and hash % 1 == 0 then
                local index = finite(read(layer, 'getJointIndexByNameHash', hash))
                -- Validate the index in this layer's namespace before passing it back to the engine.
                if joint_count and joint_count % 1 == 0 and index and
                    index >= 0 and index < joint_count and index < 4294967295 and index % 1 == 0 then
                    row.layer_joint_index = index
                    row.getJointBlendRate = finite(read(layer, 'getJointBlendRate', index))
                end
            end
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
local function inventory(obj)
    local result = {type=typename(obj) or 'unavailable', methods={}}
    attempt(function()
        local td = obj:get_type_definition()
        local seen = {}
        for depth=1,8 do
            if not td then break end
            for _, m in ipairs(td:get_methods()) do
                local name = m:get_name()
                local key = td:get_full_name() .. ':' .. name .. ':' .. m:get_num_params()
                if not seen[key] then
                    seen[key]=true
                    result.methods[#result.methods+1]={name=name, params=m:get_num_params(),
                        declaring_type=td:get_full_name()}
                end
            end
            td = td:get_parent_type()
        end
    end)
    return result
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
        timing=TIMING, game_delta=game_delta(objects.updater)}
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
            row.joints=collect_joints(objects.transform, layer, row.get_JointCount, function(joint)
                if not report.objects.joint then report.objects.joint=inventory(joint) end
            end)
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
        timing=TIMING,
        field_status={motion='candidate getters; validate with video',position='candidate get_Position',
            layer_blend='get_BlendRate is an unverified layer getter',
            direction_weights='unavailable; motion-tree direction weights were not identified',
            ammo='unavailable',input='unavailable',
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
    local ok, err=pcall(function()
        local o=resolve()
        row.updater_type=typename(o.updater)
        row.character_hint=row.updater_type == 'app.Cp_A000Updater' and 'Leon_candidate'
            or (row.updater_type == 'app.Cp_A100Updater' and 'Grace_candidate' or 'unknown')
        row.status=o.updater and 'player_found' or 'player_unavailable'
        row.position=components(read(o.transform,'get_Position'), XYZ)
        row.camera_type=typename(o.camera)
        collect_cameras(o, row)
        row.game_delta=game_delta(o.updater)
        collect_layers(o.motion, row, function(layer, record)
            for _, name in ipairs(LAYER_GETTERS) do
                record[name]=finite(read(layer, name))
            end
            if record.index == 7 then
                layer7_fields(layer, record)
                record.joints=collect_joints(o.transform, layer, record.get_JointCount)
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
    imgui.text('Controller and primary cameras, layer 7 and game-delta candidates.')
    if not C.active and not C.pending and imgui.button('Probe interfaces') then C.probe() end
    if not C.active and not C.pending and imgui.button('Start capture') then C.start() end
    if C.active and imgui.button('Stop and save') then C.save() end
    if C.pending and imgui.button('Retry save') then C.save() end
    imgui.tree_pop()
end)
re.on_script_reset(function() if C.active or C.pending then C.save() end end)
return C
