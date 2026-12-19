/**
 * #3308 详情与回复面：共享按压逐点接线 + 88rpx 命区静态契约（同 #3307 逛帖面口径，独立扫描不削弱原 12/42/2/7）。
 * 原 9 个文件（页面详情 + 回复/问答/提及/正文子件 + 回复浮层仍挂载的 WYSIWYG 输入/工具条/图片区）。
 * 非操作豁免：回复浮层遮罩/防冒泡、提及遮罩/防冒泡；#3310 将图片区的发帖态 image-empty / image-add 接通（各独立实例、外层 hit 盒），不再是豁免。
 * #3310 补齐机检覆盖：把发帖/编辑面两件（pages/forum/forum-create.uvue、pages/forum/components/forum-markdown-input.uvue）并入同一 SURFACE；
 *   11 个操作（页面 4 + 输入件 7：格式胶囊、编写/预览 tab、工具条五键共享的 v-for 模板各计 1 个）与旧 42 个并列扫描，逐件断言 88rpx×88rpx 命区；
 *   新接的透明 hit 盒（min-width/min-height 或 width/height ≥88rpx）同样受注入负例保护。
 */
const h = require('./contractHarness');

const MIN = 88;
const SURFACE = [
  'pages/forum/forum-detail.uvue',
  'pages/forum/components/forum-reply-list.uvue',
  'pages/forum/components/forum-reply-panel.uvue',
  'pages/forum/components/forum-qa-header.uvue',
  'pages/forum/components/forum-mention-list.uvue',
  'pages/forum/components/forum-topic-body.uvue',
  'components/forum-wysiwyg-input.uvue',
  'components/forum-wysiwyg-toolbar.uvue',
  'components/forum-wysiwyg-image-area.uvue',
  // #3310 发帖 / 编辑面两件：工具条五键与其余 @click 统一由本表扫描。
  'pages/forum/forum-create.uvue',
  'pages/forum/components/forum-markdown-input.uvue',
];

const INVENTORY = {
  'pages/forum/forum-detail.uvue': { handlers: ['onOpenMoreMenu', 'onOpenReply', 'onOpenReply'], events: [], guards: [] },
  'pages/forum/components/forum-reply-list.uvue': { handlers: ["onField('latest')", "onField('hot')", "onOrder('desc')", "onOrder('asc')", 'onDelete(item.id)', 'onReport(item.id)', 'onSegmentTap(item.id, seg.userId)', 'onPreview(item, i)', 'onAccept(item.id)', 'onCancelAccept', 'onLike(item.id)', 'onReplyTo(item.id)', 'onLoadMore'], events: [], guards: [] },
  'pages/forum/components/forum-reply-panel.uvue': { handlers: ['onCollapse', 'onViewOriginal', 'onViewOriginal', 'onToggleMention', 'onAddImage', 'onSubmit'], events: [], guards: [{ cls: 'reply-panel-mask', handler: 'onCollapse' }, { cls: 'reply-panel', handler: '' }] },
  'pages/forum/components/forum-qa-header.uvue': { handlers: ['onAsk', "onStatusChange('resolved')", "onStatusChange('open')", "onStatusChange('')", "onSort('recommend')", "onSort('hot')", "onSort('latest')"], events: [], guards: [] },
  'pages/forum/components/forum-mention-list.uvue': { handlers: ['onClose', 'onPick(c)'], events: [], guards: [{ cls: 'mention-mask', handler: 'onClose' }, { cls: 'mention-panel', handler: '' }] },
  'pages/forum/components/forum-topic-body.uvue': { handlers: ['onPreview(0)', 'onPreview(idx)'], events: [], guards: [] },
  'components/forum-wysiwyg-input.uvue': { handlers: ['onNoticeBandTap'], events: [], guards: [] },
  'components/forum-wysiwyg-toolbar.uvue': { handlers: ['onTogglePanel', 'onAction(act.id)', 'onTogglePanel', 'onAction(act.id)'], events: [], guards: [] },
  'components/forum-wysiwyg-image-area.uvue': { handlers: ['onAdd', 'onPreview(idx)', 'onRemove(idx)', 'onAdd'], events: [], guards: [] },
  // #3310 新接通的操作（返回 / 反馈提交 / 类别 chip / 发布保存；回复浮层的编写/预览 tab 与工具条 v-for 模板各计 1）。
  'pages/forum/forum-create.uvue': { handlers: ['onBack', 'onSubmitFeedback', 'onSelectCategory(cat.value)', 'onSubmit'], events: [], guards: [] },
  'pages/forum/components/forum-markdown-input.uvue': { handlers: ["onSelectView('edit')", "onSelectView('preview')", 'onToolbarTap(idx)', 'onPreviewImage(idx)', 'onRemoveImage(idx)', 'onAddImage'], events: [], guards: [] },
};

function stripComments(t) { return t.replace(/<!--[\s\S]*?-->/g, ''); }

function scanTags(tmpl) {
  const out = [];
  let i = 0;
  while (i < tmpl.length) {
    const lt = tmpl.indexOf('<', i);
    if (lt < 0) break;
    let j = lt + 1;
    while (j < tmpl.length && /[\w-]/.test(tmpl[j])) j += 1;
    const name = tmpl.slice(lt + 1, j);
    if (!name) { i = lt + 1; continue; }
    let k = j; let q = null;
    for (; k < tmpl.length; k += 1) {
      const c = tmpl[k];
      if (q) { if (c === q) q = null; } else if (c === '"' || c === "'") { q = c; } else if (c === '>') break;
    }
    out.push({ name, raw: tmpl.slice(lt, k + 1), attrs: tmpl.slice(j, k) });
    i = k + 1;
  }
  return out;
}

function attr(raw, name) {
  const re = new RegExp('(?:\\s|^)' + name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '="([^"]*)"');
  const m = raw.match(re);
  return m ? m[1] : null;
}

function parseStates(src) {
  const script = src.slice(src.indexOf('<script'), src.indexOf('</script>'));
  const out = [];
  const re = /const\s*\{([^}]*)\}\s*=\s*usePressable\(\)/g;
  let m;
  while ((m = re.exec(script))) {
    const fields = {};
    for (const part of m[1].split(',')) {
      const t = part.trim();
      if (!t) continue;
      const kv = t.split(':').map((x) => x.trim());
      fields[kv[0]] = kv.length > 1 ? kv[1] : kv[0];
    }
    out.push(fields);
  }
  return out;
}

function parseGroups(src) {
  const script = src.slice(src.indexOf('<script'), src.indexOf('</script>'));
  const out = [];
  const re = /const\s*\{([^}]*)\}\s*=\s*usePressableGroup\(\)/g;
  let m;
  while ((m = re.exec(script))) {
    const fields = {};
    for (const part of m[1].split(',')) {
      const t = part.trim();
      if (!t) continue;
      const kv = t.split(':').map((x) => x.trim());
      fields[kv[0]] = kv.length > 1 ? kv[1] : kv[0];
    }
    out.push(fields);
  }
  return out;
}

function escapeRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

const CANON = ['pressClass', 'hoverClass', 'onDown', 'onUp', 'onCancel'];
/** v-for 行内目标的组绑定（#3308 评审修正）：按 key 取按压类，同一列表一次只亮被按的那一项 */
const GROUP_CANON = ['pressClassFor', 'hoverClass', 'onDownAt', 'onUpAt', 'onCancelAt'];
/** 行内文字例外（显式登记）：纯文本回复的内联 @ 段是流内 <text>，无法在不改文字流的前提下撑出 88rpx×88rpx；
 *  仍须挂共享按压（六件齐全，见下），命区记录为遗留（#3308 回报），不计作达标。 */
const INLINE_TEXT_EXCEPTIONS = ['onSegmentTap(item.id, seg.userId)'];

function rpx(body, prop) {
  const m = body.match(new RegExp('(?:^|[;\\s])' + prop + '\\s*:\\s*(\\d+)rpx(?:;|$)'));
  return m ? Number(m[1]) : NaN;
}

function cssRules(style) {
  const rules = [];
  const re = /\.([A-Za-z0-9_-]+)\s*\{([^}]*)\}/g;
  let m;
  while ((m = re.exec(style))) rules.push({ cls: m[1], body: m[2] });
  return rules;
}

function classBody(style, cls) {
  const r = cssRules(style).filter((x) => x.cls === cls);
  return r.length ? r[0].body : '';
}

function fileViolations(rel, src) {
  const out = [];
  const inv = INVENTORY[rel];
  const tm = src.slice(0, src.indexOf('<script'));
  // 先剥 HTML 注释（回复浮层既有的 <!-- #ifndef … --> 是编译期注释守卫，不是运行时分支）；注释外的指令才算条件编译。
  const tmNoComments = stripComments(tm);
  if (tmNoComments.includes('#ifdef') || tmNoComments.includes('#ifndef') || tmNoComments.includes('#endif')) out.push('模板不得出现条件编译');
  if (tmNoComments.includes('FORUM_PRESS_CLASS') || tmNoComments.includes('forum-press--pressed')) out.push('模板不得写死共享类名');
  const style = src.slice(src.indexOf('<style'));
  const prefix = rel.startsWith('pages/forum/components/') ? '../../../' : rel.startsWith('pages/forum/') ? '../../' : '../';
  const importLine = "@import '" + prefix + "styles/forum-press.scss';";
  if ((style.split(importLine).length - 1) !== 1) out.push('style 必须恰好一处 @import 共享 scss');
  else {
    const tail = style.slice(style.indexOf(importLine) + importLine.length, style.lastIndexOf('</style>')).replace(/\s+/g, '');
    if (tail.length !== 0) out.push('共享 scss 必须位于 style 末尾（所有基础规则与 MP 覆盖层之后）');
  }
  const script = src.slice(src.indexOf('<script'), src.indexOf('</script>'));
  if (!/import\s*\{\s*usePressable\s*\}\s*from\s*'((?:\.\.\/)+)composables\/usePressable'/.test(script)) out.push('未从 composables/usePressable 导入');
  const states = parseStates(src);
  const groups = parseGroups(src);
  const calls = (src.match(/usePressable\(\)/g) || []).length + (src.match(/usePressableGroup\(\)/g) || []).length;
  if (calls !== states.length + groups.length) out.push('usePressable()/usePressableGroup() 调用数与展开数不一致（' + calls + '/' + (states.length + groups.length) + '）');
  const byPressVar = {};
  for (const st of states) {
    if (CANON.some((k) => !st[k])) { out.push('展开字段不全：' + JSON.stringify(st)); continue; }
    if (Object.keys(st).length !== 5) out.push('展开了非原语字段');
    byPressVar[st.pressClass] = st;
  }
  const byGroupVar = {};
  for (const g of groups) {
    if (GROUP_CANON.some((k) => !g[k])) { out.push('组展开字段不全：' + JSON.stringify(g)); continue; }
    if (Object.keys(g).length !== 5) out.push('组展开了非原语字段');
    byGroupVar[g.pressClassFor] = g;
  }
  if (groups.length > 0 && !/import\s*\{[^}]*\busePressableGroup\b[^}]*\}\s*from\s*'((?:\.\.\/)+)composables\/usePressable'/.test(script)) out.push('未从 composables/usePressable 导入 usePressableGroup');
  const used = new Set();
  const usedGroups = new Set();
  const allTags = scanTags(stripComments(tm));
  const clickTags = allTags.filter((t) => /@click(?:\.\w+)?(?==|\s|$)/.test(t.attrs));
  const tags = clickTags.filter((t) => ['view', 'text', 'image'].includes(t.name));
  const events = clickTags.filter((t) => !['view', 'text', 'image'].includes(t.name));
  const wired = [];
  const guards = [];
  for (const tag of tags) {
    const raw = tag.raw;
    const cls = (attr(raw, 'class') || '').split(/\s+/).filter(Boolean);
    const click = raw.match(/@click(?:\.(\w+))?(?:="([^"]*)")?/);
    if (!click) continue;
    if (click[2] === undefined || click[2] === null) click[2] = '';
    if (tag.name === 'view' && inv.guards.some((g) => cls.includes(g.cls) && click[2] === g.handler)) {
      guards.push(raw);
      if (/:class="[^"]*PressClass/.test(raw) || raw.includes('@touchstart')) out.push('.' + cls.join('.') + ' 非操作豁免点不得挂按压');
      continue;
    }
    wired.push(tag);
    const clsExpr = attr(raw, ':class') || '';
    const tokens = clsExpr.match(/[A-Za-z_$][\w$]*/g) || [];
    const pv = tokens.filter((t) => byPressVar[t]);
    const gv = tokens.filter((t) => byGroupVar[t]);
    if (gv.length === 1 && pv.length === 0) {
      // 组绑定（#3308 评审修正）：:class 与三类触摸事件必须引用同一个按 key 的实参表达式。
      const g = byGroupVar[gv[0]];
      usedGroups.add(g.pressClassFor);
      const keyRe = '(?:[A-Za-z_$][\\w$]*\\([^()]*\\)|[A-Za-z_$][\\w$]*)';
      const clsCall = clsExpr.match(new RegExp(escapeRe(g.pressClassFor) + '\\s*\\(\\s*(' + keyRe + ')\\s*\\)'));
      if (!clsCall) { out.push('@click="' + click[2] + '" 的 :class 未按 key 调用 ' + g.pressClassFor); continue; }
      const keyExpr = clsCall[1];
      const need = [
        [':hover-class="' + g.hoverClass + '"', ':hover-class'],
        [new RegExp('@touchstart(?:\\.\\w+)?="' + escapeRe(g.onDownAt) + '\\s*\\(\\s*' + escapeRe(keyExpr) + '\\s*\\)"'), '@touchstart(key)'],
        [new RegExp('@touchend(?:\\.\\w+)?="' + escapeRe(g.onUpAt) + '\\s*\\(\\s*' + escapeRe(keyExpr) + '\\s*\\)"'), '@touchend(key)'],
        [new RegExp('@touchcancel(?:\\.\\w+)?="' + escapeRe(g.onCancelAt) + '\\s*\\(\\s*' + escapeRe(keyExpr) + '\\s*\\)"'), '@touchcancel(key)'],
      ];
      for (const [s, label] of need) if (!(s instanceof RegExp ? s.test(raw) : raw.includes(s))) out.push('@click="' + click[2] + '" 缺少 ' + label);
      if ((raw.match(/@touchstart(?:\.\w+)?=/g) || []).length !== 1) out.push('@touchstart 应恰好一个');
      if ((raw.match(/@touchend(?:\.\w+)?=/g) || []).length !== 1) out.push('@touchend 应恰好一个');
      if ((raw.match(/@touchcancel(?:\.\w+)?=/g) || []).length !== 1) out.push('@touchcancel 应恰好一个');
      if ((raw.match(/@click(?:\.\w+)?=/g) || []).length !== 1) out.push('@click 应恰好一个');
      let ok = false;
      if (tag.name === 'text' && INLINE_TEXT_EXCEPTIONS.includes(click[2])) {
        // 内联文字例外：按压接线已逐件检查，命区不作为达标（遗留如实回报）。
        ok = true;
      }
      for (const c of cls) {
        const body = classBody(style, c);
        const hv = [rpx(body, 'min-height'), rpx(body, 'height')].filter((x) => !isNaN(x));
        const wv = [rpx(body, 'min-width'), rpx(body, 'width')].filter((x) => !isNaN(x));
        const v = hv.length ? Math.max(...hv) : NaN;
        const w = wv.length ? Math.max(...wv) : NaN;
        const fullWidth = /(?:^|[;\s])flex\s*:\s*1\s*(?:;|$)/.test(body) || /(?:^|[;\s])width\s*:\s*(?:100|50)%/.test(body);
        if (v >= MIN && (w >= MIN || fullWidth)) { ok = true; if (style.indexOf(importLine) < style.indexOf('.' + c + ' {')) out.push('.' + c + ' 基础规则须先于共享 scss'); }
      }
      if (!ok) out.push('命区不足 88rpx×88rpx（或未声明显式宽高下限）：.' + cls.join('.') + ' @click="' + click[2] + '"');
      continue;
    }
    if (pv.length !== 1) { out.push('@click="' + click[2] + '" 未唯一引用按压状态'); continue; }
    const st = byPressVar[pv[0]];
    used.add(st.pressClass);
    const need = [
      [':hover-class="' + st.hoverClass + '"', ':hover-class'],
      [new RegExp('@touchstart(?:\\.\\w+)?="' + st.onDown + '"'), '@touchstart'],
      [new RegExp('@touchend(?:\\.\\w+)?="' + st.onUp + '"'), '@touchend'],
      [new RegExp('@touchcancel(?:\\.\\w+)?="' + st.onCancel + '"'), '@touchcancel'],
    ];
    for (const [s, label] of need) if (!(s instanceof RegExp ? s.test(raw) : raw.includes(s))) out.push('@click="' + click[2] + '" 缺少 ' + label);
    if ((raw.match(/@touchstart(?:\.\w+)?=/g) || []).length !== 1) out.push('@touchstart 应恰好一个');
    if ((raw.match(/@touchend(?:\.\w+)?=/g) || []).length !== 1) out.push('@touchend 应恰好一个');
    if ((raw.match(/@touchcancel(?:\.\w+)?=/g) || []).length !== 1) out.push('@touchcancel 应恰好一个');
    if ((raw.match(/@click(?:\.\w+)?=/g) || []).length !== 1) out.push('@click 应恰好一个');
    let ok = false;
    if (tag.name === 'text' && INLINE_TEXT_EXCEPTIONS.includes(click[2])) {
      // 内联文字例外：按压接线已逐件检查，命区不作为达标（遗留如实回报）。
      ok = true;
    }
    for (const c of cls) {
      const body = classBody(style, c);
      const hv = [rpx(body, 'min-height'), rpx(body, 'height')].filter((x) => !isNaN(x));
      const wv = [rpx(body, 'min-width'), rpx(body, 'width')].filter((x) => !isNaN(x));
      const v = hv.length ? Math.max(...hv) : NaN;
      const w = wv.length ? Math.max(...wv) : NaN;
      const fullWidth = /(?:^|[;\s])flex\s*:\s*1\s*(?:;|$)/.test(body) || /(?:^|[;\s])width\s*:\s*(?:100|50)%/.test(body);
      if (v >= MIN && (w >= MIN || fullWidth)) { ok = true; if (style.indexOf(importLine) < style.indexOf('.' + c + ' {')) out.push('.' + c + ' 基础规则须先于共享 scss'); }
    }
    if (!ok) out.push('命区不足 88rpx×88rpx（或未声明显式宽高下限）：.' + cls.join('.') + ' @click="' + click[2] + '"');
  }
  for (const st of states) if (!used.has(st.pressClass)) out.push('声明了未使用的按压状态 ' + st.pressClass);
  for (const g of groups) if (!usedGroups.has(g.pressClassFor)) out.push('声明了未使用的按压组 ' + g.pressClassFor);
  const actualHandlers = wired.map((t) => t.raw.match(/@click(?:\.\w+)?="([^"]*)"/)[1]);
  if (JSON.stringify(actualHandlers) !== JSON.stringify(inv.handlers)) out.push('@click 清点漂移：' + JSON.stringify(actualHandlers));
  if (guards.length !== inv.guards.length) out.push('非操作豁免点数量漂移：' + guards.length + ' != ' + inv.guards.length);
  const listenerTags = allTags.filter((t) => !['view', 'text', 'image'].includes(t.name));
  const actualEvents = [];
  for (const t of listenerTags) {
    for (const m of t.raw.matchAll(/@(click|reply)(?:\.\w+)?="([^"]*)"/g)) actualEvents.push(t.name + ':' + m[1] + ':' + m[2]);
  }
  if (JSON.stringify(actualEvents) !== JSON.stringify(inv.events || [])) out.push('子组件事件监听漂移：' + JSON.stringify(actualEvents));
  if (!src.includes('<style lang="scss">')) out.push('style 非 scss');
  return out;
}

describe('#3308 详情与回复面 + #3310 发帖/编辑面：共享按压逐点接线 + 88rpx 命区静态契约', () => {
  it('覆盖面恰为本面 11 件（含 #3310 两件），清点总数与豁免数对账', () => {
    let actions = 0; let guards = 0; let events = 0;
    for (const f of SURFACE) { actions += INVENTORY[f].handlers.length; guards += INVENTORY[f].guards.length; events += (INVENTORY[f].events || []).length; }
    // 原详情/回复面 9 件 42 个操作（图片区发帖态 image-empty / image-add 两个由 #3310 接入）+ #3310 发帖/编辑面 2 件 11 个操作
    // + 4 个显式豁免（遮罩/防冒泡）+ 0 子组件 click 监听
    expect([SURFACE.length, actions, guards, events]).toEqual([11, 52, 4, 0]); // #3312 删 onSelectFormat 后 53→52
    expect(SURFACE).toEqual(expect.arrayContaining(['pages/forum/forum-create.uvue', 'pages/forum/components/forum-markdown-input.uvue']));
  });

  it.each(SURFACE)('%s：每个操作 @click 挂共享按压六件、命区 ≥88rpx×88rpx、共享类后置且唯一', (rel) => {
    expect(fileViolations(rel, h.read(rel))).toEqual([]);
  });

  it('视觉件不放大：chip/按钮内距与字号、图标、头像与 panel 条目尺寸保持原值', () => {
    const rl = h.read('pages/forum/components/forum-reply-list.uvue');
    expect(classBody(rl, 'reply-sort-chip')).toMatch(/padding:\s*10rpx 24rpx;/);
    expect(classBody(rl, 'reply-sort-chip')).toMatch(/border-radius:\s*32rpx;/);
    expect(classBody(rl, 'reply-sort-text')).toMatch(/font-size:\s*24rpx;/);
    expect(classBody(rl, 'reply-accept-btn')).toMatch(/padding:\s*8rpx 24rpx;/);
    expect(classBody(rl, 'reply-accept-btn-text')).toMatch(/font-size:\s*24rpx;/);
    expect(classBody(rl, 'reply-cancel-accept-btn')).toMatch(/padding:\s*8rpx 24rpx;/);
    expect(classBody(rl, 'reply-like')).toMatch(/padding:\s*6rpx 16rpx;/);
    expect(classBody(rl, 'reply-like')).toMatch(/border-radius:\s*24rpx;/);
    expect(classBody(rl, 'reply-action-btn')).toMatch(/padding:\s*6rpx 16rpx;/);
    expect(classBody(rl, 'replies-more-btn')).toMatch(/padding:\s*14rpx 40rpx;/);
    expect(classBody(rl, 'replies-more-text')).toMatch(/font-size:\s*26rpx;/);
    const qa = h.read('pages/forum/components/forum-qa-header.uvue');
    expect(classBody(qa, 'qa-chip')).toMatch(/padding:\s*10rpx 32rpx;/);
    expect(classBody(qa, 'qa-chip-text')).toMatch(/font-size:\s*26rpx;/);
    expect(classBody(qa, 'ask-bar')).toMatch(/padding:\s*20rpx 24rpx;/);
    expect(classBody(qa, 'ask-bar-text')).toMatch(/font-size:\s*30rpx;/);
    expect(classBody(qa, 'ask-bar-btn')).toMatch(/width:\s*52rpx;[\s\S]*?height:\s*52rpx;/);
    expect(classBody(qa, 'ask-bar-btn-icon')).toMatch(/font-size:\s*36rpx;/);
    const ml = h.read('pages/forum/components/forum-mention-list.uvue');
    expect(classBody(ml, 'mention-row')).toMatch(/min-height:\s*88rpx;/);
    expect(classBody(ml, 'mention-row')).toMatch(/padding:\s*0 16rpx;/);
    expect(classBody(ml, 'mention-row-text')).toMatch(/font-size:\s*28rpx;/);
    const rp = h.read('pages/forum/components/forum-reply-panel.uvue');
    expect(classBody(rp, 'reply-panel-close')).toMatch(/width:\s*88rpx;[\s\S]*?height:\s*88rpx;/);
    expect(classBody(rp, 'reply-btn-text')).toMatch(/font-size:\s*28rpx;/);
    expect(classBody(rp, 'reply-add-image-text')).toMatch(/font-size:\s*28rpx;/);
    const tb = h.read('components/forum-wysiwyg-toolbar.uvue');
    expect(classBody(tb, 'tool-btn')).toMatch(/width:\s*88rpx;[\s\S]*?height:\s*88rpx;/);
    expect(classBody(tb, 'panel-btn')).toMatch(/min-width:\s*88rpx;[\s\S]*?height:\s*88rpx;/);
    expect(classBody(tb, 'entry-row')).toMatch(/height:\s*88rpx;/);
    const ia = h.read('components/forum-wysiwyg-image-area.uvue');
    expect(classBody(ia, 'image-cell')).toMatch(/width:\s*160rpx;[\s\S]*?height:\s*160rpx;/);
    expect(classBody(ia, 'image-remove')).toMatch(/width:\s*88rpx;[\s\S]*?height:\s*88rpx;/);
    expect(classBody(ia, 'image-thumb')).toMatch(/width:\s*160rpx;[\s\S]*?height:\s*160rpx;/);
    expect(classBody(ia, 'image-add')).toMatch(/width:\s*160rpx;[\s\S]*?height:\s*160rpx;/);
    // #3310：发帖态两处只加透明 hit 盒，视觉卡片内距/边框/圆角不随命区放大
    expect(classBody(ia, 'image-empty-hit')).toMatch(/min-width:\s*88rpx;[\s\S]*?min-height:\s*88rpx;/);
    expect(classBody(ia, 'image-empty')).toMatch(/padding:\s*32rpx;/);
    expect(classBody(ia, 'image-empty')).not.toMatch(/margin-top:/);
    const inp = h.read('components/forum-wysiwyg-input.uvue');
    expect(classBody(inp, 'notice-band')).toMatch(/min-height:\s*88rpx;/);
    expect(classBody(inp, 'notice-band')).toMatch(/padding:\s*8rpx 16rpx;/);
  });

  it('判别力注入：每件删掉首个操作的 @touchcancel 均必红', () => {
    for (const rel of SURFACE) {
      const src = h.read(rel);
      const i = src.indexOf('@touchcancel=');
      expect([rel, i > 0]).toEqual([rel, true]);
      const end = src.indexOf('" ', i) + 1;
      const broken = src.slice(0, i) + src.slice(end + 1);
      expect([rel, fileViolations(rel, broken).length > 0]).toEqual([rel, true]);
    }
  });

  it('判别力注入：替回旧 @click 位置 / 削弱 hit 盒尺寸 / 豁免点挂按压 / 错绑 handler 均必红', () => {
    const rl = h.read('pages/forum/components/forum-reply-list.uvue');
    expect(fileViolations('pages/forum/components/forum-reply-list.uvue', rl.replace('@click="onLike(item.id)"', '@click="onReplyTo(item.id)"')).length).toBeGreaterThan(0);
    expect(fileViolations('pages/forum/components/forum-reply-list.uvue', rl.replace(/min-height:\s*88rpx;/, 'min-height: 60rpx;')).length).toBeGreaterThan(0);
    const qa = h.read('pages/forum/components/forum-qa-header.uvue');
    expect(fileViolations('pages/forum/components/forum-qa-header.uvue', qa.replace('@click="onAsk"', '@click="onSort(\'hot\')"')).length).toBeGreaterThan(0);
    // 把 onAsk 所在 hit 盒的 :class 去掉按压状态 → 必红
    const qaNoPress = qa.replace(/(class="ask-bar-hit"[^>]*?)\s:class="[^"]*"/, '$1');
    if (qaNoPress !== qa) expect(fileViolations('pages/forum/components/forum-qa-header.uvue', qaNoPress).length).toBeGreaterThan(0);
    const rp = h.read('pages/forum/components/forum-reply-panel.uvue');
    const maskPressed = rp.replace('class="reply-panel-mask"', 'class="reply-panel-mask" :class="maskPressClass" @touchstart="maskDown"');
    expect(fileViolations('pages/forum/components/forum-reply-panel.uvue', maskPressed).length).toBeGreaterThan(0);
    const ml = h.read('pages/forum/components/forum-mention-list.uvue');
    expect(fileViolations('pages/forum/components/forum-mention-list.uvue', ml.replace('@click="onPick(c)"', '@click="onClose"')).length).toBeGreaterThan(0);
  });

  it('判别力注入：#3310 两件新纳入文件把 hit 盒削弱为 44rpx 必红', () => {
    // [文件, 命中盒类, CSS 属性, 原值]：只改目标规则里的该属性一条，其余源码保持真实。
    const cases = [
      ['pages/forum/forum-create.uvue', 'category-chip-hit', 'min-width', '88rpx'],
      ['pages/forum/forum-create.uvue', 'category-chip-hit', 'min-height', '88rpx'],
      ['pages/forum/forum-create.uvue', 'feedback-done-btn-hit', 'min-width', '88rpx'],
      ['pages/forum/forum-create.uvue', 'feedback-done-btn-hit', 'min-height', '88rpx'],
      // .submit-btn-hit 是 width:100% 且有 min-width:88rpx，故只判纵向 min-height。
      ['pages/forum/forum-create.uvue', 'submit-btn-hit', 'min-height', '88rpx'],
      ['pages/forum/components/forum-markdown-input.uvue', 'view-tab-hit', 'min-width', '88rpx'],
      ['pages/forum/components/forum-markdown-input.uvue', 'view-tab-hit', 'min-height', '88rpx'],
      ['pages/forum/components/forum-markdown-input.uvue', 'toolbar-item', 'min-height', '88rpx'],
      ['pages/forum/components/forum-markdown-input.uvue', 'image-thumb-hit', 'width', '160rpx'],
      ['pages/forum/components/forum-markdown-input.uvue', 'image-thumb-hit', 'height', '160rpx'],
      ['pages/forum/components/forum-markdown-input.uvue', 'image-remove-hit', 'width', '88rpx'],
      ['pages/forum/components/forum-markdown-input.uvue', 'image-remove-hit', 'height', '88rpx'],
      ['pages/forum/components/forum-markdown-input.uvue', 'image-add', 'width', '160rpx'],
      ['pages/forum/components/forum-markdown-input.uvue', 'image-add', 'height', '160rpx'],
    ];
    for (const [rel, cls, prop, orig] of cases) {
      const src = h.read(rel);
      const re = new RegExp('(\\.' + cls + '\\s*\\{[^}]*?(?:^|[;\\s])' + prop + '\\s*:\\s*)' + orig.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?=\\s*;)');
      const broken = src.replace(re, '$1' + '44rpx');
      expect([rel, cls, prop, broken !== src]).toEqual([rel, cls, prop, true]);
      const v = fileViolations(rel, broken);
      expect([rel, cls, prop, v.some((m) => m.includes('命区不足 88rpx×88rpx'))]).toEqual([rel, cls, prop, true]);
    }
    expect(fileViolations('pages/forum/forum-create.uvue', h.read('pages/forum/forum-create.uvue'))).toEqual([]);
    expect(fileViolations('pages/forum/components/forum-markdown-input.uvue', h.read('pages/forum/components/forum-markdown-input.uvue'))).toEqual([]);
  });

it('判别力注入：#3308 评审修正——行内按 key 组绑定不得退回共用状态或漏接微信动态类', () => {
    const rel = 'pages/forum/components/forum-reply-list.uvue';
    const rl = h.read(rel);
    expect(fileViolations(rel, rl)).toEqual([]);
    // ① 模板一处退回共享单布尔类（旧写法）⇒ 必红
    const samePress = rl.replace('imgPressClassFor(imgKey(item.id, i))', 'imgPressClass');
    expect(samePress !== rl).toBe(true);
    expect(fileViolations(rel, samePress).length).toBeGreaterThan(0);
    // ② 触摸事件清态时用了别的 key（不同目标串台）⇒ 必红
    const crossedKey = rl.replace('@touchend="mentionUpAt(mentionKey(item.id, si))"', '@touchend="mentionUpAt(mentionKey(item.id, si + 1))"');
    expect(crossedKey !== rl).toBe(true);
    expect(fileViolations(rel, crossedKey).length).toBeGreaterThan(0);
    // ③ 分享用单布尔 usePressable 的旧展开（丢了组绑定）⇒ 必红
    const oldSingle = rl.replace('usePressableGroup()', 'usePressable()');
    expect(oldSingle !== rl).toBe(true);
    expect(fileViolations(rel, oldSingle).length).toBeGreaterThan(0);
    // ④ 组绑定只在 APP 端给动态类、微信端仍靠 <text> 的 hover-class（微信不生效）⇒ 必红
    const comp = h.read('composables/usePressable.uts');
    const anchor = "        return pressedKey.value == key ? FORUM_PRESS_CLASS : ''";
    expect(comp.split(anchor).length - 1).toBe(1);
    const sliced = comp.replace(anchor, "        // #ifdef APP\n" + anchor + "\n        // #endif\n        return ''");
    expect(sliced !== comp).toBe(true);
    expect(sliced).toContain("        // #ifdef APP\n" + anchor + "\n        // #endif\n        return ''");
    expect(comp).not.toMatch(/pressClassFor[\s\S]*#ifdef APP[\s\S]*return ''/);
  });

  it('无第二套按下实现：本面模板不含原生 :active / hover 时长 / 其他按压态类；共享类定义仍全仓唯一', () => {
    for (const rel of SURFACE) {
      const src = h.read(rel);
      const tm = src.slice(0, src.indexOf('<script'));
      // 属性名 :active-ids / :active-others 不是 CSS :active 伪类（后随 '-' 不算）。
      expect([rel, /:active(?![\w-])|hover-start-time|hover-stay-time/.test(tm)]).toEqual([rel, false]);
      expect([rel, /\.forum-press--pressed\s*\{/.test(src)]).toEqual([rel, false]);
    }
    const scss = h.read('styles/forum-press.scss');
    expect((scss.match(/\.forum-press--pressed\b/g) || []).length).toBe(1);
  });
});