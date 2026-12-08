/**
 * 适老化 G0「省略角色」契约（#3163；判定式来自 #3156 R2）—— 全仓 .uvue 源码守护。
 *
 * 为什么需要它：字号跟随后省略号不是「保险」而是**语义决定** —— 控件标题省一行可以，
 * 正文 / 描述 / 通知内容 / 表单说明省了就是读不到字。R2 把站点钉成三层角色
 * （T1 控件 1 行 / T2 预览 2 行 / T3 正文·表单禁省），本契约把「多少处省略、各是什么角色、
 * 有没有新的 T3」变成可机检的读数：**只减不增**。
 *
 * 判定式、角色表、基线的来路都在 utils/uvueTextOverflowRoleScan.js 的文件头（唯一真源，
 * 注释不在此复述，免得两处漂移）。本文件只做四件事：
 *   ① 扫全仓 text-overflow 站点，读数与基线 38 对账（等号，不是 ≤）；
 *   ② 逐站点判角色：未登记 / T1>1 行 / T2>2 行 / T3 非存量 / T2 带字面量 height 全红；
 *   ③ 登记表体检：角色合法、理由可复核、模板真有承载、无死登记；
 *   ④ 「仅 lines 无 ellipsis」边界组 —— 本串只数 ellipsis，那两处另由 R2 条款 1 在批内收口，
 *      这里断言它们确实存在，证明不是扫描器漏扫。
 * 判据自检（合成样本必红/必绿）在 uvueTextOverflowRoleSelfCheck.test.js。
 *
 * 边界（写实，不宣称覆盖）：只认 <style> 里的 text-overflow: ellipsis —— 内联 style、
 * :style、条件编译分支里的写法不扫；同一条规则多个 selector 时只看最后一个 compound 的
 * 首个 class（与 R1 的 selectorClasses 口径一致）。
 */
'use strict';

const { readSource, styleTextOf, stripCssComments, cssRules, flattenRules, selectorClasses } = require('./uvueTemplateScan');
const {
  FILES,
  ROLE_CAP,
  TEXT_OVERFLOW_BASELINE,
  T3_STOCK_BASELINE,
  TEXT_OVERFLOW_ROLES,
  scanOverflowSites,
  roleViolations,
  validateRegistry,
  findEntry,
  keyOf,
} = require('./uvueTextOverflowRoleScan');

/* ---------------------------------------------------------------- 真实扫描 */

describe('全仓真实扫描：基线 35（只减不增）', () => {
  const sites = FILES.flatMap((file) => scanOverflowSites(file, readSource(file)));
  const violations = sites.flatMap((site) => roleViolations(site, TEXT_OVERFLOW_ROLES));
  const entries = TEXT_OVERFLOW_ROLES.map((e) => keyOf(e.file, e.className));
  const live = sites.map((s) => keyOf(s.file, s.className));

  console.log(
    '[text-overflow-role] 读数=' + sites.length +
    ' 基线=' + TEXT_OVERFLOW_BASELINE +
    ' 登记=' + TEXT_OVERFLOW_ROLES.length +
    ' 违规=' + violations.length +
    ' 文件=' + FILES.length
  );

  it('扫描面自检：文件数与站点数都在量级上（防扫描器空转）', () => {
    expect(FILES.length).toBeGreaterThan(100);
    expect(sites.length).toBeGreaterThan(30);
  });

  it('读数 === 基线：新增一处省略判红，清掉一处也要同批减基线', () => {
    if (sites.length !== TEXT_OVERFLOW_BASELINE) {
      const detail = sites.slice(0, 10).map((s) => s.file + ':' + s.line + ' .' + s.className + ' lines:' + s.lines).join('\n');
      console.log('[text-overflow-role] 与基线不一致（读数 ' + sites.length + ' / 基线 ' + TEXT_OVERFLOW_BASELINE + '）：\n' + detail);
    }
    expect(sites.length).toBe(TEXT_OVERFLOW_BASELINE);
  });

  it('登记表与站点一一对应：登记数 === 基线，且无未登记、无死登记', () => {
    expect(TEXT_OVERFLOW_ROLES).toHaveLength(TEXT_OVERFLOW_BASELINE);
    expect([...new Set(live)].filter((k) => !entries.includes(k))).toEqual([]);
    expect(entries.filter((k) => !live.includes(k))).toEqual([]);
  });

  it('逐站点判角色：全部通过（当前 0 违规）', () => {
    expect(violations).toEqual([]);
  });

  it('登记表体检：角色合法 / 理由可复核 / 模板有承载 / 无死登记', () => {
    expect(validateRegistry(TEXT_OVERFLOW_ROLES, FILES, null, sites)).toEqual([]);
  });
});

/* ---------------------------------------------------------------- 角色分布 */

describe('角色分布：T3 存量只减不增，且每条都标了 stock', () => {
  const sites = FILES.flatMap((file) => scanOverflowSites(file, readSource(file)));
  const roleOf = (site) => { const e = findEntry(TEXT_OVERFLOW_ROLES, site); return e ? e.role : 'NONE'; };
  const byRole = (role) => sites.filter((s) => roleOf(s) === role);
  const t3 = byRole('T3');

  it('T1 / T2 都有站点（防有人把三层角色批量改名蒙过判据）', () => {
    expect(byRole('T1').length).toBeGreaterThan(0);
    expect(byRole('T2').length).toBeGreaterThan(0);
    // #3166 批 3：T3 存量已清零（featured-detail 两处撤销），这一支不再是「≥1」而是「=== 存量基线」，
    // 否则清完最后一条 T3 反而会红 —— 判据口径从「有没有」换成「与基线条数一致」。
    expect(t3).toHaveLength(T3_STOCK_BASELINE);
  });

  it('T3 处数 === 存量基线 ' + T3_STOCK_BASELINE + '，且每条都是 stock（新 T3 必须去掉省略）', () => {
    expect(t3).toHaveLength(T3_STOCK_BASELINE);
    for (const site of t3) {
      expect(findEntry(TEXT_OVERFLOW_ROLES, site).stock).toBe(true);
    }
  });

  it('非 T3 的条目不得谎报 stock（stock 是 T3 存量专用通道）', () => {
    for (const entry of TEXT_OVERFLOW_ROLES) {
      if (entry.role !== 'T3') expect(entry.stock).toBeUndefined();
    }
  });

  it('角色 → 行数上限表是 R2 的三层，不是随手改的数值', () => {
    expect(ROLE_CAP.T1).toBe(1);
    expect(ROLE_CAP.T2).toBe(2);
    expect(ROLE_CAP.T3).toBe(Infinity);
  });
});

/* ---------------------------------------------------- 边界组：仅 lines 无省略 */

/**
 * 本串只数 text-overflow。仓里另有「只写 lines:N、没写 text-overflow」的站点 ——
 * 它们不产生省略号（lines 只是行数提示），R2 条款 1 的「或 lines:N」那支在批内收口。
 * 本组把「有几处、是哪几处」钉住：数量变了说明有人新加/删掉了这类声明，须同批核对。
 */
function linesOnlySites(file, source) {
  const css = stripCssComments(styleTextOf(source));
  const out = [];
  for (const rule of flattenRules(cssRules(css))) {
    const linesDecl = rule.decls.find((d) => d.prop === 'lines');
    if (!linesDecl) continue;
    if (rule.decls.some((d) => d.prop === 'text-overflow')) continue;
    const classes = selectorClasses(rule.selector);
    if (classes.length === 0) continue;
    out.push({ file, className: classes[0], line: linesDecl.line, lines: linesDecl.value });
  }
  return out;
}

describe('边界组：仅 lines 无 text-overflow（本串不计，另由 R2 条款 1 收口）', () => {
  const sites = FILES.flatMap((file) => scanOverflowSites(file, readSource(file)));
  const only = FILES.flatMap((file) => linesOnlySites(file, readSource(file)));
  const keys = only.map((s) => keyOf(s.file, s.className));
  const ellipsisKeys = sites.map((s) => keyOf(s.file, s.className));

  it('实测 2 处：ai-assistant 的 .function-title、featured-detail 的 .docx-tip', () => {
    expect(keys.sort()).toEqual([
      'pages/ai-assistant/ai-assistant.uvue #function-title',
      'pages/featured/featured-detail.uvue #docx-tip',
    ]);
  });

  it('它们不被 text-overflow 扫描计入（证明本串口径是 ellipsis，不是 lines）', () => {
    for (const key of keys) expect(ellipsisKeys).not.toContain(key);
  });

  it('它们确实写了 lines（证明不是扫描器漏扫，而是真的没有省略）', () => {
    const byKey = new Map(only.map((s) => [keyOf(s.file, s.className), s]));
    expect(byKey.get('pages/ai-assistant/ai-assistant.uvue #function-title').lines).toBe('1');
    expect(byKey.get('pages/featured/featured-detail.uvue #docx-tip').lines).toBe('2');
  });
});

/* ------------------------------------------------------------ 成对取证 */

describe('成对取证：为什么是「等号」而不是「≤」', () => {
  const sites = FILES.flatMap((file) => scanOverflowSites(file, readSource(file)));
  const synthetic = (file, className, lines) => ({ file, className, classes: [className], line: 1, selector: '.' + className, lines, px: null });

  it('清掉一处（38 → 37）不等于基线：只减也必须同批改基线', () => {
    expect(sites.slice(1).length).toBe(TEXT_OVERFLOW_BASELINE - 1);
    expect(sites.slice(1).length).not.toBe(TEXT_OVERFLOW_BASELINE);
  });

  it('新增一处（38 → 39）不等于基线：新站点必须登记并同批加基线', () => {
    const withOne = sites.concat([synthetic('pages/any/any.uvue', 'any-title', 1)]);
    expect(withOne.length).not.toBe(TEXT_OVERFLOW_BASELINE);
  });

  it('新增未登记站点：roleViolations 判红（不是等基线数字变了才发现）', () => {
    const problems = roleViolations(synthetic('pages/any/any.uvue', 'brand-new-title', 1), TEXT_OVERFLOW_ROLES);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/未登记/);
  });

  it('死登记：站点消失但登记还在，validateRegistry 判红', () => {
    const orphan = [{ file: 'pages/any/any.uvue', className: 'any-title', role: 'T1', why: '这是一条故意留下的悬空登记，用来验证死登记会被体检抓出来。' }];
    const fake = 'pages/any/any.uvue';
    const problems = validateRegistry(orphan, FILES.concat([fake]), { [fake]: '<template><view class="any-title" /></template>' }, []);
    expect(problems.join('\n')).toMatch(/死登记/);
  });
});
