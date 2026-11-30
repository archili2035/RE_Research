-- RE9 research collector v0.2. Read-only game queries.
local C = { active = false, frames = {}, status = 'Ready (runtime fields unverified)',
    limit = 3600, tick = 0, sequence = 0, pending = false }
local VERSION = '0.2.0'
local LAYER_LIMIT = 16
local LAYER_GETTERS = {'get_MotionBankID', 'get_MotionID', 'get_Frame', 'get_EndFrame', 'get_Speed', 'get_BlendRate'}
local FOV_GETTERS = {'get_Fov', 'get_FOV', 'get_FieldOfView'}
local GAME_DELTA = {source='app.AppBehaviorBase.get_DeltaSecond (player updater)',
    unit='seconds', validation='unverified'}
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

local function collect_camera(camera, transform)
    local result = {status='unavailable'}
    if not camera then return result end

    result.object_type = typename(camera)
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
    -- Compare identities without persisting addresses or substituting a different camera.
    result.primary_match = attempt(function()
        local primary = sdk.get_primary_camera()
        local address = camera:get_address()
        local primary_address = primary and primary:get_address()
        if address and address ~= 0 and primary_address and primary_address ~= 0 then
            return address == primary_address
        end
    end)

    if result.position and result.rotation and result.fov ~= nil then
        result.status = 'read'
    elseif result.position or result.rotation or result.fov ~= nil then
        result.status = 'partial'
    else
        result.status = 'values_unavailable'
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
    local camera_game_object = read(camera_object, 'get_GameObject')
    return {manager=cm, context=pc, updater=updater, game_object=go, transform=transform,
        motion=motion, camera=camera, camera_object=camera_object,
        camera_transform=read(camera_game_object, 'get_Transform')}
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
        timing={game_delta=GAME_DELTA}, game_delta=game_delta(objects.updater)}
    for _,name in ipairs({'manager','context','updater','game_object','transform','motion','camera',
        'camera_object','camera_transform'}) do
        report.objects[name]=inventory(objects[name])
    end
    collect_layers(objects.motion, report, function(layer, row)
        row.type=typename(layer)
        if row.index == 0 then report.objects.layer0=inventory(layer) end
    end)
    if not report.objects.layer0 then report.objects.layer0=inventory(nil) end
    report.camera=collect_camera(objects.camera_object, objects.camera_transform)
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
        timing={game_delta=GAME_DELTA},
        field_status={motion='candidate getters; validate with video',position='candidate get_Position',
            layer_blend='get_BlendRate is an unverified layer getter',
            direction_weights='unavailable; motion-tree direction weights were not identified',
            ammo='unavailable',input='unavailable',
            camera='controller camera component; pose and FOV are unverified render candidates'},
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
        collect_layers(o.motion, row, function(layer, record)
            for _, name in ipairs(LAYER_GETTERS) do
                record[name]=finite(read(layer, name))
            end
        end)
        row.camera_type=typename(o.camera)
        row.camera=collect_camera(o.camera_object, o.camera_transform)
        row.game_delta=game_delta(o.updater)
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
    imgui.text('Layer, camera and game-delta candidates. Video and input sync are pending.')
    if not C.active and not C.pending and imgui.button('Probe interfaces') then C.probe() end
    if not C.active and not C.pending and imgui.button('Start capture') then C.start() end
    if C.active and imgui.button('Stop and save') then C.save() end
    if C.pending and imgui.button('Retry save') then C.save() end
    imgui.tree_pop()
end)
re.on_script_reset(function() if C.active or C.pending then C.save() end end)
return C
