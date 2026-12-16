/**
 * 批4 UI 改造契约（#1607：N01 蓝底页头套 19 页收口 + check-in §8③ 去 mock）
 *
 * 形态沿用批1/批2/批3 的五硬指标机检，落位真源 = #1595 台账 + #1607 票面：
 *
 * 1. 声明位裸 hex ∈ token 值 ∪ §1.6 白名单（utils/uiHexWhitelist.js）
 * 2. `<style lang="scss">` 100%
 * 3. 手写 `.status-bar` = 0 且 app-nav-bar 引用 100%（本批全部 inverse 蓝底套）
 * 4. app-nav-bar 带 variant="inverse"（N01：$primary-color 底、状态栏同色、反白标题）
 * 5. 主色 #239EDD 字面值 = 0
 *
 * 随批收口（§8③）：check-in 页 mock 降级链整条清除——
 * 无 loadMockCalendar / usingMock，加载失败置 loadError 显式失败态（可重试），
 * 自动打卡在失败态下绝不触发（打卡静默失败同堵，失败 toast）。
 *
 * 判据来源：docs/ui-spec.md §7.1/§9；#1607 票面验收标准。
 */
const h = require('./contractHarness');
const read = h.read;

const WHITELIST = require('./uiHexWhitelist');
const scan = require('./privateComponentUiScan');

/**
 * 某 class 规则的 font-size，归一成 **rpx 基准**（#3233 R1）。
 *
 * 为什么不能只认 `(\d+)rpx`：字号站点在 MP 覆盖层里是
 * `calc(26rpx + 0.5 * (1rem - 16px))` 或 `calc(13px + …)`（ADR-0082），只认裸 rpx 会让这些站点
 * 从判据里**静默掉出**（正则不中 ⇒ 预算断言不再看守它们，而它们正是适老化放大后的真值）。
 * 375 基准下 1px = 2rpx（#3220），故 px 一律 ×2 归一到 rpx 基准 —— 预算口径一个字不改。
 */
function fontSizeRpxOf(src, className) {
  const re = new RegExp('\\.' + className + '\\s*\\{[^}]*?font-size\\s*:\\s*(?:calc\\(\\s*)?(-?\\d+(?:\\.\\d+)?)(rpx|px)');
  const m = String(src).match(re);
  if (!m) return null;
  const n = Number(m[1]);
  return m[2] === 'px' ? n * 2 : n;
}

/** 批4 十九页（N01 蓝底套，S01 簇 20 − my-forum，#1595 台账） */
const PAGES = [
  'pages/courses/course-detail.uvue',
  'pages/courses/chapter-view.uvue',
  'pages/resources/materials.uvue',
  'pages/exam/mock-exam.uvue',
  'pages/exam/mock-exam-result.uvue',
  'pages/profile/records.uvue',
  'pages/profile/practice-records.uvue',
  'pages/profile/mock-exam-records.uvue',
  'pages/profile/help-center.uvue',
  'pages/forum/forum-detail.uvue',
  'pages/forum/forum-create.uvue',
  'pages/forum/check-in.uvue',
  'pages/notifications/notifications.uvue',
  'pages/resources/my-purchases.uvue',
  'pages/resources/my-uploads.uvue',
  'pages/featured/featured-list.uvue',
  'pages/featured/featured-detail.uvue',
];

/** token 值集合（uni.scss 的 $-变量值，归一成大写 6 位） */
const UNI_SCSS = read('uni.scss');
const tokenValues = new Set(
  [...UNI_SCSS.matchAll(/^\s*\$[\w-]+\s*:\s*(#[0-9a-fA-F]{3,8})\s*(?:!default)?\s*;/gm)].map((m) =>
    m[1].toUpperCase(),
  ),
);

/** 归一：3 位 hex 折成 6 位、大写 */
function normalizeHex(hex) {
  const h6 = hex.length === 4
    ? hex[1] + hex[1] + hex[2] + hex[2] + hex[3] + hex[3]
    : hex.slice(1, 7);
  return `#${h6}`.toUpperCase();
}

function styleBlock(src) {
  const start = src.indexOf('<style');
  if (start < 0) return '';
  return src.slice(start, src.indexOf('</style>'));
}

/** 剥注释（块注释与 // 行）：issue 引用如 #947/#1140 会伪装成 3 位 hex，历史句「原 #FF4D4F 已改 …」也不算声明位 */
function stripComments(style) {
  return style.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
}

function hexViolations(src) {
  // ui-spec §9 只判声明位 ⇒ 先剥注释再取 hex
  const style = stripComments(styleBlock(src));
  const hexes = style.match(/#[0-9a-fA-F]{3,8}\b/g) || [];
  return hexes.filter((raw) => {
    const v = normalizeHex(raw);
    return !tokenValues.has(v) && !WHITELIST[v];
  });
}

for (const p of PAGES) {
  const src = read(p);

  describe(`${p}（ui-spec §9 机检）`, () => {
    it('H1 样式块声明位裸 hex ∈ token 值 ∪ §1.6 白名单', () => {
      expect(hexViolations(src)).toEqual([]);
    });

    it('H2 样式块声明 lang="scss"', () => {
      expect(styleBlock(src)).toMatch(/<style lang="scss">/);
    });

    it('H5 主色不出现字面值（#239EDD 必须写 $primary-color）', () => {
      expect(styleBlock(src)).not.toMatch(/#239EDD/i);
    });
  });

  describe(`${p}（页头归位 §7.1 N01 蓝底套）`, () => {
    it('引用 app-nav-bar（variant=inverse）且不再手写 .status-bar / 手写页头', () => {
      const s = read(p);
      expect(s).toContain("from '../../components/app-nav-bar/app-nav-bar.uvue'");
      expect(s).toMatch(/<app-nav-bar[^>]*variant="inverse"/);
      expect(s).not.toMatch(/class="status-bar"/);
      expect(s).not.toContain('useStatusBarHeight');
    });
  });
}

describe('B3 页头随原型迁移（#2519：favorites/notebook 自 N01 蓝底套改白底套）', () => {
  // 原型 700:7287 / 769:1567 页头均为白底深字（N02/N03 形态），不再吃蓝底反白
  for (const p of ['pages/profile/favorites.uvue', 'pages/profile/notebook.uvue']) {
    it(`${p} 白底页头（无 variant=inverse）且仍走 app-nav-bar`, () => {
      const s = read(p);
      expect(s).toContain("from '../../components/app-nav-bar/app-nav-bar.uvue'");
      expect(s).toMatch(/<app-nav-bar[^>]*@left-click/);
      expect(s).not.toMatch(/variant="inverse"/);
      expect(s).not.toMatch(/class="status-bar"/);
    });
  }
});

describe('批4 特殊页动作落点（#2761 统一 #toolbar；#3025 featured-detail 收进元信息行右列；#3058 票 A：course-detail 收进封面卡标题行 #action、chapter-view 收进元信息行右列）', () => {
  it('course-detail 收藏在封面卡标题行右列（#3058：页头工具栏整行关闭，收藏 markup 留在页面模板）', () => {
    const src = read('pages/courses/course-detail.uvue');
    // 页头只剩标题行：不再有第二行工具栏，也不再留空行（先例 #3025 featured-detail）
    expect(src).not.toMatch(/<template #toolbar>/);
    expect(src).not.toContain(':show-toolbar');
    // 封面卡提供具名 #action 槽，收藏 markup 留在页面模板里（既有收藏入口契约一字不改）
    expect(src).toMatch(/<CourseCoverSection[\s\S]*?<template #action>[\s\S]*?<\/template>[\s\S]*?<\/CourseCoverSection>/);
    expect(src).toMatch(/<template #action>[\s\S]*?<app-icon-button @click="toggleFavorite">[\s\S]*?<\/template>/);
    expect(src).toMatch(/isFavorited \? '♥' : '♡'/);
    const cover = read('pages/courses/components/course-cover-section.uvue');
    // 槽插在标题行标题之后：.cover-title 之后、.cover-tags 之前
    expect(cover).toMatch(/<text class="cover-title">[\s\S]*?<slot name="action">[\s\S]*?<\/view>[\s\S]*?<view[\s\S]*?class="cover-tags"/);
    // 标题两行截断与同卡描述行一致
    expect(cover).toMatch(/\.cover-title\s*\{[^}]*lines:\s*2[^}]*text-overflow:\s*ellipsis/);
  });

  it('chapter-view 收藏在元信息行右列（#3058 照 #3025 形态：页头工具栏整行关闭）', () => {
    const src = read('pages/courses/chapter-view.uvue');
    expect(src).not.toMatch(/<template #toolbar>/);
    expect(src).not.toContain(':show-toolbar');
    // 收藏两态都出字形（#1140 的可见字形教训随 markup 落到新落点）
    expect(src).toMatch(/<app-icon-button @click="toggleFavorite">/);
    expect(src).toMatch(/isFavorited \? '♥' : '♡'/);
    expect(src).toContain('#1140');
    // 落位是元信息行右列：左段 flex:1 内部居中，右列真占位固定 88rpx
    expect(src).toMatch(/<view class="page-meta">[\s\S]*?<view class="meta-items">[\s\S]*?<\/view>[\s\S]*?<app-icon-button @click="toggleFavorite">[\s\S]*?<\/app-icon-button>[\s\S]*?<\/view>/);
    expect(src).toMatch(/\.meta-items\s*\{[^}]*flex:\s*1[^}]*justify-content:\s*center/);
    expect(src).toMatch(/\.meta-fav-col\s*\{[^}]*width:\s*88rpx[^}]*flex-shrink:\s*0/);
    // 白卡两态配色：灰 → 主色蓝（页头专用白色字色类已随工具栏删除）
    expect(src).toMatch(/\.meta-fav-icon\s*\{[^}]*color:\s*\$text-color-placeholder[^}]*\}/);
    expect(src).toMatch(/\.meta-fav-icon--on\s*\{[^}]*color:\s*\$primary-color[^}]*\}/);
    expect(src).not.toContain('.favorite-icon');
    // 禁绝对定位 / 负 margin 抢位，收藏随内容滚动（不挂在页头、不悬浮）
    expect(src).not.toContain('position: absolute');
    expect(src).not.toContain('margin-left: -');
    const metaAt = src.indexOf('<view class="page-meta">');
    const scrollClose = src.indexOf('</scroll-view>', metaAt);
    expect(scrollClose).toBeGreaterThan(metaAt);
  });

  it('课程详情 / 章节页都不再含第二行工具栏插槽（#3058；职位详情由票 B-1 #3059 随「···」收纳盒落同一断言）', () => {
    for (const p of ['pages/courses/course-detail.uvue', 'pages/courses/chapter-view.uvue']) {
      expect(read(p)).not.toMatch(/<template #toolbar>/);
      expect(read(p)).not.toContain(':show-toolbar');
    }
  });

  it('mock-exam 保留倒计时（warning/danger 分级样式不动）', () => {
    const src = read('pages/exam/mock-exam.uvue');
    expect(src).toMatch(/<template #toolbar>[\s\S]*?timerDisplay[\s\S]*?<\/template>/);
    expect(src).toContain('timer-text');
    // 倒计时字号预算（票 1847）：单段最长 5 字符（MM:SS），估算法 = 字号 × 5 × 0.94em/字符
    //（顶部布局调研 §4.2 对 32rpx 记约 150rpx 的口径），预算 ≤150rpx
    const size = fontSizeRpxOf(src, 'timer-text');
    expect(size).not.toBeNull();
    expect(size).toBeLessThanOrEqual(26);
    expect(size * 5 * 0.94).toBeLessThanOrEqual(150);
    // 判据自检（#3233 R1）：三种合法形态都归一成 rpx 基准；px 不会因为「数字更小」被蒙过去
    expect(fontSizeRpxOf('.timer-text { font-size: 26rpx; }', 'timer-text')).toBe(26);
    expect(fontSizeRpxOf('.timer-text { font-size: calc(26rpx + 0.5 * (1rem - 16px)); }', 'timer-text')).toBe(26);
    expect(fontSizeRpxOf('.timer-text { font-size: 13px; }', 'timer-text')).toBe(26);
    expect(fontSizeRpxOf('.timer-text { font-size: calc(13px + 0.5 * (1rem - 16px)); }', 'timer-text')).toBe(26);
    // 超预算形态仍被认出来（30px ≡ 60rpx > 26rpx 预算），不是「认不出 ⇒ 放行」
    expect(fontSizeRpxOf('.timer-text { font-size: 30px; }', 'timer-text')).toBe(60);
  });

  it('notebook 保留新建入口；notifications 保留全部已读', () => {
    expect(read('pages/profile/notebook.uvue')).toMatch(/<template #toolbar>[\s\S]*?onCreate[\s\S]*?<\/template>/);
    expect(read('pages/notifications/notifications.uvue')).toMatch(/<template #toolbar>[\s\S]*?onMarkAllRead[\s\S]*?<\/template>/);
  });

  it('forum-detail 删除/编辑/举报收进「···」收纳盒（#2771 页头工具栏整行删除；#3060 迁共享件，行为不变）', () => {
    const src = read('pages/forum/forum-detail.uvue');
    // 页头只剩标题行：不再有第二行工具栏，也不再留空行
    expect(src).not.toMatch(/<template #toolbar>/);
    expect(src).not.toContain(':show-toolbar');
    // #3060：消费**共享件**（easycom 自动注册不写 import），项由页面侧推导、单一 select 回调
    expect(src).toMatch(/<app-more-menu ref="moreMenuRef" :items="menuItems" @select="onMoreSelect" \/>/);
    expect(src).not.toMatch(/<ForumMoreMenu/);
    // 权限分支保留在页面侧推导（菜单只渲染与回调）：项序 收藏 → 删除 → 编辑 → 举报 与文案不变
    const actions = read('pages/forum/composables/useForumDetailActions.uts');
    expect(actions).toMatch(/key: 'favorite'/);
    expect(actions).toMatch(/key: 'delete'/);
    expect(actions).toMatch(/key: 'edit'/);
    expect(actions).toMatch(/key: 'report'/);
    // 删除/编辑各自按权限出项（作者 canDelete 恒真 ⇒ 不能再让编辑挂在 !canDelete 上）；举报只给非作者
    expect(actions).toMatch(/if \(canDelete\.value\)/);
    expect(actions).toMatch(/if \(canEdit\.value\)/);
    expect(actions).not.toMatch(/canEdit && !canDelete/);
    expect(actions).toMatch(/if \(!canDelete\.value && !canEdit\.value\)/);
  });

  it('featured-detail 收藏在元信息行右列（#3025：页头工具栏整行关闭，页头只剩标题行）', () => {
    const src = read('pages/featured/featured-detail.uvue');
    // 页头只剩标题行：不再有第二行工具栏，也不再留空行（先例 forum-detail #2771）
    expect(src).not.toMatch(/<template #toolbar>/);
    expect(src).not.toContain(':show-toolbar');
    // 收藏仍走共享命中盒（88×88 不缩），两态都出字形
    expect(src).toMatch(/<app-icon-button @click="onToggleFavorite">/);
    expect(src).toMatch(/isFavorited \? '★' : '☆'/);
    // 落位是元信息行右列：左段 flex:1 内部居中，右列真占位（禁绝对定位/负 margin 抢位）
    expect(src).toMatch(/\.meta-items\s*\{[^}]*flex:\s*1/);
    expect(src).not.toContain('position: absolute');
    expect(src).not.toContain('margin-left: -');
  });
});

describe('check-in §8③ 去 mock（#1607 随批收口）', () => {
  it('mock 降级链整条清除：无 loadMockCalendar / usingMock 残留', () => {
    const src = read('pages/forum/check-in.uvue');
    expect(src).not.toContain('loadMockCalendar');
    expect(src).not.toContain('usingMock');
  });

  it('加载失败显式化：loadError 置位 + 失败态 UI + onRetryLoad 重试入口', () => {
    const src = read('pages/forum/check-in.uvue');
    expect(src).toContain('loadError');
    expect(src).toContain('onRetryLoad');
    expect(src).toMatch(/<view v-if="loadError" class="error-state">/);
    // 四块数据 UI 在失败态下隐藏（banner/月条/星期头/日历格）
    expect(src).toMatch(/<view v-if="!loadError" class="checkin-banner">/);
    expect(src).toMatch(/<view v-if="!loadError" class="month-bar">/);
    expect(src).toMatch(/<view v-if="!loadError" class="calendar-grid">/);
  });

  it('自动打卡洞已堵：失败态下绝不自动打卡（!loadError 守卫）', () => {
    const src = read('pages/forum/check-in.uvue');
    expect(src).toMatch(/if \(!loadError\.value && !todayChecked\.value && !autoCheckInTried\.value\)/);
    expect(src).not.toMatch(/!usingMock\.value/);
  });

  it('打卡失败不再静默：catch 带 toast 显式报错', () => {
    const src = read('pages/forum/check-in.uvue');
    expect(src).toMatch(/checkIn failed[\s\S]*?uni\.showToast/);
  });
});

describe('导航栏返回箭头命中区', () => {
  const navBar = read('components/app-nav-bar/app-nav-bar.uvue');

  it('返回键由共享 app-icon-button 承载 88×88rpx 命中区，字形仍是 34rpx 切片图', () => {
    expect(navBar).toMatch(/<view class="nav-bar-side nav-bar-left"\s*:class="\[leftSlotFloatClass, \{ 'nav-bar-left--back': leftIcon == '‹' \}\]" @click="onPrimaryLeftClick">/);
    // #3184（收编 1e267270）：命中盒与按压反馈收归共享件 app-icon-button，本文件不再自造叠加层。
    expect(navBar).toMatch(/<app-icon-button v-if="leftIcon == '‹'">[\s\S]*?<image class="nav-bar-back-img"\s*:src="isInverse \? '\/static\/icons\/profile\/chevron-left-inverse\.png' : '\/static\/icons\/ai-chat\/chevron-model\.png'" mode="aspectFit" \/>[\s\S]*?<\/app-icon-button>/);
    expect(navBar).toMatch(/<text v-else-if="leftIcon.length > 0 && !suppressLeftGlyph" class="nav-bar-icon"\s*:class="titleColorClass">/);
    // 盒贴屏幕左缘（left: 0）：字形中心 44rpx，与改前 image 贴 24rpx 的中心 41rpx 对齐；标题仍让位 56rpx。
    expect(navBar).toMatch(/\.nav-bar-left--back\s*\{[^}]*position:\s*absolute;[^}]*left:\s*0;[^}]*width:\s*88rpx;[^}]*height:\s*88rpx;[^}]*justify-content:\s*flex-start;[^}]*align-items:\s*center;/);
    expect(navBar).toMatch(/\.nav-bar-back-img\s*\{\s*width:\s*34rpx;\s*height:\s*34rpx;/);
    expect(navBar).toMatch(/\.nav-bar-title-block\s*\{[^}]*margin-left:\s*56rpx;/);
    expect(navBar).not.toContain('nav-bar-icon--back');
    expect(navBar).not.toContain('nav-bar-back-hit');
  });
});

describe('§1.6 白名单文件自检（全层扫描面）', () => {
  it('白名单每个值都有理由且格式合法', () => {
    for (const [value, reason] of Object.entries(WHITELIST)) {
      expect(value).toMatch(/^#[0-9A-F]{6}$/);
      expect(reason.length).toBeGreaterThan(10);
    }
  });

  it('白名单值不得与 token 值重叠（重叠即该值应直接走 token）', () => {
    // #2979FF 的豁免随 #2533（规格 #2493 批 A）条目退役一并删除：`$md-color-link` 自 #2338 起取值
    // `$color-link`（#1b6f9c），早已不等于旧主色 —— 那条「有意的过渡态」理由在当时就过期了。
    // #F5F5F5 的「渐变尾色语义不符」豁免随 #2862 一并删除：#F5F5F5 已作为中性底色收敛到 $bg-color，
    // 白名单条目退役 ⇒ 例外不复存在，白名单值不得与任何 token 值重叠（§1.6 自检复原为无条件断言）。
    for (const value of Object.keys(WHITELIST)) {
      expect(tokenValues.has(value)).toBe(false);
    }
  });

  // #2863（验收项③）：扫描面由「受管页面手工并集」升级为**全层并集**（pages/** + components/** + App.uvue）。
  // 旧写法靠逐票往并集里补件（#2262 ai-chat-input、#2786 ai-chat-pro-sheet、#2523 forum-topic-header、
  // #2861 forum-resource-panel / forum-reply-list …），承载一迁移就漏；漏了死条目会被静默判活。
  // 全层扫描让「白名单值还有没有承载体」只依赖磁盘事实，不再依赖这份清单记得准不准。
  // 判据仍是**声明位**：style 块剥注释后比对（注释里写「原 #FF4D4F 已改 …」不算承载）。
  it('全层并集（pages/** + components/** + App.uvue）内每个白名单值真实出现（死条目 = 0）', () => {
    // 复用 #2866 的纯函数（utils/privateComponentUiScan.js:195）而不是再写一份：它已按 3/6/8 位 + 右边界
    // 取 style 块声明位 hex，比字符串 includes 严（后者会把 #F5F5F5AA 误判成 #F5F5F5 还活着）。
    // 入参要裸 hex（helper 内部按「无 # 大写 6 位」比对，返回的才是 `#XXXXXX` 形式）。
    const values = Object.keys(WHITELIST).map((v) => scan.normalizeHex(v));
    expect(scan.whitelistDeadEntries(h.ROOT, values)).toEqual([]);
  });
});
