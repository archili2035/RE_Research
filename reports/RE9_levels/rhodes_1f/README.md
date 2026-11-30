# RE9 罗兹山疗养院：2F 回廊 → 中央大堂 → 警卫室 白盒

整理日期：2026-11-28。产物：`web-3c/src/levels/rhodes-1f.json`（`rhodes-1f@1`），试玩入口 `?level=rhodes`。

## 结论

- 关卡几何**由解包碰撞数据自动生成**，不是看图手搭。房间边界取自游戏地图 UI 的分区多边形，可行走面和障碍取自 `st30` 区块的 `.mcol` 碰撞网格，坐标保留 RE 世界米制。
- 路线覆盖：2F 中央大堂回廊（出生点）→ 东侧楼梯 → 侧平台 → 弧形双楼梯 → 1F 中央大堂 → 回廊下方 → 警卫室门（E 开关）→ 警卫室 → 西南台阶 → 投药室。大堂南端有练习靶。
- 自动路线测试 `web-3c/tests/rhodes-route.test.ts` 用真实输入（视角增量 + 前进）沿生成航点走完全程：1272 步（约 21.2 s），开门、进警卫室、下到投药室均通过，最大下行速度 −4.0 m/s（下台阶，无坠落）。

## 数据来源与证据

| 用途 | 文件（`natives/stm/` 下） | 读法 | 证据等级 |
|---|---|---|---|
| 房间多边形 | `gameassets/gui/userdata/map/guimaparea_m030.user.3` | REE-Lib `UserFile` + `rszre9.json` | 已解析 |
| 地图→世界坐标 | 同上 `_OffsetPosition (0.4, 0, 38.6)`、`_Scale 20.5` | X = px/20.5 + 0.4，Z = py/20.5 + 38.6 | 已叠图验证，见 `probe/ovA.png` |
| 碰撞 | `environment/layout/exec/st30/st30_xxx/*_t.mcol.29030`、`*_e.mcol.29030` | REE-Lib `McolFile`（MCOL + BVHM：三角形 + OBB） | 已解析 |
| 房间名 | `message/gui/gui_map.msg.23` | REE-Lib `MsgFile` | 已解析，但房间名与分区号的对应未在数据中找到 |
| 场景物件 | `environment/layout/exec/st30/st30_006/st30_006.scn.21` | REE-Lib `ScnFile` | 已解析，只有静态网格，门、存档点等机关不在此 |

**分区号识别（推断）**：1F `410` = 中央大堂主厅（含弧形双楼梯），`010` = 大堂南段，`020` = 警卫室，`390` = 投药室；2F `110` = 中央大堂回廊。依据：`020` 在大堂西侧，地面 1.78 m；`390` 在其西南，地面 0.88 m，需下台阶。这些与攻略描述一致（“西侧警卫室”“西南台阶通往投药室”）。

**两类碰撞**：`_t` 为 `CPT_*` 预设，包括 `Default`、`TransparentWall`、`IgnoreMeleeEnvironment`、`Stairs_SlopeIKPass` 等，构成角色活动外壳。`_e` 为 `cpe_*` 物理材质，含地板。部分房间墙体在两者中都没有碰撞，推测在 `.rmesh` 里，因此生成器把“无地面”的格子当墙。`CPT_CameraOnly` 和 `CPT_EnemyHitTransparentWall` 不参与生成。

## 管道与复现

```bash
# 1. 探针（C#，复用 tools/ReExtractor 的 REE-Lib）
cd scripts/re9_level/LevelProbe && ../../../tools/dotnet/dotnet.exe build -c Release
EXE=bin/Release/net8.0/LevelProbe.exe
$EXE user gameassets/gui/userdata/map/guimaparea_m030.user.3   # 地图分区
$EXE msg message/gui/gui_map.msg.23                           # 房间名
$EXE voxel -26,16,0,14,16,60 hall                              # 0.1 m 体素：bit0/1 = _t 实体/朝上，bit2/3 = _e
# 2. 分区多边形 → m030_sections.json（同时出 1F/2F 分区图）
cd ../../../reports/RE9_levels/rhodes_1f/probe && python ../../../../scripts/re9_level/probe_tools/render_sections.py
# 3. 生成关卡 + 参考路线
python ../../../../scripts/re9_level/gen_rhodes_level.py
# 4. 验证
npm --prefix ../../../../web-3c test
```

生成器步骤（第 6b 步为去重叠）：体素找“朝上面 + 1.75 m 净空”的可行走面 → 从大堂地面洪泛，限定在选定房间多边形内 → 0.2 m 输出格 → 平地按连通区取中位高度，楼梯按 0.2 m 量化。量化步高低于 Rapier 自动上台阶的 0.25 m 上限。之后生成障碍与墙：邻格有实体时取实体顶高；中庭和楼梯边缘统一为 1.05 m 栏杆；无地面或超出范围时封墙。最后合并矩形。

调参入口在 `gen_rhodes_level.py` 顶部：`ROOMS_1F/ROOMS_2F`（要纳入的分区号）、`SEED`、`STEP_Q`、墙高。

## 结果

- 共 1223 个盒子：地面 585（含楼梯台阶）、墙 443、家具与栏杆 105、1F 天花 84，以及门板、门楣、练习靶各 1 个。
- 任意两个盒子都不共享体积。生成器按格子把垂直区间切成互不重叠的段，优先级为地面 > 墙 > 家具/栏杆 > 天花；练习靶离墙 5 mm。早期版本有 129 对重叠，共面后引起 z-fighting 闪烁。由 `rhodes-route.test.ts` 的重叠检测守住。
- 关键标高：1F 大堂 2.3 m；大堂南段和警卫室 1.78 m；投药室 0.88 m；中央平台 4.3–4.5 m；侧平台 5.25 m；2F 回廊 7.3 m。
- 截图见 `shots/`：出生点、大堂看楼梯、警卫室、投药室台阶、平台。俯视图为 `probe/gb_low.png`，可行走区域为 `probe/walk_hall.png`。

## 局限

- 楼梯是 0.2 m 台阶近似，不是原作坡面加 IK。弧形楼梯外沿呈锯齿状。
- 原作在中庭边缘的高透明墙改成了 1.05 m 栏杆，方便看见大堂；碰撞因此比原作宽松（可以越栏跳下）。
- 只做了警卫室一扇门。其余出口（东西翼门禁门、中庭、电梯走廊等）统一封墙。门的真实位置和开向来自机关场景，尚未解析。
- 天花只给 1F 非中庭房间加在 7.0 m，与原作天花高度未逐间核对。
- 未与实机视频做同机位对照。页面支持 `?level=rhodes&spawn=x,y,z,yawDeg`，可按录像机位放置角色后比较。
- 未同步到 `docs/web-3c` 门户。产物源自解包数据，发布前需自行确认。