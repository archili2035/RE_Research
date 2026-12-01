# RE9 3C 运行时采集器 v0.4

采集器在 REFramework 的 `re.on_frame` 中查询玩家、动画层、两路相机、画幅和键鼠状态，最多记录 3600 份样本。游戏对象只读。probe 与 capture 写入 `reframework\data\`。

## 已有实机证据

- v0.2 的 2104 份样本和 v0.3 的 2144 份样本均报告 9 层。v0.3 的两路相机均读到 `get_FOV`，且对象身份不同。 [v0.2 实录](../web-3c/captures/re9_3c_capture_20261130T163608Z_1.json) · [v0.3 实录](../web-3c/captures/re9_3c_capture_20261130T170327Z_2.json)
- v0.3 第 7 层的 `100/6001` 共出现 301 个样本，活动掩码均为 20。另有 544 个样本在 Motion ID 为 `4294967295` 时仍报告活动掩码 20。已保存的逐骨 `getJointBlendRate` 全空。判断 `6001` 是否还在播放时，同时查 Bank、Motion 和帧。
- Leon 的 `cp_a0jointmap.jmap.28` 静态组 20 有 32 项，覆盖双掌和双手 30 个手指关节。各项配置 `Weight` 均为 1，原始 `Mask` 均为 3。清单可用于对照运行时，同名关节的实际生效权重与标志位含义待实机验证。 [静态骨骼清单及权重](../reports/phase2/parsed/cp_a0jointmap.jmap.28.json#L4969)

### 收枪窗口

| 实录 | 第 3 层 `100/161` 样本 | 最后读到的帧／结束帧 | 累计游戏 delta 候选 |
| --- | --- | --- | --- |
| v0.2 | 134–153、223–243、1373–1393 | 20.40、20.77、20.38／109 | 0.340、0.346、0.340 秒 |
| v0.3 | 1601–1710 | 109／109 | 1.831 秒 |

累计范围从各段第一个 `161` 样本加到最后一个 `161` 样本。v0.2 另有一次 `161` 只出现在 1489–1494，1495 已切换到 `100/1200`。这些记录给出动画交接的观察窗口，按键、动作受理与弹量变化的时刻需要同次录像对齐。

## 安装与两段实机验收

1. 将 [re9_3c_collector.lua](re9_3c_collector.lua) 复制到游戏的 `reframework\autorun\`，或从仓库根目录运行 `powershell -ExecutionPolicy Bypass -File .\runtime\install.ps1` 备份并替换。进入可操作 Leon 的场景，打开 **Script Generated UI → RE9 3C Collector v0.4.0**，先点 **Probe interfaces**。 [REFramework 官方发布页](https://github.com/praydog/REFramework/releases)
2. **第一段，单独收枪。** 站定，举枪并保持姿态稳定，单独松开瞄准，等待姿态稳定。松开瞄准后留出至少两秒，核对 `161` 是提前交接还是走到结束帧。用同一 `sample_index` 核对主相机投影、实际画幅、角色根转向及相机朝向。录制结束后可趁活动掩码仍为 20 再做一次 Probe，保留当时的 Motion ID。
3. **第二段，收枪后立即换弹。** 先确认当前手枪弹匣有缺弹且有备用弹。站定瞄准，松开瞄准后立即按换弹。对照松开瞄准、换弹键按下、`161` 退出、`1200` 进入和 HUD 变化。如需核对 `ammo_probe.raw`，在换弹前后各取一次 Probe，并分别对照当时 HUD 上的弹匣和备用弹量。

两段分别保存一份 capture JSON 和同次原始录像。每份录像都加入可见的键鼠按键显示，保留换弹前、动作中和补弹后的 HUD 弹量。从点击 **Start capture** 前录到 **Stop and save** 后，保留起止画面、原始帧率和分辨率。用起止画面对齐 JSON 和录像，再用录像帧号或 PTS 标记动作。看到 `Saved:` 后登记文件对应关系，写入失败时点击 **Retry save**。

## 字段与证据等级

| 字段 | 读法 |
| --- | --- |
| `camera`、`primary_camera` | 控制器相机与 `sdk.get_primary_camera()` 返回的主相机。分别保留位置、旋转、FOV、来源及可读状态，`camera.primary_match` 表示可比较时的对象身份。 [REFramework SDK](https://refdocs.praydog.com/api/sdk.html#sdkget_primary_camera) |
| `primary_camera.projection_matrix`、`render_view` | 使用主相机 `get_ProjectionMatrix()` 的原始 4×4 数据，按 REFramework 索引 0–3 保存，每项依次为 x、y、z、w。只接受 16 项有限数值。画幅来自 `via.SceneManager.get_MainView().get_Size()` 的正整数宽高，单位为像素，附宽高比和来源。用录像核对主视图与最终画面范围。原始 FOV 的轴向和单位仍待验证。 [Matrix4x4f 索引](https://refdocs.praydog.com/api/types/Matrix4x4f.html) · [主视图尺寸接口](https://github.com/praydog/REFramework/wiki/Home/2275097f37a7a917ab1c0552c8711cd3aa192d7e#example-of-using-native-sdk-functionality) |
| `position`、`root_rotation` | 同一样本中玩家 GameObject Transform 的原始 XYZ 与 XYZW，分别来自 `get_Position()` 和 `get_Rotation()`。 |
| `input_raw`、`action_acceptance_status` | 通过 `reframework:is_key_down` 观察右键瞄准、左键开火、R 换弹和 WASD。默认键位映射随 capture 保存。按下和松开由相邻两次有效观察判定，首样本和每键缺失后的首样本只建立基线。菜单状态单列，失焦或两次回调之间的短按需要录像辅助。受理单列状态，本批探针尚无可验证的受理字段。Probe 保存 InputDriver、InputUnit 和 StateUnit 的候选方法。 [REFramework 键位 API](https://refdocs.praydog.com/api/reframework.html#reframeworkis_key_downkey) |
| `ammo_status`、`ammo_probe` | 尚无经同次 HUD 验证的弹匣、备用弹 getter，capture 标记 `hud_required`，数值留空。Probe 保存装备对象、库存装备对象的方法签名及 `getAmmoLoadingCount()` 原始候选值，单位待 HUD 核实。 |
| `layer_count`、`layers` | 保留原 16 层采样上限、实际层数及索引。九层时索引为 0–8。合法零层直接保留，层数读取失败时仅试读第 0 层。第 7 层保留掩码、合成模式和原有六个骨骼姿态，另采双掌与左右食指根。 |
| Probe 的 `mask20` | 查询 Motion 的 `get_JointMaskIdTbl()` 类型、可读大小及首个表项类型。第 7 层活动掩码为 20 时，记录当时的 Motion ID，最多枚举 128 个玩家骨骼。按名称哈希映射第 7 层索引。索引在范围内且 `getJointBlendRate` 确认接受整数并返回浮点数时才尝试读取。可读候选值、静态配置权重和骨架姿态分别解释。 |
| `sample_index`、`unix_seconds`、`game_delta` | 分别为回调序号、系统整秒时间、玩家 updater 的游戏 delta 候选值。按键边沿以所在回调为时基，随该样本保存整秒时间和可读的 delta。来源、单位和验证状态见 `timing`。高精度按键时间待独立采集与同步。 |

## CSV 与回归

CSV 保留 v0.1–v0.3 的列和值，继续接受 `re9-3c-capture/1`。新增投影矩阵、主视图画幅、根旋转、原始按键状态及边沿、独立的受理与弹量列。样本级字段在每层行重复，投影与按键结构用 JSON 单元格保存，缺失值保持空白。Probe 的 Mask 20 骨骼读数和弹量候选保存在 probe JSON。

从仓库根目录运行。

```powershell
.\tools\lua-test\node_modules\.bin\fengari.cmd -e "local ok, err = pcall(dofile, 'runtime/tests/collector_test.lua'); if not ok then print(err); os.exit(1) end"
node runtime/tests/csv_test.cjs
node runtime/capture_to_csv.cjs web-3c/captures/re9_3c_capture_20261130T170327Z_2.json .\capture-v03.csv
```

Lua 与 CSV 模拟回归已通过，覆盖九层、双相机、投影与画幅验证、根旋转、按键边沿、跨缺失样本的处理，以及 Mask 20 的有界读取。v0.4 新增字段仍待上述两段实机验收。
