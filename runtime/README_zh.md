# RE9 3C 运行时采集器 v0.3

采集器在 REFramework 的 `on_frame` 回调查询玩家、动画层和两路相机，最多记录 3600 份样本。两路相机共享同一个 `sample_index`。游戏对象只读，probe 和 capture JSON 写入 `reframework\data\`。

## 实机证据

[v0.2 实录](../web-3c/captures/re9_3c_capture_20261130T163608Z_1.json)的 2104 份样本均读到 9 层，索引 0–8。控制器相机均读到 `get_FOV` 且 `primary_match = false`。第 7 层有 262 份样本读到 Bank 100／Motion 6001，另外 1842 份为 Bank 0／Motion 4294967295。两组 `get_BlendRate` 均为 1。遮罩、合成模式与这些数值的运行时关系仍待核对。

首批 v0.1 探针列出了 `getLayerCount()`、`getLayer(index)`、`get_JointMaskID`、`get_ActiveJointMaskID`、`get_BlendMode` 和逐关节 blend getter。v0.3 在实际第 7 层对象上复查这些接口。探针还为控制器相机、引擎主相机及各自 Transform 保存类型和方法列表。

## 安装与实机复测

1. 将 [re9_3c_collector.lua](re9_3c_collector.lua) 复制到游戏的 `reframework\autorun\`，或从仓库根目录运行 `powershell -ExecutionPolicy Bypass -File .\runtime\install.ps1` 备份并替换。安装脚本会自动检测 Steam 游戏目录。 [REFramework 官方发布页](https://github.com/praydog/REFramework/releases)
2. 进入可操控 Leon 的场景，打开 **Script Generated UI → RE9 3C Collector v0.3.0**，先点 **Probe interfaces**。以下两段分别采集，每段用一份 capture 和同一次操作的原始录像。录像从点击 **Start capture** 前开始，录到点击 **Stop and save** 后，保留这两个画面作为对齐参考。看到 `Saved:` 后登记对应的 JSON 和录像文件名。写入失败时点击 **Retry save**。
3. **第一段**：站立约两秒 → 举枪 → 保持瞄准左移约一秒 → 右移约一秒 → 停步约一秒 → 收枪。按同一 `sample_index` 对比两路相机的状态、位置、旋转和 FOV，核对哪些变化跟随画面。确认索引 0–8 仍可读，抽查髋、脊柱、手和脚的读数。
4. **第二段**：举枪 → 单发 → 换弹。原始录像中加可见的按键显示，保留游戏弹量 HUD，覆盖开火前、扣弹后和换弹后的数字。记录相应画面帧或 PTS，对照第 7 层的 Bank／Motion、帧、配置与活动掩码 ID、合成模式候选及关键骨骼变化。

回收每段的 capture JSON、原始录像、帧率和画面中的起止锚点，以及本轮 probe JSON。动画、相机和按键按各自时基核对。按键显示记录输入画面，弹量取自录像 HUD。游戏 delta 的单位和累计行为仍待验证，输入到游戏事件的时差需要独立同步证据。

## 数据解释

| 字段 | 含义 |
| --- | --- |
| `camera`、`primary_camera` | `camera` 沿用旧字段，来自 `getPlayerCameraController().get_Camera()`。`primary_camera` 来自 `sdk.get_primary_camera()`。每路独立记录 `source`、对象类型、Transform 来源、XYZ、XYZW、原始 FOV 和 `fov_getter`。优先调用 v0.2 实录读通的 `get_FOV`。 [REFramework SDK](https://refdocs.praydog.com/api/sdk.html#sdkget_primary_camera) |
| `camera.status`、`primary_camera.status` | `read` 表示位置、旋转和 FOV 都可读，`partial` 表示部分可读，`values_unavailable` 表示对象存在但无这三类读数，`unavailable` 表示读不到对象。`camera.primary_match` 保存可比较时的对象身份结果。实际渲染时点和 FOV 轴向及单位待复核。 |
| `layer_count`、`layer_limit`、`layer_count_status`、`layer_truncated` | `getLayerCount()` 返回的层数和 16 层采样上限。`read` 包含合法零层。`read_failed` 仅试读第 0 层，层数和截断标记留空。`motion_unavailable` 跳过读取。每层保留索引、可读状态及原始 Bank、Motion、帧、速度和 `get_BlendRate`。 |
| 第 7 层原始 getter | `get_JointMaskID`、`get_ActiveJointMaskID`、`get_JointMaskIDMode` 分别记录掩码候选。`get_BlendMode`、`get_AppendBlendMode`、`get_AppendBlendRate`、`get_BaseLayerNo`、`get_WorldRotationBlend` 和 `get_JointCount` 保留原始读数。枚举映射、掩码含义与动作树方向权重仍待验证。 |
| 第 7 层的 `joints` | 定长采样名单为 `Hip`、`Spine_2`、左右 `Arm_Hand` 与左右 `Leg_Toes`。位置和旋转来自玩家骨架的 `getJointByName`，是当次回调的合成姿态候选。`layer_joint_index` 按该层的名称哈希查找并验证范围，成功后才读取独立的 `getJointBlendRate` 候选。用这些值核对掩码影响时需结合实机画面。 |
| `sample_index`、`unix_seconds`、`game_delta` | 保留回调序号、系统整秒和玩家 updater 的 `get_DeltaSecond()`。来源、单位和验证状态见 `timing`。delta 的候选单位为秒，状态为 `unverified`。字段读不到时留空，真实零值与 `false` 原样保留。 |

## CSV 与本地验证

CSV 继续接收 v0.1、v0.2 和 v0.3 的 `re9-3c-capture/1`，保留旧列顺序。新增 `primary_camera_*`、相机来源和 `layer7_*` 列。`layer7_joints_json` 只在第 7 层行输出。同一 `sample_index` 的各层行会重复样本级相机与时基数据。零层样本仍有一行。

从仓库根目录运行。转换器可接收第二个参数作为输出路径，已有输出文件时拒绝覆盖。

```powershell
.\tools\lua-test\node_modules\.bin\fengari.cmd runtime/tests/collector_test.lua
node runtime/tests/csv_test.cjs
node runtime/capture_to_csv.cjs web-3c/captures/re9_3c_capture_20261130T163608Z_1.json .\capture-v02.csv
```

本地 Lua 模拟覆盖 9 层、合法零层、失效 getter、相机双路独立缺失、掩码候选、有限骨骼和只查询有效的层内索引。CSV 测试覆盖旧列兼容、相机双路、骨骼 JSON 与空值。v0.3 的新增读数仍待上述两段实机验收。
