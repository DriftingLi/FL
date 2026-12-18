/**
 * 共享按压原语的接线契约（#3306）：类定义唯一、分端只在 usePressable、两个示范点的模板接线。
 * 行为腿看 forumPressBehavior.test.js（纯 UTS 状态机）；本件只钉接线文本，不替代各端编译。
 */
const h = require('./contractHarness');

const SHARED_SCSS = 'styles/forum-press.scss';
const COMPOSABLE = 'composables/usePressable.uts';
const DETAIL = 'pages/forum/forum-detail.uvue';
const CARD = 'pages/forum/components/forum-topic-card.uvue';
const MARKDOWN_INPUT = 'pages/forum/components/forum-markdown-input.uvue';
const PRESS_CLASS = 'forum-press--pressed';

const flat = (s) => s.replace(/\s+/g, ' ');

/** 反引号外裸写的按压共享类（定义唯一性用）：排除 usePressable 常量右值那一次。 */
function scssClassRules(text) {
  return (text.match(/\.forum-press--pressed\b/g) || []).length;
}

/** 模板接线违规：同一开始标签上必须齐 six 件（共享类动态稿 + hover 稿 + 触摸三事件 + 原 @click）。 */
function pressAttrViolations(src, classNeedle, clickExpr) {
  const out = [];
  const tags = src.match(/<view\b[^>]*>/g) || [];
  const hits = tags.filter((t) => t.includes('class="' + classNeedle + '"'));
  if (hits.length !== 1) {
    out.push(`.${classNeedle} 开始标签应唯一，实际 ${hits.length}`);
    return out;
  }
  const tag = hits[0];
  for (const a of [':class="pressClass"', ':hover-class="hoverClass"',
    '@touchstart="onDown"', '@touchend="onUp"', '@touchcancel="onCancel"', '@click="' + clickExpr + '"']) {
    if (!tag.includes(a)) out.push(`缺少 ${a}`);
  }
  if ((tag.match(/@click=/g) || []).length !== 1) out.push('@click 应恰好一个（业务 handler 不被替换）');
  if ((tag.match(/@touchstart=/g) || []).length !== 1) out.push('@touchstart 应恰好一个');
  if (out.length === 0) {
    const script = src.slice(src.indexOf('<script'));
    if (!/import\s+\{\s*usePressable\s*\}\s+from\s+'(?:\.\.\/)*composables\/usePressable'/.test(script)) out.push('未从 composables/usePressable 导入');
    if (!/const\s*\{\s*pressClass\s*,\s*hoverClass\s*,\s*onDown\s*,\s*onUp\s*,\s*onCancel\s*\}\s*=\s*usePressable\(\)/.test(script)) out.push('未展开 usePressable() 的六个字段');
    const style = src.slice(src.indexOf('<style'));
    if (!/@import\s+'((?:\.\.\/)+)styles\/forum-press\.scss';/.test(style)) out.push('style 未 @import 共享 scss');
    else {
      // 共享类必须排在基础规则之后：同特异性下后写者胜，否则 .topic-card 的白底会盖掉按压底色。
      const importAt = style.search(/@import\s+'((?:\.\.\/)+)styles\/forum-press\.scss';/);
      const baseAt = style.indexOf('.' + classNeedle + ' {');
      if (baseAt < 0 || importAt < baseAt) out.push('共享 scss 须在 .' + classNeedle + ' 基础规则之后导入（按压类后置才能覆盖底色）');
    }
    if (!src.includes('lang="scss"')) out.push('style 非 scss');
    if (hits[0].includes('FORUM_PRESS_CLASS') || script.includes("'" + PRESS_CLASS + "'")) out.push('页面不得写死共享类名');
  }
  return out;
}

describe('共享按压原语：唯一视觉类与单点分端（#3306）', () => {
  it('全仓只有 styles/forum-press.scss 定义 .forum-press--pressed 类规则，恰好一份', () => {
    const scssSources = h.filesUnder('.', /\.(s?css|uvue|uts)$/, false).filter((f) => h.read(f).includes(PRESS_CLASS));
    expect(scssSources.sort()).toEqual([SHARED_SCSS, COMPOSABLE].sort());
    const css = h.read(SHARED_SCSS);
    expect(scssClassRules(css)).toBe(1);
    const rule = flat(css).match(/\.forum-press--pressed\s*\{([^}]*)\}/);
    expect(rule).not.toBeNull();
    const body = rule[1];
    expect(body).toContain('background-color: rgba(0, 0, 0, 0.06);');
    expect(body).toContain('opacity: 0.96;');
    expect(body).not.toMatch(/transform|scale|width|height|margin|padding|border|position|font/);
  });

  it('只有 usePressable 持有共享类名、hover-class 值与按压分端指令；无第二个按压实现', () => {
    const comp = h.read(COMPOSABLE);
    expect(comp).toContain("export const FORUM_PRESS_CLASS : string = 'forum-press--pressed'");
    expect(comp).toContain("import { createPressState } from '../utils/forumPressState'");
    expect(comp).toContain('// #ifdef MP-WEIXIN');
    expect(comp).toContain('// #ifdef APP');
    expect(comp).toContain("hoverClass = FORUM_PRESS_CLASS");
    expect(comp).toContain('pressClass.value = next ? FORUM_PRESS_CLASS : \'\'');
    expect(comp).not.toMatch(/setTimeout|setInterval|hover-start-time|hover-stay-time|<view/);
    // 示范两页 + #3309 的五键工具条（在 forum-markdown-input 内）；页面模板无任何条件编译（分端只此一处）。
    const users = h.filesUnder('.', /\.uvue$/, true).filter((f) => !f.startsWith('uni_modules/') && h.read(f).includes('usePressable'));
    expect(users.sort()).toEqual([CARD, DETAIL, MARKDOWN_INPUT].sort());
    for (const f of [DETAIL, CARD, MARKDOWN_INPUT]) {
      const src = h.read(f);
      const tmpl = src.slice(0, src.indexOf('<script'));
      expect(tmpl).not.toMatch(/#ifdef|#ifndef|#endif|hover-start-time|hover-stay-time/);
    }
  });

  it('无其它 uvue 自带按压视觉实现（只本票共享 class；旧 app-icon-button 不在本票接线范围）', () => {
    const src = h.read(CARD);
    expect(src).not.toContain('app-icon-button');
    expect(src).not.toContain('app-icon-button--pressed');
    expect(h.read(COMPOSABLE)).not.toContain('transform');
  });
});

describe('两个示范点接线（#3306）', () => {
  it('帖子详情「更多」透明命中盒保留字面 class 与 @click，接上按压', () => {
    const src = h.read(DETAIL);
    expect(pressAttrViolations(src, 'title-more-hit', 'onOpenMoreMenu')).toEqual([]);
    expect(src).toContain('<view class="title-more-hit" :class="pressClass" :hover-class="hoverClass" @touchstart="onDown" @touchend="onUp" @touchcancel="onCancel" @click="onOpenMoreMenu"></view>');
    expect(src.match(/@click="onOpenMoreMenu"/g)).toHaveLength(1);
  });

  it('论坛列表整卡根节点保留 topic-card 与 onCardClick，接上按压；子控件不接', () => {
    const src = h.read(CARD);
    expect(pressAttrViolations(src, 'topic-card', 'onCardClick')).toEqual([]);
    expect(src).toContain('<view class="topic-card" :class="pressClass" :hover-class="hoverClass" @touchstart="onDown" @touchend="onUp" @touchcancel="onCancel" @click="onCardClick">');
    expect(src).toContain('@click.stop="onReplyClick"');
    expect(src.match(/@touchstart=/g)).toHaveLength(1);
    expect(src.match(/usePressable\(\)/g)).toHaveLength(1);
  });
});

describe('五键工具条接线（#3309）：同一份共享按压类挂在每一枚中文键上', () => {
  const keyTags = (src) => src.match(/<view\b[^>]*class="toolbar-item"[^>]*>/g) || [];

  it('工具条的键是 v-for 单一模板：挂共享类动态稿、hover 稿、三触摸事件与业务点击，无第二套按压实现', () => {
    const src = h.read(MARKDOWN_INPUT);
    const hits = keyTags(src);
    expect(hits.length).toBe(1);
    const tag = hits[0];
    for (const a of [':class="pressClass"', ':hover-class="hoverClass"', '@touchstart="onDown"',
      '@touchend="onUp"', '@touchcancel="onCancel"', '@click="onToolbarTap(idx)"']) {
      expect([a, tag.includes(a)]).toEqual([a, true]);
    }
    expect(src.match(/usePressable\(\)/g)).toHaveLength(1);
    const tmpl = src.slice(0, src.indexOf('<script'));
    expect(tmpl).not.toMatch(/#ifdef|#ifndef|#endif|FORUM_PRESS_CLASS|forum-press--pressed/);
  });

  it('注入自检：删任一接线必被识别为缺失', () => {
    const src = h.read(MARKDOWN_INPUT);
    const required = [':class="pressClass"', ':hover-class="hoverClass"', '@touchstart="onDown"',
      '@touchend="onUp"', '@touchcancel="onCancel"', '@click="onToolbarTap(idx)"'];
    for (const a of required) {
      const broken = src.replace(' ' + a, '');
      const tag = keyTags(broken)[0];
      expect([a, tag.includes(a)]).toEqual([a, false]);
    }
  });
});

describe('判据判别力（注入自检）', () => {
  it('真模板 → 无违规；删取消接线/换 @click → 必红', () => {
    const src = h.read(CARD);
    expect(pressAttrViolations(src, 'topic-card', 'onCardClick')).toEqual([]);
    expect(pressAttrViolations(src.replace(' @touchcancel="onCancel"', ''), 'topic-card', 'onCardClick')).toEqual(['缺少 @touchcancel="onCancel"']);
    expect(pressAttrViolations(src.replace('@click="onCardClick"', '@click="onReplyClick"'), 'topic-card', 'onCardClick')).not.toEqual([]);
    expect(pressAttrViolations(src.replace(':hover-class="hoverClass"', ''), 'topic-card', 'onCardClick')).toEqual(['缺少 :hover-class="hoverClass"']);
    expect(pressAttrViolations(src.replace(':class="pressClass" ', ''), 'topic-card', 'onCardClick')).toEqual(['缺少 :class="pressClass"']);
    // 注入自检：把 @import 挪回 style 顶部（按压规则先于 .topic-card 输出）⇒ 级联判据必红。
    const importLine = "    @import '../../../styles/forum-press.scss';";
    const moved = src.replace(importLine + '\n', '').replace('<style lang="scss">\n', '<style lang="scss">\n' + importLine + '\n');
    expect(moved).not.toBe(src);
    expect(pressAttrViolations(moved, 'topic-card', 'onCardClick')).toContain('共享 scss 须在 .topic-card 基础规则之后导入（按压类后置才能覆盖底色）');
  });

  it('真模板 → 无违规；两页 @click 串错（接成对方的 handler）必红', () => {
    const src = h.read(DETAIL);
    expect(pressAttrViolations(src, 'title-more-hit', 'onOpenMoreMenu')).toEqual([]);
    expect(pressAttrViolations(src.replace('@click="onOpenMoreMenu"', '@click="onCardClick"'), 'title-more-hit', 'onOpenMoreMenu')).toEqual(['缺少 @click="onOpenMoreMenu"']);
    expect(pressAttrViolations(src.replace(' @touchend="onUp"', ''), 'title-more-hit', 'onOpenMoreMenu')).toEqual(['缺少 @touchend="onUp"']);
  });

  it('样式判据：duplicate 定义 / 加 scale / 改掉透明度均能识别', () => {
    const css = h.read(SHARED_SCSS);
    const twice = css + css;
    expect(scssClassRules(twice)).toBe(2);
    const scaled = css.replace('opacity: 0.96;', 'opacity: 0.96; transform: scale(0.98);');
    expect(flat(scaled).match(/\.forum-press--pressed\s*\{([^}]*)\}/)[1]).toMatch(/transform|scale/);
    const wrongOpacity = css.replace('opacity: 0.96;', 'opacity: 0.9;');
    expect(wrongOpacity).not.toContain('opacity: 0.96;');
    const noDarken = css.replace('background-color: rgba(0, 0, 0, 0.06);', '');
    expect(noDarken).not.toContain('rgba(0, 0, 0, 0.06)');
  });
});
