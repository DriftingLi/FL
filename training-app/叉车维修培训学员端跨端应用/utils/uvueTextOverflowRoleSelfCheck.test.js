/**
 * 适老化 G0「省略角色」判据自检（#3163）—— 给契约装上牙的样本，全部是内存合成文本。
 *
 * 为什么单独成文：契约文件 uvueTextOverflowRoleContract.test.js 跑的是真实 148 个 .uvue，
 * 它只能证明「现在没违规」；证明判据**会红**需要反例。这里每条判据都有红/绿成对样本，
 * 任何一条被人改松（比如把 T3 的禁省删了、把 T2 的 height 检查删了）这里就先红。
 *
 * 判据本体在 utils/uvueTextOverflowRoleScan.js（唯一真源），本文件不复制实现。
 */
'use strict';

const {
  ROLE_CAP,
  scanOverflowSites,
  roleViolations,
  validateRegistry,
  keyOf,
} = require('./uvueTextOverflowRoleScan');

/** 合成样本的最小 UVUE 外壳（样本不进仓，只作内存输入）。 */
const uvue = (tpl, css) => '<template>\n' + tpl + '\n</template>\n\n<style lang="scss">\n' + css + '\n</style>\n';

const TPL = '<view class="t" />';
const registryOf = (className, role, extra) => Object.assign({ file: 'pages/x/x.uvue', className, role, why: '自检样本：这条理由只用于证明判据有牙，不进入真实登记表。' }, extra || {});
const siteOf = (source, className) => {
  const sites = scanOverflowSites('pages/x/x.uvue', source).filter((s) => s.className === className);
  expect(sites).toHaveLength(1);
  return sites[0];
};

/* ---------------------------------------------------------------- 扫描面 */

describe('扫描面：只认 text-overflow: ellipsis，行数缺省 1', () => {
  it('数出一处省略，行号与 selector 对得上', () => {
    const source = uvue(TPL, '.t {\n  text-overflow: ellipsis;\n}');
    const site = siteOf(source, 't');
    // styleTextOf 会把 <style> 内容按原文件行号对齐，所以行号 = 该声明在整份源码里的行号
    expect(site.line).toBe(source.split('\n').indexOf('  text-overflow: ellipsis;') + 1);
    expect(site.selector.trim().endsWith('.t')).toBe(true);
    expect(site.lines).toBe(1);
  });

  it('缺 lines 按 1 行计（契约文本「2 处无 lines 按 1 行计」的机制）', () => {
    const site = siteOf(uvue(TPL, '.t { text-overflow: ellipsis; }'), 't');
    expect(site.lines).toBe(1);
  });

  it('同规则的 lines:N 被读到（T2 两行预览的正确写法）', () => {
    const site = siteOf(uvue(TPL, '.t { lines: 2; text-overflow: ellipsis; }'), 't');
    expect(site.lines).toBe(2);
  });

  it('同规则的字面量 height 被读到（T2 违规要用的输入）', () => {
    const site = siteOf(uvue(TPL, '.t { height: 72rpx; text-overflow: ellipsis; }'), 't');
    expect(site.px).toBe(72);
  });

  it('注释里的 text-overflow 不误报', () => {
    expect(scanOverflowSites('pages/x/x.uvue', uvue(TPL, '/* .t { text-overflow: ellipsis; } */\n.t { color: red; }'))).toEqual([]);
  });

  it('只有 lines 没有 ellipsis 的规则不产生站点（本串口径）', () => {
    expect(scanOverflowSites('pages/x/x.uvue', uvue(TPL, '.t { lines: 2; }'))).toEqual([]);
  });

  it('没有 class 的选择器（标签选择器）不产生站点', () => {
    expect(scanOverflowSites('pages/x/x.uvue', uvue('<view />', 'view { text-overflow: ellipsis; }'))).toEqual([]);
  });
});

/* ------------------------------------------------------------ 角色判红 */

describe('角色判红：越界 / 未登记 / T3 / T2 带 height', () => {
  it('T1 两行判红：控件标题只许一行', () => {
    const site = siteOf(uvue(TPL, '.t { lines: 2; text-overflow: ellipsis; }'), 't');
    const problems = roleViolations(site, [registryOf('t', 'T1')]);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/T1 只允许 1 行/);
  });

  it('T1 一行判绿', () => {
    const site = siteOf(uvue(TPL, '.t { lines: 1; text-overflow: ellipsis; }'), 't');
    expect(roleViolations(site, [registryOf('t', 'T1')])).toEqual([]);
  });

  it('T2 三行判红：预览最多两行', () => {
    const site = siteOf(uvue(TPL, '.t { lines: 3; text-overflow: ellipsis; }'), 't');
    expect(roleViolations(site, [registryOf('t', 'T2')])[0]).toMatch(/T2 只允许 2 行/);
  });

  it('T2 两行 + min-height 判绿（容器能长，才是 2 行预览）', () => {
    const site = siteOf(uvue(TPL, '.t { lines: 2; min-height: 72rpx; text-overflow: ellipsis; }'), 't');
    expect(roleViolations(site, [registryOf('t', 'T2')])).toEqual([]);
  });

  it('T2 两行 + 字面量 height 判红：预览可省行，但容器不许写死', () => {
    const site = siteOf(uvue(TPL, '.t { height: 72rpx; lines: 2; text-overflow: ellipsis; }'), 't');
    const problems = roleViolations(site, [registryOf('t', 'T2')]);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/T2 预览容器必须能长/);
    expect(problems[0]).toMatch(/height:72rpx/);
  });

  it('未登记判红：新增省略必须先登记角色', () => {
    const site = siteOf(uvue(TPL, '.t { text-overflow: ellipsis; }'), 't');
    const problems = roleViolations(site, []);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/未登记/);
  });

  it('T3 新出现判红：正文/表单禁止省略', () => {
    const site = siteOf(uvue(TPL, '.t { lines: 2; text-overflow: ellipsis; }'), 't');
    const problems = roleViolations(site, [registryOf('t', 'T3')]);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/T3（正文\/表单）禁止省略/);
  });

  it('T3 存量（stock）判绿：先入基线、随批清', () => {
    const site = siteOf(uvue(TPL, '.t { lines: 2; text-overflow: ellipsis; }'), 't');
    expect(roleViolations(site, [registryOf('t', 'T3', { stock: true })])).toEqual([]);
  });

  it('T3 无省略 = 不产生站点（正确做法天然判绿）', () => {
    expect(scanOverflowSites('pages/x/x.uvue', uvue(TPL, '.t { lines: 2; }'))).toEqual([]);
  });

  it('角色写错（T4）判红，不是静默默认', () => {
    const site = siteOf(uvue(TPL, '.t { text-overflow: ellipsis; }'), 't');
    expect(roleViolations(site, [registryOf('t', 'T4')]).join('\n')).toMatch(/不在 T1\/T2\/T3/);
  });

  it('角色上限表就是 R2 三层', () => {
    expect(ROLE_CAP).toEqual({ T1: 1, T2: 2, T3: Infinity });
  });
});

/* ---------------------------------------------------------- 登记表体检 */

describe('登记表体检：理由 / 文件 / 重复 / 承载 / 死登记', () => {
  const files = ['pages/x/x.uvue'];
  const src = { 'pages/x/x.uvue': '<template><view class="t" /></template>' };
  const site = { file: 'pages/x/x.uvue', className: 't', classes: ['t'], line: 1, selector: '.t', lines: 1, px: null };

  it('合规登记零问题', () => {
    expect(validateRegistry([registryOf('t', 'T1')], files, src, [site])).toEqual([]);
  });

  it('理由太短判红（why 必须可复核）', () => {
    expect(validateRegistry([registryOf('t', 'T1', { why: '略' })], files, src, [site]).join('\n')).toMatch(/why 必须是一句可复核的理由/);
  });

  it('文件不存在判红', () => {
    expect(validateRegistry([registryOf('t', 'T1', { file: 'pages/no/no.uvue' })], files, src, [site]).join('\n')).toMatch(/文件不存在/);
  });

  it('重复登记判红', () => {
    const dup = [registryOf('t', 'T1'), registryOf('t', 'T2')];
    expect(validateRegistry(dup, files, src, [site]).join('\n')).toMatch(/登记重复/);
  });

  it('空登记判红：模板里找不到该 class 的承载', () => {
    expect(validateRegistry([registryOf('ghost', 'T1')], files, src, [{ file: 'pages/x/x.uvue', className: 'ghost', classes: ['ghost'], line: 1, selector: '.ghost', lines: 1, px: null }]).join('\n')).toMatch(/空登记/);
  });

  it('死登记判红：站点已清掉但条目还在', () => {
    expect(validateRegistry([registryOf('t', 'T1')], files, src, []).join('\n')).toMatch(/死登记/);
  });

  it('keyOf 口径：文件 + class 唯一定位一条规则', () => {
    expect(keyOf('pages/x/x.uvue', 't')).toBe('pages/x/x.uvue #t');
  });
});
