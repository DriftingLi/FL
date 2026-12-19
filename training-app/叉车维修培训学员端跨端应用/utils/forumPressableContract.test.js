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

/** 条件编译指令行数（与 conditionalCompileWhitelistContract 的 BASE 同一口径）。 */
const gatesOf = (src) => src.split(/\r?\n/).filter((l) => /^[ \t]*(?:(?:\/\/|<!--|\/\*|\*)[ \t]*)?#(?:ifdef|ifndef|endif)\b/.test(l)).length;

/** 反引号外裸写的按压共享类（定义唯一性用）：排除 usePressable 常量右值那一次。 */
function scssClassRules(text) {
  return (text.match(/\.forum-press--pressed\b/g) || []).length;
}

/** 解析源内所有 usePressable() 展开（允许实例前缀重命名）；返回 后缀→绑定名 映射。 */
function pressBindings(src) {
  const script = src.slice(src.indexOf('<script'));
  const out = {};
  const re = /const\s*\{([^}]*)\}\s*=\s*usePressable\(\)/g;
  let m;
  while ((m = re.exec(script))) {
    for (const part of m[1].split(',')) {
      const kv = part.split(':').map((x) => x.trim());
      if (kv.length < 2) continue;
      for (const k of ['pressClass', 'hoverClass', 'onDown', 'onUp', 'onCancel']) {
        if (kv[0] === k) out[kv[1].replace(/PressClass$|HoverClass$|Down$|Up$|Cancel$/, '')] = { pressClass: kv[1] };
      }
    }
  }
  return out;
}

/** 给定完整绑定名（可能带实例前缀），返回六属性期望串；标签未引用任何已登记状态时退回规范名（让报错仍是「缺少 …」）。 */
function bindingOf(src, tag) {
  const all = [];
  const script = src.slice(src.indexOf('<script'));
  const re = /const\s*\{([^}]*)\}\s*=\s*usePressable\(\)/g;
  let m;
  while ((m = re.exec(script))) {
    const st = {};
    for (const part of m[1].split(',')) {
      const kv = part.split(':').map((x) => x.trim());
      if (kv.length < 2) continue;
      st[kv[0]] = kv[1];
    }
    if (['pressClass', 'hoverClass', 'onDown', 'onUp', 'onCancel'].every((k) => st[k])) all.push(st);
  }
  const cls = (tag.match(/\s:class="([^"]*)"/) || [])[1] || '';
  return all.find((st) => cls.includes(st.pressClass)) || { pressClass: 'pressClass', hoverClass: 'hoverClass', onDown: 'onDown', onUp: 'onUp', onCancel: 'onCancel' };
}

/** 模板接线违规：同一开始标签上必须齐 six 件（共享类动态稿 + hover 稿 + 触摸三事件 + 原 @click）。 */
function pressAttrViolations(src, classNeedle, clickExpr) {
  const out = [];
  const tags = (src.match(/<view\b[^>]*>/g) || []).filter((t) => t.includes('class="' + classNeedle + '"'));
  if (tags.length !== 1) {
    out.push(`.${classNeedle} 开始标签应唯一，实际 ${tags.length}`);
    return out;
  }
  const tag = tags[0];
  const st = bindingOf(src, tag);
  for (const [a, label] of [[':class="' + st.pressClass + '"', ':class="pressClass"'], [':hover-class="' + st.hoverClass + '"', ':hover-class="hoverClass"'],
    ['@touchstart="' + st.onDown + '"', '@touchstart="onDown"'], ['@touchend="' + st.onUp + '"', '@touchend="onUp"'], ['@touchcancel="' + st.onCancel + '"', '@touchcancel="onCancel"'],
    ['@click="' + clickExpr + '"', '@click="' + clickExpr + '"']]) {
    if (!tag.includes(a)) out.push(`缺少 ${label}`);
  }
  if ((tag.match(/@click=/g) || []).length !== 1) out.push('@click 应恰好一个（业务 handler 不被替换）');
  if ((tag.match(/@touchstart=/g) || []).length !== 1) out.push('@touchstart 应恰好一个');
  if (out.length === 0) {
    const script = src.slice(src.indexOf('<script'));
    if (!/import\s+\{\s*usePressable\s*\}\s+from\s+'(?:\.\.\/)*composables\/usePressable'/.test(script)) out.push('未从 composables/usePressable 导入');
    // 每个 usePressable() 调用都必须展开六字段（pressClass 与五按键），失败消息列六键名
    const expanded = /const\s*\{\s*(?:pressClass\s*:\s*\w+\s*,\s*)?hoverClass\s*:\s*\w+\s*,\s*onDown\s*:\s*\w+\s*,\s*onUp\s*:\s*\w+\s*,\s*onCancel\s*:\s*\w+\s*\}\s*=\s*usePressable\(\)/.test(script) || /const\s*\{\s*pressClass\s*,\s*hoverClass\s*,\s*onDown\s*,\s*onUp\s*,\s*onCancel\s*\}\s*=\s*usePressable\(\)/.test(script);
    if (!expanded) out.push('未展开 usePressable() 的六个字段');
    const style = src.slice(src.indexOf('<style'));
    if (!/@import\s+'((?:\.\.\/)+)styles\/forum-press\.scss';/.test(style)) out.push('style 未 @import 共享 scss');
    else {
      // 共享类必须排在基础规则之后：同特异性下后写者胜，否则 .topic-card 的白底会盖掉按压底色。
      const importAt = style.search(/@import\s+'((?:\.\.\/)+)styles\/forum-press\.scss';/);
      // classNeedle 可带多个类名（如 "view-tab-hit ml-32"）：基础规则取其中主类那段。
      const baseAt = style.indexOf('.' + classNeedle.split(/\s+/)[0] + ' {');
      if (baseAt < 0 || importAt < baseAt) out.push('共享 scss 须在 .' + classNeedle + ' 基础规则之后导入（按压类后置才能覆盖底色）');
    }
    if (!src.includes('lang="scss"')) out.push('style 非 scss');
    if (tag.includes('FORUM_PRESS_CLASS') || script.includes("'" + PRESS_CLASS + "'")) out.push('页面不得写死共享类名');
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
    // 分端只有一处 hoverClassOf()（两套绑定共用）与一处 App sync；同一组指令行，不随绑定数翻倍。
    const weixinGates = comp.split('// #ifdef MP-WEIXIN').length - 1;
    const appGates = comp.split('// #ifdef APP').length - 1;
    expect([weixinGates, appGates]).toEqual([1, 1]);
    expect(gatesOf(comp)).toBe(4);
    expect(comp).toContain("hoverClass = FORUM_PRESS_CLASS");
    expect(comp).toContain('pressClass.value = next ? FORUM_PRESS_CLASS : \'\'');
    expect(comp.match(/const hoverClass : string = hoverClassOf\(\)/g)).toHaveLength(2);
    expect(comp).not.toMatch(/setTimeout|setInterval|hover-start-time|hover-stay-time|<view/);
    // 示范两页 + #3309 的五键工具条（在 forum-markdown-input 内）；页面模板无任何条件编译（分端只此一处）。
    // #3307：逛帖面 12 件全量接入（每件全部可点项各一实例）；加 #3306 两示范点与 #3309 五键工具条（在 markdown-input 内）。
    const SURFACE = [
      'pages/forum/forum.uvue', 'pages/forum/check-in.uvue',
      'pages/forum/components/forum-tab-bar.uvue', 'pages/forum/components/forum-featured-filter.uvue',
      'pages/forum/components/forum-square-sort-bar.uvue', 'pages/forum/components/forum-experience-sort-bar.uvue',
      'pages/forum/components/forum-topic-card.uvue', 'pages/forum/components/forum-topic-actions.uvue',
      'pages/forum/components/forum-resource-panel.uvue', 'pages/forum/components/forum-contribution-form.uvue',
      'pages/forum/components/forum-report-dialog.uvue', 'pages/forum/components/forum-checkin-card.uvue',
      // #3308 详情与回复面：本票新接共享按压的 8 件（问答头/回复列表/回复浮层/@提及/正文图/共享 WYSIWYG 输入·工具条·图片区）
      'pages/forum/components/forum-reply-list.uvue', 'pages/forum/components/forum-reply-panel.uvue',
      'pages/forum/components/forum-qa-header.uvue', 'pages/forum/components/forum-mention-list.uvue',
      'pages/forum/components/forum-topic-body.uvue', 'components/forum-wysiwyg-input.uvue',
      'components/forum-wysiwyg-toolbar.uvue', 'components/forum-wysiwyg-image-area.uvue',
      'pages/forum/forum-create.uvue',
    ];
    const users = h.filesUnder('.', /\.uvue$/, true).filter((f) => !f.startsWith('uni_modules/') && h.read(f).includes('usePressable'));
    expect(users.sort()).toEqual(Array.from(new Set([CARD, DETAIL, MARKDOWN_INPUT].concat(SURFACE))).sort());
    expect(users.length).toBe(23);
    for (const f of [DETAIL, CARD, MARKDOWN_INPUT].concat(SURFACE)) {
      const src = h.read(f);
      const tmpl = src.slice(0, src.indexOf('<script'));
      // 注释里提到 #ifdef / 既有编译期摘除注释（回复浮层 #2642）不是运行时条件分支；剥 HTML 注释后再判，
      // 真指令仍在注释之外、必红（条件编译白名单另守实际指令行数）。
      const tmplNoComments = tmpl.replace(/<!--[\s\S]*?-->/g, '');
      expect(tmplNoComments).not.toMatch(/#ifdef|#ifndef|#endif|hover-start-time|hover-stay-time/);
    }
  });

  it('论坛面不再直接引用自带按压的共享件 app-icon-button（#3320 收编签到页两处后）', () => {
    // #3320：签到页月份箭头改由本页 88rpx 命中盒 + 共享原语承载；app-icon-button 的 opacity .6 是第二套按压实现，
    // 论坛面不得再直接引用（经 app-nav-bar 返回键的间接引用属共享件残留，见票 #3320 正文「残留」）。
    const offenders = h.filesUnder('pages/forum', /\.uvue$/, true).filter((f) => h.read(f).includes('app-icon-button'));
    expect(offenders).toEqual([]);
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

  it('论坛列表整卡根节点保留 topic-card 与 onCardClick；#3307 起评论子项独立按压（各自实例、均用共享原语）', () => {
    const src = h.read(CARD);
    expect(pressAttrViolations(src, 'topic-card', 'onCardClick')).toEqual([]);
    expect(src).toContain('<view class="topic-card" :class="cardPressClass" :hover-class="cardHoverClass" @touchstart="cardDown" @touchend="cardUp" @touchcancel="cardCancel" @click="onCardClick">');
    // 评论子项：外层 88rpx 透明 hit 盒自己按压；.stop 阻止整卡点击与按压串台（浏览/点赞纯展示不挂）
    const reply = (src.match(/<view\b[^>]*class="footer-stat-hit"[^>]*>/) || [''])[0];
    for (const a of [':class="replyPressClass"', ':hover-class="replyHoverClass"', '@touchstart.stop="replyDown"', '@touchend.stop="replyUp"', '@touchcancel.stop="replyCancel"', '@click.stop="onReplyClick"']) {
      expect([a, reply.includes(a)]).toEqual([a, true]);
    }
    expect(src.match(/@touchstart(?:\.stop)?=/g)).toHaveLength(2);
    expect(src.match(/usePressable\(\)/g)).toHaveLength(2);
    // 浏览、点赞是裸 .footer-stat；评论项被 88rpx 透明 hit 盒包住（内层仍是 .footer-stat）
    const plainTags = (src.match(/<view class="footer-stat"[^>]*>/g) || []);
    expect(plainTags.length).toBe(3);
    for (const t of plainTags) expect([t, /@click|@touch/.test(t)]).toEqual([t, false]);
  });
});

describe('签到页月份箭头接线（#3320）', () => {
  const CHECK_IN = 'pages/forum/check-in.uvue';

  it('两枚箭头各挂一套共享按压，88rpx 透明命中盒撑命区（不再经 app-icon-button）', () => {
    const src = h.read(CHECK_IN);
    expect(pressAttrViolations(src, 'month-prev-hit', 'onPrevMonth')).toEqual([]);
    expect(pressAttrViolations(src, 'month-next-hit', 'onNextMonth')).toEqual([]);
    // 五枚可点件各一实例：开关 / 重试 / 签到 / 上一月 / 下一月
    expect((src.match(/usePressable\(\)/g) || []).length).toBe(5);
    expect(src).not.toContain('app-icon-button');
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
    expect(src.match(/usePressable\(\)/g)).toHaveLength(6);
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

describe('发帖/编辑面剩余控件（#3310）：工具条之外逐点独立实例，旧组件两处发帖态转正', () => {
  const CREATE = 'pages/forum/forum-create.uvue';
  const IMAGE_AREA = 'components/forum-wysiwyg-image-area.uvue';

  it('forum-create 四类可点控件各一独立实例：返回 / 反馈提交 / 类别 chip / 发布保存全接共享六件', () => {
    const src = h.read(CREATE);
    expect(src.match(/usePressable\(\)/g)).toHaveLength(4);
    expect(pressAttrViolations(src, 'feedback-done-btn-hit', 'onBack')).toEqual([]);
    expect(pressAttrViolations(src, 'category-chip-hit', 'onSelectCategory(cat.value)')).toEqual([]);
    const submits = src.match(/<view class="submit-btn-hit"[^>]*>/g) || [];
    expect(submits).toHaveLength(2);
    for (const [tag, handler, prefix] of [[submits[0], 'onSubmitFeedback', 'fbSubmit'], [submits[1], 'onSubmit', 'publish']]) {
      for (const a of [':class="' + prefix + 'PressClass"', ':hover-class="' + prefix + 'HoverClass"', '@touchstart="' + prefix + 'Down"', '@touchend="' + prefix + 'Up"', '@touchcancel="' + prefix + 'Cancel"', '@click="' + handler + '"']) {
        expect([a, tag.includes(a)]).toEqual([a, true]);
      }
    }
    // 注入：缺 hover / 错绑 handler / 删取消均必红
    expect(pressAttrViolations(src.replace(':hover-class="backHoverClass" ', ''), 'feedback-done-btn-hit', 'onBack')).toEqual(['缺少 :hover-class="hoverClass"']);
    expect(pressAttrViolations(src.replace('@click="onBack"', '@click="onSubmit"'), 'feedback-done-btn-hit', 'onBack')).toEqual(['缺少 @click="onBack"']);
    expect(pressAttrViolations(src.replace(' @touchcancel="categoryCancel"', ''), 'category-chip-hit', 'onSelectCategory(cat.value)')).toEqual(['缺少 @touchcancel="onCancel"']);
  });

  it('forum-markdown-input 六实例（#3312 删死胶囊的 fmt 实例后）：五键工具条 / 编辑·预览 tab / 缩略图预览 / 移除 / 添加 各自独立状态', () => {
    const src = h.read(MARKDOWN_INPUT);
    expect(src.match(/usePressable\(\)/g)).toHaveLength(6);
    const lines = src.match(/const\s*\{[^}]*\}\s*=\s*usePressable\(\)/g) || [];
    expect(lines).toHaveLength(6);
    const pressVars = lines.map((l) => (l.match(/pressClass\s*:\s*(\w+)/) || [])[1] || 'pressClass');
    expect(new Set(pressVars).size).toBe(6);
    expect(src).toContain('const { pressClass, hoverClass, onDown, onUp, onCancel } = usePressable()');
    // #3312：数据档位死胶囊的按压实例与模板已删（注入回一个 fmt 实例即必红）
    expect(src).not.toContain('fmtPressClass');
    expect(src).not.toContain('format-chip-hit');
    expect(src.replace('usePressable()', 'usePressable()\n    const { pressClass: fmtPressClass } = usePressable()').match(/usePressable\(\)/g)).toHaveLength(7);
    expect(pressAttrViolations(src, 'view-tab-hit', "onSelectView('edit')")).toEqual([]);
    expect(pressAttrViolations(src, 'view-tab-hit ml-32', "onSelectView('preview')")).toEqual([]);
    expect(pressAttrViolations(src, 'image-thumb-hit', 'onPreviewImage(idx)')).toEqual([]);
    expect(pressAttrViolations(src, 'image-add', 'onAddImage')).toEqual([]);
    const removeTagOf = (x) => (x.match(/<view\b[^>]*class="image-remove-hit"[^>]*>/) || [''])[0];
    const remove = removeTagOf(src);
    const removeNeed = [':class="removePressClass"', ':hover-class="removeHoverClass"', '@touchstart.stop="removeDown"', '@touchend.stop="removeUp"', '@touchcancel.stop="removeCancel"', '@click.stop="onRemoveImage(idx)"'];
    for (const a of removeNeed) expect([a, remove.includes(a)]).toEqual([a, true]);
    // 注入：预览盒缺 hover / 添加缺取消 / 移除丢任一 .stop（含去掉 .stop 但保留原 handler）均必红
    const thumbBroken = src.replace(':hover-class="thumbHoverClass"', '');
    expect(thumbBroken).not.toBe(src);
    expect(pressAttrViolations(thumbBroken, 'image-thumb-hit', 'onPreviewImage(idx)')).toEqual(['缺少 :hover-class="hoverClass"']);
    const addBroken = src.replace(' @touchcancel="addCancel"', '');
    expect(addBroken).not.toBe(src);
    expect(pressAttrViolations(addBroken, 'image-add', 'onAddImage')).toEqual(['缺少 @touchcancel="onCancel"']);
    for (const a of removeNeed.filter((x) => /\.stop=/.test(x))) {
      const brokenText = a.replace('.stop=', '=');
      const noStop = src.replace(a, brokenText);
      expect([a, noStop !== src]).toEqual([a, true]);
      expect([a, removeTagOf(noStop).includes(a)]).toEqual([a, false]);
    }
  });

  it('旧 WYSIWYG 图片区发帖态两处转正：image-empty 外层 hit 盒 / image-add 各一独立实例，四实例互不复用', () => {
    const src = h.read(IMAGE_AREA);
    expect(src.match(/usePressable\(\)/g)).toHaveLength(4);
    expect(pressAttrViolations(src, 'image-empty-hit', 'onAdd')).toEqual([]);
    expect(pressAttrViolations(src, 'image-add', 'onAdd')).toEqual([]);
    const lines = src.match(/const\s*\{[^}]*\}\s*=\s*usePressable\(\)/g) || [];
    const pressVars = lines.map((l) => (l.match(/pressClass\s*:\s*(\w+)/) || [])[1]);
    expect(new Set(pressVars).size).toBe(4);
    // 注入：缺 hover / 错绑返回卡片预览 / 缺 touchend 必红
    expect(pressAttrViolations(src.replace(':hover-class="emptyHoverClass" ', ''), 'image-empty-hit', 'onAdd')).toEqual(['缺少 :hover-class="hoverClass"']);
    expect(pressAttrViolations(src.replace('@click="onAdd"', '@click="onPreview(idx)"'), 'image-empty-hit', 'onAdd')).toEqual(['缺少 @click="onAdd"']);
    expect(pressAttrViolations(src.replace(' @touchend="addUp"', ''), 'image-add', 'onAdd')).toEqual(['缺少 @touchend="onUp"']);
  });
});

describe('判据判别力（注入自检）', () => {
  it('真模板 → 无违规；删取消接线/换 @click → 必红', () => {
    const src = h.read(CARD);
    expect(pressAttrViolations(src, 'topic-card', 'onCardClick')).toEqual([]);
    expect(pressAttrViolations(src.replace(' @touchcancel="cardCancel"', ''), 'topic-card', 'onCardClick')).toEqual(['缺少 @touchcancel="onCancel"']);
    expect(pressAttrViolations(src.replace('@click="onCardClick"', '@click="onReplyClick"'), 'topic-card', 'onCardClick')).not.toEqual([]);
    expect(pressAttrViolations(src.replace(':hover-class="cardHoverClass"', ''), 'topic-card', 'onCardClick')).toEqual(['缺少 :hover-class="hoverClass"']);
    expect(pressAttrViolations(src.replace(':class="cardPressClass" ', ''), 'topic-card', 'onCardClick')).toContain('缺少 :class="pressClass"');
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

  it('#3307 注入自检：评论子项删触摸取消 / .stop 丢掉 / 错绑整卡 handler 均必红', () => {
    const src = h.read(CARD);
    expect(pressAttrViolations(src, 'topic-card', 'onCardClick')).toEqual([]);
    const replyOf = (x) => (x.match(/<view\b[^>]*class="footer-stat-hit"[^>]*>/) || [''])[0];
    const need = ['@touchcancel.stop="replyCancel"', '@touchend.stop="replyUp"', '@touchstart.stop="replyDown"', '@click.stop="onReplyClick"', ':hover-class="replyHoverClass"', ':class="replyPressClass"'];
    for (const a of need) {
      const broken = src.replace(' ' + a, '');
      expect([a, broken !== src]).toEqual([a, true]);
      expect([a, need.every((x) => replyOf(broken).includes(x))]).toEqual([a, false]);
    }
    // 评论子项误用整卡状态（串台）也必被识别
    const swapped = src.replace('@touchstart.stop="replyDown"', '@touchstart.stop="cardDown"');
    expect(replyOf(swapped).includes('@touchstart.stop="replyDown"')).toBe(false);
    // 子项若退化为 .footer-stat 直接挂 @click（旧实现）则无 88rpx hit 包装，本文件契约 + 命区契约都判红
    const unwrapped = src.replace('class="footer-stat-hit"', 'class="footer-stat"');
    expect(src.match(/class="footer-stat-hit"/g)).toHaveLength(1);
    expect(unwrapped.match(/class="footer-stat-hit"/g)).toBeNull();
    expect(unwrapped.match(/<view class="footer-stat"[^>]*>/g).length).toBe(4);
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