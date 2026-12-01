# captures/ — RE9 3C 实机采样与解析

REFramework 在 `re.on_frame` 回调里逐帧只读采样 RE9 玩家 3C（角色位姿、两路相机、9 层动画层、第 7 层掩码与骨架），写出的 JSON。采集器源码在 `../../runtime/re9_3c_collector.lua`。

## 文件清单

| 文件 | 说明 |
| --- | --- |
| `re9_3c_capture_20261130T163608Z_1.json` | 原始数据 · 采集器 **v0.2.0** · 2104 份样本 · 7.0 MB |
| `re9_3c_capture_20261130T170327Z_2.json` | 原始数据 · 采集器 **v0.3.0** · 2144 份样本 · 16.2 MB |
| `parse_capture.py` | **解析器**：零依赖 Python，字段审计 + 时间轴重建 + 状态段 + 相机几何 + 骨架分析 |
| `CAPTURE_FORMAT.md` | **字段字典**：逐字段来源 getter / 类型 / 单位 / 验证状态 / 版本差异 / 陷阱 / 解析方法 |
| `ANALYSIS.md` | **实际解析报告**：这两份数据的结论先行 + 11 章完整统计与动作事件时间线 |
| `derived/*.schema.json` | 逐字段 profile（出现率、类型、数值范围） |
| `derived/*.summary.json` | 报告全部统计的结构化版本 |
| `derived/*.timeline.csv` | 逐样本宽表，Excel / 绘图用 |
| `derived/*.segments.csv` | 每层 Bank/Motion 状态段与 `t_game` 起止 |

## 快速开始

```bash
cd web-3c/captures
python parse_capture.py                    # 扫描全部 capture，重建 ANALYSIS.md 与 derived/
python parse_capture.py --emit md          # 只重生成报告
python parse_capture.py A.json B.json      # 指定文件，自动做跨文件对比
```

想看原始结构，也可以把 JSON 拖进 `../json-viewer.html`；想导成长表 CSV，用仓库根目录的：

```bash
node runtime/capture_to_csv.cjs web-3c/captures/re9_3c_capture_20261130T163608Z_1.json out.csv
```

## 三条最需要注意的结论

1. **两份文件 schema 相同、字段集不同**：`_1` 只有控制器相机，`_2` 多了 `primary_camera` 和第 7 层 9 个 getter / 6 个 joint。两者都还没有当前 v0.4 采集器的输入、弹量、root_rotation、render_view、projection_matrix。判断版本只能看 `version`。
2. **双相机不是独立证据**：`_2` 里两路 position / rotation / FOV 逐样本完全一致，但 `primary_match` 恒为 `false`（比的是对象地址）。不能据此说渲染用了另一台相机。
3. **很多 getter 不能按名字直译**：`get_BlendRate` 只有 0/1，`get_Speed` 恒 1，`get_Frame` 量纲按层不同（帧号 / 归一化相位 / 恒 0），`4294967295` 是空层哨兵，`ActiveJointMaskID=20` 是粘滞状态位，`getJointBlendRate` 全部因签名校验被采集器主动跳过。

完整口径与「能做什么 / 不能做什么」见 `CAPTURE_FORMAT.md` 第 8、12 节。

## 原始数据不要改

`parse_capture.py` 只读两份 JSON，所有产物写到 `ANALYSIS.md` 与 `derived/`。字段含义一律以 `CAPTURE_FORMAT.md` 和采集器顶层 `field_status` / `timing` 为准；标注 `unverified` 的读数保持「候选」状态，不写进 web-3c 的正式参数。
