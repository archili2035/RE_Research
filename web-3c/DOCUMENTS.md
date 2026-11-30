# Web 3C 文档索引

本索引覆盖与 `web-3c/` 的操作、实现、验收和数据来源直接相关的 **24 份 Markdown 文档**，包括项目目录 3 份（含本页）、Web 3C 报告 16 份、疗养院报告 3 份和上游研究 2 份。JSON、CSV、录像及生成的发布页面另作证据引用。

第一次试玩从 [使用说明](README.md) 开始。改动代码时先看 [技术文档](TECHNICAL.md)，再按模块查下方的回归与研究记录。遇到版本冲突时，以代码、当前参数和回放基线为准。交接和录制报告中的步号、构建号及实测数字对应各自记录的版本。

## 当前项目文档（3 份）

| 文档 | 描述 |
| --- | --- |
| [文档索引](DOCUMENTS.md) | 文档清单、阅读顺序和本轮一致性核查。 |
| [使用说明](README.md) | 启动开发或生产预览、走廊操作、地图与外观切换、门户构建号核对、M9 JSON 浏览器。 |
| [技术文档](TECHNICAL.md) | 四个页面入口、60 Hz 模拟阶段、里昂姿态调用矩阵、镜头避障、交互、回放与验收。 |

## Web 3C 模块与研究报告（16 份）

| 文档 | 描述 |
| --- | --- |
| [M1 两代手枪资产样本](../reports/web-3c/m1-handoff.md) | 记录 RE4 和 RE9 样本的提取、解码、挂接和回读证据，以及 M2 的取样入口。 |
| [M2 骨架、动作与 GLB 回读](../reports/web-3c/pose-check.md) | 说明原创演练 GLB、动作清单、单发增量基准、换弹接触帧和姿态回读验收。 |
| [M2 里昂武器灰模挂接](../reports/web-3c/weapon-attachment.md) | 说明 `wp0100`、`R_Wep` 与握把对齐的证据，末节记录 v6 武器蒙皮和开火、换弹轨道。 |
| [M3 输入、运动与碰撞交接](../reports/web-3c/m3-handoff.md) | 记录初版输入快照、Rapier 胶囊、门框、贴墙和高低台阶用例。旧预览路径用于定位当时实现。 |
| [M4 越肩镜头与准星](../reports/web-3c/m4-handoff.md) | 记录镜头和准星接口、贴墙举枪、L 角净空以及射线投影验收。 |
| [M4 第一轮视频校准](../reports/web-3c/m4-video-calibration.md) | 记录参考截帧、肩偏移、镜头臂长和 FOV 的拟合过程。 |
| [越肩镜头改前改后](../reports/web-3c/camera-tune-comparison.md) | 用同一固定输入对比两版镜头行为，附录制命令和参考证据。 |
| [M4 角色与镜头渲染时序](../reports/web-3c/m4-render-timing.md) | 用平地像素读数、近墙和准星用例核对角色与镜头的同步插值。 |
| [M5 举枪、单发、换弹与分层](../reports/web-3c/action-rules.md) | 记录 M5 初版动作规则及随后对里昂站姿、移动瞄准和支撑脚的验证。v6 提前开火和转向规则见技术文档。 |
| [M6 关卡集成交接](../reports/web-3c/m6-handoff.md) | 记录最初走廊路线、门与靶事件、弹量 HUD 和浏览器验收。射线和门板的当前实现见技术文档。 |
| [M7 实机录像、回放与调参](../reports/web-3c/m7-handoff.md) | 记录 `FeelConfig` v3 的 616 步验收、重置和导出，定义网页时基与实机同步取证要求。 |
| [M8 集成、性能与发布验收](../reports/web-3c/integration-check.md) | 汇总静态部署、浏览器路线与回退检查，末节给出 2026-11-29 的四组性能数据及步态脚本复跑结果。 |
| [安魂曲里昂与网页灰盒对照](../reports/web-3c/re9-reference-check.md) | 记录已退役的双栏参考窗、事件定位、逐帧浏览和参考时间轴。旧事件桥接和浏览器脚本已移除。 |
| [试玩场里昂灰模](../reports/web-3c/leon-playfield.md) | 记录前移到四向步态、外观切换、门户复测和 v5/v6 动作接入的演进与复现。 |
| [动作与镜头对齐原作](../reports/web-3c/character-camera-fidelity.md) | 汇总原作混合树、v5/v6 落地内容、双镜头档与待采集的同步实机数据。 |
| [Web 3C 评审与优化清单](../reports/web-3c/optimization-review.md) | 保留 11 月 26 日问题清单和随后两轮处理记录。查阅时先看第三轮处理结果。 |

## 疗养院地图报告（3 份）

| 文档 | 描述 |
| --- | --- |
| [罗兹山疗养院白盒](../reports/RE9_levels/rhodes_1f/README.md) | 说明地图分区、碰撞网格、盒体生成管道、2F 至投药室路线和现有局限。 |
| [疗养院白盒证据审计](../reports/RE9_levels/rhodes_1f/evidence-audit.md) | 核对楼梯、警卫室门、回廊栏杆的对象引用、路线证据和待实机补证项。 |
| [疗养院警卫室门口对照](../reports/RE9_levels/rhodes_1f/m7-guard-office-comparison.md) | 对齐网页与实机的开门响应、过门槛和镜头恢复，记录整块门板切换与旋转门扇的差异。 |

## 上游研究（2 份）

| 文档 | 描述 |
| --- | --- |
| [网页 3C 原型技术方案](../reports/web_3c_implementation_plan_zh.md) | 首版目标、技术选型、两代素材可用性与 M0–M8 原始分工。 |
| [里昂第三人称手枪 3C 操作链拆解](../reports/3c/leon_tps_handgun_3c_zh.md) | 原作输入、移动、镜头与动作链的静态证据及其解释边界。 |

## 文档与代码核对（2026-11-30）

| 核对项 | 当前依据 |
| --- | --- |
| 页面与地图 | Vite 构建试玩、姿态回读、回放和 JSON 浏览器四个页面。试玩有走廊、碰撞测试场与疗养院三张地图。 [构建入口](vite.config.ts) · [地图目录](src/levels/catalog.ts) |
| 模拟与回放 | 60 Hz，契约 v1，走廊 `test-room@1`，默认 `FeelConfig` v6。当前基线为 854 步和 31 条事件，最终弹量 8/15。M7 交接的 v3／616 步是早期记录。 [固定步](src/simulation.ts) · [当前参数](src/feel.json) · [基线](fixtures/route.replay.json) |
| 动作与镜头 | 默认允许 `HoldStartShoot` 提前开火。v6 站定转向按朝向差驱动，旧版按偏航角速度驱动。默认镜头使用视频拟合档，`?camera=source` 切到原作结构档。 [动作](src/actions.ts) · [角色动画](src/leon-view.ts) · [镜头](src/camera.ts) |
| 发布与性能 | 核对本地与门户的 `build-info.json` 可确认构建版本。性能数字按采样日期、场景、外观与硬件解读。 [门户构建信息](../docs/web-3c/build-info.json) · [最新性能记录](../reports/web-3c/integration-check.md#2026-11-29-帧率显示与四组性能基线) |

历史报告中的部分链接仍指向已移除的 `preview-*` 文件或双栏参考窗脚本。当前场景查询位于 [box-scene.ts](src/box-scene.ts)，旧预览夹具位于 [legacy-fixtures.ts](tests/legacy-fixtures.ts)。疗养院门口报告的完整原片链接使用录制机器的绝对路径，报告内另有相对路径链接的实机短片和关键帧。

本轮运行固定步、渲染、动作、回放、疗养院和 v6 回归，共 27 项通过。`dist/` 与 `docs/web-3c/` 的 26 个文件逐一核对，内容一致，构建号均为 `2c8caa1d3e25`。

研究 JSON 浏览器的四份样本为 [手感参数](src/feel.json)、[资源审计](../reports/web-3c/asset-audit.json)、[走廊回放](fixtures/route.replay.json) 和 [角色动作](../docs/player/motions.json)。疗养院自动通行复现使用 [路线输入](fixtures/rhodes-route.json) 和 [路线测试](tests/rhodes-route.test.ts)。
