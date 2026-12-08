/**
 * 适老化 G0「省略角色」扫描器与角色表（#3163；判定式来自 #3156 R2）。
 *
 * 为什么需要它：微信字号跟随后省略号不是「保险」而是**语义决定** —— 控件标题省一行可以，
 * 正文/描述/表单说明省了就是读不到字。R2 把角色钉成三层：
 *   T1 控件（导航标题 / tab / 按钮 / chip / 列头 / 面板头 / 带右槽的行标题）：可 1 行 + 省略；
 *   T2 预览（列表摘要 / 卡片摘要 / 引用 / 2 行 preview）：可 2 行 + 省略，容器须能长；
 *   T3 阅读与表单（正文 / 描述 / 消息 / 评论 / 通知内容 / 表单 label·help·error）：**禁止省略**。
 *
 * 判定式（违规 = 任一成立）：
 *   ① 规则含 text-overflow: ellipsis，且 (file, class) 未登记；
 *   ② 该 class 的角色属 T3（除非是**存量**登记：T3 允许先入基线、随批清）；
 *   ③ 角色是 T2 而同一规则里还声明了字面量 height（预览可省行，容器必须能长）。
 * 另加票面第 2 条：角色 → 允许行数越界（T1 > 1、T2 > 2）即红。
 *
 * 基线为什么曾取 38 而不是票面的 36：#3154 的 TO=36 是**61 个页面单元**的 text-overflow 处数；
 * 本契约按文件扫全树，另有两处跨页复用共享件（components/app-nav-bar、components/cert-selector）
 * 也带省略 —— 它们被多页复用，页面单元口径把它们算进宿主页，文件口径只算一次。
 * 38 = 36 页内 + 2 共享件；两口径的差已记入 #3163 与 spec §3.3。
 *
 * 38 → 37（#3165 批 2）：本批清掉 pages/notifications/notifications.uvue 的 .notify-content 省略
 * （R2 正文禁省略；G0 记的「T3 存量随批 1 清」在批 1 无可清项，实际落在批 2）
 * ⇒ 37 = 35 页内 + 2 共享件，T3 存量 3 → 2（余 featured-detail 两处，属批 3）。
 *
 * 本串只数 **text-overflow** 处（与 #3154 TO 列同口径，便于对账）。仅 lines 无 ellipsis 的站点
 * （本会话实测 2 处：pages/ai-assistant 的 .function-title、pages/featured/featured-detail 的
 * .docx-tip）不在本串 —— R2 判定式 1 的「或 lines:N」那支由批内收口，边界见契约文件末组。
 */
'use strict';

const {
  listUvue,
  readSource,
  styleTextOf,
  templateOf,
  stripCssComments,
  cssRules,
  flattenRules,
  selectorClasses,
  literalHeightPx,
  templateClassTokens,
} = require('./uvueTemplateScan');

const FILES = listUvue();

/** 角色 → 允许行数。T3 的行数栏是 Infinity：不是「无限行可省」，而是「不许省略」。 */
const ROLE_CAP = { T1: 1, T2: 2, T3: Infinity };

/** 读数基线（text-overflow 处数，文件口径；= #3154 的 36 页内 + 2 共享件）。 */
const TEXT_OVERFLOW_BASELINE = 37;

/** T3 存量：R2 裁定「扫描发现 T3 存量先入基线随批清」，只减不增。 */
const T3_STOCK_BASELINE = 2;

const why = (text) => text + '；R2 角色判定见 #3156 裁定（T1 一行 / T2 两行 / T3 禁省）。';

/**
 * 登记表：一处 text-overflow（file + class 唯一确定一条规则）。
 * role 决定允许行数；stock 只对 T3 有意义（存量正文先入基线）。
 */
const TEXT_OVERFLOW_ROLES = [
  { file: 'components/app-nav-bar/app-nav-bar.uvue', className: 'nav-bar-title', role: 'T1', why: why('导航标题是控件标题') },
  { file: 'components/cert-selector/cert-selector.uvue', className: 'cert-selector-hot-card-desc', role: 'T2', why: why('热门证件卡摘要') },
  { file: 'pages/courses/components/chapter-nav.uvue', className: 'nav-title', role: 'T1', why: why('章节导航项标题') },
  { file: 'pages/courses/components/course-chapter-list.uvue', className: 'chapter-title', role: 'T2', why: why('课程章节列表标题') },
  { file: 'pages/courses/components/course-cover-section.uvue', className: 'cover-title', role: 'T2', why: why('课程封面标题') },
  { file: 'pages/courses/components/course-cover-section.uvue', className: 'cover-desc', role: 'T2', why: why('课程封面简介') },
  { file: 'pages/courses/components/course-material-list.uvue', className: 'material-title', role: 'T2', why: why('课程资料条目标题') },
  { file: 'pages/dashboard/components/dashboard-course-section.uvue', className: 'course-title', role: 'T1', why: why('首页课程卡标题') },
  { file: 'pages/dashboard/components/dashboard-news-section.uvue', className: 'news-title', role: 'T1', why: why('首页资讯卡标题') },
  { file: 'pages/dashboard/dashboard.uvue', className: 'credential-name', role: 'T1', why: why('首页证件名') },
  { file: 'pages/exam-info/exam-info.uvue', className: 'news-title', role: 'T2', why: why('考试资讯标题') },
  { file: 'pages/featured/featured-detail.uvue', className: 'page-heading', role: 'T3', stock: true, why: why('精选详情正文标题') },
  { file: 'pages/featured/featured-detail.uvue', className: 'page-summary', role: 'T3', stock: true, why: why('精选详情正文摘要') },
  { file: 'pages/featured/featured-detail.uvue', className: 'docx-file', role: 'T2', why: why('文档附件条目标题') },
  { file: 'pages/featured/featured-detail.uvue', className: 'docx-download-file', role: 'T1', why: why('文档下载条目标题') },
  { file: 'pages/featured/featured-detail.uvue', className: 'link-item-text', role: 'T1', why: why('外链条目标题') },
  { file: 'pages/featured/featured-detail.uvue', className: 'nav-title', role: 'T1', why: why('页内区块导航项') },
  { file: 'pages/featured/featured-list.uvue', className: 'article-title', role: 'T2', why: why('精选列表卡标题') },
  { file: 'pages/featured/featured-list.uvue', className: 'article-summary', role: 'T2', why: why('精选列表卡摘要') },
  { file: 'pages/forum/components/forum-reply-panel.uvue', className: 'reply-quote-compact-text', role: 'T2', why: why('回复面板引文压缩行') },
  { file: 'pages/mall/components/mall-course-card.uvue', className: 'product-name', role: 'T2', why: why('商城课程卡名称') },
  { file: 'pages/mall/components/mall-hot-section.uvue', className: 'hot-name', role: 'T2', why: why('商城热门条目名称') },
  { file: 'pages/mall/components/mall-shop-card.uvue', className: 'shop-name', role: 'T2', why: why('商城店铺卡名称') },
  { file: 'pages/notifications/notifications.uvue', className: 'notify-title', role: 'T1', why: why('通知标题是控件标题') },
  { file: 'pages/points/task-center.uvue', className: 'task-desc', role: 'T2', why: why('积分任务卡摘要行') },
  { file: 'pages/profile/favorites.uvue', className: 'fav-title', role: 'T2', why: why('收藏卡标题') },
  { file: 'pages/profile/favorites.uvue', className: 'fav-sub', role: 'T2', why: why('收藏卡副标题') },
  { file: 'pages/profile/notebook.uvue', className: 'note-title', role: 'T2', why: why('笔记卡标题') },
  { file: 'pages/profile/notebook.uvue', className: 'note-excerpt', role: 'T2', why: why('笔记卡摘录') },
  { file: 'pages/profile/notebook.uvue', className: 'group-name', role: 'T1', why: why('笔记分组名') },
  { file: 'pages/profile/personal-info.uvue', className: 'cell-value', role: 'T1', why: why('资料行值（长按可复制）') },
  { file: 'pages/profile/practice-records.uvue', className: 'record-title', role: 'T2', why: why('练习记录卡标题') },
  { file: 'pages/profile/records.uvue', className: 'record-course', role: 'T1', why: why('记录行课程名') },
  { file: 'pages/profile/records.uvue', className: 'record-chapter', role: 'T1', why: why('记录行章节名') },
  { file: 'pages/resume/resume-attach.uvue', className: 'file-name', role: 'T1', why: why('附件文件名') },
  { file: 'pages/search/search.uvue', className: 'item-title', role: 'T2', why: why('搜索结果标题') },
  { file: 'pages/search/search.uvue', className: 'item-summary', role: 'T2', why: why('搜索结果摘要') },
];

/**
 * 纯函数：单个 .uvue → 该文件所有 text-overflow:ellipsis 站点。
 * 站点 = { file, className, classes, line, selector, lines, px }；lines 取同规则 lines:N，缺省 1。
 */
function scanOverflowSites(file, source) {
  const css = stripCssComments(styleTextOf(source));
  const sites = [];
  for (const rule of flattenRules(cssRules(css))) {
    const ellipsis = rule.decls.find((d) => d.prop === 'text-overflow' && /ellipsis/i.test(d.value));
    if (!ellipsis) continue;
    const classes = selectorClasses(rule.selector);
    if (classes.length === 0) continue;
    const linesDecl = rule.decls.find((d) => d.prop === 'lines' && /^\d+$/.test(d.value));
    const pxDecl = rule.decls.map(literalHeightPx).find((v) => v !== null);
    sites.push({
      file,
      className: classes[0],
      classes,
      line: ellipsis.line,
      selector: rule.selector,
      lines: linesDecl ? parseInt(linesDecl.value, 10) : 1,
      px: pxDecl === undefined ? null : pxDecl,
    });
  }
  return sites;
}

const keyOf = (file, className) => file + ' #' + className;

function findEntry(registry, site) {
  return registry.find((e) => e.file === site.file && (site.classes || [site.className]).includes(e.className));
}

/** 判定（纯函数）：站点 + 登记表 → 违规描述数组。 */
function roleViolations(site, registry) {
  const entry = findEntry(registry, site);
  if (!entry) return [keyOf(site.file, site.className) + ': 省略未登记（新增 text-overflow 必须登记角色）'];
  const problems = [];
  const cap = ROLE_CAP[entry.role];
  if (cap === undefined) problems.push(keyOf(site.file, entry.className) + ': 角色 ' + entry.role + ' 不在 T1/T2/T3');
  else if (site.lines > cap) problems.push(keyOf(site.file, entry.className) + ': ' + entry.role + ' 只允许 ' + cap + ' 行，实测 lines:' + site.lines);
  if (entry.role === 'T3' && !entry.stock) problems.push(keyOf(site.file, entry.className) + ': T3（正文/表单）禁止省略，新出现必须去掉 text-overflow');
  if (entry.role === 'T2' && site.px !== null) problems.push(keyOf(site.file, entry.className) + ': T2 预览容器必须能长（min-height），不得同时 height:' + site.px + 'rpx');
  return problems;
}

/** 登记表体检：角色合法 / 理由够长 / 文件在仓内 / 唯一 / 模板真有承载 / 无死登记。 */
function validateRegistry(registry, files = FILES, sources = null, sites = null) {
  const readSrc = (rel) => (sources ? sources[rel] : readSource(rel));
  const problems = [];
  const seen = new Set();
  for (const entry of registry) {
    const tag = keyOf(entry.file, entry.className);
    if (!ROLE_CAP[entry.role]) problems.push(tag + ': role=' + entry.role + ' 不在 T1/T2/T3');
    if (!entry.why || entry.why.length <= 20) problems.push(tag + ': why 必须是一句可复核的理由（>20 字）');
    if (!files.includes(entry.file)) { problems.push(tag + ': 文件不存在'); continue; }
    if (seen.has(tag)) problems.push(tag + ': 登记重复');
    seen.add(tag);
    // 防空登记：class 必须出现在模板的 class / :class 属性里（静态、对象键、三元分支都算）
    if (!templateClassTokens(templateOf(readSrc(entry.file))).has(entry.className)) {
      problems.push(tag + ': 模板里找不到该 class 的承载（空登记）');
    }
    if (sites) {
      const hits = sites.filter((s) => s.file === entry.file && (s.classes || [s.className]).includes(entry.className));
      if (hits.length === 0) problems.push(tag + ': 该规则已无 text-overflow（死登记，清掉站点须同批删条目）');
    }
  }
  return problems;
}

module.exports = {
  FILES,
  ROLE_CAP,
  TEXT_OVERFLOW_BASELINE,
  T3_STOCK_BASELINE,
  TEXT_OVERFLOW_ROLES,
  scanOverflowSites,
  roleViolations,
  validateRegistry,
  findEntry,
  keyOf,
};
