/**
 * 定高文字容器契约的**判据自检**（#3163 / #3156 R1）—— 证明守门有牙、不误报。
 *
 * 与 uvueFixedHeightTextContract.test.js 的分工：那边扫全仓、与基线 302 对账；
 * 这边只喂**合成样本**（synthetic/x.uvue，不进仓），验证：
 *   · 六类「定高 + 子树有字」必须判红（含 button / input / 动态 class / 祖先定高）；
 *   · 六类合规写法必须判绿（min-height / 纯图 / 死规则 / line-height / 百分比 / 兄弟文字），注释不误报；
 *   · 白名单三类（E1 / E2 / native-nav）各有登记位，且「E2 差一个载体没钉行数」「字面量想登记 E1」
 *     这类滥用必须被拒；理由太短 / 类型不合法同样被拒；
 *   · 「只减不增」是等号：加一条豁免但不动基线必然对不上。
 * allowed 一律显式注入，自检结论不随真实白名单当前内容变化。
 */
'use strict';

const { scanFixedHeightText, validateAllowed } = require('./uvueFixedHeightTextScan');

const uvue = (tpl, css) => '<template>\n' + tpl + '\n</template>\n\n<style lang="scss">\n' + css + '\n</style>\n';
const why = (text) => text + '；R1 登记理由必须能被下一位复核者读懂并复核算术。';

describe('判据自检：注入的「定高文字容器」必须判红', () => {
  const cases = [
    { name: 'view 定高 + 子树 <text>', tpl: '<view class="box"><text>正文</text></view>', css: '.box { height: 88rpx; }' },
    { name: 'button 定高（按钮文案是文字载体）', tpl: '<button class="submit">提交</button>', css: '.submit { height: 88rpx; }' },
    { name: 'input 在定高容器里（后四类载体只要实例就算）', tpl: '<view class="input-wrap"><input class="field" placeholder="请输入" /></view>', css: '.input-wrap { height: 96rpx; }' },
    { name: '动态 :class 对象键承载', tpl: '<view :class="{ box: on }"><text>正文</text></view>', css: '.box { height: 88rpx; }' },
    { name: '动态 :class 三元分支承载', tpl: '<view :class="on ? \'box\' : \'flat\'"><text>正文</text></view>', css: '.box { height: 88rpx; }' },
    { name: '高度在祖先、文字在孙辈（子树口径）', tpl: '<view class="card"><view class="row"><text>标题</text></view></view>', css: '.card { height: 200rpx; }' },
  ];

  it.each(cases)('$name', ({ tpl, css }) => {
    const scanned = scanFixedHeightText('synthetic/x.uvue', uvue(tpl, css), []);
    expect(scanned.violations).toHaveLength(1);
    expect(scanned.violations[0].reason).toMatch(/min-height/);
  });

  it('违规带上行号、class 与像素值（能直接跳到源文件那一行）', () => {
    const scanned = scanFixedHeightText('synthetic/x.uvue', uvue('<view class="box"><text>正文</text></view>', '.box { height: 88rpx; }'), []);
    expect(scanned.violations[0]).toMatchObject({ line: 2, className: 'box', px: 88 });
  });

  it('同一页面多处违规全数计入（不是只报第一处）', () => {
    const tpl = '<view class="a"><text>一</text></view>\n<view class="b"><text>二</text></view>';
    expect(scanFixedHeightText('synthetic/x.uvue', uvue(tpl, '.a { height: 88rpx; }\n.b { height: 96rpx; }'), []).violations).toHaveLength(2);
  });
});

describe('判据自检：合规写法必须判绿（防误报）', () => {
  const okCases = [
    { name: 'min-height（R1 的处置形态）', tpl: '<view class="box"><text>正文</text></view>', css: '.box { min-height: 88rpx; }' },
    { name: '定高容器里只有图片（纯装饰，无文字载体）', tpl: '<view class="pic"><image src="/a.png" /></view>', css: '.pic { height: 584rpx; }' },
    { name: '定高但模板里没有该 class 的承载（死规则）', tpl: '<view class="other" />', css: '.gone { height: 88rpx; }' },
    { name: '只有 line-height（line-height 不是 height）', tpl: '<view class="box"><text>正文</text></view>', css: '.box { line-height: 88rpx; }' },
    { name: 'height 是百分比（R1 只扫字面量 rpx）', tpl: '<view class="box"><text>正文</text></view>', css: '.box { height: 100%; }' },
    { name: '文字在定高容器的兄弟节点（不在子树里）', tpl: '<view class="box" /><text>正文</text>', css: '.box { height: 88rpx; }' },
  ];

  it.each(okCases)('$name', ({ tpl, css }) => {
    expect(scanFixedHeightText('synthetic/x.uvue', uvue(tpl, css), []).violations).toHaveLength(0);
  });

  it('CSS 注释里写着的 height 不算实现（假阳性来源）', () => {
    const css = '/* 旧口径：height: 88rpx —— 已改 min-height */\n.box { min-height: 88rpx; }';
    expect(scanFixedHeightText('synthetic/x.uvue', uvue('<view class="box"><text>正文</text></view>', css), []).violations).toHaveLength(0);
  });

  it('已登记的站点从违规里剔除，但仍留在 occurrences（liveness 判据依赖它）', () => {
    const file = 'synthetic/x.uvue';
    const src = uvue('<view class="box"><text>正文</text></view>', '.box { height: 88rpx; }');
    const allowed = [{ file, className: 'box', kind: 'native-nav', why: why('自检样本：只为验证剔除行为') }];
    const scanned = scanFixedHeightText(file, src, allowed);
    expect(scanned.violations).toHaveLength(0);
    expect(scanned.occurrences).toHaveLength(1);
  });
});

describe('白名单三类登记位（E1 / E2 / native-nav）', () => {
  const boxSource = uvue('<view class="anchor"><text class="title">标题</text></view>', '.anchor { height: 88rpx; }\n.title { width: 100%; lines: 1; text-overflow: ellipsis; }');
  const boxFiles = ['synthetic/x.uvue'];
  const boxSources = { 'synthetic/x.uvue': boxSource };

  it('E2 位可登记：锚点子树每个载体都有 lines + ellipsis、且 N×64rpx ≤ 定高 ⇒ 豁免且校验通过', () => {
    const allowed = [{ file: 'synthetic/x.uvue', className: 'anchor', kind: 'E2', why: why('88rpx 标题锚点，单行 lines:1 + ellipsis，最大档行盒 64rpx < 88rpx') }];
    expect(scanFixedHeightText('synthetic/x.uvue', boxSource, allowed).violations).toHaveLength(0);
    expect(validateAllowed(allowed, boxFiles, boxSources)).toEqual([]);
  });

  it('E2 位有牙：子树里有一个载体没 lines/ellipsis（副标题还在锚点内）⇒ 登记被拒', () => {
    const tpl = '<view class="anchor"><text class="title">标题</text><text class="sub">副标题</text></view>';
    const css = '.anchor { height: 88rpx; }\n.title { lines: 1; text-overflow: ellipsis; }';
    const file = 'synthetic/x.uvue';
    const allowed = [{ file, className: 'anchor', kind: 'E2', why: why('把副标题移出 88rpx 锚点后再登记（R6）') }];
    expect(validateAllowed(allowed, [file], { [file]: uvue(tpl, css) }).join('\n')).toMatch(/lines \+ text-overflow/);
  });

  it('E2 位有牙：行数 × 行盒超过定高 ⇒ 登记被拒', () => {
    const tpl = '<view class="anchor"><text class="title">标题</text></view>';
    const css = '.anchor { height: 88rpx; }\n.title { lines: 4; text-overflow: ellipsis; }';
    const file = 'synthetic/x.uvue';
    const allowed = [{ file, className: 'anchor', kind: 'E2', why: why('四行 256rpx 装不进 88rpx，必须被拒') }];
    expect(validateAllowed(allowed, [file], { [file]: uvue(tpl, css) }).join('\n')).toMatch(/256rpx > height 88rpx/);
  });

  it('E1 位有牙：字面量定高不得登记为 E1（E1 必须是 usableHeight 现算）', () => {
    const allowed = [{ file: 'synthetic/x.uvue', className: 'anchor', kind: 'E1', why: why('试图把字面量 scroll-view 登记成滚动视口') }];
    expect(validateAllowed(allowed, boxFiles, boxSources).join('\n')).toMatch(/E1.*usableHeight/);
  });

  it('native-nav 位可登记：只认 register / forgot-password 两页', () => {
    const good = [{ file: 'pages/register/register.uvue', className: 'nav-bar-title-block', kind: 'native-nav', why: why('微信原生导航适配页头胶囊与标题，页头段零动作') }];
    expect(validateAllowed(good, ['pages/register/register.uvue'], { 'pages/register/register.uvue': boxSource }).filter((p) => /native-nav/.test(p))).toEqual([]);
    const bad = [{ file: 'pages/login/login.uvue', className: 'x', kind: 'native-nav', why: why('错误页也想豁免') }];
    expect(validateAllowed(bad, ['pages/login/login.uvue'], { 'pages/login/login.uvue': boxSource }).join('\n')).toMatch(/native-nav 只认/);
  });

  it('登记必须带可复核理由（>20 字）且类型合法', () => {
    const problems = validateAllowed([{ file: 'synthetic/x.uvue', className: 'anchor', kind: 'E9', why: '短' }], boxFiles, boxSources).join('\n');
    expect(problems).toMatch(/kind=E9/);
    expect(problems).toMatch(/>20 字/);
  });
});

describe('「只减不增」是等号：加一条豁免不动基线必然对不上', () => {
  it('两处违规 + 只豁免一处 ⇒ 读数 1 ≠ 基线 2（真实登记必须同批动基线）', () => {
    const file = 'synthetic/x.uvue';
    const src = uvue('<view class="a"><text>一</text></view>\n<view class="b"><text>二</text></view>', '.a { height: 88rpx; }\n.b { height: 96rpx; }');
    const baseline = scanFixedHeightText(file, src, []).violations.length;
    expect(baseline).toBe(2);
    const allowed = [{ file, className: 'a', kind: 'E2', why: why('只作自检样本：登记必须与基线成对改') }];
    const paired = scanFixedHeightText(file, src, allowed).violations.length;
    expect(paired).not.toBe(baseline);
    expect(paired).toBe(baseline - 1);
  });
});
