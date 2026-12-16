/**
 * #3288 学员岗位列表：关键词搜索 · **装载行为测试**
 *
 * 守四件只有跑起来才看得见的事：
 *   ① 防抖：连打不逐字发请求，静默 300ms 后只发最后一次；
 *   ② 竞态：先发后到的旧搜索结果不得覆盖新结果（代际守卫）；
 *   ③ 换代：输入新关键词即作废旧代 —— 在飞响应既不许写 items，也不许经 onBatch
 *      把过期批次的证件项吸进筛选项（#3283 评审 M2，双层代际）；
 *   ④ 清空 / 取消：立即回第 1 页且请求不带 keyword；分页第 2 页仍带当前 keyword。
 * 另外守住筛选共存、换代的代价（失败态不保留上一关键词的列表）、卸载取消定时器。
 *
 * 缝：真跑 `composables/usePagedList.uts` + 新 `pages/jobs/composables/useJobListLoader.uts`；
 * 页面只提供 buildParams（筛选 → 参数）与 onBatch（证件累积），测试里用替身记录请求。
 */
const path = require('path');
const { loadUts } = require('./utsHarness');

const PAGED_UTS = path.join(__dirname, '..', 'composables', 'usePagedList.uts');
const LOADER_UTS = path.join(__dirname, '..', 'pages', 'jobs', 'composables', 'useJobListLoader.uts');

const vueStub = () => ({
  ref: (value) => ({ value }),
  computed: (fn) => ({ get value() { return fn(); } }),
});

/** 用 setImmediate 让 Promise 链 + usePagedList 的 then 全部落地 */
const flush = () => new Promise((resolve) => setImmediate(resolve));

function makeHarness() {
  const calls = [];
  const batches = [];
  const filters = { specialty_id: 7, credential_id: 9 };

  // 页面侧映射：筛选 + 关键词 + 页码，keyword 空串时给 null（api 层不下发）
  const buildParams = (keyword, page) => ({
    page,
    page_size: 20,
    specialty_id: filters.specialty_id,
    credential_id: filters.credential_id,
    keyword: keyword.length > 0 ? keyword : null,
  });

  const fetchJobs = (params) => new Promise((resolve, reject) => {
    calls.push({ params, resolve, reject });
  });

  const pagedMod = loadUts(PAGED_UTS, vueStub());
  const loaderMod = loadUts(LOADER_UTS, {
    ...vueStub(),
    usePagedList: pagedMod.usePagedList,
  });
  const loader = loaderMod.useJobListLoader(buildParams, (items) => batches.push(items), fetchJobs, 300);
  return { loader, calls, batches, filters };
}

function pageOf(ids, hasMore) {
  return { items: ids.map((id) => ({ id })), total: ids.length, hasMore };
}

async function resolveCall(call, ids, hasMore) {
  call.resolve(pageOf(ids, hasMore));
  await flush();
}

describe('学员岗位列表关键词搜索：装载协议', () => {
  beforeEach(() => {
    jest.useFakeTimers({ doNotFake: ['setImmediate'] });
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it('首屏：第 1 页、无 keyword、保留现有筛选参数', () => {
    const h = makeHarness();
    h.loader.loadFirst();
    expect(h.calls).toHaveLength(1);
    expect(h.calls[0].params).toEqual({
      page: 1,
      page_size: 20,
      specialty_id: 7,
      credential_id: 9,
      keyword: null,
    });
  });

  it('输入不立刻发请求，静默 300ms 后只搜最后一次', () => {
    const h = makeHarness();
    h.loader.loadFirst();
    h.loader.onKeywordInput('叉');
    h.loader.onKeywordInput('叉车');
    expect(h.calls).toHaveLength(1);
    jest.advanceTimersByTime(299);
    expect(h.calls).toHaveLength(1);
    jest.advanceTimersByTime(1);
    expect(h.calls).toHaveLength(2);
    expect(h.calls[1].params.keyword).toBe('叉车');
    expect(h.calls[1].params.page).toBe(1);
  });

  it('关键词与现有筛选同时下发（AND，不是替换）', () => {
    const h = makeHarness();
    h.loader.loadFirst();
    h.loader.onKeywordInput('叉车');
    jest.advanceTimersByTime(300);
    expect(h.calls[1].params).toEqual({
      page: 1,
      page_size: 20,
      specialty_id: 7,
      credential_id: 9,
      keyword: '叉车',
    });
  });

  it('翻页第 2 页仍带当前 keyword，并保留第 1 页数据', async () => {
    const h = makeHarness();
    h.loader.loadFirst();
    h.loader.onKeywordInput('叉车');
    jest.advanceTimersByTime(300);
    await resolveCall(h.calls[1], Array.from({ length: 20 }, (_, i) => i + 1), true);

    h.loader.onLoadMore();
    expect(h.calls).toHaveLength(3);
    expect(h.calls[2].params.page).toBe(2);
    expect(h.calls[2].params.keyword).toBe('叉车');
    await resolveCall(h.calls[2], [21, 22], false);
    expect(h.loader.items.value).toHaveLength(22);
    expect(h.loader.hasMore.value).toBe(false);
  });

  it('清空：取消待发防抖并立即回第 1 页，请求不带 keyword', async () => {
    const h = makeHarness();
    h.loader.loadFirst();
    h.loader.onKeywordInput('叉车');
    // 防抖还没到点就清空：旧关键词的请求一条都不许发
    h.loader.clearKeyword();
    expect(h.calls).toHaveLength(2);
    expect(h.calls[1].params.page).toBe(1);
    expect(h.calls[1].params.keyword).toBeNull();
    jest.advanceTimersByTime(300);
    expect(h.calls).toHaveLength(2);
    expect(h.loader.keyword.value).toBe('');
  });

  it('取消：已搜出的结果被作废，回原列表（不带 keyword）', async () => {
    const h = makeHarness();
    h.loader.loadFirst();
    h.loader.onKeywordInput('叉车');
    jest.advanceTimersByTime(300);
    await resolveCall(h.calls[1], [42], false);

    h.loader.cancelSearch();
    expect(h.calls).toHaveLength(3);
    expect(h.calls[2].params).toEqual({
      page: 1,
      page_size: 20,
      specialty_id: 7,
      credential_id: 9,
      keyword: null,
    });
    await resolveCall(h.calls[2], [1, 2, 3], false);
    expect(h.loader.items.value.map((job) => job.id)).toEqual([1, 2, 3]);
  });

  it('空白关键词：有搜索时立即回原列表，且不发空白关键词请求', async () => {
    const h = makeHarness();
    h.loader.loadFirst();
    h.loader.onKeywordInput('叉车');
    jest.advanceTimersByTime(300);
    await resolveCall(h.calls[1], [42], false);

    h.loader.onKeywordInput('   ');
    expect(h.calls).toHaveLength(3);
    expect(h.calls[2].params.keyword).toBeNull();
    jest.advanceTimersByTime(300);
    expect(h.calls).toHaveLength(3);
    expect(h.loader.searchActive.value).toBe(false);
  });

  it('竞态：旧关键词的慢响应不得覆盖新关键词的结果', async () => {
    const h = makeHarness();
    h.loader.loadFirst();
    await resolveCall(h.calls[0], [0], false);

    h.loader.onKeywordInput('叉车');
    jest.advanceTimersByTime(300);
    h.loader.onKeywordInput('维修');
    jest.advanceTimersByTime(300);
    expect(h.calls).toHaveLength(3);

    // 新请求先到，旧请求后到（真实网络必然有这种顺序）
    await resolveCall(h.calls[2], [2], false);
    await resolveCall(h.calls[1], [1], false);
    expect(h.loader.items.value.map((job) => job.id)).toEqual([2]);
    expect(h.loader.loading.value).toBe(false);
  });

  it('换代：旧关键词的在飞响应既不写列表，也不经 onBatch 吸收证件项', async () => {
    const h = makeHarness();
    h.loader.loadFirst();
    await resolveCall(h.calls[0], [0], false);
    expect(h.batches).toHaveLength(1);

    // 旧关键词的请求已经发出（在飞，尚未回）
    h.loader.onKeywordInput('叉车');
    jest.advanceTimersByTime(300);
    expect(h.calls).toHaveLength(2);
    expect(h.calls[1].params.keyword).toBe('叉车');

    // 没等它回，用户又改成新关键词：换代立即清列表、页码归 1，防抖窗口里仍算加载中
    h.loader.onKeywordInput('维修');
    expect(h.loader.items.value).toEqual([]);
    expect(h.loader.loading.value).toBe(true);
    expect(h.loader.isEmpty.value).toBe(false);

    // 旧关键词的响应此刻才到：列表不许写、批次不许吸收（含证件项累积）
    await resolveCall(h.calls[1], [11, 12], false);
    expect(h.loader.items.value).toEqual([]);
    expect(h.batches).toHaveLength(1);

    // 新关键词照常装进列表
    jest.advanceTimersByTime(300);
    expect(h.calls).toHaveLength(3);
    expect(h.calls[2].params.keyword).toBe('维修');
    await resolveCall(h.calls[2], [21, 22], false);
    expect(h.loader.items.value.map((job) => job.id)).toEqual([21, 22]);
    expect(h.batches).toHaveLength(2);
    expect(h.batches[1].map((job) => job.id)).toEqual([21, 22]);
    expect(h.loader.loading.value).toBe(false);
  });

  it('失败：failed 可见，且不把上一关键词的结果冒充成这一发的', async () => {
    const h = makeHarness();
    h.loader.loadFirst();
    await resolveCall(h.calls[0], [1], false);
    h.loader.onKeywordInput('叉车');
    jest.advanceTimersByTime(300);
    h.calls[1].reject(new Error('network'));
    await flush();
    expect(h.loader.failed.value).toBe(true);
    // 换代的代价（刻意）：旧关键词的列表已在换代时清空，失败不把它捡回来 ——
    // 旧结果挂在新关键词下正是本条要修的 bug；页面落「加载失败 + 重试」。
    expect(h.loader.items.value).toEqual([]);
    // 失败态与空态互斥：模板不落「没有匹配的职位」
    expect(h.loader.isEmpty.value).toBe(false);
    expect(h.loader.loading.value).toBe(false);
  });

  it('防抖期间翻页不追加旧关键词的下一页', async () => {
    const h = makeHarness();
    h.loader.loadFirst();
    await resolveCall(h.calls[0], Array.from({ length: 20 }, (_, i) => i + 1), true);
    h.loader.onKeywordInput('叉车');
    h.loader.onLoadMore();
    expect(h.calls).toHaveLength(1);
    jest.advanceTimersByTime(300);
    expect(h.calls).toHaveLength(2);
    expect(h.calls[1].params.page).toBe(1);
  });

  it('筛选改变 + 活跃关键词：新请求同时带筛选与新关键词', async () => {
    const h = makeHarness();
    h.loader.loadFirst();
    h.loader.onKeywordInput('叉车');
    jest.advanceTimersByTime(300);
    await resolveCall(h.calls[1], [42], false);
    h.filters.specialty_id = 8;
    h.loader.loadFirst();
    expect(h.calls[2].params.specialty_id).toBe(8);
    expect(h.calls[2].params.keyword).toBe('叉车');
  });

  it('卸载 dispose 取消待发防抖', () => {
    const h = makeHarness();
    h.loader.loadFirst();
    h.loader.onKeywordInput('叉车');
    h.loader.dispose();
    jest.advanceTimersByTime(300);
    expect(h.calls).toHaveLength(1);
  });
});
