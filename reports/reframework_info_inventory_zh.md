# REFramework 信息获取清单与运行时工具链

> 整理日期：2026-12-01 · 适用：RE Engine PC 版，本项目重点为《Resident Evil Requiem》（RE9）
> 内容来源：REFramework 官方 README / refdocs、RE-BHVT-Editor 上游源码，以及本机游戏目录与仓库的只读实测。
> 证据标注：**官方**＝官方文档或 README；**源码**＝上游仓库代码可查；**实测**＝本机文件核对；**推断**＝由源码/版本记录推导，未经实机验证。

## 目录

1. [定位与分层](#1-定位与分层)
2. [核心功能](#2-核心功能)
3. [可获取信息清单](#3-可获取信息清单)
4. [边界：脚本与资产](#4-边界脚本与资产)
5. [RE-BHVT-Editor 详解](#5-re-bhvt-editor-详解)
6. [本项目实机现状](#6-本项目实机现状)
7. [行动建议](#7-行动建议)
8. [来源与验证状态](#8-来源与验证状态)

---

## 1. 定位与分层

**一句话**：REFramework（praydog，MIT）把一个没有公开 SDK 的 RE Engine 游戏，变成运行时可查询、可 Hook、可脚本驱动的对象系统。它同时是模组加载器、脚本平台和运行时检视工具。

```
游戏 exe 启动
  └─ dinput8.dll 代理注入 + DX11 / DX12 Hook        ← 注入层
       └─ TDB / IL2CPP 类型数据库反射                ← 反射层
            ├─ Lua / C# / C++ 脚本与插件
            ├─ PAK / loose file 资源替换
            └─ 内置工具（Object Explorer、VR、FreeCam…）
                 └─ runtime/re9_3c_collector.lua   ← 本项目采集器
```

**安装与目录**（官方）：非 VR 只解压 `dinput8.dll` 到游戏根目录；VR 解压整个 zip 并装 SteamVR；Proton/Linux 加 `WINEDLLOVERRIDES="dinput8.dll=n,b" %command%`。游戏内按 `Insert` 开面板，Lua UI 位于 **Script Generated UI**。脚本放 `reframework/autorun/`，原生插件 `reframework/plugins/`，配置和数据 `reframework/data/`；目录不可写时退回 `%APPDATA%/REFramework`。支持 DX11 与 DX12；官方支持列表含约 20 款 RE Engine 游戏，包括 Resident Evil Requiem。

## 2. 核心功能

| 能力 | 要点 |
|---|---|
| 注入与加载 | DLL 代理零侵入，删除即卸载；同时 Hook DX11 / DX12 渲染管线 |
| 运行时反射 | `sdk.*` 按名字访问类型、单例、方法、字段、虚函数表，无需符号与逆向 exe |
| 回调与 Hook | `re.on_frame` / `on_draw_ui` / `on_script_reset` / `on_application_entry`；`sdk.hook` 与 `sdk.hook_vtable` 的 pre/post 可改参数与返回值，`SKIP_ORIGINAL` 可跳过原函数 |
| 三层脚本 | Lua（`imgui`、`json`、`fs`、`log`）、C#（强类型代理 + 保存热重载）、C++ DLL（present、engine tick、立体渲染、输入回调，带版本校验） |
| 资源替换 | 拦截引擎文件系统，优先加载目录内 PAK 或 `natives/` loose file，无需重打包原始归档 |
| 内置工具/修正 | Object Explorer、Game Objects Display、Behavior Tree / FSM Editor 入口、Chain Viewer；FreeCam、Timescale、FOV、超宽屏、GUI Hider、第一人称、6DOF VR；RE8 启动崩溃与卡顿等修复 |

在本项目中，它承担的是一条「运行时证据链」：`on_frame` → `sdk.*` 只读查询 → `json.dump_file` 写 `reframework/data/` → `capture_to_csv.cjs` → 报告，全程只读、不改游戏状态。

## 3. 可获取信息清单

| 类别 | 能拿到 | 入口 | 边界 |
|---|---|---|---|
| 类型 / 符号（全量） | 类全名、继承链、实例大小、字段偏移、方法签名与参数/返回类型、vtable index、函数地址、CRC / FQN hash | `sdk.find_type_definition`、`get_methods()`、`get_fields()`、`sdk.get_tdb_version()` | Object Explorer → **Dump SDK** 导出 `il2cpp_dump.json` + C++ SDK headers；RE8 的 dump 近 1 GB，导出时游戏冻结数分钟 |
| 运行时对象图 | 托管 / 原生单例、GameObject、Transform、Component、玩家与敌人状态、动画层与骨骼、相机与 4×4 投影矩阵、主视图尺寸、GUI 元素名、场景与 TimeScale | `sdk.get_managed_singleton`、`obj:call()`、`sdk.get_primary_camera()`、`re.on_pre_gui_draw_element` | 只有当前已实例化对象；getter 名字不等于语义 |
| 引擎生命周期 / 输入 | `via.ModuleEntry` 全部逻辑点（`UpdateMotion`、`UpdateBehavior`、`LockScene`、`PrepareRendering`…）、逐帧回调、256 键键盘状态、菜单态 | `re.on_frame`、`re.on_application_entry(name, fn)`、`reframework:get_keyboard_state()` | 事件挂点比逐帧轮询精确；键盘态仍是每帧采样 |
| 逻辑 / 行为数据 | 行为树、FSM、Motion FSM 树、Timeline 的运行时节点与转移条件 | `sdk.deserialize(rsz_bytes)` 把 RSZ 还原成对象树；RE-BHVT-Editor 可视化 | 编辑器是独立脚本，非框架内置（见第 5 节） |
| 资产 / 文件 | 已加载资源的 `REResource` 句柄与地址、按路径加载资源、`ResourceHolder`；PAK 与 loose file 覆盖 | `sdk.create_resource(type, path)`、`sdk.create_userdata`、`fs.glob` | `fs.*` 沙箱：仅 `reframework/data`、`$natives`、`$autorun`；拒绝绝对路径 / `..`，禁写 dll/exe，`io.popen` 禁用 |
| 框架自身 | 游戏代号、版本串、commit hash、tag、branch、编译日期、配置状态 | `reframework:get_commit_hash()`、`get_tag()`、`get_game_name()` 等 | 用于固化版本基线 |

**拿不到的**：PAK 内全量文件清单与原始字节、未加载 / 未实例化对象、C# 源码、函数体（只有函数地址）、Reflection Properties（文档明确尚不支持）、网络协议明文。

## 4. 边界：脚本与资产

### 「脚本」的三层含义

1. **Mod 脚本**：你写的 Lua / C# / C++，框架负责加载、热重载、重置回调。这是「你的」，不是游戏里的。
2. **游戏逻辑脚本**：RE Engine 不发布脚本文件，C# 逻辑经 IL2CPP 编译成 native 代码。框架给的是元数据 + 函数地址，不是函数体；要看实现需 `il2cpp_dump.json` → Ghidra（`GhidraREFramework` 的 `IL2CPPDumpImporter.java`）或 IDA 反汇编。
3. **数据驱动的「逻辑资产」**：`.bhvt`、`.motfsm2`、`.scn` / RSZ、`UserData` 才是策划逻辑载体，静态解析靠解包工具，运行时靠反射观察。

### 「资产」的能 / 不能

**能**：运行时已加载资源对象、路径、句柄；通过 loose file / PAK 替换资源。官方示例按路径实例化 FSM 资源：

```lua
local fsm = sdk.create_resource("via.motion.MotionFsm2Resource",
  "_Chainsaw/AppSystem/Character/ch0Common/Motion/Fsm/ch0Common.motfsm2"):add_ref()
local objs = sdk.deserialize(rsz_bytes)   -- 示意：RSZ 字节 → 对象树
```

**不能**：批量导出 mesh / 贴图 / 动画、列出 PAK 内全部文件、读取未加载资产。那是 `REE.PAK.Tool`、`ReExtractor`、`RE_RSZ` 与 `references/RE9_STM_Release.list` 的职责。两者互补，不可互相替代：静态工具给「文件与结构」，REFramework 给「行为与逐帧状态」。

## 5. RE-BHVT-Editor 详解

### 5.1 是什么，不是什么

[praydog/RE-BHVT-Editor](https://github.com/praydog/RE-BHVT-Editor)：RE Engine **行为树 / 有限状态机编辑器**，MIT，64 stars / 85 commits。官方 refdocs 明确写：「The Behavior Tree Editor is a Lua script that **isn't part of REFramework**. It may become native and built-in at some point.」

- **不是**框架内置功能，也不是静态资源编辑器；它是挂在 `reframework/autorun/` 下的一组 Lua 脚本，必须游戏正在运行、对象已实例化才能查看与编辑。
- 用途：实时查看角色动作状态机（moveset），改节点、改转移、插入 Lua 驱动逻辑，做招式/连段实验。Nexus 的 MHR 页面把它列为 REFramework 的 optional file「Behavior Tree Editor (moveset editor)」v0.1 WIP（27 KB，2023-01-24），该版本明显旧于 GitHub 仓库。

### 5.2 仓库结构与依赖（源码）

```
reframework/autorun/
  ├─ node_display.lua              131,592 B  主脚本：UI、节点图、序列化
  └─ bhvteditor/
       ├─ BaseHook.lua               8,093 B  Lua 驱动对象基础封装
       ├─ HookManager.lua            1,787 B  按类型分发 hook
       ├─ ActionHook.lua             1,742 B  start / update / end
       ├─ ConditionHook.lua          1,133 B  evaluate
       └─ TransitionEventHook.lua    1,124 B  execute
```

安装即把整个 `reframework/` 目录合并进游戏目录（与 REFramework 的 autorun 合并）。`node_display.lua` 第 1 行做硬依赖检查：

```lua
if imnodes == nil or imgui.set_next_window_size == nil or sdk.hook_vtable == nil then
    re.msg("Your REFramework version is not new enough to use the behavior tree viewer!")
    return
end
```

即需要较新的 **Nightly** 构建（提供 `imnodes`、`hook_vtable` 等 API）。最后一次提交是 2025-05-07「Fix ImGuiStyleVar for nightly REF」，说明它跟随 Nightly API 变化，**版本耦合很强**；此前 2024-04-04 是「Update For DD2」。节点图渲染用 [imnodes](https://github.com/Nelarius/imnodes)。

### 5.3 能看什么

`re.on_draw_ui` 里从玩家 GameObject 取三个组件，各自展开成树（源码 1971–2026 行）：

- `via.motion.MotionFsm2` → **Motion FSM2**：逐 layer 显示节点
- `via.motion.MotionJackFsm2` → **Motion Jack FSM2**
- `via.behaviortree.BehaviorTree` → **Behavior Tree**：遍历 `get_trees()`
- 另有 **Custom address** 输入框，可用 `sdk.to_managed_object` 对任意地址逐 layer 查看

面板里可展开：Nodes / Sorted Nodes / Root node / Layer、Actions / Action Methods、Conditions / Expression Tree Conditions、Transition Events / States / Start States / IDs / Attributes、Tags、UVar（`ConditionUserVariable`）。节点图由 imnodes 绘制并可联动 `object_explorer:handle_address()`；还能调用 `setCurrentNode(...)` 强制切到指定节点，用于逐节点验证动作。

### 5.4 能改什么（README 口径）

**运行时保存 / 加载树**：

| 项目 | 支持情况 |
|---|---|
| Tree 对象 | Actions、Conditions、Transition Events（三者均支持自定义 Lua 代码） |
| 字段 / 属性 | 多数基本类型（int / enum / float 等）、`System.Guid`、`via.vec2/3/4` |
| 不支持 | 数组 / `List.*`、指向其他托管对象的指针、未知 ValueTypes |
| 增删节点 | 已加入（README 中 Coming Soon 被划掉）；源码用 `tree:get_actions():push_back(sdk.create_instance(...))` 等实现 |

**Save / Load**：菜单 `Save` / `Load`，`save_tree(tree, "bhvteditor/<name>_saved_tree.json")`、`load_tree(layer, tree, file)`，Load 通过 `fs.glob` 枚举 `bhvteditor/*.json`。路径受 `fs` 沙箱约束，落在 `reframework/data/bhvteditor/`。**这是 JSON 快照，不是写回 PAK 的资源文件**——重启游戏后需手动 Load，不是持久化模组。

### 5.5 Lua 驱动对象

通过 `sdk.hook_vtable` 给节点对象挂 per-object hook，把不存在的游戏逻辑用 Lua 补上；也可插入 dummy 对象实现纯 Lua 功能。`HookManager` 用 `obj:get_type_definition():is_a(...)` 把 `via.behaviortree.Action` / `Condition` / `TransitionEvent` 分发到对应 Hook 类（源码可查）。

| 对象 | 回调 | 触发时机 |
|---|---|---|
| Action | `start` | 节点每次开始运行，一次 |
| Action | `update` | 节点活跃期间每帧 |
| Action | `end` | 节点结束 / 转移到别的状态，一次 |
| Condition | `evaluate` | 节点活跃期间每帧；返回 `true` 触发条件关联状态转移 |
| TransitionEvent | `execute` | 特定状态转移时，一次；单次转移可跑多个事件 |

默认 payload 形如 `return function(storage, obj, arg) end`，`storage` 用于跨回调保存状态。官方示例：给所有子节点挂 on-hit 效果、命中时动态调游戏速度、给特定节点加自定义 action、改转移状态做循环连段、在 MHR 里复刻 Vergil 招式。refdocs 提示：较新版本更推荐用 **custom actions** 而非 Lua 条件求值器。

### 5.6 RE9 适配现状（关键，源码结论）

`node_display.lua` 的 `get_localplayer()`（499–539 行）只有五个分支：`re2` / `re3`、`dmc5`、`mhrise`、`re8`、`dd2`，**没有 RE9 / Requiem**，也没有 re4、sf6、mhwilds。而 `re.on_draw_ui` 开头就是 `local player = get_localplayer(); if not player then return end`。

结论（**源码**）：在 RE9 上玩家解析返回 nil，整个 UI 不绘制，连 Custom address 入口也到不了。要用于本项目，必须补一个分支。可参照本项目采集器已验证的对象链：

```lua
elseif gn == "re9" or gn == "requiem" then
    local cm = sdk.get_managed_singleton("app.CharacterManager")
    if cm == nil then return nil end
    local ctx = cm:call("get_PlayerContextFast")
    if ctx == nil then return nil end
    local updater = ctx:call("get_Updater")
    if updater == nil then return nil end
    return updater:call("get_GameObject")
```

`gn = reframework:get_game_name()` 在 RE9 上到底返回 `re9` 还是别的值，需先在实机打印确认再写分支；上述补丁仅为起点，**未在 RE9 实机验证**（推断）。此外 `via.motion.MotionFsm2` / `BehaviorTree` 组件在 RE9 玩家对象上是否存在、类型名是否变化，也需 Object Explorer 核实。

### 5.7 局限与风险

- 维护低频（最近提交 2025-05），核心适配停留在 MHR / DD2 时代；RE9 属 2026 年新引擎版本，兼容性未知。
- 强依赖 Nightly 的 `imnodes` / `hook_vtable` / ImGui 枚举，REF 升级易导致样式或 API 失效。
- `HookManager:remove` 注释明确「unhooking the vtable is not implemented」——hook 移除未实现，仅做失效处理。
- 只改运行时内存，Save 产物是 JSON 快照；不支持数组 / 指针 / 未知 ValueTypes 字段。
- 属于写入型工具（改节点、改字段、切状态），会影响游戏逻辑；离线单机使用，勿用于联网内容。

## 6. 本项目实机现状（只读实测，2026-12-01）

| 项 | 实测值 | 结论 |
|---|---|---|
| 游戏目录 `reframework/autorun/re9_3c_collector.lua` | 7,258 B，sha256 `5c11a227…` | 旧版 |
| 仓库 `runtime/re9_3c_collector.lua`（v0.4） | 23,184 B，sha256 `0afc8a24…` | 与游戏目录**不一致**，新字段尚未实机采集 |
| `reframework/data/re9_3c_probe_20261130T122611Z_1.json` | `re9-3c-probe/1 v0.1.0` | 8 个对象、共 2,254 个方法签名（updater 1,191、manager 262、TreeLayer 218、context 184、Motion 175、camera 114、Transform 67、GameObject 43）；仓库内无副本 |
| `reframework/data/re9_3c_capture_20261130T122614Z_2.json` | 1.48 MB | 未回传仓库 |
| 仓库 `web-3c/captures/re9_3c_capture_20261130T170327Z_2.json` | 2,144 样本，9 层，双相机 FOV | v0.3 字段；**不含** v0.4 的 `input_raw` / `render_view` / `root_rotation` / 投影矩阵 |
| 游戏根目录 | `re_chunk_000.pak` + `patch_001…005`、`sub_000` 系列 | 无 `natives/`，无 `il2cpp_dump.json`、无 `sdk/` → Dump SDK 未跑、loose file 未启用 |
| `dinput8.dll` | 23,096,320 B，2026-11-05 | 具体 commit / tag 未记录，建议用 `reframework:get_commit_hash()` 固化 |

## 7. 行动建议（按依赖顺序）

1. **同步采集器并重采**：从仓库根目录运行 `powershell -ExecutionPolicy Bypass -File .\runtime\install.ps1`（会自动备份），进游戏点 **Probe interfaces** 并跑 `runtime/README_zh.md` 的两段验收；把 `reframework/data/` 新产出的 probe/capture 回传 `web-3c/captures/`。否则 v0.4 新字段永远不会出现在证据链里。
2. **导出全量 TDB**：Object Explorer → **Dump SDK**，把 RE9 的 `il2cpp_dump.json` 落到非系统盘并加入 `.gitignore`。用它做全量方法检索，替代 `inventory_type()` 只扫 8 层父类型的局部视角，定位弹量 getter、动作受理字段、`getJointBlendRate` 参数语义。
3. **固化版本基线**：把下列元信息写进 probe JSON 头，避免 REF / 游戏更新后 getter 漂移无从判断。

   ```lua
   local meta = {
     tdb_version = sdk.get_tdb_version(),
     ref_commit  = reframework:get_commit_hash(),
     ref_tag     = reframework:get_tag(),
     ref_built   = reframework:get_build_date(),
     game        = reframework:get_game_name(),
   }
   ```

4. **输入侧减调用**：`read_input()` 里 7 次 `is_key_down` 可换成一次 `reframework:get_keyboard_state()`（256 项），保留全键状态便于录像对齐；索引起始要实机核对一次，时基仍是 `on_frame` 轮询。要事件级时刻请改用 `sdk.hook` 或 `re.on_application_entry("UpdateMotion", fn)`。
5. **BHVT 接入（可选，需适配）**：先确认 REFramework 为 Nightly 且 `imnodes` / `hook_vtable` 可用；打印 `reframework:get_game_name()`；按 5.6 补 RE9 玩家分支；再用 Object Explorer 确认 `MotionFsm2` / `BehaviorTree` 组件存在后，只读查看节点图。**先只读观察，不改节点**，验证稳定后再考虑 Save / Load JSON 快照。
6. **静态与运行时对齐**：用 `sdk.create_resource` / `sdk.deserialize` 把已解出的 `.motfsm2`、`.scn` RSZ 与运行时 Motion 层 ID 对上，让静态资源结构与逐帧行为证据互相印证。

## 8. 来源与验证状态

**官方 / 上游**

- [REFramework GitHub README（安装、支持游戏、内置 mod / 修复）](https://github.com/praydog/REFramework)
- [REFramework 官网（PAK / loose file、Lua / C# / C++、Object Explorer、VR）](http://reframework.praydog.com/)
- [Nightly 构建](https://github.com/praydog/REFramework-nightly/releases)
- [refdocs：`sdk`](https://refdocs.praydog.com/api/sdk.html) · [`re` 回调](https://refdocs.praydog.com/api/re.html) · [`reframework`](https://refdocs.praydog.com/api/reframework.html) · [`fs`](https://refdocs.praydog.com/api/fs.html) · [`RETypeDefinition`](https://refdocs.praydog.com/api/types/RETypeDefinition.html) · [`REResource`](https://refdocs.praydog.com/api/types/REResource.html)
- [Object Explorer / Dump SDK](https://refdocs.praydog.com/object_explorer/object_explorer.html)
- [Behavior Tree Editor（refdocs，明确非框架内置）](https://refdocs.praydog.com/bhvt_editor/bhvt_editor.html)
- [RE-BHVT-Editor 仓库](https://github.com/praydog/RE-BHVT-Editor) · [README](https://github.com/praydog/RE-BHVT-Editor/blob/main/README.md) · [cursey 的 reframework-book 同页](https://cursey.github.io/reframework-book/bhvt_editor/bhvt_editor.html)
- [GhidraREFramework（把 il2cpp_dump 导入 Ghidra 恢复符号）](https://github.com/Fexty12573/GhidraMHRise)
- [Nexus MHR REFramework 页面（BHVT 编辑器作为 optional file，v0.1 WIP）](https://www.nexusmods.com/monsterhunterrise/mods/26?tab=files)

**本地**

- `runtime/README_zh.md`、`runtime/re9_3c_collector.lua`、`runtime/install.ps1`
- `web-3c/captures/re9_3c_capture_20261130T170327Z_2.json`、`reports/tps_3c_research_plan_and_toolchain_zh.md`

**验证状态**：第 6 节全部为本机文件核对（实测）；5.2–5.6 的 UI 面板、依赖检查、Save/Load 路径、游戏分支与 Hook 机制来自上游源码（源码）；RE9 补丁方案、RE9 组件存在性、Nightly 具体版本要求为推断，**尚未实机验证**。本文档未改动任何游戏文件或仓库既有文件。
