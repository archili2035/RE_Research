# M7 · 罗兹山疗养院警卫室门口对照

2026-11-28。**最早可确认的差异在开门阶段，建议先交 M6。** 《安魂曲》的单扇门从大堂看绕左侧门轴向室内旋开，右侧缝隙逐帧扩大，格蕾丝从门扇右侧进入。网页在一个固定步内隐藏整块门板并禁用碰撞，完整开口立即可用。这个差异在脚点过门前已经出现。 [开门前](../../../runtime/rhodes-video/m7-guard-office/01a-before.jpg) · [开始响应](../../../runtime/rhodes-video/m7-guard-office/01b-open.jpg) · [门扇仍在开口内](../../../runtime/rhodes-video/m7-guard-office/01c-leaf.jpg)

## 基线与录像

| 项目 | 本轮基线 |
| --- | --- |
| 工作树 | `main`，HEAD `f098e5ea44ad1a635b4e1403effb604c9c98c686`。录制使用含本地修改的工作树。 |
| 关卡 | `rhodes-1f@1`，1220 个渲染盒体，1220 个碰撞体。JSON SHA-256 `c2a9a24e066c3c909ab22411267d6a9e607d6308f179cc44e82a1586a7786b44`。 [关卡 JSON](../../../web-3c/src/levels/rhodes-1f.json) |
| FeelConfig | v5，SHA-256 `b3fd3c0f96343ac60d387024407af7addeece632288d32e6fa316b385bcc95ff`。本片用普通行走 1.8 m/s、垂直 FOV 32°，镜头恢复时间常数 0.22 s。 [参数](../../../web-3c/src/feel.json) |
| 网页构建 | `npm.cmd --prefix web-3c run build` 成功。页面标记与 `build-info.json` 均为 `e637af2cebfb`。构建 SHA-256 `e637af2cebfb7bb1579c603a00e984e780dec526e0ebd6628fdcc4981bff2e74`。 [录制日志中的页面版本](../../../runtime/rhodes-video/m7-guard-office/web-trace.json) |
| 路线回归 | Node.js v24.15.0 执行 `node --test web-3c/tests/rhodes-route.test.ts`，2 项通过，退出码 0。盒体无体积重叠断言通过。通行路线 1799 步（约 30 s），最低大堂脚点 Y 为 1.775 m，最小垂直速度 −3.55 m/s，终点约 `(−14.635, 0.875, 49.497)`。Rapier 输出一条初始化参数弃用提示。 [路线测试](../../../web-3c/tests/rhodes-route.test.ts) |

**网页。** Edge 录制实际生产预览入口 `/?level=rhodes&spawn=-3.20,1.775,45.80,90`，用里昂灰模，1280×720，224 帧，60 fps，约 3.73 s。从大堂侧门中心线起步，距白盒关闭门平面 1.40 m，朝 `−X`。录制脚本用页面输入处理执行普通步行与一次 `E`，把俯仰设为约 −11.6°，直走入室后停留到镜头稳定。日志分别保留模拟步、视频帧、输入、门事件、脚点和镜头坐标。 [网页短片](../../../runtime/rhodes-video/m7-guard-office/web-guard-office.webm) · [网页逐步日志](../../../runtime/rhodes-video/m7-guard-office/web-trace.json)

**实机。** 从用户提供的第 4 集截取原片 `01:03.800–01:06.500`，1280×720，81 帧，30 fps。按 M10 的位置推断，用大堂黑白地砖、门右侧格栅、进门后的壁炉与打字机确认这段入口。原片 SHA-256 `737925164e158462c288f7870bddddccca04df0eb83babe938df75112171723c`。片内时间以首个视频帧为零。 [实机短片](../../../runtime/rhodes-video/m7-guard-office/requiem-ep4-guard-office.mp4) · [第 4 集原片](<E:/WorkBuddyRepo/RE_Research/downloads/生化危机9安魂曲_第四集_720P.mp4>) · [M10 入口定位](evidence-audit.md)

两段按大堂侧接近、门框两内沿与门槛平面、直行入室三个空间参照对齐，保留原 16:9 画幅。实机用地砖到室内木地板的交界定位门槛，网页用门板中心平面 `x = −4.60 m`。源片是格蕾丝，起始仍在走，略斜向靠门，网页从静止沿中线直行。两段都是未瞄准的越肩视角，人物姿势和取景大小有差异，实机俯仰、FOV、距离与按键均无读数。实机以画面作 `observed` 记录，实机按键时刻留空。 [起步对照](../../../runtime/rhodes-video/m7-guard-office/00-approach.jpg) · [M7 时基约定](../../web-3c/m7-handoff.md#时基与待补项)

## 三个时间节点

网页时间从短片首帧算起，以零起算的 `videoFrame / 60` 给出。模拟步号另列，`web_sim_60hz = tick / 60`。实机以原片视频 PTS 为准，括号内给出短片时间。关键帧左为网页，右为实机。

| 节点 | 网页 | 《安魂曲》实机 | 关键帧 |
| --- | --- | --- | --- |
| 门开始响应 | **0.700 s，步 43，帧 42**。录制输入在这步送入 `E`，日志有 `43.0 input.request interact` 和 `43.2 door.changed door-guard-office open`。画面从帧 41 的整块门板切到帧 42 的完整开口。 | **01:04.867（1.067 s）** 是首个能辨认门扇右缘离开门框的帧，`01:04.833` 仍闭合。到 `01:04.933`，开口扩到门框内宽的约三至四成（按画面上半部门框比例估计），仍看得见门扇。 | [关闭](../../../runtime/rhodes-video/m7-guard-office/01a-before.jpg) · [首个响应](../../../runtime/rhodes-video/m7-guard-office/01b-open.jpg) · [转动中](../../../runtime/rhodes-video/m7-guard-office/01c-leaf.jpg) |
| 脚点越过门槛 | **0.967 s，步 59，帧 58**。模拟脚点 X 从步 58 的 −4.58 m 到步 59 的 −4.61 m，越过门中心平面，距开门 16 步（约 0.267 s）。配图取后一帧以容纳渲染插值。 | **约 01:04.967–01:05.433（1.167–1.633 s）**。脚落在画幅外。该区间依据躯干相对门框由门口移到室内估计，`01:05.033` 为代表帧。只确认格蕾丝经右侧开口通过时门扇仍可见，无法从画面判定碰撞首次放行的帧。 | [过门对照](../../../runtime/rhodes-video/m7-guard-office/02-threshold.jpg) |
| 镜头构图恢复 | **2.850 s，步 172，帧 171**。步行在步 166 停止。以无遮挡且镜头距片末位置不超过 0.02 m 并持续至片末为稳定标准。解除遮挡在 **2.483 s，步 150**。 | **约 01:06.267（2.467 s）**。`01:05.600` 时右门框已出画，左侧门扇仍占前景。约 `01:06.133–01:06.400`，壁炉和打字机相对画面变化减小，进入室内构图。该节点只描述画面，实机镜头臂及碰撞解除时刻未知。 | [遮挡阶段](../../../runtime/rhodes-video/m7-guard-office/03a-occlusion.jpg) · [恢复构图](../../../runtime/rhodes-video/m7-guard-office/03b-recovered.jpg) |

网页脚点过槛时镜头球扫仍无遮挡。球扫在步 111（片内 1.833 s）首次命中右侧墙盒 `wall-0687`，持续到步 149，步 150 开始恢复。遮挡前步行时，脚点到镜头的 XZ 距离约 2.11 m，遮挡期间约 1.96 m，画面右侧墙体进入前景。用同一输入复跑共享模拟，224 步的镜头坐标按页面精度及遮挡标志与录像日志一致，期间球扫只命中该墙盒。实机画面也有门口收紧和入室后的视野变化，其中左侧打开的门扇一直占据部分前景。两段的角色、步态和遮挡几何各有差异，实机画面尺寸也会同时受俯仰、取景和姿势影响，现有证据只能量化网页的收近和恢复。 [网页球扫复核](../../../runtime/rhodes-video/m7-guard-office/web-trace.json) · [遮挡对照](../../../runtime/rhodes-video/m7-guard-office/03a-occlusion.jpg) · [相机实现](../../../web-3c/src/camera.ts)

## 交给 M6 的一条任务

把 `door-guard-office` 的整板隐藏改为**从大堂看左侧铰接、向内开启的单扇门**，使渲染和场景查询共用随门扇转动的形状。用这条普通步行路线验收，触发后右侧可见开口逐帧扩大，角色在净空足够时从右侧通过，镜头球扫仍能查询转动中的门扇。实机录像支持门轴侧、开向及开口逐步形成，精确碰撞放行角度和用时留给带同步输入及可见脚点的复测。门几何更新后用同机位重录，再比较镜头恢复。 [实机转动帧](../../../runtime/rhodes-video/m7-guard-office/01c-leaf.jpg) · [过门帧](../../../runtime/rhodes-video/m7-guard-office/02-threshold.jpg) · [当前门实现](../../../web-3c/src/level.ts)
