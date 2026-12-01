# M4 结构档遮挡与回位回归

上一轮对照记录了空旷收枪时的假遮挡。本轮用现有 `cameraProfile=1` 与现行水平 FOV 解释复现并修复。结构档的 `obstructed` 现在由硬球扫或预扫是否命中决定。默认档、40／25 候选、结构档参数和回放基线保留现状。 [上一轮对照](m4-controller-camera-comparison.md) · [相机实现](../../web-3c/src/camera.ts)

## 更新顺序

1. 每步先更新举枪比例、注视点和注视距离，再从角色避障原点向目标机位发起硬球扫。结构档按 Normal／Hold 混合半径，Normal 权重尚存时也执行较大的预扫。
2. 两层球扫决定镜头臂目标，`boomM` 按收缩或返回阻尼追随目标，硬球扫距离继续作为上限。空旷收枪或离墙时，当前臂长可以落后于目标。
3. 任一球扫命中时，避障 FOV 和近裁面分别按原有阻尼趋近避障值。最后一层球扫清空后，取景参数开始各自恢复。Normal 权重仍控制这些避障增量，Hold 构图继续沿用现有配置。

改前第 3 步还检查当前臂长是否落后 1 mm 以上，导致空旷收枪和离墙后的回位延迟被计为遮挡。本轮只调整第 3 步的判定，改前改后的臂长、目标臂长和两个球扫结果逐步一致。

## 曲线与验收

![结构档遮挡、臂长、FOV 和近裁面改前改后](evidence/m4-source-camera-recovery/curves.svg)

同一 Rapier 地面和固定步输入分别记录改前、改后。空旷场景站定，第 61 步举枪，第 181 步收枪。墙体场景在低枪状态按给定位置轨迹靠近墙面 1.70 m、停留，再沿原路离墙。镜头臂长取避障原点到机位的三维距离，角色到机位的水平距离也保存在 CSV。 [改前逐步 CSV](evidence/m4-source-camera-recovery/before.csv) · [改后逐步 CSV](evidence/m4-source-camera-recovery/after.csv)

| 场景 | 改前 | 改后 |
| --- | --- | --- |
| 空旷举枪、收枪 | 球扫全程无命中，收枪时误报遮挡 293 步。垂直 FOV 最高 41.912°，近裁面最小 0.0200 m。 | 遮挡 0 步，FOV 保持 38.038°，近裁面保持 0.100 m。镜头臂由 1.926 m 收至 1.183 m，再沿原曲线回到 1.926 m。 |
| 实际靠墙 | 第 41 步仅预扫命中，第 54 步起硬球扫命中。靠墙停稳后臂长约 0.355 m，垂直 FOV 约 41.913°，近裁面约 0.020 m。 | 命中步、臂长和避障反馈一致。硬球扫命中期间臂长保持在命中距离以内。 |
| 离墙后恢复 | 第 324 步最后命中，随后仍报遮挡 211 步，取景参数延迟恢复。 | 第 325 步解除遮挡，当步臂长 1.399 m、目标 1.966 m。FOV 从当步开始回落，近裁面开始回升。离墙后最大单步变化为臂长 0.0171 m、FOV 0.221°、近裁面 0.0100 m。 |

18 项结构档、M4 与 M7 定向测试通过，生产构建通过。用原实机对照脚本在独立目录复测，现行结构档的空旷收枪遮挡步数 **293 → 0**，FOV 峰值 **41.912° → 38.038°**，水平距离的恢复 t90 仍为 **2.141 s**。 [回归用例](../../web-3c/tests/m4-source-camera.test.ts) · [原对照脚本复测](../../runtime/web-3c-source-camera-after.tmp/comparison.json)

从仓库根目录复现改后结果。改前 CSV 取自本轮改动前的 `dd520c0` 相机实现，使用同一回归用例记录。空旷和离墙两项断言在改前均能复现失败。

```powershell
$env:M4_SOURCE_CAMERA_TRACE = 'reports/web-3c/evidence/m4-source-camera-recovery/after.csv'
node --test web-3c/tests/m4-source-camera.test.ts web-3c/tests/m4.test.ts web-3c/tests/m4-render.test.ts web-3c/tests/camera-tune.test.ts web-3c/tests/m7.test.ts
npm --prefix web-3c run build
```
