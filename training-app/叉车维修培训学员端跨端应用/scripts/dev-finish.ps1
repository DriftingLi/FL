<#
.SYNOPSIS
    一键完成：编译 → 部署 → 截图 → 对比 → 生成证据。

.DESCRIPTION
    按改动复杂度自动判定级别（🟢快速 / 🟡标准 / 🔴完整），执行对应流程：

      🟢 快速（默认 **Q-A 静态守护**）：契约测试已跑；**秒级**、不取锁、不占设备、**未做编译诊断**
      🟢 快速 `-Compile`（**Q-B 编译诊断**）：追加 `hx-run -CompileOnly`；**热缓存 257 秒**，
         **冷 / 上次被打断后 826–901+ 秒**（2026-09-14 两次实测，48 页工程）
         —— **勿再引用旧口径「约 3 分钟起 / 冷 >15 分钟」**，两者都已被实测推翻
      🟡 标准：④c 编译门 + 真运行到设备 + 只截改动页 + 简要证据
      🔴 完整：④c 编译门 + 真运行到设备 + 只截改动页 + 完整证据

    **收口提示（ADR-0016 ①b，2026-09-16）**：摘要前会打「本批触及能力面：是 / 否」+ 原生能力调用点扫描。
    口径真源是 `lib/capability-surface.ps1` 的**路径白名单**（指纹 / 运行时权限弹窗 / 真机上传 / 厂商 ROM 交互）；
    **只做提示、不判红** —— 不进 `pr-evidence` 的判红路径、不影响本脚本退出码。
    命中 ⇒ ①b 必做且由**人**给出原文；未命中 ⇒ 提示行不新增任何必做项（普通运行时面改动不会被这行字加要求）。

    **Q-2 修正（2026-09-14）**：原本让 🟢 默认跑 `hx-run -CompileOnly` 当「快速」，但**实测推翻了前提** ——
    冷 / 失效缓存下 compile-only **>901 秒**，**比真运行（4–5 分钟）还慢**。故 🟢 默认降级为 **Q-A 静态守护**
    （秒级、不取锁、不占设备），编译诊断改为**显式 `-Compile`**。要看真机效果请用 🟡，或用 HBuilderX GUI 热刷新（秒级）。
    **Q-A 必须明说「未做编译诊断」** —— 静默跳过正是最早那版「什么都没做却报成功」的假绿。

    **A-3 临界区**：HBuilderX 是**单实例串行资源**，而本脚本有**三个**步骤需要它（编译 / 部署 / 截图），
    且后两步**共享设备状态**。若各步各拿一次锁，别的会话可能在「部署到目标页」与「截图」之间插进来
    launch 到别的页 ⇒ **截到别人的页面**。故改为**一个临界区覆盖步骤 4–6**。
    **Q-A 根本不进临界区**（它不使用主程序）—— 否则别的会话持锁时，秒级路径会白等到超时。

    **锁交接**：`hx-busy.ps1` 的锁**按 PID 判定且不可重入** ⇒ 父进程持锁后再调子脚本（子进程 PID 不同）
    会**自死锁**。故持锁后调 `Set-HxLockOwnerEnv` 写 `$env:HX_LOCK_OWNER`；子脚本的**取锁函数**
    认到「同一持有者」就复用、不再加锁。失败/超时路径经 `finally` 释放锁并清理 env。

    **并发会话会排队**（不是冲突）：等待上限 `-HxWaitSeconds`（默认 1800 秒，因临界区较长），
    超时 ⇒ `exit 2`（环境不可用），**绝不抢占、绝不 kill 主程序**。真机步骤请**集中到一个会话**执行。

.EXAMPLE
    npm run dev:finish
    npm run dev:finish -- -Level standard -Device 192.168.10.51:39181
    npm run dev:finish -- -DryRun
    npm run test:unit:gate                 # ③ 门两腿（test:unit + test:behavior）：每腿 日志 + （红跑）摘要 + 机检行
    pwsh scripts/dev-finish.ps1 -UnitGate -PostToIssue 1546   # 同上，并打印可粘贴的证据块（A1 #2100：不贴评论）
    npm run test:unit:changed              # 本地收口行为腿的**受影响子集**（#2034 / ADR-0046 步骤 3）：现算、现打印原因行
#>
[CmdletBinding()]
param(
    [string]$Device,
    [ValidateSet('quick', 'standard', 'full', '')]
    [string]$Level = '',
    [switch]$DryRun,
    # ---- 全量单测门落盘模式（#1546，2026-10-05；#1702 拆腿）----
    # 只跑「全量单测门」这一件事：**两腿先后各跑一次**（接线腿 `test:unit` → 行为腿 `test:behavior`），
    # 每腿完整输出恒定落盘、红跑各产一份 ≤2KB 人读摘要、各打一行机检行（`TEST_UNIT_RESULT` /
    # `TEST_BEHAVIOR_RESULT`），最后**先红者胜**合成一个退出码退出。行为腿无论第一腿红绿都要跑
    # （停在第一腿会把「没跑」读成「这一半没问题」）。
    # 不进下面的九步管线、不取 HBuilderX 锁、不碰设备。
    # 存在的理由：#1526 只把「单元测试（契约子集）」那一步的失败详情留住了；全量那一条至今没有落盘
    # 脚本，跑完只剩 exit code ⇒ 「刚才哪个红了」只能重跑几分钟（票 #1546 打的就是 C1 那一档）。
    [switch]$UnitGate,
    # ---- ③ 门本地快路径（#1654，2026-10-12）----
    # 与 -UnitGate 同构的落盘模式，但跑的是 `test:unit:local`（**并行**语义，jest.config.unit.js
    # 不带 `-i`）：本机多核上的日常反馈环，结果行用独立 token `TEST_UNIT_LOCAL_RESULT` 打头，
    # 与全量门的 `TEST_UNIT_RESULT` 机检可判读地区分。CI 与 ③ 门全量的 `-i` 串行语义一字不动（#1410
    # 裁定：`-i` 挡的是并行下 loadUts 同步转译的 5s 默认超时抖动，本开关不动它、也不新增红面）。
    # 不进九步管线、不取 HBuilderX 锁、不碰设备；位置在 -UnitGate **之前** ⇒
    # `-UnitGate -UnitLocal` 同时给时本地快路径优先（它本来就是给「不想等全量」的时刻用的）。
    [switch]$UnitLocal,
    # ---- 本地收口「改动子集」（#2034，ADR-0046 步骤 3）----
    # 与 -UnitGate 同构的落盘模式，只改一件事：**行为腿跑受影响子集**（接线腿仍全量）。
    # 子集由 `scripts/behavior-suite-deps.mjs --changed-json` 现算（每跑现测，不缓存成文件）；
    # 四条兜底边（门脚本 / 套件集合 / 页面集合 / b′ 名单）由工具判定，本脚本只接线不重写判据。
    # 机检行用独立首 token（`TEST_*_CHANGED_RESULT` + `mode=changed`）：它不是 ③ 门全量，
    # 少跑过套件的绿**不能**被读成门绿 ⇒ 不产证据块、不进 CI。
    # 位置在 -UnitLocal 之前 ⇒ `-UnitGate -Changed` 同时给时本模式优先（与 -UnitLocal 的取舍同形）。
    [switch]$Changed,
    # 与 ②④ 两条门脚本同名同义：把本次结果**打印成可粘贴的证据块**（0 = 不打印）。
    # A1（#2100）起不再投递任何评论；号码（票号/PR 号）只剩两处用途：①归档目录键 ②无 PR 时的批次标识。
    # `-PostToIssue` 是正式名；`-PostToPr` 保留为**别名**（同值，一个版本后退役），旧调用点一字不改。
    [int]$PostToIssue = 0,
    [int]$PostToPr = 0,
    [switch]$Distribute,
    [switch]$UpdateBaseline,
    # ---- Q17（2026-09-18，#1139）：步骤 7 的像素判据参数 ----
    # 截图噪声（字体栅格化 / 抗锯齿 / 状态栏读数）是**必然**的 ⇒ 无阈值等于每页恒红。
    # 0..1 之外没有意义 ⇒ 参数级拒绝（不静默钳位）。
    [ValidateRange(0.0, 1.0)]
    [double]$PixelThreshold = 0.005,
    # 忽略顶部/底部行数：真机建议取状态栏高度（时钟 / 网速读数是实时变化的）。
    [ValidateRange(0, 10000)]
    [int]$IgnoreTopRows = 0,
    [ValidateRange(0, 10000)]
    [int]$IgnoreBottomRows = 0,
    # Q-2 修正（2026-09-14 用户裁定）：🟢 quick **默认只做静态守护（Q-A）**，秒级、不占设备、不取锁。
    # 需要编译期诊断时显式加本开关 ⇒ Q-B（hx-run -CompileOnly；冷/失效缓存下实测 >901 秒，成本写实）。
    [switch]$Compile,
    [int]$MaxScreenshotPages = 5,
    [int]$HxWaitSeconds = 1800,
    # 透传给 hx-run 的超时（编译段 / 部署轮询）。2026-09-14 实测本项目冷缓存下
    # 编译可超 900 秒 ⇒ 默认取 1800，避免把「慢」误判成「环境不可用」。
    [int]$HxRunTimeoutSeconds = 1800,
    # ---- ③ 行为腿看门狗（#1994）----
    # 行为腿改成**逐套件驱动**（每次 jest 只跑一个套件）：只有这样，某个套件真卡住时才能只终止它、
    # 继续下一套件，并让 `-BehaviorResumeFrom` 有「第 i 个」这个稳定起点。
    # 套件级 stall 阈值 = 该套件**上次输出**之后允许的静默秒数（reporter 的心跳行 / 任何 stdout
    # 都算一次心跳）。默认 900 s 是保守值：2026-10-18 实测最长单套件 ≈ 480 s
    # （当时最长单套件 utils/mpWeixinGateResultLineBehavior.test.js ≈ 8 分钟，已随 #2326 删除）
    # ⇒ 900 s 对现存最慢套件（mpWeixinBuildFingerprint ≈ 31 s）已是过宽余量，暂不收紧：收紧阈值
    # 会把「慢」误判成「卡死」，而本参数存在的意义恰恰是区分这两者。
    # 参数化是为了让假套件在秒级验证（阈值 2–3 s），而不是把真门调紧。
    [ValidateRange(1, 86400)]
    [int]$BehaviorStallSeconds = 900,
    # 腿级总超时（秒）：整条行为腿从第一个套件起超过它 ⇒ 停止并写 `stalled=<suite>` 机检行，
    # 退出码沿用门语义（非绿）。0 = 关闭腿级上限（只保留套件级看门狗）。默认 5400 s 同样取保守值
    # （行为腿 2026-10-18 实测 ≈ 1140 s；留足 CI 机器抖动与冷缓存的余量）。
    [ValidateRange(0, 86400)]
    [int]$BehaviorTotalTimeoutSeconds = 5400,
    # 断点续跑：从第 i 个套件开始（1 起），不重跑 1..i-1。0 = 从头跑。
    # 序号口径 = `jest --listTests`（与 jest 自己的串行执行序同源）里的位置；机检行写 `resumedFrom=`。
    [ValidateRange(0, 100000)]
    [int]$BehaviorResumeFrom = 0,
    # 测试/排障用的执行器覆盖：默认空串 ⇒ `npm run test:behavior --`（package.json 里那一条，
    # 不在脚本里抄第二份 jest 参数）。假 jest 用 `node <fake>` 走同一条协议（--listTests /
    # --runTestsByPath <path>）。正常门调用点不传它。
    [string]$BehaviorRunner = ''
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

# #1770：验收证据主键从 PR 号改成 commit sha。`-PostToIssue` 是正式名（票号），`-PostToPr` 是**别名**
# （同值，一个版本后退役）—— 归一成一枚后，下文一律沿用旧字形 `$PostToPr`，不制造第二份来源。
if ($PostToIssue -gt 0) { $PostToPr = $PostToIssue }

# 子进程输出解码用 UTF-8（本仓先例：frontier-run.ps1 / wt-bootstrap.ps1 / mp-weixin-check.ps1）。
# 本机 `[Console]::OutputEncoding` 默认是 **gb2312** ⇒ `& npx jest` 的 stdout 在**进入内存那一刻**
# 就被按 GBK 解码：中文用例名与 `●` 标记变成乱码（#1526 实测：同一行原始字节 E2 97 8F 被解成
# 「鈻犫暈」形态）。若不在这里修，失败摘要会把「看不见红」换成「看得见但读不懂」——比不写更坏。
# 非控制台环境（CI、被重定向）设置可能抛 ⇒ try/catch 吞掉，行为退回改前。
# #2254：吞掉之后**必须留下人读的一行**（`CONSOLE_CODEPAGE <值> fallback`）—— 钉码页失败是
# 静默降级，不打印就等于「以为钉上了、其实按 cp936 解码」。只 warn 不判红（退出码与机检行
# `TEST_*_RESULT` 字段一概不动），两类失败各发一次：抛错走 catch，设置成功但读回不是 65001 走 readback。
try {
    [Console]::OutputEncoding = [System.Text.Encoding]::UTF8
    $consoleCodePage = if ($null -ne [Console]::OutputEncoding) { [Console]::OutputEncoding.CodePage } else { -1 }
    if ($consoleCodePage -ne 65001) {
        Write-Host "  ⚠️ CONSOLE_CODEPAGE $consoleCodePage fallback 子进程中文输出可能乱码（UTF-8 设置后读回未生效，判定与机检行不受影响）" -ForegroundColor DarkYellow
    }
} catch {
    $consoleCodePage = if ($null -ne [Console]::OutputEncoding) { [Console]::OutputEncoding.CodePage } else { -1 }
    Write-Host "  ⚠️ CONSOLE_CODEPAGE $consoleCodePage fallback 子进程中文输出可能乱码（UTF-8 设置抛错，判定与机检行不受影响）" -ForegroundColor DarkYellow
}

$ProjectDir = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$started = Get-Date

# ============================================================
# 同一工作树单跑闸（P0：同一工作树并发日志覆盖）
#   日志路径固定（.ci-verify/test-unit.log 等）⇒ 同树两个 dev-finish 同时跑，
#   后写者会覆盖先写者的日志与失败摘要，读数行引用的原文就变成别人的。
#   每工作树一把命名互斥体（名字按 $ProjectDir 哈希），不等待：被另一个活跑占着直接 exit 2。
#   进程结束/被杀 ⇒ 由系统释放（abandoned 可接），不会留死锁；不同工作树名字不同，互不影响。
# ============================================================
$runLockSha = [System.Security.Cryptography.SHA1]::Create().ComputeHash([System.Text.Encoding]::UTF8.GetBytes($ProjectDir.ToLowerInvariant()))
$runLockName = 'Local\hx-devfinish-' + (([BitConverter]::ToString($runLockSha) -replace '-', '').Substring(0, 24))
$script:RunLock = New-Object System.Threading.Mutex($false, $runLockName)
$runLockOwned = $false
try { $runLockOwned = $script:RunLock.WaitOne(0) }
catch [System.Threading.AbandonedMutexException] { $runLockOwned = $true }
if (-not $runLockOwned) {
    Write-Host '[error] 同一工作树已有另一个 dev-finish 正在运行：日志路径固定（.ci-verify/*.log），并发会互相覆盖 ⇒ 本跑不启动（exit 2）。' -ForegroundColor Red
    Write-Host '        等它结束再跑；要在两个任务间并发，用工作树隔离。' -ForegroundColor Red
    exit 2
}

# ============================================================
# 辅助
# ============================================================
function Write-Step {
    param([int]$Num, [int]$Total, [string]$Label)
    Write-Host ""
    Write-Host "[$Num/$Total] $Label" -ForegroundColor Cyan
}

function Write-Result {
    param([bool]$Ok, [string]$Msg)
    if ($Ok) { Write-Host "  ✅ $Msg" -ForegroundColor Green }
    else { Write-Host "  ❌ $Msg" -ForegroundColor Red }
}

function Test-HeadDriftedSince {
    <# P0：验收开始和结束 SHA 不一致 ⇒ 读数行绑定的不是结束时的树，不能当完成证据。
       返回 $true = HEAD 已变 / 无法确认未变（调用方判未过）。
       2026-12-15：开始或结束任一侧取不到 SHA ⇒ 无法证明读数绑定到同一棵树 ⇒ 判红（原先是不判红，空 SHA 会让 P0 静默失效）。 #>
    param([string]$ProjectDir, [string]$HeadSha)
    $now = Get-HeadSha -ProjectDir $ProjectDir
    if (-not $now -or -not $HeadSha) {
        Write-Host ''
        Write-Host "  ❌ 取不到 HEAD（开始 '$HeadSha' → 现在 '$now'）：无法证明读数行绑定到同一棵树，按未过处理。" -ForegroundColor Red
        return $true
    }
    if ($now -ne $HeadSha) {
        Write-Host ''
        Write-Host "  ❌ HEAD 在验收期间变了（开始 $($HeadSha.Substring(0, 7)) → 现在 $($now.Substring(0, 7))）：这次读数行不能绑定到结束时的树。" -ForegroundColor Red
        return $true
    }
    return $false
}

<#
.SYNOPSIS
    把已经跑完的 jest 失败输出裁剪成 ≤$MaxBytes 字节的**人读**摘要并落盘（#1526，2026-10-04）。

.DESCRIPTION
    存在理由：单元测试这一步失败时，脚本只打一行「单元测试失败（exit code 1）」就 `exit 1`，
    而那一份完整输出**只活在内存里、随进程蒸发** ⇒ 想知道「哪一条红、为什么红」只能**重跑**
    jest（#1472 先例：为看失败原因重跑六遍，合计 2,140.466 秒）。本函数把那一份已经拿到的输出
    留下四件东西：**失败套件**、**失败用例名 + 其后的判据行**（为什么红）、**套件级说明**
    （`● Console` 日志与 `● Test suite failed to run` —— 它们不是失败用例）、**`Tests:` / `Time:` 汇总行**。

    四条硬口径：
      · **绿跑不落盘** —— `$ExitCode -eq 0` 直接返回 `$null`，不碰文件系统。一份「看起来像证据」
        的绿跑镜像文件正是本仓防的形态（永绿 / 假绿）。
      · **人读出口，不作门禁输入** —— 调用方的判定仍然只看 exit code；本文件不进任何判红路径。
      · **≤2KB 是承诺不是目标** —— 超预算就按「套件级说明 → 失败用例 → 失败套件」整条丢弃并
        **明说各丢了几条**（汇总段不丢）；连表头都装不下时按字符整体硬裁剪。绝不静默截半条多字节序列。
      · **对重复块幂等** —— 同一条 `FAIL` 行 / 同一个用例块在一次单元测试的输出里可能出现两遍
        （本机实测：`.scratch/1526/full-raw.txt` 第 15 与 189 行是同一条 FAIL 行，`● ` 块各两次，
        而 `Tests:` 只有一遍）。不去重就会写「共 2 个失败套件」，与同份输出里的 `Tests: 2 failed`
        自相矛盾 —— 摘要自己打自己脸，比不落盘更坏。

    纯函数边界：唯一副作用是写 `$Path` 那一个文件（父目录按需创建）；不读仓内源码、不取锁、不碰设备
    ⇒ 可被 `utils/devFinishContract.test.js` 用 AST 抽函数定义后**真执行**断言产物（先例
    `scripts/lib/process-capture.ps1` + `utils/hxLaunchDetachBehavior.test.js`）。
#>
function New-TestFailureSummary {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory = $true)][AllowNull()][AllowEmptyString()][string]$Output,
        [Parameter(Mandatory = $true)][string]$Path,
        [int]$ExitCode = 1,
        [int]$MaxBytes = 2048,
        [int]$MaxEntries = 30,
        [int]$DetailLines = 2,
        # #1996：脏树关联（只作可见性，不作判据）。由**调用点**喂 git status --porcelain 的原始行，
        # 函数本体不跑 git（与 HeadSha / WorktreeState 同一条边界，#1556）；$ProjectDir 只用于
        # 「守护源码点名了某个 dirty 文件」这条命中规则，取不到就只留 token 规则。
        [string[]]$DirtyFiles = @(),
        [string]$ProjectDir = ''
    )
    if ($ExitCode -eq 0) { return $null }

    $utf8 = [System.Text.Encoding]::UTF8
    $lines = @($Output -split "\r?\n")

    # jest 的四行汇总（`Test Suites:` / `Tests:` / `Snapshots:` / `Time:`）—— 总量面
    $summary = @($lines | Where-Object { $_ -match '^\s*(?:Test Suites?|Tests|Snapshots|Time):\s' })

    # 失败套件行：`FAIL utils/x.test.js (7.421 s)`。**必须整行去重** ——
    # 本机实测（`.scratch/1526/full-raw.txt`，sha256=825BFA0A…4940，244 行；该探针产物不入仓，
    # 全文随 PR #1526 附上）：多套件的一次「单元测试」里，
    # 同一个失败套件的**整块详情出现两遍**（同一条 `FAIL` 行在第 15 行和第 189 行，`● ` 用例块各两次），
    # 而 `Tests:` 汇总行只有一遍 ⇒ 不去重就会写「共 2 个失败套件 / 5 条失败用例」，与同份输出里的
    # `Tests: 2 failed` 自相矛盾 —— 本票要消灭的是「失败原因不可得」，不是把它换成「读得出但读错」。
    # 计数一律给**去重后**的唯一数（`suiteCount`），被并掉的行数另报（`dupSuites`），不静默吞掉。
    # ⚠️ 本函数的注释里**别写**「Step + 步骤号」那种字面量（要指代就写步骤名「单元测试」）：
    #    守护 F2 判的是「本文件里每个步骤串的首次出现位置单调递增」，函数文档里多写一次步骤三
    #    就会让 F2 报红（2026-10-04 实测踩过），而那红报的是「步骤顺序错了」——一个根本没发生的改动。
    $seenSuite = [System.Collections.Generic.HashSet[string]]::new()
    $suites = [System.Collections.Generic.List[string]]::new()
    $dupSuites = 0
    foreach ($l in @($lines | Where-Object { $_ -match '(?:^|\s)FAIL\s+\S+\.test\.' })) {
        $k = "$($l)".Trim()
        if ($seenSuite.Add($k)) { $null = $suites.Add($k) } else { $dupSuites++ }
    }

    # 失败用例条目：`● 套件 › 用例名`（默认 reporter）/ `✕ 用例名`（verbose）+ 其后判据行。
    # ⚠️ 字形一律用 \uXXXX 转义写：源码里放裸字形会被编辑工具/编码链吃掉（本仓实测踩过）。
    # ⚠️ `● Console` 与 `● Test suite failed to run` **不是失败用例**：前者是套件打印的日志
    #    （实测那份输出里它挂在 `PASS utils/concurrent401RefreshBehavior.test.js` 之后 —— 通过的套件也会有），
    #    后者是整个套件没跑起来。把它们计入「失败用例 N 条」就与 `Tests:` 行对不上 ⇒ 单列一段。
    $caseRe = '^\s*[\u25CF\u2715\u2716\u2717\u2718]\s*(\S.*)$'
    $cases = [System.Collections.Generic.List[object]]::new()
    $notes = [System.Collections.Generic.List[object]]::new()
    $seenEntry = [System.Collections.Generic.HashSet[string]]::new()
    $dupEntries = 0
    for ($i = 0; $i -lt $lines.Count; $i++) {
        if ($lines[$i] -notmatch $caseRe) { continue }
        $name = "$($matches[1])".Trim()
        if ([string]::IsNullOrWhiteSpace($name)) { continue }
        $isNote = ($name -eq 'Console') -or ($name -match '^Test suite failed to run')
        $entry = [System.Collections.Generic.List[string]]::new()
        $entry.Add("  - $name")
        # 判据行：紧随其后的非空行（`Expected` / `Received` / 断言消息 / `at … .test.js:行:列` 栈在这层）。
        # ⚠️ **空行要跳过而不是中止**：jest 的失败块内部就有空行分隔（`● 用例名` / 空行 / `Expected: 31`），
        #    拿空行当终止符会让每条只剩用例名 ⇒「为什么红」整层丢失（本机实测踩过这一形）。
        #    中止条件只有三个：下一条用例名、套件行（FAIL/PASS）、jest 汇总行 —— 后者是**最后一坨**，
        #    不吃掉它才会既进「汇总」段、又被末条用例当判据重复一遍。
        $taken = 0
        for ($j = $i + 1; $j -lt $lines.Count -and $taken -lt $DetailLines; $j++) {
            if ($lines[$j] -match $caseRe) { break }
            if ($lines[$j] -match '^\s*(?:Test Suites?|Tests|Snapshots|Time):\s') { break }
            if ($lines[$j] -match '(?:^|\s)(?:FAIL|PASS)\s+\S+\.test\.') { break }
            $d = "$($lines[$j])".Trim()
            if ($d.Length -eq 0) { continue }
            if ($d.Length -gt 180) { $d = $d.Substring(0, 180) + '...' }
            $entry.Add("      $d")
            $taken++
        }
        $rendered = ($entry -join "`r`n")
        # 去重键带上「是不是套件级」⇒ 同名条目不会互相顶掉
        if (-not $seenEntry.Add($(if ($isNote) { "n|$rendered" } else { "c|$rendered" }))) { $dupEntries++; continue }
        if ($isNote) { $null = $notes.Add($rendered) } else { $null = $cases.Add($rendered) }
    }

    # 缺字段要**说出来**，而且要**写进文件**：调用点的 `Write-Host` 一闪而过，而这份摘要正是给
    # 「事后打开看」用的 —— 只在返回对象里带 Missing、文件却是一份干净的表头，就是本票要消灭的
    # 「看不见红」换了个位置（输出形态一变、摘要静默变空 = 新的假绿出口）。
    $missing = [System.Collections.Generic.List[string]]::new()
    if (@($summary | Where-Object { $_ -match '^\s*Tests:' }).Count -eq 0) { $missing.Add('Tests 汇总行') }
    if (@($summary | Where-Object { $_ -match '^\s*Time:' }).Count -eq 0) { $missing.Add('Time 汇总行') }
    # 「抓到东西」包含**套件级说明**：实测有 `● Test suite failed to run`（整个套件没跑起来）这种
    # 只有说明、没有用例条目的形态 —— 那时原因拿到了，不该报「什么都没抓到」。
    if ($suites.Count -eq 0 -and $cases.Count -eq 0 -and $notes.Count -eq 0) { $missing.Add('失败套件 / 失败用例名') }

    # ---- 脏树关联（#1996）：只作可见性，不作判据 ----
    # 存在理由：脏树（未提交的 AGENTS.md 一行改动）能让 agentsLayeringContract 判红，而摘要只写
    # 「1 个套件失败」⇒ 读者要自己考古才排除「代码回归」。这里给出**启发式**关联，措辞固定
    # 「可能相关，不作判据」：判红仍只看 exit code（#1546：摘要只作可见性），关联错/漏都不改结论。
    #
    # 两条命中规则：
    #   ① 套件名 token ↔ dirty 路径 / 文件名 token（camelCase 与 kebab 都拆开，大小写无关）；
    #   ② 守护源码里逐字点名了该 dirty 文件（文件名或相对路径）——「读真实文件的守护」这一族
    #      套件名往往与文件名不共享 token（如 agentsLayeringContract ↔ AGENTS.md），故补这条。
    # dirty 行来自调用点的 `git status --porcelain`（本函数不跑 git，与 HeadSha / WorktreeState 同一边界）。
    # 只列前 $assocMaxHits 个命中、每个套件最多 $assocPerSuite 个文件 ⇒ 关联段自身不会撑爆 2 KB。
    $assocMaxHits = 8
    $assocPerSuite = 5
    $dirtyEntries = [System.Collections.Generic.List[object]]::new()
    $assocLines = [System.Collections.Generic.List[string]]::new()
    if (@($DirtyFiles).Count -gt 0) {
        $stopTokens = @('test', 'tests', 'spec', 'contract', 'behavior', 'behaviour', 'utils', 'util',
            'index', 'jest', 'config', 'script', 'scripts', 'gate', 'result', 'suite', 'case', 'cases',
            'file', 'files', 'main', 'src', 'lib', 'docs', 'md', 'js', 'ts', 'mjs', 'cjs', 'json', 'ps1')
        $tokenize = {
            param([string]$Text)
            if ([string]::IsNullOrWhiteSpace($Text)) { return @() }
            $s = "$Text"
            # ⚠️ 必须用 `-creplace`（区分大小写）：`-replace` 默认忽略大小写，`[A-Z]` 会连小写一起匹配，
            #    于是 "agentsLayeringContract" 被拆成 a/ge/nt/… 而不是 agents/Layering/Contract（本票实测踩过）。
            $s = $s -creplace '([a-z0-9])([A-Z])', '$1 $2'
            $s = $s -creplace '([A-Z]+)([A-Z][a-z])', '$1 $2'
            $out = [System.Collections.Generic.List[string]]::new()
            foreach ($t in [regex]::Split($s.ToLowerInvariant(), '[^a-z0-9]+')) {
                if ($t.Length -ge 3 -and $stopTokens -notcontains $t) { $out.Add($t) }
            }
            return $out.ToArray()
        }
        foreach ($raw in @($DirtyFiles)) {
            if ([string]::IsNullOrWhiteSpace($raw)) { continue }
            $dline = "$raw".TrimEnd()
            if ($dline.Length -lt 4) { continue }
            $dstatus = $dline.Substring(0, 2).Trim()
            $drel = $dline.Substring(3).Trim()
            if ($drel -match '^(.+) -> (.+)$') { $drel = $matches[2].Trim() }
            if ($drel.Length -ge 2 -and $drel.StartsWith('"') -and $drel.EndsWith('"')) {
                $drel = $drel.Substring(1, $drel.Length - 2)
                $drel = $drel -replace '\\"', '"' -replace '\\\\', '\'
            }
            if (-not $drel) { continue }
            $dleaf = Split-Path -Leaf $drel
            $dstem = [System.IO.Path]::GetFileNameWithoutExtension($dleaf)
            $dtokens = @(@(& $tokenize $drel) + @(& $tokenize $dstem) | Sort-Object -Unique)
            $dirtyEntries.Add([pscustomobject]@{ Status = $dstatus; Rel = $drel; Leaf = $dleaf; Tokens = $dtokens })
        }

        if ($dirtyEntries.Count -gt 0) {
            $suiteRels = [System.Collections.Generic.List[string]]::new()
            $seenSuiteRel = [System.Collections.Generic.HashSet[string]]::new()
            foreach ($s in $suites) {
                if ("$s" -match '(?:^|\s)FAIL\s+(\S+\.test\.[A-Za-z0-9]+)') {
                    $srel = $matches[1]
                    if ($seenSuiteRel.Add($srel)) { $null = $suiteRels.Add($srel) }
                }
            }
            $assocHits = [ordered]@{}
            $matchedRels = [System.Collections.Generic.HashSet[string]]::new()
            foreach ($srel in $suiteRels) {
                $sleaf = Split-Path -Leaf $srel
                $sstem = $sleaf -replace '\.test\.[^.]+$', ''
                $stokens = @(& $tokenize $sstem)
                $guardSrc = ''
                if ($ProjectDir) {
                    $guardPath = $(if ([System.IO.Path]::IsPathRooted($srel)) { $srel } else { Join-Path $ProjectDir $srel })
                    try {
                        if (Test-Path -LiteralPath $guardPath -PathType Leaf) {
                            $guardSrc = [System.IO.File]::ReadAllText($guardPath, $utf8)
                        }
                    }
                    catch { $guardSrc = '' }
                }
                $hits = [System.Collections.Generic.List[object]]::new()
                foreach ($d in $dirtyEntries) {
                    $why = ''
                    $common = @($stokens | Where-Object { $d.Tokens -contains $_ })
                    if ($common.Count -gt 0) { $why = "套件名 token 命中：$($common -join '/')" }
                    elseif ($guardSrc -and ($guardSrc.Contains($d.Leaf) -or $guardSrc.Contains($d.Rel))) {
                        $why = '守护源码点名该文件'
                    }
                    if ($why -and $hits.Count -lt $assocPerSuite) {
                        $hits.Add([pscustomobject]@{ Status = $d.Status; Rel = $d.Rel; Why = $why })
                        $null = $matchedRels.Add($d.Rel)
                    }
                }
                if ($hits.Count -gt 0) { $assocHits[$srel] = $hits }
            }

            $assocLines.Add('可能相关的未提交改动（启发式：套件名 token / 守护源码点名的文件 ↔ git status；可能相关，不作判据）：')
            if ($assocHits.Count -eq 0) {
                $assocLines.Add("  未找到与失败套件可能相关的未提交改动（可能相关，不作判据）；本次未提交改动共 $($dirtyEntries.Count) 个。")
            }
            else {
                $shownHits = 0
                $hiddenHits = 0
                foreach ($kv in $assocHits.GetEnumerator()) {
                    if ($shownHits -ge $assocMaxHits) { $hiddenHits += $kv.Value.Count; continue }
                    $assocLines.Add("  $($kv.Key)（$($kv.Value.Count) 个）：")
                    foreach ($h in $kv.Value) {
                        if ($shownHits -ge $assocMaxHits) { $hiddenHits++; continue }
                        $hitLine = "    - $(if ($h.Status) { "$($h.Status) " } else { '' })$($h.Rel)（$($h.Why)）"
                        if ($hitLine.Length -gt 180) { $hitLine = $hitLine.Substring(0, 180) + '...' }
                        $assocLines.Add($hitLine)
                        $shownHits++
                    }
                }
                if ($hiddenHits -gt 0) { $assocLines.Add("  ...另有 $hiddenHits 个关联未列出（可能相关，不作判据）。") }
            }
            $unmatched = @($dirtyEntries | Where-Object { -not $matchedRels.Contains($_.Rel) })
            if ($unmatched.Count -gt 0) {
                $preview = @($unmatched | Select-Object -First 5 | ForEach-Object { "$(if ($_.Status) { "$($_.Status) " } else { '' })$($_.Rel)" })
                $moreText = $(if ($unmatched.Count -gt 5) { " 等 $($unmatched.Count) 个" } else { '' })
                $assocLines.Add("  未匹配到失败套件的改动：$($preview -join '、')$moreText（可能相关，不作判据）")
            }
        }
    }

    $head = @()
    # #1996：有未提交改动时，**首行**先给处置提示 —— 脏树假红的修复动作是 stash / 提交后复跑，
    # 不是去改那个「红了」的代码。没有未提交改动时不写这一行（无脏可 stash，写了只是噪声）。
    if ($dirtyEntries.Count -gt 0) {
        $head += '若为脏树所致，先 git stash / 提交后复跑确认，不要当代码回归修（本次有未提交改动，见下方「可能相关」，不作判据）。'
    }
    $head += @(
        "dev-finish 单元测试失败摘要（jest exit=$ExitCode，生成于 $((Get-Date).ToString('yyyy-MM-dd HH:mm:ss'))）"
        '本文件是人读出口，不作门禁输入：判定仍以单元测试的 exit code 为准。'
        ''
    )
    if ($missing.Count -gt 0) {
        $head += "警告：本次输出里没抓到 $($missing -join '、') ⇒ jest 的输出形态可能变了，请看终端里的完整输出。"
        $head += ''
    }

    # 组装 = 表头 + 汇总行 + 失败套件 + 失败用例 + 套件级说明 (+ 丢弃说明)。
    # 顺序有两条后果，分开说，别混成一条：
    #   · **整条丢弃只丢「说明 → 用例 → 套件」** —— 汇总段不在可丢集合里，所以 97 个套件一起红
    #     （FAIL 行就 ≈4 KB）时 `Tests:` / `Time:` 仍然在文件里（守护 S6）。
    #   · **硬裁剪保头不保尾** —— 预算小到连表头都装不下时按字符砍尾部，排在前面的先保住，
    #     所以「这份摘要在说什么 + 没抓到什么」的表头与警告排在最前（守护 S5）。
    # 用**局部脚本块**而不是 `function script:` —— 后者会在脚本作用域留下第二个真源名字，
    # 且 AST 抽函数定义时不会被抽到。
    # ⚠️ 参数名不能叫 `$Note`：PowerShell **变量名大小写不敏感**，`$Note` 与闭包里的 `$notes`
    #    （套件级说明列表）是同一个名字 —— 写下去就是「表头段被丢弃说明覆盖」这种查半天的坑。
    $assemble = {
        param($SuiteList, $CaseList, $NoteList, $DropNote)
        $keptSuites = @($SuiteList)
        $keptCases = @($CaseList)
        $keptNotes = @($NoteList)
        $parts = [System.Collections.Generic.List[string]]::new()
        foreach ($h in $head) { $parts.Add($h) }
        if ($summary.Count -gt 0) {
            $parts.Add('汇总：')
            foreach ($s in $summary) { $parts.Add("  $($s.Trim())") }
            $parts.Add('')
        }
        if ($keptSuites.Count -gt 0) {
            $parts.Add("失败套件（列出 $($keptSuites.Count) / 共 $($suites.Count) 个）：")
            foreach ($s in $keptSuites) { $parts.Add("  $($s.Trim())") }
            $parts.Add('')
        }
        # 脏树关联段（#1996）：只作可见性，措辞固定「可能相关，不作判据」；没有未提交改动时整段不出现。
        if ($assocLines.Count -gt 0) {
            foreach ($a in $assocLines) { $parts.Add($a) }
            $parts.Add('')
        }
        if ($keptCases.Count -gt 0) {
            $parts.Add("失败用例（列出 $($keptCases.Count) / 共 $($cases.Count) 条）：")
            foreach ($c in $keptCases) { $parts.Add($c) }
            $parts.Add('')
        }
        if ($keptNotes.Count -gt 0) {
            $parts.Add("套件级说明（列出 $($keptNotes.Count) / 共 $($notes.Count) 条；Console 日志与「整个套件没跑起来」，不是失败用例）：")
            foreach ($n in $keptNotes) { $parts.Add($n) }
        }
        if ($DropNote) { $parts.Add($DropNote) }
        return (($parts -join "`r`n") + "`r`n")
    }

    # 先按条数封顶（返回对象里的计数仍是**去重后的总数**，不被上限骗过），再按字节裁剪
    $keepSuites = @($suites | Select-Object -First $MaxEntries)
    $keepCases = @($cases | Select-Object -First $MaxEntries)
    $keepNotes = @($notes | Select-Object -First $MaxEntries)
    # 丢最后一条（丢到空就停在这一段），三段共用一个收缩器，别再抄三份
    $shrink = { param($arr) @(if (@($arr).Count -le 1) { @() } else { $arr[0..(@($arr).Count - 2)] }) }
    $text = & $assemble $keepSuites $keepCases $keepNotes $null
    # 超预算 ⇒ 按 **套件级说明 → 失败用例 → 失败套件** 的顺序整条丢（汇总段永远不丢：它给出
    # 「总共红了几条」这一层，丢了就只剩一份看不出规模的清单），每一步都**明说**各丢了几条 ——
    # 静默截断等于换一种「看不见」。三段都丢光仍超（表头 + 汇总本身太大）⇒ 交给下面的硬裁剪。
    while ($utf8.GetByteCount($text) -gt $MaxBytes) {
        if (@($keepNotes).Count -gt 0) { $keepNotes = & $shrink $keepNotes }
        elseif (@($keepCases).Count -gt 0) { $keepCases = & $shrink $keepCases }
        elseif (@($keepSuites).Count -gt 0) { $keepSuites = & $shrink $keepSuites }
        else { break }
        $hidden = @()
        if ($notes.Count - @($keepNotes).Count -gt 0) { $hidden += "$($notes.Count - @($keepNotes).Count) 条套件级说明" }
        if ($cases.Count - @($keepCases).Count -gt 0) { $hidden += "$($cases.Count - @($keepCases).Count) 条失败用例" }
        if ($suites.Count - @($keepSuites).Count -gt 0) { $hidden += "$($suites.Count - @($keepSuites).Count) 个失败套件" }
        $dropText = $null
        if (@($hidden).Count -gt 0) { $dropText = "...另有 $($hidden -join '、')未列出（完整输出见本次运行的终端）。" }
        $text = & $assemble $keepSuites $keepCases $keepNotes $dropText
    }
    $droppedCases = $cases.Count - @($keepCases).Count
    $droppedSuites = $suites.Count - @($keepSuites).Count
    $droppedNotes = $notes.Count - @($keepNotes).Count

    # 兜底：连表头 + 汇总都装不下（极端：套件没跑成、堆栈巨长）⇒ 按**字符**整体裁剪，保证承诺成立。
    $truncated = $false
    if ($utf8.GetByteCount($text) -gt $MaxBytes) {
        $truncated = $true
        $note = "...（超出 $MaxBytes 字节预算，已按字节裁剪）`r`n"
        $budget = $MaxBytes - $utf8.GetByteCount($note)
        if ($budget -lt 0) { $budget = 0 }
        $chars = $text.ToCharArray()
        for ($n = $chars.Length; $n -gt 0; $n--) {
            $cand = -join $chars[0..($n - 1)]
            if ($utf8.GetByteCount($cand) -le $budget) { $text = $cand + $note; break }
        }
    }

    $dir = Split-Path -Parent $Path
    if ($dir) { $null = New-Item -ItemType Directory -Force -Path $dir }
    [System.IO.File]::WriteAllText($Path, $text, [System.Text.UTF8Encoding]::new($false))

    # 计数面全部是**去重后**的唯一数；被并掉的重复行/块另报（`DupSuites` / `DupEntries`），
    # 让「输出里同一条出现两遍」这件事在返回对象里看得见，而不是悄悄被去重吞掉。
    return [pscustomobject]@{
        Path          = $Path
        Bytes         = $utf8.GetByteCount($text)
        FileBytes     = ([System.IO.File]::ReadAllBytes($Path)).Length
        Lines         = @($text -split "\r?\n").Count
        Truncated     = $truncated
        SuiteCount    = $suites.Count
        CaseCount     = $cases.Count
        NoteCount     = $notes.Count
        KeptSuites    = @($keepSuites).Count
        KeptCases     = @($keepCases).Count
        KeptNotes     = @($keepNotes).Count
        DroppedSuites = $droppedSuites
        DroppedCases  = $droppedCases
        DroppedNotes  = $droppedNotes
        DupSuites     = $dupSuites
        DupEntries    = $dupEntries
        Missing       = @($missing)
    }
}

<#
.SYNOPSIS
    把一次**全量单测门**的运行落盘成两件产物（完整日志 + 红跑的人读摘要），并组出一行可复算的机检行
    （#1546，2026-10-05）。

.DESCRIPTION
    存在理由：#1526 只把「单元测试（契约子集）」那一步的失败详情留住了；全量那一条（`npm run test:unit`）
    **至今没有落盘脚本** —— 终端滚过去就没了，调用方拿到的只有 exit code。于是「刚才哪个红了」只能
    **再跑几分钟**（票 #1546 打的正是 #1545 读数里的 C1 那一档：为重看失败原因而重跑）。

    六条硬口径，逐条都是可断言的：
      · **日志恒定落盘，且落的是原文** —— 绿跑也要有日志：它是「这道门真的跑过、结论确实是 0」的唯一物证
        （④ 的两条门脚本同形：先写 `.ci-verify/kotlin-all.log`，再打结论行）。
      · **摘要只随红跑产生** —— 复用 `New-TestFailureSummary`，它自己保证 `ExitCode=0` 直接返回、不碰文件系统。
        一份「长得像证据」的绿跑镜像文件正是本仓防的形态。
      · **陈旧摘要要指名** —— 摘要路径是固定的，所以**下一次绿跑不会覆盖上一跑留下的那份红摘要**；而本票回答的
        是「**刚才**哪个红了」，「刚才」完全可能是这一次绿跑（什么都没红）。既不删（`.ci-verify/` 里的东西在本仓
        是判据输入，删了不可复算）也不装看不见 ⇒ 绿跑遇到磁盘上还有摘要时，机检行写 `staleSummary=<那份的 mtime>`。
      · **日志本体不被按内容 hash 折叠** —— 机检行引用的是**路径**，不是内容的摘要值：结论行可以被 sha 绑定，
        但事后复核靠的是日志文件本体（#1522 那条「同 sha 只留一份日志」的候选已撤销并在册）。
      · **不判成败、不新增第二个绿面** —— 本函数把传入的 `$ExitCode` **原样**写进机检行，不产出任何
        「绿/红」的新结论；调用方的判定仍然是且只是那一个退出码。
      · **机检行要能指着「哪一棵树的哪一个状态」跑出来的**（#1556）—— 尾部两枚 `head=<sha>` / `dirty=clean|dirty`。
        没有它们，「引用上一次落盘的机检行」就退化成「引用一段会话记忆」：#1545 §8.3 的 C2 四档判据要靠这一行
        回答「上一次那行结论覆盖的是不是当前这份内容」，而当时那一行既不记 sha 也不记工作树脏净
        （sha 只出现在 `-PostToPr` 那条评论正文的 `- commit:` 行里）。两枚**只是可见性**：取不到写 `?`，
        既不省略字段也不补空串（与 `missing=` 同口径），也不参与任何判红路径。

      · **腿要写进首 token**（#1702）—— ③ 门拆成两跑：接线腿（`npm run test:unit`，纯逻辑 / 接线守护）与
        行为腿（`npm run test:behavior`，现场执行被测面的行为守护）。两腿的结论行必须能按首 token 分流
        （`TEST_UNIT_*` / `TEST_BEHAVIOR_*`），否则「哪一腿绿了」只能靠日志顺序猜；它与 `mode=` 正交，
        四个组合各有其名，同一个 token 不答两个问题。

    机检行的数字全部取自本次输出**自己的**汇总行（`Test Suites:` / `Tests:` / `Time:`），所以拿着日志
    就能重算出同一串 —— 这是票面「机检行可复算」的落点。抓不到的字段**点名**写进 `missing=`，
    不静默补 0（补 0 是把「读不出」伪装成「没红」）。

    纯函数边界：唯一**写**副作用是写 `$LogPath` 与（仅红跑）`$SummaryPath` 两个文件；除此之外只读
    `$SummaryPath` 自己的 mtime（只为指名陈旧摘要，不删不改）；不跑 jest、不读工作树源码、
    不取锁、不碰设备 ⇒ 可被 `utils/devFinishContract.test.js` 用 AST 抽函数定义后**真执行**并断言产物。
#>
function Write-UnitGateArtifacts {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory = $true)][AllowNull()][AllowEmptyString()][string]$Output,
        [Parameter(Mandatory = $true)][string]$LogPath,
        [Parameter(Mandatory = $true)][string]$SummaryPath,
        [int]$ExitCode = 0,
        [int]$MaxBytes = 2048,
        [int]$DurationSeconds = 0,
        # 机检行里显示的引用（默认用绝对路径）。调用点传仓内相对形（`.ci-verify/test-unit.log`），
        # 于是**终端打的那一行**与**贴进 PR 评论的那一行**逐字相同 —— 评论里的绝对本地路径没有读者能打开。
        [string]$LogRef = '',
        [string]$SummaryRef = '',
        # 引用性两枚（#1556）：由**调用点**喂进来 —— 函数本体不去跑 git，那是上面「纯函数边界」那条承诺，
        # 也是这套守护能把值种成任意固定串再断言产物的前提（`utils/devFinishContract.test.js` U11–U14）。
        # sha 的取法只有一份：调用方用 `lib/gate-common.ps1` 的 `Get-HeadSha`，本文件不自定义。
        # 取不到就传空串 ⇒ 机检行写 `head=?` / `dirty=?`；`$WorktreeState` 只认 `clean` / `dirty` 两个字面值，
        # 其余（含带空格的串）一律归一为 `?` —— 机检行是一行 `key=value`，不能被输入撑成两行。
        [string]$HeadSha = '',
        [string]$WorktreeState = '',
        # #1996：脏树关联（只作可见性，不作判据）。与 HeadSha / WorktreeState 同一条边界 ——
        # `git status --porcelain` 的原文由**调用点**喂进来，本函数不跑 git；原样转交摘要件，
        # **不进机检行**（机检行字段语义零变化）。
        [string[]]$DirtyFiles = @(),
        [string]$ProjectDir = '',
        # 机检行身份（#1654）：'gate' = 全量门（`npm run test:unit`，-i 串行）发 `TEST_UNIT_RESULT`；
        # 'local' = 本地快路径（`npm run test:unit:local`，并行）发 `TEST_UNIT_LOCAL_RESULT` 且多带
        # 一枚 `mode=local`。两行**必须可判读地区分**（票面验收①）：Select-String 按首 token 就能分流，
        # 不会把快路径的绿算到全量门头上。默认 'gate' ⇒ 既有调用点（-UnitGate 分支）逐字节不变。
        # 'changed'（#2034）= 本地收口的行为腿**受影响子集**：发 `TEST_UNIT_CHANGED_RESULT` /
        # `TEST_BEHAVIOR_CHANGED_RESULT` + `mode=changed`。它跑的套件比全量少 ⇒ **绝不能**与 gate 同 token，
        # 否则一次子集绿会被读成「③ 门全量绿」（这正是本仓反复出现的假绿形态）。
        [ValidateSet('gate', 'local', 'changed')]
        [string]$Mode = 'gate',
        # 腿（#1702，2026-10-18）：'unit' = 接线腿（`npm run test:unit`）；'behavior' = 行为腿
        # （`npm run test:behavior`）。首 token 由「腿 × 模式」共同决定，默认 'unit' ⇒ 既有调用点逐字节不变。
        [ValidateSet('unit', 'behavior')]
        [string]$Leg = 'unit',
        # ---- #1994：行为腿看门狗的读数（**只增不改**：默认分支/默认腿的机检行逐字节不变）----
        # 这些字段只在 `-Leg behavior` 时出现在行里；取不到就写 `?`（与 `missing=` 同口径），
        # 不省略、不补 0。它们**不参与任何判红路径** —— 判据仍只有调用方手里那个退出码。
        [string]$StalledSuite = '',
        [string]$StalledReason = '',
        [int]$ResumeFrom = 0,
        [int]$PlannedSuites = -1,
        [int]$CompletedSuites = -1,
        # ---- #2179（ADR-0052 决策 6 / 波 3a 前置）：这一腿**发现**了多少套件 ----
        # 口径 = 该腿 config 现测 `--listTests` 的计数，**子集过滤之前**（见 Invoke-BehaviorLeg）。
        # 只在 `-Mode changed` 的读数行里出现 —— 门 / 本地两档的行逐字节不变。
        # 取不到写 `?`（与 planned= / missing= 同口径），不补 0：`discovered=0` 在校验器里判红
        # （测试配置失效 / 发现异常），补 0 等于把「不知道」说成「零条」。
        [int]$DiscoveredSuites = -1,
        [int]$Stalls = 0,
        [int]$StallLimitSeconds = 0,
        [int]$LegTimeoutSeconds = -1
    )
    $utf8 = [System.Text.Encoding]::UTF8
    $lines = @($Output -split "\r?\n")

    # ---- 1) 汇总行取数：取**最后**一条 ----
    # jest 的失败详情里可能把同名的行再引一遍（#1526 实测过「同一个套件的整块详情出现两遍」），
    # reporter 收尾打的那一份在最后 ⇒ 取最后一条才不会把「详情里的引用」当成总量。
    $lastMatch = {
        param([string]$Pattern)
        @($lines | Where-Object { $_ -match $Pattern } | Select-Object -Last 1)
    }
    $suiteLine = & $lastMatch '^\s*Test Suites?:\s'
    $testLine = & $lastMatch '^\s*Tests:\s'
    $timeLine = & $lastMatch '^\s*Time:\s'

    # 「有这一行但没有 `N failed`」= jest **省略了零值类别**（绿跑只打 `3000 passed, 3000 total`），
    # 读成 0；「整行都没有」才是输出形态变了 ⇒ 交给你看的那份日志，不许在这里替它编一个数。
    $grab = {
        param([string]$Line, [string]$Label)
        if (@($Line).Count -eq 0 -or [string]::IsNullOrWhiteSpace("$Line")) { return $null }
        $m = [regex]::Match("$Line", "(\d+)\s+$Label")
        if ($m.Success) { return [int]$m.Groups[1].Value }
        return 0
    }
    # `Tests: ?` / `Test Suites: ?` 是行为腿看门狗在「被 kill 的套件拿不到汇总」时写的**显式未知**
    # （#1994）。它与「有行但没有某类别」（jest 省略零值）是两件事：后者读成 0，前者必须读成「读不出」，
    # 否则 `tests=?` 会退化成 `tests=0` —— 把「不知道」伪装成「零条」。只有整行正文是 `?` 才算未知。
    $unknownLine = { param([string]$Line) if ([string]::IsNullOrWhiteSpace("$Line")) { return $false }; return ("$Line".Trim() -match ':\s*\?\s*$') }
    $suitesFailed = $(if (& $unknownLine "$suiteLine") { $null } else { & $grab $suiteLine 'failed' })
    $suitesTotal = $(if (& $unknownLine "$suiteLine") { $null } else { & $grab $suiteLine 'total' })
    $testsFailed = $(if (& $unknownLine "$testLine") { $null } else { & $grab $testLine 'failed' })
    $testsTotal = $(if (& $unknownLine "$testLine") { $null } else { & $grab $testLine 'total' })
    $timeText = ''
    if (@($timeLine).Count -gt 0 -and -not [string]::IsNullOrWhiteSpace("$timeLine")) {
        $timeRaw = ("$timeLine" -replace '^\s*Time:\s*', '').Trim()
        # `Time:` 行的本体是「本次测量值」；jest 会在它后面挂一条 `, estimated 814 s` —— 那是**对下一跑的预估**
        # （2026-10-05 实测：一次 287.673 s 的绿跑挂着 `estimated 814 s`，因为上一跑真的跑了 813.602 s）。
        # 预估不是本次耗时，也不该混进一个 `key=value` 的机检 token 里 ⇒ 只取 `数 + s`，且它仍是日志里那一行的**前缀**
        # ⇒ 「拿日志复算」这条不因为归一而失效。整行读不出来时退回原文（去掉空白），不静默丢弃。
        $tm = [regex]::Match($timeRaw, '^([\d.]+\s*s)')
        $timeText = $(if ($tm.Success) { $tm.Groups[1].Value -replace '\s+', '' } else { $timeRaw -replace '\s+', '' })
    }

    $missing = [System.Collections.Generic.List[string]]::new()
    if ($null -eq $suitesTotal) { $missing.Add('suites') }
    if ($null -eq $testsTotal) { $missing.Add('tests') }
    if ([string]::IsNullOrWhiteSpace($timeText)) { $missing.Add('time') }

    # ---- 2) 摘要：绿跑不落（由 `New-TestFailureSummary` 自身保证），红跑落 ----
    # 摘要落盘**失败不能改变门的结果**：判据仍是调用方手里的那个退出码，所以这里 catch 而不是让它外抛；
    # 但也不能静默 —— 外抛或 catch 都要在机检行里留名（`summaryError=`）。
    $summary = $null
    $summaryError = ''
    try {
        $summary = New-TestFailureSummary -Output $Output -Path $SummaryPath -ExitCode $ExitCode -MaxBytes $MaxBytes -DirtyFiles $DirtyFiles -ProjectDir $ProjectDir
    }
    catch {
        $summaryError = "$($_.Exception.Message)" -replace '\s+', ' '
        if ($summaryError.Length -gt 120) { $summaryError = $summaryError.Substring(0, 120) }
    }
    # **陈旧摘要要指名**：摘要是「那一次红跑」的产物，路径固定 ⇒ 下一次绿跑不会覆盖它，它会留在原处。
    # 本票要回答的是「**刚才**哪个红了」，而「刚才」可能是这一次绿跑（什么都没红）—— 拿上一跑的摘要回答
    # 这一跑，比不落盘更坏。所以绿跑遇到磁盘上还留着摘要时：**不删**（`.ci-verify/` 里的东西在本仓是判据输入，
    # 删了不可复算），而是在机检行里把它的时间戳点出来，让读的人知道那不是本次的产物。
    $staleSummary = ''
    if ($null -eq $summary -and -not $summaryError -and (Test-Path -LiteralPath $SummaryPath -PathType Leaf)) {
        # 只认**文件**：写失败时那一条路径可能是别的形态（守护 U6 就故意把它种成一个目录），
        # 报「陈旧摘要」会把「写不进去」说成「上次红过」—— 两件事必须分开有名。
        # 时间戳取**无空格**形态：机检行是 `key=value` 空格分隔的一行，值里不能夹空格
        $staleSummary = ([System.IO.File]::GetLastWriteTime($SummaryPath)).ToString('yyyyMMdd-HHmmss')
    }

    $logRef = $(if ($LogRef) { $LogRef } else { $LogPath })
    $summaryRef = $(if ($null -eq $summary) { 'none' } elseif ($SummaryRef) { $SummaryRef } else { $SummaryPath })

    # ---- 3) 机检行 ----
    # 身份首 token（#1654）：'local' 发独立 token `TEST_UNIT_LOCAL_RESULT` 并多带一枚 `mode=local`；
    # 'gate' 维持 `TEST_UNIT_RESULT` 原样（既有读者 / 守护按旧形态读到的行逐字节不变）。
    # 首 token = 腿 × 模式（#1702）：接线腿逐字节沿用 `TEST_UNIT_*`（既有读者 / 守护按旧形态读到的行不变），
    # 行为腿换成 `TEST_BEHAVIOR_*` —— 「哪一腿」与「门还是本地」是两问，一个 token 只答一问。
    $isLocal = ($Mode -eq 'local')
    $isChanged = ($Mode -eq 'changed')
    $legToken = $(if ($Leg -eq 'behavior') { 'BEHAVIOR' } else { 'UNIT' })
    $headToken = "TEST_${legToken}_" + $(if ($isLocal) { 'LOCAL_RESULT' } elseif ($isChanged) { 'CHANGED_RESULT' } else { 'RESULT' })
    $show = { param($v) $(if ($null -eq $v) { '?' } else { "$v" }) }
    # 引用性两枚的归一（#1556）：`head=` 只收「非空且不含空白」的串，`dirty=` 只收 `clean` / `dirty` 两个字面值，
    # 其余一律 `?`。取不到时**保留字段**写 `?` —— 省略字段或补空串都会让「上一次那行」变得不可比，
    # 那正是本件要消灭的形态（取舍与 `missing=` 同一条）。两枚都不参与任何判红路径。
    # ⚠️ 枚举比较用 `-ccontains`（**区分大小写**）：PowerShell 的 `-contains` 对 `'CLEAN'` 也返回真，
    #    于是同一枚字段可能出现两种写法 —— 而按 `dirty=clean` 收窄读的人（脚本、grep、下一个会话）
    #    会把它当成「没有这一腿」。枚举的含义就是**只有这一种写法**。
    $headText = $(if ($HeadSha) { "$HeadSha".Trim() } else { '' })
    if (-not $headText -or $headText -match '\s') { $headText = '?' }
    $dirtyText = $(if (@('clean', 'dirty') -ccontains $WorktreeState) { $WorktreeState } else { '?' })
    $parts = @(
        $headToken
        "exit=$ExitCode"
        "suites=$(& $show $suitesTotal)"
        "suitesFailed=$(& $show $suitesFailed)"
        "tests=$(& $show $testsTotal)"
        "testsFailed=$(& $show $testsFailed)"
        "time=$(if ($timeText) { $timeText } else { '?' })"
        "wall=${DurationSeconds}s"
        "log=$logRef"
        "summary=$summaryRef"
        "head=$headText"
        "dirty=$dirtyText"
    )
    if ($isLocal) { $parts += 'mode=local' }
    # `mode=changed` 同理：子集跑法自报身份，读的人不必去「套件数对不对」里反推它是哪一档。
    if ($isChanged) {
        $parts += 'mode=changed'
        # 波 3a 前置（#2179）：`planned=0` 只有同一行还带 `discovered=N`（N>0）时才合法
        # （ADR-0052 决策 6）—— 两枚合起来才说明「映射算得为空」+「发现过程本身健康」。
        # 接线腿在 changed 档跑的是**全量**、没有「计划子集」这回事 ⇒ 它的 planned 就是发现数，两枚同值。
        if ($Leg -ne 'behavior') {
            $discoveredText = $(if ($DiscoveredSuites -ge 0) { "$DiscoveredSuites" } else { '?' })
            $parts += "planned=$discoveredText"
            $parts += "discovered=$discoveredText"
        }
    }
    # #1994：行为腿的五枚看门狗读数。字段**恒在**（取不到写 `?`）—— 「这一腿有没有卡过」必须能
    # 从一行机检行回答，不能靠「字段缺席」表达。unit 腿不追加任何字段 ⇒ 既有行逐字节不变。
    if ($Leg -eq 'behavior') {
        $parts += "planned=$(if ($PlannedSuites -ge 0) { $PlannedSuites } else { '?' })"
        $parts += "completed=$(if ($CompletedSuites -ge 0) { $CompletedSuites } else { '?' })"
        $parts += "resumedFrom=$ResumeFrom"
        $parts += "stalls=$Stalls"
        $stallText = $(if ([string]::IsNullOrWhiteSpace($StalledSuite)) { 'none' } else { "$StalledSuite" })
        # 套件名会进 `key=value` 单行 ⇒ 非法值（带空白）归一为 `?`，绝不把一行撑成两截。
        if ($stallText -match '\s') { $stallText = '?' }
        $parts += "stalled=$stallText"
        if ($StalledReason) { $parts += "stalledReason=$StalledReason" }
        $parts += "stallLimit=$(if ($StallLimitSeconds -gt 0) { "${StallLimitSeconds}s" } else { '?' })"
        $parts += "legTimeout=$(if ($LegTimeoutSeconds -gt 0) { "${LegTimeoutSeconds}s" } elseif ($LegTimeoutSeconds -eq 0) { 'off' } else { '?' })"
        # 波 3a 前置（#2179）：发现数。只在 changed 行出现 ⇒ 行为腿的门 / 本地两形逐字节不变。
        if ($isChanged) { $parts += "discovered=$(if ($DiscoveredSuites -ge 0) { $DiscoveredSuites } else { '?' })" }
    }
    if ($staleSummary) { $parts += "staleSummary=$staleSummary" }
    if ($missing.Count -gt 0) { $parts += "missing=$(@($missing) -join '|')" }
    if ($summaryError) { $parts += "summaryError=$summaryError" }
    $resultLine = $parts -join ' '

    # ---- 4) 日志：原文 + 机检行 ----
    # 机检行**追加在日志尾部**（④c 同形：`Write-Log "\n$summary"`）⇒ 只拿这一份文件就能既读到
    # 完整输出、又读到结论行，复算不需要第三个东西。
    $dir = Split-Path -Parent $LogPath
    if ($dir) { $null = New-Item -ItemType Directory -Force -Path $dir }
    [System.IO.File]::WriteAllText($LogPath, ($Output + "`r`n" + $resultLine + "`r`n"), [System.Text.UTF8Encoding]::new($false))

    return [pscustomobject]@{
        ResultLine   = $resultLine
        LogPath      = $LogPath
        LogBytes     = ([System.IO.File]::ReadAllBytes($LogPath)).Length
        ExitCode     = $ExitCode
        SuitesTotal  = $suitesTotal
        SuitesFailed = $suitesFailed
        TestsTotal   = $testsTotal
        TestsFailed  = $testsFailed
        Time         = $timeText
        Missing      = @($missing)
        HeadSha      = $headText
        WorktreeState = $dirtyText
        SummaryPath  = $(if ($null -ne $summary) { $summary.Path } else { '' })
        SummaryBytes = $(if ($null -ne $summary) { $summary.Bytes } else { 0 })
        SummaryError = $summaryError
        StaleSummary = $staleSummary
        Mode         = $Mode
        DiscoveredSuites = $DiscoveredSuites
        StalledSuite = $StalledSuite
        StalledReason = $StalledReason
        ResumeFrom   = $ResumeFrom
        PlannedSuites = $PlannedSuites
        CompletedSuites = $CompletedSuites
        Stalls       = $Stalls
    }
}

<#
.SYNOPSIS
    把一次落盘结果**打印**成人读块（#1702）：两腿共用，同一段报告不用在分支里抄两遍。

.DESCRIPTION
    只做显示：不写文件、不改判据、不碰退出码、不读工作树。判据仍是调用方手里那个
    `Write-UnitGateArtifacts` 回来的 `.ExitCode`（能出错的地方只有「打错字没显示出来」）。
#>
function Write-UnitGateArtifactReport {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory = $true)]$Art,
        [Parameter(Mandatory = $true)][string]$LogPath,
        [Parameter(Mandatory = $true)][string]$SummaryPath
    )
    Write-Host ''
    Write-Host $Art.ResultLine -ForegroundColor $(if ($Art.ExitCode -eq 0) { 'Green' } else { 'Red' })
    Write-Host "  日志：$LogPath（$($Art.LogBytes) 字节）" -ForegroundColor Yellow
    if ($Art.SummaryPath) {
        # 只报路径与体量，正文留在文件里 —— 终端这一行是给「之后要不要重跑」做决定的，不是给人读详情用的
        Write-Host "  失败摘要（$($Art.SummaryBytes) 字节，人读，不作门禁输入）：$($Art.SummaryPath)" -ForegroundColor Yellow
    }
    elseif ($Art.StaleSummary) {
        # 磁盘上那份是**上一跑**的红摘要（绿跑不覆盖它）。不指出来，就会有人拿它回答「刚才哪个红了」，
        # 而刚才这一次什么都没红 —— 那是把「看不见」换成「看得见但看错」。不删：`.ci-verify/` 在本仓是判据输入。
        Write-Host "  ⚠️ 本次是绿跑，但 $SummaryPath 还留着 $($Art.StaleSummary) 那一次红跑的摘要 ⇒ 它不是本次结论" -ForegroundColor DarkYellow
    }
    if ($Art.SummaryError) {
        Write-Host "  ⚠️ 摘要未落盘：$($Art.SummaryError)（判定不受影响，照旧只看退出码）" -ForegroundColor DarkYellow
    }
    if (@($Art.Missing).Count -gt 0) {
        # 汇总行读不出来 ⇒ 明说读不出来。「缺字段」补 0 就是把「读不出」伪装成「没红」
        Write-Host "  ⚠️ 机检行缺字段：$(@($Art.Missing) -join '、')（jest 的输出形态可能变了，请看日志原文）" -ForegroundColor DarkYellow
    }
}

<#
.SYNOPSIS
    跑一腿测试命令：**当场**把输出打到控制台，同时把同一份对象流攒成日志原文返回（#1702 验收②）。

.DESCRIPTION
    不能写成 `& npm run X 2>&1 | Out-String`：`Out-String` 会把整段输出**缓冲到命令结束**才吐一次，
    于是 70 个行为套件的逐套件心跳行在跑的过程中一行也看不见 —— 这正是本票要修的「880 秒零输出」。
    `Tee-Object -Variable` 边收边存、`Out-Host` 边收边写：同一份对象流既进日志文件也进人的眼睛
    （2026-10-18 实测探针：8 行 × 0.8s，4s 时 Tee 版控制台已有 3 行，Out-String 版 4s 时还是空的）。
    命令字面量仍只在调用方出现一次（`{ & npm run test:behavior }`），不在这里抄第二份 jest 参数（#974）。
#>
function Invoke-GateLegCommand {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory = $true)][scriptblock]$Command
    )
    $legLines = @()
    & $Command 2>&1 | Tee-Object -Variable legLines | Out-Host
    # 渲染收在收集之后：日志落盘要的是与旧路径同形的整段文本（Out-String 干的就是这件事）。
    return ($legLines | Out-String)
}

<#
.SYNOPSIS
    跑③门行为腿：**逐套件**驱动 jest，带套件级 stall 看门狗、腿级总超时与断点续跑（#1994）。

.DESCRIPTION
    为什么按套件起进程（而不是一条 `npm run test:behavior` 跑到底）：「卡住的套件终止后继续下一套件」
    与「从第 i 个套件继续」这两件事，在**单个** jest 进程内都做不到 —— jest 没有「杀掉一个套件、
    接着跑下一个」的接口。逐套件起进程后：
      · 每个套件自己一个进程树 ⇒ 卡住时只 kill 这一棵树，下一套件照常起；
      · 套件序 = `jest --listTests` 的顺序（与 `-i` 串行执行序同源）⇒ 第 i 个套件是稳定起点；
      · 每个进程仍走 package.json 里**那一条** `npm run test:behavior --`（只在尾部追加
        `--runTestsByPath`）⇒ 不在本文件抄第二份 jest 参数（#974 的 pattern 双份漂移同形）。

    看门狗口径（一行一个事实，写进日志原文）：
      · 套件级 stall：某套件自**上次输出**（reporter 的 JEST_SUITE 心跳行 / 任何 stdout/stderr）
        起超过 `-StallSeconds` ⇒ kill 该套件进程树，记 `JEST_SUITE i=k/N status=STALL secs=…`，
        继续下一套件；已完成的套件读数照常累加。
      · 腿级总超时：从第一个套件起超过 `-TotalTimeoutSeconds` ⇒ 停止整腿，记 `stalled=<suite>`
        （reason=leg-timeout），退出码非零 —— **不给「卡住算绿」**。
      · 断点续跑：`-ResumeFrom k` ⇒ 跳过 1..k-1，只跑 k..N；输出里写 `JEST_SUITE_RESUME` 行，
        机检行写 `resumedFrom=k`，拼接读数如实标注（没跑的前缀不装成跑过）。
      · 子集：`-OnlySuites <相对路径…>` ⇒ 只跑 `--listTests` 里真有的那些（#2034，ADR-0046 步骤 3）；
        交给我的名字里有任何一个不在清单里 ⇒ 非绿收口并逐个点名 `JEST_SUITE_SUBSET_MISSING`。
        套件清单的真源不变（还是 `--listTests`），这里只做「从它里面挑」。

    汇总行：逐套件跑完时 jest 只会给「这一套」的 `Test Suites:/Tests:/Time:`；本函数把**本次腿内**
    的套件数/用例数累加，并在输出末尾拼一份与 jest 同形的汇总行（`Write-UnitGateArtifacts` 取最后
    一条 ⇒ 机检行语义与拆分前一致）。某个套件被 kill、拿不到它的 `Tests:` 时，**不补 0**：
    不拼 `Tests:` 行 ⇒ 机检行 `tests=?` + `missing=tests`（与既有 `missing=` 同一口径）。

    纯函数边界：只读套件清单、只写临时输出文件；不改判据、不重试、不吞失败。返回对象的 ExitCode
    是**本腿**的结论（任一失败/STALL/超时 ⇒ 非零）。
.#>
function Invoke-BehaviorLeg {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory = $true)][string]$ProjectDir,
        [Parameter(Mandatory = $true)][string]$Runner,
        [int]$StallSeconds = 900,
        [int]$TotalTimeoutSeconds = 5400,
        [int]$ResumeFrom = 0,
        # ---- #2034：只跑交给我的那批套件（ADR-0046 步骤 3 的「受影响子集」）----
        # 空数组 = 不筛（既有调用点逐字节不变）。传了就必须**全部**在 `--listTests` 里出现：
        # 缺一个即 fail-closed —— 静默跳过会让「少跑了」长得像绿，而 0 套件在本仓正是假绿的经典形态。
        [string[]]$OnlySuites = @(),
        [int]$PollMilliseconds = 200
    )
    $utf8 = [System.Text.Encoding]::UTF8
    # #2139：增量解码函数住在采集层库里（该文件零副作用，只有函数定义）。纯字节方案 ⇒ 无需跨块状态。
    # 幂等加载（#2175）：本函数只用 Read-Utf8Chunk，而它运行时才调 Get-Utf8CompletePrefixLength（库 :138）
    # ⇒ 到位判据取这两个符号；只查一个会把「半加载」读成「已加载」。未到位才走原有的 $PSScriptRoot 加载
    # （真跑按文件执行 ⇒ 必有值 ⇒ 含「每次调用各自加载」的旧语义在内，生产行为一字不变）；已在当前会话
    # （守护 harness 在脚本作用域预 dot-source 真库）就跳过 —— 被 AST 抽取外置执行时函数体内 $PSScriptRoot
    # 是空串，Join-Path -Path '' 抛的匿名绑定错误会拖死整条 harness（#2139 把加载放进了函数体）。
    $captureMissing = @('Get-Utf8CompletePrefixLength', 'Read-Utf8Chunk') | Where-Object { -not (Get-Command $_ -ErrorAction SilentlyContinue) }
    if (@($captureMissing).Count -gt 0) {
        if (-not $PSScriptRoot) { throw ('Invoke-BehaviorLeg：采集层库未加载（缺 ' + (@($captureMissing) -join ' / ') + '）且 $PSScriptRoot 为空 ⇒ 调用方须先 dot-source lib/process-capture.ps1') }
        . (Join-Path $PSScriptRoot 'lib\process-capture.ps1')
    }
    $legStarted = Get-Date
    $sb = [System.Text.StringBuilder]::new()
    $append = { param([string]$Text) if ($null -ne $Text -and $Text.Length -gt 0) { [void]$sb.Append($Text) } }

    # ---- 套件清单：走同一条 npm 脚本，`--listTests` 由 jest 自己兑现（不做第二份 testMatch 计算）----
    $listPsi = [System.Diagnostics.ProcessStartInfo]::new()
    $listPsi.FileName = $env:ComSpec
    $listPsi.Arguments = '/d /s /c "' + $Runner + ' --listTests"'
    $listPsi.UseShellExecute = $false
    $listPsi.RedirectStandardOutput = $true
    $listPsi.RedirectStandardError = $true
    $listPsi.CreateNoWindow = $true
    $listProc = [System.Diagnostics.Process]::Start($listPsi)
    $listOut = $listProc.StandardOutput.ReadToEnd()
    $listErr = $listProc.StandardError.ReadToEnd()
    $listProc.WaitForExit()
    $suites = @($listOut -split "\r?\n" | ForEach-Object { $_.Trim() } | Where-Object { $_ -and (Test-Path -LiteralPath $_) })

    # 波 3a 前置（#2179）：**发现数**取子集过滤前的清单长度 —— 过滤后那个数是「本跑计划跑几个」，
    # 两件事混用会让「映射算得为空」与「测试配置失效」长得一模一样。
    $discovered = $suites.Count

    # ---- 子集过滤（#2034）：只在显式传 -OnlySuites 时生效，默认路径逐字节不变 ----
    # 口径：套件集合的**真源仍是** `--listTests`（本腿到底有哪些套件），这里只做「从它里面挑」。
    # 于是「子集里的名字在真清单里不存在」能被发现并当场判非绿（清单漂移 / 路径拼错 / 改了腿）。
    $requested = @($OnlySuites | Where-Object { $_ -and "$_".Trim() })
    if ($requested.Count -gt 0) {
        $listed = [System.Collections.Generic.Dictionary[string, string]]::new([System.StringComparer]::OrdinalIgnoreCase)
        foreach ($s in $suites) {
            $relKey = $s
            try { $relKey = [System.IO.Path]::GetRelativePath($ProjectDir, $s).Replace('\', '/') } catch { $relKey = $s }
            $listed[$relKey] = $s
        }
        $kept = @()
        $missingSuites = @()
        foreach ($r in $requested) {
            $k = ("$r".Trim() -replace '\\', '/').TrimStart('.', '/')
            if ($listed.ContainsKey($k)) { $kept += $listed[$k] } else { $missingSuites += "$r" }
        }
        $subsetNote = "JEST_SUITE_SUBSET requested=$($requested.Count) listed=$($suites.Count) selected=$($kept.Count) missing=$($missingSuites.Count)"
        & $append ($subsetNote + "`r`n")
        Write-Host $subsetNote -ForegroundColor DarkCyan
        if ($missingSuites.Count -gt 0) {
            # 逐个点名，不缩写成「缺 3 个」：要能直接照着改调用点。
            foreach ($m in $missingSuites) {
                & $append "JEST_SUITE_SUBSET_MISSING file=$m`r`n"
                Write-Host "JEST_SUITE_SUBSET_MISSING file=$m" -ForegroundColor Red
            }
            return [pscustomobject]@{
                Output = $sb.ToString(); ExitCode = 1; StalledSuite = ''; StalledReason = '';
                Stalls = 0; Completed = 0; Planned = 0; ResumeFrom = $ResumeFrom; Discovered = $discovered;
                StallSeconds = $StallSeconds; TotalTimeoutSeconds = $TotalTimeoutSeconds;
                TestsKnown = $false; FailedSuites = 0; WallSeconds = 0
            }
        }
        $suites = @($kept)
    }

    $planned = $suites.Count
    if ($planned -eq 0) {
        & $append "JEST_SUITE_PLAN total=0 note=未列出任何行为套件（--listTests 为空或命令没起来）`r`n"
        & $append ($listErr + "`r`n")
        return [pscustomobject]@{
            Output = $sb.ToString(); ExitCode = 1; StalledSuite = ''; StalledReason = '';
            Stalls = 0; Completed = 0; Planned = 0; ResumeFrom = $ResumeFrom; Discovered = $discovered;
            StallSeconds = $StallSeconds; TotalTimeoutSeconds = $TotalTimeoutSeconds
        }
    }
    if ($ResumeFrom -gt $planned) { throw "-BehaviorResumeFrom $ResumeFrom 超出本次行为腿套件数 $planned" }
    $startIndex = $(if ($ResumeFrom -gt 0) { $ResumeFrom - 1 } else { 0 })
    if ($ResumeFrom -gt 0) {
        & $append "JEST_SUITE_RESUME from=$ResumeFrom total=$planned skipped=$($ResumeFrom - 1) note=只跑第 $ResumeFrom..$planned 个套件，前 $($ResumeFrom - 1) 个未在本跑执行`r`n"
        Write-Host "JEST_SUITE_RESUME from=$ResumeFrom total=$planned skipped=$($ResumeFrom - 1)" -ForegroundColor DarkYellow
    }

    # 增量读一个正在增长的文件（jest 的 stdout/stderr）。进程被 kill 时最后一段也要读出来。
    # #2139：旧写法每块各调一次无状态的 `UTF8.GetString`，块边界切在多字节序列中间就当场烤进
    # U+FFFD（实测 `test-behavior.log` 与 `2045-behavior.log` 各有 56 个、位置成簇 2376/2378/2379/2380），
    # 一旦烤进就**不可逆**。换成 `Read-Utf8Chunk`：只解码凑齐的前缀，半截尾字节留在文件里、不推进偏移，
    # 下次轮询连着新到的字节一起重读。收尾那次带 `-Flush`：真截断的尾巴宁可留替换字符也不丢字。
    # 行为守护：`utils/evidenceCaptureEncodingBehavior.test.js`。
    $readNew = {
        param([string]$Path, [ref]$Pos, [switch]$Flush)
        $chunk = Read-Utf8Chunk -Path $Path -Offset $Pos.Value -Flush:$Flush.IsPresent
        if ($chunk.BytesRead -gt 0) { $Pos.Value += $chunk.BytesRead }
        return $chunk.Text
    }

    $stalledSuite = ''
    $stalledReason = ''
    $stalls = 0
    $completed = 0
    $attempted = 0
    $failedSuites = 0
    $normalFailures = 0
    $testsTotalSum = 0
    $testsFailedSum = 0
    $testsKnown = $true
    $exitCode = 0
    $timer = [System.Diagnostics.Stopwatch]::StartNew()

    for ($idx = $startIndex; $idx -lt $planned; $idx++) {
        $i = $idx + 1
        $suite = $suites[$idx]
        $rel = $suite
        try { $rel = [System.IO.Path]::GetRelativePath($ProjectDir, $suite).Replace('\', '/') } catch { $rel = $suite }

        # 腿级总超时：到点就连下一个套件也不起，直接收口（stalled=当前该跑的套件）。
        if ($TotalTimeoutSeconds -gt 0 -and $timer.Elapsed.TotalSeconds -ge $TotalTimeoutSeconds) {
            $stalledSuite = $rel; $stalledReason = 'leg-timeout'
            & $append "JEST_SUITE i=$i/$planned status=STALL secs=0 reason=leg-timeout file=$rel`r`n"
            if ($exitCode -eq 0) { $exitCode = 1 }
            break
        }

        $suiteStarted = Get-Date
        Write-Host "JEST_SUITE_START i=$i/$planned file=$rel" -ForegroundColor DarkCyan
        $tmpBase = [System.IO.Path]::Combine([System.IO.Path]::GetTempPath(), "fl-behavior-$PID-$i")
        $outFile = "$tmpBase.out.log"
        $errFile = "$tmpBase.err.log"
        Remove-Item -LiteralPath $outFile, $errFile -ErrorAction SilentlyContinue

        $psi = [System.Diagnostics.ProcessStartInfo]::new()
        $psi.FileName = $env:ComSpec
        $psi.Arguments = '/d /s /c "' + $Runner + ' --runTestsByPath "' + $suite + '" > "' + $outFile + '" 2> "' + $errFile + '"' + '"'
        $psi.UseShellExecute = $false
        $psi.CreateNoWindow = $true
        $psi.EnvironmentVariables['FL_BEHAVIOR_SUITE_OFFSET'] = "$($i - 1)"
        $psi.EnvironmentVariables['FL_BEHAVIOR_SUITE_TOTAL'] = "$planned"
        $proc = [System.Diagnostics.Process]::Start($psi)
        $outPos = [ref]0
        $errPos = [ref]0
        $lastBeat = Get-Date
        $killed = $false
        $killReason = ''
        while (-not $proc.HasExited) {
            $chunk = & $readNew $outFile $outPos
            if ($chunk) {
                & $append $chunk
                Write-Host -NoNewline $chunk
                $lastBeat = Get-Date
            }
            $errChunk = & $readNew $errFile $errPos
            if ($errChunk) {
                & $append $errChunk
                $lastBeat = Get-Date
            }
            $now = Get-Date
            if (($now - $lastBeat).TotalSeconds -ge $StallSeconds) { $killed = $true; $killReason = 'stall'; break }
            if ($TotalTimeoutSeconds -gt 0 -and $timer.Elapsed.TotalSeconds -ge $TotalTimeoutSeconds) { $killed = $true; $killReason = 'leg-timeout'; break }
            Start-Sleep -Milliseconds $PollMilliseconds
        }
        if ($killed -and -not $proc.HasExited) {
            # 只 kill 本套件的进程树（jest 子进程）；不碰 HBuilderX / 主程序 / 别的会话。
            try { $proc.Kill($true) } catch { try { $proc.Kill() } catch { } }
            try { [void]$proc.WaitForExit(5000) } catch { }
        } elseif (-not $proc.HasExited) {
            $proc.WaitForExit()
        }
        # 收尾再读一次：进程退出 / 被 kill 前最后写出的那段不能丢。
        $tail = & $readNew $outFile $outPos -Flush
        if ($tail) { & $append $tail; Write-Host -NoNewline $tail }
        $tailErr = & $readNew $errFile $errPos -Flush
        if ($tailErr) { & $append $tailErr }
        $suiteSecs = [Math]::Round(((Get-Date) - $suiteStarted).TotalSeconds, 1)
        $attempted += 1

        if ($killed) {
            $stalls += 1
            $stalledSuite = $rel
            $stalledReason = $killReason
            $failedSuites += 1
            $testsKnown = $false
            $reasonText = $(if ($killReason) { " reason=$killReason" } else { '' })
            $line = "JEST_SUITE i=$i/$planned status=STALL secs=$suiteSecs$reasonText file=$rel"
            & $append ($line + "`r`n")
            Write-Host $line -ForegroundColor Red
            if ($exitCode -eq 0) { $exitCode = 1 }
            if ($killReason -eq 'leg-timeout') { break }
            continue
        }

        $completed += 1
        $code = $proc.ExitCode
        if ($code -ne 0) { $failedSuites += 1; $normalFailures += 1; if ($exitCode -eq 0) { $exitCode = $code } }

        # 这一套自己的汇总行：`Tests:` 拿不到 ⇒ 整腿的 Tests 总数不可知（不补 0）。
        $suiteText = ''
        if (Test-Path -LiteralPath $outFile) { $suiteText = [System.IO.File]::ReadAllText($outFile, $utf8) }
        # 真 jest 把汇总行写 stderr（假 jest 的守护写 stdout）⇒ 两个流都要解析，否则 tests 恒为 ?。
        if (Test-Path -LiteralPath $errFile) { $suiteText += "`r`n" + [System.IO.File]::ReadAllText($errFile, $utf8) }
        $suiteLines = @($suiteText -split "\r?\n")
        $tLine = @($suiteLines | Where-Object { $_ -match '^\s*Tests:\s' } | Select-Object -Last 1)
        if (@($tLine).Count -eq 0 -or [string]::IsNullOrWhiteSpace("$tLine")) {
            $testsKnown = $false
        } else {
            $tm = [regex]::Match("$tLine", '(\d+)\s+total')
            if ($tm.Success) { $testsTotalSum += [int]$tm.Groups[1].Value } else { $testsKnown = $false }
            $fm = [regex]::Match("$tLine", '(\d+)\s+failed')
            if ($fm.Success) { $testsFailedSum += [int]$fm.Groups[1].Value }
        }
        Remove-Item -LiteralPath $outFile, $errFile -ErrorAction SilentlyContinue
    }

    # ---- 拼一份与 jest 同形的汇总（最后一个匹配者 = 本腿的总量，与拆分前的取数口径一致）----
    $wall = [Math]::Round($timer.Elapsed.TotalSeconds, 3)
    $passedSuites = $attempted - $failedSuites
    # 续跑汇总只覆盖本次实际执行的套件 —— 不标注会被人当成整腿证据。
    if ($ResumeFrom -gt 0) {
        & $append "Resumed: partial run (from suite $ResumeFrom of $planned, skipped $($ResumeFrom - 1)) - summary below covers only this run's suites`r`n"
    }
    if ($failedSuites -gt 0) {
        & $append "Test Suites: $failedSuites failed, $passedSuites passed, $attempted total`r`n"
    } else {
        & $append "Test Suites: $passedSuites passed, $attempted total`r`n"
    }
    if ($testsKnown) {
        $testsPassedSum = $testsTotalSum - $testsFailedSum
        if ($testsFailedSum -gt 0) {
            & $append "Tests: $testsFailedSum failed, $testsPassedSum passed, $testsTotalSum total`r`n"
        } else {
            & $append "Tests: $testsTotalSum passed, $testsTotalSum total`r`n"
        }
    } else {
        # `Tests: ?` 是**有意**的形态：`Write-UnitGateArtifacts` 取最后一条汇总行，若这里什么都不写，
        # 它会把「最后一个套件自己的 Tests 行」当成整腿总量（实测：3 套件里 1 个被 kill ⇒ tests=1）。
        # 写 `?` 后它能解析失败 ⇒ 机检行 tests=? + missing=tests，不补 0（与 missing= 同口径）。
        & $append "Tests: ?`r`n"
    }
    & $append "Time: $wall s`r`n"
    return [pscustomobject]@{
        Output = $sb.ToString()
        ExitCode = $exitCode
        StalledSuite = $stalledSuite
        StalledReason = $stalledReason
        Stalls = $stalls
        Completed = $completed
        Planned = $planned
        Discovered = $discovered
        ResumeFrom = $ResumeFrom
        StallSeconds = $StallSeconds
        TotalTimeoutSeconds = $TotalTimeoutSeconds
        TestsKnown = $testsKnown
        FailedSuites = $failedSuites
        WallSeconds = $wall
    }
}

<#
.SYNOPSIS
    把一次全量单测门的结果贴成 **sha 绑定**的 PR 评论（#1546 的「纳入 sha 绑定评论」出口）。

.DESCRIPTION
    与 ②④ 两条门脚本的 `Publish-GateComment` 同一格式（标记 + `commit: <sha>` + 结论行含产物 + 复现），
    所以 `pr-evidence.yml` 的祖先/等值绑定口径将来若要接住 ③，不需要改评论形状。
    **本函数不是判据**：贴得过与贴不过都不改门的结果，两条路径都 `Write-Host` 警告后返回。
    贴评论**只在红跑时附摘要正文** —— `.ci-verify/` 是 gitignored、且随工作树回收一起消失，
    而「刚才哪个红了」要能在树没了之后仍然读得到；评论是它唯一的持久出口。绿跑不附正文，
    否则每次收口都往 PR 上贴一份「长得像证据」的绿跑镜像。
#>
function Publish-UnitGateComment {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory = $true)][int]$PrNumber,
        [Parameter(Mandatory = $true)][string]$ResultLine,
        [Parameter(Mandatory = $true)][string]$LogRelative,
        [string]$SummaryText = '',
        # 行为腿（#1702）：三个都可选。给了就多贴一行同形的结论（+ 可选的摘要正文）；不给则评论形状
        # 与拆分前逐字相同 ⇒ 单腿的既有读者 / 工具不受影响。
        [string]$BehaviorResultLine = '',
        [string]$BehaviorLogRelative = '',
        [string]$BehaviorSummaryText = '',
        [string]$ProjectDir = '',
        [string]$ReproCommand = 'npm run test:unit:gate'
    )
    $sha = Get-HeadSha -ProjectDir $ProjectDir
    if (-not $sha) {
        Write-Host '[warn] 取不到 HEAD sha（git 不可用或不在仓库里）：跳过贴 PR 评论，门结论不受影响。' -ForegroundColor Yellow
        return
    }
    # #1695：只绑「GitHub 点得开」的 sha（口径见 lib/gate-commit.ps1 头注释）—— ③ 门自己没有归档
    # 提交，但 rebase 之后 HEAD 尚未推送时同样会贴出点不开的 sha，这一支与 ②/④ 走同一条绑定口径。
    $binding = Resolve-CommitBinding -ProjectDir $ProjectDir -HeadSha $sha
    $sha = $binding.Sha
    $short = $sha.Substring(0, [Math]::Min(7, $sha.Length))
    # 门号字形用 [char] 拼，不放裸字形进源码（本文件 `New-TestFailureSummary` 里的同一条纪律）。
    $marker = '<!-- gate-evidence:{0} -->' -f [char]0x2462
    $body = [System.Collections.Generic.List[string]]::new()
    $body.Add($marker)
    # 标题按「本次实际跑了几腿」生成（#1702）：拆分后 ③ 门是两腿，标题只写 test:unit 就是错的。
    if ($BehaviorResultLine) {
        $body.Add('**全量单测门（`npm run test:unit` 接线腿 + `npm run test:behavior` 行为腿，agent 执行）**')
    }
    else {
        $body.Add('**全量单测门（`npm run test:unit`，agent 执行）**')
    }
    $body.Add("- commit: $sha")
    foreach ($noteLine in @($binding.NoteLines)) { $body.Add($noteLine) }
    $body.Add("- 结论（含产物）：``$ResultLine``；日志 ``$LogRelative``")
    if ($BehaviorResultLine) {
        $body.Add("- 结论（行为腿）：``$BehaviorResultLine``；日志 ``$BehaviorLogRelative``")
    }
    $body.Add("- 复现：``$ReproCommand``")
    if ($SummaryText) {
        $body.Add('')
        $body.Add('失败摘要正文（人读出口，不作门禁输入）：')
        $body.Add('```')
        $body.Add("$SummaryText".TrimEnd())
        $body.Add('```')
    }
    if ($BehaviorSummaryText) {
        $body.Add('')
        $body.Add('失败摘要正文（行为腿，人读出口，不作门禁输入）：')
        $body.Add('```')
        $body.Add("$BehaviorSummaryText".TrimEnd())
        $body.Add('```')
    }
    # #1770/#1841：判据评论先贴 commit（证据主键），同一份正文的展示副本贴号码 —— 两个落点都在 lib/gate-commit.ps1 里。
    # commit 端点回 404 时号码评论升格为正式证据落点（显式降级，不判红）；号码仍是「归档目录键 / 批次标识」。
    try {
        $sent = Send-GateComment -ProjectDir $ProjectDir -Sha $sha -Reachable ([bool]$binding.Reachable) -IssueNumber $PrNumber -Body ($body -join "`n")
        # A1（#2100）：投递已退役 ⇒ 原先三支（降级 / 失败 / 成功）的判据**全部恒假**，整段已删。
        # 证据块由 Send-GateComment 直接打印；这里只回声它的去路说明（Notes）。门结论不信报告层（#1209）。
        foreach ($note in @($sent.Notes)) { Write-Host $note }
    }
    catch {
        Write-Host "[warn] 贴评论失败（门结论不受影响）：$_" -ForegroundColor Yellow
    }
}


# ============================================================
# DryRun：只打印计划
# ============================================================
if ($DryRun) {
    Write-Host "=== dev:finish 计划（-DryRun：不执行任何操作）===" -ForegroundColor Cyan
    Write-Host ""
    Write-Host "步骤："
    Write-Host "  1. 级别判定（根据 git diff）"
    Write-Host "  2. 环境检测（Q-A 只验 git+项目根；其余验设备 + HBuilderX cli）"
    Write-Host "  3. 单元测试（本工具链契约测试）"
    Write-Host "  ── 以下 4-6 仅在实际需要 HBuilderX 时才进入锁临界区（Q-A 直接跳过）──"
    Write-Host "  4. 编译：quick 默认 **不编译**（Q-A）；-Compile 或 standard/full 才编译"
    Write-Host "  5. 部署：quick → 不部署；standard/full → hx-run 真运行"
    Write-Host "  6. 截图：只截改动页面（🟡🔴；最多 $MaxScreenshotPages 页）"
    Write-Host "  ── 临界区结束，锁已释放 ──"
    Write-Host "  7. 截图对比基线（🟡🔴）"
    Write-Host "  8. 生成验收证据（🟡🔴）"
    Write-Host "  9. 还原 manifest.json / pages.json"
    Write-Host "  + 能力面提示（ADR-0016 ①b）：本批触及能力面 是/否 + 原生能力调用点扫描（只做提示、不判红）"
    Write-Host ""
    Write-Host "参数："
    Write-Host "  -Device:              ${Device:-<自动检测>}"
    Write-Host "  -Level:               ${Level:-<自动判定>}"
    Write-Host "  -Compile:             $Compile   # quick 下是否做编译期诊断（Q-B）"
    Write-Host "  -Changed:             $Changed   # 收口时行为腿只跑受影响子集（#2034；-DryRun 下不执行）"
    Write-Host "  -Distribute:          $Distribute"
    Write-Host "  -UpdateBaseline:      $UpdateBaseline"
    Write-Host "  -PixelThreshold:      $PixelThreshold   # 步骤 7 像素差阈值（0.005 = 0.5%）；像素层判不了时回退 MD5"
    Write-Host "  -IgnoreTopRows:       $IgnoreTopRows   # 步骤 7 忽略顶部行数（状态栏读数；真机建议取状态栏高度）"
    Write-Host "  -IgnoreBottomRows:    $IgnoreBottomRows"
    Write-Host "  -MaxScreenshotPages:  $MaxScreenshotPages"
    Write-Host "  -HxWaitSeconds:       $HxWaitSeconds"
    Write-Host "  -HxRunTimeoutSeconds: $HxRunTimeoutSeconds"
    Write-Host ""

    # DryRun 也把**真实的**能力面判定打出来：白名单判定 + 调用点扫描都是 git diff 的纯函数
    # （不取锁 / 不占设备 / 不跑测试），所以这里能给出「脚本真的接线了」的**行为级**证据
    # —— 守护 H7 就是跑这条路径，而不是断言源码文本（ADR-0008 的收束方向）。
    . (Join-Path $PSScriptRoot 'lib\level-detect.ps1')
    . (Join-Path $PSScriptRoot 'lib\capability-surface.ps1')
    $dryLevel = Get-DetectLevel -ProjectDir $ProjectDir -ForceLevel $Level
    Write-Host '--- 能力面提示（真实结果；正式收口时打在摘要之前）---' -ForegroundColor DarkCyan
    foreach ($line in @(Format-CapabilityHint -ChangedFiles @($dryLevel.ChangedFiles) -ProjectDir $ProjectDir)) {
        Write-Host $line
    }
    exit 0
}

# ============================================================
# 本地收口「改动子集」（#2034，ADR-0046 步骤 3）：接线腿全量 + 行为腿**受影响子集**
#   为什么是独立模式、而不是 -UnitGate 上的一枚开关：③ 门全量的证据面是「两腿全跑」。
#   把子集塞进 -UnitGate，会让「少跑过套件的一次绿」与「门全量绿」长得一模一样 —— 而贴 sha 绑定
#   评论那条路径读的正是这两行机检行。所以本模式自报身份（`TEST_*_CHANGED_RESULT` + `mode=changed`），
#   且**不贴**评论、不进 CI。它替代的是「本地收口每次都在付一遍行为腿全量」这笔钱
#   （时间账只有一份：`docs/agents/dev-loop.md`「本地收口走行为腿子集」，本文件不复写数字）。
#   「改哪些 ⇒ 跑哪些」的判据不在这里：判据与四条兜底边住在 `scripts/behavior-suite-deps.mjs`
#   （覆盖率报告 `docs/design/2019-行为腿受影响子集覆盖率报告.md` §5）。本分支只做三件事：
#   取改动 → 原样打印工具给的原因行 → 把子集交给既有行为腿跑法（`Invoke-BehaviorLeg -OnlySuites`）。
#   位置：-DryRun 之后（「不执行任何操作」的承诺优先）、-UnitLocal 之前 —— 既有分支的切片边界
#   （`-UnitLocal` 与 `-UnitGate` 两段之间的那段）一个字都不动。
# ============================================================
if ($Changed) {
    $changedStarted = Get-Date
    $ciDir = Join-Path $ProjectDir '.ci-verify'
    $changedUnitLog = Join-Path $ciDir 'test-unit-changed.log'
    $changedUnitSummary = Join-Path $ciDir 'test-unit-changed-failure.txt'
    $changedBehaviorLog = Join-Path $ciDir 'test-behavior-changed.log'
    $changedBehaviorSummary = Join-Path $ciDir 'test-behavior-changed-failure.txt'
    Write-Host '=== 本地收口（改动子集）：接线腿全量 + 行为腿受影响子集（ADR-0046 步骤 3）===' -ForegroundColor Cyan
    Write-Host '  子集每跑现测（不缓存成文件；套件数一律现测，任何地方都不写死）；纯静态计算，无副作用'
    Write-Host "  日志（绿跑也落，落原文）：$changedUnitLog / $changedBehaviorLog"
    if ($PostToPr -gt 0) {
        Write-Host '  ⚠️ -PostToIssue 只在 -UnitGate（③ 门全量）生效：子集跑不是门的证据，本模式不打印证据块' -ForegroundColor DarkYellow
    }
    if ($BehaviorRunner) {
        # `-i` 的保证来自 package.json 那条 `npm run test:behavior`（自带 -i）；覆盖执行器就绕过了它。
        # 只警告不拒：排障/守护需要假 jest 走同一条协议，但读结果的人必须知道串行语义不是本次的承诺。
        Write-Host '  ⚠️ -BehaviorRunner 覆盖了 package.json 的 `npm run test:behavior`（那条自带 -i）：本次不保证串行语义，只给假 jest / 排障用' -ForegroundColor DarkYellow
    }
    . (Join-Path $PSScriptRoot 'lib\behavior-subset.ps1')
    . (Join-Path $PSScriptRoot 'lib\gate-common.ps1')
    $headSha = Get-HeadSha -ProjectDir $ProjectDir
    $worktreeState = ''
    $porcelain = @()
    try {
        $porcelain = @(& git -C $ProjectDir -c core.quotepath=false status --porcelain 2>$null | Where-Object { $_ -and $_.Trim() })
        if ($LASTEXITCODE -eq 0) { $worktreeState = $(if ($porcelain.Count -gt 0) { 'dirty' } else { 'clean' }) }
    } catch {
        $worktreeState = ''
    }

    # ---- 前置步骤：本次改动 ⇒ 该跑哪些行为套件（含未跟踪文件，#2034） ----
    $subsetInfo = $null
    try {
        $changedPaths = @(Get-ChangedPathsForSubset -ProjectDir $ProjectDir)
        if ($changedPaths.Count -eq 0) {
            Write-Result $false '无改动 ⇒ 算不出「受影响子集」（本模式看的是相对 HEAD 的工作树改动：已提交的改动不在其中 —— 刚 commit 完再跑本模式必然落到这里，这不是「算错了」）。两条路：① 提交前跑本模式（推荐：八步执行单第 3 步在 commit 之前）；② 已提交就只能走 -UnitGate 全量门（0 套件不等于绿）'
            exit 2
        }
        $subsetInfo = Get-BehaviorSubset -ProjectDir $ProjectDir -Changed $changedPaths
    }
    catch {
        Write-Result $false "取改动 / 算子集失败（环境问题，不是测试结论）：$($_.Exception.Message)"
        exit 2
    }
    # 工具那份人读报告**原样**打印：每条套件后面挂着它为什么被选中（direct / import-closure /
    # 兜底边 bprime-always / page-set / gate-script / suite-set），不是一个光秃秃的套件列表。
    foreach ($line in @($subsetInfo.Explain)) { Write-Host $line }
    if (-not $subsetInfo.Ok) {
        Write-Result $false "子集算不出来：$($subsetInfo.Error)（不以「没跑」当绿）"
        exit 2
    }
    Write-Host ''
    Write-Host "  行为腿执行：逐套件 npm run test:behavior -- --runTestsByPath <suite>（-i 串行由 package.json 那条提供；上面工具尾行那条 npx jest 不带 -i，不是本次的跑法 —— 同批默认并行会 flake，#2019 §7.2 注 1）" -ForegroundColor DarkGray
    Write-Host "  判据：子集跑绿；全量（CI 4 片 / -UnitGate）只看「有没有**新**红」—— 本地全量本来就有环境噪声红（#2019 §7.2 注 2）" -ForegroundColor DarkGray

    # ---- 接线腿：与全量门同一条命令（全量、-i 串行），不是第二份 jest 参数 ----
    $changedUnitStarted = Get-Date
    # ---- 发现过程证明（ADR-0052 决策 6 / 波 3a 前置 #2179）：同一条 npm 入口加 `--listTests` 现测 ----
    # 与行为腿同源：仍走 package.json 那条 `npm run test:unit`（config 路径只活在那里），只在尾部追加旗标 ——
    # 不在这里抄第二份 jest 参数（#974 的双份漂移形态）。探针输出**不落日志**：结论只有「几个」，
    # 一百多行路径进日志只会把真读数淹掉。取不到留 -1 ⇒ 机检行写 `discovered=?`，绝不补 0。
    $unitDiscovered = -1
    try {
        $unitListOut = (& npm run test:unit -- --listTests 2>&1 | Out-String)
        $unitDiscovered = @($unitListOut -split "\r?\n" | ForEach-Object { $_.Trim() } | Where-Object { $_ -and (Test-Path -LiteralPath $_) }).Count
    }
    catch {
        $unitDiscovered = -1
    }
    $unitOutput = ''
    $unitExitCode = 1
    try {
        $unitOutput = Invoke-GateLegCommand { & npm run test:unit }
        $unitExitCode = $LASTEXITCODE
    }
    catch {
        $unitOutput = "$($_.Exception.Message)"
        $unitExitCode = 1
    }
    $artUnitChanged = Write-UnitGateArtifacts -Output $unitOutput -LogPath $changedUnitLog -SummaryPath $changedUnitSummary `
        -ExitCode $unitExitCode -DurationSeconds ([int]((Get-Date) - $changedUnitStarted).TotalSeconds) `
        -LogRef '.ci-verify/test-unit-changed.log' -SummaryRef '.ci-verify/test-unit-changed-failure.txt' `
        -HeadSha $headSha -WorktreeState $worktreeState -DirtyFiles $porcelain -ProjectDir $ProjectDir -Mode changed -DiscoveredSuites $unitDiscovered
    Write-UnitGateArtifactReport -Art $artUnitChanged -LogPath $changedUnitLog -SummaryPath $changedUnitSummary

    # ---- 行为腿：只有「跑哪些套件」不同，看门狗 / 续跑 / 汇总口径全走既有实现 ----
    $changedBehaviorStarted = Get-Date
    $changedBehaviorRunner = $(if ($BehaviorRunner) { $BehaviorRunner } else { 'npm run test:behavior --' })
    $behaviorRun = $null
    try {
        $behaviorRun = Invoke-BehaviorLeg -ProjectDir $ProjectDir -Runner $changedBehaviorRunner `
            -StallSeconds $BehaviorStallSeconds -TotalTimeoutSeconds $BehaviorTotalTimeoutSeconds `
            -ResumeFrom $BehaviorResumeFrom -OnlySuites $subsetInfo.Subset
        $behaviorOutput = $behaviorRun.Output
        $behaviorExitCode = $behaviorRun.ExitCode
    }
    catch {
        # 与 -UnitGate 同形：看门狗自己炸掉不能变成一次绿跑（不给「卡住算绿」）。
        $behaviorOutput = "$($_.Exception.Message)"
        $behaviorExitCode = 1
    }
    $behaviorPlannedChanged = -1
    $behaviorCompletedChanged = -1
    $behaviorDiscoveredChanged = -1
    $behaviorStallsChanged = 0
    $behaviorStalledSuiteChanged = ''
    $behaviorStalledReasonChanged = ''
    if ($null -ne $behaviorRun) {
        $behaviorPlannedChanged = $behaviorRun.Planned
        $behaviorCompletedChanged = $behaviorRun.Completed
        $behaviorDiscoveredChanged = $(if ($null -ne $behaviorRun.Discovered) { [int]$behaviorRun.Discovered } else { -1 })
        $behaviorStallsChanged = $behaviorRun.Stalls
        $behaviorStalledSuiteChanged = $behaviorRun.StalledSuite
        $behaviorStalledReasonChanged = $behaviorRun.StalledReason
    }
    $artBehaviorChanged = Write-UnitGateArtifacts -Output $behaviorOutput -LogPath $changedBehaviorLog -SummaryPath $changedBehaviorSummary `
        -ExitCode $behaviorExitCode -Leg behavior -Mode changed `
        -DurationSeconds ([int]((Get-Date) - $changedBehaviorStarted).TotalSeconds) `
        -DiscoveredSuites $behaviorDiscoveredChanged `
        -PlannedSuites $behaviorPlannedChanged -CompletedSuites $behaviorCompletedChanged -ResumeFrom $BehaviorResumeFrom `
        -StalledSuite $behaviorStalledSuiteChanged -StalledReason $behaviorStalledReasonChanged -Stalls $behaviorStallsChanged `
        -StallLimitSeconds $BehaviorStallSeconds -LegTimeoutSeconds $BehaviorTotalTimeoutSeconds `
        -LogRef '.ci-verify/test-behavior-changed.log' -SummaryRef '.ci-verify/test-behavior-changed-failure.txt' `
        -HeadSha $headSha -WorktreeState $worktreeState -DirtyFiles $porcelain -ProjectDir $ProjectDir
    Write-UnitGateArtifactReport -Art $artBehaviorChanged -LogPath $changedBehaviorLog -SummaryPath $changedBehaviorSummary

    Write-Host ''
    Write-Host "  两腿合计 wall=$([int]((Get-Date) - $changedStarted).TotalSeconds)s（行为腿自己的 wall= 在 TEST_BEHAVIOR_CHANGED_RESULT 那行）" -ForegroundColor Yellow
    # 合成退出码：先红者胜（与全量门同一条）—— 行为腿红了不得被接线腿的绿盖掉。
    $changedExit = 0
    if ($artUnitChanged.ExitCode -ne 0) { $changedExit = $artUnitChanged.ExitCode }
    if ($artBehaviorChanged.ExitCode -ne 0 -and $changedExit -eq 0) { $changedExit = $artBehaviorChanged.ExitCode }
    if ($changedExit -eq 0 -and (Test-HeadDriftedSince -ProjectDir $ProjectDir -HeadSha $headSha)) { $changedExit = 1 }
    if ($changedExit -eq 0) { Write-Result $true '本地收口（改动子集）两腿都过：接线腿全量 + 行为腿受影响子集（子集现测，含四条兜底边）' }
    else { Write-Result $false "本地收口（改动子集）未过（exit $changedExit：接线腿 exit=$($artUnitChanged.ExitCode) / 行为腿 exit=$($artBehaviorChanged.ExitCode)）" }
    exit $changedExit
}

# ============================================================
# ③ 门本地快路径落盘模式（#1654）：与 -UnitGate 同构，但跑**并行**语义的 `test:unit:local`
#   与全量门的两处差别：① jest 不带 `-i` ⇒ 本机多核并行（CI 与 ③ 门全量的 `-i` 串行语义不动，
#   #1410 裁定）；② 机检行用独立首 token `TEST_UNIT_LOCAL_RESULT`（+ `mode=local`），
#   与全量门的 `TEST_UNIT_RESULT` 机检可判读地区分 —— 快路径的结论不会被算到全量门头上。
#   位置在 -UnitGate **之前** ⇒ 两个开关同时给时快路径优先（它本来就是给「不想等全量」的时刻用的）。
#   不进九步管线、不取 HBuilderX 锁、不碰设备；-DryRun 的「不执行任何操作」承诺同样优先于本分支。
# ============================================================
if ($UnitLocal) {
    if ($PostToPr -gt 0) {
        Write-Host '  ⚠️ -PostToPr 只在 -UnitGate（全量门）生效；本地快路径不打印证据块' -ForegroundColor DarkYellow
    }
    $localStarted = Get-Date
    $ciDir = Join-Path $ProjectDir '.ci-verify'
    $localLogPath = Join-Path $ciDir 'test-unit-local.log'
    $localSummaryPath = Join-Path $ciDir 'test-unit-local-failure.txt'
    $behaviorLocalLogPath = Join-Path $ciDir 'test-behavior-local.log'
    $behaviorLocalSummaryPath = Join-Path $ciDir 'test-behavior-local-failure.txt'
    Write-Host '=== ③ 门本地快路径（两腿）：并行单测 + 日志 +（仅红跑）失败摘要 + 机检行 ===' -ForegroundColor Cyan
    Write-Host '  命令：npm run test:unit:local + npm run test:behavior:local（两条都并行、不带 -i；全量门维持 -i 串行不动，#1410）'
    Write-Host "  日志（绿跑也落，落原文）：$localLogPath / $behaviorLocalLogPath"
    Write-Host "  摘要（只有红跑才落）：$localSummaryPath / $behaviorLocalSummaryPath"
    # 引用性两枚的取数与全量门同一条纪律（#1556）：Get-HeadSha 用共享库那份，本分支不自定义。
    . (Join-Path $PSScriptRoot 'lib\gate-common.ps1')
    $headSha = Get-HeadSha -ProjectDir $ProjectDir
    # 工作树脏净 = `git status --porcelain` 非空即 dirty（含未跟踪），与 -UnitGate 分支同形；
    # 取不到留空串 ⇒ 机检行写 `dirty=?`，不猜、也不参与任何判红路径 —— 判据仍只有 jest 那一个退出码。
    $worktreeState = ''
    # #1996：porcelain 原文另喂给失败摘要做「失败套件 ↔ 未提交改动」的启发式关联（只作可见性）；
    # `core.quotepath=false` 让中文路径原样出现（否则被 octal 转义，token 规则会失配）。
    $porcelain = @()
    try {
        $porcelain = @(& git -C $ProjectDir -c core.quotepath=false status --porcelain 2>$null | Where-Object { $_ -and $_.Trim() })
        if ($LASTEXITCODE -eq 0) { $worktreeState = $(if ($porcelain.Count -gt 0) { 'dirty' } else { 'clean' }) }
    } catch {
        $worktreeState = ''
    }
    # 跑的是 package.json 里**那两条快路径命令本身**：不在这里抄第二份 jest 参数（与 -UnitGate 同一条
    # 纪律，#974 的 pattern 双份漂移同形）—— 门与「被落盘的那一次」必须是同一个东西。
    # ---- 接线腿 ----
    $unitLocalStarted = Get-Date
    try {
        $localOutput = Invoke-GateLegCommand { & npm run test:unit:local }
    }
    catch {
        # 与 -UnitGate 同形：EAP=Stop 下原生命令写 stderr 可能抛 ⇒ 异常文本当输出继续，判定仍取退出码。
        $localOutput = "$($_.Exception.Message)"
    }
    $localExitCode = $LASTEXITCODE
    $art = Write-UnitGateArtifacts -Output $localOutput -LogPath $localLogPath -SummaryPath $localSummaryPath `
        -ExitCode $localExitCode -DurationSeconds ([int]((Get-Date) - $unitLocalStarted).TotalSeconds) `
        -LogRef '.ci-verify/test-unit-local.log' -SummaryRef '.ci-verify/test-unit-local-failure.txt' `
        -HeadSha $headSha -WorktreeState $worktreeState -DirtyFiles $porcelain -ProjectDir $ProjectDir -Mode local

    # 报告块与全量门两腿共用同一个纯展示函数（#1702）：同样的 8 行只写一份。
    Write-UnitGateArtifactReport -Art $art -LogPath $localLogPath -SummaryPath $localSummaryPath

    # ---- 行为腿（#1702；红不掐掉另一腿的判读信息，与全量门同取舍）----
    $behaviorLocalStarted = Get-Date
    try {
        $behaviorLocalOutput = Invoke-GateLegCommand { & npm run test:behavior:local }
    }
    catch {
        $behaviorLocalOutput = "$($_.Exception.Message)"
    }
    $behaviorLocalExitCode = $LASTEXITCODE
    $artBehaviorLocal = Write-UnitGateArtifacts -Output $behaviorLocalOutput -LogPath $behaviorLocalLogPath -SummaryPath $behaviorLocalSummaryPath `
        -ExitCode $behaviorLocalExitCode -DurationSeconds ([int]((Get-Date) - $behaviorLocalStarted).TotalSeconds) `
        -LogRef '.ci-verify/test-behavior-local.log' -SummaryRef '.ci-verify/test-behavior-local-failure.txt' `
        -HeadSha $headSha -WorktreeState $worktreeState -DirtyFiles $porcelain -ProjectDir $ProjectDir -Mode local -Leg behavior

    Write-UnitGateArtifactReport -Art $artBehaviorLocal -LogPath $behaviorLocalLogPath -SummaryPath $behaviorLocalSummaryPath

    Write-Host ''
    Write-Host "  两腿合计 wall=$([int]((Get-Date) - $localStarted).TotalSeconds)s（每腿自己的 wall= 在各自机检行里）"
    $localGateExit = 0
    if ($art.ExitCode -ne 0) { $localGateExit = $art.ExitCode }
    if ($artBehaviorLocal.ExitCode -ne 0 -and $localGateExit -eq 0) { $localGateExit = $artBehaviorLocal.ExitCode }
    if ($localGateExit -eq 0 -and (Test-HeadDriftedSince -ProjectDir $ProjectDir -HeadSha $headSha)) { $localGateExit = 1 }
    if ($localGateExit -eq 0) { Write-Result $true '本地快路径两腿通过（并行语义的日常环，不是 ③ 门全量；结论由退出码给出）' }
    # ⚠️ 属性引用必须走 `$($localGateExit)` 子表达式（同 -UnitGate 分支那行注释记过的坑）。
    else { Write-Result $false "本地快路径未过（先红者 exit $($localGateExit)）；③ 门全量（-UnitGate，-i 串行）另行判定" }
    exit $localGateExit
}

# ============================================================
# 全量单测门落盘模式（#1546；#1702 拆两腿）：只跑这一件事，两腿都跑完再按合成退出码退出
#   位置在 -DryRun 之后 —— `-DryRun -UnitGate` 同时给时，「不执行任何操作」那条承诺优先。
#   入口**第一行**打预期时长（#1702 验收③）：慢 ≠ 卡死，读者一开始就该知道多久算正常。
#   不进九步管线、不取 HBuilderX 锁、不碰设备 ⇒ 别的会话持锁时它照样能跑（③ 本来就不占主程序）。
# ============================================================
if ($UnitGate) {
    $gateStarted = Get-Date
    $ciDir = Join-Path $ProjectDir '.ci-verify'
    $unitLogPath = Join-Path $ciDir 'test-unit.log'
    $unitSummaryPath = Join-Path $ciDir 'test-unit-failure.txt'
    $behaviorLogPath = Join-Path $ciDir 'test-behavior.log'
    $behaviorSummaryPath = Join-Path $ciDir 'test-behavior-failure.txt'
    # ⚠️ 预期时长行必须是**入口第一行**（#1702 验收③）：读者在开始等之前就该知道「多久算正常」，
    #    而不是等十几分钟之后才怀疑卡死（#1656 的判读纪律：慢 ≠ 卡死）。数字取自 `docs/adr/0042` 的实跑记录，
    #    只在两腿都被重跑并实测时更新 —— 别拿估算改它。
    Write-Host '本次预期 ≈ 20 分钟（2026-10-18 两腿实测合计 1172 s）：先接线腿（test:unit，120 个纯逻辑 / 接线套件，≈ 1 分钟），再行为腿（test:behavior，70 个直接执行被测面的行为套件，≈ 19 分钟 —— 光 utils/mpWeixinGateResultLineBehavior.test.js 一套就约 8 分钟）；逐套件心跳行 JEST_SUITE i=… 会不断出现，但单个超长套件内静默数分钟属设计内（-i 串行，#1410），不是卡死。⚠️ 但本机已知跑不完（#2988 三次写法都跑不完）：日常别为凑读数跑它，读数以 CI `ci-summary` 为准，只在需要拼接读数时才跑' -ForegroundColor Cyan
    Write-Host "  行为腿看门狗：套件级 stall=${BehaviorStallSeconds}s（自上次输出起算）/ 腿级总超时=$(if ($BehaviorTotalTimeoutSeconds -gt 0) { "${BehaviorTotalTimeoutSeconds}s" } else { 'off' })；-BehaviorResumeFrom <i> 从第 i 个套件续跑" -ForegroundColor Cyan
    Write-Host '=== ③ 门（两腿：test:unit 接线 + test:behavior 行为）：每腿 日志 +（仅红跑）失败摘要 + 一条机检行 ===' -ForegroundColor Cyan
    Write-Host "  日志（绿跑也落，落原文）：$unitLogPath / $behaviorLogPath"
    Write-Host "  摘要（只有红跑才落）：$unitSummaryPath / $behaviorSummaryPath"
    # ---- 引用性两枚的取数（#1556）：机检行要能回答「这一行覆盖的是哪一棵树的哪个状态」。
    # Get-HeadSha 用共享库那份（`lib/gate-common.ps1` 里唯一合格的成员），本脚本不自定义；
    # dot-source 提到分支开头，于是机检行与下面 `-PostToPr` 那条评论**共用同一份取法**（先前它只在评论分支里）。
    . (Join-Path $PSScriptRoot 'lib\gate-common.ps1')
    # #1695：评论的 sha 绑定口径（lib/gate-commit.ps1）与上面同一处就位 —— 调用点不再各自算一遍。
    . (Join-Path $PSScriptRoot 'lib\gate-commit.ps1')
    $headSha = Get-HeadSha -ProjectDir $ProjectDir
    # 工作树脏净 = `git status --porcelain` 非空即 dirty（**含未跟踪**：没 `git add` 的新文件正是
    # 「head 没动而内容已经不是那份」的形态，只比 sha 会把它读成 clean）。取不到留空串 ⇒ 机检行写 `dirty=?`，
    # 不猜、也不参与任何判红路径 —— 判据仍只有 jest 那一个退出码。
    $worktreeState = ''
    # #1996：porcelain 原文另喂给失败摘要做「失败套件 ↔ 未提交改动」的启发式关联（只作可见性）；
    # `core.quotepath=false` 让中文路径原样出现（否则被 octal 转义，token 规则会失配）。
    $porcelain = @()
    try {
        $porcelain = @(& git -C $ProjectDir -c core.quotepath=false status --porcelain 2>$null | Where-Object { $_ -and $_.Trim() })
        if ($LASTEXITCODE -eq 0) { $worktreeState = $(if ($porcelain.Count -gt 0) { 'dirty' } else { 'clean' }) }
    } catch {
        $worktreeState = ''
    }
    # 跑的是 package.json 里**那一条门命令本身**：本脚本不再抄一份 jest 参数 —— 参数一旦在这里再抄一份，
    # 「门」与「被落盘的那一次」就是两个东西了（与 #974 的 pattern 双份漂移同形）。
    $unitStarted = Get-Date
    try {
        $unitOutput = Invoke-GateLegCommand { & npm run test:unit }
    }
    catch {
        # 与「单元测试」那一步同形：`$ErrorActionPreference='Stop'` 下原生命令写 stderr 可能抛 ⇒ 把异常
        # 文本当成输出继续走，判定仍取退出码（这里拿不到退出码时脚本会在 strict mode 下炸 = fail-closed）。
        $unitOutput = "$($_.Exception.Message)"
    }
    $unitExitCode = $LASTEXITCODE
    $art = Write-UnitGateArtifacts -Output $unitOutput -LogPath $unitLogPath -SummaryPath $unitSummaryPath `
        -ExitCode $unitExitCode -DurationSeconds ([int]((Get-Date) - $unitStarted).TotalSeconds) `
        -LogRef '.ci-verify/test-unit.log' -SummaryRef '.ci-verify/test-unit-failure.txt' `
        -HeadSha $headSha -WorktreeState $worktreeState -DirtyFiles $porcelain -ProjectDir $ProjectDir

    Write-UnitGateArtifactReport -Art $art -LogPath $unitLogPath -SummaryPath $unitSummaryPath

    # ---- 第二腿：行为（test:behavior）----
    # **无论第一腿红绿都要跑**：③ 门是「两腿都绿」，不是「第一腿红就停」—— 停在第一腿会把「没跑」
    # 读成「这一半没问题」，正是本票要防的形态。行为腿的每行 `JEST_SUITE i=…/N` 就是串行下的进度心跳
    # （`-i` 不动，#1410 裁定不变；单个套件内部仍可能长静默，故入口第一行要写预期时长）。
    $behaviorStarted = Get-Date
    # 行为腿的执行器：默认就是 package.json 里那一条（只在尾部追加 `--runTestsByPath`），
    # 不在本文件抄第二份 jest 参数（#974）；`-BehaviorRunner` 只给假 jest / 排障用。
    $behaviorRunner = $(if ($BehaviorRunner) { $BehaviorRunner } else { 'npm run test:behavior --' })
    $behaviorRun = $null
    try {
        $behaviorRun = Invoke-BehaviorLeg -ProjectDir $ProjectDir -Runner $behaviorRunner `
            -StallSeconds $BehaviorStallSeconds -TotalTimeoutSeconds $BehaviorTotalTimeoutSeconds `
            -ResumeFrom $BehaviorResumeFrom
        $behaviorOutput = $behaviorRun.Output
        $behaviorExitCode = $behaviorRun.ExitCode
    }
    catch {
        # 与第一腿同形：EAP=Stop 下原生命令写 stderr / 参数越界都可能抛 ⇒ 异常文本当输出继续，
        # 但结论**非绿**：看门狗自己炸掉不能变成一次绿跑（不给「卡住算绿」）。
        $behaviorOutput = "$($_.Exception.Message)"
        $behaviorExitCode = 1
    }
    $behaviorPlanned = -1
    $behaviorCompleted = -1
    $behaviorStalls = 0
    $behaviorStalledSuite = ''
    $behaviorStalledReason = ''
    if ($null -ne $behaviorRun) {
        $behaviorPlanned = $behaviorRun.Planned
        $behaviorCompleted = $behaviorRun.Completed
        $behaviorStalls = $behaviorRun.Stalls
        $behaviorStalledSuite = $behaviorRun.StalledSuite
        $behaviorStalledReason = $behaviorRun.StalledReason
    }
    $artBehavior = Write-UnitGateArtifacts -Output $behaviorOutput -LogPath $behaviorLogPath -SummaryPath $behaviorSummaryPath `
        -ExitCode $behaviorExitCode -Leg behavior -DurationSeconds ([int]((Get-Date) - $behaviorStarted).TotalSeconds) `
        -PlannedSuites $behaviorPlanned -CompletedSuites $behaviorCompleted -ResumeFrom $BehaviorResumeFrom `
        -StalledSuite $behaviorStalledSuite -StalledReason $behaviorStalledReason -Stalls $behaviorStalls `
        -StallLimitSeconds $BehaviorStallSeconds -LegTimeoutSeconds $BehaviorTotalTimeoutSeconds `
        -LogRef '.ci-verify/test-behavior.log' -SummaryRef '.ci-verify/test-behavior-failure.txt' `
        -HeadSha $headSha -WorktreeState $worktreeState -DirtyFiles $porcelain -ProjectDir $ProjectDir
    Write-UnitGateArtifactReport -Art $artBehavior -LogPath $behaviorLogPath -SummaryPath $behaviorSummaryPath

    Write-Host ''
    Write-Host "  两腿合计 wall=$([int]((Get-Date) - $gateStarted).TotalSeconds)s（每腿自己的 wall= 在各自机检行里）" -ForegroundColor Yellow
    # 合成退出码：**先红者胜** —— 哪一腿红都算红（不让后一腿的绿盖掉前一腿的红），两腿都绿才是 0。
    $gateExit = 0
    if ($art.ExitCode -ne 0) { $gateExit = $art.ExitCode }
    if ($artBehavior.ExitCode -ne 0 -and $gateExit -eq 0) { $gateExit = $artBehavior.ExitCode }
    if ($gateExit -eq 0 -and (Test-HeadDriftedSince -ProjectDir $ProjectDir -HeadSha $headSha)) { $gateExit = 1 }
    if ($gateExit -eq 0) { Write-Result $true '③ 门两腿都过（接线 test:unit + 行为 test:behavior；结论由两条机检行的 exit= 给出，摘要只在红跑产出）' }
    # ⚠️ 属性引用必须走 `$($art.ExitCode)` 子表达式：双引号里的 `$art.ExitCode` **不展开属性** ——
    #    PowerShell 把 `$art` 整个 ToString 再接一串字面量 `.ExitCode`（2026-10-05 真链路实测：终端打出
    #    `exit @{ResultLine=…; ExitCode=1; …}.ExitCode`）。这里同样用子表达式报两腿各自的退出码。
    else { Write-Result $false "③ 门未过（exit $gateExit：接线腿 exit=$($art.ExitCode) / 行为腿 exit=$($artBehavior.ExitCode)）" }

    if ($PostToPr -gt 0) {
        # sha 的取法只有一份：分支开头 dot-source 共享库并取 `$headSha`（#1556 之前这里才 dot-source，
        # 于是机检行根本没有 sha，只有评论正文那行 `- commit:` 有）。评论侧仍走
        # `Publish-UnitGateComment` 内部同一条 `Get-HeadSha` —— 同一个函数、同一个仓库，不是第二份取法。
        $summaryText = ''
        if ($art.SummaryPath -and (Test-Path -LiteralPath $art.SummaryPath)) {
            $summaryText = [System.IO.File]::ReadAllText($art.SummaryPath, [System.Text.Encoding]::UTF8)
        }
        # 两腿各自的红摘要都贴：评论是 `.ci-verify/` 消失之后唯一还读得到「刚才哪个红了」的出口。
        $behaviorSummaryText = ''
        if ($artBehavior.SummaryPath -and (Test-Path -LiteralPath $artBehavior.SummaryPath)) {
            $behaviorSummaryText = [System.IO.File]::ReadAllText($artBehavior.SummaryPath, [System.Text.Encoding]::UTF8)
        }
        Publish-UnitGateComment -PrNumber $PostToPr -ResultLine $art.ResultLine `
            -LogRelative '.ci-verify/test-unit.log' -BehaviorResultLine $artBehavior.ResultLine `
            -BehaviorLogRelative '.ci-verify/test-behavior.log' -SummaryText $summaryText `
            -BehaviorSummaryText $behaviorSummaryText -ProjectDir $ProjectDir
    }
    exit $gateExit
}

# ============================================================
# Step 1: 级别判定
#   提前到环境检测之前 —— 「要不要 HBuilderX / 设备」取决于级别与 -Compile，
#   而 Q-A（quick 且未 -Compile）**既不需要主程序也不需要设备**，若仍走
#   Test-BuildEnv 就会去取 HBuilderX 互斥锁 ⇒ 别的会话持锁时「秒级」变「等 120 秒后 exit 2」。
# ============================================================
Write-Step 1 9 '级别判定'
. (Join-Path $PSScriptRoot 'lib\level-detect.ps1')
$levelResult = Get-DetectLevel -ProjectDir $ProjectDir -ForceLevel $Level
$detectedLevel = $levelResult.Level
$levelIcon = switch ($detectedLevel) { 'quick' { '🟢' } 'standard' { '🟡' } 'full' { '🔴' } }
Write-Result $true "$levelIcon $detectedLevel — $($levelResult.Reason)"

# 本次是否需要 HBuilderX / 设备（Q-A 不需要）
$needsHx = ($detectedLevel -ne 'quick') -or $Compile
$quickTier = ''
if ($detectedLevel -eq 'quick') {
    $quickTier = if ($Compile) { 'Q-B 编译诊断' } else { 'Q-A 静态守护' }
}

# ============================================================
# Step 2: 环境检测（按需求分级）
# ============================================================
Write-Step 2 9 '环境检测'
. (Join-Path $PSScriptRoot 'lib\env-check.ps1')
if ($needsHx) {
    $envResult = Test-BuildEnv -ProjectDir $ProjectDir -Device $Device -HxWaitSeconds 120
    if (-not $envResult.Ok) {
        Write-Result $false $envResult.Error
        exit 2
    }
    Write-Result $true "设备 $($envResult.Device) 在线，HBuilderX cli 可用"
    $Device = $envResult.Device
}
else {
    $envResult = Test-StaticEnv -ProjectDir $ProjectDir
    if (-not $envResult.Ok) {
        Write-Result $false $envResult.Error
        exit 2
    }
    Write-Result $true "$quickTier：只验 git + 项目根（不取锁、不要求设备）"
}

# ============================================================
# Step 3: 单元测试
# ============================================================
Write-Step 3 9 '单元测试'
# ⚠️ pattern 取自**唯一真源** `lib\contract-tests.ps1`，本文件**不得**再抄一份自己的字面量
#    （曾有第二份、且与 test-compile 的那份漂移：少了 hxRun/hxTimingBehavior/hxError，
#     而步骤 3 先跑且失败即 exit 1 ⇒ 实际门禁是**更窄的那份**）。守护：contractTestPatternBehavior.test.js
# ⚠️ config 用 `jest.config.all.js`（#1702 拆腿）：pattern 命中的套件横跨接线 / 行为两腿，
#    而单腿 config 只认自己那一半 —— 拿 unit 腿的 config 跑行为套件，jest 会当它**不存在**
#    （0 套件，看着像「这个 token 没守护」，正是本文件最恨的静默漂移形态）。
. (Join-Path $PSScriptRoot 'lib\contract-tests.ps1')
$testPattern = Get-ContractTestPattern
try {
    # jest 30 把 CLI 选项 `--testPathPattern` 改名为 `--testPathPatterns`（旧名直接报错退出）。
    $testOutput = & npx jest --config jest.config.all.js -i --testPathPatterns $testPattern --forceExit 2>&1 | Out-String
}
catch {
    $testOutput = "$($_.Exception.Message)"
}
# 先固化成变量：下面要**调一个函数**（内部有 New-Item / [IO.File] 等托管调用），而 `$LASTEXITCODE`
# 只由原生命令更新 —— 现在没事，但「判据依赖一个可能被后续代码改写的自动变量」正是本仓防的形态。
$testExitCode = $LASTEXITCODE
# ---- 失败摘要落盘（#1526）----
# 为什么放在这里：本次 jest 的完整输出**只活在内存里**，`exit 1` 一执行就随进程蒸发 ⇒ 想知道
# 「哪一条红、为什么红」只能重跑（#1472 先例：六遍合计 2,140.466 秒）。
# **绿跑不落**由 `New-TestFailureSummary` 自身保证（`ExitCode=0` ⇒ 直接返回、不碰文件系统）——
# 把这条口径放进被守护执行的单元里，而不是只靠调用点「恰好写在 if 里」。
# 摘要是**人读出口，不作门禁输入**：下面判定仍然只看 `$testExitCode`。
$failSummaryPath = Join-Path $ProjectDir '.ci-verify\dev-finish-test-failure.txt'
$failSummary = $null
try {
    $failSummary = New-TestFailureSummary -Output $testOutput -Path $failSummaryPath -ExitCode $testExitCode
}
catch {
    # 摘要落盘失败**不能**改变门的结果：判据仍是单元测试的退出码（fail-closed 的方向是「照旧判红」）
    Write-Host "  ⚠️ 失败摘要未落盘：$($_.Exception.Message)" -ForegroundColor DarkYellow
}
if ($testExitCode -ne 0) {
    Write-Result $false "单元测试失败（exit code $testExitCode）"
    if ($failSummary) {
        Write-Host "  失败摘要（$($failSummary.Bytes) 字节，人读，不作门禁输入）：$($failSummary.Path)" -ForegroundColor Yellow
        if (@($failSummary.Missing).Count -gt 0) {
            # 没抓到东西就明说没抓到 —— 不许产出一份「看着像摘要、其实空的」文件还不吭声
            Write-Host "  ⚠️ 摘要缺字段：$(@($failSummary.Missing) -join '、')（输出形态可能变了，需人工看完整输出）" -ForegroundColor DarkYellow
        }
    }
    exit 1
}
Write-Result $true '单元测试通过'

# ============================================================
# 临界区：步骤 4-6 一次持锁（A-3）
#   HBuilderX 是单实例串行资源；且部署与截图共享设备状态，
#   中途被别的会话 launch 插进来会截到别人的页面。
# ============================================================
. (Join-Path $PSScriptRoot 'lib\hx-busy.ps1')
$hxLog = Join-Path $ProjectDir '.ci-verify\dev-finish.log'
New-Item -ItemType Directory -Force -Path (Split-Path -Parent $hxLog) | Out-Null

Write-Host ''
if ($needsHx) {
    Write-Host '>>> 进入 HBuilderX 锁临界区（步骤 4-6）' -ForegroundColor DarkGray
    # 取锁：忙就等（上限 $HxWaitSeconds），超时 ⇒ exit 2 且**不抢占、不 kill**
    $null = Wait-HxFree -CliExe $envResult.CliPath -TimeoutSeconds $HxWaitSeconds -LogPath $hxLog
    # 交接给子脚本（子进程会继承该 env；父持锁时子脚本不再自己加锁 ⇒ 避免自死锁）
    Set-HxLockOwnerEnv
}
else {
    # Q-A 不碰 HBuilderX ⇒ **不取锁**（否则别的会话持锁时这里会白等，把秒级变分钟级）
    Write-Host ">>> $quickTier：不取 HBuilderX 锁（本路径不使用主程序）" -ForegroundColor DarkGray
}

$screenshotResult = $null
$deployResult = $null

try {
    # ===== Step 4: 编译 =====
    Write-Step 4 9 '编译'
    . (Join-Path $PSScriptRoot 'lib\test-compile.ps1')
    $compileResult = Invoke-TestAndCompile -Level $detectedLevel -ProjectDir $ProjectDir -CliPath $envResult.CliPath -SkipTests -QuickCompile:$Compile -HxRunTimeoutSeconds $HxRunTimeoutSeconds
    if (-not $compileResult.Ok) {
        Write-Result $false "$($compileResult.Step) 失败: $($compileResult.Error)"
        exit 1
    }
    if ($detectedLevel -eq 'quick' -and -not $Compile) {
        Write-Result $true "$quickTier：契约测试已过；**未做编译诊断**（需要编译请加 -Compile）"
    }
    elseif ($detectedLevel -eq 'quick') {
        Write-Result $true "编译期诊断为空（hx-run -CompileOnly，未占设备）"
    }
    else {
        Write-Result $true "编译门通过（$($compileResult.CompileResult)）"
    }

    # ===== Step 5: 部署 =====
    Write-Step 5 9 '部署'
    . (Join-Path $PSScriptRoot 'lib\build-deploy.ps1')
    $deployResult = Invoke-BuildAndDeploy -CliPath $envResult.CliPath -Device $Device -ProjectDir $ProjectDir -Level $detectedLevel -RunTimeoutSeconds $HxRunTimeoutSeconds
    if (-not $deployResult.Ok) {
        Write-Result $false "部署失败: $($deployResult.Error)"
        exit 1
    }
    if ($deployResult.Deployed) {
        Write-Result $true "已到设备（耗时 $($deployResult.Duration)s）"
    }
    else {
        Write-Host "  ⏭️ 未部署：$($deployResult.Reason)" -ForegroundColor Gray
    }
    if ($deployResult.ManifestRestored) { Write-Host '  📝 manifest.json 已还原' -ForegroundColor Yellow }
    if ($deployResult.PagesRestored) { Write-Host '  📝 pages.json 已还原' -ForegroundColor Yellow }

    # ===== Step 6: 截图 =====
    Write-Step 6 9 '自动截图'
    if ($detectedLevel -eq 'quick') {
        Write-Host '  ⏭️ 快速模式未部署到设备，截图无意义 ⇒ 跳过' -ForegroundColor Gray
    }
    else {
        . (Join-Path $PSScriptRoot 'lib\auto-screenshot.ps1')
        $screenshotResult = Invoke-AutoScreenshot -Device $Device -CliPath $envResult.CliPath `
            -ProjectDir $ProjectDir -MaxPages $MaxScreenshotPages `
            -RunStartedAt $started
        if ($screenshotResult.Ok) {
            Write-Result $true "$($screenshotResult.Screenshots.Count) 页截图完成（$($screenshotResult.Screenshots -join ', ')）"
        }
        else {
            Write-Result $false "截图未通过: $($screenshotResult.Error)"
            exit 1
        }
    }
} finally {
    # 收尾**无条件**执行：断言失败 / exit / 异常都走这里
    # 只有真取过锁的路径才需要释放（Q-A 从未取锁，Release-HxLock 本就是 no-op，但仍显式分流以免误读）
    if ($needsHx) {
        Clear-HxLockOwnerEnv
        Release-HxLock
        Write-Host '>>> 已退出锁临界区' -ForegroundColor DarkGray
    }
}

# ============================================================
# Step 7: 截图对比（🟡🔴）
# ============================================================
$diffResult = $null
$evidenceResult = $null

Write-Step 7 9 '截图对比'
if ($detectedLevel -eq 'quick') {
    Write-Host '  ⏭️ 快速模式，跳过对比' -ForegroundColor Gray
}
else {
    . (Join-Path $PSScriptRoot 'lib\screenshot-diff.ps1')
    # 「本轮产物」的起点 = **本脚本开头那一个** `$started`（与步骤 6 传下去的**同一个**值）。
    # 不在这里另取 `Get-Date`：目录从不清理、文件名按页名固定，两个判据各取一次会漂 ——
    # 早取的那次会把本轮刚落的截图误判成陈旧（issue #1158）。
    $diffResult = Compare-ScreenshotBaseline -ProjectDir $ProjectDir -UpdateBaseline:$UpdateBaseline `
        -PixelThreshold $PixelThreshold -IgnoreTopRows $IgnoreTopRows -IgnoreBottomRows $IgnoreBottomRows `
        -RunStartedAt $started
    # 判据与文案的**单点真源**是 lib/screenshot-gate.ps1 的 Get-PngDiffVerdict（纯函数、被
    # utils/screenshotDiffBehavior.test.js 真跑并成对断言「无变化⇒绿 / 有变化⇒红」）。
    # 这里只负责**执行**它给出的动作 —— 2026-09-18（#1139）之前这段是 `Write-Host` 一行黄字就完事，
    # 没有 Write-Result、没有 exit ⇒ **永不 fail**（本仓三个「永远绿」先例之一）。
    $verdict = Get-PngDiffVerdict -DiffResult $diffResult -UpdateBaseline:$UpdateBaseline

    $fallbackReasons = @($diffResult.Fallback | Where-Object { -not [string]::IsNullOrWhiteSpace([string]$_) })
    if (-not $diffResult.PixelRan -and $fallbackReasons.Count -gt 0) {
        # 像素层一次都没跑成（node 不在 / 全是非 PNG）⇒ 必须**说出来**，不许静默当 MD5 用
        Write-Host "  ⚠️ 本轮未走像素层（MD5 回退）：$($fallbackReasons -join '; ')" -ForegroundColor Yellow
    }

    # 被跳过的陈旧残留（issue #1158）：目录从不清理，上一轮失败运行的图会被算进「页数 / 变化数」。
    # 跳过是**有意的**，但必须**可见** —— 静默丢弃 = 另一种假绿（照实打出来，且已进返回对象）。
    $staleSkipped = @($diffResult.SkippedStale)
    if ($staleSkipped.Count -gt 0) {
        $staleNames = @($staleSkipped | ForEach-Object { $_.Name })
        Write-Host "  ⏭️ 跳过 $($staleSkipped.Count) 张非本轮产物（早于本轮运行起点）：$($staleNames -join ', ')" -ForegroundColor DarkYellow
        foreach ($s in $staleSkipped) {
            Write-Host "     · $($s.Name)（$($s.Side) 侧陈旧）" -ForegroundColor DarkGray
        }
    }

    # 首次运行 ⇒ 以本轮截图建立基线：这一条把「基线目录永远是空的」那个死循环直接掐掉
    # （ADR-0008:419 记的坑：旧实现只在 -UpdateBaseline 下填基线，于是每轮都把全部页面判成「新增」）。
    if ($verdict.Action -eq 'write-baseline') {
        $srcDir = Join-Path $ProjectDir '.ci-verify\screenshots'
        $dstDir = Join-Path $ProjectDir '.ci-verify\baseline'
        New-Item -ItemType Directory -Force -Path $dstDir | Out-Null
        foreach ($png in @(Get-ChildItem -Path $srcDir -Filter '*.png' -File)) {
            Copy-Item -LiteralPath $png.FullName -Destination (Join-Path $dstDir $png.Name) -Force
        }
    }

    Write-Result $verdict.Ok $verdict.Message
    if (-not $verdict.Ok) {
        Write-Host '     出路①：确认是有意改动 ⇒ 重跑并加 -UpdateBaseline（刷新基线）' -ForegroundColor Yellow
        Write-Host '     出路②：若是噪声/误改 ⇒ 修回后重跑；勿用 -UpdateBaseline 把红盖成绿' -ForegroundColor Yellow
        exit $verdict.ExitCode
    }
}

# ============================================================
# Step 8: 生成证据（🟡🔴）
# ============================================================
Write-Step 8 9 '生成证据'
if ($detectedLevel -eq 'quick') {
    Write-Host '  ⏭️ 快速模式，无需写证据' -ForegroundColor Gray
}
else {
    . (Join-Path $PSScriptRoot 'lib\evidence-gen.ps1')
    $evidenceResult = New-Evidence -Level $detectedLevel `
        -CompileResult $compileResult.CompileResult `
        -ScreenshotDiff $diffResult.Diff `
        -ScreenshotChangedCount $diffResult.ChangedCount `
        -ProjectDir $ProjectDir
    if ($evidenceResult.Generated) {
        Write-Result $true "已写入 $($evidenceResult.Path)"
    }
    else {
        Write-Result $false '证据生成失败'
    }
}

# ============================================================
# Step 9: 还原配置
# ============================================================
Write-Step 9 9 '还原配置'
if ($deployResult -and ($deployResult.ManifestRestored -or $deployResult.PagesRestored)) {
    Write-Result $true '配置文件已还原'
}
else {
    Write-Result $true '配置文件未被改脏'
}

# ============================================================
# 能力面提示（ADR-0016 ①b）：**只做提示、不判红**
#   口径真源 scripts/lib/capability-surface.ps1（路径白名单 + 原生能力调用点扫描）。
#   不进 `pr-evidence` 的判红路径、不影响本脚本退出码 —— 判错的代价是「看一眼」，不是「门红」。
#   位置：步骤 9 之后、摘要之前 —— 收口的人先看到「要不要人签 ①b」，再读下面的证据段建议句。
# ============================================================
. (Join-Path $PSScriptRoot 'lib\capability-surface.ps1')
Write-Host ''
Write-Host '========================================' -ForegroundColor DarkCyan
Write-Host '  能力面（ADR-0016 ①b）' -ForegroundColor Cyan
Write-Host '========================================' -ForegroundColor DarkCyan
foreach ($line in @(Format-CapabilityHint -ChangedFiles @($levelResult.ChangedFiles) -ProjectDir $ProjectDir)) {
    Write-Host $line
}

# ============================================================
# 摘要
# ============================================================
$totalSeconds = [int]((Get-Date) - $started).TotalSeconds
$minutes = [int]($totalSeconds / 60)
$seconds = $totalSeconds % 60

Write-Host ''
Write-Host '========================================' -ForegroundColor Green
Write-Host "  dev:finish 完成！总耗时 $minutes 分 $seconds 秒" -ForegroundColor Green
Write-Host "  级别: $levelIcon $detectedLevel" -ForegroundColor Green
if ($deployResult) { Write-Host "  部署: $(if ($deployResult.Deployed) { '已到设备' } else { '未部署' })" -ForegroundColor Green }
Write-Host '========================================' -ForegroundColor Green

if ($evidenceResult -and $evidenceResult.Generated) {
    Write-Host ''
    Write-Host '📋 验收证据已生成，粘贴到 PR 正文的 ## 验收证据 段：' -ForegroundColor Cyan
    Write-Host $evidenceResult.Content
}
elseif ($detectedLevel -eq 'quick') {
    Write-Host ''
    # 2026-09-16（#1037）：旧文案「免（低风险运行时面：仅 .uvue 样式/文案改动）」把两个口径混成一个
    # （「低风险运行时面」在 ADR-0008 里恰是「**无 .uvue**」的 .uts 改动），对 `.uvue` 改动照它写正文
    # 会被 `pr-evidence` 判红。建议句的**单点真源**放在 level-detect.ps1 的 Get-QuickEvidenceHint
    # （纯函数、有运行期断言 G7），这里只负责打印。
    Write-Host "📝 快速模式（本地）：$(Get-QuickEvidenceHint -ChangedFiles @($levelResult.ChangedFiles))" -ForegroundColor Gray
}

exit 0
