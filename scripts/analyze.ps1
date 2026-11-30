$ErrorActionPreference='Stop'
function U64($b,$o){[BitConverter]::ToInt64($b,$o)}
function U32($b,$o){[BitConverter]::ToUInt32($b,$o)}
function W($b,$o){if($o -le 0){return ''};$end=$o;while($end+1 -lt $b.Length -and ($b[$end] -ne 0 -or $b[$end+1] -ne 0)){$end+=2};[Text.Encoding]::Unicode.GetString($b,$o,$end-$o)}
# Bank IDs are reused across files and types. Infer descriptions from the referenced motlist name.
function Get-BankDescription([string]$File, [string]$Path) {
    $name = [IO.Path]::GetFileNameWithoutExtension($Path) -replace '^ch0100_', ''
    $context = switch -Regex ($File) {
        '\\facial\\' { '面部'; break }
        'ch0100_bike\.motbank\.' { '摩托车场景'; break }
        'ch0100fps\.motbank\.' { '第一人称'; break }
        default { '第三人称' }
    }

    $baseName = $name -replace '_Add$', '' -replace 'fps$', ''
    $description = switch -Regex ($baseName) {
        '^10_Face_Emotion$' { '情绪表情'; break }
        '^10_Face_Mouth_LipSync$' { '口型同步'; break }
        '^10_Face_Damage$' { '受击表情'; break }
        '^10_Face_GrappleCommon$' { '通用抓扯表情'; break }
        '^10_Face_Dead$' { '死亡表情'; break }
        '^10_Face_Attack$' { '攻击表情'; break }
        '^10_Face_EyePose$' { '眼部姿势'; break }
        '^10_Face_Photo$' { '拍照表情'; break }
        '^MotionTree$' { '动作树，控制剪辑选择与混合'; break }
        '^General$' { '通用动作'; break }
        '^GeneralM$' { '通用移动动作'; break }
        '^GeneralH$' { '通用持枪动作'; break }
        '^GeneralD$' { 'GeneralD 通用动作组，D 的具体含义待核实'; break }
        '^GeneralMwep$' { '通用持武器移动动作'; break }
        '^Damage$' { '通用受击反应'; break }
        '^DamageLG$' { 'LG 受击反应'; break }
        '^Chainsaw00Damage$' { '电锯 00 相关受击反应'; break }
        '^Dead$' { '死亡动作'; break }
        '^Other$' { '通用其他动作'; break }
        '^OtherLG$' { 'LG 其他动作'; break }
        '^OtherChainsaw$' { '电锯相关其他动作'; break }
        '^Attack$' { '通用攻击动作'; break }
        '^AttackLG$' { 'LG 攻击动作'; break }
        '^Emote$' { '姿态与情绪表达动作'; break }
        '^Gimmick$' { '机关或场景交互动作'; break }
        '^GimmickSM$' { 'GimmickSM 交互动作组，SM 的具体含义待核实'; break }
        '^Photo_Hand$' { '拍照相关手部动作'; break }
        '^Bike$' { '摩托车骑乘动作'; break }
        '^BikeH$' { '摩托车场景的 H 子组，具体动作范围待核实'; break }
        '^(Handgun|Shotgun|Machinegun|Rifle|Revolver|RocketLauncher|Chainsaw|Grenade|Axe)(\d{2})([MH]?)(?:ver([A-Z]))?$' {
            $weapon = $bankWeaponNames[$Matches[1]]
            $model = $Matches[2]
            $variant = $Matches[4]
            $kind = switch ($Matches[3]) {
                'M' { '移动动作' }
                'H' { '持握／瞄准类动作' }
                default { '专用动作' }
            }
            $label = "$weapon $model $kind"
            if ($variant) { $label += "（变体 $variant）" }
            $label
            break
        }
        default { "$name，具体用途待核实" }
    }

    if ($name -match '_Add$') { $description += '（附加组）' }
    "$context · $description"
}

$bankWeaponNames = @{
    Handgun = '手枪'
    Shotgun = '霰弹枪'
    Machinegun = '机枪'
    Rifle = '步枪'
    Revolver = '左轮手枪'
    RocketLauncher = '火箭发射器'
    Chainsaw = '电锯'
    Grenade = '手榴弹'
    Axe = '斧'
}

. (Join-Path $PSScriptRoot 'motion_descriptions.ps1')

$lists=@();$motions=@();$banks=@()
$files=Get-ChildItem reports/samples -Recurse -File | Sort-Object FullName
foreach($f in $files){$b=[IO.File]::ReadAllBytes($f.FullName);$rel=$f.FullName.Substring((Resolve-Path reports/samples).Path.Length+1)
if($f.Name -match '\.motlist\.'){if((U32 $b 4) -ne 0x74736c6d){throw 'bad magic'};$n=U32 $b 56;$ptr=U64 $b 16;$idx=U64 $b 24;$pack=U64 $b 48;$packpath=if($pack){W $b (U64 $b $pack)}else{''}
$lists += [pscustomobject]@{File=$rel;Name=(W $b (U64 $b 32));Count=$n;Base=(W $b (U64 $b 40));Motpack=$packpath}
for($i=0;$i -lt $n;$i++){ $off=U64 $b ($ptr+8*$i);$j=$idx+72*$i;$name='';$frames='';$fps='';$tracks='';$kind='empty';if($off){$ver=U32 $b $off;$magic=U32 $b ($off+4);$kind=('{0:X8}' -f $magic);if($ver -eq 1){$kind='link';$name=W $b ($off+4)}elseif($magic -eq 0x20746f6d){$kind='mot';$name=W $b ($off+(U64 $b ($off+88)));$frames=[BitConverter]::ToSingle($b,$off+96);$fps=[BitConverter]::ToUInt16($b,$off+120);$tracks=[BitConverter]::ToUInt16($b,$off+114)}}
$motions += [pscustomobject]@{File=$rel;Slot=$i;ID=[BitConverter]::ToUInt16($b,$j+8);Switch=[BitConverter]::ToUInt16($b,$j+10);Mask=(U32 $b ($j+12));Flags=$b[$j+21];Kind=$kind;Name=$name;Frames=$frames;FPS=$fps;BoneTracks=$tracks}
}
}else{if((U32 $b 4) -ne 0x6b6e626d){throw 'bad bank'};$n=U32 $b 40;$ptr=U64 $b 16;for($i=0;$i -lt $n;$i++){$j=$ptr+$i*24;$banks += [pscustomobject]@{File=$rel;ID=(U32 $b ($j+8));Type=(U32 $b ($j+12));Path=(W $b (U64 $b $j));Jmap=(W $b (U64 $b 32))}}}
}
$lists | Export-Csv reports/lists.csv -NoTypeInformation -Encoding utf8
$resolvedMotions = Get-ResolvedMotionIndex
$motions | Select-Object File,Slot,ID,Switch,Mask,Flags,Kind,Name,Frames,FPS,BoneTracks,
    @{Name='用途推测'; Expression={ Get-MotionDescription $_ $resolvedMotions }} |
    Export-Csv reports/motions.csv -NoTypeInformation -Encoding utf8
$banks | Select-Object File,ID,Type,Path,Jmap,@{Name='用途推测'; Expression={ Get-BankDescription $_.File $_.Path }} |
    Export-Csv reports/banks.csv -NoTypeInformation -Encoding utf8
"Lists=$($lists.Count) Motions=$($motions.Count) BankRefs=$($banks.Count)"
$motions | Group-Object Kind | Select-Object Name,Count
$motions | Where-Object Name -match 'start|stop|reload|walk|run' | Select-Object -First 18 Name,Frames,FPS,BoneTracks
$lists | Where-Object Base | Select-Object -First 5 Name,Base

