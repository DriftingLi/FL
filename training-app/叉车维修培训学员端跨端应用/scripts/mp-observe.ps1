#!/usr/bin/env pwsh
<#
.SYNOPSIS
    一条命令跑完小程序 B 档取证（微信开发者工具 + miniprogram-automator）。

.DESCRIPTION
    把 dev-loop「页面观测三档」B 档的六步收进**一个进程**（#3043 收尾 retro 的 P2）：
      0) 单实例预检：同一项目已有 ≥2 个 devtools 窗口 ⇒ 停（reason=multiple-devtools-windows）；
         1 个 ⇒ devtools=reuse；0 个 ⇒ 由 cli auto 打开。绝不 kill 用户窗口。
      1) 确保依赖：固定仓外目录 + pin 版本，只在缺失/版本不符时装一次（P1 的脚本化）
      2) cli.bat auto --project <dist> --auto-port <port>
      3) 等就绪：真实监听端口（--auto-port 未必生效）+ AppService ~30s 预热
    4) 还原被 auto 最小化的项目窗口（ShowWindow SW_RESTORE，不抢前台）
    5) connect -> 同进程跑 probe ->（可选）截图
    6) disconnect ->（可选）cli close

    登录态 / 目标页判据：build 产物 storage 为空或登录态失效时，页面会落在 pages/login/login。
    落到登录页（探针前后任一时刻）或探针结束后停在非 ExpectedPage 页面 ⇒
    MP_OBSERVE_RESULT ok=0 errors=observe reason=AUTH_REQUIRED page=<实际页>，退出码 1，
    不再报 ok=1。ExpectedPage 缺省不比对目标页，但登录页仍照样判 AUTH_REQUIRED。
    只读探测：本脚本不写 storage、不注入 token、不改业务代码；登录态准备另见方法文档「登录态」段。

    为什么必须同一进程（陷阱 7，#2771 实测）：disconnect 之后该自动化端口即失效，二次 connect
    报 check if target project window is opened with automation enabled。「先跑 ping 探活、再跑
    取证脚本」必然失败 —— 所以探活、取证、截图全在一个 node 进程里（本脚本调同目录的
    mp-observe-runner.cjs，probe 只是它里面的一段回调）。

    为什么固定安装点（P1）：旧文档教把依赖装进 TEMP 下的 mpauto<票号>，目录名带票号 ⇒ 每个会话
    一个新目录 ⇒ 必然重装（实测单次 13.0 s / 16.9 MB；磁盘上曾躺 12 个同版本目录、167 MB）。
    本脚本固定 LOCALAPPDATA 下的 fl-mpautomator，pin 版本；已存在且版本相同就零安装。
    仍**在仓外**、不进 package.json（陷阱 6：进仓会被当生产依赖过依赖门）。

.PARAMETER Project
    mp-weixin 产物目录（如 <项目根>\unpackage\dist\dev\mp-weixin），必填。

.PARAMETER Probe
    probe 模块路径（.cjs），导出 module.exports = async (mp, ctx) => result。
    ctx = @{ ws = <wsEndpoint>; screenshot = <路径或 $null> }。缺省跑内置探针：
    currentPage().path + pageStack + 当前页 data 的键名 + **设备档 + 字号直方图**
    （device / fonts 两段，实现在 mp-observe-readers.cjs；不写 probe 也能先看基线）。

    读样式的两条硬事实（2026-12-12 #3241/#3243 实测）：
      · automator 0.13.0 的 Element **只认 tag 选择器**（page.$('text') 有、page.$('.cls') 恒无）
        ⇒ 只能 page.$$('text') 遍历 + el.style('font-size')；
      · wx.createSelectorQuery().fields({ computedStyle }) 经 mp.evaluate 必报
        "An object could not be cloned" ⇒ 别走这条路。
      · 设备档位自动化切不了（CDP Emulation 不支持的 domain）⇒ 人工切机型、每档跑一次。
    注意：tabBar 页面只能用 mp.switchTab()，用 navigateTo() 会抛 Uncaught [object Object]（实测）。

.PARAMETER ExpectedPage
    期望观测结束停在的页面路径，如 pages/forum/forum。给了就传给 runner 的 --expect-page；
    初始落页允许是启动/中转页，探针可以自己导航，但最终 currentPage().path 必须等于它，
    否则 reason=AUTH_REQUIRED（gate kind=page-mismatch）。缺省不比对该项；pages/login/login
    在任何情况下都判 AUTH_REQUIRED。带前导 / 或查询串的形式比较前会归一化。

.PARAMETER Port
    期望自动化端口，默认 9420。实际端口以真实监听为准（--auto-port 未必生效）。

.PARAMETER WaitReady
    auto 成功后再等多少秒才 connect（给开发者工具把进程与服务拉起来），默认 20。
    真正的「页面能应答」不靠这个死等——由 runner 轮询到 currentPage().path 有效为止（见 ReadyTimeout）。

.PARAMETER ReadyTimeout
    connect 之后等页面就绪的上限秒数，默认 90。暖启 ~15 s 就够，冷启（上一次 cli close 关过项目、
    这次 auto 重新打开要重新编译）实测到 100 s 还在白屏；固定 sleep 猜不准，所以轮询。

.PARAMETER Screenshot
    截图落地路径（probe 之后执行）。只在会话内作附证，不作验收证据。

.PARAMETER Close
    取证结束后调 cli.bat close 收掉项目窗口（收尾时它占着产物目录会让 dev-close 判 tree-leftover）。

    **迭代期不要加**（#3073 retro）：`-Close` 是「收尾」语义，它关掉项目窗口后下一次调用必须冷启动
    重新编译。实测同一批取证里带 `-Close` 的 14 次均值 73 s、不带 `-Close` 的 6 次均值 9 s
    （端口热复用），白付约 14 min。只有「这一轮观测做完、准备拆树/换票」时才加。

.PARAMETER CliPath
    微信开发者工具 cli.bat。缺省按常见安装位置自动探测。

.PARAMETER AutomatorDir
    automator 固定安装点，默认 LOCALAPPDATA\fl-mpautomator。

.PARAMETER AutomatorVersion
    pin 的版本，默认 0.13.0（12 个历史目录实测全部落这个版本，属运气；pin 住才不静默变行为）。

.PARAMETER ConnectRetries
    connect 重试次数，默认 3（预热没到点时 connect 会挂到超时，重试比一次判死更接近人手做法）。

.PARAMETER ConnectTimeoutSeconds
    单次 connect 超时，默认 30 s。

.PARAMETER WatchdogSeconds
    整轮总时限，默认 600 s。`-ReadyTimeout` 与 runner 超时都只是「某一段的上限」，
    叠加起来没有上界：实测一次跑了 3289 s 才被外部 kill，期间开发者工具与自动化端口一直被占着，
    后续观测全部撞在它的阴影里（#3073 retro）。到点即以 `errors=env-blocked reason=watchdog-<阶段>`
    收尾并释放互斥量，不再往下走。

.PARAMETER DryRun
    只打印一行 MP_OBSERVE_PLAN {json} 后退出：不跑 npm、不启开发者工具、不连端口、不写工作树。

.EXAMPLE
    pwsh scripts/mp-observe.ps1 -Project 'D:\FL\training-app\叉车维修培训学员端跨端应用\unpackage\dist\dev\mp-weixin'

.EXAMPLE
    pwsh scripts/mp-observe.ps1 -Project <dist> -Probe .ci-verify\probe-forum.cjs -Screenshot .ci-verify\forum.png -Close

.EXAMPLE
    pwsh scripts/mp-observe.ps1 -Project <dist> -ExpectedPage pages/forum/forum -Probe .ci-verify\probe-forum.cjs

.NOTES
    退出码：0 = 取证完成；1 = 取证失败（probe/connect/截图、AUTH_REQUIRED，看着的那一页不是要的那页）；
            2 = 环境不可用（找不到 cli.bat / node / npm、装不上依赖、端口不通）。
    读数唯一口径：结果行 MP_OBSERVE_RESULT；payload 走 MP_OBSERVE_PAYLOAD（一行 JSON）。
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)][string]$Project,
    [string]$Probe,
    [string]$ExpectedPage,
    [int]$Port = 9420,
    [int]$WaitReady = 20,
    [int]$ReadyTimeout = 90,
    [string]$Screenshot,
    [switch]$Close,
    [string]$CliPath,
    [string]$AutomatorDir,
    [string]$AutomatorVersion = '0.13.0',
    [int]$ConnectRetries = 3,
    [int]$ConnectTimeoutSeconds = 30,
    [int]$WatchdogSeconds = 600,
    [switch]$DryRun
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch { }
$OutputEncoding = [System.Text.Encoding]::UTF8

$Runner = Join-Path $PSScriptRoot 'mp-observe-runner.cjs'
$DevtoolsNames = @('微信开发者工具', 'wechatdevtools')
$WxCliPatterns = @(
    'D:\微信web开发者工具\cli.bat',
    'D:\软件\微信web开发者工具\cli.bat',
    'C:\Program Files (x86)\Tencent\微信web开发者工具\cli.bat',
    'C:\Program Files\Tencent\微信web开发者工具\cli.bat',
    "$env:LOCALAPPDATA\微信web开发者工具\cli.bat"
)

if (-not $AutomatorDir) { $AutomatorDir = Join-Path $env:LOCALAPPDATA 'fl-mpautomator' }
$ModuleDir = Join-Path $AutomatorDir 'node_modules\miniprogram-automator'
$script:startedAt = Get-Date
# 整轮看门狗（#3073 retro）：各段自己的超时相乘没有上界，必须有一条总时限兜住。
$script:watchdogDeadline = $script:startedAt.AddSeconds($WatchdogSeconds)

# 跨进程互斥：覆盖 auto→connect→probe→screenshot→close 全生命周期。
# 与 hx-busy 锁分离：这里串行的是微信开发者工具自动化会话，不是 HBuilderX CLI。
$script:MpObserveMutexName = 'Local\fl-mp-observe-automation'
$script:MpObserveMutex = $null
$script:MpObserveMutexHeld = $false
# 本次会话是否复用了 cli auto 之前就已监听的端口（顺序复用）。复用时要额外复核页面归属。
$script:PortReused = $false

# ---------- 结果行（唯一口径） ----------
$script:Fields = [ordered]@{
    ok = '0'; errors = '-'; reason = '-'; page = '-'; port = '-'; automator = '-'
    install = '-'; probe = '-'; shot = '-'; devtools = '-'; secs = '0'
}
function Acquire-MpObserveMutex {
    try { $m = [System.Threading.Mutex]::new($false, $script:MpObserveMutexName) } catch {
        Write-Host ">>> 警告：互斥量不可用（$($_.Exception.Message)），本次不带互斥运行" -ForegroundColor Yellow
        return $true
    }
    try { $got = $m.WaitOne(0) } catch [System.Threading.AbandonedMutexException] {
        $got = $true   # 上一个持有者异常退出：等待返回时所有权已归本进程
    } catch {
        $m.Dispose()
        Write-Host ">>> 警告：等待互斥量失败（$($_.Exception.Message)），本次不带互斥运行" -ForegroundColor Yellow
        return $true
    }
    if (-not $got) { $m.Dispose(); return $false }
    $script:MpObserveMutex = $m
    $script:MpObserveMutexHeld = $true
    return $true
}

function Release-MpObserveMutex {
    if (-not $script:MpObserveMutexHeld -or $null -eq $script:MpObserveMutex) { return }
    try { $script:MpObserveMutex.ReleaseMutex() } catch {}
    try { $script:MpObserveMutex.Dispose() } catch {}
    $script:MpObserveMutexHeld = $false
    $script:MpObserveMutex = $null
}

function Write-Result([int]$ExitCode) {
    $script:Fields['secs'] = [string][int]((Get-Date) - $script:startedAt).TotalSeconds
    $line = 'MP_OBSERVE_RESULT ' + (($script:Fields.Keys | ForEach-Object { "$_=$($script:Fields[$_])" }) -join ' ')
    Write-Host $line
    Release-MpObserveMutex
    exit $ExitCode
}
function Stop-Env([string]$Reason, [string]$Detail) {
    Write-Host "[error] $Detail" -ForegroundColor Red
    $script:Fields['errors'] = 'env-blocked'; $script:Fields['reason'] = $Reason
    Write-Result 2
}
function Stop-Product([string]$Reason, [string]$Detail) {
    Write-Host "[error] $Detail" -ForegroundColor Red
    $script:Fields['errors'] = 'product-invalid'; $script:Fields['reason'] = $Reason
    Write-Result 1
}

# 登录态 / 目标页判据（与 mp-observe-runner.cjs 的 evaluatePageGate 同口径）：
# runner 已经按最终页判过一次；这里再判一次，保证即便 runner 是旧版/自写探针报了 ok=true，
# ps1 也不会把登录页或非期望页报成 ok=1。只读，不碰 storage。
function ConvertTo-ObservedPagePath([string]$Value) {
    if (-not $Value) { return $null }
    $s = $Value.Trim()
    $s = [regex]::Replace($s, '[?#].*$', '')
    $s = $s.Trim('/')
    if (-not $s) { return $null }
    return $s
}
function Get-ObservedPageGate([string]$ActualPage, [string]$ExpectedPage) {
    $actual = ConvertTo-ObservedPagePath $ActualPage
    $expected = ConvertTo-ObservedPagePath $ExpectedPage
    if (-not $actual) {
        return [pscustomobject]@{ Ok = $false; Kind = 'page-missing'; Reason = 'AUTH_REQUIRED'; Actual = $null; Expected = $expected }
    }
    if ($actual -eq 'pages/login/login') {
        return [pscustomobject]@{ Ok = $false; Kind = 'login-required'; Reason = 'AUTH_REQUIRED'; Actual = $actual; Expected = $expected }
    }
    if ($expected -and $actual -ne $expected) {
        return [pscustomobject]@{ Ok = $false; Kind = 'page-mismatch'; Reason = 'AUTH_REQUIRED'; Actual = $actual; Expected = $expected }
    }
    return [pscustomobject]@{ Ok = $true; Kind = if ($expected) { 'matched' } else { 'not-restricted' }; Reason = $null; Actual = $actual; Expected = $expected }
}

# 整轮看门狗：每个阶段开头调一次。到点就整轮收尾（释放互斥量、写结果行），
# 不再把下一段超时叠上去 —— 否则「各段上限之和」才是真实上界，#3073 实测 3289 s。
function Assert-Watchdog([string]$Stage) {
    if ((Get-Date) -lt $script:watchdogDeadline) { return }
    $script:Fields['errors'] = 'env-blocked'; $script:Fields['reason'] = "watchdog-$Stage"
    Write-Host "[warn] 整轮看门狗到点（WatchdogSeconds=$WatchdogSeconds，阶段=$Stage）：按超时收尾，释放互斥量" -ForegroundColor Yellow
    Write-Result 2
}

# ---------- -DryRun：只打计划，不碰外部命令 ----------
function Write-Plan {
    $expectedNorm = ConvertTo-ObservedPagePath $ExpectedPage
    $plan = [ordered]@{
        schema = 'mp-observe/1'
        project = $Project
        probe = if ($Probe) { $Probe } else { '(builtin)' }
        expectedPage = if ($expectedNorm) { $expectedNorm } else { '-' }
        port = $Port
        waitReady = $WaitReady
        readyTimeout = $ReadyTimeout
        screenshot = if ($Screenshot) { $Screenshot } else { '-' }
        close = [bool]$Close
        cli = if ($CliPath) { $CliPath } else { '(auto)' }
        automator = [ordered]@{ dir = $AutomatorDir; module = $ModuleDir; version = $AutomatorVersion }
        runner = $Runner
        mutex = $script:MpObserveMutexName
        watchdogSeconds = $WatchdogSeconds
        steps = @('acquire-mutex', 'product-preflight', 'ensure-automator', 'cli-auto', 'wait-port', 'wait-ready', 'restore-window', 'connect+probe', 'screenshot', 'disconnect', 'close', 'release-mutex')
    }
    Write-Output ('MP_OBSERVE_PLAN ' + ($plan | ConvertTo-Json -Depth 8 -Compress))
}

# ---------- 外部进程：有界等待 + UTF-8 收流 ----------
function Invoke-Captured {
    param([string]$FilePath, [string[]]$Arguments, [int]$TimeoutSeconds, [string]$Tag)
    $psi = [System.Diagnostics.ProcessStartInfo]::new()
    $psi.FileName = $FilePath
    $psi.UseShellExecute = $false
    $psi.RedirectStandardOutput = $true
    $psi.RedirectStandardError = $true
    $psi.CreateNoWindow = $true
    $psi.StandardOutputEncoding = [System.Text.Encoding]::UTF8
    $psi.StandardErrorEncoding = [System.Text.Encoding]::UTF8
    foreach ($a in $Arguments) { [void]$psi.ArgumentList.Add($a) }
    Write-Host (">>> [$Tag] $FilePath " + ($Arguments -join ' '))
    $p = [System.Diagnostics.Process]::Start($psi)
    $out = $p.StandardOutput.ReadToEndAsync()
    $err = $p.StandardError.ReadToEndAsync()
    $exited = $p.WaitForExit($TimeoutSeconds * 1000)
    if (-not $exited) {
        Write-Host "[warn] [$Tag] 超过 $TimeoutSeconds s 未退出（pid=$($p.Id)）—— 不 kill，按超时处置"
        return @{ Output = ''; ExitCode = -1; TimedOut = $true; Pid = $p.Id }
    }
    $null = [System.Threading.Tasks.Task]::WaitAll(@($out, $err), 5000)
    $text = ''
    try { if ($out.IsCompleted) { $text += $out.Result } } catch { }
    try { if ($err.IsCompleted) { $text += $err.Result } } catch { }
    return @{ Output = $text; ExitCode = $p.ExitCode; TimedOut = $false; Pid = $p.Id }
}

# ---------- 0) 依赖：固定目录 + pin ----------
function Get-AutomatorVersion([string]$Dir) {
    $pkg = Join-Path $Dir 'node_modules\miniprogram-automator\package.json'
    if (-not (Test-Path -LiteralPath $pkg -PathType Leaf)) { return $null }
    try { return [string](Get-Content -LiteralPath $pkg -Raw -Encoding utf8 | ConvertFrom-Json).version } catch { return $null }
}

function Ensure-Automator {
    $installed = Get-AutomatorVersion -Dir $AutomatorDir
    if ($installed -eq $AutomatorVersion) {
        $script:Fields['install'] = 'reused'
        Write-Host ">>> automator：复用 $ModuleDir（$installed，零安装）"
        return
    }
    $why = if ($installed) { "版本不符（$installed != $AutomatorVersion）" } else { '未安装' }
    Write-Host ">>> automator：$why ⇒ 安装 $AutomatorVersion 到固定目录 $AutomatorDir（仓外，只此一次）"
    if (-not (Test-Path -LiteralPath $AutomatorDir)) { $null = New-Item -ItemType Directory -Force -Path $AutomatorDir }
    $npm = Get-Command npm.cmd -CommandType Application -ErrorAction SilentlyContinue
    if (-not $npm) { $npm = Get-Command npm -CommandType Application -ErrorAction SilentlyContinue }
    if (-not $npm) { Stop-Env 'npm-not-found' '找不到 npm（需要 node/npm 在 PATH 上）' }
    $r = Invoke-Captured -FilePath $npm.Source -Tag 'npm-install' -TimeoutSeconds 180 -Arguments @(
        'i', '--prefix', $AutomatorDir, '--no-fund', '--no-audit', '--loglevel', 'error',
        "miniprogram-automator@$AutomatorVersion"
    )
    if ($r.TimedOut) { Stop-Env 'automator-install-timeout' 'npm 安装 automator 超过 180 s' }
    if ($r.ExitCode -ne 0) {
        Write-Host $r.Output
        Stop-Env 'automator-install-failed' "npm 安装 automator 失败（exit=$($r.ExitCode)）"
    }
    $installed = Get-AutomatorVersion -Dir $AutomatorDir
    if ($installed -ne $AutomatorVersion) {
        Stop-Env 'automator-version-mismatch' "安装后版本仍不是 $AutomatorVersion（实读 $installed）"
    }
    $script:Fields['install'] = 'installed'
}

# ---------- 端口 / 进程 ----------
function Get-ListenMap {
    $map = @{}
    try {
        Get-NetTCPConnection -State Listen -ErrorAction Stop | ForEach-Object {
            $map[[int]$_.LocalPort] = [int]$_.OwningProcess
        }
    } catch { }
    return $map
}
function Get-DevtoolsPids {
    $pids = @()
    foreach ($n in $DevtoolsNames) {
        $pids += @(Get-Process -Name $n -ErrorAction SilentlyContinue | ForEach-Object { $_.Id })
    }
    return @($pids | Sort-Object -Unique)
}
function Get-DevtoolsProjectWindows {
    $projectName = Split-Path -Leaf $Project
    $all = @()
    foreach ($n in $DevtoolsNames) {
        $all += @(Get-Process -Name $n -ErrorAction SilentlyContinue | Where-Object {
            $_.MainWindowTitle -and $_.MainWindowTitle -ne '项目列表'
        } | ForEach-Object { [pscustomobject]@{ Id = $_.Id; Title = $_.MainWindowTitle } })
    }
    $all = @($all | Sort-Object Id -Unique)
    $same = @($all | Where-Object { $_.Title -like "*$projectName*" })
    return [pscustomobject]@{ ProjectName = $projectName; All = $all; Same = $same }
}
function Test-PortOpen([int]$P, [int]$TimeoutMs = 1200) {
    $client = $null
    try {
        $client = [System.Net.Sockets.TcpClient]::new()
        $task = $client.ConnectAsync('127.0.0.1', $P)
        if (-not $task.Wait($TimeoutMs)) { return $false }
        return $client.Connected
    } catch { return $false } finally { if ($client) { try { $client.Dispose() } catch { } } }
}
# 陷阱 10 的修正（2026-12-04 实测）：--auto-port 未必生效，而「启动前后新出现的最小 devtools 端口」
# 也**不能**当作自动化端口 —— 开发者工具进程同时监听 7 个端口
# （实测 9445,15087,25085,32123,48897,49401,60419），只有其中一个说 automator 的 WS 协议，
# 其余返回 "check if target project window is opened with automation enabled" 或 "Connection closed"。
# 旧逻辑取「新出现的最小端口」，于是频繁选中 25085 之类的非自动化口 ⇒ no-automation-port / connect-failed，
# 这就是「微信开发者工具经常失败」的主因。
# 现在：这里只负责收集**候选**（期望端口优先，其后新出现的、其余 devtools 监听端口），
# 由 runner 用 connectToAnyCandidate 逐个握手，让协议本身决定谁是自动化端口。
function Get-CandidatePorts {
    param([hashtable]$Before, [int]$Want)
    $now = Get-ListenMap
    # 必须用 @() 包住：函数只返回一个 pid 时 PowerShell 会把单元素数组拆成标量，下面 .Count 会炸。
    $pids = @(Get-DevtoolsPids)
    $fresh = @()
    $owned = @()
    foreach ($kv in $now.GetEnumerator()) {
        if (-not ($pids -contains $kv.Value)) { continue }
        $owned += [int]$kv.Key
        if (-not $Before.ContainsKey($kv.Key)) { $fresh += [int]$kv.Key }
    }
    $list = @()
    if ($now.ContainsKey($Want) -and ($pids -contains [int]$now[$Want])) {
        $list += $Want
        $script:PortReused = $Before.ContainsKey($Want)
    }
    foreach ($p in (@($fresh | Sort-Object) + @($owned | Sort-Object))) {
        if ($list -notcontains $p) { $list += $p }
    }
    return @($list)
}

# ---------- 窗口：只还原被最小化的，不抢前台（陷阱 9） ----------
function Restore-DevtoolsWindows {
    $pids = @(Get-DevtoolsPids)
    if ($pids.Count -eq 0) { return 0 }
    if (-not ('FlMpObserve.Win' -as [type])) {
        Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
namespace FlMpObserve {
  public static class Win {
    private delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
    [DllImport("user32.dll")] private static extern bool EnumWindows(EnumWindowsProc cb, IntPtr lp);
    [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
    [DllImport("user32.dll")] private static extern bool IsIconic(IntPtr hWnd);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int GetWindowTextLength(IntPtr hWnd);
    [DllImport("user32.dll")] private static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
    public static int Restore(HashSet<uint> pids) {
      int n = 0;
      EnumWindows((h, l) => {
        uint pid;
        GetWindowThreadProcessId(h, out pid);
        if (!pids.Contains(pid)) return true;
        if (GetWindowTextLength(h) == 0) return true;
        if (!IsIconic(h)) return true;
        if (ShowWindow(h, 9)) n++;
        return true;
      }, IntPtr.Zero);
      return n;
    }
  }
}
'@
    }
    $set = [System.Collections.Generic.HashSet[uint32]]::new()
    foreach ($p in $pids) { [void]$set.Add([uint32]$p) }
    return [FlMpObserve.Win]::Restore($set)
}

# 复用已监听端口时复核归属：连上的页面必须在本产物 app.json 的页面清单里。
# 端口归属不可证明，但「连到哪个项目」可由页面路径证明 —— 把静默错误取证变成显式失败。
function Assert-PageBelongsToProject {
    param([string]$Page, [string]$Project)
    if (-not $Page) {
        Stop-Env 'automation-page-unknown' '复用了 cli auto 前已在监听的端口，但 runner 报不出当前页面路径，无法复核归属；请加 -Close 重跑，或换端口'
    }
    $norm = $Page.TrimStart('/')
    $app = $null
    try { $app = (Get-Content -LiteralPath (Join-Path $Project 'app.json') -Raw) | ConvertFrom-Json } catch { }
    $pages = @()
    if ($app -and $app.pages) { $pages += @($app.pages) }
    foreach ($key in @('subPackages', 'subpackages')) {
        if ($app -and $app.$key) {
            foreach ($sp in @($app.$key)) {
                foreach ($p in @($sp.pages)) { if ($p) { $pages += (([string]$sp.root).TrimEnd('/') + '/' + $p) } }
            }
        }
    }
    if ($pages.Count -eq 0) {
        Write-Host ">>> 产物 app.json 没有页面清单，跳过归属复核（端口 $Port 为顺序复用）"
        return
    }
    foreach ($p in $pages) { if ([string]$p -eq $norm) { return } }
    Stop-Env 'automation-wrong-project' "复用端口后连到的页面 $norm 不在本产物 app.json 的页面清单里（很可能是另一个项目的窗口）；请加 -Close 重跑，或换端口"
}

# ================= 主流程 =================
if ($DryRun) { Write-Plan; exit 0 }

if (-not (Get-Command node -CommandType Application -ErrorAction SilentlyContinue)) {
    Stop-Env 'node-not-found' '找不到 node（automator runner 需要）'
}
if (-not (Test-Path -LiteralPath $Runner -PathType Leaf)) {
    Stop-Env 'runner-missing' "缺 runner：$Runner"
}
if (-not (Test-Path -LiteralPath $Project -PathType Container)) {
    Stop-Env 'project-missing' "产物目录不存在：$Project"
}
if (-not (Test-Path -LiteralPath (Join-Path $Project 'app.json') -PathType Leaf)) {
    Stop-Env 'project-incomplete' "产物目录缺 app.json（没构建完或路径错了）：$Project"
}
$Project = (Resolve-Path -LiteralPath $Project).Path
. (Join-Path $PSScriptRoot 'lib\mp-weixin-product.ps1')
$product = Get-MpWeixinProductReport -Dist $Project
if (-not $product.ok) {
    Stop-Product 'project-invalid-product' "产物冷启动前置失败（$($product.stage)：$($product.detail)）"
}
if ($Probe) {
    if (-not (Test-Path -LiteralPath $Probe -PathType Leaf)) { Stop-Env 'probe-missing' "probe 文件不存在：$Probe" }
    $Probe = (Resolve-Path -LiteralPath $Probe).Path
    $script:Fields['probe'] = Split-Path $Probe -Leaf
} else {
    $script:Fields['probe'] = '(builtin)'
}
if ($ExpectedPage) {
    $expectedRaw = $ExpectedPage
    $ExpectedPage = ConvertTo-ObservedPagePath $ExpectedPage
    if (-not $ExpectedPage) { Stop-Env 'expected-page-invalid' "ExpectedPage 归一化后为空：$expectedRaw" }
}

$devtoolsCli = $null
if ($CliPath) {
    if (Test-Path -LiteralPath $CliPath -PathType Leaf) { $devtoolsCli = (Resolve-Path -LiteralPath $CliPath).Path }
} else {
    foreach ($p in $WxCliPatterns) { if (Test-Path -LiteralPath $p -PathType Leaf) { $devtoolsCli = $p; break } }
}
if (-not $devtoolsCli) { Stop-Env 'cli-not-found' '找不到微信开发者工具 cli.bat（用 -CliPath 指定）' }

Write-Host "proj  = $Project"
Write-Host "cli   = $devtoolsCli"
Write-Host "auto  = $AutomatorDir"
Write-Host "lock  = $script:MpObserveMutexName"

$win = Get-DevtoolsProjectWindows
if ($win.Same.Count -ge 2) {
    $list = (@($win.Same | ForEach-Object { "$($_.Id):$($_.Title)" }) -join ', ')
    Stop-Env 'multiple-devtools-windows' "同一项目（$($win.ProjectName)）已开 $($win.Same.Count) 个微信开发者工具窗口（$list）；只留一个再跑，脚本不 kill 用户窗口"
}
$script:Fields['devtools'] = if ($win.Same.Count -eq 1) { 'reuse' } else { 'launch' }
if ($win.Same.Count -eq 1) {
    Write-Host ">>> devtools：复用同一项目窗口（$($win.Same[0].Id):$($win.Same[0].Title)），cli auto 只开自动化"
} elseif ($win.All.Count -gt 0) {
    Write-Host ">>> devtools：现有 $($win.All.Count) 个其它项目窗口，未命中 $($win.ProjectName)；由 cli auto 打开本项目"
} else {
    Write-Host ">>> devtools：无项目窗口，由 cli auto 打开本项目"
}

if (-not (Acquire-MpObserveMutex)) {
    Stop-Env 'automation-busy' "微信开发者工具自动化会话忙（mutex=$script:MpObserveMutexName）；另一个 mp-observe 正在占用 9420/自动化端口，请等待其结束后重试"
}

try {
    Assert-Watchdog 'ensure-automator'
    Ensure-Automator
    $script:Fields['automator'] = Get-AutomatorVersion -Dir $AutomatorDir

    # 1) cli auto
    Assert-Watchdog 'cli-auto'
    if ($Close) {
        Write-Host ">>> 提醒：带了 -Close，本轮收尾会关掉项目窗口 ⇒ 下一轮冷启动（迭代期别加，#3073 实测 73 s vs 9 s）" -ForegroundColor Yellow
    }
    $listenBefore = Get-ListenMap
    $auto = Invoke-Captured -FilePath $devtoolsCli -Tag 'cli-auto' -TimeoutSeconds 120 -Arguments @(
        'auto', '--project', $Project, '--auto-port', "$Port"
    )
    Write-Host $auto.Output
    if ($auto.TimedOut) { Stop-Env 'cli-auto-timeout' 'cli.bat auto 120 s 未返回' }

    # 2) 等窗口拉起
    Assert-Watchdog 'wait-port'
    if ($WaitReady -gt 0) {
        Write-Host ">>> 等开发者工具拉起（$WaitReady s）；页面是否真就绪交给 runner 轮询（上限 $ReadyTimeout s）"
        Start-Sleep -Seconds $WaitReady
    }

    # 3) 还原被最小化的项目窗口
    Assert-Watchdog 'restore-window'
    $restored = Restore-DevtoolsWindows
    Write-Host ">>> 还原最小化窗口：$restored 个（ShowWindow SW_RESTORE；不抢前台）"

    # 4) connect + 同进程 probe + 截图
    # 自动化端口**出现得比 cli auto 返回更晚**（实测：auto 返回时 9445 还没起来，几秒后才在
    # 新的 devtools 子进程上监听）。所以不能扫一次就把候选表钉死 —— 那样恰好漏掉真正的那一个，
    # 于是又变成 connect-failed。这里改成「扫 → 试 → 没连上就重新扫」，直到用光预算或连上。
    Assert-Watchdog 'observe'
    $run = $null
    $payloadLine = $null
    $attemptNo = 0
    while ($true) {
        $attemptNo++
        $candidates = @(Get-CandidatePorts -Before $listenBefore -Want $Port)
        if ($script:PortReused -and $attemptNo -eq 1) {
            $hint = if ($Close) { "（注意：本次带了 -Close，收尾会废掉端口，下一轮又要冷启）" } else { "（热复用：迭代期就该这样跑，#3073 实测 9 s vs 73 s）" }
            Write-Host ">>> 期望端口 $Port 在 cli auto 前已监听：作为首选候选$hint"
        }
        if ($candidates.Count -eq 0) {
            $left = [int]($script:watchdogDeadline - (Get-Date)).TotalSeconds
            if ($left -lt 20) { Stop-Env 'no-automation-port' "开发者工具进程没有任何监听端口（期望 $Port；用 netstat -ano | findstr :<port> 看真实监听）" }
            Write-Host ">>> 第 $attemptNo 次扫描：开发者工具还没有监听端口，2 s 后再扫"
            Start-Sleep -Seconds 2
            continue
        }
        Write-Host ">>> 第 $attemptNo 次扫描：候选 $($candidates.Count) 个 → $($candidates -join ',')（逐个握手，谁说 automator 协议谁是自动化口）"
        $runnerArgs = @($Runner, '--module', $ModuleDir, '--retries', '1', '--connect-timeout', '6', '--ready-timeout', "$ReadyTimeout")
        foreach ($p in $candidates) { $runnerArgs += @('--ws', "ws://127.0.0.1:$p") }
        if ($Probe) { $runnerArgs += @('--probe', $Probe) }
        if ($Screenshot) { $runnerArgs += @('--screenshot', $Screenshot) }
        if ($ExpectedPage) { $runnerArgs += @('--expect-page', $ExpectedPage) }
        $observeBudget = 6 * $candidates.Count + $ReadyTimeout + 60
        $remaining = [int]($script:watchdogDeadline - (Get-Date)).TotalSeconds
        if ($remaining -lt $observeBudget) {
            Write-Host ">>> 看门狗剩余 " + $remaining + "s < 本段预算 " + $observeBudget + "s：按剩余时间跑（不留尾巴占端口）"
            $observeBudget = [Math]::Max(30, $remaining)
        }
        $run = Invoke-Captured -FilePath (Get-Command node -CommandType Application).Source -Tag 'observe' -TimeoutSeconds $observeBudget -Arguments $runnerArgs
        $payloadLine = $null
        foreach ($ln in ($run.Output -split '\r?\n')) {
            if ($ln -like 'MP_OBSERVE_PAYLOAD *') { $payloadLine = $ln; continue }
            if ($ln.Trim()) { Write-Host $ln }
        }
        if ($Screenshot) { $script:Fields['shot'] = $Screenshot }
        $peek = $null
        if ($payloadLine) { try { $peek = ($payloadLine.Substring('MP_OBSERVE_PAYLOAD '.Length) | ConvertFrom-Json) } catch { } }
        if ($peek -and $peek.ok) { break }
        if ($peek -and [string]$peek.reason -ne 'connect-failed') { break }   # 连上了但 probe 失败：不再重扫
        $left = [int]($script:watchdogDeadline - (Get-Date)).TotalSeconds
        if ($left -lt 20) {
            Write-Host ">>> 候选都连不上且预算只剩 $left s：停在 connect-failed"
            break
        }
        Write-Host ">>> 候选都连不上，3 s 后重新扫描（自动化口可能刚起来）"
        Start-Sleep -Seconds 3
    }
    $script:Fields['port'] = '-'
    if ($payloadLine) { Write-Host $payloadLine }

    if (-not $payloadLine) {
        $script:Fields['errors'] = 'observe'
        $script:Fields['reason'] = if ($run.TimedOut) { 'runner-timeout' } else { "runner-exit-$($run.ExitCode)" }
        Write-Result 1
    }
    $payload = $null
    try { $payload = ($payloadLine.Substring('MP_OBSERVE_PAYLOAD '.Length) | ConvertFrom-Json) } catch { }
    if ($null -eq $payload) {
        $script:Fields['errors'] = 'observe'; $script:Fields['reason'] = 'payload-unparsable'
        Write-Result 1
    }
    # 先把「实际连上的自动化口」写进结果行：连上了但页面没就绪时，port 仍是排查的关键读数
    if ($payload.ws) {
        $m = [regex]::Match([string]$payload.ws, ':(\d+)$')
        if ($m.Success) {
            $script:Fields['port'] = $m.Groups[1].Value
            if (-not $script:PortReused -and [int]$m.Groups[1].Value -ne $Port) {
                Write-Host ">>> --auto-port 未生效：真实自动化端口 $($m.Groups[1].Value)（期望 $Port）"
            }
        }
    }
    if ($payload.page) { $script:Fields['page'] = [string]$payload.page }
    if ($script:PortReused -and $payload.page) { Assert-PageBelongsToProject -Page $payload.page -Project $Project }
    # 判据在 runner 之后、判 ok 之前：登录页 / 非期望页一律 ok=0 reason=AUTH_REQUIRED。
    $gate = Get-ObservedPageGate -ActualPage ([string]$payload.page) -ExpectedPage $ExpectedPage
    if (-not $gate.Ok) {
        $why = if ($gate.Kind -eq 'login-required') { '落在登录页 pages/login/login：build 产物 storage 为空或登录态已失效（先按方法文档「登录态」段准备，本轮不算通过）' }
            elseif ($gate.Kind -eq 'page-mismatch') { "当前页 $($gate.Actual) 不是期望页 $($gate.Expected)" }
            else { '读不到最终 currentPage().path，无法确认登录态/目标页' }
        Write-Host "[gate] $($gate.Reason)（$($gate.Kind)）：$why" -ForegroundColor Yellow
        if ($payload.gate -and $payload.gate.authPresence) {
            Write-Host ("[gate] authPresence=" + ($payload.gate.authPresence | ConvertTo-Json -Compress))
        }
        $script:Fields['ok'] = '0'; $script:Fields['errors'] = 'observe'; $script:Fields['reason'] = $gate.Reason
        Write-Result 1
    }
    if (-not $payload.ok) {
        $script:Fields['errors'] = 'observe'
        $script:Fields['reason'] = if ($payload.reason) { [string]$payload.reason } else { 'probe-failed' }
        Write-Result 1
    }
    $script:Fields['ok'] = '1'; $script:Fields['errors'] = '0'

    # 5) 收尾
    if ($Close) {
        $c = Invoke-Captured -FilePath $devtoolsCli -Tag 'cli-close' -TimeoutSeconds 120 -Arguments @('close')
        Write-Host (">>> cli close exit=$($c.ExitCode)（只关项目窗口，不 quit IDE）")
    }
    Write-Result 0
} finally {
    Release-MpObserveMutex
}
