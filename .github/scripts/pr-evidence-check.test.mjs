// pr-evidence 校验器的单测（A1 形态，#2100）。
//
// 被测对象是 .github/scripts/lib/gate-validator.mjs —— 判据的**单一来源**：
//   · pr-evidence.yml 不 checkout，改用 repos.getContent 取该文件文本 → new Function 求值；
//   · 本测试直接 import（同一个函数，不是抄一份）。
// 运行：node --test .github/scripts/pr-evidence-check.test.mjs（已由 ci.yml 的 pr-evidence-selftest job 调用）。
//
// 2026-10-29（A1，票 #2100）本文件随判据大幅收缩：候选集 / marker / 展示副本 / ① / ③ / ④b / 字段签核
// 的用例随那些判据一起删除 —— 留着它们等于给死代码上保护，比没有测试更坏（改判据时会以为"测试挡住了"）。
// 保留并加强的是三类：**触发面**（该跑没跑）、**sha 绑定**（7 位前缀 + 祖先口径 + fail-closed）、
// **反回流静态自检**（别把退役机制悄悄请回来）。
//
// 比较一律注桩（cmp()），**不发任何真实网络请求**。

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { validatePrEvidence as validate, GATE_EVIDENCE, classifyTiering, parseCoreList, parseDeclaredTier } from './lib/gate-validator.mjs';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(SCRIPT_DIR, '..', '..');
const workflowPath = path.join(REPO_ROOT, '.github', 'workflows', 'pr-evidence.yml');
const validatorPath = path.join(REPO_ROOT, '.github', 'scripts', 'lib', 'gate-validator.mjs');
const templatePath = path.join(REPO_ROOT, '.github', 'PULL_REQUEST_TEMPLATE.md');

const HEAD = 'deadbeef1234567890abcdef1234567890abcdef';
const HEAD7 = HEAD.slice(0, 7);
const OLD = '0123456789abcdef0123456789abcdef01234567'; // head 的祖先
const OLD7 = OLD.slice(0, 7);

const uvue = (name = 'pages/exam/exam.uvue', extra = {}) => ({
  filename: `training-app/叉车维修培训学员端跨端应用/${name}`,
  status: 'modified',
  patch: '',
  ...extra,
});
const docs = { filename: 'docs/adr/0008-移动端验收门与证据.md', status: 'added', patch: '' };

// 门自带的机读行（原样贴进正文，判据只认 token 与 sha7）
const MP = 'MP_WEIXIN_RESULT appid=wx1234567890abcdef pageStack=2 entry=pages/index/index errorsTotal=0 exceptionsTotal=0 shots=2 navigation=ok';
const KOTLIN = 'KOTLIN_ALL_RESULT errors=0 classes=1261 files=88 freshness=fresh';
const COMPILE = 'COMPILE_RESULT errors=0 clean=true';

const body = (...gateLines) => `## 改了什么\n\n把 exam 页拆了。\n\n## 验收证据\n\n${gateLines.join('\n')}\n`;
const g2 = (sha7, reading = MP) => `- ② 跑于 \`${sha7}\` · \`${reading}\``;
const g4 = (sha7, reading = KOTLIN) => `- ④ 跑于 \`${sha7}\` · \`${reading}\``;
// 运行时面 + 未命中 MP-WEIXIN 面 ⇒ ② 免，只有 ④ 必填
const onlyG4 = (sha7 = HEAD7) => body(g4(sha7));
// 命中 MP-WEIXIN 面（改 manifest.json）⇒ ②④ 都必填；mpReading 可换（`coverage=` 形态用例用）
const bothGates = (sha7 = HEAD7, mpReading = MP) => body(g2(sha7, mpReading), g4(sha7));
const mpFiles = [uvue(), { filename: 'training-app/叉车维修培训学员端跨端应用/manifest.json', status: 'modified', patch: '' }];

// 注桩：默认「sha 已是 head 祖先 + 其间未动运行时面」
function cmp({ status = 'ahead', mergeBaseSha = OLD, files = ['docs/x.md'], filesTruncated = false } = {}) {
  const calls = [];
  const fn = async ({ base, head }) => {
    calls.push({ base, head });
    return { status, mergeBaseSha, files, filesTruncated };
  };
  fn.calls = calls;
  return fn;
}

const run = async (opts = {}) => validate({ files: [uvue()], body: onlyG4(), headSha: HEAD, ...opts });

/* ─────────────── 分级判据与段结构 ─────────────── */

test('非运行时面 PR：正文为空也通过（分级判据）', async () => {
  const r = await validate({ files: [docs], body: '', headSha: HEAD });
  assert.equal(r.ok, true);
  assert.deepEqual(r.runtime, []);
});

test('运行时面 PR + 空正文：红，且提示缺段', async () => {
  const r = await run({ body: '' });
  assert.equal(r.ok, false);
  assert.match(r.errors[0], /验收证据/);
});

test('A1 完整形状（②+④ 两行）⇒ 绿', async () => {
  const r = await run({ files: mpFiles, body: bothGates() });
  assert.deepEqual(r.errors, []);
  assert.equal(r.ok, true);
  assert.equal(r.gates['②'].retired, true);
  assert.equal(r.gates['②'].required, false);
  assert.equal(r.gates['④'].bound, true);
});

test('证据只写在 HTML 注释里不算（模板注释不得骗过校验）', async () => {
  const r = await run({ body: `## 验收证据\n\n<!-- ${g4(HEAD7)} -->\n` });
  assert.equal(r.ok, false);
  assert.ok(r.errors.some((e) => e.includes('缺该行')));
});

test('未命中运行时面 ⇒ 不要求任何门行，也不要求段', async () => {
  const r = await validate({ files: [docs, { filename: 'frontend/src/a.vue', status: 'modified', patch: '' }], body: '', headSha: HEAD });
  assert.equal(r.ok, true);
  assert.match(r.notes.join(), /未命中运行时面/);
});

/* ─────────────── 触发面：哪道门必填 ─────────────── */

test('未命中 MP-WEIXIN 面 ⇒ ② 免：只写 ④ 行即绿', async () => {
  const r = await run({ body: onlyG4() });
  assert.equal(r.ok, true);
  assert.equal(r.gates['②'].required, false);
});

test('diff 里增删真正的 MP-WEIXIN 条件编译指令行 ⇒ ② 不再强制，缺行不红', async () => {
  const patch = '@@ -1,2 +1,3 @@\n+// #ifdef MP-WEIXIN\n const a = 1;\n+// #endif\n';
  const r = await run({ files: [uvue('pages/a/a.uvue', { patch })], body: onlyG4() });
  assert.equal(r.gates['②'].required, false);
  assert.equal(r.ok, true, r.errors.join(' | '));
});

test('#1030 负例：文档里写「未命中 MP-WEIXIN 面」这句话本身不点亮 ②', async () => {
  const r = await run({
    files: [uvue('pages/a/a.uvue', { patch: '+在 ADR 里写：未命中 MP-WEIXIN 面，故免 ②\n' })],
    body: onlyG4(),
  });
  assert.equal(r.gates['②'].required, false);
  assert.equal(r.ok, true);
});

test('#1030 负例：运行时面文件里的散文提及（非行首指令）不点亮 ②', async () => {
  const patch = '+// 与 MP-WEIXIN 分支不同，这里走 APP-PLUS\n';
  const r = await run({ files: [uvue('pages/a/a.uvue', { patch })], body: onlyG4() });
  assert.equal(r.gates['②'].required, false);
});

test('manifest.json 改动 ⇒ ② 仍退役；frontend 下同名 json 不算运行时面', async () => {
  const hit = await run({ files: mpFiles, body: onlyG4() });
  assert.equal(hit.gates['②'].required, false);
  const miss = await run({
    files: [uvue(), { filename: 'frontend/manifest.json', status: 'modified', patch: '' }],
    body: onlyG4(),
  });
  assert.equal(miss.gates['②'].required, false);
});

test('④a 行（COMPILE_RESULT）可满足 ④；④b 行不能顶替 ④', async () => {
  const ok = await run({ body: body(g4(HEAD7, COMPILE)) });
  assert.equal(ok.ok, true, ok.errors.join());
  const bad = await run({ body: body(`- ④b 跑于 \`${HEAD7}\` · release 打包通过`) });
  assert.equal(bad.ok, false);
  assert.ok(bad.errors.some((e) => e.includes('缺该行')));
});

test('④b 打包面命中：不判红，但 notes 里必须留发版提醒', async () => {
  const files = [uvue(), { filename: 'training-app/叉车维修培训学员端跨端应用/pages.json', status: 'modified', patch: '' }];
  const r = await run({ files, body: onlyG4() });
  assert.equal(r.needs4b, true);
  assert.equal(r.ok, true);
  assert.match(r.notes.join(), /④b 打包面命中[\s\S]*发版前必须跑/);
});

/* ─────────────── 行形态：读数行 + 跑于 ─────────────── */

test('② 已退役：整行缺席也不红（只写 ④ 即绿）', async () => {
  const r = await run({ files: mpFiles, body: body(g4(HEAD7)) });
  assert.equal(r.ok, true, r.errors.join(' | '));
  assert.equal(r.gates['②'].required, false);
});

test('④ 行缺读数行 ⇒ 红', async () => {
  const r = await run({ body: body(`- ④ 跑于 \`${HEAD7}\` · 编译通过`) });
  assert.equal(r.ok, false);
  assert.ok(r.errors.some((e) => e.includes('KOTLIN_ALL_RESULT')));
});

test('缺 `跑于 <sha7>` ⇒ 红（读数行在也不行：没有绑定就没有证据）', async () => {
  const r = await run({ body: body(`- ④ · \`${KOTLIN}\``) });
  assert.equal(r.ok, false);
  assert.ok(r.errors.some((e) => e.includes('跑于')));
});

test('`跑于` 后面不是 sha（如写分支名）⇒ 判成缺 sha7，不静默通过', async () => {
  const r = await run({ body: body(`- ④ 跑于 master · \`${KOTLIN}\``) });
  assert.equal(r.ok, false);
  assert.ok(r.errors.some((e) => e.includes('跑于')));
});

/* ─────────────── sha 绑定：等于 head / 祖先口径 / fail-closed ─────────────── */

test('sha7 等于 head 前 7 位 ⇒ 满足，且**不打** compare', async () => {
  const stub = cmp();
  const r = await run({ body: onlyG4(HEAD7), fetchCompare: stub });
  assert.equal(r.ok, true);
  assert.equal(stub.calls.length, 0, '恰好等于 head 时不该花配额去 compare');
  assert.equal(r.gates['④'].commit, HEAD7);
});

test('sha7 是 head 祖先 + 其间只有非运行时面变更 ⇒ 满足（7 位前缀必须能绑上 40 位 merge_base）', async () => {
  const r = await run({ body: onlyG4(OLD7), fetchCompare: cmp({ mergeBaseSha: OLD }) });
  assert.equal(r.ok, true, r.errors.join());
  assert.match(r.notes.join(), /祖先/);
  assert.equal(r.gates['④'].commit, OLD7);
});

test('sha7 是祖先，但其间运行时面变了 ⇒ 不满足，文案要求改 sha7', async () => {
  const r = await run({
    body: onlyG4(OLD7),
    fetchCompare: cmp({ mergeBaseSha: OLD, files: ['training-app/叉车维修培训学员端跨端应用/pages/b.uvue'] }),
  });
  assert.equal(r.ok, false);
  assert.match(r.errors.join(), /需重跑/);
});

test('merge_base 不是它（不是祖先 / head 上找不到）⇒ 不满足', async () => {
  const r = await run({ body: onlyG4(OLD7), fetchCompare: cmp({ mergeBaseSha: 'ffffffffffffffffffffffffffffffffffffffff' }) });
  assert.equal(r.ok, false);
  assert.match(r.errors.join(), /不是当前 head 的祖先/);
});

test('compare 返回 null（未知 sha / API 异常）⇒ fail-closed 不满足，文案写明', async () => {
  const r = await run({ body: onlyG4(OLD7), fetchCompare: async () => null });
  assert.equal(r.ok, false);
  assert.match(r.errors.join(), /fail-closed/);
});

test('compare 抛异常（超时 / 限流）⇒ 仍 fail-closed，不外抛', async () => {
  const r = await run({ body: onlyG4(OLD7), fetchCompare: async () => { throw new Error('rate limited'); } });
  assert.equal(r.ok, false);
});

test('超大 diff 被截断（filesTruncated）⇒ fail-closed，不拿截断列表当「没改」', async () => {
  const r = await run({ body: onlyG4(OLD7), fetchCompare: cmp({ mergeBaseSha: OLD, filesTruncated: true }) });
  assert.equal(r.ok, false);
  assert.match(r.errors.join(), /截断/);
});

test('完全没注入 fetchCompare ⇒ 不满足（调用方忘了给也不静默放行）', async () => {
  const r = await run({ body: onlyG4(OLD7) });
  assert.equal(r.ok, false);
});

test('没给 headSha ⇒ 不满足（fail-closed）', async () => {
  const r = await run({ body: onlyG4(OLD7), headSha: '' });
  assert.equal(r.ok, false);
});

test('②④ 共用同一份 compare 缓存（同一 sha 只查一次，省配额）', async () => {
  const stub = cmp({ mergeBaseSha: OLD });
  const r = await run({ files: mpFiles, body: bothGates(OLD7), fetchCompare: stub });
  assert.equal(r.ok, true, r.errors.join());
  assert.equal(stub.calls.length, 1, '两个门同一个 sha，必须只打一次 compare');
});

test('注入自检：桩不被调用时该判定必须失败（防空跑假绿）', async () => {
  let called = 0;
  const spy = async () => { called += 1; return { status: 'ahead', mergeBaseSha: OLD, files: [], filesTruncated: false }; };
  const r = await run({ body: onlyG4(OLD7), fetchCompare: spy });
  assert.equal(r.ok, true);
  assert.equal(called, 1, '祖先口径必须真的走 compare —— 桩没被调用说明判据空转了');
});

/* ─────────────── 读数 token 真实性（#3098） ─────────────── */
//
// 要防的那件事：正文里写一行「看起来是门打的」读数，而那个 token 仓内根本没有脚本会打。
// #3097 就是这么过的 —— `TEST_UNIT_GATE_RESULT ok=1 suites=158 passed`，全仓 grep 0 命中。
// 它走的是**未命中运行时面**的免分支，所以判据必须在免分支之前跑（下面第一、二条用例就是钉这个）。

/** #3097 的真身：只改脚本与文档的工具链 PR（未命中运行时面）。 */
const TOOLCHAIN_FILES = [
  { filename: 'training-app/叉车维修培训学员端跨端应用/scripts/mp-observe.ps1', status: 'modified', patch: '' },
  { filename: '.github/scripts/lib/gate-validator.mjs', status: 'modified', patch: '' },
  { filename: 'docs/adr/0008-移动端验收门与证据.md', status: 'modified', patch: '' },
];

/** #3097 正文的 `### 测试` 段原样（编造行 + 完整行 + 见 CI）。 */
const FORGED_SECTION = [
  '## 验收证据',
  '',
  '### 编译',
  '',
  '- 免（未命中运行时面）',
  '',
  '### 测试',
  '',
  '- 见 CI `ci-summary`（③ 两腿在 CI 真跑）',
  '- 本机 `npm run test:unit:gate`：TEST_UNIT_GATE_RESULT ok=1 suites=158 passed',
  `- 本机 \`npm run build:kotlin-all\`：${KOTLIN}`,
  '',
].join('\n');

test('#3097 锁：未命中运行时面 + 编造读数 token ⇒ 必须红（免分支不得把正文一起免掉）', async () => {
  const r = await validate({ files: TOOLCHAIN_FILES, body: FORGED_SECTION, headSha: HEAD });
  assert.equal(r.ok, false, '编造的读数行被判绿 —— 这正是 #3097 漏过的形状');
  assert.deepEqual(r.runtime, [], '前提：这类 PR 确实未命中运行时面（否则本用例测的不是免分支）');
  assert.ok(
    r.errors.some((e) => e.includes('TEST_UNIT_GATE_RESULT') && e.includes('编造')),
    `应点名编造的那个 token，实际：${r.errors.join(' / ')}`,
  );
});

test('同一个编造 token 在**命中**运行时面的 PR 上也要红（两条路径结论一致）', async () => {
  const r = await run({ body: FORGED_SECTION });
  assert.equal(r.ok, false);
  assert.ok(r.errors.some((e) => e.includes('TEST_UNIT_GATE_RESULT')));
});

test('免分支的绿不能靠「没证据段」蒙：无 `## 验收证据` 段时本判据不生效（不判它没写的东西）', async () => {
  const r = await validate({ files: TOOLCHAIN_FILES, body: '## 改了什么\n\nTEST_UNIT_GATE_RESULT ok=1\n', headSha: HEAD });
  assert.equal(r.ok, true, '证据段之外出现 token 不在本判据射程内');
});

test('#2900 锁：叙述子段里引用一次性探针读数 ⇒ 不得误红（作用域只到门子段 / 带跑于的行）', async () => {
  const body2900 = [
    '## 验收证据',
    '',
    '### 编译',
    '',
    '- ④ 免（未命中运行时面：只改 `scripts/*.ps1`）',
    '',
    '### 验收项逐条（#2889 Agent Brief）',
    '',
    '- 改前：`PROBE_READ_RESULT iterations=4000 exceptions=137 elapsedMs=10747`',
    '- 改后：`PROBE_READ_RESULT iterations=4000 exceptions=0 elapsedMs=13985`',
    '',
  ].join('\n');
  const r = await validate({ files: TOOLCHAIN_FILES, body: body2900, headSha: HEAD });
  assert.equal(r.ok, true, `叙述子段的探针读数被误红：${r.errors.join(' / ')}`);
});

test('段首（还没进任何 ### 子段）的编造 token 也要红', async () => {
  const b = `## 验收证据\n\n- TEST_UNIT_GATE_RESULT ok=1 suites=158\n`;
  const r = await validate({ files: TOOLCHAIN_FILES, body: b, headSha: HEAD });
  assert.equal(r.ok, false);
  assert.ok(r.errors.some((e) => e.includes('TEST_UNIT_GATE_RESULT')));
});

test('带 `跑于` 的行即使落在叙述子段也扫（那行在自称是证据）', async () => {
  const b = [
    '## 验收证据',
    '',
    '### 验收项逐条',
    '',
    `- 跑于 \`${HEAD7}\` · TEST_UNIT_GATE_RESULT ok=1`,
    '',
  ].join('\n');
  const r = await validate({ files: TOOLCHAIN_FILES, body: b, headSha: HEAD });
  assert.equal(r.ok, false);
  assert.ok(r.errors.some((e) => e.includes('TEST_UNIT_GATE_RESULT')));
});

test('白名单里的真 token 不红：真形状（④ 行 + changed 读数 + 探针叙述）全绿', async () => {
  const b = [
    '## 验收证据',
    '',
    '### 编译',
    '',
    `- ④ 跑于 \`${HEAD7}\` · \`${KOTLIN}\``,
    '',
    '### 测试',
    '',
    '- 见 CI `ci-summary`（③ 两腿在 CI 真跑）',
    '- 本机：`TEST_UNIT_CHANGED_RESULT exit=0 suites=158 suitesFailed=0 mode=changed planned=7`',
    '- 本机：`TEST_BEHAVIOR_CHANGED_RESULT exit=0 suites=12 suitesFailed=0 mode=changed planned=12`',
    '',
    '### 页面观测',
    '',
    '- `MP_OBSERVE_RESULT ok=1 errors=0 port=9445`',
    '',
  ].join('\n');
  const r = await validate({ files: [uvue()], body: b, headSha: HEAD });
  assert.equal(r.ok, true, `真 token 被误红：${r.errors.join(' / ')}`);
});

test('标识符边界：`X_TEST_UNIT_RESULT` 不算 `TEST_UNIT_RESULT`（不是白名单里的那个 token）', async () => {
  const b = `## 验收证据\n\n- X_TEST_UNIT_RESULT exit=0 suites=1\n`;
  const r = await validate({ files: TOOLCHAIN_FILES, body: b, headSha: HEAD });
  assert.equal(r.ok, false);
  assert.ok(r.errors.some((e) => e.includes('X_TEST_UNIT_RESULT')));
});

test('例外通道豁免不掉编造行：点名 ④ 也照红（编造不属于任何一道门）', async () => {
  const b = [
    '## 验收证据',
    '',
    '- 例外：已接受未验证风险 ④',
    '',
    '### 测试',
    '',
    '- TEST_UNIT_GATE_RESULT ok=1 suites=158',
    '',
  ].join('\n');
  const r = await run({ body: b });
  assert.equal(r.ok, false, '编造读数行被例外通道吸收 —— 通道宽到能洗白伪造');
});

test('白名单与真发射源一致：描述符里的每个 token 都能在仓内脚本/工作流里找到发射点', () => {
  const tokens = GATE_EVIDENCE.readingTokens;
  assert.ok(Array.isArray(tokens) && tokens.length > 0, '描述符缺 readingTokens');
  assert.equal(new Set(tokens).size, tokens.length, '白名单有重复项');
  // 白名单是「本仓真会打这些 token」的声明 ⇒ 每个都必须能在脚本或工作流里找到发射点。
  // 这不是把「文档 ↔ 代码」做成一致性门（#2317 判据 C 挡的是那种），而是防止白名单
  // 自己变成第二份臆造清单：判据靠它认「真 token」，它错了就是拿臆造清单去判臆造。
  const roots = [
    'training-app/叉车维修培训学员端跨端应用/scripts',
    'training-app/叉车维修培训学员端跨端应用/utils',
    'scripts',
    '.github/workflows',
    '.github/scripts',
  ].map((r) => path.join(REPO_ROOT, r));

  const walk = (dir, out) => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return out; // 目录不存在（如某个 worktree 精简过）⇒ 跳过，不判红
    }
    for (const e of entries) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p, out);
      else if (/\.(ps1|psm1|mjs|cjs|js|yml|yaml)$/.test(e.name)) out.push(p);
    }
    return out;
  };
  const files = roots.reduce((acc, r) => walk(r, acc), []);
  assert.ok(files.length > 20, `扫描面异常（只找到 ${files.length} 个文件）—— 路径写错了会让本用例假绿`);
  const blob = files.map((f) => readFileSync(f, 'utf8')).join('\n');

  const missing = tokens.filter((t) => !blob.includes(t));
  assert.deepEqual(
    missing,
    [],
    `白名单里有仓内找不到发射点的 token（臆造清单）：${missing.join(', ')}。` +
      '要么删掉它，要么补上真正会打它的脚本 —— 否则判据会拿一个不存在的 token 当真。',
  );
});

test('例外通道：点名 ④ ⇒ 放行，且把被豁免的缺项原样带进 notes', async () => {
  const r = await run({ body: `## 验收证据\n\n- 例外：已接受未验证风险 ④\n` });
  assert.equal(r.ok, true);
  assert.deepEqual(r.errors, []);
  assert.match(r.notes.join(), /例外通道/);
  assert.match(r.notes.join(), /已豁免/);
  assert.match(r.notes.join(), /必须由人执行合并/);
});

test('P0-2 锁：只写「已接受未验证风险」不点名门 ⇒ 不放行（五个字换不来豁免）', async () => {
  const r = await run({ body: `## 验收证据\n\n已接受未验证风险\n` });
  assert.equal(r.ok, false);
  assert.ok(r.errors.length > 0, '没点名门就把全部 errors 清空 —— 通道宽到没有意义');
});

test('P0-2 锁：否认句不算声明（「不适用『已接受未验证风险』」曾被当成声明）', async () => {
  const r = await run({ body: `## 验收证据\n\n本 PR 不适用「已接受未验证风险」通道，证据齐全。\n` });
  assert.equal(r.ok, false);
});

test('P0-2 锁：例外只清被点名的门 —— 点名 ② 救不了 ④ 的缺项', async () => {
  // 命中 MP-WEIXIN 面 ⇒ ②④ 都必填，这里两行都没写
  const r = await run({ files: mpFiles, body: `## 验收证据\n\n- 例外：已接受未验证风险 ②\n` });
  assert.equal(r.ok, false);
  assert.ok(r.errors.some((e) => e.includes('④')), `④ 的缺项必须照红，实际：${r.errors.join(' / ')}`);
  assert.match(r.notes.join(), /只覆盖了/);
});

test('例外声明写在段外不算（背景叙述 / 引用的旧例子不得触发）', async () => {
  const r = await run({ body: `## 改了什么\n\n上一轮用过「已接受未验证风险 ④」。\n\n## 验收证据\n` });
  assert.equal(r.ok, false);
  assert.ok(r.errors.length > 0);
});

test('例外通道不能替代证据段：缺 `## 验收证据` 仍红', async () => {
  const r = await run({ body: '## 改了什么\n\n- 例外：已接受未验证风险 ④\n' });
  assert.equal(r.ok, false);
  assert.match(r.errors[0], /验收证据/);
});

test('点名了但该门没缺项 ⇒ 记 note（多写了），不假装豁免了东西', async () => {
  const r = await run({ body: `${bothGates()}- 例外：已接受未验证风险 ②\n` });
  assert.equal(r.ok, true);
  assert.match(r.notes.join(), /没有缺项/);
});

/* ─────────────── 结构化字段（预检/渲染消费） ─────────────── */

test('gates 结构化字段：② 已退役（required=false/retired=true），④ 仍绑定', async () => {
  const r = await run({ files: mpFiles, body: bothGates() });
  assert.deepEqual(Object.keys(r.gates).sort(), ['②', '④'].sort());
  assert.equal(r.gates['②'].required, false);
  assert.equal(r.gates['②'].retired, true);
  assert.equal(r.gates['②'].bound, false);
  assert.equal(r.gates['④'].required, true);
  assert.equal(r.gates['④'].bound, true);
  assert.equal(r.gates['④'].commit, HEAD7);
  assert.ok(Array.isArray(r.gates['④'].why));
});

test('未绑上时 gates.bound 必须 false（不许把「有行」当「已取证」）', async () => {
  const r = await run({ body: onlyG4(OLD7) });
  assert.equal(r.gates['④'].bound, false);
  assert.match(r.gates['④'].reason, /fail-closed|祖先|不认识|取不到/);
});

/* ─────────────── 形状单一来源与模板锁 ─────────────── */

test('描述符是严格 JSON 可解析（PowerShell 侧用 ConvertFrom-Json 读同一段字节）', () => {
  const src = readFileSync(validatorPath, 'utf8');
  const m = src.match(/\/\/ ===== GATE_EVIDENCE_DESCRIPTOR BEGIN =====([\s\S]*?)\/\/ ===== GATE_EVIDENCE_DESCRIPTOR END =====/);
  assert.ok(m, '找不到描述符 marker：PowerShell 侧会直接抛错');
  const json = m[1].trim().replace(/^export\s+const\s+GATE_EVIDENCE\s*=\s*/, '').replace(/;\s*$/, '');
  const parsed = JSON.parse(json);
  assert.equal(parsed.heading, GATE_EVIDENCE.heading);
  assert.deepEqual(parsed.gates.map((g) => g.key), ['②', '④']);
});

test('P0-1 锁：模板原样（只换 sha7）不得判绿 —— 否则「照抄模板」就等于有证据', async () => {
  const tpl = readFileSync(templatePath, 'utf8');
  const section = (tpl.split('## 验收证据')[1] || '').replace(/<!--[\s\S]*?-->/g, '');
  // 最接近「照抄模板、只改 sha」的形态：占位 sha 换成真 head 前 7 位，读数行原样不动。
  // 2026-10-29 review 实测：改之前这一形态 ok=true（token 只判 line.includes）。
  const filled = section.replace(/<sha7>/g, HEAD7);
  const r = await run({ files: mpFiles, body: `## 验收证据\n${filled}` });
  assert.equal(r.ok, false, '模板原样被判绿：占位读数被当成真读数（P0-1）');
  assert.ok(
    r.errors.some((e) => /没有实际读数/.test(e)),
    `应报「没有实际读数」，实际：${r.errors.join(' / ')}`,
  );
});

test('模板必须给出可照抄的门行形状（光堵假绿不够，人得知道写什么）', () => {
  const tpl = readFileSync(templatePath, 'utf8');
  const section = (tpl.split('## 验收证据')[1] || '').replace(/<!--[\s\S]*?-->/g, '');
  for (const gate of GATE_EVIDENCE.gates) {
    if (gate.retired) continue; // #2320：② 已退役，模板不再给 ② 行
    const line = section.split('\n').find((l) => l.replace(/^\s*[-*]\s+/, '').startsWith(gate.key));
    assert.ok(line, `模板里没有 ${gate.key} 行 —— 照模板写的人不知道要写哪一行`);
    assert.ok(gate.tokens.some((t) => line.includes(t)), `模板的 ${gate.key} 行没提示读数行 token`);
    assert.match(line, /跑于/, `模板的 ${gate.key} 行没写 \`跑于 <sha7>\``);
  }
});

/* ─────────────── 反回流静态自检 ─────────────── */

test('判据模块不得把退役机制请回来（评论候选 / marker / 展示副本 / issueNumbersInBody）', () => {
  const src = readFileSync(validatorPath, 'utf8');
  for (const banned of [/gateComments/, /commitComments/, /issueComments/, /gate-evidence:/, /issueNumbersInBody/, /exemptions/]) {
    assert.doesNotMatch(src, banned, `判据里出现了已退役的东西：${banned}`);
  }
});

test('W1：CI 的 compare 取数必须并 previous_filename（改名是运行时面改动的一种形态）', () => {
  const wf = readFileSync(workflowPath, 'utf8');
  // `a.uvue` → `a.ts` 时 compare 只报 filename=a.ts；不并 previous_filename ⇒ 判「运行时面没动」⇒ fail-open
  assert.match(wf, /previous_filename/, 'compare 取数没并 previous_filename：改名成 .ts 可绕过祖先判定');
  assert.match(wf, /f\.filename/, '取数形态变了，这条断言要跟着改');
});

test('W2：compare 不回 files（非 300 截断）也必须按截断处理，不能当「没改动」', () => {
  const wf = readFileSync(workflowPath, 'utf8');
  assert.match(wf, /raw === null/, 'compare 不回 files 的形态没被识别 ⇒ 又一次 fail-open');
  assert.match(wf, /filesTruncated:\s*truncated|filesTruncated:/, 'filesTruncated 的产出形态变了');
});

test('CI 同构：剥 export + new Function 求值必须能跑通（import 绿不代表 CI 绿）', async () => {
  // pr-evidence.yml 不 checkout，用 repos.getContent 取单文件文本再 new Function 求值。
  // 这条路径与本地 import 不同：文件里一旦出现 import / 顶层 await，本地照样绿、CI 当场炸。
  const src = readFileSync(validatorPath, 'utf8');
  const api = new Function(`${src.replace(/^export /gm, '')}\nreturn { validatePrEvidence };`)();
  const green = await api.validatePrEvidence({ files: [uvue()], body: onlyG4(), headSha: HEAD });
  assert.equal(green.ok, true);
  // 同一条路径上，「照抄模板」也必须红 —— 两个加载路径的结论要一致
  const tpl = readFileSync(templatePath, 'utf8');
  const filled = (tpl.split('## 验收证据')[1] || '').replace(/<!--[\s\S]*?-->/g, '').replace(/<sha7>/g, HEAD7);
  const red = await api.validatePrEvidence({ files: mpFiles, body: `## 验收证据\n${filled}`, headSha: HEAD });
  assert.equal(red.ok, false);
});

test('workflow 不再读评论，也不再要 issues 权限（A1：证据只在正文）', () => {
  // 剥 YAML 注释：头部注释里正解释「issues: read 已随之删除」，不剥会把说明当成配置。
  const wf = readFileSync(workflowPath, 'utf8').split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');
  for (const banned of [/listComments/, /listCommitComments/, /issues:\s*read/, /issueNumbersInBody/]) {
    assert.doesNotMatch(wf, banned, `workflow 里还留着读评论的路径：${banned}`);
  }
  assert.match(wf, /getContent/, 'workflow 必须仍从默认分支取判据（PR 不能改自己的判据）');
});

test('workflow 仍把「files ≥300 ⇒ 截断」写进取数回调（截断漏判会放行旧证据）', () => {
  const wf = readFileSync(workflowPath, 'utf8');
  assert.match(wf, /COMPARE_FILES_CAP\s*=\s*300/);
  // 判的是**原始**文件数：展开 previous_filename 之后一次改名会凭空多一条，
  // 拿展开后的条数比 300 会把没截断的判成截断（多要一次重跑，方向安全但白付）。
  assert.match(wf, /raw\.length\s*>=\s*COMPARE_FILES_CAP/);
});

test('② 判据不得退回「扫改动文本里的字面量」（文本判据与语义脱节的复发防线）', () => {
  const src = readFileSync(validatorPath, 'utf8');
  assert.doesNotMatch(src, /includes\(['"]MP-WEIXIN['"]\)/, '又把「文本里出现过这个词」当触发面了（#1030）');
  assert.match(src, /MP_WEIXIN_DIRECTIVE/);
});

test('删掉的门不得有任何残留判据（① / ③ / ④b 的行判定）', () => {
  const src = readFileSync(validatorPath, 'utf8');
  assert.doesNotMatch(src, /gate\.key === '①'/);
  assert.doesNotMatch(src, /gate\.key === '③'/);
  assert.deepEqual(GATE_EVIDENCE.gates.map((g) => g.key), ['②', '④'], '描述符只留两道门');
});

/* ─────────────── ADR-0052 波 2：影子分档（只记录、不判红、不改判） ─────────────── */
// 六类判据用例（波面 2 项 5）：路径归类 / 混档升级 / 核心依赖传播 / 声明不符 /
// 测试发现异常（fail-closed）/ 合法 planned=0。夹具读**真实名单文件**——名单与判据同仓演化，
// 假名单测不出真前缀的形状问题（例如 pages/exam 与 pages/exam-info 的段边界）。

const SCOPE = 'training-app/叉车维修培训学员端跨端应用/';
const CORE_LIST = JSON.parse(readFileSync(path.join(REPO_ROOT, '.github/scripts/lib/mobile-gate-core-list.json'), 'utf8'));
const mob = (rel, patch = '', extra = {}) => ({ filename: SCOPE + rel, status: 'modified', patch, ...extra });
const tierOf = (files, opts = {}) => classifyTiering({
  files,
  coreList: 'coreList' in opts ? opts.coreList : CORE_LIST,
  bodyText: opts.bodyText || '',
});

test('名单形状：真实文件必须过 parseCoreList，且登录=核心、论坛=非核心（分类锚点）', () => {
  assert.ok(parseCoreList(CORE_LIST), '真实名单形状不合 ⇒ 全仓影子分档会恒 fail-closed');
  assert.equal(tierOf([mob('pages/login/login.uvue', '+ 你好')]).tier, 'full');
  assert.equal(tierOf([mob('pages/forum/forum.uvue', '+ 你好世界')]).tier, 'lite-exempt2');
});

test('G1 路径归类：七类位置各自的档（核心页/纯文本/布局/script/页面 uts/公共目录/三份 json/新增/scope 外/patch 缺）', () => {
  const rows = [
    ['核心页', mob('pages/profile/profile.uvue', '+ 文字'), 'full'],
    ['非核心纯文本', mob('pages/search/search.uvue', '+ 新词'), 'lite-exempt2'],
    ['非核心非布局样式值', mob('pages/search/search.uvue', '+ color: #333;'), 'lite-exempt2'],
    ['非核心布局', mob('pages/search/search.uvue', '+ display: flex;'), 'lite-targeted2'],
    ['非核心安全区', mob('pages/search/search.uvue', '+ padding-top: env(safe-area-inset-top);'), 'lite-targeted2'],
    ['script 增删', mob('pages/search/search.uvue', '+ const a = 1;'), 'full'],
    ['数据绑定', mob('pages/search/search.uvue', '+ <text :style="s">字</text>'), 'full'],
    ['事件绑定', mob('pages/search/search.uvue', '+ <button @tap="go">按</button>'), 'full'],
    ['页面局部 .uts', mob('pages/search/useX.uts', '+ let b = 2;'), 'full'],
    ['公共目录 utils', mob('utils/x.uts', '+ // 改'), 'full'],
    ['公共目录 components', mob('components/app-nav-bar/app-nav-bar.uvue', '+ 文字'), 'full'],
    ['三份 json', mob('pages.json', '+ 1'), 'full'],
    ['全局升档文件', mob('App.uvue', '+ 文字'), 'full'],
    ['新增文件', mob('pages/search/new.uvue', '+ 文字', { status: 'added' }), 'full'],
    ['改名', mob('pages/search/a.uvue', '', { status: 'renamed' }), 'full'],
    ['scope 外运行时', { filename: 'other-app/x.uvue', status: 'modified', patch: '+ 文字' }, 'full'],
    ['patch 缺失', mob('pages/search/search.uvue', ''), 'full'],
  ];
  for (const [name, file, want] of rows) {
    assert.equal(tierOf([file]).tier, want, `归类错位：${name}`);
  }
});

test('G2 混档升级：核心 + 非核心同 PR ⇒ 整体全门', () => {
  const t = tierOf([mob('pages/dashboard/dashboard.uvue', '+ 文字'), mob('pages/search/search.uvue', '+ 文字')]);
  assert.equal(t.tier, 'full');
});

test('G3 核心依赖传播：非核心页新增 import（含指向核心页路径）⇒ 全门', () => {
  const t1 = tierOf([mob('pages/search/search.uvue', "+ import { x } from '@/pages/login/api.uts'")]);
  assert.equal(t1.tier, 'full');
  const t2 = tierOf([mob('pages/search/search.uvue', "+ import { y } from '@/utils/format.uts'")]);
  assert.equal(t2.tier, 'full', 'import 变化本身即依赖变化');
});

test('G4 声明核身：四象限（符 / 不符-需定向 / 不符-实为全门 / 保守方向接受）+ 未声明', () => {
  assert.equal(parseDeclaredTier('- 档位：模板减配'), '模板减配');
  assert.equal(parseDeclaredTier('- 档位: 全门'), '全门');
  assert.equal(parseDeclaredTier('没有声明'), null);
  // #2228：逻辑减配档已由 #2219 裁定退役 ⇒ 该声明值一并停认（不再是一个合法档位）。
  assert.equal(parseDeclaredTier('- 档位：逻辑减配'), null, '已退役的档位不得再被认作合法声明');
  const retired = tierOf([mob('pages/search/search.uvue', '+ 文字')], { bodyText: '- 档位：逻辑减配' });
  assert.equal(retired.declared, null, '退役档位的声明按「未声明」处理，而不是落进一条永远报不符的死分支');
  assert.equal(retired.verified, '未声明（影子按记录全门对待）');
  const lite = tierOf([mob('pages/search/search.uvue', '+ 文字')], { bodyText: '- 档位：模板减配' });
  assert.equal(lite.verified, '符');
  const cov = tierOf([mob('pages/search/search.uvue', '+ display: flex;')], { bodyText: '- 档位：模板减配' });
  assert.equal(cov.verified, '不符：实际需 ② 定向');
  const script = tierOf([mob('pages/search/search.uvue', '+ const a = 1;')], { bodyText: '- 档位：模板减配' });
  assert.match(script.verified, /不符：事实为全门/);
  const over = tierOf([mob('pages/search/search.uvue', '+ 文字')], { bodyText: '- 档位：全门' });
  assert.match(over.verified, /保守方向/);
});

test('G5 fail-closed：名单缺失/坏形 ⇒ 按全门记录；开关被翻真 ⇒ 留异常行（波 2 影子从不改判）', () => {
  const noList = tierOf([mob('pages/search/search.uvue', '+ 文字')], { coreList: null });
  assert.equal(noList.tier, 'full');
  assert.match(noList.anomalies.join(), /fail-closed/);
  const badList = tierOf([mob('pages/search/search.uvue', '+ 文字')], { coreList: '{oops' });
  assert.equal(badList.tier, 'full');
  // #2228：删掉 logicLiteTierOpen 必填校验后，「少一个字段」与「整个 switches 坏了」的语义必须仍分得开。
  // 缺 switches 整体 / switches 缺 exemptionActive / 类型不对 ⇒ 名单不可用 ⇒ fail-closed 全门。
  const { switches: _drop, ...noSwitches } = CORE_LIST;
  const withoutSwitches = tierOf([mob('pages/search/search.uvue', '+ 文字')], { coreList: noSwitches });
  assert.equal(withoutSwitches.tier, 'full', '缺 switches 整体必须 fail-closed 按全门');
  assert.match(withoutSwitches.anomalies.join(), /fail-closed/);
  const noExemption = tierOf([mob('pages/search/search.uvue', '+ 文字')], { coreList: { ...CORE_LIST, switches: {} } });
  assert.equal(noExemption.tier, 'full', 'switches 缺 exemptionActive 必须 fail-closed 按全门');
  const badType = tierOf([mob('pages/search/search.uvue', '+ 文字')], { coreList: { ...CORE_LIST, switches: { exemptionActive: 'false' } } });
  assert.equal(badType.tier, 'full', 'exemptionActive 非布尔必须 fail-closed 按全门');
  assert.equal(parseCoreList({ ...CORE_LIST, switches: { exemptionActive: false, logicLiteTierOpen: true } }), null,
    '已退役字段不再被认可：名单仍带 logicLiteTierOpen 时形状校验直接不认（避免新旧名单并存时静默漂移）');
  const flipped = { ...CORE_LIST, switches: { ...CORE_LIST.switches, exemptionActive: true } };
  const t3 = tierOf([mob('pages/search/search.uvue', '+ 文字')], { coreList: flipped });
  assert.equal(t3.tier, 'lite-exempt2', 'tier 是分档器的事实输出；波 2 的「不免除」由「影子从不改判」保证，不靠强改 tier');
  assert.match(t3.anomalies.join(), /忽略开关|未开/, '开关被翻真必须留异常行');
  // 影子不改判的完整锁在下面的「锁：影子恒不改判」用例里（ok/errors 逐字节相等）。
});

test('G6 planned=0 双证链：discovered>0 合法；缺 discovered / discovered=0 / 缺 planned ⇒ 异常；无行 ⇒ 不适用', () => {
  const ok = tierOf([mob('pages/search/search.uvue', '+ 文字')], {
    bodyText: 'TEST_BEHAVIOR_CHANGED_RESULT mode=changed planned=0 discovered=129 wall=3s',
  });
  assert.equal(ok.planned.state, 'ok');
  const noDisc = tierOf([mob('pages/search/search.uvue', '+ 文字')], {
    bodyText: 'TEST_BEHAVIOR_CHANGED_RESULT mode=changed planned=0 wall=1s',
  });
  assert.equal(noDisc.planned.state, 'anomaly');
  const zeroDisc = tierOf([mob('pages/search/search.uvue', '+ 文字')], {
    bodyText: 'TEST_UNIT_CHANGED_RESULT mode=changed planned=0 discovered=0',
  });
  assert.equal(zeroDisc.planned.state, 'anomaly');
  const planned = tierOf([mob('pages/search/search.uvue', '+ 文字')], {
    bodyText: 'TEST_UNIT_CHANGED_RESULT mode=changed planned=7 discovered=129',
  });
  assert.equal(planned.planned.state, 'ok', 'planned>0 不触发双证');
  assert.equal(tierOf([mob('pages/search/search.uvue', '+ 文字')]).planned.state, 'absent');
});

test('锁：影子恒不改判 —— 同输入带/不带名单、带不符声明，ok 与 errors 逐字节相等', async () => {
  const files = [mob('pages/search/search.uvue', '+ const a = 1;'), uvue()];
  const b = onlyG4();
  const baseR = await run({ files, body: b });
  const shadowR = await validate({ files, body: `${b}\n- 档位：模板减配\n`, headSha: HEAD, coreList: CORE_LIST });
  assert.equal(shadowR.ok, baseR.ok, '影子改了 ok');
  assert.deepEqual(shadowR.errors, baseR.errors, '影子改了 errors');
  assert.match(shadowR.notes.join(), /SHADOW-0052/);
  assert.equal(shadowR.tiering.tier, 'full');
  // 例外通道的返回形态也要带 tiering（不静默丢影子记录）
  const wa = await validate({ files: [uvue()], body: '## 验收证据\n\n- 例外：已接受未验证风险 ④\n', headSha: HEAD, coreList: CORE_LIST });
  assert.equal(wa.tiering.tier, 'full');
});

test('影子判据在 CI 的 new Function 路径同样成立（自包含约束的正面验证）', async () => {
  const src = readFileSync(validatorPath, 'utf8');
  const api = new Function(`${src.replace(/^export /gm, '')}\nreturn { validatePrEvidence, classifyTiering };`)();
  const r = await api.validatePrEvidence({ files: [mob('pages/search/search.uvue', '+ 文字')], body: onlyG4(), headSha: HEAD, coreList: CORE_LIST });
  assert.equal(r.ok, true, r.errors.join());
  assert.equal(r.tiering.tier, 'lite-exempt2', 'eval 路径的分档与 import 路径不一致 ⇒ 自包含被打穿');
  assert.match(r.notes.join(), /SHADOW-0052 分档/);
});

/* ─────────────── ② 第 ③ 条：文件级内容扫描（2026-11-04，#2207 翻档配套） ───────────────
 * 解决的缺口：块内改 `uni.*` 行为时 diff 里没有指令行增删 ⇒ 第 ② 条看不见（#2101 / ADR-0008 :202）。
 * 判据是「基线与当前版的**并集**里，这个改动文件的正文含 MP-WEIXIN 条件编译指令」。
 * 识别规则复用 MP_WEIXIN_DIRECTIVE（不另写一套）；读取不到就 fail-closed 判命中，绝不静默当未命中。
 */

const BASE = 'b'.repeat(40);
const MP_TEXT = 'export const f = () => {\n  // #ifdef MP-WEIXIN\n  return uni.getMenuButtonBoundingClientRect()\n  // #endif\n}\n';
const PLAIN_TEXT = 'export const f = () => {\n  return 1\n}\n';

/** 按 `${ref}:${path}` 取正文的桩；未登记的键返回 null（= 该 ref 下没这个路径）。 */
const fetchFrom = (map) => async ({ path, ref }) => (map[`${ref}:${path}`] === undefined ? null : map[`${ref}:${path}`]);
const scanRun = (files, map, bodyText = onlyG4()) =>
  validate({ files, body: bodyText, headSha: HEAD, fetchCompare: async () => null, fetchFileText: fetchFrom(map), baseRef: BASE, headRef: HEAD });

test('③ 普通 .uvue 修改（两侧正文都无 MP 指令）⇒ 不触发 ②，且如实写出「扫过了」', async () => {
  const f = uvue('pages/a/a.uvue', { patch: '@@ -1 +1 @@\n-<view/>\n+<view class="a"/>' });
  const map = { [`${HEAD}:${f.filename}`]: PLAIN_TEXT, [`${BASE}:${f.filename}`]: PLAIN_TEXT };
  const r = await scanRun([f], map);
  assert.equal(r.gates['②'].required, false);
  assert.equal(r.ok, true, r.errors.join(' | '));
  // 沉默的「没命中」与「没扫」在 PR 上看不出区别 —— 正是 #2101 的成因，所以必须留下这一行。
  assert.match(r.notes.join(), /② 文件级扫描：1 个/);
});

test('③ pages.json 改动 ⇒ 仍不触发 ②（-Pages auto 只认 pages/**/*.uvue，加进来只会跑没被改的页）', async () => {
  const f = { filename: `${SCOPE}pages.json`, status: 'modified', patch: '@@ -1 +1 @@\n-{}\n+{"pages":[]}' };
  const r = await scanRun([f], {});
  assert.equal(r.gates['②'].required, false);
  assert.equal(r.ok, true);
});

test('③ manifest.json 改动 ⇒ ② 仍退役（① 文件清单一如既往，不依赖扫描）', async () => {
  const f = { filename: `${SCOPE}manifest.json`, status: 'modified', patch: '' };
  const r = await scanRun([f], {});
  assert.equal(r.gates['②'].required, false);
  assert.equal(r.ok, true, r.errors.join(' | '));
});

test('③ platformConfig.json 改动 ⇒ ② 仍退役', async () => {
  const f = { filename: `${SCOPE}platformConfig.json`, status: 'modified', patch: '' };
  const r = await scanRun([f], {});
  assert.equal(r.gates['②'].required, false);
});

test('③ 已有 MP 文件里改 uni.* 行为（diff 无指令行）⇒ 扫描命中但 ② 不再强制', async () => {
  const f = uvue('composables/useBiometric.uts', { patch: '@@ -10 +10 @@\n-  return true\n+  return false' });
  const map = { [`${HEAD}:${f.filename}`]: MP_TEXT, [`${BASE}:${f.filename}`]: MP_TEXT };
  const r = await scanRun([f], map);
  assert.equal(r.gates['②'].required, false, '② 已退役，文件级扫描只留 note（#2320）');
  assert.match(r.notes.join(), /② 文件级扫描命中/);
});

test('③ 新增含 MP 指令的文件（基线侧不存在）⇒ 命中', async () => {
  const f = uvue('pages/new/new.uvue', { status: 'added', patch: '@@ -0,0 +1 @@\n+<view/>' });
  const r = await scanRun([f], { [`${HEAD}:${f.filename}`]: MP_TEXT });
  assert.equal(r.gates['②'].required, false);
});

test('③ 删除含 MP 指令的文件（当前侧不存在）⇒ 仍命中（并集，不因一侧缺失短路）', async () => {
  const f = uvue('pages/gone/gone.uvue', { status: 'removed', patch: '@@ -1 +0,0 @@\n-<view/>' });
  const r = await scanRun([f], { [`${BASE}:${f.filename}`]: MP_TEXT });
  assert.equal(r.gates['②'].required, false);
});

test('③ 重命名（新路径基线不存在、旧路径当前不存在）⇒ 按 previousFilename 回头读基线侧', async () => {
  const from = uvue('pages/old/old.uvue');
  const f = uvue('pages/moved/moved.uvue', { status: 'renamed', previousFilename: from.filename });
  const r = await scanRun([f], { [`${BASE}:${from.filename}`]: MP_TEXT, [`${HEAD}:${f.filename}`]: MP_TEXT });
  assert.equal(r.gates['②'].required, false, '丢了 previousFilename 就漏掉「带 MP 指令的文件被改名」');
});

test('③ 两侧正文都读不到 ⇒ 参考命中，并写明原因（不静默当未命中）', async () => {
  const f = uvue('pages/x/x.uvue', { patch: '@@ -1 +1 @@\n-<view/>\n+<view class="x"/>' });
  const r = await scanRun([f], {});
  assert.equal(r.gates['②'].required, false);
  assert.match(r.notes.join(), /按命中处理/);
});

test('③ 未注入 fetchFileText（如某些调用方）⇒ 如实记「扫描未执行」，不假装扫过', async () => {
  const r = await validate({ files: [uvue()], body: onlyG4(), headSha: HEAD, fetchCompare: async () => null });
  assert.equal(r.gates['②'].required, false);
  assert.match(r.notes.join(), /② 文件级扫描未执行/);
});

test('③ 普通 PR 没有跳过声明 ⇒ 不判红（默认跳过是判定结果，不是待办事项）', async () => {
  const f = uvue('pages/a/a.uvue', { patch: '@@ -1 +1 @@\n-<view/>\n+<view class="a"/>' });
  const map = { [`${HEAD}:${f.filename}`]: PLAIN_TEXT, [`${BASE}:${f.filename}`]: PLAIN_TEXT };
  const r = await scanRun([f], map);
  assert.equal(r.ok, true, '空正文里没有跳过声明也必须判绿：' + r.errors.join(' | '));
  assert.match(r.notes.join(), /默认跳过/);
});
