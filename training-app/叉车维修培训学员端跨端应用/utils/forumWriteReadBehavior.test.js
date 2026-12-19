/**
 * #3311 读操作不被写守卫拦住的行为与源码契约（打开帖 / 加载更多 / 切排序 / 切 tab 均立即发请求）。
 * 夹具在 utils/forumWriteBehaviorHarness.js。
 */
const path = require('path');
const { loadUts, readText } = require('./utsHarness');
const {
  ROOT, CREATE_FORM_UTS, REPLY_UTS, PICKER_UTS, DETAIL_UTS, FEED_UTS, PAGED_UTS, PRESSABLE_UTS,
  vueStub, flush, deferred, detailHarness, resolvedDetail,
} = require('./forumWriteBehaviorHarness');

const READ_SOURCE_RELS = [
  'composables/useTopicDetail.uts',
  'composables/useTopicFeed.uts',
  'composables/usePagedList.uts',
  'composables/usePressable.uts',
  'utils/forumWriteGuard.uts',
];

let clock;
beforeEach(() => { clock = { now: 1000 }; jest.spyOn(Date, 'now').mockImplementation(() => clock.now); });
afterEach(() => { jest.restoreAllMocks(); });

describe('读操作不被守卫拦住（#3311）', () => {
  it('前置对照：读 handler 真源可读（受影响子集映射的直接依赖）', () => {
    for (const rel of READ_SOURCE_RELS) expect(readText(path.join(ROOT, rel)).length).toBeGreaterThan(0);
  });
  it('采纳在飞且 300ms 窗口内：loadDetail / loadMoreReplies / 切排序各自立即发请求', async () => {
    const { api, rec } = detailHarness();
    const accept = api.onAcceptReply(11);
    expect(api.accepting.value).toBe(true);
    const opened = api.loadDetail();
    expect(rec.detail.length).toBe(1); // 立刻发出，不等 300ms
    expect(rec.detail[0].args[0]).toBe(5);
    rec.detail[0].d.resolve({ id: 5, status: 'open', author_id: 1, replies_count: 2, replies: [{ id: 11, is_accepted: false }, { id: 12, is_accepted: false }], hasMore: true, total: 5 });
    await opened;
    expect(api.accepting.value).toBe(true); // 写请求仍未结束
    const more = api.loadMoreReplies();
    expect(rec.detail.length).toBe(2);
    expect(rec.detail[1].args[3]).toBe(2); // 第 2 页，未被 300ms 挡住
    rec.detail[1].d.resolve({ id: 5, replies: [{ id: 13 }], hasMore: false, total: 5 });
    await more;
    expect(api.replies.value.map((r) => r.id)).toEqual([11, 12, 13]);
    expect(api.accepting.value).toBe(true);
    api.onReplySortFieldChange('hot');
    expect(rec.detail.length).toBe(3);
    expect(rec.detail[2].args[1]).toBe('hot'); // 切排序立即 loadDetail
    rec.detail[2].d.resolve({ id: 5, status: 'open', replies: [{ id: 11, is_accepted: false }], hasMore: false, total: 1 });
    await flush();
    // 收尾采纳流程：写接口返回后其内部 loadDetail 也照常发请求
    rec.accept[0].d.resolve({ accepted_reply_id: 11, status: 'resolved' });
    await flush();
    expect(rec.detail.length).toBe(4);
    rec.detail[3].d.resolve(resolvedDetail(true));
    await accept;
    await flush();
    expect(api.accepting.value).toBe(false);
  });

  it('切 tab / 重进列表立即发请求：300ms 内连续两次读操作发出两个请求（无写守卫参与）', async () => {
    const calls = [];
    const getForumTopicsApi = (...args) => { const d = deferred(); calls.push({ args, d }); return d.promise; };
    const pagedMod = loadUts(PAGED_UTS, { ...vueStub() });
    const feedMod = loadUts(FEED_UTS, {
      ...vueStub(), getForumTopicsApi, usePagedList: pagedMod.usePagedList, uni: { showToast: () => {} },
    });
    const currentTab = { value: 'square' };
    const api = feedMod.useTopicFeed(currentTab);
    const t0 = Date.now();
    api.loadTopics(true);
    expect(calls.length).toBe(1);
    expect(Date.now()).toBe(t0);
    currentTab.value = 'hot'; // 切 tab
    api.loadTopics(true);
    expect(calls.length).toBe(2); // 同一时刻立刻发第二个请求，不延迟
    expect(calls[1].args[3]).toBe('hot');
    // 收尾两代请求，确认都能落地且 loading 归位（失败不挂起）
    calls[0].d.resolve({ items: ['sq'], total: 1, hasMore: false });
    calls[1].d.resolve({ items: ['qa'], total: 1, hasMore: false });
    return flush().then(() => { expect(api.topics.value).toEqual(['qa']); expect(api.loading.value).toBe(false); });
  });

  it('源码契约：守卫只接写 handler；读 handler 与按压薄壳不引用写守卫', () => {
    const detail = readText(DETAIL_UTS);
    const sliceFn = (name) => { const at = detail.indexOf('async function ' + name + '('); expect(at).toBeGreaterThan(-1); const next = detail.indexOf('\n    async function ', at + 10); const nextFn = detail.indexOf('\n    function ', at + 10); const ends = [next, nextFn].filter((i) => i > 0); return detail.slice(at, ends.length ? Math.min(...ends) : undefined); };
    for (const name of ['loadDetail', 'loadMoreReplies', 'onToggleLike', 'onToggleFavorite']) {
      const body = sliceFn(name);
      expect([name, body.includes('acceptGuard'), body.includes('tryStart')]).toEqual([name, false, false]);
    }
    for (const rel of ['composables/useTopicFeed.uts', 'composables/usePressable.uts', 'composables/usePagedList.uts']) {
      const src = readText(path.join(ROOT, rel));
      expect([rel, src.includes('forumWriteGuard'), src.includes('tryStart')]).toEqual([rel, false, false]);
    }
    expect(detail).toContain('acceptGuard.finish()');
    expect(readText(CREATE_FORM_UTS)).toContain('submitGuard.finish()');
    expect(readText(PICKER_UTS)).toContain('uploadGuard.finish()');
    expect(readText(REPLY_UTS)).toContain('submitGuard.finish()');
  });
});
