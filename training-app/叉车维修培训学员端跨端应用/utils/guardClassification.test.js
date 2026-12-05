/**
 * ③ 门判据的守护 —— 「这个测试到底有没有在**执行**被测物？」(issue #1156，2026-09-18)
 *
 * 为什么需要它：移动端 ③ 门（`npm run test:unit` 全绿）此前**只有一句「全绿」、没有判据**。
 * 而已证的事实是那句「全绿」**可以恒真** —— 2026-09-18 实测：
 *
 *     把 utils/format.uts 的 `return '0s'` 改坏   ⇒ format.test.js 照样 8 passed（绿）
 *     把 utils/checkinCalendar.uts 的算法改坏     ⇒ checkinCalendar.test.js 照样绿
 *
 * 两个文件都是**手抄的镜像实现**（`format` 连「镜像同步」那段都没有）。⇒ 「全绿」本身不是证据；
 * **「改坏被测物会不会红」才是**。本守护守的是那条判据的**可机检形状**：
 *
 *   H1 分类器真跑得起来（fail-closed：跑不起来就抛，不 skip）
 *   H2 比例稳定：`behavior / total` 不得低于**已经实测为真**的下界（下降 = 有守护被降级成接线、或被执行物被换掉）
 *   H3 **每个行为守护都必须引用至少一个仓内载体文件**（`.uts` / `.uvue` / `.ps1` / `.mjs` / `.json`）
 *      —— 否则它「跑起来了」但跑的是自己搭的假货，不构成 ③ 门证据
 *   H4 「零载体引用的接线守护」**有名有姓地钉住**（今天恰好是那三个手抄镜像）—— 集合一变就要人看
 *   H5 点名的那几个手抄镜像模块**今天都还是接线守护**（供「迁移到真执行」那批票当**迁移前**的基线）
 *
 * **H2/H4 取值都经过本机实测**（2026-09-18，origin/master `bee21af4` + 本守护自身）：99 个测试文件、
 * 13 个行为 / 86 个接线。数字不是抄来的、是跑出来的；它们**故意允许上升**（把镜像迁成真执行会让
 * behavior 变多）—— 本守护挡的是**下降**与**悄悄换集合**，这正是永绿的反面。
 *
 * ⚠️ 下界**允许并被要求**随实测上调（棘轮只减不增的反面）：2026-09-27 随 ADR-0027 的模块 PR
 * 从 13 / 99 上调到 **35 / 138** —— 当时实测就是 35 行为 / 138 总数，而旧下界留了 21 个行为守护
 * 的松弛（删掉 21 个仍绿）。上调时**必须在新进程里重新取数**（见下条纪律）。
 *
 * ⚠️ 取数纪律（2026-09-18 血账）：**必须在新进程里取**（`node scripts/classify-guards.mjs --json`）。
 * 本守护的第一版把常量写成 12/98 —— 那是同一进程里 `require()` 了**更早一份** JSON 得到的过时读数
 * （该文件当时还没被写进去）。**过时的下界会让守护对着一个不存在的世界判绿。**
 *
 * 运行前提：需要 `node`（跑 `.mjs` 分类器）。**不可用时 fail-closed 抛错，不 skip**
 * （仓库先例：`screenshotDiffSingleFileBehavior.test.js` / `pngDiffBehavior.test.js`）。
 */
const { execFileSync } = require('child_process');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const CLI = path.join(ROOT, 'scripts', 'classify-guards.mjs');

/**
 * 本机实测下界（2026-10-18，按新进程读数上调）：不允许下降
 *
 * 2026-10-18 上调到 70 / 190（#1702 拆腿时按新进程重新取数：`node scripts/classify-guards.mjs --json`
 * ⇒ total 190 / behavior 70 / wiring 120，含本票新增的 `utils/jestSplitContract.test.js`）。
 * 旧下界 35 / 138 在拆腿后留了 35 个行为守护的松弛 —— 而 #1702 之后的 `test:unit` 只认 120 个
 * 接线套件、`test:behavior` 只认 70 个行为套件，那 70 就是**行为腿的准入面**：下界停在 35
 * 会让「行为套件被悄悄挪进接线」照样绿。
 */
const BEHAVIOR_MIN = 70;
/**
 * 2026-12-05（#3132）上调到 298：**按新进程重新取数** —— `node scripts/classify-guards.mjs --json`
 * ⇒ total 295 / behavior 137 / wiring 158（起点 master 0ae30964，含 #3134 新增的套件），
 * 本票再加 3 个接线守护（staticBudgetContract / subpackageStaticRefContract /
 * staticRefIntegrityContract）⇒ total 298 / behavior 137 / wiring 161。
 *
 * 为什么必须在这儿上调而不是照抄旧值：旧下界 190 停在 #1160（2026-10-18），到本票时已落后
 * 105 个套件 —— 下界停在 190 意味着「降级掉 105 个守护仍判绿」，棘轮本身空转。
 * 票面初稿写的「190 → 192」基于同一份过期读数，已在 #3132 调查轮更正。
 */
const TOTAL_MIN = 298;

/** H4：允许「既不执行、也不引用仓内载体」的接线守护 —— 必须显式登记，新增即红 */
const ZERO_REF_WIRING_ALLOWED = [
  'checkinCalendar.test.js', // 纯镜像手抄、无源码锚点（改坏 .uts 不红：本机实测）
  'format.test.js',          // 纯镜像手抄、连「镜像同步」段都没有（改坏 .uts 不红：本机实测）
  'profileMetrics.test.js',  // 纯镜像，无任何文件引用
  // 被测物是**共享读者**（utils/utsHarness.js 的 normalizeEol/readText），不是 .uts/.uvue 载体，
  // 故 refs 天然为空；判据喂**合成** CRLF 文本（ADR-0019 §⑤ 的硬约束：不得读工作树真源）。
  // 判别力已实测：拆掉归一 ⇒ 该文件两条「必红」面转红（#1176）。
  'contractReaderEolContract.test.js',
  // #1611：文档↔值面一致性接线守护（读 docs/ui-spec.md 与 uni.scss 文本做双向断言）。
  // 被测物是文档与 SCSS 真源（.md / .scss 都不在载体扩展名集内）⇒ refs 天然为空；
  // 判别力已实测：uni.scss:81 主色值改坏 ⇒ 5 用例真红（套件另带注入必红 8 it 自检）。
  'uiDocDocMapContract.test.js',
  // #2992：被测物是「常驻字符数」这条判据本身（纯函数 + 只读 AGENTS.md 的 CLI 判定），
  // 不执行 .uts/.uvue 载体；判别力已实测：去掉 CRLF 归一或把上限改 8001 即真红。
  'agentsResidentBudget.test.js',
  // #3132：被测物是 static/ **目录本身**（遍历求和），不是 .uts/.uvue 载体 ⇒ refs 天然为空。
  // 判别力已实测：合成目录上「子目录算漏 / 恰好等于预算 / 超出 1 B / 目录缺失」四态成对断言，
  // 且真源用例对目录缺失态断言真抛并打印绝对路径（fail-closed，不许吞）。
  'staticBudgetContract.test.js',
];

/**
 * H5：点名的手抄镜像模块 —— 迁移前后都要能被这条断言区分。
 *
 * **#1279 已迁走 `aiSourcesDisplay.test.js`**（改走 `loadUts` 真执行 `utils/aiSourcesDisplay.uts`，
 * 并补「注入坏实现必红」四条 ⇒ 分类器现判 behavior）。迁走的模块从本表划掉 —— 留着它，
 * H5 会替「迁移还没发生」的世界判绿，而那正是本守护挡的反面。
 */
const KNOWN_MIRROR_MODULES = [
  'checkinCalendar.test.js',
  'faqDisplay.test.js',
  'format.test.js',
  'notebookDisplay.test.js',
  'pointsDisplay.test.js',
  'searchDisplay.test.js',
  'secureStorage.test.js',
];

describe('守护分类（③ 门判据的可机检形状，#1156）', () => {
  let report;

  beforeAll(() => {
    try {
      const stdout = execFileSync('node', [CLI, '--json'], {
        encoding: 'utf8',
        timeout: 60000,
        windowsHide: true,
        maxBuffer: 16 * 1024 * 1024,
      });
      report = JSON.parse(String(stdout));
    } catch (e) {
      throw new Error(
        'classify-guards.mjs 跑不起来（fail-closed 不跳过）：\n'
          + `status=${e.status}\nstdout=${String(e.stdout || '')}\nstderr=${String(e.stderr || e.message || '')}`
      );
    }
  });

  test('H1: 分类器跑完且至少认出一个测试文件（空集合上判绿 = 本仓防的那件事）', () => {
    expect(report.ok).toBe(true);
    expect(report.total).toBeGreaterThan(0);
    expect(report.behavior.length + report.wiring.length).toBe(report.total);
  });

  test(`H2: 行为守护不得少于实测下界（${BEHAVIOR_MIN} 个 / 共 ≥${TOTAL_MIN}）——下降 = 有守护被降级成接线`, () => {
    // 允许上升（迁移镜像会让 behavior 变多）；挡的是下降与集合缩水
    expect(report.behaviorCount).toBeGreaterThanOrEqual(BEHAVIOR_MIN);
    expect(report.total).toBeGreaterThanOrEqual(TOTAL_MIN);
  });

  test('H3: 每个行为守护都必须引用至少一个仓内载体（否则它跑的是自己搭的假货）', () => {
    const offenders = report.rows
      .filter((r) => r.cls === 'behavior' && r.refs.length === 0)
      .map((r) => r.name);
    expect(offenders).toEqual([]);
  });

  test('H4: 「零载体引用」的接线守护必须显式登记（集合一变就要人看）', () => {
    const zeroRef = report.rows.filter((r) => r.cls === 'wiring' && r.refs.length === 0).map((r) => r.name);
    expect(zeroRef.sort()).toEqual([...ZERO_REF_WIRING_ALLOWED].sort());
  });

  test('H5: 点名的手抄镜像模块今天都还是接线守护（「迁移到真执行」那批票的迁移前基线）', () => {
    const wiringNames = new Set(report.wiring);
    const stillWiring = KNOWN_MIRROR_MODULES.filter((n) => wiringNames.has(n));
    // 迁移推进时这条会红 —— 那正是要的：迁移 PR 必须把已迁走的模块从这里划掉并说明
    expect(stillWiring).toEqual(KNOWN_MIRROR_MODULES);
  });
});
