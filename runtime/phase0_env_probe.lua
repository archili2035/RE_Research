-- RE9 Phase-0 environment probe. Read-only game queries; writes only into reframework/data.
-- Install: copy to <game>/reframework/autorun/ and start the game.
-- Output: reframework/data/re9_phase0_env.json plus phase0_fs_smoke.txt.
local P = { status = 'waiting for startup frame', frames = 0, done = false }

local function safe(fn)
    local ok, value = pcall(fn)
    if ok then return value end
    return nil
end

local function fs_smoke()
    local result = {}
    result.write_ok = pcall(fs.write, 'phase0_fs_smoke.txt', 'phase0-ok')
    result.read_back = safe(function() return fs.read('phase0_fs_smoke.txt') end)
    result.glob = safe(function() return fs.glob('phase0.*') end)
    return result
end

function P.run()
    local ref = {
        version = safe(function() return reframework:get_version_string() end),
        commit = safe(function() return reframework:get_commit_hash() end),
        tag = safe(function() return reframework:get_tag() end),
        branch = safe(function() return reframework:get_branch() end),
        commit_count = safe(function() return reframework:get_commit_count() end),
        commits_past_tag = safe(function() return reframework:get_commits_past_tag() end),
        build_date = safe(function() return reframework:get_build_date() end),
        build_time = safe(function() return reframework:get_build_time() end),
    }
    local tdb = safe(function() return sdk.get_tdb_version() end)
    local report = {
        schema = 're9-phase0-env/1',
        captured_utc = os.date('!%Y-%m-%dT%H:%M:%SZ'),
        game_name = safe(function() return reframework:get_game_name() end),
        ref = ref,
        tdb_version = tdb,
        tdb_is_83 = (tdb == 83),
        bhvt_deps = {
            imnodes = (imnodes ~= nil),
            hook_vtable = (sdk.hook_vtable ~= nil),
            set_next_window_size = (imgui.set_next_window_size ~= nil),
        },
        fs = fs_smoke(),
        note = 'Runtime truth for REF commit / TDB version. DLL-inferred commit f00d6bee is a cross-check only.',
    }
    local ok, result = pcall(json.dump_file, 're9_phase0_env.json', report, 2)
    if ok and result == true then
        P.status = 'Saved: reframework/data/re9_phase0_env.json (tdb=' .. tostring(tdb) .. ')'
    else
        P.status = 'SAVE FAILED: ' .. tostring(result)
    end
    log.info('[phase0] ' .. P.status)
    return report
end

re.on_frame(function()
    if P.done then return end
    P.frames = P.frames + 1
    if P.frames < 120 then return end
    P.done = true
    safe(P.run)
end)

re.on_draw_ui(function()
    if not imgui.tree_node('RE9 Phase-0 Env Probe') then return end
    imgui.text(P.status)
    if imgui.button('Run / re-run probe') then safe(P.run) end
    imgui.tree_pop()
end)

return P
