/**
 * forum 搜帖（#3284）· 行为级测试。
 *
 * 票面要求搜索「只有跑起来才看得见」的三件事：
 *   ① 防抖：连续输入只发最后一发，300ms 前一个请求都不发；
 *   ② 跨 tab：搜索请求不带当前 tab 的 category / scope / experience 等过滤，只带 keyword；
 *   ③ 清空 / 取消恢复原 tab 列表与分页状态（包括触底游标），失败态可重试。
 *
 * 缝同 topicFeedBehavior：真执行 useTopicFeed.uts + 真 usePagedList.uts，
 * 只注入 Vue 反应式替身、api 桩与 uni 桩；计时器用 jest 假计时器。
 */
const path = require('path');

const { loadUts } = require('./utsHarness');

const FEED_UTS = path.join(__dirname, '..', 'composables', 'useTopicFeed.uts');
const PAGED_UTS = path.join(__dirname, '..', 'composables', 'usePagedList.uts');

const vueStub = () => ({
  ref: (v) => ({ value: v }),
  computed: (fn) => ({ get value() { return fn(); } }),
});

/** 冲掉 promise 微任务（api 桩是可控 deferred，不依赖真实计时器） */
const flush = async () => {
  for (let i = 0; i < 8; i++) {
    await Promise.resolve();
  }
};

function harness(tab = 'square') {
  const calls = [];
  const toasts = [];
  const getForumTopicsApi = (...args) => {
    let resolveFn = null;
    let rejectFn = null;
    const promise = new Promise((resolve, reject) => { resolveFn = resolve; rejectFn = reject; });
    calls.push({ args, resolve: resolveFn, reject: rejectFn });
    return promise;
  };
  const pagedMod = loadUts(PAGED_UTS, { ...vueStub() });
  const feedMod = loadUts(FEED_UTS, {
    ...vueStub(),
    getForumTopicsApi,
    usePagedList: pagedMod.usePagedList,
    uni: { showToast: (opt) => { toasts.push(opt); } },
  });
  const currentTab = { value: tab };
  return {
    api: feedMod.useTopicFeed(currentTab),
    calls,
    toasts,
    currentTab,
    debounceMs: feedMod.FORUM_SEARCH_DEBOUNCE_MS,
  };
}

const page = (items, hasMore = true) => ({ items, total: items.length + (hasMore ? 10 : 0), hasMore });

const SEARCH_ARGS = (keyword, pageNo = 1) => [pageNo, 10, 'all', 'latest', 'desc', '', '', '', '', keyword];

beforeEach(() => {
  jest.useFakeTimers();
});

afterEach(() => {
  jest.useRealTimers();
});

describe('输入防抖与跨 tab 查询', () => {
  it('连续输入只发最后一发：防抖到点前零请求，到点后恰好一次', async () => {
    const h = harness('hot');
    h.api.onKeywordInput('刹');
    h.api.onKeywordInput('刹车');
    h.api.onKeywordInput('刹车 维修');
    jest.advanceTimersByTime(h.debounceMs - 1);
    expect(h.calls.length).toBe(0);
    jest.advanceTimersByTime(1);
    expect(h.calls.length).toBe(1);
    expect(h.calls[0].args).toEqual(SEARCH_ARGS('刹车 维修'));
    h.calls[0].resolve(page([{ id: 1 }]));
    await flush();
    expect(h.api.searchTopics.value).toEqual([{ id: 1 }]);
    expect(h.api.searchActive.value).toBe(true);
    expect(h.api.searchLoading.value).toBe(false);
  });

  it('搜索请求不带当前 tab 过滤（问答 / 广场 / 经验 / 资源都一样）', async () => {
    for (const tab of ['square', 'hot', 'experience', 'resource']) {
      const h = harness(tab);
      // 把 tab 专属筛选都打开：搜索仍必须发空过滤
      h.api.featuredFilter.value = 'true';
      h.api.qaStatus.value = 'resolved';
      h.api.sortField.value = 'hot';
      h.api.sortOrder.value = 'asc';
      h.api.expSort.value = 'hot';
      h.api.onKeywordInput('  保养  ');
      jest.advanceTimersByTime(h.debounceMs);
      expect(h.calls.length).toBe(1);
      expect(h.calls[0].args).toEqual(SEARCH_ARGS('保养'));
      h.calls[0].resolve(page([], false));
      await flush();
      expect(h.api.searchActive.value).toBe(true);
    }
  });

  it('空白关键词不发请求，搜索态不成立', () => {
    const h = harness('square');
    h.api.onKeywordInput('   ');
    jest.advanceTimersByTime(h.debounceMs * 2);
    expect(h.calls.length).toBe(0);
    expect(h.api.searchActive.value).toBe(false);
  });
});

describe('请求序号 / 代际防竞态：旧响应不覆盖新结果', () => {
  it('新输入立刻作废旧结果的展示；旧请求晚到也不得写回', async () => {
    const h = harness('square');
    h.api.onKeywordInput('旧词');
    jest.advanceTimersByTime(h.debounceMs);
    expect(h.calls.length).toBe(1);

    h.api.onKeywordInput('新词'); // 旧请求仍在飞，输入已换
    h.calls[0].resolve(page([{ id: 'old' }]));
    await flush();
    expect(h.api.searchTopics.value).toEqual([]);
    expect(h.api.searchLoading.value).toBe(true);

    jest.advanceTimersByTime(h.debounceMs);
    expect(h.calls.length).toBe(2);
    expect(h.calls[1].args).toEqual(SEARCH_ARGS('新词'));
    h.calls[1].resolve(page([{ id: 'new' }]));
    await flush();
    expect(h.api.searchTopics.value).toEqual([{ id: 'new' }]);

    h.calls[0].resolve(page([{ id: 'old-again' }]));
    await flush();
    expect(h.api.searchTopics.value).toEqual([{ id: 'new' }]);
  });

  it('旧请求失败也不得把新搜索打成失败态', async () => {
    const h = harness('square');
    h.api.onKeywordInput('旧词');
    jest.advanceTimersByTime(h.debounceMs);
    h.api.onKeywordInput('新词');
    jest.advanceTimersByTime(h.debounceMs);
    h.calls[1].resolve(page([{ id: 'new' }], false));
    await flush();
    h.calls[0].reject(new Error('stale boom'));
    await flush();
    expect(h.api.searchFailed.value).toBe(false);
    expect(h.api.searchTopics.value).toEqual([{ id: 'new' }]);
    expect(h.toasts).toEqual([]); // 搜索失败不弹 toast：错误在结果区可见
  });
});

describe('清空 / 取消：恢复原 tab 列表与分页游标', () => {
  it('搜索不改原 tab 的 items / page；清空后触底仍从原第 2 页之后的第 3 页继续', async () => {
    const h = harness('square');
    h.api.loadTopics(true);
    h.calls[0].resolve(page([{ id: 'a' }]));
    await flush();
    h.api.onLoadMore();
    h.calls[1].resolve(page([{ id: 'b' }]));
    await flush();
    expect(h.api.topics.value).toEqual([{ id: 'a' }, { id: 'b' }]);

    h.api.onKeywordInput('刹车');
    jest.advanceTimersByTime(h.debounceMs);
    expect(h.calls.length).toBe(3);
    h.calls[2].resolve(page([{ id: 's' }]));
    await flush();
    expect(h.api.searchTopics.value).toEqual([{ id: 's' }]);
    expect(h.api.topics.value).toEqual([{ id: 'a' }, { id: 'b' }]); // tab 列表未被搜索覆盖

    h.api.clearSearch();
    expect(h.api.searchActive.value).toBe(false);
    expect(h.api.keyword.value).toBe('');
    expect(h.api.searchTopics.value).toEqual([]);
    expect(h.api.topics.value).toEqual([{ id: 'a' }, { id: 'b' }]);
    expect(h.calls.length).toBe(3); // 清空不重拉 tab，分页游标原地保留

    h.api.onLoadMore();
    expect(h.calls.length).toBe(4);
    expect(h.calls[3].args).toEqual([3, 10, 'general', 'latest', 'desc', 'discussion', '', '', '', '']);
    h.calls[3].resolve(page([{ id: 'c' }], false));
    await flush();
    expect(h.api.topics.value).toEqual([{ id: 'a' }, { id: 'b' }, { id: 'c' }]);
  });

  it('取消搜索与清空同效：在飞搜索的晚到响应不会把搜索态带回', async () => {
    const h = harness('square');
    h.api.onKeywordInput('刹车');
    jest.advanceTimersByTime(h.debounceMs);
    h.api.cancelSearch();
    expect(h.api.searchActive.value).toBe(false);
    h.calls[0].resolve(page([{ id: 's' }]));
    await flush();
    expect(h.api.searchTopics.value).toEqual([]);
    expect(h.api.keyword.value).toBe('');
  });

  it('防抖等待中取消：计时器被取消，一个请求也不发', () => {
    const h = harness('square');
    h.api.onKeywordInput('刹车');
    h.api.clearSearch();
    jest.advanceTimersByTime(h.debounceMs * 2);
    expect(h.calls.length).toBe(0);
    expect(h.api.searchActive.value).toBe(false);
  });
});

describe('失败态：可见错误 + 重试，不伪装成空列表', () => {
  it('首屏搜索失败 ⇒ searchFailed=true、loading 归假、无 toast；重试成功后恢复', async () => {
    const h = harness('square');
    h.api.onKeywordInput('刹车');
    jest.advanceTimersByTime(h.debounceMs);
    h.calls[0].reject(new Error('boom'));
    await flush();
    expect(h.api.searchFailed.value).toBe(true);
    expect(h.api.searchLoading.value).toBe(false);
    expect(h.api.searchTopics.value).toEqual([]);
    expect(h.api.searchEmpty.value).toBe(false);
    expect(h.toasts).toEqual([]);

    h.api.onSearchRetry();
    expect(h.api.searchFailed.value).toBe(false);
    expect(h.api.searchLoading.value).toBe(true);
    expect(h.calls.length).toBe(2);
    expect(h.calls[1].args).toEqual(SEARCH_ARGS('刹车'));
    h.calls[1].resolve(page([{ id: 'ok' }], false));
    await flush();
    expect(h.api.searchFailed.value).toBe(false);
    expect(h.api.searchTopics.value).toEqual([{ id: 'ok' }]);
  });

  it('搜索触底失败保留已有结果并要求重试（重试回第 1 页）', async () => {
    const h = harness('square');
    h.api.onKeywordInput('刹车');
    jest.advanceTimersByTime(h.debounceMs);
    h.calls[0].resolve(page([{ id: 's1' }], true));
    await flush();

    h.api.onSearchLoadMore();
    expect(h.calls.length).toBe(2);
    expect(h.calls[1].args).toEqual(SEARCH_ARGS('刹车', 2));
    h.calls[1].reject(new Error('boom'));
    await flush();
    expect(h.api.searchTopics.value).toEqual([{ id: 's1' }]);
    expect(h.api.searchFailed.value).toBe(true);

    h.api.onSearchRetry();
    expect(h.calls.length).toBe(3);
    expect(h.calls[2].args).toEqual(SEARCH_ARGS('刹车'));
    h.calls[2].resolve(page([{ id: 's1' }], false));
    await flush();
    expect(h.api.searchFailed.value).toBe(false);
    expect(h.api.searchTopics.value).toEqual([{ id: 's1' }]);
  });
});

describe('生命周期：dispose 取消未到点的搜索计时器', () => {
  it('dispose 后计时器到点也不发请求', () => {
    const h = harness('square');
    h.api.onKeywordInput('刹车');
    h.api.dispose();
    jest.advanceTimersByTime(h.debounceMs * 2);
    expect(h.calls.length).toBe(0);
  });
});
