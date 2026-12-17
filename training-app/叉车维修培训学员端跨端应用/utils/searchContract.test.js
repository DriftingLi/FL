/**
 * 全局搜索升级契约测试（#979：M1–M6 + 章节分区）
 *
 * 钉住的是「行为在源码里的落点」——页面与 api 的接线、以及几条**曾经真实出错**的口径：
 * - M1 落点：五分区都必须有可打开的落点，且不得回退成 toast 死链
 * - M2 入口：dashboard 顶部栏必须有搜索入口
 * - M3 封装与 token：搜索页只用既有 token；被引用的组件必须声明 lang="scss"
 *   且**变量名在 uni.scss 里真实存在**（app-chip/app-empty-state 曾用 $text-placeholder
 *   这类不存在的名字 ⇒ 声明被静默丢弃）
 * - M4 呈现：snippet 投影与高亮、命中位置标注、历史单条删除
 * - M5 竞态与丢页：请求序号 + 只在成功时推进页码
 * - M6 口径：搜索是公开路由且**没有** OptionalAuth（router.go:89-91）⇒ 必须显式传 credential_id
 */
/** harness：读取层归一 + 模块归属面（ADR-0023 票 C 起，本文件不再自建 ROOT / read） */
const h = require('./contractHarness');
const ROOT = h.ROOT;
const read = h.read;

const SEARCH_PAGE = read('pages/search/search.uvue');
const SEARCH_API = read('api/search.uts');
const CATALOG_API = read('api/catalog.uts');
const SEARCH_TYPES = read('types/search.uts');
const SEARCH_DISPLAY = read('utils/searchDisplay.uts');
const DASHBOARD = read('pages/dashboard/dashboard.uvue');
const PRACTICE_DO = read('pages/practice/practice-do.uvue');
const PRACTICE_SESSION = read('pages/practice/composables/usePracticeSession.uts');
const PRACTICE_API = read('api/practice.uts');

/** 取 <style> 块（含 lang 属性行） */
function styleBlock(src) {
  const start = src.indexOf('<style');
  return start < 0 ? '' : src.slice(start);
}

/** 取源码里引用的 SCSS 变量名（去重） */
function scssVars(src) {
  return [...new Set((styleBlock(src).match(/\$[a-z][a-z0-9-]*/g) || []))];
}

describe('M1 落点：每条结果都能打开（ADR-0049 决策 2）', () => {
  it('页面不再有「开发中」toast 死链', () => {
    expect(SEARCH_PAGE).not.toContain('资料详情开发中');
    expect(SEARCH_PAGE).not.toContain('题目详情开发中');
    expect(SEARCH_PAGE).not.toContain('页面开发中');
  });

  it('落点收敛到 utils/searchDisplay.searchItemPath 单点', () => {
    expect(SEARCH_PAGE).toContain("import { splitHighlight, searchItemPath");
    expect(SEARCH_PAGE).toContain('const url = searchItemPath(item)');
    expect(SEARCH_PAGE).toContain('uni.navigateTo({ url: url })');
  });

  it('章节分区被真正消费（此前 SearchResult 类型里没有 chapters ⇒ 全部 tab 静默丢掉整个分区）', () => {
    expect(SEARCH_TYPES).toContain('chapters : SearchCategoryResult');
    expect(SEARCH_PAGE).toContain("{ label: '章节', value: 'chapter' }");
    expect(SEARCH_PAGE).toContain("sectionLabel('chapter')");
    expect(SEARCH_API).toContain("data['chapters']");
  });
});

describe('M2 入口：dashboard 顶部栏有搜索', () => {
  it('dashboard 顶部栏保留搜索入口且指向搜索页，快捷宫格不重复入口', () => {
    expect(DASHBOARD).toContain('@click="onHeaderSearch"');
    expect(DASHBOARD).toContain("url: '/pages/search/search'");
    const menu = read('pages/dashboard/components/dashboard-menu-grid.uvue');
    expect(menu).not.toContain("title: '全局搜索'");
    expect(menu).not.toContain("path: '/pages/search/search'");
  });

  it('题库页入口保留、商城页已是页内搜索（#3285）', () => {
    expect(read('pages/practice/practice.uvue')).toContain("'/pages/search/search'");
    const mall = read('pages/mall/mall.uvue');
    expect(mall).toContain('@search="onOpenSearch"');
    expect(mall).not.toContain("'/pages/search/search'");
  });
});

describe('M3 封装层与 token 化', () => {
  it('搜索页使用既有组件（app-chip / app-empty-state）', () => {
    expect(SEARCH_PAGE).toContain("from '../../components/app-chip/app-chip.uvue'");
    expect(SEARCH_PAGE).toContain("from '../../components/app-empty-state/app-empty-state.uvue'");
    expect(SEARCH_PAGE).toContain('<AppChip ');
    expect(SEARCH_PAGE).toContain('<AppEmptyState ');
  });

  it('搜索页样式块声明 lang="scss"（否则 SCSS 变量不会被预处理）', () => {
    expect(styleBlock(SEARCH_PAGE)).toMatch(/<style lang="scss">/);
  });

  it('样式块内零裸 hex（色值一律走 token；本轮起收紧成硬断言）', () => {
    // #3165：覆盖层注释里的票号（形如 #3165）不是色值 —— 先剥掉 CSS 块注释再扫，判据仍对真声明生效。
    const decls = styleBlock(SEARCH_PAGE).replace(/\/\*[\s\S]*?\*\//g, '');
    const hex = decls.match(/#[0-9a-fA-F]{3,8}\b/g) || [];
    expect(hex).toEqual([]);
  });

  it('视觉语言对齐既有页面：主色 header + 主色状态栏 + 淡蓝画布（course-detail / featured-list 同款写法）', () => {
    const style = styleBlock(SEARCH_PAGE);
    expect(style).toMatch(/\.status-bar\s*\{[^}]*background-color:\s*\$primary-color/);
    expect(style).toMatch(/\.search-header\s*\{[^}]*background-color:\s*\$primary-color/);
    expect(SEARCH_PAGE).toContain('class="search-cancel"');
    expect(style).toMatch(/\.search-page\s*\{[^}]*background-color:\s*\$bg-tint/);
  });

  it('初始态提供真实的最近搜索与现有业务分类入口，不伪造热门搜索', () => {
    expect(SEARCH_PAGE).toContain('最近搜索');
    expect(SEARCH_PAGE).toContain('搜索内容');
    expect(SEARCH_PAGE).toContain('onCategoryClick(category.value)');
    expect(SEARCH_PAGE).toContain('category.icon');
    expect(SEARCH_PAGE).toContain('/static/tabbar/course.png');
    expect(SEARCH_PAGE).toContain('https://cdn.gdyidao.cn/app-assets/search/answer-card.png');
    expect(SEARCH_PAGE).toContain('https://cdn.gdyidao.cn/app-assets/search/star.png');
    expect(SEARCH_PAGE).toContain('/static/tabbar/forum.png');
    expect(SEARCH_PAGE).toMatch(/if \(value == 'course'\) \{\s*uni\.switchTab\(\{ url: '\/pages\/courses\/courses' \}\)/);
    expect(SEARCH_PAGE).toMatch(/if \(value == 'topic'\) \{\s*uni\.switchTab\(\{ url: '\/pages\/forum\/forum' \}\)/);
    expect(SEARCH_PAGE).toContain("'/pages/practice/practice'");
    expect(SEARCH_PAGE).toContain("'/pages/featured/featured-list'");
    expect(SEARCH_PAGE).not.toContain('热门搜索');
  });

  it('历史和分类列表使用稳定业务 key', () => {
    expect(SEARCH_PAGE).toContain('v-for="kw in searchHistory" :key="kw"');
    expect(SEARCH_PAGE).toContain(':key="category.value"');
  });

  it('新关键词搜索开始前先清空旧结果', () => {
    const start = SEARCH_PAGE.indexOf('async function onSearch()');
    const end = SEARCH_PAGE.indexOf('function onLoadMore()', start);
    const onSearch = SEARCH_PAGE.slice(start, end);
    expect(onSearch).toContain('allResult.value = emptySearchResult()');
    expect(onSearch).toContain('typedResult.value = emptyPagedResult()');
  });

  it('分区标题不使用装饰竖条或浅色标题底', () => {
    expect(SEARCH_PAGE).not.toContain('class="section-accent"');
    const style = styleBlock(SEARCH_PAGE);
    expect(style).not.toMatch(/\.section-header\s*\{[^}]*background-color:/);
    expect(style).not.toContain('.section-accent');
  });

  it('结果行不重复增加右箭头装饰', () => {
    expect(SEARCH_PAGE).not.toContain('item-arrow');
  });

  it('触摸区达标：清空 ✕ 与历史删除 ✕ 的命中区 88rpx（44px，AGENTS 下限）', () => {
    const style = styleBlock(SEARCH_PAGE);
    expect(style).toMatch(/\.search-clear\s*\{[^}]*height:\s*88rpx/);
    expect(style).toMatch(/\.history-clear\s*\{[^}]*min-width:\s*88rpx/);
    expect(style).toMatch(/\.history-clear\s*\{[^}]*height:\s*88rpx/);
    expect(style).toMatch(/\.history-tag-text\s*\{[^}]*min-width:\s*88rpx/);
    expect(style).toMatch(/\.history-tag-text\s*\{[^}]*height:\s*88rpx/);
    expect(style).toMatch(/\.history-tag-delete\s*\{[^}]*width:\s*88rpx/);
    expect(style).toMatch(/\.history-tag-delete\s*\{[^}]*height:\s*88rpx/);
  });

  it('uvue 无 :last-child ⇒ 末行去分隔线由模板显式加类', () => {
    expect(SEARCH_PAGE).toContain("'result-item--last': idx == section.items.length - 1");
    expect(SEARCH_PAGE).toContain("'result-item--last': idx == typedResult.items.length - 1");
    expect(styleBlock(SEARCH_PAGE)).toMatch(/\.result-item--last\s*\{[^}]*border-bottom-width:\s*0/);
  });

  it('选中档位「底色不变 + 深色加粗字」（app-chip），未选中用浅灰底', () => {
    // #979 原判据是「主色实底 + 反白」；#2509 R2 冲突 10 依原型 807:2035/807:2190 翻案为
    // 「两态同为 #F5F5F5 底、选中改深色加粗字」，故断言随裁定翻面（#2516 B0 落地）。
    const chip = read('components/app-chip/app-chip.uvue');
    expect(chip).toMatch(/\.app-chip--active\s*\{[^}]*background-color:\s*\$bg-color/);
    expect(chip).toMatch(/\.app-chip-text--active\s*\{[^}]*color:\s*\$text-color[;,]/);
    expect(chip).toMatch(/\.app-chip\s*\{[^}]*background-color:\s*\$bg-color/);
    expect(chip).not.toMatch(/\.app-chip--active\s*\{[^}]*color-\s*\$primary-color/);
  });

  const TOKEN_FILES = {
    'pages/search/search.uvue': SEARCH_PAGE,
    'components/app-chip/app-chip.uvue': read('components/app-chip/app-chip.uvue'),
    'components/app-empty-state/app-empty-state.uvue': read('components/app-empty-state/app-empty-state.uvue'),
  };

  it.each(Object.entries(TOKEN_FILES))('%s 引用的 $变量在 uni.scss 里都存在', (rel, src) => {
    const uni = read('uni.scss');
    const missing = scssVars(src).filter((v) => !uni.includes(v + ':'));
    expect(missing).toEqual([]);
  });

  it.each(Object.entries(TOKEN_FILES))('%s 的样式块声明 lang="scss"', (rel, src) => {
    expect(styleBlock(src)).toMatch(/<style lang="scss">/);
  });
});

describe('M4 呈现：投影 + 高亮 + 命中标注 + 历史单条删除', () => {
  it('标题与片段都走高亮切段；普通段按所在行给色（两套 plain 类，避免把片段染成标题色）', () => {
    expect(SEARCH_PAGE).toContain('itemTitleSegments(item)');
    expect(SEARCH_PAGE).toContain('itemSnippetSegments(item)');
    expect(SEARCH_PAGE).toContain(":class=\"seg.hit ? 'item-hl' : 'item-title-plain'\"");
    expect(SEARCH_PAGE).toContain(":class=\"seg.hit ? 'item-hl' : 'item-summary-plain'\"");
    const style = styleBlock(SEARCH_PAGE);
    expect(style).toContain('.item-hl');
    expect(style).toMatch(/\.item-summary-plain\s*\{[^}]*color:\s*\$text-color-secondary/);
  });

  it('题目行不重复渲染同一句话：主行用 itemPrimaryText，第二行由 showSnippet 把关', () => {
    expect(SEARCH_PAGE).toContain('itemPrimaryText');
    expect(SEARCH_PAGE).toContain('shouldShowSnippet(item)');
    expect(SEARCH_PAGE).toContain('function showSnippet(item : SearchItem) : boolean');
    expect(SEARCH_DISPLAY).toContain('export function itemPrimaryText');
    expect(SEARCH_DISPLAY).toContain('export function shouldShowSnippet');
    // 第二行必须用 showSnippet 把关，不得退回「只看文本非空」
    expect(SEARCH_PAGE).not.toContain('v-if="itemSnippetText(item).length > 0"');
  });

  it('片段投影走 utils/searchDisplay.displaySnippet（snippet 优先、summary 兜底）', () => {
    expect(SEARCH_PAGE).toContain('return displaySnippet(item)');
    expect(SEARCH_DISPLAY).toContain('export function displaySnippet');
  });

  it('命中在回复时标注（否则点进去找不到关键词）', () => {
    expect(SEARCH_PAGE).toContain('itemHitLabel(item)');
    expect(SEARCH_DISPLAY).toContain("if (hitField == 'reply') return HIT_REPLY_LABEL");
  });

  it('结果携带封面时渲染缩略图（cover 此前完全未消费）', () => {
    expect(SEARCH_PAGE).toContain('v-if="item.cover.length > 0"');
    expect(styleBlock(SEARCH_PAGE)).toContain('.item-cover');
  });

  it('搜索历史与 Web 同口径：上限 10 / 去重前置 / 单条删除 / 清空', () => {
    expect(SEARCH_PAGE).toContain('const HISTORY_MAX = 10');
    expect(SEARCH_PAGE).toContain("searchHistory.value.filter((s : string) : boolean => s != kw)");
    expect(SEARCH_PAGE).toContain('function onRemoveHistory(kw : string) : void');
    expect(SEARCH_PAGE).toContain('@click="onRemoveHistory(kw)"');
    expect(SEARCH_PAGE).toContain('function onClearHistory() : void');
  });
});

describe('M5 竞态与丢页', () => {
  it('请求序号守卫：旧响应回来直接丢弃', () => {
    expect(SEARCH_PAGE).toContain('let searchSeq = 0');
    expect(SEARCH_PAGE).toContain('const seq = searchSeq + 1');
    expect(SEARCH_PAGE).toContain('if (seq != searchSeq) return');
  });

  it('页码只在请求成功后才推进（不再 page++ 后请求，失败即静默丢一页）', () => {
    expect(SEARCH_PAGE).not.toMatch(/page\.value\s*\+\+/);
    expect(SEARCH_PAGE).toContain('page.value = requestPage');
    const from = SEARCH_PAGE.indexOf('function onLoadMore()');
    const body = SEARCH_PAGE.slice(from, SEARCH_PAGE.indexOf('\n\t}', from));
    expect(body).toContain('runSearch(page.value + 1, true)');
    expect(body).not.toContain('page.value =');
  });

  it('loading 只由最新一次请求收口（旧响应回来不改 loading）', () => {
    expect(SEARCH_PAGE).toContain('if (seq == searchSeq) loading.value = false');
  });
});

describe('M6 证件分区：公开路由必须显式传 credential_id', () => {
  it('api/search.uts 下发 credential_id，且只在 >0 时下发', () => {
    expect(SEARCH_API).toContain("params['credential_id'] = credentialId.toString()");
    expect(SEARCH_API).toContain('if (credentialId > 0)');
  });

  it('两个出口都接受并透传证件', () => {
    expect(SEARCH_API).toMatch(
      /export function searchAllApi\(keyword : string, credentialId : number = 0, categoryId : number = 0\)/,
    );
    expect(SEARCH_API).toMatch(
      /export function searchByTypeApi\(keyword : string, type : string, page : number = 1, pageSize : number = 20, credentialId : number = 0, categoryId : number = 0\)/,
    );
  });

  it('页面解析当前证件并随请求下发（含首次搜索前的就绪等待）', () => {
    expect(SEARCH_PAGE).toContain('getCurrentCredentialApi');
    expect(SEARCH_PAGE).toContain('function ensureCredential() : Promise<void>');
    expect(SEARCH_PAGE).toContain('await ensureCredential()');
    // 页面级传参点用自解释名 browseCredentialId（#1107 对齐根仓 #1106 的意图拆名）
    expect(SEARCH_PAGE).toContain('searchAllApi(kw, browseCredentialId.value, selectedCategoryId.value)');
    expect(SEARCH_PAGE).toContain(
      'searchByTypeApi(kw, tab.value, requestPage, pageSize.value, browseCredentialId.value, selectedCategoryId.value)',
    );
  });

  it('onShow 重新解析证件（跟随证件切换，不吃上一个证件的分区结果）', () => {
    expect(SEARCH_PAGE).toContain('credentialRefresh = loadCredential()');
    expect(SEARCH_PAGE).toMatch(/onShow\(\(\) : void => \{/);
  });
});

/* #3286 培训分类：字典来自公开接口，筛选条常驻，未选分类 = 全部分类，只有明确分类才下发 category_id */
describe('培训分类筛选（#3286）', () => {
  it('搜索出口只在明确分类时下发 category_id', () => {
    expect(SEARCH_API).toContain("params['category_id'] = categoryId.toString()");
    expect(SEARCH_API).toContain('if (categoryId > 0)');
  });

  it('分类字典走公开接口 /catalog/categories', () => {
    expect(CATALOG_API).toContain("getMapped<TrainingCategory[]>('/catalog/categories'");
  });

  it('页面常驻「培训分类」筛选条，占位符改为搜索您要查找的内容', () => {
    expect(SEARCH_PAGE).toContain('培训分类');
    expect(SEARCH_PAGE).toContain('categoryOptions');
    expect(SEARCH_PAGE).toContain('onCategoryFilterChange');
    expect(SEARCH_PAGE).toContain('placeholder="搜索您要查找的内容"');
  });

  it('切换分类回「全部」类型与第 1 页，并清空分区总数', () => {
    expect(SEARCH_PAGE).toContain('activeTypeIdx.value = plan.activeTypeIdx');
    expect(SEARCH_PAGE).toContain('allResult.value = emptySearchResult()');
  });

  it('已搜索过才重搜（未搜索只更新选择）', () => {
    expect(SEARCH_PAGE).toContain('categoryFilter.selectCategory(nextId, hasSearched.value)');
    expect(SEARCH_PAGE).toContain('if (plan.shouldSearchAgain)');
  });
});

describe('契约字段：移动端不再漏消费后端新增字段', () => {
  it('types/search.uts 登记 snippet / hit_field / parent_id', () => {
    expect(SEARCH_TYPES).toContain('snippet : string');
    expect(SEARCH_TYPES).toContain('hit_field : string');
    expect(SEARCH_TYPES).toContain('parent_id : number');
  });

  it('api/search.uts 映射这三个字段（漏映射 = 静默丢字段）', () => {
    expect(SEARCH_API).toContain("snippet: toStr(obj['snippet'])");
    expect(SEARCH_API).toContain("hit_field: toStr(obj['hit_field'])");
    expect(SEARCH_API).toContain("parent_id: toNumber(obj['parent_id'])");
  });
});

describe('题目落点：复用练习单题栈（ADR-0049 决策 4 / Web #983 同构）', () => {
  it('api/practice.uts 有按 id 取题，走 mapper-callback 出口', () => {
    expect(PRACTICE_API).toContain('export function getQuestionByIdApi(questionId : number) : Promise<Question>');
    expect(PRACTICE_API).toContain("getMapped<Question>('/question-bank/questions/' + questionId.toString()");
  });

  it('composable 有 single 模式：取单题、提交按 free 记账、不落进度', () => {
    expect(PRACTICE_SESSION).toContain("if (mode == 'single')");
    expect(PRACTICE_SESSION).toContain('const one = await getQuestionByIdApi(questionId)');
    expect(PRACTICE_SESSION).toContain("practice_type: mode == 'single' ? 'free' : mode");
    expect(PRACTICE_SESSION).toContain("if (mode != 'free' && mode != 'single')");
  });

  it('页面读 question_id 并切到单题形态：无答题卡 / 无交卷 / 有回题库出口', () => {
    expect(PRACTICE_DO).toContain("const qidParam = options['question_id']");
    expect(PRACTICE_DO).toContain("mode.value = 'single'");
    expect(PRACTICE_DO).toContain('v-if="session.showAnswerCard.value && !isSingle"');
    expect(PRACTICE_DO).toContain('v-if="session.showSummary.value && !isSingle"');
    expect(PRACTICE_DO).toContain('@click="onGoPractice"');
  });
});

describe('搜索页与 api 的零直发请求纪律', () => {
  it('页面不直接 uni.request', () => {
    expect(SEARCH_PAGE).not.toMatch(/uni\.request\s*\(/);
  });

  it('页面不自己拼 query 串（query 序列化单点在 request 层）', () => {
    expect(SEARCH_PAGE).not.toContain('encodeURIComponent');
  });
});
