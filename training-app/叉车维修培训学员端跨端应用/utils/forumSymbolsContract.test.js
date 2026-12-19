/**
 * #3312 论坛面符号统一：三分法契约（功能图标 PNG / 标点与分隔符统一字符 / 数字与计数保留 ASCII 文本）。
 *
 * 改前 → 改后：
 *   更多 ···(U+00B7×3, 详情) / ⋯(U+22EF, WYSIWYG 工具条) → static/icons/forum/more.png (两处同一 PNG)
 *   关闭 ✕(U+2715, 清空搜索) / ×(U+00D7, 图片移除/面板关闭×4) → static/icons/forum/close.png
 *   添加图片 ＋(U+FF0B, 输入区/WYSIWYG 空态/回复浮层) → static/icons/forum/add-image.png + 文案「添加图片」/「继续添加」
 *   私信 ✉(U+2709) → static/icons/forum/mail.png；精选 ★(U+2605, 筛选/排序/卡片) → static/icons/forum/star-featured.png + 文案「精选」
 *   采纳 ✓(U+2713, 回复徽章) → static/icons/forum/check-accepted.png + 文案「已采纳」；成功/提交 ✓ → static/icons/forum/check-success.png
 *   列表圆点 •(U+2022) 仍由公共 Markdown 渲染器动态产出并在论坛壳复用；分隔符 ·(U+00B7) 五处统一；
 *   计数 +N（卡片图片角标 +{{ moreCount }}）/ 悬浮球 + / 未读角标 99+ / 问答「发一个问题」装饰 + / 签到 +积分 → 保留 ASCII 文本 +；
 *   动态点赞态 ♥/♡ 是有状态字形（票面未点名替换，仍为同一语义的状态字形），不与 PNG 混用。
 *
 * 守护对象：模板可见区不得再出现旧字形；PNG 切片语义名-kebab-case.png 且为调色板 PNG；不建图标字体。
 */
const fs = require('fs');
const path = require('path');
const { readText } = require('./utsHarness');
const ROOT = path.join(__dirname, '..');
const read = (rel) => readText(path.join(ROOT, rel));
const ICON_DIR = 'static/icons/forum';
const FORBIDDEN = ['★', '✓', '✕', '×', '＋', '✉', '⋯', '···'];

function templateOf(src) {
  const a = src.indexOf('<template>');
  const b = src.indexOf('<script');
  return a < 0 ? '' : src.slice(a, b < 0 ? src.length : b).replace(/<!--[\s\S]*?-->/g, '');
}
function forumFiles() {
  const out = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
      const rel = dir + '/' + e.name;
      if (e.isDirectory()) walk(rel);
      else if (e.name.endsWith('.uvue')) out.push(rel);
    }
  };
  walk('pages/forum');
  for (const e of fs.readdirSync(path.join(ROOT, 'components'))) {
    if (/^forum-wysiwyg-.*\.uvue$/.test(e)) out.push('components/' + e);
  }
  return out;
}
const FILES = forumFiles();
const readVisible = (rel) => templateOf(read(rel));
function glyphViolations(src) {
  const hits = FORBIDDEN.filter((g) => src.includes(g));
  return hits.map((g) => '旧字形仍在可见模板：' + g);
}
function pngInfo(rel) {
  const p = path.join(ROOT, rel);
  if (!fs.existsSync(p)) return null;
  const b = fs.readFileSync(p);
  const sigOk = b.slice(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  if (!sigOk) return { bad: '不是 PNG 签名' };
  return { w: b.readUInt32BE(16), h: b.readUInt32BE(20), depth: b[24], colorType: b[25] };
}
function pngViolations(rel) {
  const errs = [];
  if (!/^static\/icons\/forum\/[a-z][a-z0-9]*(-[a-z0-9]+)*\.png$/.test(rel)) errs.push('命名不是语义名-kebab-case.png：' + rel);
  const info = pngInfo(rel);
  if (!info) errs.push('PNG 不存在：' + rel);
  else if (info.bad) errs.push(info.bad);
  else {
    if (info.colorType !== 3) errs.push('不是调色板 PNG：' + rel);
    if (info.w !== info.h || info.w < 64) errs.push('尺寸不是 ≥64 的正方：' + rel);
  }
  return errs;
}

/** 语义 → PNG → 使用文件（同语义只有一个切片文件名）。 */
const ICONS = [
  { png: 'more.png', users: ['pages/forum/forum-detail.uvue', 'components/forum-wysiwyg-toolbar.uvue'], wouldContainOld: (src) => src.includes('···') || src.includes('⋯') },
  { png: 'close.png', users: ['pages/forum/forum.uvue', 'pages/forum/components/forum-reply-panel.uvue', 'pages/forum/components/forum-mention-list.uvue', 'pages/forum/components/forum-markdown-input.uvue', 'components/forum-wysiwyg-image-area.uvue'] },
  { png: 'add-image.png', users: ['pages/forum/components/forum-markdown-input.uvue', 'pages/forum/components/forum-reply-panel.uvue', 'components/forum-wysiwyg-image-area.uvue'] },
  { png: 'star-featured.png', users: ['pages/forum/components/forum-featured-filter.uvue', 'pages/forum/components/forum-experience-sort-bar.uvue', 'pages/forum/components/forum-topic-card.uvue'] },
  { png: 'check-accepted.png', users: ['pages/forum/components/forum-reply-list.uvue'] },
  { png: 'check-success.png', users: ['pages/forum/check-in.uvue', 'pages/forum/forum-create.uvue'] },
  { png: 'mail.png', users: ['pages/forum/forum.uvue'] },
];

describe('#3312 符号统一：功能图标一律 PNG', () => {
  it('七个新切片都在 static/icons/forum，语义名-kebab-case.png，调色板 PNG，≥64 正方', () => {
    for (const icon of ICONS) expect(pngViolations(ICON_DIR + '/' + icon.png)).toEqual([]);
    // 只允许 PNG，不建图标字体
    expect(fs.readdirSync(path.join(ROOT, ICON_DIR)).filter((n) => !n.endsWith('.png'))).toEqual([]);
  });

  it('每个语义只引用同一个 PNG，换掉了所有旧字形（模板可见区）', () => {
    for (const icon of ICONS) {
      for (const rel of icon.users) {
        const tmpl = readVisible(rel);
        expect([rel, icon.png, tmpl.includes('/static/icons/forum/' + icon.png)]).toEqual([rel, icon.png, true]);
      }
    }
  });

  it('全部论坛 .uvue（含 WYSIWYG 三件）模板可见区无旧功能字形：★ ✓ ✕ × ＋ ✉ ⋯ ··· 清零', () => {
    expect(FILES.length).toBeGreaterThanOrEqual(25);
    for (const rel of FILES) expect([rel, glyphViolations(readVisible(rel))]).toEqual([rel, []]);
  });

  it('判别力注入：把旧字形放回任一新 PNG 的位置必红', () => {
    const detail = readVisible('pages/forum/forum-detail.uvue');
    const broken = detail.replace(/<image class="title-more"[^>]*><\/image>/, '<text class="title-more">···</text>');
    expect(broken).not.toBe(detail);
    expect(glyphViolations(broken).length).toBeGreaterThan(0);
    const panel = readVisible('pages/forum/components/forum-reply-panel.uvue')
      .replace(/<image class="reply-panel-close-icon"[^>]*><\/image>/, '<text class="reply-panel-close-text">×</text>');
    expect(glyphViolations(panel).length).toBeGreaterThan(0);
    expect(glyphViolations(readVisible('pages/forum/components/forum-topic-card.uvue').replace('>+{{ moreCount }}<', '>＋{{ moreCount }}<')).length).toBeGreaterThan(0);
    expect(pngViolations('static/icons/forum/More.png').length).toBeGreaterThan(0);
    expect(pngViolations('static/icons/forum/not-there.png').length).toBeGreaterThan(0);
  });

  it('换 PNG 不动 iconGlyphContract 的 slot 计数（仍是 20 + 9 = 29）', () => {
    const glyph = read('utils/iconGlyphContract.test.js');
    expect(glyph).toContain('const EXPECTED_SLOTS = { functionBranches: 20, templateSlots: 9 };');
    expect(glyph).toContain('expect(EXPECTED_SLOTS.functionBranches).toBe(20);');
    expect(glyph).toContain('expect(EXPECTED_SLOTS.templateSlots).toBe(9);');
    expect(glyph).toContain('expect(EXPECTED_SLOTS.functionBranches + EXPECTED_SLOTS.templateSlots).toBe(29);');
  });
});

describe('#3312 符号统一：标点 / 分隔符 / 列表圆点统一字符，计数保留文本', () => {
  it('分隔符只有 U+00B7：属地 ×2、回复引文头、紧凑引文分隔、回复引文标题', () => {
    const DOT = '\u00b7';
    const spots = [
      ['pages/forum/components/forum-topic-header.uvue', 'post-region'],
      ['pages/forum/components/forum-reply-list.uvue', 'reply-region'],
    ];
    for (const [rel, cls] of spots) {
      const tmpl = readVisible(rel);
      const m = tmpl.match(new RegExp('class="' + cls + '"([^>]*)>([^<]*)<'));
      expect([rel, m !== null]).toEqual([rel, true]);
      expect([rel, m[2].charCodeAt(0)]).toEqual([rel, 0x00b7]);
    }
    const panel = readVisible('pages/forum/components/forum-reply-panel.uvue');
    const sep = panel.match(/<text class="reply-quote-compact-sep">([^<]*)<\/text>/);
    expect(sep && sep[1].charCodeAt(0)).toBe(0x00b7);
    expect(read('pages/forum/components/forum-reply-panel.uvue')).not.toContain('\u2022');
    const quote = read('utils/forumReplyQuote.uts');
    expect(quote).toContain('正在回复 ' + DOT + ' 原讨论内容');
    expect(quote).not.toContain('\u2022');
  });

  it('列表圆点 • 仍由公共 Markdown 渲染器动态产出（论坛壳不另抄静态圆点）', () => {
    const blocks = read('components/markdown/markdown-blocks.uvue');
    expect(blocks).toContain("(li + 1) + '.' : '\u2022'");
    for (const rel of FILES) expect([rel, readVisible(rel).includes('\u2022')]).toEqual([rel, false]);
  });

  it('计数文本保留 ASCII +：图片角标 +N、悬浮球 +、未读 99+、问答装饰 +、签到 +积分；无全角 ＋', () => {
    const card = readVisible('pages/forum/components/forum-topic-card.uvue');
    expect(card).toContain('>+{{ moreCount }}<');
    const forum = readVisible('pages/forum/forum.uvue');
    expect(forum).toContain('<text class="fab-icon">+</text>');
    expect(forum).toContain("'99+'");
    expect(readVisible('pages/forum/components/forum-qa-header.uvue')).toContain('<text class="ask-bar-btn-icon">+</text>');
    expect(read('pages/forum/check-in.uvue')).toContain("'打卡成功 +'");
    for (const rel of FILES) expect([rel, readVisible(rel).includes('＋')]).toEqual([rel, false]);
    // 动态点赞态字形保留（同一语义两种状态，票面未点名换 PNG）
    expect(readVisible('pages/forum/components/forum-reply-list.uvue')).toContain("item.liked ? '♥' : '♡'");
  });
});

describe('#3312 删死胶囊「纯文本｜Markdown」：控件 + 样式 + 切换逻辑退出，视图下划线 tab 保留', () => {
  it('forum-markdown-input 非注释代码里没有死胶囊残留', () => {
    const src = read('pages/forum/components/forum-markdown-input.uvue')
      .replace(/<!--[\s\S]*?-->/g, '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    for (const dead of ['format-row', 'format-chip', 'format-chip-hit', 'format-chip-text', 'formatOptions',
      'onSelectFormat', 'showFormatSwitch', 'show-format-switch', 'fmtPressClass', 'fmtHoverClass', 'fmtDown', 'fmtUp', 'fmtCancel', 'update:format', '纯文本']) {
      expect([dead, src.includes(dead)]).toEqual([dead, false]);
    }
    // 视图下划线 tab 保留（编写/预览）
    expect(src).toContain("onSelectView('edit')");
    expect(src).toContain("onSelectView('preview')");
    expect(src).toMatch(/\.view-tab\.active \{[\s\S]*?border-bottom: 4rpx solid \$primary-color/);
    // 无档位常量/事件/样式残留
    expect(src).not.toContain('FORMAT_TEXT');
    expect(src).not.toContain('FORMAT_MARKDOWN');
    expect(src).not.toContain('emit(\'update:format\')');
  });
  it('forum-create 两处实例不再传 :show-format-switch', () => {
    const create = read('pages/forum/forum-create.uvue');
    expect(create).not.toContain('show-format-switch');
    expect(create).not.toContain(':format-switch');
    expect(create).not.toContain(':showFormatSwitch');
  });
});
