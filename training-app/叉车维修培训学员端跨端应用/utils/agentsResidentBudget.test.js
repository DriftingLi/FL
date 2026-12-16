/**
 * 常驻层预算的**接线守护**（#2992）：本地提交闸与 CI 的 L1 共用同一份定义
 *
 * 守三件事：
 *   ① 上限只有一个来源（`utils/agentsResidentBudget.js`），不被第二处字面量悄悄改写；
 *   ② 计数口径 = EOL 归一后的 UTF-16 码元数（与 L1 原判据一致，Windows CRLF 不加长）；
 *   ③ `scripts/check-resident-budget.cjs` 的判定可用：超 1 字符即红且消息含实际值/上限/超出量、
 *      恰好等于上限放行，且 `.githooks/pre-commit` 确实把它挂在该文件上。
 *
 * 直接 require CLI 的 `main()` 取退出码，不起子进程
 * （判据是 `scripts/lib/guard-split.js` 的「代码级执行」——本套件不执行被测管线）。
 *
 * **分类**：接线守护 ⇒ 不构成 ③ 行为证据。
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const { RESIDENT_MAX, residentChars, checkResident } = require('./agentsResidentBudget');
const { normalizeEol } = require('./utsHarness');

const ROOT = path.join(__dirname, '..');
const REPO = path.join(ROOT, '..', '..');
const CLI = path.join(REPO, 'scripts', 'check-resident-budget.cjs');
const HOOK = path.join(REPO, '.githooks', 'pre-commit');

const { judge, main } = require(CLI);

const tmpFiles = [];
function writeTmp(text) {
  const p = path.join(os.tmpdir(), `resident-budget-${process.pid}-${tmpFiles.length}.md`);
  fs.writeFileSync(p, text, 'utf8');
  tmpFiles.push(p);
  return p;
}

/** 跑一次 main，返回退出码与它打印的内容（不落真实 stdio） */
function runCli(argv) {
  const out = [];
  const err = [];
  const log = jest.spyOn(console, 'log').mockImplementation((m) => out.push(String(m)));
  const error = jest.spyOn(console, 'error').mockImplementation((m) => err.push(String(m)));
  try {
    const code = main(argv);
    return { code, out: out.join('\n'), err: err.join('\n') };
  } finally {
    log.mockRestore();
    error.mockRestore();
  }
}

afterAll(() => {
  for (const p of tmpFiles) fs.rmSync(p, { force: true });
});

describe('常驻预算：定义与口径', () => {
  test('上限钉在 5000（ADR-0087 二轮下放后只降不升）', () => {
    expect(RESIDENT_MAX).toBe(5000);
  });

  test('计数先归一 CRLF 再算长度，与 shared reader 同口径', () => {
    const text = 'a\r\nb\r\n';
    expect(residentChars(text)).toBe(4);
    expect(residentChars(text)).toBe(normalizeEol(text).length);
  });

  test('边界：恰好 5000 不超，5001 超 1', () => {
    expect(checkResident('x'.repeat(5000))).toEqual({ chars: 5000, max: 5000, over: 0 });
    expect(checkResident('x'.repeat(5001)).over).toBe(1);
  });
});

describe('常驻预算：判定与读数', () => {
  test('恰好等于上限 ⇒ 退出码 0', () => {
    const r = runCli(['--file', writeTmp('x'.repeat(5000)), '--print']);
    expect(r.code).toBe(0);
    expect(r.out).toContain('常驻 5000 字符 / 上限 5000');
  });

  test('超 1 字符 ⇒ 退出码 1，消息含实际值 / 上限 / 超出量', () => {
    const r = runCli(['--file', writeTmp('x'.repeat(5001))]);
    expect(r.code).toBe(1);
    expect(r.err).toContain('5001');
    expect(r.err).toContain('上限 5000');
    expect(r.err).toContain('超出 1');
  });

  test('CRLF 不虚增：5000 字符 + CRLF 换行仍放行', () => {
    const lines = `${'x'.repeat(99)}\r\n`.repeat(50); // 50 × 100 = 5000 字符（归一后）
    const r = runCli(['--file', writeTmp(lines), '--print']);
    expect(r.code).toBe(0);
    expect(r.out).toContain('常驻 5000 字符');
  });

  test('读不到文件 ⇒ 退出码 2（不吞错误）', () => {
    const r = runCli(['--file', path.join(os.tmpdir(), 'resident-budget-does-not-exist.md')]);
    expect(r.code).toBe(2);
  });

  test('judge() 是纯函数：同一输入两次结果一致', () => {
    const t = 'x'.repeat(5002);
    expect(judge(t)).toEqual(judge(t));
    expect(judge(t).code).toBe(1);
  });

  test('真实 AGENTS.md 当前在预算内', () => {
    const r = runCli(['--print']);
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/常驻 \d+ 字符 \/ 上限 5000/);
  });
});

describe('常驻预算：提交路径已挂上', () => {
  test('pre-commit 在移动端 AGENTS.md 进暂存区时调用该脚本', () => {
    const hook = fs.readFileSync(HOOK, 'utf8');
    expect(hook).toContain('training-app/叉车维修培训学员端跨端应用/AGENTS.md');
    expect(hook).toContain('node scripts/check-resident-budget.cjs');
  });
});
