/**
 * 适老化 G0「定高文字容器」契约（#3163；判定式来自 #3156 R1）—— 全仓 .uvue 源码守护。
 *
 * 为什么需要它：微信字号跟随后，文字行盒会随系统字号变大，而**写死 height 的容器**不会长 ——
 * 文字被裁、被省略、压到相邻元素上。R1 的处置是「违规处把 height 改同值 min-height」，
 * 本契约把「还有多少处没改」变成可机检的读数：**只减不增**。
 *
 * 判定式、白名单三类（E1 / E2 / native-nav）、基线的来路都在 utils/uvueFixedHeightTextScan.js
 * 的文件头（那是本契约的唯一真源，注释不在此复述，免得两处漂移）。本文件只做三件事：
 *   ① 扫全仓，把读数与基线 301 对账（等号，不是 ≤）；
 *   ② 白名单 liveness + 三类校验；
 *   ③ R6 页头锚点与「逐页棘轮」两条按 #3163 原文落在同一份契约里。
 * 判据自检（注入样本必红/必绿）在 uvueFixedHeightTextSelfCheck.test.js。
 *
 * 边界（写实，不宣称覆盖）：只认 <style> 里的字面量 height: Nrpx —— 内联 style、:style、
 * height: auto / % / calc() 不扫；行号取模板节点，规则行号只作附注；:class 三元里的裸标识符
 * 可能被收成幻影承载（只有恰好同名且带字面量 height 时才影响判据）。
 */
'use strict';

const {
  readSource,
  lineAt,
  styleTextOf,
  stripCssComments,
  cssRules,
  flattenRules,
  classDecls,
} = require('./uvueTemplateScan');
const {
  FILES,
  FIXED_HEIGHT_TEXT_ALLOWED,
  ALLOWED_KINDS,
  NATIVE_NAV_PAGES,
  FIXED_HEIGHT_TEXT_BASELINE,
  scanFixedHeightText,
  validateAllowed,
  deadAllowed,
} = require('./uvueFixedHeightTextScan');

/* ---------------------------------------------------------------- 逐页棘轮 */

/**
 * 逐页棘轮的页面清单（#3163 第 4 条）—— G0 落地时为空；#3164 批 1 收口时追加本批 9 页。
 *
 * 追加位置：批 1–4 各自收口时，把本批已把 font-size: $token 全部包进 calc 的页面加进来：
 *   const FONT_SCALE_ADOPTED_PAGES = ['pages/search/search.uvue'];
 * 每加一页，同批把下面的 FONT_SCALE_ADOPTED_PAGES_BASELINE 加 1（**只增不减**）。
 * 加入后「已加入的每页都必须 0 处」那条 it 会对每页执行：
 *   expect(fontSizeTokenSites(page, readSource(page))).toEqual([]);
 */
const FONT_SCALE_ADOPTED_PAGES = [
  'pages/forum/forum-detail.uvue',
  'pages/forum/forum-create.uvue',
  'pages/forum/forum.uvue',
  'pages/mall/mall.uvue',
  'pages/dashboard/dashboard.uvue',
  'pages/forgot-password/forgot-password.uvue',
  'pages/profile/help-center.uvue',
  'pages/login/login.uvue',
  'pages/profile/notebook.uvue',
];
const FONT_SCALE_ADOPTED_PAGES_BASELINE = 9;

/**
 * 字形图标白名单（spec §2.5 第 ② 类）：挂 `*icon*` class 的字号是**字形尺寸**，
 * 跟着字号放大会把图标挤出容器，故不包 calc —— 逐页棘轮同样跳过这些站点。
 * 只认 class 名里的 icon，不认任意选择器（防「给正文起个 icon 名」绕过棘轮）。
 */
function isGlyphIconSelector(selector) {
  return String(selector)
    .split(',')
    .some((part) => /\.(?:[\w-]*-)?icon[\w-]*\b/i.test(part.trim()));
}

/**
 * 纯函数：单页 font-size 声明里「值为 $token 且未被 calc 包裹」的处数。
 * calc 包裹的写法（spec §2.1）：font-size: calc($font-size-md + 0.5 * (1rem - 16px))。
 */
function fontSizeTokenSites(file, source) {
  const css = stripCssComments(styleTextOf(source));
  const out = [];
  for (const rule of flattenRules(cssRules(css))) {
    for (const d of rule.decls) {
      if (d.prop !== 'font-size') continue;
      const value = d.value.trim();
      if (!/^\$/.test(value)) continue;
      if (isGlyphIconSelector(rule.selector)) continue;
      out.push({ file, line: d.line, selector: rule.selector, value });
    }
  }
  return out;
}

/* ---------------------------------------------------------------- 真实扫描 */

describe('全仓真实扫描：基线 301（只减不增）', () => {
  const scanned = FILES.map((file) => ({ file, ...scanFixedHeightText(file, readSource(file), FIXED_HEIGHT_TEXT_ALLOWED) }));
  const all = scanned.flatMap((s) => s.occurrences);
  const violations = scanned.flatMap((s) => s.violations);

  console.log('[fixed-height-text] 读数=' + violations.length + ' 基线=' + FIXED_HEIGHT_TEXT_BASELINE + ' 命中=' + all.length + ' 白名单=' + FIXED_HEIGHT_TEXT_ALLOWED.length + ' 文件=' + FILES.length);

  it('扫描面自检：文件数 / 命中数都在量级上（防扫描器空转）', () => {
    expect(FILES.length).toBeGreaterThan(100);
    expect(all.length).toBeGreaterThan(100);
  });

  it('读数 === 基线：新增一处判红，清掉一处也要同批减基线', () => {
    if (violations.length !== FIXED_HEIGHT_TEXT_BASELINE) {
      const detail = violations.slice(0, 10).map((v) => v.file + ':' + v.line + ' .' + v.className + ' height:' + v.px + 'rpx').join('\n');
      console.log('[fixed-height-text] 与基线不一致（读数 ' + violations.length + ' / 基线 ' + FIXED_HEIGHT_TEXT_BASELINE + '）：\n' + detail);
    }
    expect(violations.length).toBe(FIXED_HEIGHT_TEXT_BASELINE);
  });

  it('白名单登记都是活的：每条必须命中真实站点（死登记判红）', () => {
    expect(deadAllowed(FIXED_HEIGHT_TEXT_ALLOWED, all)).toEqual([]);
  });

  it('白名单登记必须通过三类校验（#3164 批 1 起：页头 E2 锚点 1 条）', () => {
    expect(validateAllowed(FIXED_HEIGHT_TEXT_ALLOWED)).toEqual([]);
    expect(FIXED_HEIGHT_TEXT_ALLOWED).toHaveLength(1);
    expect(FIXED_HEIGHT_TEXT_ALLOWED[0]).toMatchObject({
      file: 'components/app-nav-bar/app-nav-bar.uvue',
      className: 'nav-bar-title-block',
      kind: 'E2',
    });
  });
});

describe('R6 页头锚点：.nav-bar-title-block 是 E2 目标位（当前仍在基线内）', () => {
  const NAV = 'components/app-nav-bar/app-nav-bar.uvue';
  const navSource = readSource(NAV);
  const navCss = stripCssComments(styleTextOf(navSource));
  const navScanned = scanFixedHeightText(NAV, navSource, FIXED_HEIGHT_TEXT_ALLOWED);
  const declsOf = (cls) => classDecls(navCss, cls);

  it('.nav-bar-title-block 保 88rpx 定高（R6 的对齐锚点）', () => {
    expect(declsOf('nav-bar-title-block').find((d) => d.prop === 'height').value).toBe('88rpx');
  });

  it('.nav-bar-title 是 lines:1 + ellipsis（锚点里的标题必须单行可省略）', () => {
    const decls = declsOf('nav-bar-title');
    expect(decls.find((d) => d.prop === 'lines').value).toBe('1');
    expect(decls.find((d) => d.prop === 'text-overflow').value).toMatch(/ellipsis/);
  });

  it('锚点当前计在基线里；批 1（#3164）已把副标题移出锚点 ⇒ 只剩单行标题', () => {
    const occ = navScanned.occurrences.find((o) => o.className === 'nav-bar-title-block');
    expect(occ).toBeDefined();
    expect(occ.px).toBe(88);
    const hasCarrier = (cls) => occ.carriers.some((c) => c.classes.includes(cls));
    expect(hasCarrier('nav-bar-title')).toBe(true);
    // R6「副标题外移」：副标题不再落在 88rpx 锚点的子树里 —— 它在锚点之下自成一行、可随字号长高。
    expect(hasCarrier('nav-bar-subtitle')).toBe(false);
  });

  it('副标题外移后仍在页头件里（不是被删掉）：.nav-bar-subtitle-row 在 .nav-bar-body 之下、无定高', () => {
    expect(navCss).toMatch(/\.nav-bar-subtitle-row\s*\{[^}]*\}/);
    const row = (navCss.match(/\.nav-bar-subtitle-row\s*\{[^}]*\}/) || [''])[0];
    expect(row).not.toMatch(/(^|[^-])height\s*:/);
    expect(navSource.indexOf('class="nav-bar-subtitle-row"')).toBeGreaterThan(navSource.indexOf('class="nav-bar-body"'));
  });

  it('横向几何来自 titleBlockStyle（capsuleLeft 现算，不写死）——细节归 appNavBarCapsuleToolbarContract', () => {
    expect(navSource).toContain('const titleBlockStyle = computed');
    expect(navSource).toMatch(/safeArea\.value\.capsuleLeft/);
    expect(navSource).toMatch(/CAPSULE_CLEARANCE_RPX/);
  });

  it('原生导航两页仍在仓内（native-nav 登记位的 liveness）', () => {
    for (const page of NATIVE_NAV_PAGES) expect(FILES).toContain(page);
  });
});

describe('逐页棘轮：font-size: $token 未包 calc（初始清单为空，批 1–4 追加）', () => {
  it('清单条数与基线一致（只增不减：删页也要同批改基线）', () => {
    expect(FONT_SCALE_ADOPTED_PAGES_BASELINE).toBe(9);
    expect(FONT_SCALE_ADOPTED_PAGES).toHaveLength(FONT_SCALE_ADOPTED_PAGES_BASELINE);
  });

  it('已加入的每页都必须 0 处（追加位置见 FONT_SCALE_ADOPTED_PAGES 注释）', () => {
    for (const page of FONT_SCALE_ADOPTED_PAGES) {
      expect({ page, sites: fontSizeTokenSites(page, readSource(page)) }).toEqual({ page, sites: [] });
    }
  });

  it('判据有牙：字形图标（*icon* class）的 token 字号不包 calc 也判绿，正文仍判红', () => {
    const icon = uvue('<view class="t" />', '.msg-icon { font-size: $font-size-2xl; }');
    expect(fontSizeTokenSites('synthetic/x.uvue', icon)).toEqual([]);
    const body = uvue('<view class="t" />', '.msg-text { font-size: $font-size-2xl; }');
    expect(fontSizeTokenSites('synthetic/x.uvue', body)).toHaveLength(1);
  });

  it('判据有牙：font-size: $token 判红，calc 包裹判绿', () => {
    const red = uvue('<view class="t" />', '.t { font-size: $font-size-md; }');
    expect(fontSizeTokenSites('synthetic/x.uvue', red)).toHaveLength(1);
    const green = uvue('<view class="t" />', '.t { font-size: calc($font-size-md + 0.5 * (1rem - 16px)); }');
    expect(fontSizeTokenSites('synthetic/x.uvue', green)).toEqual([]);
  });

  it('扫描面自检：全仓仍有未包 calc 的 token 引用（防扫描器空转）', () => {
    const total = FILES.reduce((n, f) => n + fontSizeTokenSites(f, readSource(f)).length, 0);
    expect(total).toBeGreaterThan(50);
  });
});

/** 合成样本的最小 UVUE 外壳（样本不进仓，只作内存输入）。 */
const uvue = (tpl, css) => '<template>\n' + tpl + '\n</template>\n\n<style lang="scss">\n' + css + '\n</style>\n';
