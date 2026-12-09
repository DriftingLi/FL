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
  selectorClasses,
} = require('./uvueTemplateScan');
const { splitMpOverlay } = require('./uvueMpOverlay');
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
 * 逐页棘轮的页面清单（#3163 第 4 条）—— G0 落地时为空；#3164 批 1 收口追加 9 页；#3165 批 2 追加 13 页；
 * #3166 批 3 追加 23 页 ⇒ 45 页；#3167 批 4 追加 16 页 ⇒ **61 页 = 61 条路由全量收口**。
 *
 * 追加位置：批 1–4 各自收口时，把本批已把 font-size: $token 全部包进 calc 的页面加进来：
 *   const FONT_SCALE_ADOPTED_PAGES = ['pages/search/search.uvue'];
 * 每加一页，同批把下面的 FONT_SCALE_ADOPTED_PAGES_BASELINE 加 1（**只增不减**）。
 * 加入后「已加入的每页都必须 0 处」那条 it 会对每页执行：
 *   expect(uncoveredFontSizeSites(page, readSource(page))).toEqual([]);
 *
 * **#3165 起的口径修正（批 2 暴露的 G0 缺口）**：判据原先是裸的
 * `fontSizeTokenSites(...) === []` —— 那只在「页面压根没用 $token 字号」时成立，批 1 的 9 页
 * 恰好都是这种（forum 唯一一处 token 落在 .msg-icon 字形上，被 icon 白名单跳过）。
 * 批 2 的 search / job-detail / profile / app-chip 用的正是 `font-size: $font-size-*`，
 * 它们的跟随能力**落在 MP 覆盖层的 calc 里**（spec §2.1：原值不动，斜率叠进覆盖层），
 * 裸判据会把「已经跟随」的页面判红、逼人把 token 退成 rpx 字面量（设计系统退化）。
 * ⇒ 判据改为 `uncoveredFontSizeSites`：token 站点若在 MP 覆盖层里有同 class 的
 * `calc(#{$token} + 0.5 * (1rem - 16px))` 即算已覆盖；覆盖层被删/被改错，站点立刻重新变红，
 * 牙还在，只是对准了「未跟随」而不是「用了 token」。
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
  // #3165 批 2：T2 13 页（register 属原生导航页，页头 R6 豁免不影响字号跟随）
  'pages/courses/course-detail.uvue',
  'pages/practice/practice.uvue',
  'pages/profile/profile.uvue',
  'pages/resume/resume-edit.uvue',
  'pages/search/search.uvue',
  'pages/recruiter/resumes.uvue',
  'pages/jobs/job-detail.uvue',
  'pages/practice/practice-do.uvue',
  'pages/profile/personal-info.uvue',
  'pages/profile/wrong-questions.uvue',
  'pages/register/register.uvue',
  'pages/index/index.uvue',
  'pages/notifications/notifications.uvue',
  // #3166 批 3：T3 23 页（ai-assistant 单列；batch 内 36 文件覆盖层含 14 共享件，页面棘轮只数页）
  'pages/profile/favorites.uvue',
  'pages/featured/featured-detail.uvue',
  'pages/points/task-center.uvue',
  'pages/resume/resume.uvue',
  'pages/ai-assistant/ai-assistant.uvue',
  'pages/ai-assistant/ai-settings.uvue',
  'pages/exam/mock-exam.uvue',
  'pages/profile/personal-activity.uvue',
  'pages/forum/check-in.uvue',
  'pages/practice/practice-report.uvue',
  'pages/recruiter/me.uvue',
  'pages/recruiter/home.uvue',
  'pages/courses/courses.uvue',
  'pages/resources/my-purchases.uvue',
  'pages/ai-assistant/custom-models.uvue',
  'pages/featured/featured-list.uvue',
  'pages/recruiter/contacts.uvue',
  'pages/recruiter/jobs.uvue',
  'pages/recruiter/resume-detail.uvue',
  'pages/jobs/job-list.uvue',
  'pages/courses/chapter-view.uvue',
  'pages/guide/choose-cert.uvue',
  'pages/points/points-detail.uvue',
  // #3167 批 4：T4 16 页（只承诺不崩版；app-button 是共享件，不进本清单）
  'pages/resume/resume-attach.uvue',
  'pages/profile/mock-exam-records.uvue',
  'pages/profile/practice-records.uvue',
  'pages/recruiter/login.uvue',
  'pages/points/points-goods-detail.uvue',
  'pages/practice/real-exam-papers.uvue',
  'pages/profile/records.uvue',
  'pages/exam-info/exam-info.uvue',
  'pages/recruiter/job-edit.uvue',
  'pages/resources/materials.uvue',
  'pages/resources/my-uploads.uvue',
  'pages/points/points-rules.uvue',
  'pages/profile/settings.uvue',
  'pages/exam/mock-exam-result.uvue',
  'pages/points/points-exchange-records.uvue',
  'pages/recruiter/applications.uvue',
];
const FONT_SCALE_ADOPTED_PAGES_BASELINE = 61;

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

/** 归一化 calc 值：去掉全部空白，便于与覆盖层逐字比较。 */
const normCalc = (text) => String(text).replace(/\s+/g, '');

/**
 * cssRules 是给纯 CSS 写的大括号栈解析器，**不认 SCSS 的 #{} 插值** ——
 * `#{` 里的花括号会被当成规则块开头，把 `font-size: calc(#{$x} + …)` 切碎。
 * 解析前把插值换成一对私用区哨兵，比较时再原样比（哨兵两边同款 ⇒ 不影响语义）。
 */
const hideInterp = (text) => String(text).replace(/#\{([^}]*)\}/g, '\u0001$1\u0002');

/** 归一化（含插值折叠）—— 覆盖层与判据两侧都过它，比较才是同一种形状。 */
const normValue = (text) => normCalc(hideInterp(text));

/** spec §2.1 的覆盖层写法：calc(#{$token} + 0.5 * (1rem - 16px))。 */
const calcWrap = (token) => normValue('calc(#{' + token + '} + 0.5 * (1rem - 16px))');

/**
 * 纯函数：MP 覆盖层里「已 calc 包裹」的 (class → 声明值集合)。
 * 只收 font-size / line-height：其余属性不进覆盖层，出现了也不该被当跟随证据。
 */
function overlayCalcDecls(source) {
  const { overlay } = splitMpOverlay(styleTextOf(source));
  const map = new Map();
  if (overlay.trim().length === 0) return map;
  for (const rule of flattenRules(cssRules(hideInterp(overlay)))) {
    const classes = selectorClasses(rule.selector);
    for (const d of rule.decls) {
      if (d.prop !== 'font-size' && d.prop !== 'line-height') continue;
      for (const cls of classes) {
        if (!map.has(cls)) map.set(cls, new Set());
        map.get(cls).add(normValue(d.value));
      }
    }
  }
  return map;
}

/**
 * 纯函数：单页「$token 字号**未**被覆盖层 calc 接住」的处数（逐页棘轮的真实判据）。
 * 覆盖层里同 class 出现 calc(#{$token} + 0.5 * (1rem - 16px)) 才算覆盖。
 */
function uncoveredFontSizeSites(file, source) {
  const decls = overlayCalcDecls(source);
  return fontSizeTokenSites(file, source).filter((site) => {
    const want = calcWrap(site.value.trim());
    const classes = selectorClasses(site.selector);
    return !classes.some((cls) => (decls.get(cls) || new Set()).has(want));
  });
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
    expect(FONT_SCALE_ADOPTED_PAGES_BASELINE).toBe(61);
    expect(FONT_SCALE_ADOPTED_PAGES).toHaveLength(FONT_SCALE_ADOPTED_PAGES_BASELINE);
  });

  it('已加入的每页都必须 0 处（追加位置见 FONT_SCALE_ADOPTED_PAGES 注释）', () => {
    for (const page of FONT_SCALE_ADOPTED_PAGES) {
      expect({ page, sites: uncoveredFontSizeSites(page, readSource(page)) }).toEqual({ page, sites: [] });
    }
  });

  it('判据有牙：token 字号没有被覆盖层 calc 接住就判红，接住了判绿（#3165 口径）', () => {
    const bare = uvue('<view class="t" />', '.msg-text { font-size: $font-size-md; }');
    expect(uncoveredFontSizeSites('synthetic/x.uvue', bare)).toHaveLength(1);
    const covered = uvue(
      '<view class="t" />',
      '.msg-text { font-size: $font-size-md; }\n/* #ifdef MP-WEIXIN */\n.msg-text { font-size: calc(#{$font-size-md} + 0.5 * (1rem - 16px)); }\n/* #endif */',
    );
    expect(uncoveredFontSizeSites('synthetic/x.uvue', covered)).toEqual([]);
    // 覆盖层写错 token（换了量级）不算覆盖 —— 防止「随便写条 calc 就蒙混过关」
    const wrong = uvue(
      '<view class="t" />',
      '.msg-text { font-size: $font-size-md; }\n/* #ifdef MP-WEIXIN */\n.msg-text { font-size: calc(#{$font-size-sm} + 0.5 * (1rem - 16px)); }\n/* #endif */',
    );
    expect(uncoveredFontSizeSites('synthetic/x.uvue', wrong)).toHaveLength(1);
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
