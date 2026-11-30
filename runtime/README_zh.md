# RE9 3C 运行时采集器 v0.2

采集器在 REFramework 的 `on_frame` 回调读取当前玩家、动画层与相机，最多记录 3600 份样本。脚本只查询游戏对象，写出的文件是 probe 和 capture JSON。Lua 模拟与 CSV 回归已通过。v0.2 的新读数仍待实机复测。

## 首批实机证据

`re9_3c_probe_20261130T122611Z_1.json` 列出了 `via.motion.Motion.getLayerCount()` 和 `getLayer(index)`。旧版调用了 `get_LayerCount`，因此 `re9_3c_capture_20261130T122614Z_2.json` 的 2227 个样本都走第 0 层回退。第 0 层的 Bank、Motion、帧、结束帧和速度有值，实际层数未知。探针在第 0 层的 `via.motion.TreeLayer` 上列出了 `get_BlendRate`，尚未验证它的运行时含义。

探针也在 `app.PlayerTPSCameraController` 的父类上列出了 `get_Camera()`，在玩家 updater 的父类上列出了 `get_DeltaSecond()`。v0.1 实录只保存了相机控制器的类型。v0.2 探针沿 `get_Camera()` 继续枚举实际相机对象和 Transform，并尝试返回下表的候选读数。

## 安装与短实机复测

1. 安装支持 Resident Evil Requiem / RE9 的 REFramework 构建。已有可用框架可直接使用。 [REFramework 官方发布页](https://github.com/praydog/REFramework/releases)
2. 将 [re9_3c_collector.lua](re9_3c_collector.lua) 复制到游戏的 `reframework\autorun\`。已有同名脚本时，可从仓库根目录运行 `powershell -ExecutionPolicy Bypass -File .\runtime\install.ps1` 自动备份并替换。安装脚本会自动检测 Steam 默认目录与 C–G 盘 SteamLibrary，未找到时会提示输入游戏目录。
3. 进入可控制 Leon 的场景。打开 **Script Generated UI → RE9 3C Collector v0.2.0**，点击 **Probe interfaces**，再点 **Start capture**。关闭面板后站立约两秒，举枪，保持瞄准持续横移约两秒，停步，单发。
4. 重新打开面板，点击 **Stop and save**。看到 `Saved:` 后，从 `reframework\data\` 取本轮的 `re9_3c_probe_*.json` 和 `re9_3c_capture_*.json`。若写入失败，点击 **Retry save** 保存保留在内存中的样本。

下一份 capture 优先核对三件事。

1. 查看 `layer_count` 和 `layer_count_status`，确认实机报告了多少层，是否达到 16 层采样上限。
2. 列出第 0 层以外 `status = found` 且 Bank、Motion 或帧有值的索引。对照站立、举枪、横移、停步和单发片段，单独记录 `get_BlendRate` 是否有值以及如何变化。
3. 从 probe 记录 `objects.camera_object.type`，在 capture 对比站立与举枪的相机位置、旋转和 FOV。检查 `camera.primary_match`，再用同步录像验证读数是否反映画面变化。若中间阶段出现空白，保留样本与状态供定位。

## 数据解释

| 字段 | 含义 |
| --- | --- |
| `sample_index`、`unix_seconds` | 本次 `on_frame` 回调序号和系统整秒时间。录像帧与输入时间需要独立对齐。 |
| `game_delta`、`timing.game_delta` | 玩家 updater 的 `app.AppBehaviorBase.get_DeltaSecond()` 原始游戏时间增量候选。元数据给出来源、候选单位 `seconds` 和 `validation = unverified`。缺失时留空，零值保留。精确帧时和输入延迟待同步录像及输入记录。 |
| `updater_type`、`character_hint`、`position` | 运行时类型、候选角色和角色 Transform 的 `get_Position` 原始 XYZ。坐标空间和单位待实机复核。 |
| `layer_count`、`layer_limit`、`layer_count_status`、`layer_truncated` | `getLayerCount()` 返回的实际层数和 16 层采样上限。`read` 包含合法的零层，当次没有层读取。`read_failed` 时只试读第 0 层，层数与截断标记留空。`motion_unavailable` 时跳过层读取。 |
| `layers[].status` | `found` 表示拿到该索引的层对象，各 getter 仍可能缺失。`unavailable` 保留该索引的空层记录。 |
| `get_MotionBankID`、`get_MotionID`、`get_Frame`、`get_EndFrame`、`get_Speed` | 各层的原始 Bank、Motion、当前帧、结束帧和播放速度候选。帧单位、循环及混合期间的表现待验证。 |
| `get_BlendRate` | 原始层混合候选值。动作树内各方向的权重仍缺少已识别的读取接口，状态单列于 `field_status.direction_weights`，字段留空。CSV 的 `weight` 专供既有 `get_Weight` 数据。 |
| `camera_type`、`camera.object_type`、`camera.primary_match` | 控制器类型、`get_Camera()` 返回对象类型，以及该对象是否与 REFramework 报告的引擎主相机一致。身份可比较时保留 `true` 或 `false`，其余留空。 [REFramework SDK](https://refdocs.praydog.com/api/sdk.html#sdkget_primary_camera) |
| `camera.position`、`camera.rotation`、`camera.fov`、`camera.fov_getter` | Transform 的原始 XYZ 和 XYZW，以及实际相机对象上按 `get_Fov`、`get_FOV`、`get_FieldOfView` 顺序取得的首个有限读数及方法名。FOV 单位、采样时点和与最终画面的关系待确认。 |
| `camera.status` | `read` 表示位置、旋转和 FOV 均读到数值，`partial` 表示部分可读，`values_unavailable` 表示取到相机对象但没有这些读数，`unavailable` 表示相机对象缺失。 |

探针枚举方法签名，只有脚本明确列出的实例读取方法才会被调用。字段读取失败时留空。弹药、输入接受时点与延迟仍待独立证据。

## CSV 转换与本地验证

从仓库根目录运行。可给出第二个参数指定 CSV 路径，默认写到 JSON 旁边，已有输出文件时拒绝覆盖。

```powershell
node .\runtime\capture_to_csv.cjs "G:\SteamLibrary\steamapps\common\RESIDENT EVIL requiem BIOHAZARD requiem\reframework\data\re9_3c_capture_20261130T122614Z_2.json" .\capture-v01.csv
.\tools\lua-test\node_modules\.bin\fengari.cmd runtime/tests/collector_test.lua
node runtime/tests/csv_test.cjs
```

v0.1 和 v0.2 使用兼容的 `re9-3c-capture/1`。CSV 保留原 16 列，再附加层数、混合候选、相机和时基列。每层占一行，零层或层信息缺失的样本仍各占一行。相机与时间是样本级数据，同一 `sample_index` 的多层行会重复这些值。

Lua 回归覆盖多层、合法零层、层数上限、读取失败回退、单层缺失、混合读数、相机部分可读、游戏增量以及保存重试和样本上限。CSV 回归覆盖旧格式、新列展开、空值与真实零值和 `false`。已用首批实机 v0.1 JSON 验证转换兼容性。

- [REFramework 回调](https://refdocs.praydog.com/api/re.html)、[方法元数据](https://refdocs.praydog.com/api/types/REMethodDefinition.html)、[Quaternion 字段](https://refdocs.praydog.com/api/types/Quaternion.html)、[JSON 保存接口](https://refdocs.praydog.com/api/json.html)。
