/**
 * 论坛搜帖接线契约（#3284，补充行为缝隙）
 *
 * 行为主体（防抖 / 竞态 / 分页 / 失败重试）由 utils/forumSearchBehavior.test.js 真跑
 * useTopicFeed + usePagedList 覆盖；这里只钉「页面接上了、api 真发了、搜索与发帖没混回一条路」。
 */
const path = require('path');

/** 读源码一律经共享读者归一 EOL（ADR-0019）：Windows CRLF 也免疫。 */
const { readText } = require('./utsHarness');
const ROOT = path.join(__dirname, '..');
const read = (rel) => readText(path.join(ROOT, rel));

describe('论坛搜帖接线契约（#3284）', () => {
  const page = read('pages/forum/forum.uvue');
  const feed = read('composables/useTopicFeed.uts');
  const api = read('api/forum.uts');

  it('页面：搜索栏是真输入框（原地输入，不再点进发布），发帖 pill 仍是独立入口', () => {
    expect(page).toMatch(/<input class="res-search-input"[\s\S]{0,240}?@input="onSearchInput"/);
    expect(page).not.toMatch(/class="res-search-input-wrap" @click="onCreate"/);
    expect(page).toMatch(/class="create-pill-hit"[\s\S]{0,120}?@click="onCreate"/);
  });

  it('页面：搜索框对全部 tab 保留（经验 tab 也有搜索入口），发帖 pill 仍按 currentTab 隐藏', () => {
    // #3283 评审 M1：搜索栏容器不带 tab 条件；只有发帖 pill 因「学员不能自称考经」按 currentTab 隐藏
    expect(page).toMatch(/<view class="res-search-bar">/);
    expect(page).not.toMatch(/v-if="currentTab !== 'experience'" class="res-search-bar"/);
    expect(page).toMatch(/v-if="currentTab !== 'experience'" class="create-pill-hit"[\s\S]{0,120}?@click="onCreate"/);
  });

  it('页面：搜索结果原地替换 tab 列表，卡片吃 searchTopics，触底走搜索分页', () => {
    expect(page).toMatch(/<scroll-view v-if="searchActive"[\s\S]{0,200}?@scrolltolower="onSearchLoadMore"/);
    expect(page).toMatch(/v-for="\(item, idx\) in searchTopics"/);
  });

  it('页面：失败态可见错误与重试，且不落成「没有找到」空态', () => {
    expect(page).toMatch(/v-if="searchFailed" class="search-error"/);
    expect(page).toContain('搜索帖子失败');
    expect(page).toMatch(/class="search-retry-hit" @click="onSearchRetry"/);
  });

  it('api：keyword 走独立查询参数（标题或正文命中），空白不传', () => {
    expect(api).toContain("keyword : string = ''");
    expect(api).toContain('const hit = keyword.trim()');
    expect(api).toContain("params['keyword'] = hit");
  });

  it('composable：搜索态对外可接线（防抖常量 / 结果字段 / 销毁动作）', () => {
    expect(feed).toContain('export const FORUM_SEARCH_DEBOUNCE_MS = 300');
    expect(feed).toContain('searchTopics : Ref<ForumTopic[]>');
    expect(feed).toContain('onKeywordInput : (text : string) => void');
    expect(feed).toContain('dispose : () => void');
    expect(feed).toMatch(/getForumTopicsApi\(page, pageSize, 'all', 'latest', 'desc', '', '', '', '', activeKeyword\)/);
  });
});
