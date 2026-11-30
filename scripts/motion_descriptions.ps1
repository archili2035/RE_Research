# Translate action-name tokens while retaining variants and unrecognized source labels.
$motionTerms = @{
    hold='持枪'; wheel='原地转身'; strafe='相对朝向移动'; strafef='strafeF 步态'; strafeb='strafeB 步态'
    walk='步行'; jog='小跑'; run='跑步'; sprint='冲刺'; crouch='蹲姿'; idle='待机'; stand='站姿'
    loop='循环'; start='开始'; end='结束'; stop='停步'; turn='转向'; short='短版'
    shoot='开火'; runshootturn='跑动举枪转向'
    reload='换弹'; noammo='无弹'; dotsight='点式瞄具'; chanber='枪膛'; chamber='枪膛'; mag='弹匣'
    check='检查'; clear='清理'; holstertomove='由收枪转入移动'; movetoholster='由移动转为收枪'
    regrip='重新握持'; light='灯光'; all='All 版'; alllight='AllLight 版'
    stairs='楼梯'; stairsf='向前走楼梯'; stairsb='向后走楼梯'; uphill='上坡'; downhill='下坡'
    wall='靠墙'; combat='战斗'; battle='战斗'; caution='警戒'; cover='掩护'; onehand='单手'
    obstacle='障碍物'; avoidance='避让'; avoidpeople='避让行人'; nearmiss='擦身反应'
    door='门'; doorvigilance='门口警戒'; open='打开'; close='关闭'; climb='攀爬'; climbover='跨越'
    climbrun='跑动攀爬'; ladder='梯子'; narrowpassage='狭窄通道'; landing='落地'; landingrun='落地接跑步'
    fall='下落'; slip='滑倒'; roll='翻滚'; step='迈步'; sit='坐下'; getup='起身'
    torun='转入跑步'; toidle='转入待机'; down='向下'; up='向上'
    attack='攻击'; damage='受击'; hit='命中反应'; reaction='反应'; death='死亡'; dead='死亡'
    kick='踢击'; throw='投掷'; throwing='投掷'; blowaway='击飞'; blowoff='击飞'; finish='结束动作'
    cancel='取消'; recovery='恢复'; break='中断'; push='推'; pull='拉'; get='获取'; item='物品'
    face='面部'; emotion='情绪表情'; mouth='嘴部'; lipsync='口型同步'; mouthclosed='闭嘴'
    diffbasemotion='差分基准动作'; gaze='视线'; phot='拍照姿势'; photo='拍照姿势'
    hand='手部'; finger='手指'; lleg='左脚／腿'; rleg='右脚／腿'; leg='腿部'; head='头部'
    body='身体'; upper='上半身'; shoulder='肩部'; stomach='腹部'; blood='血迹'
    add='叠加轨'; physical='物理相关'; lookatwatch='看表'; fatigue='疲劳'; gloves='手套'
    handgun='手枪'; axe='斧'; enemy='敌人'; ride='骑乘'; low='低位'; high='高位'
    large='大幅'; small='小幅'; middle='中段'; medium='中等'; lo='低位'; mg='机枪'
    test='测试'; move='移动'; back='后退'; sideways='侧向'
}
$motionDirections = @{
    F='前'; B='后'; L='左'; R='右'; LF='左前'; RF='右前'; LB='左后'; RB='右后'
}

function Format-MotionName([string]$Name) {
    $label = $Name -replace '^ch\d+_(?:.*?_\d{4}_|\d{2}_)?', ''
    if (!$label) { return "原名 $Name，具体用途待核实" }
    $terms = foreach ($part in ($label -split '[ _-]+')) {
        if ($motionTerms.ContainsKey($part)) {
            $motionTerms[$part]
        } elseif ($part -cmatch '^(F|B|L|R|LF|RF|LB|RB)$') {
            $motionDirections[$part] + '向'
        } elseif ($part -match '^([LR])([1-9]\d*)$') {
            ('{0}{1}°' -f $motionDirections[$Matches[1]], $Matches[2])
        } elseif ($part -match '^ver([a-z])$') {
            '变体 ' + $Matches[1].ToUpperInvariant()
        } elseif ($part -match '^(reaction|combo)([a-z0-9]+)$') {
            $labelType = if ($Matches[1] -eq 'reaction') { '反应' } else { '连段' }
            "$labelType $($Matches[2])"
        } elseif ($part -match '^(?:Crouch|Walk|Run|Hold|Idle|Jump|Shoot)[A-Z][a-z]+') {
            # Compact motion-tree names often join several action words without underscores.
            $chunks = $part -creplace '([a-z])([A-Z])', '$1 $2'
            if ($chunks.Contains(' ')) {
                Format-MotionName $chunks
            } else {
                $part
            }
        } else {
            $part
        }
    }
    $description = $terms -join ' · '
    if ($description -notmatch '[\u3400-\u9fff]') { return "原名 $Name，具体用途待核实" }
    $description
}

function Get-ResolvedMotionIndex {
    $index = @{}
    $effectivePath = Join-Path $PSScriptRoot '../reports/phase2/effective_files.csv'
    $resolvedPath = Join-Path $PSScriptRoot '../reports/phase2/all_resolved.csv'
    if (!(Test-Path -LiteralPath $effectivePath) -or !(Test-Path -LiteralPath $resolvedPath)) {
        return $index
    }

    # The resolution export is keyed by list filename. Only use names that identify one effective path.
    $fileByList = @{}
    Import-Csv -LiteralPath $effectivePath |
        Where-Object Path -Match '\.motlist\.' |
        Group-Object { [IO.Path]::GetFileName($_.Path) } |
        Where-Object Count -EQ 1 |
        ForEach-Object {
            $entry = $_.Group[0]
            $fileByList[$_.Name] = $entry.Pak + '\' + $entry.Path.Replace('/', '\')
        }

    foreach ($row in (Import-Csv -LiteralPath $resolvedPath)) {
        $file = $fileByList[$row.List]
        if ($file -and $row.Name -and ($row.Kind -eq 'tree' -or $row.Route -match '^(base>|pack\[)')) {
            $index["$file|$($row.ID)|$($row.Switch)"] = $row
        }
    }
    $index
}

function Get-MotionDescription($Motion, [hashtable]$ResolvedMotions) {
    $key = "$($Motion.File)|$($Motion.ID)|$($Motion.Switch)"
    $resolved = $ResolvedMotions[$key]
    switch ($Motion.Kind) {
        'mot' {
            if ($Motion.Name) { return Format-MotionName $Motion.Name }
            return '动画剪辑，缺少名称，具体用途待核实'
        }
        'empty' {
            if ($resolved.Route -like 'base>*') {
                return '继承槽位 · ' + (Format-MotionName $resolved.Name)
            }
            if ($resolved.Route -match '^pack\[') {
                return '外部动作包引用 · ' + (Format-MotionName $resolved.Name)
            }
            return '无本地剪辑，引用目标待核实'
        }
        '6572746D' {
            if ($resolved.Kind -eq 'tree') { return '动作树 · ' + (Format-MotionName $resolved.Name) }
            return '动作树，具体用途待核实'
        }
        'link' { return "外部动作链接 · $($Motion.Name)" }
        default { return "资源类型 $($Motion.Kind)，具体用途待核实" }
    }
}
