/**
 * 条件编译白名单守护（#2331）—— `#ifdef` / `#ifndef` / `#endif` **只减不增**
 *
 * 为什么要有它：条件编译是本仓**唯一**的平台分叉入口，却长期零机检——同族的 CSS 硬限制
 * 早有 `docs/agents/uvue-css.md` + `utils/uvueFontCarrierContract.test.js`，而「哪个文件多了
 * 一处平台分叉」只能靠人眼。本套件把这条失效面补上：**新增分叉在 ③ 门就地变红**。
 *
 * ## 口径（判据本体）
 * - 指令行 = 行首可有空白与注释前缀（`//`、`<!--`、CSS 块注释首行、块注释行首 `*`）的
 *   `#ifdef` / `#ifndef` / `#endif`。`/*` 前缀是 #3164 补的：适老化 calc 覆盖层以
 *   CSS 块注释包裹的 `#ifdef MP-WEIXIN` 形式落在 `<style>` 里，原正则认不出，会让「新增分叉」静默漏检。
 *   前缀**可不带**（裸指令在 UTS 里是语法错误，但守护
 *   不负责替编译器判语法，只负责数「分叉点」）。
 * - 扫描面 = 工程内全部 `.uvue` / `.uts`。**排除 `uni_modules/`**（vendor 面，随上游升级变动，
 *   vendor 里有没有分叉不是本仓的策略边界）；`.ci-verify/` `.scratch/` `unpackage/` `node_modules/`
 *   等由 `contractHarness.filesUnder` 的 `SKIP_DIRS` 统一排除。
 * - 棘轮：每文件**允许减少**，**不允许增加**（含「基线外新文件出现指令行」——那等于从 0 增到 N）。
 *
 * ## 基线（2026-11-06 现测 9 文件 / 66 行，与 #2331 票面逐行一致；#2641 显式加白 2 文件 /
 * 6 行 ⇒ 11 文件 / 72 行；#2642 回复面同一口径再加白 2 文件 / 6 行 ⇒ 13 文件 / 78 行；
 * 2026-11-19 微信回复面新增模板分支 4 行 ⇒ 13 文件 / 82 行；#2691 回复浮层拆件把 WYSIWYG 的
 * 4 行分叉从详情页搬到新件 ⇒ 14 文件 / 82 行，总数不变；#2743 验收凭证选择新增 1 文件 / 4 行
 * ⇒ 15 文件 / 86 行；#2756 验收模块整模块下线摘掉 1 文件 / 4 行 ⇒ 14 文件 / 82 行；
 * #2757 个人信息页内联微信头像/昵称新增 1 文件 / 6 行 ⇒ 15 文件 / 88 行；
 * #3164 适老化 calc 覆盖层新增 15 文件 / 30 行 + 2 文件各 +2 行 ⇒ 30 文件 / 122 行；
 * #3165 批 2 同一形态新增 14 文件 / 28 行 + personal-info 6→8 ⇒ 44 文件 / 152 行；
 * #3166 批 3 新增 36 文件 / 72 行 ⇒ 80 文件 / 224 行；#3167 批 4 新增 16 文件 / 32 行
 * + resume-attach 4→6 ⇒ 96 文件 / 258 行；
 * #3238 B1 收口把 note-image-strip / recruiter-tab-bar 补上 calc 覆盖层 ⇒ 新增 2 文件 / 4 行
 * ⇒ 98 文件 / 262 行；#3240 B2 表单/登录/编辑/引导把四件页内组件补上 calc 覆盖层
 * ⇒ 新增 4 文件 / 8 行（含 forum-contribution-form 14→16）⇒ 101 文件 / 270 行；#3239 B2
 * 记录/列表/个人中心把 6 个页内组件补上 calc 覆盖层 ⇒ 新增 6 文件 / 12 行，另把
 * forum-contribution-form 14 → 16（同件两批各补 2 行）⇒ 107 文件 / 282 行；#3243 B4 收口把
 * 28 个页内组件补上 calc 覆盖层 ⇒ 新增 26 文件 / 52 行（forum-markdown-input 与 #3240 同件同值，
 * 只在 #3240 段计一次）+ forum-reply-panel 4→6 ⇒ 133 文件 / 336 行；#3241 B3 给 12 件页内组件
 * 补 calc 覆盖层，其中 resume-progress-card 已由 B2 计入 ⇒ 新增 12 文件 / 24 行 ⇒ 145 文件 / 360 行）
 * #3277 新增 components/ai-chat/ai-chat-diagnosis-answer.uvue（诊断结构化回答卡）的 calc 覆盖层
 * ⇒ 新增 1 文件 / 2 行 ⇒ 146 文件 / 362 行。
 * #3288 岗位关键词搜索条拆件 ⇒ 新增 1 文件 / 2 行 ⇒ 147 文件 / 364 行。
 * #3306 共享按压原语：平台分叉只落在新件 composables/usePressable.uts（微信 hover-class／App 触摸三事件），
 * ⇒ 新增 1 文件 / 4 行 ⇒ 148 文件 / 368 行；两个示范点页面本票只加接线、指令行数不变；
 * #3305 评审修正把 hoverClass 分端收敛到两套绑定共用的 hoverClassOf()（同 1 对指令 + sync 1 对，仍 4 行）。
 * #3309 工具条统一：发帖/编辑所有端同走 ForumMarkdownInput（不再是能力端 WYSIWYG + 弱端例外），
 * 发帖页与表单域的 editor 平台分叉删除：页面 6 → 2（仅留 calc 覆盖层）、表单域 2 → 0 ⇒ 147 文件 / 362 行。
 * 基线是**策略**不是**现值**：降到 0 的文件也留在表里（留在表里才挡得住它再长回来）。
 * 只减不增 ⇒ 删分叉的票可以顺手把对应数字下调，**不要**为了「测试绿」而整体重算基线。
 *
 * ## 分类与判别力
 * - 接线守护（读源码文本），**不构成 ③ 门的行为证据**：分叉里的代码写得对不对，本套件答不了，
 *   由 `landingLoginBehavior` / `useBiometric` 等行为套件与 ①a 发版冒烟兜底（ADR-0043）。
 * - 判别力：判据是纯函数 `violations(sources, base)`，真源用例与注入自检共用同一条函数
 *   ——「加一行必红 / 删一行不必红 / 基线外新文件必红」三条注入自检证明它不是恒真。
 *
 * ## 刻意不做
 * 不判语义（不区分 `APP-ANDROID` 与 `H5`、不判成对关系）、不改业务源码、不动 `jest.config.*`。
 */
const h = require('./contractHarness');

/** 一条指令行（行首空白 + 可选注释前缀 + 指令字面）。逐行 test，不挂 `g`。 */
const DIRECTIVE_RE = /^[ \t]*(?:(?:\/\/|<!--|\/\*|\*)[ \t]*)?#(?:ifdef|ifndef|endif)\b/;

/** 基线：工程内相对路径 → 允许的指令行数（#2331 现测） */
const BASE = {
  'api/request.uts': 6,
  'App.uvue': 4,
  'composables/useBiometric.uts': 12,
  // #3306：微信端 hover-class 常量／App 端动态按压类（各 2 行），是按压原语唯一的分端处。
  'composables/usePressable.uts': 4,
  // #3240：14 → 16（B2 给本件补 calc 覆盖层 +2 行，见文件末尾新增段）。
  'pages/forum/components/forum-contribution-form.uvue': 16,
  // #3164：4 → 6（适老化 calc 覆盖层 +2 行，见文件末尾新增段）。
  // #3309：发帖页不再挂 WYSIWYG，旧的 #ifndef/#endif（6 行含 import 守卫）整条删除；
  // 仅保留样式末尾的 MP-WEIXIN 适老化 calc 覆盖层 2 行（不是输入形态平台分叉）。
  'pages/forum/forum-create.uvue': 2,
  // #2642（回复面，与 #2641 同一口径）：回复浮层与它的 composable 也要在编译期摘掉 WYSIWYG
  // （模板 + import 两处 => 4 行；composable 里 #ifdef/#endif 2 行）。
  'composables/useReplyComposer.uts': 2,
  // 微信端可视区随键盘收缩，不再叠加 keyboardheightchange，因此脚本侧需要平台分流。
  // #2691：WYSIWYG 的编译期摘除随回复浮层搬进新件 ⇒ 本页 8 → 4（棘轮只挡增长，顺手下调）。
  // #3164：4 → 6（适老化 calc 覆盖层 +2 行，见文件末尾新增段）。
  'pages/forum/forum-detail.uvue': 6,
  // #2691：回复浮层从详情页拆出（ADR-0023 ③ 拆而不覆盖），WYSIWYG 的编译期摘除随之搬进新件
  // （模板 2 行 + import 2 行 = 4 行）。分叉总数不变，只是换了承载文件。
  // #3243：4 → 6（适老化 B4 的 calc 覆盖层 +2 行，见文件末尾新增段）。
  'pages/forum/components/forum-reply-panel.uvue': 6,
  'pages/resume/resume-attach.uvue': 6,
  'utils/externalLinkDispatch.uts': 4,
  'utils/secureStorage.uts': 12,
  'utils/system.uts': 6,
  'utils/systemBrowser.uts': 4,
  // #2757：微信 chooseAvatar 按钮与 nickname 键盘只在微信端存在（App/H5 无此 open-type，
  // 运行期 if 躲不开 unresolved reference）⇒ 模板 2 行 + 昵称输入类型 2 行 + 头像点击让位 2 行 = 6 行。
  // #3165：6 → 8（适老化批 2 的 calc 覆盖层 +2 行，见文件末尾新增段）。
  'pages/profile/personal-info.uvue': 8,
  // ---- #3164（适老化批 1）：calc 覆盖层 = 每个文件一对 `/* #ifdef MP-WEIXIN */` / `/* #endif */`。
  // 为什么这些分叉是必要的：calc(rpx + rem) 只有 MP 端支持，App 编译器报
  // "property value ... is not supported for font-size (supported values are: number|pixel)"，
  // 覆盖层整段必须在编译期摘掉、让上面的原 rpx 声明兜底（ADR-0082 §⑤ 已验）。
  // 17 个文件 × 2 行 = 34 行；其中 forum-detail / forum-create 原已有 4 行，变 6 行。
  'components/app-empty-state/app-empty-state.uvue': 2,
  'components/app-more-menu/app-more-menu.uvue': 2,
  'components/app-nav-bar/app-nav-bar.uvue': 2,
  'components/forum-wysiwyg-image-area.uvue': 2,
  'components/forum-wysiwyg-input.uvue': 2,
  'components/forum-wysiwyg-toolbar.uvue': 2,
  'components/login-agreement/login-agreement.uvue': 2,
  'components/markdown/markdown-blocks.uvue': 2,
  'pages/dashboard/dashboard.uvue': 2,
  'pages/forgot-password/forgot-password.uvue': 2,
  'pages/forum/forum.uvue': 2,
  'pages/login/login.uvue': 2,
  'pages/mall/mall.uvue': 2,
  'pages/profile/help-center.uvue': 2,
  'pages/profile/notebook.uvue': 2,
  // ---- #3165（适老化批 2）：同一形态的 calc 覆盖层 —— 13 页 + 2 个跨页共享件，
  // 每个文件一对 `/* #ifdef MP-WEIXIN */` / `/* #endif */`（14 文件 × 2 行；personal-info 见上）。
  // 为什么必要同 #3164：calc(rpx + rem) 只有 MP 端支持，App 编译器对 font-size 只认 number|pixel，
  // 覆盖层必须整段在编译期摘掉、让上面的原 rpx 声明兜底（ADR-0082 §⑤）。
  'components/app-chip/app-chip.uvue': 2,
  'components/app-level-badge/app-level-badge.uvue': 2,
  'pages/courses/course-detail.uvue': 2,
  'pages/index/index.uvue': 2,
  'pages/jobs/job-detail.uvue': 2,
  'pages/notifications/notifications.uvue': 2,
  'pages/practice/practice-do.uvue': 2,
  'pages/practice/practice.uvue': 2,
  'pages/profile/profile.uvue': 2,
  'pages/profile/wrong-questions.uvue': 2,
  'pages/recruiter/resumes.uvue': 2,
  'pages/register/register.uvue': 2,
  'pages/resume/resume-edit.uvue': 2,
  'pages/search/search.uvue': 2,
  // ---- #3166（适老化批 3）：同一形态的 calc 覆盖层 —— 23 页 + 13 个跨页共享件（ai-assistant 单列），
  // 每个文件一对 `/* #ifdef MP-WEIXIN */` / `/* #endif */`（36 文件 × 2 行）。
  // 必要性同 #3164 / #3165：calc(rpx + rem) 只有 MP 端支持，覆盖层整段编译期摘掉、App 端由原 rpx 兜底。
  'components/ai-chat/ai-chat-badges.uvue': 2,
  'components/ai-chat/ai-chat-bubble.uvue': 2,
  // #3277：诊断结构化回答卡的 calc 覆盖层（形态同 #3166 批 3）。
  'components/ai-chat/ai-chat-diagnosis-answer.uvue': 2,
  'components/ai-chat/ai-chat-custom-form.uvue': 2,
  'components/ai-chat/ai-chat-diagnosis-guide.uvue': 2,
  'components/ai-chat/ai-chat-drawer-left.uvue': 2,
  'components/ai-chat/ai-chat-image-tray.uvue': 2,
  'components/ai-chat/ai-chat-input.uvue': 2,
  'components/ai-chat/ai-chat-model-picker.uvue': 2,
  'components/ai-chat/ai-chat-pro-sheet.uvue': 2,
  'components/ai-chat/ai-chat-sources.uvue': 2,
  'components/app-tabs/app-tabs.uvue': 2,
  'components/cert-selector/cert-selector.uvue': 2,
  'components/docx/docx-blocks.uvue': 2,
  'pages/ai-assistant/ai-assistant.uvue': 2,
  'pages/ai-assistant/ai-settings.uvue': 2,
  'pages/ai-assistant/custom-models.uvue': 2,
  'pages/courses/chapter-view.uvue': 2,
  'pages/courses/courses.uvue': 2,
  'pages/exam/mock-exam.uvue': 2,
  'pages/featured/featured-detail.uvue': 2,
  'pages/featured/featured-list.uvue': 2,
  'pages/forum/check-in.uvue': 2,
  'pages/guide/choose-cert.uvue': 2,
  'pages/jobs/job-list.uvue': 2,
  'pages/points/points-detail.uvue': 2,
  'pages/points/task-center.uvue': 2,
  'pages/practice/practice-report.uvue': 2,
  'pages/profile/favorites.uvue': 2,
  'pages/profile/personal-activity.uvue': 2,
  'pages/recruiter/contacts.uvue': 2,
  'pages/recruiter/home.uvue': 2,
  'pages/recruiter/jobs.uvue': 2,
  'pages/recruiter/me.uvue': 2,
  'pages/recruiter/resume-detail.uvue': 2,
  'pages/resources/my-purchases.uvue': 2,
  'pages/resume/resume.uvue': 2,
  // ---- #3167（适老化批 4）：同一形态的 calc 覆盖层 —— 16 页 + 1 个跨页共享件 app-button，
  // 每个文件一对 `/* #ifdef MP-WEIXIN */` / `/* #endif */`（16 文件 × 2 行；resume-attach 见上 4→6）。
  // 必要性同 #3164 / #3165 / #3166：calc(rpx + rem) 只有 MP 端支持，覆盖层整段编译期摘掉、App 端由原 rpx 兜底。
  'components/app-button/app-button.uvue': 2,
  'pages/exam-info/exam-info.uvue': 2,
  'pages/exam/mock-exam-result.uvue': 2,
  'pages/points/points-exchange-records.uvue': 2,
  'pages/points/points-goods-detail.uvue': 2,
  'pages/points/points-rules.uvue': 2,
  'pages/practice/real-exam-papers.uvue': 2,
  'pages/profile/mock-exam-records.uvue': 2,
  'pages/profile/practice-records.uvue': 2,
  'pages/profile/records.uvue': 2,
  'pages/profile/settings.uvue': 2,
  'pages/recruiter/applications.uvue': 2,
  'pages/recruiter/job-edit.uvue': 2,
  'pages/recruiter/login.uvue': 2,
  'pages/resources/materials.uvue': 2,
  'pages/resources/my-uploads.uvue': 2,
  // ---- #3238（B1 收口）：两件页内组件补 calc 覆盖层 —— 2 文件 × 2 行。
  // 必要性同前四批：calc() 只有 MP 端支持，覆盖层整段编译期摘掉、App 端由原 rpx 兜底。
  'pages/profile/components/note-image-strip.uvue': 2,
  'pages/recruiter/components/recruiter-tab-bar.uvue': 2,
  // ---- #3240（B2 表单/登录/编辑/引导）：四件页内组件补 calc 覆盖层 —— 3 新文件 × 2 行
  // + forum-contribution-form 已有 14 行故就地 14 → 16（见上）。必要性同前五批：calc() 只有
  // MP 端支持，覆盖层整段编译期摘掉、App 端由原 rpx 兜底。
  'pages/forum/components/forum-markdown-input.uvue': 2,
  'pages/profile/components/info-dialog.uvue': 2,
  'pages/resume/components/resume-progress-card.uvue': 2,
  // ---- #3239（B2 记录/列表/个人中心）：6 件页内组件补 calc 覆盖层 —— 6 文件 × 2 行。
  // 必要性同前五批：calc() 只有 MP 端支持，覆盖层整段编译期摘掉、App 端由原 rpx 兜底。
  'pages/profile/components/activity-tab-bar.uvue': 2,
  'pages/profile/components/activity-topic-card.uvue': 2,
  'pages/profile/components/activity-user-card.uvue': 2,
  'pages/profile/components/wrong-filter-bar.uvue': 2,
  'pages/profile/components/wrong-question-card.uvue': 2,
  'pages/profile/components/wrong-stats-card.uvue': 2,
  // ---- #3243（B4 收口）：其余 26 件页内组件补 calc 覆盖层 —— 26 文件 × 2 行（论坛回复浮层已在上方 4→6，
  // 论坛 Markdown 输入件已在 #3240 段）。必要性同前五批：calc() 只有 MP 端支持，覆盖层整段编译期摘掉、
  // App 端由原 rpx 兜底。
  'pages/courses/components/chapter-file-list.uvue': 2,
  'pages/courses/components/chapter-nav.uvue': 2,
  'pages/forum/components/forum-checkin-card.uvue': 2,
  'pages/forum/components/forum-experience-sort-bar.uvue': 2,
  'pages/forum/components/forum-featured-filter.uvue': 2,
  'pages/forum/components/forum-mention-list.uvue': 2,
  'pages/forum/components/forum-qa-header.uvue': 2,
  'pages/forum/components/forum-reply-list.uvue': 2,
  'pages/forum/components/forum-report-dialog.uvue': 2,
  'pages/forum/components/forum-resource-panel.uvue': 2,
  'pages/forum/components/forum-square-sort-bar.uvue': 2,
  'pages/forum/components/forum-tab-bar.uvue': 2,
  'pages/forum/components/forum-topic-actions.uvue': 2,
  'pages/forum/components/forum-topic-body.uvue': 2,
  'pages/forum/components/forum-topic-card.uvue': 2,
  'pages/forum/components/forum-topic-header.uvue': 2,
  // #3288：岗位关键词搜索条从列表页抽出，随带的 MP calc 覆盖层 1 文件 × 2 行。
  'pages/jobs/components/job-search-bar.uvue': 2,
  'pages/jobs/components/notice-panel.uvue': 2,
  'pages/mall/components/mall-balance-card.uvue': 2,
  'pages/mall/components/mall-category-sidebar.uvue': 2,
  'pages/mall/components/mall-course-card.uvue': 2,
  'pages/mall/components/mall-float-actions.uvue': 2,
  'pages/mall/components/mall-hot-section.uvue': 2,
  'pages/mall/components/mall-range-filter.uvue': 2,
  'pages/mall/components/mall-shop-card.uvue': 2,
  'pages/profile/components/profile-user-row.uvue': 2,
  'pages/recruiter/components/recruiter-filter-drawer.uvue': 2,
  // ---- #3241（B3 中密度缺口）：12 件页内组件补 calc 覆盖层 —— 12 文件 × 2 行。
  // resume-progress-card 已由 B2 就地补齐（同一形态、同一组站点），此处不重复计。
  // 必要性同前五批：calc() 只有 MP 端支持，覆盖层整段编译期摘掉、App 端由原 rpx 兜底。
  'pages/profile/components/feedback-dialog.uvue': 2,
  'pages/dashboard/components/dashboard-menu-grid.uvue': 2,
  'pages/dashboard/components/dashboard-continue-card.uvue': 2,
  'pages/dashboard/components/dashboard-news-section.uvue': 2,
  'pages/dashboard/components/dashboard-course-section.uvue': 2,
  'pages/exam/components/exam-result-summary.uvue': 2,
  'pages/exam/components/exam-result-detail-list.uvue': 2,
  'pages/exam/components/exam-question-card.uvue': 2,
  'pages/exam/components/exam-action-bar.uvue': 2,
  'pages/practice/components/practice-stats-bar.uvue': 2,
  'pages/practice/components/practice-feature-grid.uvue': 2,
  'pages/practice/components/practice-module-list.uvue': 2
};

/** vendor 面：不属本仓策略边界（见文件头口径） */
const VENDOR_DIR = 'uni_modules/';

/** 单文件里的指令行号（1 起） */
function directiveLines(text) {
  const at = [];
  text.split('\n').forEach((line, i) => {
    if (DIRECTIVE_RE.test(line)) at.push(i + 1);
  });
  return at;
}

const countOf = (text) => directiveLines(text).length;

/**
 * 违规面：`{ path, base, actual, extra, at }`。
 * `at` 给出指令行号——报红时人要知道**在哪一行**加的那条，光有数字还得自己数。
 */
function violations(sources, base = BASE) {
  const has = (k) => Object.prototype.hasOwnProperty.call(base, k);
  const out = [];
  for (const { path, text } of sources) {
    const actual = countOf(text);
    const allowed = has(path) ? base[path] : 0;
    if (actual > allowed) {
      out.push({ path, base: allowed, actual, extra: actual - allowed, at: directiveLines(text) });
    }
  }
  return out.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

/** 工程内参与比对的源文件（排序稳定） */
function sources() {
  return h
    .filesUnder('.', /\.(uvue|uts)$/, true)
    .filter((rel) => !rel.startsWith(VENDOR_DIR))
    .map((rel) => ({ path: rel, text: h.read(rel) }));
}

describe('条件编译白名单：#ifdef / #ifndef / #endif 只减不增（#2331）', () => {
  it('基线文件都在磁盘上（改名不得让棘轮静默变松）', () => {
    const missing = Object.keys(BASE).filter((rel) => !h.exists(rel));
    expect(missing).toEqual([]);
  });

  it('工程内没有越界文件（新文件出现分叉 = 从 0 增到 N，必须红）', () => {
    expect(violations(sources())).toEqual([]);
  });

  it('基线与现值同量级（362 行基线不许悄悄翻倍）', () => {
    const base = Object.values(BASE).reduce((a, b) => a + b, 0);
    expect(base).toBe(362);
  });
});

describe('判据判别力（注入自检：改坏必红 / 真源必不红）', () => {
  const clean = [{ path: 'pages/x/x.uvue', text: '<template>\n  <view class="a" />\n</template>\n' }];

  it('真源无分叉 ⇒ 不违规', () => {
    expect(violations(clean, {})).toEqual([]);
  });

  it('加一行 `// #ifdef H5` ⇒ 红，且报出文件 / 多几行 / 基线', () => {
    const injected = [{ path: 'pages/x/x.uvue', text: clean[0].text + '// #ifdef H5\n' }];
    const got = violations(injected, {});
    expect(got).toHaveLength(1);
    expect(got[0]).toMatchObject({ path: 'pages/x/x.uvue', base: 0, actual: 1, extra: 1, at: [4] });
  });

  it('基线内减少 ⇒ 绿（棘轮只挡增长）', () => {
    const shrunk = [{ path: 'api/request.uts', text: '#ifdef APP-ANDROID\n#endif\n' }];
    expect(violations(shrunk, { 'api/request.uts': 6 })).toEqual([]);
  });

  it('超出基线 1 行 ⇒ 报出该行号（人要知道加在哪）', () => {
    const over = [{ path: 'api/request.uts', text: '// #ifdef APP-ANDROID\n// #endif\n' }];
    expect(violations(over, { 'api/request.uts': 1 })).toEqual([
      { path: 'api/request.uts', base: 1, actual: 2, extra: 1, at: [1, 2] }
    ]);
  });

  it('CSS 块注释前缀 `/* #ifdef MP-WEIXIN */` 也认（#3164 的 calc 覆盖层形态）', () => {
    expect(countOf('/* #ifdef MP-WEIXIN */\n/* #endif */\n')).toBe(2);
    // 判别力：同样两行若被误认成 0，本批 34 行新分叉会整体漏检
    expect(countOf('    /* #ifndef APP-ANDROID */')).toBe(1);
  });

  it('后缀式 / 行内提及不算指令行（防误杀注释与文档）', () => {
    const t = 'const s = "#ifdef APP-ANDROID"; // 见 #ifdef\n';
    expect(countOf(t)).toBe(0);
  });
});
