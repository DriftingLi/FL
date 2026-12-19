/**
 * forum 手术契约测试（T04，refs #642 / refactor epic #638）
 *
 * 钉住手术的三类契约（下面 1)–3)；4) 5) 两条不是本文件的锁，是「执法点在别处」的口径登记。
 * .uvue/.uts 不可被 jest import，走源码契约缝，先例 mallPilotContract）：
 * 1) 组件接线：forum.uvue / forum-detail.uvue 以显式 import 使用模块私有组件（Q17 安置规则）
 * 2) composable 下沉：列表/资源两域 + 详情/回复/举报三域状态离开壳层
 *    （招聘域已随 #705 退场部分整体删除，退场回归见「招聘 tab 退场契约」）
 * 3) 行为保持：手术不改像素与跳转语义——上传格子仍跳 forum-create（缺陷已登记 #662）、
 *    问答变体仍由 currentTab 驱动、
 *    回复栏**草稿仍由页面/composable 持有**，与输入区组件之间走**显式 prop + emit** 而非跨组件
 *    `v-model`（uvue 跨组件 v-model 属编译风险区；#1240 P3 把输入区形态收进共享组件后这条不变）
 * 4) 600 软预算 / 目录 ≤2 层：**已由声明面执法**（`utils/modules.js` +
 *    `utils/modulesDeclarationContract.test.js` 的 A3/A5/A10），本文件不再各写一遍（ADR-0023 票 C #1219）
 * 5) 页面与域 api 机械坑位（catch : any / .detail 直取）：本文件不再写这类锁——#654 起豁免面已删，
 *    执法点只有全工程守护 `utils/utsAndroidCompile.test.js` 规则 H/I 一处
 */
/**
 * #2332：本文件**全部条目都是接线守护**（`docs/agents/guards.md` 两分法里的第二类 —— 守接线没被拆）。
 *
 * 判据是对每条断言问两问（2026-11-07 用户裁定为 A 口径）：
 *   ① 破坏行为时它会红吗 —— 源码文本锁**不一定红**，这是接线守护的已知边界，不是缺陷；
 *   ② 等价改写时它会红吗 —— 会红（锁写法）本是接线守护的本分；判据② **只施加于自称「验证行为」的断言**。
 * 于是处置只有两条路：接线锁**保留并显式标注**（不构成 ③ 门证据）；
 * 自称行为的条目**改标题、不再自称行为**，真行为判据移到行为腿（如 `utils/forumReplyLikeBehavior.test.js`）
 * 或 ①a 发版冒烟。**别把本文件的绿当成行为被验证过。**
 *
 * 逐条分类登记在 `utils/forumContractAudit.js`（desc / title / kind / verdict / 落点），
 * 由本文件末组「断言分类登记」守护 1:1 覆盖 —— 新增 `it` 不登记就红。
 * 人读版处置表：`node scripts/gen-2332-assertion-audit.mjs` 渲染到 `docs/2332-断言处置表.md`。
 */
/** harness：读取层归一 + 模块归属面（ADR-0023 票 C 起，本文件不再自建 ROOT / read / walker） */
const h = require('./contractHarness');
const ROOT = h.ROOT;
const read = h.read;

/**
 * DTO 构造层（#1218 / ADR-0023 票 B 拆出）：`build*` / `extract*` 九个函数住在 `api/forumDto.uts`。
 * **字段级断言一律读这个文件**（响应 shape 的构造在那边）；`api/forum.uts` 只剩请求形态
 * （路由 / 参数 / 出口选择），所以「参数透传」「出口家族」那类断言仍读 forum.uts。
 */
const readForumDto = () => read('api/forumDto.uts');

const LIST_COMPONENTS = [
  'forum-tab-bar',
  'forum-square-sort-bar',
  'forum-qa-header',
  'forum-experience-sort-bar',
  'forum-featured-filter',
  'forum-checkin-card',
  'forum-topic-card',
  'forum-resource-panel',
];

const DETAIL_COMPONENTS = [
  'forum-topic-header',
  'forum-topic-body',
  'forum-reply-list',
  'forum-report-dialog',
];

describe('列表页组件接线契约（Q17 安置：pages/forum/components/ 显式 import）', () => {
  const page = read('pages/forum/forum.uvue');

  it.each(LIST_COMPONENTS)('组件文件存在于 pages/forum/components/%s.uvue', (name) => {
    expect(h.exists(`pages/forum/components/${name}.uvue`)).toBe(true);
  });

  it.each(LIST_COMPONENTS)('forum.uvue 显式 import 组件 %s', (name) => {
    expect(page).toContain(`./components/${name}.uvue`);
  });

  it('主页面模板实际使用全部组件标签（非只 import 不用）', () => {
    for (const c of ['ForumTabBar', 'ForumSquareSortBar', 'ForumQaHeader', 'ForumExperienceSortBar', 'ForumFeaturedFilter', 'ForumCheckinCard', 'ForumTopicCard', 'ForumResourcePanel']) {
      expect(page).toMatch(new RegExp(`<${c}[\\s/>]`));
    }
  });
});

describe('详情页组件接线契约', () => {
  const page = read('pages/forum/forum-detail.uvue');

  it.each(DETAIL_COMPONENTS)('组件文件存在于 pages/forum/components/%s.uvue', (name) => {
    expect(h.exists(`pages/forum/components/${name}.uvue`)).toBe(true);
  });

  it.each(DETAIL_COMPONENTS)('forum-detail.uvue 显式 import 组件 %s', (name) => {
    expect(page).toContain(`./components/${name}.uvue`);
  });

  it('详情页模板实际使用全部组件标签', () => {
    for (const c of ['ForumTopicHeader', 'ForumTopicBody', 'ForumReplyList', 'ForumReportDialog']) {
      expect(page).toMatch(new RegExp(`<${c}[\\s/>]`));
    }
  });
});

describe('composable 下沉契约（列表两域 + 详情三域状态离开壳层）', () => {
  const page = read('pages/forum/forum.uvue');
  const feed = read('composables/useTopicFeed.uts');
  const resource = read('composables/useResourcePoints.uts');
  const detailPage = read('pages/forum/forum-detail.uvue');
  const detail = read('composables/useTopicDetail.uts');
  const composer = read('composables/useReplyComposer.uts');
  const report = read('composables/useReport.uts');

  it('列表页两个 composable 存在且以显式 UseXxxResult 返回（error18 先例）', () => {
    expect(feed).toContain('export function useTopicFeed');
    expect(feed).toContain('} as UseTopicFeedResult');
    expect(resource).toContain('export function useResourcePoints');
    expect(resource).toContain('} as UseResourcePointsResult');
  });

  it('列表页壳层仅接线 useTopicFeed；资源 composable 由 panel 组件自持消费（数据所有权单一）', () => {
    expect(page).toContain("import { useTopicFeed } from '../../composables/useTopicFeed'");
    expect(page).not.toContain('useRecruitFeed');
    expect(page).not.toContain('useResourcePoints');
    expect(read('pages/forum/components/forum-resource-panel.uvue')).toContain("from '../../../composables/useResourcePoints'");
  });

  it('列表页壳层 script 不持有招聘 mock 与金币公式（下沉验证）', () => {
    expect(page).not.toContain('mockJobs');
    expect(page).not.toContain('total_study_duration');
    expect(resource).toContain('total_study_duration');
  });

  it('详情页三个 composable 存在且以显式 UseXxxResult 返回', () => {
    expect(detail).toContain('export function useTopicDetail');
    expect(detail).toContain('} as UseTopicDetailResult');
    expect(composer).toContain('export function useReplyComposer');
    expect(composer).toContain('} as UseReplyComposerResult');
    expect(report).toContain('export function useReport');
    expect(report).toContain('} as UseReportResult');
  });

  it('详情页壳层接线三 composable；回复点赞直读后端权威字段（本地态已删，不再本地优先）', () => {
    expect(detailPage).toContain("import { useTopicDetail } from '../../composables/useTopicDetail'");
    expect(detailPage).toContain("import { useReplyComposer } from '../../composables/useReplyComposer'");
    expect(detailPage).toContain("import { useReport } from '../../composables/useReport'");
    // 后端 GET /forum/topics/{id} 已下发 replies[].liked_by_me（api/forumDto.uts:153 映射进 liked）
    expect(detail).toContain('if (reply.liked == true) return true');
    expect(detail).toContain('if (reply.likes_count > 0) return reply.likes_count');
    expect(detail).not.toContain("'forum_reply_like_'");
    expect(detail).not.toContain('setStorageJSON');
    expect(detailPage).not.toContain('replyLikeState');
  });

  it('composer 提交经 onPosted 回调上抛列表侧变更（禁 defineExpose 反向桥接）', () => {
    expect(composer).toContain('onPosted(reply)');
    expect(detail).toContain('function afterReplyPosted');
    expect(detailPage).toContain('afterReplyPosted(reply)');
  });

  it('举报原因 reason 归弹窗组件自持（打开即重挂载清空），提交经 submit 事件参数上抛', () => {
    const dialog = read('pages/forum/components/forum-report-dialog.uvue');
    expect(dialog).toContain("const reason = ref<string>('')");
    expect(dialog).toContain('v-model="reason"');
    expect(detailPage).not.toContain('reportReason');
    expect(report).toContain('onSubmitReport(reason : string)');
  });

  it('列表查询语义逐字保留：广场 general/discussion，问答 all/question', () => {
    expect(feed).toContain("let scope = 'general'");
    expect(feed).toContain("let category = 'discussion'");
    expect(feed).toMatch(/currentTab\.value === 'hot'[\s\S]*?category = 'question'/);
  });

  it('展示纯函数集中在 utils/forumDisplay.uts 与 forumDetailDisplay.uts，组件经 computed/局部函数包装（守护规则 S：模板禁直调 import 函数）', () => {
    const display = read('utils/forumDisplay.uts');
    for (const fn of ['resolveFileUrl', 'getContentPreview', 'getFirstImages', 'getAuthorInitial', 'getAvatarColor']) {
      expect(display).toContain(`export function ${fn}`);
    }
    const detailDisplay = read('utils/forumDetailDisplay.uts');
    expect(detailDisplay).toContain('export type ForumReplyDisplay');
    expect(detailDisplay).toContain('export function previewImages');
    const card = read('pages/forum/components/forum-topic-card.uvue');
    expect(card).toContain("from '../../../utils/forumDisplay'");
    expect(card).toContain('computed<string>(');
  });
});

/**
 * #1273 的**接线**面（行为承重不在这里：`utils/forumBodyBehavior.test.js` 的 ④⑤ 组真执行投影与摘要）。
 * 本组只防一件坏事：格式轴在**摘要这一条路径**上被拆掉接线 —— 那会让论坛首页 / 「我的帖子」
 * 回到「卡片直出 `**故障码**` 源串」，而详情页仍然是对的（同一份数据两种读法，正是本族的畸形形态）。
 */
describe('列表摘要接格式轴（#1273：预览与正文同源，摘要不留第二实现）', () => {
  const card = read('pages/forum/components/forum-topic-card.uvue');
  const plaza = read('pages/forum/forum.uvue');
  const display = read('utils/forumDisplay.uts');

  it('卡片走扁平 `contentFormat` prop 转发到唯一实现，不自持截断（#687：可选对象 prop 成员直读 = error18）', () => {
    expect(card).toContain('contentFormat? : string');
    expect(card).toContain("contentFormat: ''"); // 缺省空串 ⇒ 没接格式的老调用点逐字不变
    expect(card).toContain('getContentPreview(props.content, props.contentFormat)');
    expect(card).not.toContain('substring(0, 80)');
  });

  it('广场壳层把该帖的 `content_format` 扁平下发（不下发 = 论坛首页仍直出源串）', () => {
    expect(plaza).toContain(':content-format="item.content_format"');
  });

  // 「我的帖子」（pages/forum/my-forum.uvue）的薄包装断言已随 #1610 删页摘除：
  // 该页是孤儿页（被 personal-activity 四主 tab 覆盖），其编辑入口随页迁入
  // personal-activity 帖子 tab（activity-topic-card editable/edit）。

  it('摘要层不自己解析、不自己判档 —— 只经 `utils/forumBody` 那一条格式轴口（投影与渲染同源）', () => {
    expect(display).toContain("import { forumContentPlainText, FORMAT_TEXT } from './forumBody'");
    expect(display).toContain('export function getContentPreview(content : string, format : string = FORMAT_TEXT)');
    expect(display).toContain('forumContentPlainText(content, format)');
    expect(display).not.toContain('parseMarkdown'); // 自己解析 = 第二份解析口径（根 ADR-0044 否决）
    expect(display).not.toContain('SUBSET_');      // 自持档位 = 绕过「按端分档」
  });
});

describe('备考经验 tab 接线契约（#706：第四 tab 进场，复用 TopicCard + experience 类别）', () => {
  const page = read('pages/forum/forum.uvue');
  const feed = read('composables/useTopicFeed.uts');
  const tabBar = read('pages/forum/components/forum-tab-bar.uvue');
  const expBar = read('pages/forum/components/forum-experience-sort-bar.uvue');
  const createPage = read('pages/forum/forum-create.uvue');
  // #2641：发帖页表单域整域搬进 composable（页面壳层零自持状态），类别行判据随之落在这里
  const createForm = read('pages/forum/composables/useForumCreateForm.uts');

  it('tab-bar 有备考经验 tab，点击 onSwitch(experience)', () => {
    expect(tabBar).toContain('备考经验');
    expect(tabBar).toMatch(/@click="onSwitch\('experience'\)"/);
  });

  it('列表查询语义（ADR-0040 / N2 #2549）：备考经验 scope=all + experience=true（判据是管理端认定，不是 category），最多赞→hot、最新→created（#727 排序档）、默认→latest', () => {
    expect(feed).toMatch(/currentTab\.value === 'experience'[\s\S]*?experience = 'true'/);
    // 反向锁：经验不是学员自述的意图，不得退化成 category='experience'（存量行已降级，发它必然空）
    expect(feed).not.toMatch(/category = 'experience'/);
    expect(feed).toMatch(/expSort\.value == 'hot' \? 'hot' : \(expSort\.value == 'latest' \? 'created' : 'latest'\)/);
  });

  it('expSort 状态与 onExpSortChange 沉在 useTopicFeed（数据所有权单一，壳层只接线）', () => {
    expect(feed).toContain("const expSort = ref<string>('default')");
    expect(feed).toContain('function onExpSortChange(val : string)');
    expect(feed).toContain('expSort: expSort,');
    expect(feed).toContain('onExpSortChange: (val : string) => onExpSortChange(val),');
  });

  it('壳层接线排序条：仅备考经验 tab 显示，帖子流复用广场 TopicCard（variant 表达式不变）', () => {
    expect(page).toContain("<ForumExperienceSortBar v-if=\"currentTab === 'experience'\" :featured=\"featuredFilter\" :exp-sort=\"expSort\" @featured-change=\"onFeaturedChange\" @sort-change=\"onExpSortChange\" />");
    expect(page).toMatch(/currentTab == 'square' \|\| currentTab == 'hot' \|\| currentTab == 'experience'/);
    expect(page).toMatch(/:variant="currentTab === 'hot' \? 'qa' : 'square'"/);
  });

  it('排序条组件为默认/最多赞/最新三 chip（原型 forum-6screens 备考经验屏）', () => {
    for (const label of ['默认', '最多赞', '最新']) {
      expect(expBar).toContain(label);
    }
    expect(expBar).toContain("emit('sortChange', val)");
  });

  it('发帖入口（ADR-0040）：经验 tab 退为只读策展流，发布口不再产出 experience，分类行无「备考经验」', () => {
    // 经验 tab 是只读策展流：列表查询走认定 is_experience=true（见上一条），
    // 发帖入口只能落 discussion/question —— 传 experience 后端直接 400
    expect(page).not.toMatch(/scope = 'experience'/);
    expect(createForm).not.toMatch(/value: 'experience'/);
    expect(createForm).toContain("{ label: '广场', value: 'discussion' }");
    expect(createForm).toContain("{ label: '知识问答', value: 'question' }");
    // G-08：写侧只留两值；资源是 URL scope 进来的投稿模式，不再占类别位
    expect(createForm).not.toContain("{ label: '资源', value: 'resource' }");
  });

  it('经验 tab 无发布入口（只读策展流）：仅发帖 pill 与空态按钮按 currentTab 隐藏，搜索框全 tab 保留', () => {
    // 发布入口都点进 onCreate，经验 tab 下必须不渲染——
    // 学员不能自称考经，让按钮留着只会把用户送进一个必然落到 discussion 的表单。
    // #1846：发帖 pill 自页头右槽下沉进搜索栏右端。
    // #2445：@click 改挂 88rpx 命中盒 .create-pill-hit（视觉胶囊仍 56rpx）。
    // #3283 评审 M1：搜索是跨全部 Tab 的（#3284 原地搜帖），v-if 只压 pill，
    // 不许把搜索栏本体一起藏掉 —— 经验 tab 没有搜索入口，与「跨全部 Tab」直接矛盾。
    expect(page).toMatch(/<view class="res-search-bar">/);
    expect(page).not.toMatch(/v-if="currentTab !== 'experience'" class="res-search-bar"/);
    expect(page).toMatch(/v-if="currentTab !== 'experience'" class="create-pill-hit"[\s\S]{0,120}?@click="onCreate"/);
    // 空态按钮同期（先前的批次已加）
    expect(page).toMatch(/v-if="currentTab !== 'experience'" class="empty-btn"/);
    // 悬浮按钮本就只在广场显示
    expect(page).toMatch(/v-if="currentTab === 'square'" class="fab-btn"/);
  });
});

describe('精选筛选契约（#742 批次三：三 Tab 通用精选筛选 + 列表精选标识，接口契约勿改名）', () => {
  const src = read('api/forum.uts');
  const feed = read('composables/useTopicFeed.uts');
  const page = read('pages/forum/forum.uvue');
  const card = read('pages/forum/components/forum-topic-card.uvue');
  const bar = read('pages/forum/components/forum-featured-filter.uvue');
  const types = read('types/forum.uts');

  it('api：featured 参数按后端契约透传（featured=true|false，空串不传=不过滤；参数名勿改）', () => {
    expect(src).toMatch(/featured : string = ''/);
    expect(src).toMatch(/if \(featured\.length > 0\)/);
    expect(src).toContain("params['featured'] = featured");
  });

  it('api：buildTopic 回显后端 DTO 字段 is_featured（勿改名）', () => {
    expect(readForumDto()).toContain("is_featured: toBool(obj['is_featured'])");
  });

  it('types：ForumTopic 携带 is_featured', () => {
    expect(types).toMatch(/is_featured : boolean/);
  });

  it('feed：featuredFilter 态与 onFeaturedChange 沉在 useTopicFeed（数据所有权单一），加载时透传', () => {
    expect(feed).toContain("const featuredFilter = ref<string>('')");
    expect(feed).toContain('function onFeaturedChange(val : string)');
    expect(feed).toContain('featuredFilter: featuredFilter,');
    expect(feed).toContain('onFeaturedChange: (val : string) => onFeaturedChange(val),');
    // #1733：装载协议改由 `usePagedList` 持页，页码经 `fetchPage(page)` 形参进来（不再是 `page.value`）；
    // #3284：十个实参的顺序即 api 契约，逐字锚住（featured 在第 8 位、keyword 在第 10 位）
    expect(feed).toContain('getForumTopicsApi(page, pageSize, scope, sort, order, category, statusParam, featuredFilter.value, experience, \'\')');
  });

  it('壳层接线：三 Tab 显示精选筛选条（资源 Tab 不显示）；切 Tab 精选筛选回全部帖（跨 Tab 不延续，对齐 Web）', () => {
    expect(page).toContain("<ForumFeaturedFilter v-if=\"currentTab === 'square' || currentTab === 'hot'\" :featured=\"featuredFilter\" @featured-change=\"onFeaturedChange\" />");
    expect(page).toMatch(/featuredFilter\.value = ''/);
  });

  it('筛选条组件：全部帖 / ★ 精选 双 chip（选项与 Web 一致），点击 emit featuredChange', () => {
    expect(bar).toContain('全部帖');
    expect(bar).toContain('/static/icons/forum/star-featured.png');
    expect(bar).toContain('精选');
    expect(bar).not.toContain('★');
    expect(bar).toContain("emit('featuredChange', val)");
  });

  it('列表标识：卡片 is_featured 由壳层扁平下发（R2 默认 false 零 diff），精选徽章文案与 Web 一致', () => {
    expect(page).toContain(':is-featured="item.is_featured"');
    expect(card).toContain('v-if="isFeatured"');
    expect(card).toContain('/static/icons/forum/star-featured.png');
    expect(card).toContain('精选');
    expect(card).not.toContain('★');
  });
});

describe('备考经验认定契约（ADR-0040：is_experience 是管理端认定，不是 category）', () => {
  const src = read('api/forum.uts');
  const feed = read('composables/useTopicFeed.uts');
  const page = read('pages/forum/forum.uvue');
  const types = read('types/forum.uts');
  const card = read('pages/forum/components/forum-topic-card.uvue');

  it('api：experience 参数按 N2 #2549 形状透传（experience=true，空串不传=不过滤）', () => {
    expect(src).toMatch(/experience : string = ''/);
    expect(src).toMatch(/if \(experience\.length > 0\)/);
    expect(src).toContain("params['experience'] = experience");
  });

  it('api：category 注释不再写「取值含 experience」的旧口径（意图只有两值）', () => {
    expect(src).not.toMatch(/discussion\|question\|experience/);
  });

  it('types：ForumTopic 携带 is_experience（#836 收尾）', () => {
    expect(types).toMatch(/is_experience : boolean/);
  });

  it('api：buildTopic 映射后端 is_experience 字段（#836 收尾）', () => {
    expect(readForumDto()).toContain("is_experience: toBool(obj['is_experience'])");
  });

  it('列表项扁平下发 is_experience（#836 收尾）', () => {
    expect(page).toContain(':is-experience="item.is_experience"');
  });

  it('卡片组件携带 isExperience prop 并渲染「备考经验」徽章（对齐 Web）', () => {
    expect(card).toMatch(/isExperience\? : boolean/);
    expect(card).toContain('v-if="isExperience"');
    expect(card).toContain('备考经验');
  });

  it('feed：经验分支清空 category、置 experience=true（不把经验认定当 category 别名）', () => {
    expect(feed).toMatch(/currentTab\.value === 'experience'[\s\S]*?category = ''[\s\S]*?experience = 'true'/);
    expect(feed).not.toMatch(/discussion\|question\|experience/);
  });

  it('经验 tab 空态不引导发布（只读策展流，对齐 Web）', () => {
    expect(page).toContain('还没有备考经验帖');
    expect(page).toContain("v-if=\"currentTab !== 'experience'\" class=\"empty-btn\"");
  });
});

describe('招聘 tab 退场契约（#705 退场部分先行；简历入口重挂留 #705 后续）', () => {
  const page = read('pages/forum/forum.uvue');
  const feed = read('composables/useTopicFeed.uts');
  const tabBar = read('pages/forum/components/forum-tab-bar.uvue');

  it('tab-bar / 壳层 / feed 均不再出现 recruit 分发点', () => {
    expect(tabBar).not.toMatch(/recruit|招聘/);
    expect(page).not.toMatch(/recruit|ForumRecruitPanel|\/pages\/resume\/resume/);
    expect(feed).not.toMatch(/recruit|招聘/);
  });

  it('招聘死件文件已删除（不留未接线的组件与 composable）', () => {
    expect(h.exists('pages/forum/components/forum-recruit-panel.uvue')).toBe(false);
    expect(h.exists('composables/useRecruitFeed.uts')).toBe(false);
  });
});

describe('行为保持契约（源码接线侧：跳转/时序/乐观更新的真判据在行为腿与 ①a，不在本组）', () => {
  const page = read('pages/forum/forum.uvue');
  const detailPage = read('pages/forum/forum-detail.uvue');
  /** #2691：回复浮层（遮罩 / 头部 / 输入区 / 底部操作区）已从详情页拆出（ADR-0023 ③ 拆而不覆盖） */
  const replyPanel = read('pages/forum/components/forum-reply-panel.uvue');
  /** #2771 搬进「···」菜单；#3060 菜单换共享件，项与权限分支由页面侧动作域推导 */
  const detailActions = read('pages/forum/composables/useForumDetailActions.uts');
  const detail = read('composables/useTopicDetail.uts');
  const composer = read('composables/useReplyComposer.uts');
  /** P3：图片流水线已收进共享 picker（限额闸门与文案都在那里） */
  const picker = read('composables/useForumImagePicker.uts');

  it('壳层仍把头像点击接到个人动态（跳转语义的真判据归 ①a 发版冒烟）', () => {
    expect(page).toMatch(/function onPersonalActivity\(\) : void \{/);
    expect(page).toContain("uni.navigateTo({ url: '/pages/profile/personal-activity' })");
  });

  it('壳层仍把资源格子接到 forum-create 资源 tab（#760 复用发布页；跳转语义归 ①a）', () => {
    const panel = read('pages/forum/components/forum-resource-panel.uvue');
    expect(panel).toContain('/pages/forum/forum-create?scope=resource');
    expect(panel).not.toContain('/pages/resources/upload-resource');
  });

  it('TopicCard 广场/问答共用，变体由壳层 currentTab 下发', () => {
    expect(page).toMatch(/:variant="currentTab === 'hot' \? 'qa' : 'square'"/);
  });

  it('onShow 分支仍在：非资源 tab 调 reload、资源区不拉（生命周期时序归 ①a）', () => {
    expect(page).toMatch(/if \(currentTab\.value !== 'resource'\) \{\s*loadTopics\(true\)/);
  });

  it('详情页删除/编辑/举报按权限各自出项（#2771 起承载位在「···」菜单；作者同时见删除+编辑）', () => {
    // 判据：页头工具栏整行删除，动作在收纳盒；#3060 起收纳盒是共享件，消费面只有 items + select
    expect(detailPage).not.toMatch(/<template #toolbar>/);
    expect(detailPage).not.toContain(':show-toolbar');
    expect(detailPage).toMatch(/<app-more-menu ref="moreMenuRef" :items="menuItems" @select="onMoreSelect" \/>/);
    // 四项映射与顺序不变（收藏 → 删除 → 编辑 → 举报），删除项 danger、收藏项沿用收藏橙
    expect(detailActions).toMatch(/key: 'favorite',\s*\n?\s*text: favorited \? '取消收藏' : '收藏',\s*\n?\s*tone: favorited \? 'favorite' : 'default'/);
    expect(detailActions).toMatch(/key: 'delete', text: '删除', tone: 'danger'/);
    expect(detailActions).toMatch(/key: 'edit', text: '编辑'/);
    expect(detailActions).toMatch(/key: 'report', text: '举报'/);
    // 删除/编辑各自独立出项：作者 canDelete 恒真，旧 `canEdit && !canDelete` 会把编辑吃成死分支
    expect(detailActions).toMatch(/if \(canDelete\.value\)/);
    expect(detailActions).toMatch(/if \(canEdit\.value\)/);
    expect(detailActions).not.toMatch(/canEdit && !canDelete/);
    // 举报仍只给既非作者、也无后端删除权的读者
    expect(detailActions).toMatch(/if \(!canDelete\.value && !canEdit\.value\)/);
  });

  it('回复栏留壳层、草稿仍由页面持有（跨组件 v-model 属 uvue 编译风险区 ⇒ 走显式 prop + emit）', () => {
    // 壳层（含发送按钮）仍在本页；草稿经显式 `:content` + `@update:content` 回流 ——
    // **不用**跨组件 `v-model`，那正是本条要防的编译风险区（#1240 P3 收进共享组件后口径不变）
    // #2691：输入区与底部操作区随浮层搬进 forum-reply-panel，草稿仍由页面 composable 持有、
    // 经显式 prop + emit 穿过浮层（浮层只转发，不持有状态）。
    expect(replyPanel).toContain('variant="reply"');
    expect(detailPage).toContain(':content="replyContent"');
    expect(detailPage).toContain('@update:content="onReplyContentChange"');
    expect(detailPage).not.toContain('v-model="replyContent"');
    expect(replyPanel).toContain(':image-count="images.length"');
    expect(detailPage).toContain(':max-images="replyImageLimit"');
    // #2691：主按钮文案由「发送」改「回复」，形态对齐后为「发送回复」（底部左「＋ 添加图片」右「发送回复」）
    expect(replyPanel).toContain("{{ submitting ? '发送中' : '发送回复' }}");
    // 发送闸门与 `onSubmitReply` 的 trim 口径一致（纯空白不许亮着按钮却静默 return）
    // #2969：发送中**不算禁用** —— 宿主把 canSubmit 写成「非空且不在提交中」，照旧绑 !canSubmit
    // 会让「发送中」掉进 .disabled 的禁用灰，与「不可发送」同色（弱网下分不清「点了没回」还是「不能点」）
    expect(replyPanel).toContain(':class="{ disabled: !canSubmit && !submitting }"');
    // #2969 发送中必须有独立指示：旋转环 + 逐帧 transform（原生端无 CSS animation，只能定时器驱动）
    expect(replyPanel).toContain('class="reply-btn-spinner"');
    expect(replyPanel).toContain(':style="spinnerStyle"');
    expect(replyPanel).toContain('SPINNER_INTERVAL_MS');
    expect(replyPanel).toContain('stopSpinner()');
    expect(detailPage).toContain(':can-submit="canSubmitReply"');
  });

  it('onToggleReplyLike / onToggleLike 的调用点仍在（行为判据见 utils/forumReplyLikeBehavior.test.js）', () => {
    expect(detail).toContain('// 乐观更新');
    expect(detail).toContain('t.favorited = wasFavorited');
    expect(detail).toContain('t.liked = wasLiked');
    // 回复点赞改为就地乐观改 reply 字段，回滚同样就地（无本地态）
    expect(detail).toContain('reply.liked = wasLiked');
    expect(detail).toContain('reply.likes_count = oldCount');
    expect(composer).toContain('if (replyContent.value.trim().length == 0)');
    // 图片限额的文案与闸门都在共享 picker 里（限额本身单点在 constants/app）
    expect(picker).toContain("'最多上传 ' + maxImages + ' 张图片'");
  });

  it('onLoad 解析与 loadDetail 调用点仍在（⑪-4 键盘监听注册/注销；时序真判据归 ①a）', () => {
    expect(detailPage).toMatch(/topicId\.value = parseInt\(`\$\{id\}`\)/);
    // loadDetail 仍在 onLoad 内被调用（其后追加键盘监听注册 ⇒ 不再要求它是收尾最后一句）
    expect(detailPage).toMatch(/\}\s*loadDetail\(\)/);
    expect(detailPage).toMatch(/uni\.onKeyboardHeightChange\(/);
    expect(detailPage).toMatch(/keyboardTracker\(res\.height\)/);
    expect(detailPage).toMatch(/uni\.offKeyboardHeightChange\(\)/);
  });

  it('⑪ 回复栏改半屏浮层：常驻触发条 + 遮罩 + 贴键盘面板（接线守护，像素判据归 ①a）', () => {
    // 触发条常驻（不再 v-if 切换内联展开态）
    expect(detailPage).toMatch(/class="reply-trigger" @click="onOpenReply"/);
    // 遮罩 + 面板：面板 bottom/maxHeight 由键盘高度驱动；遮罩点击收起、面板 @click.stop 防误收
    // #2691：遮罩与面板搬进 forum-reply-panel，本页只接 `@collapse` 与尺寸 prop
    expect(replyPanel).toMatch(/class="reply-panel-mask"/);
    expect(replyPanel).toMatch(/@click="onCollapse"/);
    expect(detailPage).toMatch(/@collapse="onCollapseReply"/);
    // #2964：两态都用 max-height（内容短时自然收短，不撑满）；展开态用「窗口高 − 安全区 − 48」的
    // 独立上限（expandedPanelMaxHeight），收起态仍是 75%（panelMaxHeight）
    expect(replyPanel).toMatch(/:style="\{ marginBottom: panelBottom \+ 'px', maxHeight: \(toolOpen \? expandedMaxHeight : panelMaxHeight\) \+ 'px' \}"/);
    // 展开态引文折一行常驻在滚动区外：compact 块在 scroll-view 之前，完整引文块只在 !toolOpen 时渲染
    expect(replyPanel).toContain('class="reply-quote-compact"');
    expect(replyPanel).toContain('quoteText.length > 0 && toolOpen');
    expect(replyPanel).toContain('quoteText.length > 0 && !toolOpen');
    expect(replyPanel).toMatch(/@click\.stop/);
    // ⑪-3：#1300 的下滑收起整条删除（onContentScroll 函数与 @scroll 绑定都不再存在；注释里提及不算）
    expect(detailPage).not.toMatch(/function onContentScroll/);
    expect(detailPage).not.toMatch(/@scroll="onContentScroll"/);
    // ⑪-4：adjust-position 按 reply 档关掉（发帖档维持系统默认）
    const inputComp = read('pages/forum/components/forum-markdown-input.uvue');
    expect(inputComp).toMatch(/:adjust-position="!isReply"/);
  });

  it('#3074 @ 候选改浮层：绝对定位 + 四行封顶内部滚 + X/点外部关闭 + 无标题无收起（接线守护，像素判据归 ①a）', () => {
    const mentionList = read('pages/forum/components/forum-mention-list.uvue');
    const layout = read('utils/replyPanelLayout.uts');
    // 定位锚 + 绝对定位浮层（沿用 .panel-wrap / .panel-peek 先例，不引入新的跨端定位机制）
    expect(replyPanel).toMatch(/\.reply-panel\s*\{[^}]*position:\s*relative/);
    expect(mentionList).toMatch(/\.mention-panel\s*\{[^}]*position:\s*absolute/);
    // 层叠：遮罩带 z-index 就自成层叠上下文，面板不写 z-index 会排在它下面 —— 几何全对却看不见
    //（#3074 真机观测抓获，同批修回）。
    expect(mentionList).toMatch(/\.mention-mask\s*\{[^}]*z-index:\s*3/);
    expect(mentionList).toMatch(/\.mention-panel\s*\{[^}]*z-index:\s*4/);
    expect(mentionList).toContain('class="mention-mask"');
    expect(mentionList).toContain('@click="onClose"');
    // 关闭路径：X 与点外部都走显式关闭（不取反 —— 重复触发必须保持关闭）。
    // #3076 起开合与粘住位搬进 composables/useMentionPanelTrigger（浮层贴 600 预算），
    // 断言随接线改钉到那条唯一出口：显式 close（不是 toggle）。
    expect(mentionList).toContain('class="mention-panel-close"');
    expect(replyPanel).toContain('@close="onCloseMention"');
    expect(replyPanel).toMatch(/function onCloseMention\(\) : void \{\s*mentionPanel\.close\(\)/);
    // 底部入口仍在（唯一主动入口，不依赖输入推断）
    expect(replyPanel).toContain('@click="onToggleMention"');
    // 四行封顶与高度走 utils 纯函数（scroll-view 不定高不滚 ⇒ 必须给 px）
    expect(mentionList).toContain('mentionPanelScrollHeightPx');
    expect(mentionList).toContain(':style="scrollStyle"');
    expect(layout).toContain('MENTION_PANEL_MAX_ROWS : number = 4');
    // 小屏退化判据：可用高不足四行 ⇒ 浮层临时覆盖编辑区，关闭即恢复
    expect(layout).toContain('export function mentionPanelCoversEditor');
    expect(layout).toContain('export function mentionPanelAvailablePx');
    // 入口重复已删：面板内不再有标题与「收起」，两个字面量也不再导出
    expect(mentionList).not.toContain('选择要提及的人');
    expect(mentionList).not.toContain('收起');
    expect(read('utils/forumMention.uts')).not.toContain('MENTION_LIST_TITLE');
    expect(read('utils/forumMention.uts')).not.toContain('MENTION_LIST_CLOSE');
  });

  it('#3076 @ 面板改输入触发：开合/粘住位/查询词由 composable 接管，正文变化走同一条 sync（接线守护，判据行为归 behavior 腿）', () => {
    // 输入通道 = 正文自己：能力端序列化产物、弱端受控草稿，两条都在浮层汇成同一个值
    expect(replyPanel).toContain('useMentionPanelTrigger(props.content)');
    expect(replyPanel).toContain('watch((): string => props.content, (next : string) : void => { mentionPanel.sync(next) })');
    // 三条开合路径全部改走 composable（不再各自写 ref）
    expect(replyPanel).toMatch(/function onToggleMention\(\) : void \{\s*mentionPanel\.toggle\(\)/);
    expect(replyPanel).toMatch(/function onCloseMention\(\) : void \{\s*mentionPanel\.close\(\)/);
    expect(replyPanel).toMatch(/function onCollapse\(\) : void \{\s*mentionPanel\.close\(\)/);
    // 发送成功后的 clear 也显式收面板（序列化产物为空 ≠ 正文为空，判据那条通道认不出清空动作）
    expect(replyPanel).toMatch(/function clear\(\) : void \{\s*mentionPanel\.close\(\)/);
    // 判据本体在既有提及判据模块（不另立平行判据）
    expect(read('utils/forumMention.uts')).toContain('export function resolveMentionTrigger');
    expect(read('utils/forumMention.uts')).toContain('export function mentionQueryAt');
    expect(read('utils/forumMention.uts')).toContain('export function textHasActiveMentionQuery');
  });

  it('#3077 @ 候选按查询词过滤 + 点选即关闭：判据在纯函数、浮层只消费（接线守护，行为归 behavior 腿）', () => {
    const mentionList = read('pages/forum/components/forum-mention-list.uvue');
    const mention = read('utils/forumMention.uts');
    const delta = read('utils/forumDeltaMarkdown.uts');
    // 过滤 / 提示 / 插入三件判据都在既有提及判据模块与 delta 模块（不另立平行判据）
    expect(mention).toContain('export function filterMentionCandidates');
    expect(mention).toContain('export function mentionFilterHint');
    expect(mention).toContain('export function pickMentionIntoText');
    expect(delta).toContain('export function reconcileMentionQuery');
    expect(delta).toContain('export function settleMentionInsert');
    // 浮层只消费派生面（候选数据与查询状态仍由 composable 持有，本件不持有查询状态）
    expect(replyPanel).toContain('mentionPanel.filtered(props.mentionCandidates)');
    expect(replyPanel).toContain('mentionPanel.hint()');
    expect(replyPanel).toContain(':candidates="filteredMentionCandidates"');
    expect(replyPanel).toContain(':hint-text="mentionHintText"');
    // 空候选也要渲染：搜索没匹配到人是「面板里空着」而非「面板消失」
    expect(replyPanel).not.toContain('mentionOpen && mentionCandidates.length > 0');
    // 点选即插入并关闭（取代 #2973 裁定 2）：查询词随插入一起被吃掉
    expect(replyPanel).toMatch(/w\.insertMention\(name, query\)/);
    expect(replyPanel).toContain('pickMentionIntoText(props.content, query, name)');
    expect(replyPanel).toMatch(/emit\('mention', name\)\s*\n\s*mentionPanel\.close\(\)/);
    // 编辑器侧没有光标 API ⇒ 走 delta 收敛（与 #2659 记号同一条路），不裸 insertText 了事
    expect(read('components/forum-wysiwyg-input.uvue')).toContain('settleMentionInsert(ctx, lastDeltaJson, query, name, refreshFromEditor)');
    // 列表件的提示行与空态（文案单点在 utils，模板不硬编码中文）
    expect(mentionList).toContain('v-if="hintText.length > 0" class="mention-panel-hint"');
    expect(mentionList).toContain('MENTION_EMPTY_TEXT');
  });

  it('#2691 回复浮层重排：@ 头 + 关闭 X + 底部左加图右回复 + 收起不卸载（接线守护，像素判据归 ①a）', () => {
    // 头部：有 @ 时左上「回复 @昵称」，右上 X 关闭（标题文案由 composable 的 replyHeaderText 给）
    expect(replyPanel).toContain('class="reply-panel-header"');
    expect(replyPanel).toContain('{{ headerText }}');
    expect(detailPage).toContain(':header-text="replyHeaderText"');
    expect(replyPanel).toContain('class="reply-panel-close"');
    // 底部：左「＋ 添加图片」、右「回复」主按钮（原「收起」按钮已删）
    expect(replyPanel).toContain('class="reply-add-image"');
    expect(replyPanel).toContain('/static/icons/forum/add-image.png');
    expect(replyPanel).toContain("'添加图片'");
    expect(replyPanel).not.toContain('＋');
    expect(replyPanel).not.toContain('class="reply-collapse"');
    // 收起不卸载：首次打开后常驻挂载，收起只切 display:none（不挡点击、不响应事件）
    expect(detailPage).toContain('v-if="replyMounted"');
    expect(replyPanel).toContain('reply-panel-mask-hidden');
    expect(replyPanel).toMatch(/\.reply-panel-mask-hidden\s*\{[^}]*display:\s*none/);
    // 发送成功清编辑器正文（图片与 @ 态由 composable 清）
    expect(detailPage).toContain('.clear()');
  });

  it('回复浮层两态高度分工：工具态定高、输入态按内容定高主体，工具区独立滚、发送键常驻、原讨论内容引文（#2963 第三段 / #3096 视觉重心）', () => {
    // 主体（输入区 + 提示带）自己滚，两态各由一方定高（#2963 第三段）：
    // 工具态面板定高、主体 flex: 0 1 auto（不定高、按内容高可缩）；输入态恢复第一段 :style 定高
    expect(replyPanel).toContain('class="reply-panel-body"');
    expect(replyPanel).toContain('bodyHeight');
    // 几何仍单点在 utils/replyPanelLayout（模板不自己算）：#3096 起入口从 panelBodyMaxHeightPx
    // 换成 replyBodyHeightPx —— 后者内部就是 min(内容高, panelBodyMaxHeightPx)，
    // 断言改的是**同一个判据的入口**，不是放宽口径（内容高的算术仍在纯函数里真跑）
    expect(replyPanel).toContain('replyBodyHeightPx');
    expect(replyPanel).toMatch(/\.reply-panel-body\s*\{[^}]*flex-grow:\s*0;[^}]*flex-shrink:\s*1;[^}]*flex-basis:\s*auto/);
    // 输入态回接定高（与第一段之后一致）：:style 由 bodyStyle 下发，工具态返回空串（不定高）
    expect(replyPanel).toContain(':style="bodyStyle"');
    expect(replyPanel).toMatch(/if \(toolOpen\.value\) return ''/);
    // #3096：模板侧不得再直接调 panelBodyMaxHeightPx —— 那等于退回「恒给上限 − 160」（内容矮时留大片空白）
    expect(replyPanel).not.toContain('panelBodyMaxHeightPx');
    expect(replyPanel).toContain("height:' + bodyHeight.value.toString() + 'px'");
    // 工具区两态：展开态吃剩余高度（flex:1）且下限走 utils 函数；收起态不撑空白（空串）
    // #2964：下限不是常量 200，而是 min(200, 当前档位可视高) —— 667 档可视只有 173
    expect(replyPanel).toMatch(/return 'flex:1;min-height:' \+ replyToolZoneMinHeightPx\(expandedMaxHeight\.value\)\.toString\(\) \+ 'px'/);
    // 工具区（#2963 第二段）：在滚动区之外、底部操作区之前，展开态吃剩余高度且下限走 utils
    expect(replyPanel).toContain('class="reply-tool-zone"');
    expect(replyPanel).toContain('panel-scroll');
    expect(replyPanel).toContain('replyToolZoneMinHeightPx');
    // 底部操作区在滚动区之外 ⇒ 主体 / 工具区滚到哪，发送键都在面板内可见
    const bodyAt = replyPanel.indexOf('class="reply-panel-body"');
    const bodyCloseAt = replyPanel.indexOf('</scroll-view>', bodyAt);
    const zoneAt = replyPanel.indexOf('class="reply-tool-zone"');
    const actionsAt = replyPanel.indexOf('class="reply-actions"');
    expect(bodyAt).toBeGreaterThan(-1);
    expect(bodyCloseAt).toBeGreaterThan(bodyAt);
    expect(zoneAt).toBeGreaterThan(bodyCloseAt);
    expect(actionsAt).toBeGreaterThan(zoneAt);
    // 引文：回复谁就展示谁的正文摘录（摘录口径见 utils/forumReplyQuoteBehavior.test.js）
    // #2964 起引文有两态：收起态完整块，展开态折一行常驻（v-if 条件都带 quoteText.length > 0）
    // #3096：展开态那一行必须**带摘要正文** —— 只写「回复 @某人 · 查看原帖」时原帖上下文在展开态
    // 整块消失，而标题行本来就写着「回复 @某人」，重复它买不到任何上下文
    expect(replyPanel).toContain('quoteText.length > 0');
    expect(replyPanel).toContain('{{ quoteText }}');
    expect(replyPanel).toContain('{{ quoteCompactText }}');
    expect(replyPanel).toContain('replyQuoteCompact');
    // 提示带不超过两行（#3096 验收③）：超出的部分由 lines 裁掉，不让它把工具区入口行挤出可视区
    expect(read('components/forum-wysiwyg-input.uvue')).toContain('lines="2"');
    expect(replyPanel).toContain('@click="onViewOriginal"');
    expect(detailPage).toContain(':quote-text="replyQuoteText"');
    expect(detailPage).toContain('@view-original="onViewOriginal"');
    // 引文来源两条入口都在：点某条回复的「回复」取那条正文，点常驻触发条取帖子正文
    expect(detailPage).toContain('replyQuoteExcerpt(r.content)');
    expect(detailPage).toMatch(/onOpenReply\(\)[\s\S]*?replyQuoteExcerpt\(t != null \? t\.content : ''\)/);
  });
});

describe('api 收紧契约（forum 域经 mapper-callback 出口家族，refs #642/#639）', () => {
  const src = read('api/forum.uts');

  it('forum.uts 引入 getMapped/postMapped/requestMapped 出口，不再 import 裸 get/put', () => {
    expect(src).toMatch(/import\s*\{[^}]*getMapped[^}]*\}\s*from\s*'\.\/request'/);
    expect(src).toMatch(/import\s*\{[^}]*postMapped[^}]*\}\s*from\s*'\.\/request'/);
    expect(src).toMatch(/import\s*\{[^}]*requestMapped[^}]*\}\s*from\s*'\.\/request'/);
    expect(src).not.toMatch(/import\s*\{[^}]*\bget\b[^}]*\}\s*from\s*'\.\/request'/);
    expect(src).not.toMatch(/import\s*\{[^}]*\bput\b[^}]*\}\s*from\s*'\.\/request'/);
  });

  it('GET 面列表两站点经信封 getPaged（#1737 三参壳消亡），详情仍经既有 builder', () => {
    // #1737：列表出口从 getMapped + 三参自算壳改为 getPaged（Page<ForumTopic>，hasMore 由信封推导）
    expect(src).toContain("getPaged<ForumTopic>('/forum/topics'");
    expect(src).toContain("getPaged<ForumTopic>('/forum/my-topics'");
    expect(src).not.toMatch(/buildTopicListResult/);
    expect(src).toContain('getMapped<ForumTopicDetail>(url');
    // PR-D（#1664）：详情的回复分页也走信封出口，url / 页参由出口闭包传入；
    // 采纳两站点（POST/DELETE）复用同一 builder，按详情接口的同款缺省 (1, 20) 传占位页参
    expect(src).toContain('buildTopicDetail(data, url, page, pageSize)');
    expect(src).toContain("buildTopicDetail(data, '/forum/topics/' + topicId.toString() + '/accept', 1, 20)");
    expect(src).toContain('buildTopicDetail(data, url, 1, 20)');
  });

  it('POST 面经 postMapped；PUT/DELETE 经 requestMapped 显式 method（保请求形态不变）', () => {
    expect(src).toContain("postMapped<ForumReply>(url, payload");
    expect(src).toContain("postMapped<ForumTopic>('/forum/topics'");
    expect(src).toMatch(/method: 'PUT'/);
    expect(src).toMatch(/method: 'DELETE'/);
  });

  it('守护规则 H 清零：forum.uts 无 catch 参数 : any 注解', () => {
    expect(src).not.toMatch(/\.catch\(\(e : any/);
  });

  it('my-* 三接口经信封 getPaged 且不再吞错（ADR-0037 PR-A 首刀：#701 后「降级为空列表」纯遗留已删，reject 交页面既有 catch→toast）', () => {
    expect((src.match(/后端未实现时降级为空列表/g) || []).length).toBe(0);
    expect(src).toContain("getPaged<ForumReply>('/forum/my-replies'");
    expect(src).toContain("getPaged<ForumTopic>('/forum/my-liked-topics'");
    expect(src).toContain("getPaged<ForumTopic>('/forum/my-observed'");
    expect(src).toContain("getPaged<ForumTopic>('/forum/my-view-history'");
    expect(src).toContain("errMsg(e, '获取帖子列表失败')");
    expect(src).toContain("errMsg(e, '获取帖子详情失败')");
  });
});

/**
 * 模块级预算检查（ADR-0023 票 C 的例外）**已由票 B 收口删除**：
 * 票 C 当时保留本条，是因为 `utils/modules.js` 的 forum 预算还是 `pending`（`api/forum.uts` 654 行超着），
 * 声明面 A10 对 `pending` 不判红 ⇒ 删掉会让 `pages/forum/**`（最大 583）失去唯一的预算锁。
 * **票 B 已把 forum 翻成数字预算 `BUDGET`**（并把 `api/forum.uts` 654 → 413、新件 `api/forumDto.uts` 登记进归属面）
 * ⇒ 本条与声明面的 A3/A10 完全重复，按票 C 自己写下的约定删除。预算现由
 * `utils/modulesDeclarationContract.test.js` 对**声明全集**执法（比本条更强：含域 api 两个文件）。
 */

describe('IP 属地契约（ADR-0045：发布那一刻的快照，市优先退省，为空整段不渲染）', () => {
  const src = read('api/forum.uts');
  const types = read('types/forum.uts');
  const display = read('utils/forumDisplay.uts');
  const detailDisplay = read('utils/forumDetailDisplay.uts');
  const detailPage = read('pages/forum/forum-detail.uvue');
  /** #2691：回复浮层已从详情页拆出，回复档输入区实例在浮层里 */
  const replyPanel = read('pages/forum/components/forum-reply-panel.uvue');
  const replyList = read('pages/forum/components/forum-reply-list.uvue');
  const header = read('pages/forum/components/forum-topic-header.uvue');
  const createPage = read('pages/forum/forum-create.uvue');
  const card = read('pages/forum/components/forum-topic-card.uvue');
  /** #1240 P3：两个输入区的**形态**收进共享组件 —— 披露提示的承载点也随之移到那里 */
  const inputComponent = read('pages/forum/components/forum-markdown-input.uvue');

  it('types：帖子 / 回复 / 详情三处 DTO 都带 ip_province + ip_city（空串仍是字段，不是可空）', () => {
    expect((types.match(/ip_province : string/g) || []).length).toBe(3);
    expect((types.match(/ip_city : string/g) || []).length).toBe(3);
  });

  it('api：三个 builder 原样映射两字段（列表 DTO 也带，但展示口径由组件决定）', () => {
    const dto = readForumDto();
    expect((dto.match(/ip_province: toStr\(obj\['ip_province'\]\)/g) || []).length).toBe(2);
    expect(dto).toContain("ip_province: toStr(topicObj['ip_province'])");
    expect((dto.match(/ip_city: toStr\(/g) || []).length).toBe(3);
    // 属地是服务端快照：客户端不得反写 / 重解析（发帖与回复载荷都不含这两个字段）
    expect(dto).not.toMatch(/payload\['ip_(province|city)'\]/);
    expect(src).not.toMatch(/payload\['ip_(province|city)'\]/);
  });

  it('展示口径单点在 regionLabel：市优先、市为空退到省', () => {
    expect(display).toContain('export function regionLabel(province : string, city : string) : string');
    expect(display).toMatch(/if \(city\.length > 0\) return city/);
    expect(display).toMatch(/if \(city\.length > 0\) return city[\s\S]{0,40}return province/);
  });

  it('披露文案单点导出，输入区不另抄字面量（#1240 P3 起承载点是共享输入区组件）', () => {
    expect(display).toContain("export const FORUM_REGION_NOTICE : string = '发布内容会显示 IP 属地'");
    // 两处页面都不再自持该文案（它随输入区形态一起收进了共享组件），也不直引常量
    for (const f of [detailPage, createPage]) {
      expect(f).not.toContain('FORUM_REGION_NOTICE');
      expect(f).not.toContain('发布内容会显示 IP 属地');
    }
    // 唯一的承载点：组件引常量、不抄字面量
    expect(inputComponent).toContain('FORUM_REGION_NOTICE');
    expect(inputComponent).not.toContain('发布内容会显示 IP 属地');
  });

  it('详情壳层扁平下发属地：帖子作者行 + 每条回复（组件不自行拼口径）', () => {
    expect(detailDisplay).toMatch(/regionText : string/);
    expect(detailPage).toContain(':region-text="tRegionText"');
    expect(detailPage).toContain('regionLabel(t.ip_province, t.ip_city)');
    // #3049 把回复 DTO→展示模型整段外移到 utils/forumDetailDisplay.uts 的 toReplyDisplay()；
    // 判据不变：属地文案仍由壳层侧（页面 + 其纯助手）拼好扁平下发，回复卡不碰 ip_* 字段。
    expect(read('utils/forumDetailDisplay.uts')).toContain('regionText: regionLabel(r.ip_province, r.ip_city)');
    expect(replyList).not.toMatch(/ip_province|ip_city/);
    expect(header).not.toMatch(/ip_province|ip_city/);
  });

  it('回复署名行：属地接在相对时间之后；为空整段不渲染（分隔符也在条件节点内，不悬空）', () => {
    expect(replyList).toMatch(/reply-action-time">\{\{ item\.createdAtText \}\}<\/text>/);
    expect(replyList).toMatch(/v-if="item\.regionText\.length > 0" class="reply-region">· \{\{ item\.regionText \}\}/);
  });

  it('帖子作者行：属地与作者名 / 时间同一行；为空整段不渲染', () => {
    expect(header).toMatch(/regionText\? : string/);
    expect(header).toContain('class="author-meta"');
    expect(header).toMatch(/v-if="regionText\.length > 0" class="post-region">· \{\{ regionText \}\}/);
  });

  it('发布前披露在场：两个输入区各一行（ADR-0045 明确例外，勿清）', () => {
    // 承载点收进共享输入区组件（P3）；**渲染出来的节点**在组件里，两处页面各自决定显不显示：
    expect(inputComponent).toContain('<text v-if="showRegionNotice" class="region-notice">{{ regionNotice }}</text>');
    // 缺省 true ⇒ 回复栏不传该 prop 也照常显示（回复必落属地）
    expect(inputComponent).toContain('showRegionNotice: true');
    // 发帖表单在**资源态**不显示（资源走投稿接口、不落属地）：资源分支的弱端输入区显式关掉；
    // 能力端 WYSIWYG 只出现在非资源态那张卡里，不传该 prop（缺省 true）即显示（#2689 单卡）。
    expect(createPage).toContain(':show-region-notice="false"');
    expect(replyPanel).toContain('variant="reply"');
  });

  it('列表卡片不加属地（ADR-0045：卡片信息密度已高）', () => {
    expect(card).not.toMatch(/regionText|ip_province|ip_city|reply-region|post-region/);
  });
});

describe('回复分页契约（ADR-0042 / #850：详情回复改分页读取 + 「加载更多」）', () => {
  const src = read('api/forum.uts');
  const types = read('types/forum.uts');
  const detail = read('composables/useTopicDetail.uts');
  const page = read('pages/forum/forum-detail.uvue');
  const list = read('pages/forum/components/forum-reply-list.uvue');

  it('api：详情接口透传 page/page_size（分页是回复列表的唯一读取形态，参数名勿改）', () => {
    expect(src).toMatch(/getForumTopicDetailApi\(topicId : number, sort : string = 'latest', order : string = 'asc', page : number = 1, pageSize : number = 20\)/);
    expect(src).toContain('page: page.toString(),');
    expect(src).toContain('page_size: pageSize.toString(),');
  });

  it('api：buildTopicDetail 的回复分页走信封出口，hasMore 由 total 折算（采纳接口无三元组时落空页，不退化成「还有更多」）', () => {
    const dto = readForumDto();
    // 嵌套父列表形态（ADR-0037 ④.4 / PR-D #1664）：replies 与 total 交给 decodePage，数组键显式声明
    expect(dto).toContain('decodePage<ForumReply>(obj, url, page, pageSize,');
    expect(dto).toContain(", ['replies'])");
    // PR-F #1666：page / pages 两个回显字段删除，翻页判据改读信封推导的 hasMore
    expect(dto).toContain('hasMore: paged.hasMore,');
    expect(dto).toContain('total: paged.total,');
    // 反向锁：不再索引读后端回显的 pages / total（两者都是棘轮载体）
    expect(dto).not.toMatch(/obj\['pages'\]/);
    expect(dto).not.toMatch(/obj\['total'\]/);
  });

  it('api：buildReply 映射被回复人 parent_name / parent_avatar_url（ADR-0042 一并新增，勿丢）', () => {
    const dto = readForumDto();
    expect(dto).toContain("parent_name: toStr(obj['parent_name']),");
    expect(dto).toContain("parent_avatar_url: toStr(obj['parent_avatar_url']),");
  });

  it('types：ForumTopicDetail 携带 total / hasMore 分页元信息（page、pages 已删）；ForumReply 携带被回复人两字段', () => {
    const detailType = types.slice(types.indexOf('export type ForumTopicDetail'), types.indexOf('export type LikeTopicResult'));
    expect(detailType).toMatch(/total : number/);
    expect(detailType).toMatch(/hasMore : boolean/);
    expect(detailType).not.toMatch(/page : number/);
    expect(detailType).not.toMatch(/pages : number/);
    const replyType = types.slice(types.indexOf('export type ForumReply'), types.indexOf('export type ForumTopicDetail'));
    expect(replyType).toMatch(/parent_name : string/);
    expect(replyType).toMatch(/parent_avatar_url : string/);
  });

  it('detail：分页态的声明仍在 useTopicDetail（接线锁；分页行为待行为套件，债务登记见 docs/2332-断言处置表.md）', () => {
    expect(detail).toContain('const replyPage = ref<number>(1)');
    expect(detail).toContain('const replyHasMore = ref<boolean>(false)');
    expect(detail).toContain('const replyTotal = ref<number>(0)');
    expect(detail).toContain('const loadingMore = ref<boolean>(false)');
    expect(detail).toContain('const hasMoreReplies = computed<boolean>(() : boolean => replyHasMore.value)');
    expect(detail).toContain('const remainingReplies = computed<number>');
  });

  it('detail：loadDetail 仍以第 1 页替换整列（接线锁；替换语义待行为套件，债务登记见 docs/2332-断言处置表.md）', () => {
    expect(detail).toMatch(/getForumTopicDetailApi\(topicId\.value, replySortField\.value, replySortOrder\.value, 1, REPLY_PAGE_SIZE\)/);
    expect(detail).toContain('replies.value = data.replies');
    expect(detail).toContain('replyPage.value = 1');
    expect(detail).toContain('replyHasMore.value = data.hasMore');
    // 切排序维度经 loadDetail 重置页码（沿用列表页既有惯例）
    expect(detail).toMatch(/function onReplySortFieldChange[\s\S]{0,200}?loadDetail\(\)/);
  });

  it('detail：loadMoreReplies 仍按 hasMore 追加并去重（接线锁；追加语义待行为套件，债务登记见 docs/2332-断言处置表.md）', () => {
    expect(detail).toContain('async function loadMoreReplies() : Promise<void>');
    expect(detail).toContain('if (loadingMore.value || !hasMoreReplies.value) return');
    expect(detail).toContain('const next = replyPage.value + 1');
    expect(detail).toContain('if (!seen) merged.push(incoming)');
    expect(detail).toContain('replyPage.value = next');
    expect(detail).toContain('replyHasMore.value = data.hasMore');
    // 反范式锁：加载更多不得整体替换列表
    expect(detail).not.toMatch(/async function loadMoreReplies[\s\S]{0,800}?replies\.value = data\.replies/);
  });

  it('list：有「加载更多」入口、到底显示结束态，事件经 loadMore 上抛', () => {
    expect(list).toContain('加载更多回复');
    expect(list).toContain('没有更多回复了');
    expect(list).toMatch(/v-if="items\.length > 0 && hasMore"/);
    expect(list).toMatch(/v-else-if="items\.length > 0"/);
    expect(list).toContain("emit('loadMore')");
    expect(list).toMatch(/hasMore\? : boolean/);
    expect(list).toMatch(/loadingMore\? : boolean/);
    expect(list).toMatch(/totalCount\? : number/);
  });

  it('list：标题计数读 total（分页后 items.length 只是已加载条数），文案在脚本层拼接', () => {
    expect(list).toContain('全部回复（{{ countText }}）');
    expect(list).toMatch(/const countText = computed<string>/);
    expect(list).toContain('props.totalCount > 0 ? props.totalCount.toString() : props.items.length.toString()');
    expect(list).toMatch(/const loadMoreText = computed<string>/);
  });

  it('壳层接线：分页态与 loadMore 事件扁平下发（页面不含分页逻辑）', () => {
    expect(page).toContain(':total-count="replyTotal"');
    expect(page).toContain(':has-more="hasMoreReplies"');
    expect(page).toContain(':loading-more="loadingMore"');
    expect(page).toContain(':remaining="remainingReplies"');
    expect(page).toContain('@load-more="loadMoreReplies"');
  });

  it('采纳 / 取消采纳后重载第 1 页：置顶是后端事实，本地翻标记改不了位置（对齐 Web）', () => {
    const acceptAt = detail.indexOf('await acceptReplyApi(');
    expect(acceptAt).toBeGreaterThan(-1);
    expect(detail.slice(acceptAt, acceptAt + 600)).toContain('await loadDetail()');
    const cancelAt = detail.indexOf('await cancelAcceptApi(');
    expect(cancelAt).toBeGreaterThan(-1);
    expect(detail.slice(cancelAt, cancelAt + 600)).toContain('await loadDetail()');
  });
});

/**
 * DTO 构造层拆分锁（#1218 / ADR-0023 票 B）
 *
 * 拆出来是为了让 `api/forum.uts` 落回 600 行软预算内（拆前 654 行）；**拆缝本身要有人守**，
 * 否则「顺手合并回一个文件」既能把预算顶回去、又让字段级契约断言失去目标。
 * 两侧各一条：请求侧必须从 `./forumDto` 取构造层；构造侧必须只做映射（不许长出请求出口）。
 */
describe('DTO 构造层拆分锁（#1218：请求形态与响应构造分家）', () => {
  it('api/forum.uts 从 ./forumDto 取构造层（4 个 builder 都在 import 里，#1737 起列表壳消亡）', () => {
    const src = read('api/forum.uts');
    for (const name of ['buildReply', 'buildTopic', 'buildTopicDetail', 'buildLikeResult']) {
      expect(src).toMatch(new RegExp(`import\\s*\\{[^}]*\\b${name}\\b[^}]*\\}\\s*from\\s*'\\.\\/forumDto'`));
    }
  });

  it('api/forum.uts 不再自带构造层（extract* / build* 的 `function` 定义一个都不留）', () => {
    const src = read('api/forum.uts');
    for (const name of ['extractAuthorName', 'extractAuthorId', 'extractAuthorAvatar', 'extractImages', 'buildReply', 'buildTopic', 'buildTopicDetail', 'buildLikeResult']) {
      expect(src).not.toMatch(new RegExp(`function\\s+${name}\\s*\\(`));
    }
  });

  it('api/forumDto.uts 八个构造函数都在（extract 4 + build 4，#1737 起列表壳消亡），且零请求出口', () => {
    const dto = readForumDto();
    for (const name of ['extractAuthorName', 'extractAuthorId', 'extractAuthorAvatar', 'extractImages', 'buildReply', 'buildTopic', 'buildTopicDetail', 'buildLikeResult']) {
      expect(dto).toContain(`export function ${name}(`);
    }
    // 构造层只碰响应对象：不 import request 层，也不出现任何请求出口调用
    expect(dto).not.toMatch(/from\s*'\.\/request'/);
    expect(dto).not.toMatch(/\b(getMapped|postMapped|requestMapped|uploadFile)\s*\(/);
  });

  it('拆后的两个文件都在 600 行以下（拆分的**目的**，别只看现状：这条同时是回潮锁）', () => {
    const lines = (rel) => read(rel).split('\n').length;
    expect(lines('api/forum.uts')).toBeLessThanOrEqual(600);
    expect(lines('api/forumDto.uts')).toBeLessThanOrEqual(600);
  });
});

// ===== 断言分类登记（#2332：判据两问的处置面） =====

/**
 * 本组是**元守护**：审计对象就是本文件。三件事 ——
 *   ① 每条 `it` 都在 `utils/forumContractAudit.js` 登记过（新增用例不登记就红）；
 *   ② 登记表没有失效条目（用例改名 / 删除后必须同步）；
 *   ③ 自称行为的条目必须写出判据落点，接线条目不得假装验证过行为。
 * 本组自己的用例不参与登记（按 desc 过滤），否则会自我递归。
 */
describe('断言分类登记（#2332：接线 / 自称行为 两分法与 1:1 覆盖）', () => {
  const { AUDIT, extractCases } = require('./forumContractAudit');
  const META = '断言分类登记';
  const src = read('utils/forumContract.test.js');
  const cases = extractCases(src).filter((c) => c.desc.indexOf(META) < 0);
  const keyOf = (c) => `${c.desc}::${c.title}`;
  const registered = new Set(AUDIT.map(keyOf));

  it('每条 it 都在登记表里（漏标即红）', () => {
    expect(cases.map(keyOf).filter((k) => !registered.has(k))).toEqual([]);
  });

  it('登记表没有失效条目（改名 / 删除不同步即红）', () => {
    const alive = new Set(cases.map(keyOf));
    expect([...registered].filter((k) => !alive.has(k))).toEqual([]);
  });

  it('类别与处置取值受控，且每条都写了判据落点', () => {
    for (const row of AUDIT) {
      expect(['wiring', 'behavior-claim']).toContain(row.kind);
      expect(['keep-wiring', 'retitle-wiring', 'rewrite-behavior']).toContain(row.verdict);
      expect(typeof row.note === 'string' && row.note.length > 10).toBe(true);
    }
  });

  it('读数锁：声明单元 85 条（81 条 it + 4 条 it.each，后者运行时展开成 12 个用例 ⇒ 93 个运行时用例）', () => {
    expect(cases.length).toBe(85);
    expect(cases.filter((c) => c.kind === 'each').length).toBe(4);
    expect(AUDIT.filter((r) => r.kind === 'behavior-claim').length).toBe(14);
  });
});
