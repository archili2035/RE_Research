param([string]$GameDir = '')
$ErrorActionPreference = 'Stop'

if (-not $GameDir) {
    $candidates = @(
        'C:\Program Files (x86)\Steam\steamapps\common\RESIDENT EVIL requiem BIOHAZARD requiem',
        'C:\Program Files\Steam\steamapps\common\RESIDENT EVIL requiem BIOHAZARD requiem',
        'C:\SteamLibrary\steamapps\common\RESIDENT EVIL requiem BIOHAZARD requiem',
        'D:\SteamLibrary\steamapps\common\RESIDENT EVIL requiem BIOHAZARD requiem',
        'E:\SteamLibrary\steamapps\common\RESIDENT EVIL requiem BIOHAZARD requiem',
        'F:\SteamLibrary\steamapps\common\RESIDENT EVIL requiem BIOHAZARD requiem',
        'G:\SteamLibrary\steamapps\common\RESIDENT EVIL requiem BIOHAZARD requiem'
    )
    $GameDir = $candidates | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
    if (-not $GameDir) {
        throw "Game directory for RE9 not found. Specify it explicitly: powershell -ExecutionPolicy Bypass -File .\runtime\install.ps1 -GameDir 'YOUR_GAME_DIR'"
    }
}

$resolvedGame = (Resolve-Path -LiteralPath $GameDir).Path
if (-not (Test-Path -LiteralPath (Join-Path $resolvedGame 'dinput8.dll'))) {
    throw 'REFramework loader not found. Install the official RE9 REFramework build first, then rerun this script.'
}
$autorun = Join-Path $resolvedGame 'reframework\autorun'
New-Item -ItemType Directory -Force -Path $autorun | Out-Null
$target = Join-Path $autorun 're9_3c_collector.lua'
if (Test-Path -LiteralPath $target) {
    $backup = "$target.backup.$([guid]::NewGuid().ToString('N'))"
    Copy-Item -LiteralPath $target -Destination $backup
}
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 're9_3c_collector.lua') -Destination $target
Write-Output "Installed: $target"
Write-Output 'Open REFramework > Script Generated UI > RE9 3C Collector after starting the game.'
