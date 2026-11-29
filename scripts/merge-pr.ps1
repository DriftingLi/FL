# 合并 PR 的唯一入口（#2993）：判据是**远端状态**，不是命令退出码。
#
# 为什么存在：`gh pr merge --squash --delete-branch` 在本机是必然非零的复合命令 ——
# 主树 D:\FL 常驻 master，`--delete-branch` 删本地分支时会
# `fatal: 'master' is already used by worktree at 'D:/FL'`，而服务端**已经合并成功**。
# 2026-11-29 一天连中四次（#2985 / #2987 / #2989 / #2991），每次都有人（或 agent）
# 以为合并失败去重跑。判据口径见 docs/agents/release.md「收尾的三个状态分开查」。
#
# 本脚本**只做阶段 A：合并 + 断言**。阶段 B（拆树 / 删本地分支 / 清远端残留）仍然走
# `scripts/dev-close.ps1 -Task <票号>` 与 `check-branch-residue.ps1`，这里不碰 ——
# 不是为了再造一个万能入口，而是把「远端已合并」这个事实变成机器读数。
#
# 用法：pwsh -NoProfile -File scripts/merge-pr.ps1 -Pr 2994
#       pwsh -NoProfile -File scripts/merge-pr.ps1 -Pr 2994 -WaitSeconds 120
#       pwsh -NoProfile -File scripts/merge-pr.ps1 -Pr 2994 -DryRun     # 只看现状，不合并
#
# 退出码：0 = 远端 state=MERGED 且 mergeCommit 存在；1 = 未合并（打印真实状态）；2 = 用法/环境错误。
param(
  [Parameter(Mandatory = $true)][int]$Pr,
  [string]$Repo = 'DriftingLi/FL',
  [int]$WaitSeconds = 60,
  [switch]$DryRun
)

$ErrorActionPreference = 'Stop'
# 本机控制台是 GBK：gh 的 stdout 是 UTF-8，先钉住解码再 ConvertFrom-Json（#1853 同族）。
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$OutputEncoding = [System.Text.Encoding]::UTF8

function Get-PrState {
  $raw = & gh pr view $Pr --repo $Repo --json state,mergeCommit,mergeStateStatus,headRefName 2>&1 | Out-String
  if ($LASTEXITCODE -ne 0) {
    throw "读不到 PR #$Pr 的状态：$($raw.Trim())"
  }
  return $raw | ConvertFrom-Json
}

function Show-Result($st) {
  $sha = if ($st.mergeCommit) { $st.mergeCommit.oid } else { '' }
  if ($st.state -eq 'MERGED' -and $sha) {
    Write-Host ("MERGE_RESULT ok pr={0} commit={1} head={2}" -f $Pr, $sha.Substring(0, [Math]::Min(7, $sha.Length)), $st.headRefName)
    Write-Host '  远端已合并 —— 不要重跑合并（重跑只会再触发一次本地删除失败）。'
    Write-Host ("  阶段 B（本地/工作树）：pwsh scripts/dev-close.ps1 -Task <票号> -Yes")
    return 0
  }
  Write-Host ("MERGE_RESULT fail pr={0} state={1} mergeStateStatus={2} head={3}" -f $Pr, $st.state, $st.mergeStateStatus, $st.headRefName)
  Write-Host '  远端未合并 —— 先看 GitHub 上的阻塞项（检查未绿 / 冲突 / 需要人审），不要把它当成本地清理问题。'
  return 1
}

$before = Get-PrState
if ($before.state -eq 'MERGED') {
  # #2990 硬口径：已 MERGED 就只核实、不重跑。
  Write-Host '  该 PR 已是 MERGED，按口径不重跑合并，只核实。'
  exit (Show-Result $before)
}

if ($DryRun) {
  Write-Host ("DryRun：state={0} mergeStateStatus={1}（未执行合并）" -f $before.state, $before.mergeStateStatus)
  exit 0
}

# 合并本身：捕获输出但**不以退出码作结论**（本地删除失败是常态，远端合并可能已成功）。
$mergeOut = & gh pr merge $Pr --repo $Repo --squash --delete-branch 2>&1 | Out-String
$mergeCode = $LASTEXITCODE
if ($mergeCode -ne 0) {
  Write-Host ("gh pr merge 返回 {0}（不作为结论，下面只认远端状态）：" -f $mergeCode)
  Write-Host ($mergeOut.Trim() -replace '(?m)^', '  ')
}

# 轮询收敛：合并是异步的，state 可能短暂停在 OPEN。
$deadline = (Get-Date).AddSeconds([Math]::Max($WaitSeconds, 0))
$st = Get-PrState
while ($st.state -ne 'MERGED' -and (Get-Date) -lt $deadline) {
  Start-Sleep -Seconds 3
  $st = Get-PrState
}

exit (Show-Result $st)
