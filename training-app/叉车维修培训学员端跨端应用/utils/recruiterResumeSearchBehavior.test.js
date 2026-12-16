/**
 * #3287 招聘端简历库关键词搜索 —— composable **行为层**测试。
 *
 * 与契约测试的分工：这里真跑 `composables/useRecruiterResumes.uts`（连同 `usePagedList.uts`
 * 与 `utils/recruiterResumeSearch.uts`），只把网络出口换成可控 deferred —— 防抖、请求序号
 * 防竞态、清空后回到无 keyword 的首页、筛选与关键词共存，都在运行期断言。
 */
const path = require('path');
const { loadUts } = require('./utsHarness');

const ROOT = path.join(__dirname, '..');
const PURE = path.join(ROOT, 'utils', 'recruiterResumeSearch.uts');
const PAGED = path.join(ROOT, 'composables', 'usePagedList.uts');
const COMPOSABLE = path.join(ROOT, 'composables', 'useRecruiterResumes.uts');

function emptyFilters() {
  return {
    region: '',
    position_id: null,
    credential_id: null,
    salary_min: null,
    salary_max: null,
    experience_min: null,
    job_nature: '',
    available_in: '',
  };
}

/** 与 `composables/usePagedList.uts` 的消费形态一致的最小 Vue 替身 */
function vueStub() {
  return {
    ref: (v) => ({ value: v }),
    computed: (fn) => ({ get value() { return fn(); } }),
  };
}

/** 每次请求留一个 deferred，测试自行决定何时 resolve / reject */
function loadHarness() {
  const calls = [];
  function getRecruitResumesApi(filters, page, keyword) {
    let resolve;
    let reject;
    const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
    calls.push({ filters, page, keyword, resolve, reject });
    return promise;
  }
  const uni = { showToast: jest.fn() };
  global.uni = uni;

  const pure = loadUts(PURE, {});
  const paged = loadUts(PAGED, { ...vueStub() });
  const mod = loadUts(COMPOSABLE, {
    ...vueStub(),
    usePagedList: paged.usePagedList,
    getRecruitResumesApi,
    getRecruitContactRequestsApi: () => Promise.resolve({ items: [] }),
    emptyRecruitFilters: emptyFilters,
    unexpiredPendingCount: () => 0,
    RECRUIT_PAGE_SIZE: 20,
    RECRUIT_SEARCH_DEBOUNCE_MS: pure.RECRUIT_SEARCH_DEBOUNCE_MS,
    normalizeRecruitKeyword: pure.normalizeRecruitKeyword,
    countActiveRecruitFilters: pure.countActiveRecruitFilters,
    hasMoreRecruitResumes: pure.hasMoreRecruitResumes,
  });
  return { api: mod.useRecruiterResumes(), calls, uni, pure };
}

/** 只排微任务，不推进假定时器 */
async function settle() {
  for (let i = 0; i < 12; i += 1) await Promise.resolve();
}

function row(id) {
  return { user_id: id };
}

describe('#3287 简历库关键词搜索', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });
  afterEach(() => {
    jest.clearAllTimers();
    jest.useRealTimers();
    delete global.uni;
  });

  test('输入即搜有 350ms 防抖：只发最后一次关键词', async () => {
    const { api, calls } = loadHarness();
    api.onKeywordInput('叉');
    expect(calls.length).toBe(0);
    jest.advanceTimersByTime(200);
    api.onKeywordInput('叉车');
    jest.advanceTimersByTime(349);
    expect(calls.length).toBe(0);
    jest.advanceTimersByTime(1);
    await settle();
    expect(calls.length).toBe(1);
    expect(calls[0].page).toBe(1);
    expect(calls[0].keyword).toBe('叉车');
  });

  test('请求序号防竞态：先发的旧关键词响应晚到也不覆盖新结果', async () => {
    const { api, calls } = loadHarness();
    api.onKeywordInput('叉');
    jest.advanceTimersByTime(350);
    await settle();
    expect(calls.length).toBe(1);

    api.onKeywordInput('叉车');
    jest.advanceTimersByTime(350);
    await settle();
    expect(calls.length).toBe(2);

    calls[1].resolve({ items: [row(2)], total: 1 });
    await settle();
    expect(api.items.value.map((x) => x.user_id)).toEqual([2]);

    // 旧请求（'叉'）这时才回来：序号已过期，必须整包丢弃
    calls[0].resolve({ items: [row(1)], total: 1 });
    await settle();
    expect(api.items.value.map((x) => x.user_id)).toEqual([2]);
  });

  test('清空关键词立即按无 keyword 重取，并恢复原列表', async () => {
    const { api, calls } = loadHarness();
    api.keyword.value = '叉车';
    api.onKeywordInput('叉车');
    jest.advanceTimersByTime(350);
    await settle();
    calls[0].resolve({ items: [row(9)], total: 1 });
    await settle();
    expect(api.items.value.map((x) => x.user_id)).toEqual([9]);

    api.onClearKeyword();
    await settle();
    expect(calls.length).toBe(2);
    expect(calls[1].page).toBe(1);
    expect(calls[1].keyword).toBe('');
    calls[1].resolve({ items: [row(1), row(2)], total: 2 });
    await settle();
    expect(api.keyword.value).toBe('');
    expect(api.items.value.map((x) => x.user_id)).toEqual([1, 2]);
  });

  test('取消搜索与清空同路：清输入、取消待发防抖、按无 keyword 重取', async () => {
    const { api, calls } = loadHarness();
    api.onKeywordInput('叉车');
    api.onCancelSearch();
    jest.advanceTimersByTime(400);
    await settle();
    expect(api.keyword.value).toBe('');
    expect(calls.length).toBe(1);
    expect(calls[0].keyword).toBe('');
  });

  test('关键词与抽屉筛选共存：应用筛选后仍带当前 keyword，且从第 1 页重取', async () => {
    const { api, calls } = loadHarness();
    api.onKeywordInput('叉车');
    jest.advanceTimersByTime(350);
    await settle();
    calls[0].resolve({ items: [row(1)], total: 1 });
    await settle();

    const next = { ...emptyFilters(), region: '江苏' };
    api.onApplyFilter(next);
    await settle();
    expect(calls.length).toBe(2);
    expect(calls[1].page).toBe(1);
    expect(calls[1].filters.region).toBe('江苏');
    expect(calls[1].keyword).toBe('叉车');
    expect(api.activeFilterCount.value).toBe(1);
  });

  test('加载更多沿用关键词；清空后分页从第 1 页重新开始', async () => {
    const { api, calls } = loadHarness();
    api.onKeywordInput('叉车');
    jest.advanceTimersByTime(350);
    await settle();
    calls[0].resolve({ items: Array.from({ length: 20 }, (_, i) => row(i + 1)), total: 40 });
    await settle();
    expect(api.noMore.value).toBe(false);

    api.onLoadMore();
    await settle();
    expect(calls.length).toBe(2);
    expect(calls[1].page).toBe(2);
    expect(calls[1].keyword).toBe('叉车');
    calls[1].resolve({ items: Array.from({ length: 20 }, (_, i) => row(i + 21)), total: 40 });
    await settle();
    expect(api.items.value.length).toBe(40);
    expect(api.noMore.value).toBe(true);

    api.onClearKeyword();
    await settle();
    expect(calls.length).toBe(3);
    expect(calls[2].page).toBe(1);
    expect(calls[2].keyword).toBe('');
  });

  test('dispose 取消待发防抖，页面卸载后不再发请求', async () => {
    const { api, calls } = loadHarness();
    api.onKeywordInput('叉车');
    api.dispose();
    jest.advanceTimersByTime(1000);
    await settle();
    expect(calls.length).toBe(0);
  });
});

describe('#3287 关键词纯函数', () => {
  test('归一：去两端空白；全空白等价于未搜索', () => {
    const { pure } = loadHarness();
    expect(pure.normalizeRecruitKeyword(' 叉车 ')).toBe('叉车');
    expect(pure.normalizeRecruitKeyword('   ')).toBe('');
    expect(pure.normalizeRecruitKeyword('')).toBe('');
  });

  test('分页终止：不足一页 / 累计已达 total 即 noMore', () => {
    const { pure } = loadHarness();
    expect(pure.hasMoreRecruitResumes(1, 19, 100, 20)).toBe(false);
    expect(pure.hasMoreRecruitResumes(1, 20, 40, 20)).toBe(true);
    expect(pure.hasMoreRecruitResumes(2, 20, 40, 20)).toBe(false);
    expect(pure.hasMoreRecruitResumes(2, 10, 40, 20)).toBe(false);
  });
});
