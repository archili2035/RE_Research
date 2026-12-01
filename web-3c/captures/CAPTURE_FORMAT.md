# RE9 3C Capture 数据格式与解析口径

本目录存放 RE9（《Resident Evil Requiem》）实机逐帧 3C 采样 JSON。`CAPTURE_FORMAT.md` 是**字段字典与解析方法**，`ANALYSIS.md` 是**这两份数据的实际解析结果**，`parse_capture.py` 是**可复用的解析器**。

> **口径纪律**：采集器是「只读 getter 快照」，不是引擎语义说明书。下文把每个字段拆成「来源 getter」「原始类型」「实测取值」「验证状态」四层。凡是 `field_status` / `timing` 标注 `unverified` 的，本文一律称「候选」，不当作已确认结论。

---

## 0. 快速开始

```bash
cd web-3c/captures
python parse_capture.py                       # 扫描全部 re9_3c_capture_*.json，生成报告与派生表
python parse_capture.py A.json B.json --emit all
python parse_capture.py --emit md             # 只重生成 ANALYSIS.md
```

零第三方依赖，Python 3.9+。产物：

| 文件 | 内容 |
| --- | --- |
| `ANALYSIS.md` | 结论先行 + 11 章完整解析报告（含字段可用性审计、动作事件时间线） |
| `derived/<stem>.schema.json` | 逐字段 profile：出现率、类型、数值范围、离散取值榜 |
| `derived/<stem>.summary.json` | 报告全部统计的结构化版本，供脚本二次消费 |
| `derived/<stem>.timeline.csv` | **逐样本宽表**：时间、位姿、速度、相机、9 层、掩码、关节位姿 |
| `derived/<stem>.segments.csv` | **状态段时间线**：每层每次 Bank/Motion 切换的起止 index 与 `t_game` |

已有的 `runtime/capture_to_csv.cjs` 输出的是**长表**（一行一个 sample×layer），与本工具的宽表互补，两者不冲突。

---

## 1. 数据是怎么产生的

采集器源码：`runtime/re9_3c_collector.lua`（仓库当前为 **v0.4.0**）。说明：`runtime/README_zh.md`，CSV 转换器 `runtime/capture_to_csv.cjs`，本地验证 `runtime/tests/collector_test.lua` 与 `runtime/tests/csv_test.cjs`。

采集链路（每次 `re.on_frame` 回调执行一次 `C.sample()`）：

```
sdk.get_managed_singleton('app.CharacterManager')
  └─ get_PlayerContextFast() → get_Updater()          # app.Cp_A000Updater 等
       ├─ get_GameObject() → get_Transform()          # position / rotation / joints
       ├─ getComponent(System.Type, via.motion.Motion)
       │    └─ getLayerCount() / getLayer(i)          # 9 层动画层
       ├─ getPlayerCameraController() → get_Camera()  # camera
       ├─ get_DeltaSecond()                           # game_delta
       └─ sdk.get_primary_camera()                    # primary_camera
  └─ 每帧 append 到 C.frames，Stop 时 json.dump_file()
```

几个决定数据边界的实现细节：

- **`read(obj, name, ...)` 只调用显式命名、非静态、参数个数精确匹配的方法**；`pcall` 失败返回 `nil`。所以「字段缺失」通常意味着方法不存在、签名不符或抛异常，不是数据丢失。
- **`finite(v)` 过滤 NaN / ±Inf**，`components()` 要求一个向量的全部分量都有限，否则整个向量为 `nil`。真实的 `0` 和 `false` 会原样保留。
- `LAYER_LIMIT = 16`，`C.limit = 3600` 份样本（约 60 秒 @60fps）。本次两份都没触顶。
- **只读**：采集器不写游戏状态，不改帧，不做延迟测量。`clock` 字段明确写了 `no latency measurement`。

### 1.1 本目录两份数据

| 文件 | 采集器版本 | 样本数 | 时长 | 主要差异 |
| --- | --- | ---: | ---: | --- |
| `re9_3c_capture_20261130T163608Z_1.json` | **0.2.0** | 2104 | 35.135 s | 只有控制器相机；无 `primary_camera`、无第 7 层 getter / joints |
| `re9_3c_capture_20261130T170327Z_2.json` | **0.3.0** | 2144 | 35.734 s | 增加双相机、相机 `source`、第 7 层 9 个 getter 与 6 个 joint |

两份都是 `schema = "re9-3c-capture/1"`，**schema 版本没变但字段集变了** —— 解析时必须做字段存在性检查，不能按 schema 硬编码。第 0 层动作组交集 16 组、段序列完全不同，属于同一角色/同一关卡的**两段不同操作录制**，不是重复采集。

两者都**没有**当前 v0.4 源码会写的 `root_rotation`、`render_view`、`input_raw`、`ammo`、`action_acceptance`、`projection_matrix`、`input_bindings`。历史数据不能反向补齐。

---

## 2. 顶层字段

| 字段 | 类型 | 来源 / 含义 | 本目录实测 | 验证状态 |
| --- | --- | --- | --- | --- |
| `schema` | str | 固定 `re9-3c-capture/1` | 两份一致 | 契约标识，**不代表字段集相同** |
| `version` | str | 采集器版本 | `0.2.0` / `0.3.0` | 判断字段集的唯一可靠依据 |
| `started_utc` | str | `C.start()` 时 `os.date('!%Y-%m-%dT%H:%M:%SZ')` | `2026-11-30T16:36:08Z` / `17:03:27Z` | 墙钟，与 `unix_seconds` 同源 |
| `clock` | str | 采集器自述时基说明 | `sample_index: on_frame callback; unix_seconds: coarse wall clock; no latency measurement` | 直接采信 |
| `timing` | dict | 各时基的 `source` / `unit` / `validation` | _1 只有 `game_delta`；_2 有 `game_delta` + `sample_index` + `unix_seconds` | **`game_delta` 标注 `unverified`** |
| `field_status` | dict | 采集器对每组字段的自述可信度 | _1 有 7 组；_2 有 9 组（多 `layer7`、`layer7_joints`） | 自述，不是验证结论 |
| `input_bindings` | list | 7 个按键的 `control` / Windows VK | **两份都无**（v0.4 才有） | — |
| `samples` | list | 逐帧样本 | 2104 / 2144 | 见下节 |

`field_status` 里反复出现的几条，决定了整份数据能用来做什么：

| 原文 | 实际约束 |
| --- | --- |
| `motion: candidate getters; validate with video` | Bank / Motion / Frame 只是候选读数，动作名映射需录像或静态资源核对 |
| `camera: ... pose and FOV are unverified render candidates` | 相机位姿与 FOV **未被证明**就是当帧渲染所用 |
| `layer_blend: get_BlendRate is an unverified layer getter` | 不能当混合权重 |
| `direction_weights: unavailable` | 方向混合树权重**根本没采到** |
| `ammo: unavailable` / `input: unavailable` | 弹量与输入不可得 |
| `position: candidate get_Position` | 位置语义为候选，虽然数值自洽 |

---

## 3. sample 级字段

每份 `samples[i]` 对应一次 `on_frame` 回调。

| 字段 | 类型 | 来源 getter | 实测取值 | 说明 / 陷阱 |
| --- | --- | --- | --- | --- |
| `sample_index` | int | `C.tick` 自增 | 1…2104 / 1…2144，严格连续无重复 | **回调序号，不是游戏帧号**；不含延迟测量 |
| `unix_seconds` | int | `os.time()` | 37 个不同值，跨度 36 s | **整秒精度**，只能对齐到秒，不能做帧级同步 |
| `status` | str | `o.updater and 'player_found'` | 全 `player_found` | 其他可能值：`player_unavailable`、`sample_error` |
| `error` | str | `pcall` 失败信息 | 无 | 仅 `sample_error` 时出现 |
| `updater_type` | str | `typename(o.updater)` | 全 `app.Cp_A000Updater` | 玩家 updater 类型 |
| `character_hint` | str | 由 updater 类型推断 | 全 `Leon_candidate` | `Cp_A000Updater`→Leon、`Cp_A100Updater`→Grace、否则 `unknown`。**只是推断** |
| `position` | `{x,y,z}` | `get_GameObject().get_Transform().get_Position()` | x −24.00…−16.97、y ≈16.780、z 21.78…24.42 | 单位米、+Y 向上；`position.y` 波动 <0.002 m，本段平地 |
| `root_rotation` | `{x,y,z,w}` | 同上 `get_Rotation()` | **两份都无** | v0.4 才写；没有它就不能算角色朝向 |
| `render_view` | dict | `via.SceneManager.get_MainView().get_Size()` | **两份都无** | v0.4 才写 `width_px` / `height_px` / `aspect` |
| `input_raw` | dict | `reframework:is_key_down(VK)` | **两份都无** | v0.4 才写 `keys` / `edges` / `menu_open` |
| `ammo` / `ammo_status` | dict / str | — | **两份都无** | v0.4 只写 `ammo_status='hud_required'`，弹量必须取录像 HUD |
| `action_acceptance` / `action_acceptance_status` | dict / str | — | **两份都无** | v0.4 只写 `status='unavailable'`；游戏接受接口尚未验证 |
| `camera_type` | str | `typename(o.camera)` | 全 `app.PlayerTPSCameraController` | 第三人称越肩控制器 |
| `camera` | dict | `getPlayerCameraController().get_Camera()` | 见第 4 节 | 控制器相机 |
| `primary_camera` | dict | `sdk.get_primary_camera()` | 仅 _2 有 | 引擎主相机 |
| `game_delta` | float | `app.AppBehaviorBase.get_DeltaSecond` | 中位 0.01665 s、累计 35.135 / 35.734 s | **单位秒、`validation=unverified`**；见第 9.1 节 |
| `layer_count` | int | `getLayerCount()` | 恒 9 | 合法零层也会记为 `read` |
| `layer_limit` | int | `LAYER_LIMIT` | 恒 16 | 采样上限，不是引擎层数 |
| `layer_count_status` | str | `read` / `read_failed` / `motion_unavailable` | 全 `read` | `read_failed` 时只试读第 0 层，层数与截断标记留空 |
| `layer_truncated` | bool | `count > 16` | 全 `false` | — |
| `layers` | list | `getLayer(i)` | 每 sample 9 条，全部 `status=found` | 见第 5 节 |

### 3.1 三套时基，怎么选

| 时基 | 精度 | 用途 | 不要用在哪 |
| --- | --- | --- | --- |
| `sample_index` | 1 回调 | 主索引、状态段切分、跨字段对齐 | 不要当游戏帧号、不要当毫秒 |
| `unix_seconds` | 1 秒 | 和录像粗对齐、判断录制时长 | 不要算速度、不要算帧间隔 |
| 累计 `game_delta` | 浮点秒 | 重建 `t_game`、算瞬时速度、段时长 | 引擎语义未验证，不要写进正式契约 |

`parse_capture.py` 用累计 `game_delta` 生成 `t_game`，理由是它与整秒墙钟跨度吻合（35.135 s vs 36 s、35.734 s vs 36 s，隐含 59.88 / 60.00 fps）。

项目本地另有一条**独立验证**（见 `.workbuddy/memory/2026-12-01.md`）：_1 的第 3 层 `100/1200` 换弹共 310 帧，对应累计 `game_delta` 约 5.15 s，即约 60 帧/秒，支持「delta 单位为秒、动作源 60 fps」。要注意区分两个层面：**采集器 `timing.game_delta.validation` 仍写 `unverified`（字段自述）**，而项目已从动作帧推进给出验证证据（外部结论）。引用时不要混用，也不要把 `game_delta` 直接写进正式数据契约。

---

## 4. `camera` / `primary_camera`

| 字段 | 类型 | 来源 | 实测 | 说明 |
| --- | --- | --- | --- | --- |
| `status` | str | 采集器判定 | 全 `read` | `read` = position+rotation+FOV 全可读；`partial` = 部分；`values_unavailable` = 对象在但读数空；`unavailable` = 读不到对象 |
| `source` | str | 常量 | `getPlayerCameraController().get_Camera()` / `sdk.get_primary_camera()` | 仅 _2 有 |
| `transform_source` | str | 常量 | `get_GameObject().get_Transform()` | 仅 _2 有 |
| `object_type` | str | `get_type_definition():get_full_name()` | 全 `via.Camera` | — |
| `position` | `{x,y,z}` | `get_Transform().get_Position()` | 见 `ANALYSIS.md` 第 5 章 | 世界坐标，单位米 |
| `rotation` | `{x,y,z,w}` | `get_Transform().get_Rotation()` | 模长恒 1.000000 | 合法单位四元数 |
| `fov` | float | `FOV_GETTERS` 依次尝试 `get_FOV` → `get_Fov` → `get_FieldOfView` | 25.00–44.43° / 25.00–43.78° | **轴向与单位未验证**，见 4.3 |
| `fov_getter` | str | 命中的 getter 名 | 全 `get_FOV` | — |
| `primary_match` | bool | `camera:get_address() == primary:get_address()` | 全 `false` | **重要，见 4.1** |
| `projection_matrix` | 4×4 list | `via.Camera.get_ProjectionMatrix()` | **两份都无** | v0.4 才写；用于反推 FOV 轴向 |
| `projection_status` / `projection_source` | str | — | 无 | v0.4 才有 |

### 4.1 `primary_match = false` 但两路数值逐样本完全一致

_2 的 2144 份样本里，`camera` 与 `primary_camera` 的 `position.xyz`、`rotation.xyzw`、`fov` **逐字段精确相等**（最大绝对差 0.0），但 `primary_match` 恒为 `false`。

原因是采集器比较的是两个**对象的地址**：

```lua
if camera and primary then
  result.camera.primary_match = camera:get_address() == primary:get_address()
end
```

同一相机的不同包装对象 / 组件实例可以有不同地址，却指向同一份 Transform 与 FOV。**正确读法**：这两路是同一渲染候选的两次读取，**不构成独立验证**；`primary_match=false` 不能解读为「控制器相机和渲染相机是两台不同相机」。反过来，也不能因为数值相同就断言「这就是当帧渲染相机」—— 采集器明确写了 `render timing unverified`。

### 4.2 四元数换算（解析器实现）

坐标系沿用 `web-3c/src/contracts.ts`：右手、+Y 向上、偏航零点 −Z、正偏航向左、正俯仰向上。设 `q = (x, y, z, w)`：

```
forward = normalize( (-2(xz + wy), -2(yz - wx), -1 + 2(x² + y²)) )
right   = normalize( (1 - 2(y² + z²), 2(xy + wz), 2(xz - wy)) )
up      = normalize( (2(xy - wz), 1 - 2(x² + z²), 2(yz + wx)) )

yaw   = degrees(atan2(-forward.x, -forward.z))
pitch = degrees(asin(clamp(forward.y, -1, 1)))
roll  = degrees(atan2(dot(up, right_flat), dot(up, up_flat)))
       right_flat = normalize(cross(forward, (0,1,0)))
       up_flat    = normalize(cross(right_flat, forward))
```

解析器把它实现为 `quat_axes()`，并把结果写进 `timeline.csv` 的 `cam_yaw_deg` / `cam_pitch_deg` / `cam_roll_deg`。相机与角色根的相对量也一并给出：

```
rel    = camera.position - position
dist   = |rel|                    # 平均 2.246 / 2.309 m
behind = -dot(forward, rel)      # 沿视线在角色后方，平均 1.621 / 1.719 m
side   =  dot(right, rel)        # 越肩侧偏，平均 0.437 / 0.442 m
height = rel.y                   # 平均 1.734 / 1.822 m
```

`behind > 0` 且 `side` 有稳定非零值，符合越肩机位；这组量是**可以直接喂给 web-3c 校准**的少数高价值读数之一。

### 4.3 FOV：最有用也最容易误用的字段

| 分组（按第 7 层状态） | _1 均值 | _2 均值 |
| --- | ---: | ---: |
| 第 7 层空层 `0/INVALID` | 40.21° | 40.38°（`mask=0` 时 40.95°） |
| 第 7 层 `100/6001` | 28.86° | 25.80° |

`100/6001` 出现时 FOV 收窄 11.35° / 14.57°，最小值都恰好到 **25.00°**。这与「举枪 / 瞄准收窄视角」一致，是候选证据，但：

- `get_FOV` 是**水平还是垂直 FOV 未验证**；web-3c 的 `cameraProfile=0` 用的是垂直 32° / 23°，数值无法直接对齐。
- 采集器自述 `pose and FOV are unverified render candidates`，即未证明它就是当帧渲染所用值。
- **验证办法**：v0.4 会写 `primary_camera.projection_matrix`。对标准透视矩阵，候选反推式为 `fovY = 2·atan(1 / m[1][1])`（`m` 为按列存放的 4×4，列索引与分量索引均从 0 起）。把反推值与 `get_FOV`、录像画幅三者对照，才能定轴向。**该公式是候选，行列主序尚未验证。**

---

## 5. `layers`：9 层动画层

每个 layer 对象：

| 字段 | 类型 | 来源 getter | 实测 | 陷阱 |
| --- | --- | --- | --- | --- |
| `index` | int | 循环变量 `i` | 0…8，每份样本各一条 | — |
| `status` | str | `layer and 'found' or 'unavailable'` | 18936 / 19296 条全 `found` | — |
| `type` | str | `typename(layer)` | **两份都无**（仅 probe 写） | — |
| `get_MotionBankID` | int | 同名 | 0 / 10 / 100 | Bank 是动作组编号 |
| `get_MotionID` | int | 同名 | 1…6040，或 `4294967295` | **哨兵，见 5.1** |
| `get_Frame` | float | 同名 | 0…517（帧号层）或 0…1（相位层） | **量纲按层不同，见 5.2** |
| `get_EndFrame` | float | 同名 | 0…517，含 143.99 / 217.00 等非整数 | 累计浮点帧，不是整数帧长 |
| `get_Speed` | float | 同名 | **全域恒 1.0** | 不能当播放倍率用 |
| `get_BlendRate` | float | 同名 | **全域只有 0.0 / 1.0** | 见 5.3 |
| `get_Weight` | — | — | **两份都无** | `capture_to_csv.cjs` 里的历史遗留列，永远空 |
| 9 个 `get_*` | 混合 | `LAYER7_GETTERS` | 仅第 7 层、仅 _2 有 | 见第 6 节 |
| `joints` | list | `collect_joints()` | 仅第 7 层、仅 _2 有 | 见第 7 节 |

### 5.1 `4294967295` 是空层哨兵，不是动作 ID

`get_MotionID = 4294967295 = 0xFFFFFFFF`（uint32 的 −1）表示该层**当前没有动作**。典型伴随：`get_MotionBankID = 0`、`get_Frame = 0`、`get_EndFrame = 0`。

- 第 1 / 2 / 5 / 6 层在两份数据里**全程**是这个值。
- 第 7 层大部分时间也是（_1 有 1842 份、_2 有 1843 份）。

解析时先把哨兵归一成 `INVALID(空层)` 再做状态段切分，否则会出现大量虚假的「动作切换」。`parse_capture.py` 的 `motion_key()` 就是这么做的。

### 5.2 `get_Frame` 有三种量纲，绝不能统一换算

| 层 | 实测范围 | 量纲 | 判据 |
| --- | --- | --- | --- |
| 1 / 2 / 5 / 6 | 恒 0 | 空层 | 全程无值 |
| 4 / 7 | 0…1 | **归一化相位**，会锯齿回绕 | 有非零值且全部落在 [0,1]；_1 第 4 层回绕 48 次、_2 回绕 38 次 |
| 0 / 3 / 8 | 0…310 / 494 / 274 | **浮点累计帧号** | 超出 [0,1]，且 `EndFrame` 有 143.99 这类非整数 |

「第 4 层 Frame 从 0.99 跳回 0.02」是循环相位回绕，不是动作倒退；「第 0 层 Frame 从 94 涨到 494」是帧号推进。把两者都除以 60 当秒会得到完全错误的时间。

`EndFrame` 同样按层不同：相位层恒为 `0` 或 `1`，帧号层是 30 / 72 / 100 / 110 / 211 / 274 / 310 / 517 等素材长度，还有 143.99 / 217.00 这种浮点值。**不要假设动画源统一是 30 或 60 fps**，需要用同段内 `Frame` 的推进斜率反推。

### 5.3 `get_BlendRate` 不是混合权重

全域取值集合只有 `{0.0, 1.0}`：第 1 层恒 `0`，其余 8 层恒 `1`，与动作状态完全无关。采集器自己写了 `get_BlendRate is an unverified layer getter`。

**结论**：不能用它当 web-3c 的层混合权重，也不能用它判断「哪层在生效」。真正能判断生效的是 `get_MotionID` 是否非哨兵 + `get_Frame` 是否推进。方向混合树的权重采集器根本没找到（`direction_weights: unavailable`）。

### 5.4 逐层工作假设（基于实测，不是引擎确认）

| 层 | 实测 Bank/Motion | 工作假设 |
| --- | --- | --- |
| 0 | Bank 10 的 `21 / 101 / 120–128 / 140 / 141 / 143 / 2 / 4`；Bank 0 的 `1 / 5500 / 5505 / 5600 / 2270` | 主移动 / 基础动作层。_1 有 17 组、45 段；_2 有 19 组、49 段 |
| 1 | 恒 `0/INVALID` | 空槽，`BlendRate=0` |
| 2 | 恒 `0/INVALID` | 空槽 |
| 3 | `10/5000` 常驻；`100/161` 收枪、`100/140` 举枪、`100/1200` 换弹、`10/6`、`10/7` | 上半身 / 武器动作层。`100/1200` 只在 _1 出现 309 份样本 |
| 4 | `100/6000`（举枪态）/ `10/5011`（低枪态），Frame 0–1 循环 | 归一化循环相位层，可能对应上下半身同步或混合树相位 |
| 5 | 恒 `0/INVALID` | 空槽 |
| 6 | 恒 `0/INVALID` | 空槽 |
| 7 | `100/6001`（301 / 262 份）与 `0/INVALID` | 关节掩码 / 合成层，与 FOV 收窄强相关，举枪 / 瞄准候选 |
| 8 | `0/6040`（呼吸）、`100/1100`（单发）、`0/INVALID` | 附加 / 呼吸 / 开火层 |

**Bank / Motion 命名空间**：项目当日分析（`.workbuddy/memory/2026-12-01.md`）已核对出一组映射，可直接用于资源绑定：

| 实机读数 | 对应资源 |
| --- | --- |
| Bank `0` | `Handgun00M`，即网页导出的 Bank `200` |
| `0/1` | `Idle_Loop_VerB`（网页 `200/1`） |
| `0/5500`、`0/5505` | 跑停片段 |
| `0/6040` | 呼吸叠加（网页 `200/6040`） |
| `100/6000`、`100/6001` | 分别为 `M_0001` / `H_0160` 的别名 |

**仍未核对**的是 Bank `10` 与静态 `Bank 100` 方向轨（`web-3c/TECHNICAL.md` 用 `{bank:100, id:120}` 表示 `0120_Strafe_F_Loop`，而实机第 0 层读到 `10/120`）是否同一命名空间；实机 `10/2` 在静态配置里指向 `Hold_strafe` 动作树。上表之外的编号不要按数字直接等号连接，绑定资源前先查 `reports/phase2/leon_handgun_animation_rules_zh.md` 与解包配置。

解析器的状态段切分：以 `motion_key(layer)` 为签名，把连续相同签名的样本合成一段，记录起止 `sample_index`、`t_game` 起止与时长 → `derived/<stem>.segments.csv`。`ANALYSIS.md` 第 6.1 节再把各层非空段按 `t_game` 排序，形成可与录像对齐的动作事件时间线（例如 _1 的举枪 `100/6001` 在 78–133、收枪 `100/161` 在 134–153）。

---

## 6. 第 7 层的 9 个原始 getter（仅 _2）

采集器 `layer7_fields()` 把 `LAYER7_GETTERS` 逐个 `read()`，布尔 / 字符串原样保留，其余过 `finite()`。

| getter | 实测 | 说明 / 陷阱 |
| --- | --- | --- |
| `get_JointMaskID` | `0`(1299) / `20`(845) | 掩码候选 |
| `get_ActiveJointMaskID` | 与上一项**完全相同**（2144 份样本零差异） | 活动掩码候选 |
| `get_JointMaskIDMode` | 恒 `0` | 枚举含义未验证 |
| `get_BlendMode` | 恒 `0` | 枚举含义未验证 |
| `get_AppendBlendMode` | 恒 `0` | 枚举含义未验证 |
| `get_AppendBlendRate` | 恒 `0.0` | 本段未覆盖非零值 |
| `get_BaseLayerNo` | 恒 `0` | — |
| `get_WorldRotationBlend` | 恒 `false` | 布尔，不要当数值 |
| `get_JointCount` | 恒 `101` | 该层命名空间内的关节总数；用于校验 `layer_joint_index < 101` |

### 6.1 掩码 20 是粘滞状态位

`ActiveJointMaskID` 首次变为 20 在 **sample 1300**，此后 845 份样本**全部保持 20**，即使第 7 层的 `100/6001` 在 sample 1601 就回到 `0/INVALID`。同期 FOV 也从 1300 起才出现低于 40° 的读数。

因此：

- **不能**把 `mask == 20` 当作「当前正在举枪」的判据；它更像首次举枪后被设置、本段录制内未复位的状态位（或采集器读到的不是「当前生效掩码」）。
- 判定举枪优先用 `get_MotionID == 6001` 的非哨兵段，并同时看 FOV 与第 3 / 4 层的同步变化。
- 采集器 v0.4 的 probe 专门有 `collect_mask20_probe()`，说明这一点在上游已被标记为待查；本结论是对该 probe 的实机数据补充。

`field_status` 原文：`raw mask and composition getters; enum and weight meanings unverified`。以上所有枚举映射都未验证。

---

## 7. 第 7 层的 `joints`（仅 _2）

采集器 `collect_joints()` 按固定名字表调 `getJointByName(name)`，读 `get_Position()` / `get_Rotation()`，再按名称哈希查层内索引。

| 字段 | 类型 | 实测 | 说明 |
| --- | --- | --- | --- |
| `name` | str | 6 个：`Hip`、`Spine_2`、`L_Arm_Hand`、`R_Arm_Hand`、`L_Leg_Toes`、`R_Leg_Toes` | v0.4 扩到 10 个，另加左右 `Hand_Palm` 与 `Hand_IndexF_1` |
| `status` | str | 12864 条全 `read` | 另有 `partial` / `values_unavailable` / `unavailable` |
| `position` | `{x,y,z}` | 世界 y 16.78–18.24 | **世界坐标下的合成姿态**，见 7.2 |
| `rotation` | `{x,y,z,w}` | 模长 1.000000–1.000001 | 合法单位四元数 |
| `layer_joint_index` | int | 6 个固定值：`Hip=1`、`R_Leg_Toes=6`、`Spine_2=17`、`R_Arm_Hand=21`、`L_Arm_Hand=42`、`L_Leg_Toes=80` | 由 `getJointIndexByNameHash(get_NameHash())` 查得，且必须 `< get_JointCount(101)` 才记录 |
| `getJointBlendRate` | float | **0 条有效读数（全部缺失）** | 见 7.1 |

### 7.1 为什么 `getJointBlendRate` 一条都没有

采集器有一道签名闸门：

```lua
local function numeric_weight_signature(layer)
    -- getJointBlendRate 的参数必须是 Int32/UInt32/Int16/UInt16
    -- 且返回必须是 System.Single / System.Double，否则返回 false
end
-- 只有 weight_supported 为 true 时才 read(layer, 'getJointBlendRate', index)
```

`layer_joint_index` 全部有效、权重全部缺失，说明这道闸门在实机上没通过（方法不存在、参数类型不符或返回类型不符）。**这是采集器主动跳过，不是数据丢失，也不是权重真的为 0。** 要拿到逐关节混合权重，得先复查 `runtime/re9_3c_probe*.json` 里 `objects.layer7` 的方法清单，确认真实签名后改采集器。

### 7.2 joint `position` 是世界坐标

把每个 joint 的 `position` 减去同一帧的 `position`（角色根），得到稳定的小幅偏移：

| 骨骼 | 相对根 y（均值） | 世界 y 范围 |
| --- | ---: | --- |
| `L/R_Leg_Toes` | +0.065 / +0.071 m | 16.784–17.267 |
| `Hip` | +0.888 m | 17.490–17.768 |
| `Spine_2` | +1.238 m | 17.829–18.098 |
| `L/R_Arm_Hand` | +1.330 / +1.345 m | 17.765–18.241 |

相对量在角色整体平移时保持米级常量（脚趾贴地、髋约 0.9 m、手约 1.35 m），符合人体比例。若它是**局部骨骼偏移**，数值会随角色世界坐标一起漂移。因此：这是**当次回调读到的世界空间合成姿态候选**，可用于观察姿态变化，但 `field_status` 标注 `player skeleton pose candidates ... unverified`，仍不能当 bind pose 或最终蒙皮结果。

---

## 8. v0.4 会写、但本目录没有的字段

用 `runtime/capture_to_csv.cjs` 的表头做交叉核对时，会发现一些列永远为空。原因是 CSV 转换器为兼容 v0.1–v0.4 保留了旧列，不代表数据里有这些字段。

| 字段 / 列 | v0.4 是否写 | 本目录 | 备注 |
| --- | --- | --- | --- |
| `root_rotation` | 是 | 无 | 角色根四元数，可用于算朝向 |
| `render_view.*` | 是 | 无 | 主视口像素尺寸与宽高比，用于 FOV 轴向校验 |
| `input_raw.keys` / `.edges` / `.menu_open` | 是 | 无 | 7 个 Windows VK：aim(0x02)、fire(0x01)、reload(0x52)、W/A/S/D |
| `input_bindings`（顶层） | 是 | 无 | 按键表 |
| `primary_camera.projection_matrix` | 是 | 无 | 4×4 原始矩阵，可反推 FOV |
| `ammo.magazine` / `.reserve` | **否** | 无 | CSV 里是 v0.1 遗留列；v0.4 只写 `ammo_status='hud_required'`，弹量取录像 HUD |
| `action_acceptance` | **否** | 无 | v0.4 只写 `action_acceptance_status='unavailable'` |
| `get_Weight`（layer） | **否** | 无 | CSV 遗留列 |
| `layer.type` | probe 才写 | 无 | capture 不写类型名 |

**因此这两份数据能做的**：动画层状态机、动作资源编号、相机位姿与 FOV 曲线、越肩几何、角色位移速度、骨架合成姿态、状态段时间线。

**不能单靠它做的**：输入 → 动作接受的延迟、动作接受窗口、扣弹 / 补弹时序、方向混合树权重、层混合权重、FOV 轴向、渲染时序。这些需要同步录像 HUD / 按键 overlay，或用 v0.4 复采。

---

## 9. 解析方法论（解析器实现细节）

### 9.1 时间轴重建

```
t_game[0] = 0
t_game[i] = Σ_{k<i} samples[k].game_delta
段时长    = t_game[end] + delta[end] - t_game[start]
隐含 fps  = len(samples) / Σ delta
```

`game_delta` 为 0 或缺失时该帧不推进时钟（解析器按 0 处理）。用它算瞬时速度：

```
speed[i] = |position[i] - position[i-1]| / game_delta[i-1]
```

实测 p95 3.49 / 3.57 m/s、峰值 5.02 / 4.91 m/s，与 web-3c 的行走 1.80 / 跑步 3.59 m/s 量级一致。**注意**这是差分估计，包含相机/角色插值抖动，只适合看分布。

### 9.2 状态段切分

以 `motion_key(layer)` = `f"{bank}/{motion}"`（哨兵归一为 `INVALID(空层)`）为签名，相邻样本签名变化即切一段。第 0 层的 Bank 10 方向轨切换很频繁（45 / 49 段），做时间线时要过滤，只保留 Bank 0 的特殊动作。

### 9.3 字段可用性审计

解析器用 v0.4 的字段全集作基准，对顶层 / sample / camera / primary_camera / layer / layer7 / joint / render_view / input_raw / ammo 十组分别输出「出现率 / 类型 / 数值范围 / 取值榜」，结果见 `ANALYSIS.md` 第 2 章与 `derived/<stem>.schema.json`。这一步是判断「某字段是没采到、还是采到了但恒为空」的唯一可靠办法。

### 9.4 双相机一致性

逐样本比较 `position.xyz` / `rotation.xyzw` / `fov` 的精确相等率与最大绝对差，再与 `primary_match` 交叉验证。不要把 `primary_match` 单独当结论。

### 9.5 CSV 宽表的列组织

`timeline.csv` 一行一个样本，列为：`sample_index / unix_seconds / t_game_s / game_delta` → 角色位姿与速度 → 相机位姿、四元数、三轴欧拉角、FOV、相对几何 → 双相机 → 第 0…8 层各 7 列 → 第 7 层 9 个 getter → 实际存在的 joint 各 5 列（按版本自动裁剪，v0.2 不生成空的 40 列）。UTF-8 BOM，Excel 可直接打开。

---

## 10. 版本差异矩阵

| 能力 | v0.2.0（_1） | v0.3.0（_2） | v0.4.0（当前源码） |
| --- | --- | --- | --- |
| `camera`（控制器相机） | ✅ | ✅ + `source` / `transform_source` | ✅ |
| `primary_camera` | ❌ | ✅ | ✅ + `projection_matrix` |
| `primary_match` | ✅ | ✅ | ✅ |
| 第 0–8 层 6 个 getter | ✅ | ✅ | ✅ |
| 第 7 层 9 个 getter | ❌ | ✅ | ✅ |
| 第 7 层 joints | ❌ | 6 个骨骼 | 10 个骨骼 |
| `root_rotation` / `render_view` | ❌ | ❌ | ✅ |
| `input_raw` / `input_bindings` | ❌ | ❌ | ✅ |
| `ammo_status` / `action_acceptance_status` | ❌ | ❌ | ✅（仅状态，不给数值） |
| `timing` 条目数 | 1 | 3 | 4（+ `input_edges`） |
| `field_status` 条目数 | 7 | 9 | 13 |
| `sample` 顶层键数 | 14 | 15 | 约 20 |

**判断版本只能看 `version`，不能看 `schema`** —— 三版 schema 都是 `re9-3c-capture/1`。

---

## 11. 与 web-3c 的接口映射

| capture 量 | 可喂给 | 前置条件 |
| --- | --- | --- |
| `cam_rel_*` / `behind` / `side` / `height` | `src/camera-source.json`、镜头距离与肩偏移 | 需确认相机位姿就是渲染位姿（`render timing unverified`） |
| FOV 分段曲线 | `src/feel.json` 的 `camera` 组 | **先定 FOV 轴向**；当前 40° / 25° 与网页 32° / 23° 不可直接等号 |
| 差分速度分布 | 行走 / 跑步根速度 1.80 / 3.59 m/s 的校准 | 只用于分布校准 |
| Bank/Motion 词表与状态段 | `src/actions.ts` 动作清单、`ClipManifest` | **先核对命名空间**（实机 `10/120` vs 静态 `100/120`） |
| 第 7 层 `100/6001` 段 | 举枪 / 瞄准状态判据 | 与录像对齐后再用 |
| `get_BlendRate` / `getJointBlendRate` / 掩码枚举 | ❌ 不可喂 | 语义未验证 / 无有效读数 |
| `get_Frame` | ❌ 不可直接喂 | 量纲按层不同 |
| `unix_seconds` | ❌ 不可喂 | 整秒精度 |

严格参数口径以 `web-3c/TECHNICAL.md` 为准；网页实现里的 Mask 2 / Mask 4 混合是基于静态遮罩数据推导的，不是从本 capture 读出来的。

---

## 12. 已知陷阱速查

1. `4294967295` = 空层哨兵，不是动作 ID，也不是 `−1` 的普通整数。
2. `primary_match=false` ≠ 两路画面不同；_2 的数值逐样本完全一致。
3. `get_BlendRate` 只有 0 / 1，`get_Speed` 恒 1，都不是权重 / 倍率。
4. `get_Frame` 在 0/3/8 层是帧号、4/7 层是归一化相位、1/2/5/6 层恒 0。
5. `get_EndFrame` 可能是 143.99 这类浮点，不要当整数帧长。
6. `getJointBlendRate` 全缺失是签名闸门主动跳过，**不是权重为 0**。
7. `ActiveJointMaskID=20` 粘滞，不能当「正在举枪」。
8. `os.time()` 整秒，帧级同步必须用累计 `game_delta` 或录像 PTS。
9. `sample_index` 是回调计数，不是游戏帧号，也没有延迟测量。
10. `field_status` 是采集器自述，不是已验证结论；`unavailable` 表示根本没采到。
11. CSV 转换器里的 `get_Weight`、`ammo.magazine`、`action_acceptance` 是历史遗留列，恒空。
12. `schema` 相同不代表字段集相同，看 `version`。
13. 两份 capture 是不同操作序列，不能当重复实验求平均。
14. 第 7 层 joints 是**世界空间合成姿态**，不是局部骨骼偏移或 bind pose。
15. Bank `0` 已核对为 `Handgun00M`（网页 `200`），但实机 Bank `10` 与静态 Bank `100` 是否同一命名空间仍未核对，不要把编号按数字直接等号连接。

---

## 13. 下一步复采与验证建议

按 `runtime/README_zh.md` 的**两段操作**用 v0.4 采集器重新录制，每段都配同步原始录像（含按键 overlay 与弹量 HUD）：

1. **相机段**：站立 2 s → 举枪 → 瞄准左移 1 s → 右移 1 s → 停步 1 s → 收枪。用于确认 `camera` / `primary_camera` 与渲染时序、用 `projection_matrix` 定 FOV 轴向、核对越肩几何。
2. **动作段**：举枪 → 单发 → 换弹。用于对齐 `input_raw.edges`、`action_acceptance`、弹量 HUD 与第 3 / 7 / 8 层的动作编号，补上输入 → 接受窗口的时差。
3. **签名复查**：先看 probe JSON 的 `objects.layer7` 方法清单，确认 `getJointBlendRate` 的真实参数 / 返回类型，再决定是否能拿到逐关节权重。
4. **命名空间核对（只补剩余部分）**：Bank `0` 的映射已在第 5.4 节核对完毕；仍需把实机 `10/120` 等 Bank 10 编号与 `reports/phase2/leon_handgun_animation_rules_zh.md`、解包的动作树配置对照，确认能否与 `docs/player/motions.js` 的 `{bank,id}` 对应。

在此之前，`ANALYSIS.md` 里的所有「候选含义」都应保持候选状态，不要写进正式参数或对外结论。

---

## 14. 相关文件

| 路径 | 作用 |
| --- | --- |
| `runtime/re9_3c_collector.lua` | 采集器源码（当前 v0.4.0），字段的唯一权威来源 |
| `runtime/README_zh.md` | 采集器说明、实机证据、复测步骤 |
| `runtime/capture_to_csv.cjs` | 官方长表 CSV 转换器（兼容 v0.1–v0.4） |
| `runtime/tests/collector_test.lua` / `csv_test.cjs` | Lua 模拟与 CSV 回归测试 |
| `web-3c/TECHNICAL.md` | 网页侧动作 / 相机 / 混合实现与静态资源表 |
| `web-3c/tests/compare-camera-capture.mjs` | 相机 capture 对比用例 |
| `web-3c/json-viewer.html` | 浏览器里的 JSON 树查看器，可直接导入本目录 JSON |
| `web-3c/captures/parse_capture.py` | 本解析器 |
| `web-3c/captures/ANALYSIS.md` | 本目录两份数据的实际解析报告 |
