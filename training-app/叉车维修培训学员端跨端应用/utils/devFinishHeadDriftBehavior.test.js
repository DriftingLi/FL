/**
 * Test-HeadDriftedSince 的 fail-closed 行为守护 —— 2026-12-15（P0 复核）
 *
 * 旧实现：`if ($now -and $HeadSha -and $now -ne $HeadSha) { return $true }`，取不到 SHA 时返回 `$false`
 * （= 未漂移）。调用方只在 `$true` 时把门判红 ⇒ 一次 `git rev-parse` 失败（空 SHA）就静默变成「通过」。
 * 新：开始或结束任一侧取不到 SHA ⇒ 无法证明读数绑定到同一棵树 ⇒ 判红（返回 `$true`）。
 *
 * 函数从 scripts/dev-finish.ps1 **原文抽取**（不复制算法），用假 Get-HeadSha 驱动真函数：
 *   D1 `$now` 为空、开始 SHA 有值 ⇒ True（旧 False）
 *   D2 开始 SHA 为空、`$now` 有值 ⇒ True（旧 False）
 *   D3 两侧相同 ⇒ False（不误伤）
 *   D4 两侧不同 ⇒ True（原有漂移判据还在）
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { encodeCommand } = require('./probeSpawn.js');
const { readText } = require('./utsHarness');

const ROOT = path.join(__dirname, '..');
const DEV_FINISH = path.join(ROOT, 'scripts', 'dev-finish.ps1');

function psArgs(extra) {
  const args = ['-NoProfile', '-NonInteractive'];
  if (process.platform === 'win32') args.push('-ExecutionPolicy', 'Bypass', '-OutputFormat', 'Text');
  return args.concat(extra);
}

/** 从文件原文按花括号配平抽出同名 PowerShell 函数（找不到或不闭合一律抛错，fail-closed）。 */
function extractFunction(src, name) {
  const start = src.indexOf(`function ${name} {`);
  if (start === -1) throw new Error(`找不到函数 ${name}`);
  let depth = 0;
  for (let i = src.indexOf('{', start); i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') {
      depth--;
      if (depth === 0) return src.slice(start, i + 1);
    }
  }
  throw new Error(`函数 ${name} 花括号未闭合`);
}

const fnText = extractFunction(readText(DEV_FINISH), 'Test-HeadDriftedSince');

function runDrift(nowSha, startSha) {
  const script = [
    '$ErrorActionPreference = "Stop"',
    'function Get-HeadSha { param([string]$ProjectDir) return $env:FAKE_NOW }',
    fnText,
    'Write-Output ("DRIFT=" + (Test-HeadDriftedSince -ProjectDir "x" -HeadSha $env:FAKE_START))',
  ].join('\n');
  const out = execFileSync('pwsh', psArgs(['-EncodedCommand', encodeCommand(script)]), {
    encoding: 'utf8',
    timeout: 120000,
    windowsHide: true,
    env: { ...process.env, FAKE_NOW: nowSha, FAKE_START: startSha },
  });
  const m = String(out).match(/^DRIFT=(.*)$/m);
  if (!m) throw new Error(`探针没有输出 DRIFT 行：\n${out}`);
  return m[1].trim();
}

describe('Test-HeadDriftedSince：取不到 SHA 必须判未过（2026-12-15）', () => {
  it('D1: 结束时取不到 SHA（$now 空）⇒ 判红', () => {
    expect(runDrift('', 'abc1234')).toBe('True');
  });

  it('D2: 开始时取不到 SHA（$HeadSha 空）⇒ 判红', () => {
    expect(runDrift('abc1234', '')).toBe('True');
  });

  it('D3: 两侧 SHA 相同 ⇒ 不判红', () => {
    expect(runDrift('abc1234', 'abc1234')).toBe('False');
  });

  it('D4: 两侧 SHA 不同 ⇒ 判红（原有漂移判据还在）', () => {
    expect(runDrift('def5678', 'abc1234')).toBe('True');
  });
});
