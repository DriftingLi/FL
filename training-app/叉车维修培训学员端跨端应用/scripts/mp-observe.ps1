#!/usr/bin/env pwsh
<#
.SYNOPSIS
    一条命令跑完小程序 B 档取证（微信开发者工具 + miniprogram-automator）。

.DESCRIPTION
    把 dev-loop「页面观测三档」B 档的六步收进**一个进程**（#3043 收尾 retro 的 P2）：
      0) 确保依赖：固定仓外目录 + pin 版本，只在缺失/版本不符时装一次（P1 的脚本化）
      1) cli.bat auto --project <dist> --auto-port <port>
      2) 等就绪：真实监听端口（--auto-port 未必生效）+ AppService ~30s 预热
      3) 还原被 auto 最小化的项目窗口（ShowWindow SW_RESTORE，不抢前台）
      4) connect -> 同进程跑 probe ->（可选）截图
      5) disconnect ->（可选）cli close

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
    ctx = @{ ws = <wsEndpoint>; screenshot = <路径或 $null> }。缺省跑内置探针
    （currentPage().path + pageStack + 当前页 data 的键名）。
    注意：tabBar 页面只能用 mp.switchTab()，用 navigateTo() 会抛 Uncaught [object Object]（实测）。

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

.PARAMETER DryRun
    只打印一行 MP_OBSERVE_PLAN {json} 后退出：不跑 npm、不启开发者工具、不连端口、不写工作树。

.EXAMPLE
    pwsh scripts/mp-observe.ps1 -Project 'D:\FL\training-app\叉车维修培训学员端跨端应用\unpackage\dist\dev\mp-weixin'

.EXAMPLE
    pwsh scripts/mp-observe.ps1 -Project <dist> -Probe .ci-verify\probe-forum.cjs -Screenshot .ci-verify\forum.png -Close

.NOTES
    退出码：0 = 取证完成；1 = 取证失败（probe/connect/截图，看着的那一页不是要的那页）；
            2 = 环境不可用（找不到 cli.bat / node / npm、装不上依赖、端口不通）。
    读数唯一口径：结果行 MP_OBSERVE_RESULT；payload 走 MP_OBSERVE_PAYLOAD（一行 JSON）。
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)][string]$Project,
    [string]$Probe,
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
    install = '-'; probe = '-'; shot = '-'; secs = '0'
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

# ---------- -DryRun：只打计划，不碰外部命令 ----------
function Write-Plan {
    $plan = [ordered]@{
        schema = 'mp-observe/1'
        project = $Project
        probe = if ($Probe) { $Probe } else { '(builtin)' }
        port = $Port
        waitReady = $WaitReady
        readyTimeout = $ReadyTimeout
        screenshot = if ($Screenshot) { $Screenshot } else { '-' }
        close = [bool]$Close
        cli = if ($CliPath) { $CliPath } else { '(auto)' }
        automator = [ordered]@{ dir = $AutomatorDir; module = $ModuleDir; version = $AutomatorVersion }
        runner = $Runner
        mutex = $script:MpObserveMutexName
        steps = @('acquire-mutex', 'ensure-automator', 'cli-auto', 'wait-port', 'wait-ready', 'restore-window', 'connect+probe', 'screenshot', 'disconnect', 'close', 'release-mutex')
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
function Test-PortOpen([int]$P, [int]$TimeoutMs = 1200) {
    $client = $null
    try {
        $client = [System.Net.Sockets.TcpClient]::new()
        $task = $client.ConnectAsync('127.0.0.1', $P)
        if (-not $task.Wait($TimeoutMs)) { return $false }
        return $client.Connected
    } catch { return $false } finally { if ($client) { try { $client.Dispose() } catch { } } }
}
# 陷阱 10：--auto-port 未必生效 ⇒ 端口以「启动前后 开发者工具进程新监听的那一个」为准。
# 4A：优先只认 cli auto 之后“新出现”的 devtools 监听端口。
# 已存在的 Want 端口不再盲信：并发面由命名互斥量消除（拿不到 mutex 根本走不到这里），
# 所以「上一次会话没 -Close 留下来的端口」可以顺序复用，但要打标记 —— 复用后由
# Assert-PageBelongsToProject 用 runner 报的页面路径复核「连的确实是本产物的项目」。
function Resolve-AutomationPort {
    param([hashtable]$Before, [int]$Want, [int]$TimeoutSeconds = 90)
    $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
    $wantWasOpen = $Before.ContainsKey($Want)
    while ((Get-Date) -lt $deadline) {
        $now = Get-ListenMap
        $pids = Get-DevtoolsPids
        $fresh = @()
        foreach ($kv in $now.GetEnumerator()) {
            if ($Before.ContainsKey($kv.Key)) { continue }
            if ($pids -contains $kv.Value) { $fresh += $kv.Key }
        }
        $fresh = @($fresh | Sort-Object)
        foreach ($p in $fresh) { if (Test-PortOpen $p) { return [int]$p } }
        Start-Sleep -Seconds 2
    }
    if ($wantWasOpen -and (Test-PortOpen $Want)) {
        $now = Get-ListenMap
        $owner = if ($now.ContainsKey($Want)) { [int]$now[$Want] } else { -1 }
        $devtoolsPids = Get-DevtoolsPids
        if ($devtoolsPids -contains $owner) {
            $script:PortReused = $true
            return $Want
        }
    }
    return $null
}

# ---------- 窗口：只还原被最小化的，不抢前台（陷阱 9） ----------
function Restore-DevtoolsWindows {
    $pids = Get-DevtoolsPids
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
if ($Probe) {
    if (-not (Test-Path -LiteralPath $Probe -PathType Leaf)) { Stop-Env 'probe-missing' "probe 文件不存在：$Probe" }
    $Probe = (Resolve-Path -LiteralPath $Probe).Path
    $script:Fields['probe'] = Split-Path $Probe -Leaf
} else {
    $script:Fields['probe'] = '(builtin)'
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

if (-not (Acquire-MpObserveMutex)) {
    Stop-Env 'automation-busy' "微信开发者工具自动化会话忙（mutex=$script:MpObserveMutexName）；另一个 mp-observe 正在占用 9420/自动化端口，请等待其结束后重试"
}

try {
    Ensure-Automator
    $script:Fields['automator'] = Get-AutomatorVersion -Dir $AutomatorDir

    # 1) cli auto
    $listenBefore = Get-ListenMap
    $auto = Invoke-Captured -FilePath $devtoolsCli -Tag 'cli-auto' -TimeoutSeconds 120 -Arguments @(
        'auto', '--project', $Project, '--auto-port', "$Port"
    )
    Write-Host $auto.Output
    if ($auto.TimedOut) { Stop-Env 'cli-auto-timeout' 'cli.bat auto 120 s 未返回' }

    # 2) 真实端口 + 就绪
    $actualPort = Resolve-AutomationPort -Before $listenBefore -Want $Port -TimeoutSeconds 90
    if (-not $actualPort) { Stop-Env 'no-automation-port' "90 s 内没等到自动化端口（期望 $Port；用 netstat -ano | findstr :<port> 看真实监听）" }
    if ($script:PortReused) {
        Write-Host ">>> 端口 $actualPort 在 cli auto 前已监听：顺序复用（互斥量在手，无并发会话）；连上后用页面路径复核归属"
    } elseif ($actualPort -ne $Port) {
        Write-Host ">>> --auto-port 未生效：真实端口 $actualPort（期望 $Port）"
    }
    $script:Fields['port'] = [string]$actualPort
    if ($WaitReady -gt 0) {
        Write-Host ">>> 等开发者工具拉起（$WaitReady s）；页面是否真就绪交给 runner 轮询（上限 $ReadyTimeout s）"
        Start-Sleep -Seconds $WaitReady
    }

    # 3) 还原被最小化的项目窗口
    $restored = Restore-DevtoolsWindows
    Write-Host ">>> 还原最小化窗口：$restored 个（ShowWindow SW_RESTORE；不抢前台）"

    # 4) connect + 同进程 probe + 截图
    $runnerArgs = @($Runner, '--module', $ModuleDir, '--ws', "ws://127.0.0.1:$actualPort", '--retries', "$ConnectRetries", '--connect-timeout', "$ConnectTimeoutSeconds", '--ready-timeout', "$ReadyTimeout")
    if ($Probe) { $runnerArgs += @('--probe', $Probe) }
    if ($Screenshot) { $runnerArgs += @('--screenshot', $Screenshot) }
    $run = Invoke-Captured -FilePath (Get-Command node -CommandType Application).Source -Tag 'observe' -TimeoutSeconds ($ConnectRetries * ($ConnectTimeoutSeconds + 10) + $ReadyTimeout + 120) -Arguments $runnerArgs

    $payloadLine = $null
    foreach ($ln in ($run.Output -split '\r?\n')) {
        if ($ln -like 'MP_OBSERVE_PAYLOAD *') { $payloadLine = $ln; continue }
        if ($ln.Trim()) { Write-Host $ln }
    }
    if ($payloadLine) { Write-Host $payloadLine }
    if ($Screenshot) { $script:Fields['shot'] = $Screenshot }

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
    if (-not $payload.ok) {
        $script:Fields['errors'] = 'observe'
        $script:Fields['reason'] = if ($payload.reason) { [string]$payload.reason } else { 'probe-failed' }
        Write-Result 1
    }
    if ($payload.page) { $script:Fields['page'] = [string]$payload.page }
    if ($script:PortReused) { Assert-PageBelongsToProject -Page $payload.page -Project $Project }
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
