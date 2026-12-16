/**
 * #3288 学员岗位列表关键词搜索 · **接线契约（小补充）**
 *
 * 只守「搜索条/页面/类型/API 的线接对了没有」：输入绑定、清空/取消入口、失败态重试、
 * loader 接线、keyword 参数名。请求时序、防抖、竞态、分页的判据在行为测试：
 * `jobListKeywordLoaderBehavior.test.js` / `jobListKeywordApiBehavior.test.js`。
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const PAGE = path.join(ROOT, 'pages', 'jobs', 'job-list.uvue');
const BAR = path.join(ROOT, 'pages', 'jobs', 'components', 'job-search-bar.uvue');
const LOADER = path.join(ROOT, 'pages', 'jobs', 'composables', 'useJobListLoader.uts');
const API = path.join(ROOT, 'api', 'job.uts');
const TYPES = path.join(ROOT, 'types', 'job.uts');

const pageSrc = fs.readFileSync(PAGE, 'utf8');
const barSrc = fs.readFileSync(BAR, 'utf8');
/** 只看 .panel 到 scroll-view 的列表头，避免被后续卡片里的同名 class 干扰 */
const panelHead = /<view class="panel">([\s\S]*?)<scroll-view/.exec(pageSrc)[1];

describe('job-list 页面：顶部搜索条接线', () => {
  it('搜索条在 tab 行之后、筛选行之前（列表顶部）', () => {
    expect(panelHead).toContain('<job-search-bar v-if="recruitTab === \'job\'" :keyword="keyword"');
    expect(panelHead.indexOf('<job-search-bar')).toBeGreaterThan(panelHead.indexOf('class="tab-row"'));
    expect(panelHead.indexOf('<job-search-bar')).toBeLessThan(panelHead.indexOf('class="filter-row"'));
  });

  it('输入即搜走 :value + @input（不是 v-model，防抖才不会被绕过）', () => {
    expect(barSrc).toMatch(/<input[^>]*class="job-search-input"[^>]*:value="keyword"[^>]*@input="onInput"/s);
    expect(barSrc).not.toMatch(/<input[^>]*v-model/);
    expect(barSrc).toContain("emit('keyword-change', e.detail.value)");
    expect(panelHead).toContain('@keyword-change="onKeywordInput"');
  });

  it('清空与取消各有独立入口，只在关键词非空时出现，并抛给页面 loader', () => {
    expect(barSrc).toContain('@click="onClear"');
    expect(barSrc).toContain('@click="onCancel"');
    expect(barSrc).toContain("emit('clear')");
    expect(barSrc).toContain("emit('cancel')");
    expect(barSrc.match(/v-if="keyword\.length > 0"/g)).toHaveLength(2);
    expect(panelHead).toContain('@clear="clearKeyword"');
    expect(panelHead).toContain('@cancel="cancelSearch"');
  });

  it('搜索条只收关键字 props，不在组件内另持输入状态', () => {
    expect(barSrc).toContain('const props = defineProps');
    expect(barSrc).toContain('keyword : string');
    expect(barSrc).not.toMatch(/\bkeyword\s*=\s*ref/);
    expect(barSrc).not.toContain('setTimeout');
  });
});

describe('job-list 页面：空态 / 失败态 / 装载器接线', () => {
  it('空态只认 isEmpty，搜索无结果给专门文案', () => {
    expect(pageSrc).toContain('v-if="isEmpty"');
    expect(pageSrc).toContain("searchActive ? '没有匹配的职位' : '暂无职位信息'");
    expect(pageSrc).not.toMatch(/jobs\.length == 0 && !loading/);
  });

  it('失败态可见并可重试，不伪装成空结果', () => {
    expect(pageSrc).toContain('v-if="!loading && failed"');
    expect(pageSrc).toContain('职位加载失败');
    expect(pageSrc).toMatch(/@click="loadFirst"/);
  });

  it('接入 useJobListLoader，页面不再手写 page/noMore/loadJobs', () => {
    expect(pageSrc).toContain("import { useJobListLoader } from './composables/useJobListLoader'");
    expect(pageSrc).toContain('useJobListLoader(buildJobParams, absorbRequiredCredentials, (p : JobListParams)');
    expect(pageSrc).toContain('getJobListApi(p)');
    expect(pageSrc).not.toContain('function loadJobs');
    expect(pageSrc).not.toMatch(/\bpage\s*=\s*ref/);
    expect(pageSrc).not.toMatch(/\bnoMore\s*=\s*ref/);
    expect(pageSrc).toContain('credential_id: credentialFilterParam(credentialId)');
    expect(pageSrc).toContain('keyword: keyword.length > 0 ? keyword : null');
    expect(pageSrc).toContain('onUnload(');
  });
});

describe('loader / API / 类型：关键词参数', () => {
  it('loader 判分页只认信封 hasMore，不重算 total', () => {
    const src = fs.readFileSync(LOADER, 'utf8');
    expect(src).toMatch(/hasMore\s*:\s*r\.hasMore/);
    expect(src).not.toContain('PAGE_SIZE');
    expect(src).not.toMatch(/\bpage\s*=\s*ref/);
    expect(src).not.toMatch(/function\s+loadJobs\s*\(/);
    expect(src).toContain('setTimeout(');
    expect(src).toContain('clearTimeout(');
  });

  it('API 层 trim 后仅非空关键词下发，清空即不带 keyword', () => {
    const src = fs.readFileSync(API, 'utf8');
    expect(src).toMatch(/params\.keyword != null && params\.keyword!\.trim\(\)\.length > 0/);
    expect(src).toContain("query['keyword'] = params.keyword!.trim()");
  });

  it('JobListParams 增加可选 keyword', () => {
    const src = fs.readFileSync(TYPES, 'utf8');
    expect(src).toMatch(/keyword\s*\?\s*:\s*string/);
  });
});
