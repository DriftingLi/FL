/**
 * 模块声明 —— 「一个模块是什么」的**唯一事实源**（ADR-0023 票 A / epic #1221）
 *
 * 这个文件**只放数据**：零逻辑、零断言、不读磁盘、不认识 jest。
 * 读取与对账机制在 `utils/contractHarness.js`。
 * 为什么分家：合成一份会把「改了模块边界」与「改了检查逻辑」混进同一个 diff（ADR-0023 ②①）。
 *
 * 这里曾有 `allowlistOwned`（守护规则存量豁免的归属面），已随 #654（T16，epic 收尾）删除：
 * 豁免机制不留登记位。「不许把它带回来」由 `utils/modulesDeclarationContract.test.js` C 组守着。
 *
 * ## 键与归属面
 *
 * - **键 = `pages/` 下的目录名**（23 个，一对一是默认规则）。
 * - `extraDirs` / `files` 里的目录外路径 = 「目录外的家」：**域 api** 与**模块私有拆出物**
 *   （`components/**`、`composables/**`）。
 * - **归属规则（共享件归主消费方，ADR-0023 ③）**，按优先级：
 *   ① 该域有既有模块契约（`utils/*Contract.test.js`）⇒ 归该契约模块（例：`api/featured.uts` → `dashboard`）；
 *   ② 只有一个模块消费 ⇒ 归它（例：`api/job.uts` → `jobs`）；
 *   ③ 多消费且无契约 ⇒ 归「页面所在模块」并在行内写理由（例：`api/checkin.uts` → `forum`）。
 *   **多消费的其余模块登记在** `crossModuleConsumers`（消费者的登记面，不是所有权面）。
 * - **规则的适用面（票 D 澄清，别读成「全仓都要归模块」）**：上面三条只管**域 api 与模块私有拆出物**。
 *   `utils/**` / `types/**` / `stores/**` / `constants/**` / `config/**` / `components/app-*` /
 *   `uni_modules/**` / `App.uvue` / `main.uts` 是**跨切面基础设施**：即使某个文件只有一个模块消费
 *   （例 `utils/forumDisplay.uts` 只被 forum 用），也**不**把它算成模块的私有物 —— 那些目录按**共享件**
 *   定位（模块契约里的「展示纯函数唯一实现」断言正是把它们当模块共用的唯一实现面）。
 *   它们在 `INFRA` 里**登记**（登记不执法），于是全表没有一个源文件是隐形的。
 *
 * ## 三个口径（读本表前必须先知道，否则数字对不上）
 *
 * 1. **行数 = 总行数**（`readText(f).split('\n').length`），与既有模块契约的 600 预算一致。
 *    ⚠️ **不是**「非空行数」（PowerShell `Measure-Object -Line` 的口径）。两者在本仓差约 6%：
 *    `api/forum.uts` 总行 **654** / 非空 **618** —— ADR-0023 附录用的是非空行数，故其数字**小于**执法口径。
 * 2. **`budget` 是「单文件行数上限」**，不是模块总行数；`BUDGET = 600` 沿用 ADR-0007 软预算。
 * 3. **`budget: 'pending'` = 登记不执法**（ADR-0023 ②⑥）：未达标模块照样入表，让进度变成表上一列，
 *    但不参与预算判红。票 A 时它是「现状照实登记」，不是豁免或买绿；**票 D 加了两向对账** ——
 *    `pending` 必须是「**真有**超预算文件」的模块，且超预算文件必须有 `pending`（或数字预算判红）兜住，
 *    于是这一列永远不会过期。
 *
 * ## 改这个文件的纪律
 *
 * - 在模块目录里**新增文件**必须同步登记（否则对账判红，信息里直接指出该加哪一行）。
 * - **目录外新增的源文件**也必须落进表里：属于某模块（域 api / 拆出物）就写进那个模块的 `files`，
 *   否则登记进 `INFRA`（`utils/modulesDeclarationContract.test.js` 的 E 组守这条 —— 树上的每个源文件
 *   要么归模块、要么是基础设施，**没有第三种**）。
 * - 不得为已达标模块写 `budgetOverrides` 来买绿；每条覆盖必须带 `reason` + `issue`（缺一即登记非法）。
 * - 模块边界是显式决定；不得靠放宽对账消红（ADR-0023 ⑤）。
 */

/** 单文件行数软预算（ADR-0007 / ADR-0023 ②⑤）。口径见文件头「三个口径」第 1、2 条。 */
const BUDGET = 600;

/** 模块目录内最大相对层数：`<模块>/<文件>` = 1，`<模块>/<分组>/<文件>` = 2（不允许更深）。 */
const MAX_DEPTH = 2;

/**
 * 跨切面基础设施（票 D #1220「全表对账」）：**不属于任何模块、但必须登记在表上**的源文件面。
 *
 * 为什么要有这一节：模块归属面只覆盖 `pages/<键>/**` 与显式登记的「目录外的家」，于是**新出现的
 * 目录外文件在表上是隐形的** —— `api/forum.uts` 当年就是这样（654 行躺在自称「已达标」的 forum 模块里，
 * 因为它的预算只扫 `pages/forum/**`，而那个文件**根本没进任何表**）。票价 A 把已知的域 api 逐个登记了，
 * 但「**下一次**有人加一个目录外文件」仍不会红。
 * 全表对账把这条堵死：**树上的每个源文件，要么归某个模块、要么在这里登记** —— 没有第三种。
 *
 * **登记不执法**：infra 的行数**不进**任何模块的预算面（ADR-0023 ① 的边界：它们的预算归各自独立的票），
 * `oversized` 只把「已超 600 但本票不拆」的文件摆到表上（同模块 `pending` 的口径，且**双向**对账：
 * 少登记会红，留过期的登记也会红）。
 */
const INFRA = {
  /** 整目录都属基础设施：这些目录里的源文件不归任何模块（`uni_modules` 是 vendor 面） */
  dirs: [
    'components/app-button',
    'components/app-chip',
    'components/app-empty-state',
    // 'components/app-icon-button' —— 票 2730：88rpx 命中盒 / 64rpx 可见承载面 / 50% 圆角的
    // 共享图标按钮，被 courses / forum / profile / ai-chat 等多面消费，无单一主消费方 ⇒ 同
    // `components/app-*` 整族口径登记为 INFRA。
    'components/app-icon-button',
    'components/app-level-badge',
    // 'components/app-more-menu' —— #3059：「···」收纳盒（遮罩 + 浮层 + 共享件自持的展开态），
    // 由 jobs（职位详情）与 forum（帖子详情）两模块消费，无单一主消费方 ⇒ 照 `components/app-*`
    // 整族口径登记为 INFRA。登记为 INFRA 而非某模块私有，是为了让另一侧 import 它时
    // **不构成跨模块私有件消费**（同 login-agreement / markdown 的口径）。
    'components/app-more-menu',
    'components/app-nav-bar',
    'components/app-tabs',
    // 'components/login-agreement' —— #1478：协议勾选 + 注册引导的展示件，被 index（着陆页）与
    // login（独立登录页）两个模块消费，且要求**同源同文案同视觉** ⇒ 按「多消费、无单一主消费方」
    // 口径落跨切面基础设施（同款先例：`components/app-*` 整族）。登记为 INFRA 而非某模块私有，
    // 是为了让另一页 import 它时**不构成跨模块私有件消费**（那会触发连锁消费者锁）。
    'components/login-agreement',
    // 'components/markdown' —— #2353：四面共用的块级渲染组件（章节 / 内容精选 / 论坛 / AI 气泡），
    // 与 `components/app-*` 同属跨切面基础设施：四模块共用、无单一主消费方。登记为 INFRA 而非某
    // 模块私有，是为了让别的面 import 它时**不构成跨模块私有件消费**（同 login-agreement 的口径）。
    'components/markdown',
    'config',
    'constants',
    'stores',
    'types',
    'uni_modules',
    'utils',
  ],
  /**
   * 单个文件（`api/` 与 `composables/` 里**多消费、无单一主消费方**的那几个；有唯一消费方的域 api
   * 或模块私有 composable 归该模块，见 `MODULES`）。
   * 逐条理由：
   * - `App.uvue` / `main.uts` —— 应用入口，没有模块「拥有」它
   * - `api/auth.uts` —— 鉴权域，4 个模块（forgot-password / login / profile / register）共用
   * - `api/helpers.uts` —— api 层公共小工具（`toNumber` / `toStr` / `toBool` / `errMsg`），5 个模块共用
   * - `api/refreshGate.uts` —— 401 刷新闸门，被 request 层调用，无模块级消费者
   * - `api/request.uts` —— 请求层本体，被全仓 api 层调用，无模块级消费者（#1734 两轴拆分后 583 行，已在 `BUDGET` 内 ⇒ 不再进 `oversized`）
 * - `api/transport.uts` —— #1734 从 request.uts 沉下来的**纯传输层**（请求头构造 / URL 解析 / query 序列化
 *   `buildQuery`·`withQuery`·`mergeQueryParams` / 统一信封解析 `handleStatus` / 日志脱敏 / 网络层报错）。
 *   依赖方向单向（request.uts → transport.uts）；被 api 层间接消费，无模块级消费者 ⇒ 跨切面基础设施
   * - `api/envelope.uts` —— 分页信封归一的**单一出口**（移动端 ADR-0037：getPaged/decodePage/decodeList），被全仓 api 层的分页站点消费，无模块级消费者；与 request 同属跨切面基础设施
   * - `composables/usePagedList.uts` —— 分页列表协议本体（移动端 ADR-0027），跨切面基础设施，
   *   无模块级消费者，预算面归它自己的票。**消费面按现状写，不按愿景写**（#1733 订正：原注释称
   *   「被 20+ 模块的列表页共用」，而彼时 `pages/` 下 grep `usePagedList` 命中 0 —— 20+ 是**待迁移**的
   *   手写载体数（见 `utils/pagedListAdoptionContract.test.js` 的 `HAND_ROLLED_BASELINE`），不是消费方；
   *   现消费方是 `composables/useTopicFeed.uts` 一处，其余列表页仍手写装载协议，逐票迁）
   * - `composables/useLoginProviders.uts` —— #1478 的登录提供方能力探测件：返回「微信登录可用吗」这一
   *   **能力判断**，现被 index（着陆页主 CTA 分叉）消费（login 页的消费面已随 #1879 登录页微信模式
   *   退役而退出）⇒ 落根 `composables/` 中立位置，着陆页 import **同一符号**（票面判据「不是两份实现」）。
   */
  files: [
    'App.uvue',
    'main.uts',
    'api/auth.uts',
    'api/helpers.uts',
    'api/refreshGate.uts',
    'api/request.uts',
    'api/transport.uts',
    'api/envelope.uts',
    'composables/useLoginProviders.uts',
    'composables/usePagedList.uts',
    // 'utils/coursePointsCta.uts' —— #1421（移动端 ADR-0031 决策 7）：课程价格/兑换 CTA 的
    // 展示纯函数单点，被 mall 货架与 courses 详情两个模块消费 ⇒ 按「展示纯函数唯一实现」口径
    // 落 `utils/**`（跨切面基础设施），不归任一模块私有（modules.js 归属规则③的适用面外）。
    'utils/coursePointsCta.uts',
  ],
  /**
   * 基础设施里**已超 600 行、本票不拆**的文件（登记不执法；拆它需要独立票）。
   * 双向对账：① 每个超预算的 infra 文件都必须在这里；② 这里的每一条都必须**真的**超预算 ——
   * 于是它既不是藏身处，也不会留下过期的行（同 `pending` 的口径）。
   *
   * 现测**为空**：#1734 把 `api/request.uts` 从 796 行拆到 583 行（两轴：续期/重试编排留原地，
   * 纯传输沉 `api/transport.uts`），最后一条超预算的跨界文件随之出表。空表不是「判据退役」——
   * 双向对账的判别力由 `modulesDeclarationContract.test.js` E4 的合成探针 + E8/E9 注入取证。
   */
  oversized: [],
};

/**
 * 23 个 `pages/` 模块的声明。
 * 字段顺序统一为：extraDirs → files → extractDirs → crossModuleConsumers → budget → budgetOverrides → maxDepth。
 */
const MODULES = {
  'ai-assistant': {
    /** `components/ai-chat/**` 是 AI 助手的私有拆出物，但它住在 `components/` 而非 `pages/ai-assistant/` */
    extraDirs: ['components/ai-chat'],
    files: [
      'api/aiAssistant.uts',
      'components/ai-chat/ai-chat-badges.uvue',
      'components/ai-chat/ai-chat-bubble.uvue',
      'components/ai-chat/ai-chat-diagnosis-answer.uvue',
      'components/ai-chat/ai-chat-diagnosis-guide.uvue',
      'components/ai-chat/ai-chat-custom-form.uvue',
      'components/ai-chat/ai-chat-drawer-left.uvue',
      'components/ai-chat/ai-chat-image-tray.uvue',
      'components/ai-chat/ai-chat-input.uvue',
      'components/ai-chat/ai-chat-model-picker.uvue',
      'components/ai-chat/ai-chat-nav.uvue',
      'components/ai-chat/ai-chat-pro-sheet.uvue',
      'components/ai-chat/ai-chat-sources.uvue',
      'composables/useAiChat.uts',
      'composables/useAiImagePicker.uts',
      'composables/useDiagnosisGuide.uts',
      'composables/useDiagnosisCodeHint.uts',
      'composables/useAiModelSelection.uts',
      'composables/useAiPro.uts',
      'pages/ai-assistant/ai-assistant-constants.uts',
      'pages/ai-assistant/ai-assistant.uvue',
      'pages/ai-assistant/ai-settings.uvue',
      'pages/ai-assistant/custom-models.uvue',
    ],
    extractDirs: ['components/ai-chat'],
    /**
     * ADR-0023 ③ 记 `search` 为 `components/ai-chat/**` 的跨模块消费者；
     * 实测（本文件落笔时）`pages/search/search.uvue` 只 import `components/app-chip` 与
     * `components/app-empty-state`，**未引用 ai-chat 任何文件** ⇒ 登记面照实测写 `[]`。
     * 决策意图由对账兜底：`search` 真的接线那天，`consumerFacts().unregistered` 会判红并要求登记
     * （不拿一条假声明去保真）。
     *
     * #1942：旧积分商城页曾消费 `composables/useAiPro.uts` 的 `AI_PRO_SKU`
     * （兑换成功后的落点判定与 AI 专业版能力门同一个 SKU，不许各写一份字面量）；该页已在 #2621 T5
     * 下线，`AI_PRO_SKU` 的消费者只剩 mall 的 useMall.uts（#2617 T1）——points 保留登记是因为
     * `pages/points/composables/usePointsGoodsDetail.uts` 同引它。
     */
    crossModuleConsumers: ['points', 'mall'],
    /** 超预算：ai-assistant.uvue / api/aiAssistant.uts 633（ai-settings 583 已进预算，#1732 摘走设置读写与归一化；ai-feature 606 已随 #2593 退役） */
    budget: 'pending',
    budgetOverrides: {},
    maxDepth: MAX_DEPTH,
  },

  courses: {
    extraDirs: [],
    files: [
      'api/course.uts',
      'pages/courses/chapter-view.uvue',
      'pages/courses/components/chapter-file-list.uvue',
      'pages/courses/components/chapter-markdown.uvue',
      'pages/courses/components/chapter-nav.uvue',
      'pages/courses/components/course-chapter-list.uvue',
      'pages/courses/components/course-cover-section.uvue',
      'pages/courses/components/course-info-grid.uvue',
      'pages/courses/components/course-material-list.uvue',
      'pages/courses/components/course-tab-bar.uvue',
      'pages/courses/components/course-progress-section.uvue',
      'pages/courses/composables/useChapterStudy.uts',
      'pages/courses/course-detail.uvue',
      'pages/courses/courses.uvue',
    ],
    extractDirs: ['pages/courses/components', 'pages/courses/composables'],
    // #1422：dashboard 首页课程区接真实数据 ⇒ 消费本域 `api/course.uts`（getCourseListApi 热门口径）
    // #1947：profile 收藏页「题目」二级类别栏要题库类别字典 ⇒ 消费 `api/course.uts` 的 getTagsApi
    //   （题库标签接口的既有家；没有第二处可去，不为此新开模块）。
    crossModuleConsumers: ['dashboard', 'jobs', 'mall', 'practice', 'profile'],
    budget: BUDGET,
    budgetOverrides: {
      // #3164（适老化批 1）：每页首节点新增 page-meta 使本页从 599 行到 601 行，属 ADR-0023 ⑤ 说的「样式型超限」——不拆页、只把
      // 例外摆到表上；覆盖值钉在实况（601 行），再长一行就红。
      // #3166（适老化批 3）：本页 11 处字号声明加 calc 覆盖层 ⇒ 601 → 620 行，同一口径只抬覆盖值。
      'pages/courses/courses.uvue': {
        budget: 620,
        reason: '适老化 calc 覆盖层（MP-only 段）叠加在既有样式块之后，行数随本页 font-size/line-height 处数线性增长',
        issue: '#3166',
      },
    },
    maxDepth: MAX_DEPTH,
  },

  dashboard: {
    /**
     * #1395：cert-selector 是共享领域件，住 `components/` 而非模块目录；
     * #2907：证件选择只剩整页一条路径 ⇒ 首页不再挂它，本域归属随消费面移到 `guide`
     * （首页只读当前证件显示，不再有选证交互面）。
     */
    extraDirs: [],
    files: [
      'api/credential.uts',
      'api/featured.uts',
      'api/notification.uts',
      'pages/dashboard/components/dashboard-continue-card.uvue',
      'pages/dashboard/components/dashboard-course-section.uvue',
      'pages/dashboard/components/dashboard-menu-grid.uvue',
      'pages/dashboard/components/dashboard-news-section.uvue',
      'pages/dashboard/composables/use-dashboard-credential.uts',
      'pages/dashboard/composables/use-dashboard-feeds.uts',
      'pages/dashboard/dashboard.uvue',
    ],
    extractDirs: ['pages/dashboard/components', 'pages/dashboard/composables'],
    /**
     * 两侧登记在此合并（#1401 / #1402 都改过这一行）：
     * - `guide` 自 #1395 起消费 `api/credential.uts` 与 `components/cert-selector/`（引导页选证单源化）；
     *   #2907 起它是**唯一**消费面（首页浮层退役），故 cert-selector 的模块归属也落在 `guide`；
     * - `profile` 随 #1396 删除 credential-switch.uvue 退出消费者面（它曾是 profile 消费
     *   `api/credential.uts` 的唯一接线；A9 实测面对账逼登记诚实）。
     * - `jobs` 自票 1945 起消费 `api/credential.uts`（职位广场证件筛选组的选项=证件字典单源）。
     * - `exam-info` 自票 1940 起消费 `api/featured.uts`（考情资讯页接内容精选，与 `featured` 同一条；
     *   登记口径见本文件头 ①「该域有既有模块契约 ⇒ 归该契约模块」）。
     * - `profile` 自票 1947 起重回消费者面：收藏页「题目」的二级类别栏按定案要「字典 + 当前证件」，
     *   `getTagsApi(credentialId)` 的证件由 `getCurrentCredentialApi()` 取（与练习页同口径）。
     *   ⚠️ 上面 #1396 那条是**历史实测**（当时唯一接线随 credential-switch 删除），不是禁令；
     *   这次是新增接线，登记照实。
     */
    crossModuleConsumers: ['courses', 'featured', 'forum', 'mall', 'notifications', 'practice', 'guide', 'search', 'jobs', 'exam-info', 'profile'],
    budget: BUDGET,
    budgetOverrides: {},
    maxDepth: MAX_DEPTH,
  },

  exam: {
    extraDirs: [],
    files: [
      'api/mockExam.uts',
      'pages/exam/components/exam-action-bar.uvue',
      'pages/exam/components/exam-question-card.uvue',
      'pages/exam/components/exam-result-detail-list.uvue',
      'pages/exam/components/exam-result-summary.uvue',
      'pages/exam/composables/useMockExamResult.uts',
      'pages/exam/composables/useMockExamSession.uts',
      'pages/exam/mock-exam-result.uvue',
      'pages/exam/mock-exam.uvue',
    ],
    extractDirs: ['pages/exam/components', 'pages/exam/composables'],
    crossModuleConsumers: ['profile'],
    budget: BUDGET,
    budgetOverrides: {},
    maxDepth: MAX_DEPTH,
  },

  'exam-info': {
    extraDirs: [],
    files: ['pages/exam-info/exam-info.uvue'],
    extractDirs: [],
    crossModuleConsumers: [],
    budget: BUDGET,
    budgetOverrides: {},
    maxDepth: MAX_DEPTH,
  },

  featured: {
    /** #2977：docx 正文块渲染件是精选详情页的私有拆出物（挂载点只在本域详情页） */
    extraDirs: ['components/docx'],
    files: [
      'components/docx/docx-blocks.uvue',
      'pages/featured/featured-detail.uvue',
      'pages/featured/featured-list.uvue',
    ],
    extractDirs: ['components/docx'],
    /** 消费 `dashboard` 的 `api/featured.uts`（登记在 dashboard 的消费者面） */
    crossModuleConsumers: [],
    budget: BUDGET,
    budgetOverrides: {
      // #3166（适老化批 3）：详情页 3 处字号加 calc 覆盖层 ⇒ 600 → 603 行，属 ADR-0023 ⑤ 的「样式型超限」——
      // 不拆页、只把例外摆到表上；覆盖值钉在实况（603 行），再长一行就红。
      'pages/featured/featured-detail.uvue': {
        budget: 603,
        reason: '适老化 calc 覆盖层（MP-only 段）叠加在既有样式块之后，行数随本页 font-size/line-height 处数线性增长',
        issue: '#3166',
      },
    },
    maxDepth: MAX_DEPTH,
  },

  'forgot-password': {
    extraDirs: [],
    files: [
      'pages/forgot-password/composables/useForgotPasswordForm.uts',
      'pages/forgot-password/forgot-password.uvue',
    ],
    extractDirs: ['pages/forgot-password/composables'],
    crossModuleConsumers: [],
    /** T12 手术（#650）：forgot-password.uvue 675→437（状态与动作下沉模块私有 composable）⇒ 执法面随之上线（原为「超预算 676」的 pending） */
    budget: BUDGET,
    budgetOverrides: {},
    maxDepth: MAX_DEPTH,
  },

  forum: {
    extraDirs: [],
    files: [
      'api/checkin.uts',
      'api/forum.uts',
      'api/forumDto.uts',
      // 'components/forum-wysiwyg-input.uvue' —— #2640：WYSIWYG 输入组件，被发帖页与回复浮层
      // 两个页面共用（跨页共享件，同 components/ai-chat、components/cert-selector 的先例）。
      // 落 components/ 而非 pages/forum/components/：后者是 forum 的 extractDirs，未接线的
      // 新组件会被 A6「拆出物零孤儿」判红；接入在 #2641 / #2642 两票。
      'components/forum-wysiwyg-input.uvue',
      // 'components/forum-wysiwyg-toolbar.uvue' —— #2658：格式工具条从输入区拆出（输入区 553 → 729 行
      // 撞上 600 预算，本票按 ADR-0023 ③「拆而不覆盖」处理）。只被上面那个输入组件消费，
      // 同属跨页共享件的那条家；未落 pages/forum/components/ 的理由同上（A6 零孤儿）。
      'components/forum-wysiwyg-toolbar.uvue',
      // 'components/forum-wysiwyg-image-area.uvue' —— #2689：图片区两态从输入区拆出（输入区 634 行
      // 撞上 600 预算，同 #2658 按 ADR-0023 ③「拆而不覆盖」处理）。纯展示件：列表与计数由宿主给，
      // 动作一律 emit 回去；只被上面那个输入组件消费，家与理由同上。
      'components/forum-wysiwyg-image-area.uvue',
      'composables/useForumImagePicker.uts',
      // 'composables/useWysiwygToolState.uts' —— #2962：工具态状态机（面板开合 / 只读保活 / 选区闸门）
      // 从输入区拆出（输入区撞上 600 预算，同 #2658 / #2689 按 ADR-0023 ③「拆而不覆盖」处理）。
      // 只被 components/forum-wysiwyg-input.uvue 消费：依赖由宿主注入，家与理由同上。
      'composables/useWysiwygToolState.uts',
      // 'composables/useMentionPanelTrigger.uts' —— #3076：@ 面板的输入触发接线（全文 diff 判据的宿主）。
      // 判据本体在 utils/forumMention（共享件）；本件是 forum 私有的有状态接线，浮层已贴 600 预算故拆出。
      'composables/useMentionPanelTrigger.uts',
      // 'composables/usePressable.uts' —— #3306：共享按压原语薄壳（视觉类唯一、平台分叉只在此处）。
      // 跨 forum 列表卡与详情页，但现消费方均属 forum 模块，且后续 #3307–#3311 仍在此域接线，
      // 故按 forum 私有有状态接线登记（判据本体在 utils/forumPressState，属 utils/** 基础设施）。
      'composables/usePressable.uts',
      'composables/useReplyComposer.uts',
      'composables/useReport.uts',
      'composables/useResourcePoints.uts',
      'composables/useTopicDetail.uts',
      'composables/useTopicFeed.uts',
      'pages/forum/check-in.uvue',
      'pages/forum/composables/useForumCreateForm.uts',
      // #3060：帖子详情页的页级动作域（「···」收纳盒的菜单项推导 + 实例唤起）。收纳盒本体是共享件
      // （INFRA 的 components/app-more-menu，#3059），本件是页面侧的推导层——照 #3059
      // useJobDetailActions 的先例，详情页贴 600 预算按 ADR-0023 ③「拆而不覆盖」处理。
      'pages/forum/composables/useForumDetailActions.uts',
      'pages/forum/components/forum-checkin-card.uvue',
      'pages/forum/components/forum-contribution-form.uvue',
      'pages/forum/components/forum-experience-sort-bar.uvue',
      'pages/forum/components/forum-featured-filter.uvue',
      'pages/forum/components/forum-markdown-blocks.uvue',
      'pages/forum/components/forum-markdown-input.uvue',
      // #2973：@ 提及候选列表（只被 forum-reply-panel 消费）。判据与候选集在 utils/forumMention，
      // 本件只摆列表与置灰；落 pages/forum/components/ 是因为它只服务回复浮层、不是跨页共享件。
      'pages/forum/components/forum-mention-list.uvue',
      'pages/forum/components/forum-qa-header.uvue',
      'pages/forum/components/forum-reply-list.uvue',
      // 'pages/forum/components/forum-reply-panel.uvue' —— #2691：回复浮层（遮罩 + 头部 + 输入区 +
      // 底部操作区）从详情页拆出（详情页 653 行撞上 600 预算，按 ADR-0023 ③「拆而不覆盖」处理）。
      // 只被 forum-detail 消费；草稿 / 图片 / 提交态仍由页面 composable 持有，本件只接线与转发。
      'pages/forum/components/forum-reply-panel.uvue',
      'pages/forum/components/forum-report-dialog.uvue',
      'pages/forum/components/forum-resource-panel.uvue',
      'pages/forum/components/forum-square-sort-bar.uvue',
      'pages/forum/components/forum-tab-bar.uvue',
      'pages/forum/components/forum-topic-actions.uvue',
      'pages/forum/components/forum-topic-body.uvue',
      'pages/forum/components/forum-topic-card.uvue',
      'pages/forum/components/forum-topic-header.uvue',
      'pages/forum/forum-create.uvue',
      'pages/forum/forum-detail.uvue',
      'pages/forum/forum.uvue',
    ],
    // 'pages/forum/composables' —— #3060：帖子详情页的页级动作域落此（照 #3059 jobs 的同款先例），
    // 入 extractDirs 让「拆出物零孤儿」也覆盖它（ADR-0023 ④）。
    extractDirs: ['pages/forum/components', 'pages/forum/composables'],
    crossModuleConsumers: ['profile'],
    /**
     * T18 拆分（#1218）后**达标并上线执法**：请求形态 `api/forum.uts` 413 行、响应构造
     * `api/forumDto.uts` 260 行（拆前是同一个 654 行的文件 —— 那是 ADR-0023 的活违例实证：
     * `pages/forum/**` 自身早已达标（最大 583），但那时预算不覆盖域 api）。
     */
    budget: BUDGET,
    budgetOverrides: {
      // #3306：详情页 +5 行（usePressable 导入 1 行、共享 scss 导入 + 空行 2 行、按压展开 2 行含注释），611 → 616 行，
      // 仍是样式/接线型超限（导入共享按压规则不另抄类定义）；覆盖值钉在实况，再长一行就红。
      // #3164（适老化批 1）：calc 覆盖层 6 条 + page-meta 使详情页从 600 行到 611 行，属 ADR-0023 ⑤ 说的「样式型超限」——不拆页、只把
      // 例外摆到表上；覆盖值钉在实况（611 行），再长一行就红。
      'pages/forum/forum-detail.uvue': {
        budget: 621,
        reason: '适老化 calc 覆盖层（MP-only 段）叠加在既有样式块之后；#3308 补回复触发条两枚共享按压接线（+3）；#3311 向回复列表传采纳/取消采纳 loading props（+1）',
        issue: '#3164',
      },
      // 同上：输入件 2 条 calc 覆盖（font-size + line-height）。
      'components/forum-wysiwyg-input.uvue': {
        budget: 621,
        reason: '适老化 calc 覆盖层（MP-only 段）叠加在既有样式块之后；#3308 提示带外层透明 hit 盒接共享按压（+16）',
        issue: '#3164',
      },
      // #3243（适老化 B4）：回复列表 / 回复浮层原有的裸 rpx 站批量转 calc 覆盖层，行数随字体站数线性增长撞上 600；
      // 同属 ADR-0023 ⑤「样式型超限」——不拆件、只把例外摆到表上，覆盖值钉在实况（610 / 613 行），再长一行就红。
      'pages/forum/components/forum-reply-list.uvue': {
        budget: 741,
        reason: '适老化 calc 覆盖层（MP-only 段）叠加在既有样式块之后；#3308 13 枚可点件共享按压与透明 hit 盒接线（含 13 个独立实例、外层包裹）；#3311 采纳/取消采纳 loading 文案 props 与重复点击早退守卫（+8）；#3312 采纳徽章 ✓ 换 PNG 与文字拆行（+14）；#3305 评审修正：v-for 的提及/图片格改按 key 组绑定（+10，每行只亮被按项）',
        issue: '#3243',
      },
      'pages/forum/components/forum-reply-panel.uvue': {
        budget: 672,
        reason: '适老化 calc 覆盖层（MP-only 段）叠加在既有样式块之后；#3308 回复浮层可点件共享按压与透明 hit 盒接线（+52）；#3312 关闭 × 与添加图片 icon 换 PNG（+6）',
        issue: '#3243',
      },
    },
    maxDepth: MAX_DEPTH,
  },

  guide: {
    /** #2907：cert-selector 的唯一挂载点在本域整页（首页浮层退役后由它独占归属） */
    extraDirs: ['components/cert-selector'],
    files: [
      'components/cert-selector/cert-selector.uvue',
      'pages/guide/composables/useChooseCertGuide.uts',
      'pages/guide/composables/useChooseCertSelection.uts',
      'pages/guide/choose-cert.uvue',
    ],
    extractDirs: ['components/cert-selector', 'pages/guide/composables'],
    crossModuleConsumers: [],
    budget: BUDGET,
    budgetOverrides: {},
    maxDepth: MAX_DEPTH,
  },

  index: {
    extraDirs: [],
    files: [
      'pages/index/composables/useLandingLogin.uts',
      'pages/index/index.uvue',
    ],
    extractDirs: ['pages/index/composables'],
    /** #1478 着陆页：协议件与探测件都取跨切面基础设施（见 `INFRA`），本模块无私有件外销 */
    crossModuleConsumers: [],
    budget: BUDGET,
    budgetOverrides: {},
    maxDepth: MAX_DEPTH,
  },

  jobs: {
    extraDirs: [],
    files: [
      'api/job.uts',
      // #3288：岗位列表关键词搜索条 + 页级列表装载（防抖/竞态/分页），归 jobs 模块私有件
      'pages/jobs/components/job-search-bar.uvue',
      'pages/jobs/components/notice-panel.uvue',
      // #3059：职位详情页的页级动作域（收藏往返 + 「···」收纳盒的菜单项推导）从 600 行预算的
      // 详情页拆出（ADR-0023 ③「拆而不覆盖」），只被 job-detail 消费 ⇒ 归 jobs 模块私有件。
      // #3288：岗位列表改为持有该装载器（内部 usePagedList），不再手写分页。
      'pages/jobs/composables/useJobListLoader.uts',
      'pages/jobs/composables/useJobDetailActions.uts',
      'pages/jobs/job-detail.uvue',
      'pages/jobs/job-list.uvue',
    ],
    extractDirs: ['pages/jobs/components', 'pages/jobs/composables'],
    /** 消费 `courses` 的 `api/course.uts`（登记在 courses 的消费者面） */
    crossModuleConsumers: [],
    budget: BUDGET,
    budgetOverrides: {},
    maxDepth: MAX_DEPTH,
  },

  login: {
    extraDirs: [],
    files: [
      'composables/useBiometric.uts',
      'pages/login/composables/useBiometricGate.uts',
      'pages/login/composables/useLoginForm.uts',
      'pages/login/composables/useLandingSplash.uts',
      'pages/login/login.uvue',
    ],
    extractDirs: ['pages/login/composables'],
    crossModuleConsumers: [],
    /** T13 手术（#651）：login.uvue 977→581（表单态下沉 useLoginForm、生物识别门控面单拆 useBiometricGate）⇒ 执法面随之上线（原为「超预算 977」的 pending） */
    budget: BUDGET,
    budgetOverrides: {},
    maxDepth: MAX_DEPTH,
  },

  mall: {
    extraDirs: [],
    files: [
      'pages/mall/components/mall-balance-card.uvue',
      'pages/mall/components/mall-category-sidebar.uvue',
      'pages/mall/components/mall-course-card.uvue',
      'pages/mall/components/mall-float-actions.uvue',
      'pages/mall/components/mall-hot-section.uvue',
      'pages/mall/components/mall-range-filter.uvue',
      'pages/mall/components/mall-shop-card.uvue',
      'pages/mall/composables/useMall.uts',
      'pages/mall/mall.uvue',
    ],
    extractDirs: ['pages/mall/components', 'pages/mall/composables'],
    /** 消费 `courses` 的 `api/course.uts` / `dashboard` 的 `api/credential.uts`（登记在各自所有者） */
    crossModuleConsumers: [],
    budget: BUDGET,
    budgetOverrides: {},
    maxDepth: MAX_DEPTH,
  },

  notifications: {
    extraDirs: [],
    files: ['pages/notifications/notifications.uvue'],
    extractDirs: [],
    /** 消费 `dashboard` 的 `api/notification.uts`（登记在 dashboard 的消费者面） */
    crossModuleConsumers: [],
    budget: BUDGET,
    budgetOverrides: {},
    maxDepth: MAX_DEPTH,
  },

  points: {
    extraDirs: [],
    files: [
      'api/points.uts',
      'pages/points/composables/usePointsExchangeRecords.uts',
      'pages/points/composables/usePointsGoodsDetail.uts',
      'pages/points/points-detail.uvue',
      'pages/points/points-exchange-records.uvue',
      'pages/points/points-goods-detail.uvue',
      'pages/points/points-rules.uvue',
      'pages/points/task-center.uvue',
    ],
    // #2621 T5：旧积分商城页与其私有商品卡随合并页收口下线；余额卡迁入 mall 的组件面
    //（#2617 T1 它曾由两页共用，页下线后只剩合并页一个消费者 ⇒ 归属随消费者走）
    extractDirs: [],
    // #1421：course-detail.uvue 消费 api/points.uts（redeemCoursePointsApi + getPointsBalanceApi，
    // 兑换面单点归详情但动词单点归 points 域 —— 消费者登记在被消费模块，ADR-0023 ③）
    // #2617 T1：mall 的 useMall.uts 也消费 api/points.uts（合并页承载积分商品路的状态层）⇒ 追加 mall。
    crossModuleConsumers: ['profile', 'courses', 'mall'],
    /** #2621 T5：旧积分商城页与其私有商品卡随合并页收口下线（除任务中心外余下文件均 ≤600） */
    budget: BUDGET,
    budgetOverrides: {
      // #3166（适老化批 3）：10 处字号加 calc 覆盖层 ⇒ 600 → 610 行，属 ADR-0023 ⑤ 的「样式型超限」——
      // 不拆页、只把例外摆到表上；覆盖值钉在实况（610 行），再长一行就红。
      'pages/points/task-center.uvue': {
        budget: 610,
        reason: '适老化 calc 覆盖层（MP-only 段）叠加在既有样式块之后，行数随本页 font-size/line-height 处数线性增长',
        issue: '#3166',
      },
    },
    maxDepth: MAX_DEPTH,
  },

  practice: {
    extraDirs: [],
    files: [
      'api/practice.uts',
      'api/questionInteraction.uts',
      'api/realExam.uts',
      'pages/practice/components/practice-banner-card.uvue',
      'pages/practice/components/practice-feature-grid.uvue',
      'pages/practice/components/practice-module-list.uvue',
      'pages/practice/components/practice-stats-bar.uvue',
      'pages/practice/composables/usePracticeComments.uts',
      'pages/practice/composables/usePracticeNotes.uts',
      'pages/practice/composables/usePracticeOverview.uts',
      'pages/practice/composables/usePracticeSession.uts',
      'pages/practice/practice-do.uvue',
      'pages/practice/practice-report.uvue',
      'pages/practice/practice.uvue',
      'pages/practice/real-exam-papers.uvue',
    ],
    extractDirs: ['pages/practice/components', 'pages/practice/composables'],
    // #2464：整卷考试（真题卷 → 考试页带上卷参数即开考）由 exam 模块的 useMockExamSession.uts
    // 调 practice 域的 startPaperExamApi；域 api 归 practice、消费者登记在被消费模块（ADR-0023 ③）
    crossModuleConsumers: ['profile', 'exam'],
    budget: BUDGET,
    budgetOverrides: {},
    maxDepth: MAX_DEPTH,
  },

  profile: {
    extraDirs: [],
    files: [
      'api/favorite.uts',
      /** 票 D 补登记：唯一消费方是 profile（help-center），按归属规则②归本模块 —— 别漏进 INFRA */
      'api/faq.uts',
      /** 票 D 补登记：唯一消费方是 profile（notebook），同 api/faq.uts */
      'api/note.uts',
      /** #1950：唯一消费方是 profile（help-center 反馈入口） */
      'api/feedback.uts',
      'api/student.uts',
      'api/wrongQuestion.uts',
      'pages/profile/components/activity-tab-bar.uvue',
      'pages/profile/components/activity-topic-card.uvue',
      'pages/profile/components/activity-user-card.uvue',
      'pages/profile/components/info-dialog.uvue',
      /** #1949：笔记图片条（列表只读回显 + 编辑器选图），唯一消费方是 profile（notebook） */
      'pages/profile/components/note-image-strip.uvue',
      /** #1950：意见反馈表单（正文 + 图片 + 联系方式），唯一消费方是 profile（help-center） */
      'pages/profile/components/feedback-dialog.uvue',
      'pages/profile/components/profile-user-row.uvue',
      'pages/profile/components/wrong-filter-bar.uvue',
      'pages/profile/components/wrong-question-card.uvue',
      'pages/profile/components/wrong-stats-card.uvue',
      'pages/profile/composables/personal-info-flows.uts',
      // 'pages/profile/credential-switch.uvue' —— #1396 删除：不可达死页（不在 pages.json 路由，
      // 且依赖幻影 export/字段），声明与实现同 PR 摘除；回滚见 git 历史。
      'pages/profile/favorites.uvue',
      'pages/profile/help-center.uvue',
      'pages/profile/mock-exam-records.uvue',
      'pages/profile/notebook.uvue',
      'pages/profile/personal-activity.uvue',
      'pages/profile/personal-info.uvue',
      'pages/profile/practice-records.uvue',
      'pages/profile/profile.uvue',
      'pages/profile/records.uvue',
      'pages/profile/settings.uvue',
      'pages/profile/wrong-questions.uvue',
    ],
    extractDirs: ['pages/profile/components', 'pages/profile/composables'],
    /** jobs 于 #1946 加入：job-detail.uvue 消费本模块的 api/favorite.uts（详情页收藏按钮） */
    /** forum 于 #2521 加入：forum-create 的 scope=feedback 模式消费本模块的 api/feedback.uts（G-09 普通反馈提交） */
    crossModuleConsumers: ['courses', 'dashboard', 'featured', 'forum', 'jobs', 'practice', 'resources', 'resume'],
    /** 达标但贴近上限：`pages/profile/wrong-questions.uvue` 恰 600 行（先例 profileContract 的落袋锁） */
    budget: BUDGET,
    budgetOverrides: {
      // #3164（适老化批 1）：calc 覆盖层 18 条 + page-meta 使帮助中心从 600 行到 623 行，属 ADR-0023 ⑤ 说的「样式型超限」——不拆页、只把
      // 例外摆到表上；覆盖值钉在实况（623 行），再长一行就红。
      'pages/profile/help-center.uvue': {
        budget: 623,
        reason: '适老化 calc 覆盖层（MP-only 段）叠加在既有样式块之后，行数随本页 font-size/line-height 处数线性增长',
        issue: '#3164',
      },
    },
    maxDepth: MAX_DEPTH,
  },

  recruiter: {
    extraDirs: [],
    files: [
      'api/recruit.uts',
      'composables/useRecruiterResumes.uts',
      'pages/recruiter/applications.uvue',
      'pages/recruiter/components/recruiter-filter-drawer.uvue',
      'pages/recruiter/components/recruiter-tab-bar.uvue',
      'pages/recruiter/contacts.uvue',
      'pages/recruiter/home.uvue',
      'pages/recruiter/job-edit.uvue',
      'pages/recruiter/jobs.uvue',
      'pages/recruiter/login.uvue',
      'pages/recruiter/me.uvue',
      'pages/recruiter/resume-detail.uvue',
      'pages/recruiter/resumes.uvue',
    ],
    extractDirs: ['pages/recruiter/components'],
    crossModuleConsumers: [],
    /** 超预算：resume-detail.uvue 685（实测 2026-10-23；api/recruit.uts 已回线内 594，#1735 拆出 DTO） */
    budget: 'pending',
    budgetOverrides: {},
    maxDepth: MAX_DEPTH,
  },

  register: {
    extraDirs: [],
    files: ['pages/register/composables/useRegisterForm.uts', 'pages/register/register.uvue'],
    extractDirs: ['pages/register/composables'],
    crossModuleConsumers: [],
    /** T11 手术（#649）：register.uvue 722→427（状态与动作下沉模块私有 composable）⇒ 执法面随之上线（原为「超预算 723」的 pending） */
    budget: BUDGET,
    budgetOverrides: {},
    maxDepth: MAX_DEPTH,
  },

  resources: {
    extraDirs: [],
    files: [
      'api/contribution.uts',
      'api/material.uts',
      'pages/resources/materials.uvue',
      'pages/resources/my-purchases.uvue',
      'pages/resources/my-uploads.uvue',
    ],
    extractDirs: [],
    /** `courses` 自 #2518 起消费 `api/material.uts`（课程详情「资料」Tab 复用资料列表接口，不另起一份）。 */
    crossModuleConsumers: ['courses', 'forum'],
    budget: BUDGET,
    budgetOverrides: {},
    maxDepth: MAX_DEPTH,
  },

  resume: {
    extraDirs: [],
    files: [
      'api/resume.uts',
      'pages/resume/components/resume-progress-card.uvue',
      'pages/resume/composables/useResumeEdit.uts',
      'pages/resume/resume-attach.uvue',
      'pages/resume/resume-edit.uvue',
      'pages/resume/resume.uvue',
    ],
    extractDirs: ['pages/resume/components', 'pages/resume/composables'],
    /** 消费 `profile` 的 `api/student.uts` / `api/favorite.uts`（登记在 profile 的消费者面） */
    /** 被 `recruiter` 的 `job-edit.uvue` 消费 `getPositionsApi`（T3 / ADR-0028：岗位下拉复用岗位字典） */
    crossModuleConsumers: ['recruiter'],
    /** T09 手术（#647）：resume-edit 922→460、模块 7 文件全 ≤600 ⇒ 执法面随之上线（原为「超预算 923」的 pending） */
    budget: BUDGET,
    budgetOverrides: {},
    maxDepth: MAX_DEPTH,
  },

  search: {
    extraDirs: [],
    // #3286：培训分类筛选——分类字典 api 由本模块私有 composable 唯一消费（无第二个消费方，
    // 按归属规则②归 search），筛选状态/重置协议落在本模块 composable。
    files: [
      'api/catalog.uts',
      'api/search.uts',
      'pages/search/composables/useSearchCategoryFilter.uts',
      'pages/search/search.uvue',
    ],
    extractDirs: [],
    /** 消费 `dashboard` 的 `api/credential.uts`（登记在 dashboard 的消费者面） */
    crossModuleConsumers: [],
    /** 超预算：search.uvue 702 */
    budget: 'pending',
    budgetOverrides: {},
    maxDepth: MAX_DEPTH,
  },
};

module.exports = { BUDGET, MAX_DEPTH, MODULES, INFRA };
