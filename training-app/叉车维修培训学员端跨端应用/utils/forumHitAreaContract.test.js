/**
 * #3307 逛帖面：共享按压接线 + 88rpx 命中区契约（静态源码扫描，不替代各端编译）。
 * 覆盖本面 12 个文件；遮罩/防冒泡两处非操作 @click 走显式豁免清单，其余逐点必须挂 #3306 共享原语。
 */
const h = require('./contractHarness');

const MIN = 88;
const SURFACE = [
  'pages/forum/forum.uvue',
  'pages/forum/check-in.uvue',
  'pages/forum/components/forum-tab-bar.uvue',
  'pages/forum/components/forum-featured-filter.uvue',
  'pages/forum/components/forum-square-sort-bar.uvue',
  'pages/forum/components/forum-experience-sort-bar.uvue',
  'pages/forum/components/forum-topic-card.uvue',
  'pages/forum/components/forum-topic-actions.uvue',
  'pages/forum/components/forum-resource-panel.uvue',
  'pages/forum/components/forum-contribution-form.uvue',
  'pages/forum/components/forum-report-dialog.uvue',
  'pages/forum/components/forum-checkin-card.uvue',
];

/** 每个文件的逐点清点：native @click 的 handler 序列 + 两处非操作豁免（遮罩关闭 / .stop 防冒泡）。 */
const INVENTORY = {
  'pages/forum/forum.uvue': { handlers: ['onMsgClick', 'onClearSearch', 'onCancelSearch', 'onCreate', 'onSearchRetry', 'onCreate', 'onCreate'], events: ['ForumTopicCard:click:onTopicClick', 'ForumTopicCard:reply:onReply', 'ForumCheckinCard:click:onCheckInClick', 'ForumTopicCard:click:onTopicClick', 'ForumTopicCard:reply:onReply'], guards: [] },
  'pages/forum/check-in.uvue': { handlers: ['onToggleReminder', 'onRetryLoad', 'onCheckIn'], events: ['app-icon-button:click:onPrevMonth', 'app-icon-button:click:onNextMonth'], guards: [] },
  'pages/forum/components/forum-tab-bar.uvue': { handlers: ["onSwitch('square')", "onSwitch('resource')", "onSwitch('hot')", "onSwitch('experience')", 'onAvatarClick'], events: [], guards: [] },
  'pages/forum/components/forum-featured-filter.uvue': { handlers: ["onFeatured('')", "onFeatured('true')"], events: [], guards: [] },
  'pages/forum/components/forum-square-sort-bar.uvue': { handlers: ["onField('latest')", "onField('hot')", "onOrder('desc')", "onOrder('asc')"], events: [], guards: [] },
  'pages/forum/components/forum-experience-sort-bar.uvue': { handlers: ["onFeatured('')", "onFeatured('true')", "onSort('default')", "onSort('hot')", "onSort('latest')"], events: [], guards: [] },
  'pages/forum/components/forum-topic-card.uvue': { handlers: ['onCardClick', 'onReplyClick'], events: [], guards: [] },
  'pages/forum/components/forum-topic-actions.uvue': { handlers: ['onLike'], events: [], guards: [] },
  'pages/forum/components/forum-resource-panel.uvue': { handlers: ['onPointsTodetail', "onResourceClick('course-mall')", "onResourceClick('my-purchases')", "onResourceClick('my-uploads')", "onResourceClick('upload-resource')"], events: [], guards: [] },
  'pages/forum/components/forum-contribution-form.uvue': { handlers: ['onPickWechatDoc', 'onPickLocalFile', 'onPickZip', 'onRemoveFile(idx)', 'onSubmit'], events: [], guards: [] },
  'pages/forum/components/forum-report-dialog.uvue': { handlers: ['onClose', 'onSubmit'], events: [], guards: [{ cls: 'report-modal-mask', handler: 'onClose' }, { cls: 'report-modal', handler: '' }] },
  'pages/forum/components/forum-checkin-card.uvue': { handlers: ['onClick'], events: [], guards: [] },
};

function stripComments(t) { return t.replace(/<!--[\s\S]*?-->/g, ''); }

/** 引号感知的开始标签扫描（v-if 里的 `>` 不会截断标签）。 */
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

/** 解析脚本里的 usePressable() 调用：键必须恰为五个原语字段，值可带实例前缀重命名。 */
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

const CANON = ['pressClass', 'hoverClass', 'onDown', 'onUp', 'onCancel'];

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
  return r.length ? r[0].body : ''; // 基础规则（MP calc 覆盖层在后，不算基座）
}

function fileViolations(rel, src) {
  const out = [];
  const inv = INVENTORY[rel];
  const tm = src.slice(0, src.indexOf('<script'));
  if (tm.includes('#ifdef') || tm.includes('#ifndef') || tm.includes('#endif')) out.push('模板不得出现条件编译');
  if (tm.includes('FORUM_PRESS_CLASS') || tm.includes('forum-press--pressed')) out.push('模板不得写死共享类名');
  const style = src.slice(src.indexOf('<style'));
  const prefix = rel.startsWith('pages/forum/components/') ? '../../../' : '../../';
  const importLine = "@import '" + prefix + "styles/forum-press.scss';";
  if ((style.split(importLine).length - 1) !== 1) out.push('style 必须恰好一处 @import 共享 scss');
  else {
    const tail = style.slice(style.indexOf(importLine) + importLine.length, style.lastIndexOf('</style>')).replace(/\s+/g, '');
    if (tail.length !== 0) out.push('共享 scss 必须位于 style 末尾（所有基础规则与 MP 覆盖层之后）');
  }
  const script = src.slice(src.indexOf('<script'), src.indexOf('</script>'));
  if (!/import\s*\{\s*usePressable\s*\}\s*from\s*'((?:\.\.\/)+)composables\/usePressable'/.test(script)) out.push('未从 composables/usePressable 导入');
  const states = parseStates(src);
  const calls = (src.match(/usePressable\(\)/g) || []).length;
  if (calls !== states.length) out.push('usePressable() 调用数与展开数不一致（' + calls + '/' + states.length + '）');
  const byPressVar = {};
  for (const st of states) {
    if (CANON.some((k) => !st[k])) { out.push('展开字段不全：' + JSON.stringify(st)); continue; }
    if (Object.keys(st).length !== 5) out.push('展开了非原语字段');
    byPressVar[st.pressClass] = st;
  }
  const used = new Set();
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
    // 命区：同一元素某个 class 的规则必须显式给出 >=88 的宽、高下限（透明 hit 盒或整卡本体）。
    let ok = false;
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

describe('#3307 逛帖面：共享按压逐点接线 + 88rpx 命区静态契约', () => {
  it('覆盖面恰为本面 12 件，清点总数与豁免数对账', () => {
    let actions = 0; let guards = 0; let events = 0;
    for (const f of SURFACE) { actions += INVENTORY[f].handlers.length; guards += INVENTORY[f].guards.length; events += (INVENTORY[f].events || []).length; }
    // 42 个本面自有原生 @click + 2 个非操作豁免 + 7 个子组件事件监听（落点：TopicCard 根/CheckinCard 根已由 #3306 接线，app-icon-button 自带按压）
    expect([SURFACE.length, actions, guards, events]).toEqual([12, 42, 2, 7]);
  });

  it.each(SURFACE)('%s：每个操作 @click 挂共享按压六件、命区 ≥88rpx×88rpx、共享类后置且唯一', (rel) => {
    expect(fileViolations(rel, h.read(rel))).toEqual([]);
  });

  it('视觉件不放大：chip 仍为 10×24 内距 / 24rpx 字号；按钮与文字保持原尺寸', () => {
    const feat = h.read('pages/forum/components/forum-featured-filter.uvue');
    for (const cls of ['featured-chip']) {
      expect(classBody(feat, cls)).toMatch(/padding:\s*10rpx 24rpx;/);
    }
    expect(classBody(feat, 'featured-chip-text')).toMatch(/font-size:\s*24rpx;/);
    const sq = h.read('pages/forum/components/forum-square-sort-bar.uvue');
    expect(classBody(sq, 'sort-chip')).toMatch(/padding:\s*10rpx 24rpx;/);
    expect(classBody(sq, 'sort-chip-text')).toMatch(/font-size:\s*24rpx;/);
    const exp = h.read('pages/forum/components/forum-experience-sort-bar.uvue');
    expect(classBody(exp, 'exp-chip')).toMatch(/padding:\s*10rpx 24rpx;/);
    expect(classBody(exp, 'exp-chip-text')).toMatch(/font-size:\s*24rpx;/);
    const forum = h.read('pages/forum/forum.uvue');
    expect(classBody(forum, 'create-pill')).toMatch(/height:\s*72rpx;/);
    expect(classBody(forum, 'empty-btn-text')).toMatch(/font-size:\s*28rpx;/);
    const ck = h.read('pages/forum/check-in.uvue');
    expect(classBody(ck, 'switch')).toMatch(/width:\s*84rpx;[\s\S]*?height:\s*48rpx;/);
    expect(classBody(ck, 'error-retry-text')).toMatch(/font-size:\s*28rpx;/);
    expect(classBody(ck, 'banner-btn-text')).toMatch(/font-size:\s*28rpx;/);
    const panel = h.read('pages/forum/components/forum-resource-panel.uvue');
    const movedClick = panel.replace(' @click="onPointsTodetail"', '').replace('<text class="res-coin-detail-text">查看明细</text>', '<text class="res-coin-detail-text" @click="onPointsTodetail">查看明细</text>');
    expect(movedClick).not.toBe(panel);
    expect(fileViolations('pages/forum/components/forum-resource-panel.uvue', movedClick).length).toBeGreaterThan(0);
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

  it('无第二套按下实现：本面模板不含原生 :active / hover 时长 / 其他按压态类；共享类定义仍全仓唯一', () => {
    for (const rel of SURFACE) {
      const src = h.read(rel);
      const tm = src.slice(0, src.indexOf('<script'));
      expect([rel, /:active\b|hover-start-time|hover-stay-time/.test(tm)]).toEqual([rel, false]);
      expect([rel, /\.forum-press--pressed\s*\{/.test(src)]).toEqual([rel, false]);
    }
    const scss = h.read('styles/forum-press.scss');
    expect((scss.match(/\.forum-press--pressed\b/g) || []).length).toBe(1);
  });
});