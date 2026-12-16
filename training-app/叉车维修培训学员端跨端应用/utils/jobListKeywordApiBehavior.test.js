/**
 * #3288 学员岗位列表：关键词搜索 · **API 行为测试**
 *
 * 判据全部是「跑起来才看得见」的请求形态：关键词真的进了 `/jobs` 的 query、空白关键词不下发、
 * 与既有筛选参数共存、清空后请求不再带 keyword；搜索结果仍经同一份 buildJobPosting 回填 apply_state。
 * 源码契约只负责接线（页面/类型/参数名），请求形态归本文件。
 *
 * 缝：`utils/utsHarness.js` 把 `api/job.uts` 当 JS 执行，`getMapped` 替身真的调用出口 mapper；
 * 信封走 `api/envelope.uts` 真实现（envelopeBindings），不手抄分页逻辑。
 */
const path = require('path');
const { loadUts } = require('./utsHarness');
const { envelopeBindings } = require('./requestUtsHarness');

const API_DIR = path.join(__dirname, '..', 'api');
const HELPERS_UTS = path.join(API_DIR, 'helpers.uts');
const JOB_UTS = path.join(API_DIR, 'job.uts');

const helpers = () => loadUts(HELPERS_UTS, {});

function makeGetMapped(raw, recorder) {
  return (url, params, mapper) => {
    recorder.push({ url, params });
    if (typeof mapper !== 'function') throw new Error(`出口 ${url} 没有传 mapper 回调`);
    return Promise.resolve(mapper(raw));
  };
}

function loadJobApi(raw) {
  const getCalls = [];
  const h = helpers();
  const env = loadUts(path.join(API_DIR, 'envelope.uts'), envelopeBindings({
    getMapped: makeGetMapped(raw, getCalls),
    toNumber: h.toNumber,
  }));
  const mod = loadUts(JOB_UTS, {
    getMapped: makeGetMapped(raw, getCalls),
    getPaged: env.getPaged,
    decodePage: env.decodePage,
    toNumber: h.toNumber,
    toStr: h.toStr,
    post: () => Promise.resolve(undefined),
  });
  return { mod, getCalls };
}

/** 搜索结果仍带服务端回填的投递态：一条已投递、一条可投 */
const SEARCH_RAW = {
  items: [
    { id: 42, title: '叉车维修员', description: '负责叉车维修', apply_state: 'applied', cooldown_days: 12 },
    { id: 43, title: '电池维修员', description: '负责电池保养', status: 'open' },
  ],
  total: 2,
};

describe('getJobListApi：keyword 透传与清空', () => {
  it('关键词与既有筛选参数共存，page/page_size 仍由信封出口统一拼', async () => {
    const { mod, getCalls } = loadJobApi(SEARCH_RAW);
    await mod.getJobListApi({
      page: 1,
      page_size: 20,
      keyword: '叉车',
      specialty_id: 3,
      credential_id: 9,
      region: '广州',
    });
    expect(getCalls).toEqual([{
      url: '/jobs',
      params: {
        keyword: '叉车',
        specialty_id: '3',
        credential_id: '9',
        region: '广州',
        page: '1',
        page_size: '20',
      },
    }]);
  });

  it('关键词两端空白被 trim 后再下发', async () => {
    const { mod, getCalls } = loadJobApi(SEARCH_RAW);
    await mod.getJobListApi({ keyword: '  叉车维修  ' });
    expect(getCalls[0].params).toEqual({ keyword: '叉车维修', page: '1', page_size: '20' });
  });

  it('空白 / 空串关键词不下发（等同于回到原列表）', async () => {
    const blank = loadJobApi(SEARCH_RAW);
    await blank.mod.getJobListApi({ keyword: '   ' });
    expect(blank.getCalls[0].params).toEqual({ page: '1', page_size: '20' });
    const empty = loadJobApi(SEARCH_RAW);
    await empty.mod.getJobListApi({ keyword: '' });
    expect(empty.getCalls[0].params).toEqual({ page: '1', page_size: '20' });
  });

  it('清空 / 取消（keyword = null）后的请求不带 keyword', async () => {
    const { mod, getCalls } = loadJobApi(SEARCH_RAW);
    await mod.getJobListApi({ keyword: '叉车' });
    await mod.getJobListApi({ keyword: null, page: 1, page_size: 20 });
    expect(getCalls[0].params.keyword).toBe('叉车');
    expect(getCalls[1].params).toEqual({ page: '1', page_size: '20' });
    expect(getCalls[1].params).not.toHaveProperty('keyword');
  });
});

describe('getJobListApi：搜索结果仍走同一份映射（投递态不回退）', () => {
  it('apply_state / cooldown_days 被逐条回填，可投项缺省为空串', async () => {
    const { mod } = loadJobApi(SEARCH_RAW);
    const got = await mod.getJobListApi({ keyword: '叉车' });
    expect(got.items[0].apply_state).toBe('applied');
    expect(got.items[0].cooldown_days).toBe(12);
    expect(got.items[1].apply_state).toBe('');
    expect(got.items[1].cooldown_days).toBeNull();
  });
});
