/**
 * 招聘者简历库 / 简历详情 / 打码 PDF —— **行为层**测试（ADR-0022 P3 = #1196）
 *
 * 与 `utils/recruiterResumeContract.test.js` 的分工（沿用 #1124 的两层口径）：
 *   - 本文件**真跑** `api/recruit.uts`：请求形状（URL / query / page）、403 分流、
 *     「下载后交系统打开」的出路（`uni.downloadFile` → `uni.openDocument`）都在运行期断言；
 *   - 契约文件断言源码文本（字段清单、页面不触敏感键、filter 抽屉 8 维）—— 证明接线没断。
 *
 * 为什么 403 要专门测：后端明文端点**未授权返回 403（不是 404）**。若把它并进「HTTP 错误」，
 * 详情页会把每个未授权简历都渲染成「加载失败」，且这条分支必须**不清登录态、不跳登录页**
 * （唯一 reLaunch 出口是 `handleUnauthorized`，见 `concurrent401RefreshContract.test.js` 的 C2）。
 */
const path = require('path');
const { loadUts, readText } = require('./utsHarness');
const { envelopeBindings } = require('./requestUtsHarness');


const ROOT = path.join(__dirname, '..');
const RECRUIT = path.join(ROOT, 'api', 'recruit.uts');
const REQUEST = path.join(ROOT, 'api', 'request.uts');
const TRANSPORT = path.join(ROOT, 'api', 'transport.uts');

/**
 * 403 的**可识别消息前缀** —— 与 `api/request.uts` 的 `FORBIDDEN_MESSAGE_PREFIX` 同值。
 *
 * ⚠️ 为什么这里只能抄字面量：`utsHarness.loadUts` **不解析依赖模块**（依赖由 `bindings` 注入），
 * 所以行为测试拿不到 request.uts 的常量。**两端不许漂移**由契约测试 E3 兜
 * （它同时断言 request 的 `export const FORBIDDEN_MESSAGE_PREFIX = '403:'` 与 recruit 侧 `startsWith(...)`）。
 */
const FORBIDDEN_MESSAGE_PREFIX_FIXTURE = '403:';

/** 8 维筛选的「全部留空」形态 */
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

/**
 * 把 `api/recruit.uts` 跑起来，并记录它发出的每一次请求。
 * @param {{ statusCode?: number, data?: object, reject?: Error,
 *           download?: object, downloads?: object[], renew?: boolean }} reply
 *   下一次 get/post 的应答；`downloads` 为**逐次**下载应答队列（#1736 续期重发），
 *   `renew` 控制 `renewOrExpire` 替身返回（true ⇒ 翻转 token 槽，模拟刷新写回）。
 */
function loadRecruit(reply = {}) {
  const calls = [];
  // #1736：token 必须能在「续期」前后**变化**——renew 替身成功时翻转 token 槽，
  // 断言重发带的是新 token（钉住实现里「每次发出都重新取 header」那条行为）。
  const tokenState = { current: 'recruiter-access-token' };
  const renewCalls = [];
  const uni = {
    downloadFileCalls: [],
    openDocumentCalls: [],
    toasts: [],
    downloadFile(opts) {
      uni.downloadFileCalls.push(opts);
      let r;
      if (reply.downloads) {
        const i = Math.min(uni.downloadFileCalls.length - 1, reply.downloads.length - 1);
        r = reply.downloads[i];
      } else {
        r = reply.download || { statusCode: 200, tempFilePath: '/tmp/masked.pdf' };
      }
      if (r.fail) opts.fail(r.fail);
      else opts.success(r);
    },
    openDocument(opts) {
      uni.openDocumentCalls.push(opts);
      const r = reply.open || {};
      if (r.fail) opts.fail(r.fail);
      else if (opts.success) opts.success({});
    },
  };

  const respond = (url, params, options = null) => {
    calls.push({ url, params, options });
    if (reply.reject) return Promise.reject(reply.reject);
    return Promise.resolve(reply.data || {});
  };

  // PR-E #1665：recruit 出口已收口至 mapper 家族（getMapped/postMapped/requestMapped）——
  // 替身**真的回调 mapper**，映射行为由域模块自身完成；`post` 保留裸（rejectRecruitApplicationApi
  // 的 void 透传按 ADR-0007 两问判据合法留裸）。信封归一模块真实现（ADR-0037 PR-B）。
  const envelope = loadUts(path.join(ROOT, 'api', 'envelope.uts'), envelopeBindings({
    getMapped: () => Promise.resolve({}),
    toNumber: (v, d = 0) => (v == null ? d : (Number.isNaN(parseFloat(String(v))) ? d : parseFloat(String(v)))),
  }));

  const bindings = {
    decodePage: envelope.decodePage,
    getMapped: (url, params, map, options) => respond(url, params, options).then(map),
    postMapped: (url, data, map) => respond(url, data).then(map),
    requestMapped: (opts, map) => respond(opts.url, opts.data).then(map),
    // #1734 问题 2：PUT 走短径出口（recruit 的 PUT 站点不再手作 opts.method）
    putMapped: (url, data, map) => respond(url, data).then(map),
    post: (url, data) => respond(url, data),
    API_BASE_URL: 'https://example.test/api',
    // 403 的可识别前缀（真源 = `api/request.uts` 的 FORBIDDEN_MESSAGE_PREFIX）：
    // 这里按 **相同字面量** 注入，与 request 出口对齐（契约测试 E3 同时钉住两端的单点真源）。
    FORBIDDEN_MESSAGE_PREFIX: FORBIDDEN_MESSAGE_PREFIX_FIXTURE,
    toNumber: (v, d = 0) => (v == null ? d : (Number.isNaN(parseFloat(`${v}`)) ? d : parseFloat(`${v}`))),
    toNumberOrNull: (v) => (v == null ? null : (Number.isNaN(parseFloat(`${v}`)) ? null : parseFloat(`${v}`))),
    toStr: (v, d = '') => (v == null ? d : `${v}`),
    // 与 `api/helpers.uts` 的 `toBool` 逐字同语义（缺席式键的空安全读取，#1267 真机 ①a 实测的 NPE 修复）
    toBool: (v, d = false) => {
      if (v == null) return d;
      const s = `${v}`.toLowerCase();
      if (s === 'true' || s === '1') return true;
      if (s === 'false' || s === '0') return false;
      return d;
    },
    errMsg: (e, fallback) => (e instanceof Error && e.message ? e.message : fallback),
    STORAGE_KEY_TOKEN: 'auth_token',
    getStorage: () => tokenState.current,
    // #1736：下载 401 的续期出口。替身记录**全参数**（forToken/allowRetry/silent），
    // true ⇒ 翻转 token 槽（模拟刷新写回新 token）后 resolve true；默认 false = 刷新真失败。
    renewOrExpire: (forToken, allowRetry, silent) => {
      renewCalls.push({ forToken, allowRetry, silent });
      if (reply.renew === true) tokenState.current = 'recruiter-refreshed-token';
      return Promise.resolve(reply.renew === true);
    },
    uni,
  };

  const mod = loadUts(RECRUIT, bindings);
  return { mod, calls, uni, renewCalls };
}

describe('A. 简历库列表：page_size=20 + 8 维筛选的形状', () => {
  test('A1：首次加载发 page=1&page_size=20，且只有这两个键（未筛选时不发空键）', async () => {
    const { mod, calls } = loadRecruit({ data: { items: [], total: 0 } });
    await mod.getRecruitResumesApi(emptyFilters(), 1);
    expect(calls.length).toBe(1);
    expect(calls[0].url).toBe('/recruit/resumes');
    // 只校验存在的键：空值维度**不得**出现在 query 里（写成空串会被后端当条件）
    expect(calls[0].params.page).toBe('1');
    expect(calls[0].params.page_size).toBe('20');
    expect(Object.keys(calls[0].params).sort()).toEqual(['page', 'page_size']);
  });

  test('A2：「加载更多」= 同一组筛选换 page=2（响应不回显 page，页码由请求侧自记）', async () => {
    const { mod, calls } = loadRecruit({ data: { items: [], total: 40 } });
    const filters = emptyFilters();
    filters.region = '杭州市';
    await mod.getRecruitResumesApi(filters, 1);
    await mod.getRecruitResumesApi(filters, 2);
    expect(calls.length).toBe(2);
    expect(calls[0].params.page).toBe('1');
    expect(calls[1].params.page).toBe('2');
    expect(calls[0].params.page_size).toBe('20');
    expect(calls[1].params.page_size).toBe('20');
    // 筛选在第二批里保持不丢
    expect(calls[1].params.region).toBe('杭州市');
  });

  test('A3：8 维筛选逐维落到 query（键名与后端 internal/recruit/handler.go 的参数名逐字一致）', async () => {
    const { mod, calls } = loadRecruit({ data: { items: [], total: 0 } });
    await mod.getRecruitResumesApi({
      region: '杭州市',
      position_id: 3,
      credential_id: 1,
      salary_min: 5000,
      salary_max: 12000,
      experience_min: 2,
      job_nature: 'fulltime',
      available_in: '随时到岗',
    }, 1);
    const p = calls[0].params;
    expect(p.region).toBe('杭州市');
    expect(p.position_id).toBe('3');
    expect(p.credential_id).toBe('1');
    expect(p.salary_min).toBe('5000');
    expect(p.salary_max).toBe('12000');
    expect(p.experience_min).toBe('2');
    expect(p.job_nature).toBe('fulltime');
    expect(p.available_in).toBe('随时到岗');
    expect(Object.keys(p).sort()).toEqual([
      'available_in', 'credential_id', 'experience_min', 'job_nature',
      'page', 'page_size', 'position_id', 'region', 'salary_max', 'salary_min',
    ]);
  });

  test('A4：region 原样透传（归一是后端 RegionCityName 的职责，移动端不自造格式）', async () => {
    const { mod, calls } = loadRecruit({ data: { items: [], total: 0 } });
    await mod.getRecruitResumesApi({ ...emptyFilters(), region: '  苏州  ' }, 1);
    expect(calls[0].params.region).toBe('苏州'); // 只 trim，不拼省/不补「市」
  });

  test('A5：本轮不用的两维（experience_years 精确匹配 / experience_max）永远不发', async () => {
    const { mod, calls } = loadRecruit({ data: { items: [], total: 0 } });
    await mod.getRecruitResumesApi({ ...emptyFilters(), experience_min: 3 }, 1);
    expect(calls[0].params.experience_years).toBe(undefined);
    expect(calls[0].params.experience_max).toBe(undefined);
  });

  test('A6：<=0 的位置/证书/薪资维度折成「不发该键」（后端对 0 与缺省的处理不同）', async () => {
    const { mod, calls } = loadRecruit({ data: { items: [], total: 0 } });
    await mod.getRecruitResumesApi({ ...emptyFilters(), position_id: 0, credential_id: -1, salary_min: 0, salary_max: 0 }, 1);
    expect(calls[0].params.position_id).toBe(undefined);
    expect(calls[0].params.credential_id).toBe(undefined);
    expect(calls[0].params.salary_min).toBe(undefined);
    expect(calls[0].params.salary_max).toBe(undefined);
  });

  test('A6b：experience_min=0 是**有意义**的一维（后端 >= 0 保留全部）⇒ 必须发出去', async () => {
    const { mod, calls } = loadRecruit({ data: { items: [], total: 0 } });
    await mod.getRecruitResumesApi({ ...emptyFilters(), experience_min: 0 }, 1);
    expect(calls[0].params.experience_min).toBe('0');
  });

  test('A7：列表映射只读脱敏卡字段，items/total 从响应取', async () => {
    const { mod } = loadRecruit({
      data: {
        items: [{
          user_id: 7, real_name: '张*丰', real_name_masked: '张*丰',
          expected_regions: ['江苏省/苏州市'], salary_min: 6000, salary_max: 9000,
          experience_years: 3, self_intro: '五年叉车维修', updated_at: '2026-09-20T10:00:00Z',
          contact_state: 'approved', contact_source: 'recruiter',
          resume_experiences: [{ company: '某物流', role: '维修工', start_month: '2020-01', end_month: '', desc: '保养' }],
          resume_certifications: [{ credential_id: 4, cert_no: 'N1-001', expire_date: '2028-01-01', image_urls: ['should-not-be-read'] }],
          // 后端若混进敏感键，移动端**读不出来**（无对应读取行）——见契约测试 C 组
          contact_phone: '13800000000', wechat: 'wx_should_not_leak', region: '江苏省/苏州市/工业园区',
        }],
        total: 1,
      },
    });
    const r = await mod.getRecruitResumesApi(emptyFilters(), 1);
    expect(r.total).toBe(1);
    expect(r.items.length).toBe(1);
    expect(r.items[0].real_name_masked).toBe('张*丰');
    expect(r.items[0].expected_regions).toEqual(['江苏省/苏州市']);
    expect(r.items[0].resume_certifications[0].cert_no).toBe('N1-001');
    // 脱敏卡模型上**没有**任何承接这些键的字段
    expect(r.items[0].contact_phone).toBe(undefined);
    expect(r.items[0].wechat).toBe(undefined);
    expect(r.items[0].region).toBe(undefined);
    expect(r.items[0].resume_file_url).toBe(undefined);
    expect(r.items[0].photos).toBe(undefined);
    expect(r.items[0].resume_certifications[0].image_urls).toBe(undefined);
  });

  test('A8：经历映射读后端真实键（role/start_month/end_month/desc）—— K3 #1339 键名漂移回归锁', async () => {
    const { mod } = loadRecruit({
      data: {
        items: [{
          user_id: 7, real_name: '张*丰', real_name_masked: '张*丰',
          expected_regions: [], salary_min: null, salary_max: null,
          experience_years: 3, self_intro: '', updated_at: '2026-09-20T10:00:00Z',
          contact_state: 'none', contact_source: '',
          resume_experiences: [{ company: '某物流', role: '维修工', start_month: '2020-01', end_month: '', desc: '保养' }],
          resume_certifications: [],
        }],
        total: 1,
      },
    });
    const r = await mod.getRecruitResumesApi(emptyFilters(), 1);
    // 逐字段比对：读错任一键（漂移）即红——镜像夹具做不到这一点
    expect(r.items[0].resume_experiences[0]).toEqual({
      company: '某物流', role: '维修工', start_month: '2020-01', end_month: '', desc: '保养',
    });
  });
});

describe('B. 明文联系方式：恰好 6 键 + 403 分流', () => {
  test('B1：响应 6 键全部映射出来（real_name/contact_phone/wechat/resume_file_url/photos/resume_certifications）', async () => {
    const { mod, calls } = loadRecruit({
      data: {
        real_name: '张三丰',
        contact_phone: '13800000000',
        wechat: 'wx_zhangsan',
        resume_file_url: 'https://example.test/api/uploads/resume.pdf',
        photos: ['https://example.test/api/uploads/p1.jpg'],
        resume_certifications: [{ credential_id: 4, cert_no: 'N1-001', image_urls: ['https://example.test/api/uploads/c1.jpg'] }],
      },
    });
    const dto = await mod.getRecruitResumeContactApi(7);
    expect(calls[0].url).toBe('/recruit/resumes/7/contact');
    expect(dto.real_name).toBe('张三丰');
    expect(dto.contact_phone).toBe('13800000000');
    expect(dto.wechat).toBe('wx_zhangsan');
    expect(dto.resume_file_url).toBe('https://example.test/api/uploads/resume.pdf');
    expect(dto.photos).toEqual(['https://example.test/api/uploads/p1.jpg']);
    expect(dto.resume_certifications.length).toBe(1);
  });

  test('B2：明文请求带 silent（403 是预期分支，不该弹错误 toast）', async () => {
    const { mod, calls } = loadRecruit({ data: {} });
    await mod.getRecruitResumeContactApi(7);
    // 行为断言（PR-E #1665 加固）：silent 必须**真的到达** request 层——收口至 getMapped 后
    // opts 是经第 4 参透传的，只钉 const opts 声明行是接线盲位（首轮迁移漏传 4 参仍绿的教训）。
    expect(calls.length).toBe(1);
    expect(calls[0].options?.silent).toBe(true);
    // 接线面同步钉住调用形态：opts 声明与调用点一体
    const src = readText(RECRUIT);
    expect(src).toMatch(/const opts : RequestOptions = \{ url: '\/recruit\/resumes\/' \+ userId\.toString\(\) \+ '\/contact', silent: true \}/);
    expect(src).toMatch(/getMapped<RecruitContactPlain>\(opts\.url, null, [\s\S]*?\}, opts\)/);
  });

  test('B3：403 被识别为「无有效授权」而不是普通失败', () => {
    const { mod } = loadRecruit();
    // 403 由 request 出口**前置消息前缀**承载（不再是 Error 上的动态 statusCode 属性：
    // 那种写法在 UTS→Kotlin 下编不过，见 api/request.uts 的 FORBIDDEN_MESSAGE_PREFIX 注释）。
    const forbidden = new Error(FORBIDDEN_MESSAGE_PREFIX_FIXTURE + '无有效授权');
    const other = new Error('请求失败 (500)');
    expect(mod.isContactForbidden(forbidden)).toBe(true);
    expect(mod.isContactForbidden(other)).toBe(false);
    expect(mod.isContactForbidden(null)).toBe(false);
    expect(mod.isContactForbidden(new Error('网络连接失败'))).toBe(false);
    // 非 Error 入参 fail-safe（不强转崩）
    expect(mod.isContactForbidden({ statusCode: 403 })).toBe(false);
    // 前缀只在**开头**才算（含「403:」字样但不在开头的消息不算）
    expect(mod.isContactForbidden(new Error('无权限：403: 前缀不在开头'))).toBe(false);
  });

  test('B4：403 不触发登出 / 不 reLaunch（唯一出口是 401 的 handleUnauthorized）', () => {
    // #1734 两轴拆分：状态码分诊（403/404/HTTP/业务码）属「纯传输」，已沉到 api/transport.uts
    const src = readText(TRANSPORT);
    const start = src.indexOf("if (statusCode == 403) {");
    expect(start).toBeGreaterThan(-1);
    const body = src.slice(start, src.indexOf('\n    }', start));
    expect(body).not.toContain('handleUnauthorized');
    expect(body).not.toContain('logoutAndReject');
    expect(body).not.toContain('removeStorage');
    expect(body).not.toContain('reLaunch');
    // 403 真值经**消息前缀**交给调用方分流（不得再给 any 动态加 statusCode 属性）
    expect(body).toContain('FORBIDDEN_MESSAGE_PREFIX + forbiddenMsg');
    // 剥注释再判（403 分支前后的注释里正记着「编不过的旧写法」这句血账，不能误伤）
    const code = body.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/\/\/[^\n]*/g, ' ');
    expect(code).not.toMatch(/\.statusCode\s*=\s*403/);
    expect(code).not.toMatch(/as any\)\.statusCode/);
    // 两轴 seam（#1734 验收 ④）：登出/跳转是「续期编排」独占的出口，传输层整份源码都不该碰它们
    const seam = src.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/\/\/[^\n]*/g, ' ');
    expect(seam).not.toContain('handleUnauthorized');
    expect(seam).not.toContain('reLaunch');
    expect(seam).not.toContain('gateRefresh');
    expect(seam).not.toContain('renewOrExpire');
  });
});

describe('C. 打码 PDF：下载后交系统打开（不当 JSON 信封解析）', () => {
  test('C1：命中 /recruit/resumes/{id}/pdf，带 Bearer 且**不解析响应体**', async () => {
    const { mod, uni } = loadRecruit({ download: { statusCode: 200, tempFilePath: '/tmp/masked.pdf' } });
    const message = await mod.downloadAndOpenMaskedResumePdfApi(7);
    expect(message).toBe('');
    expect(uni.downloadFileCalls.length).toBe(1);
    expect(uni.downloadFileCalls[0].url).toBe('https://example.test/api/recruit/resumes/7/pdf');
    expect(uni.downloadFileCalls[0].header.Authorization).toBe('Bearer recruiter-access-token');
    expect(uni.openDocumentCalls.length).toBe(1);
    expect(uni.openDocumentCalls[0].filePath).toBe('/tmp/masked.pdf');
    expect(uni.openDocumentCalls[0].fileType).toBe('pdf');
  });

  test('C2：HTTP 非 200 ⇒ 给失败原因，**不**去 openDocument', async () => {
    const { mod, uni } = loadRecruit({ download: { statusCode: 404 } });
    const message = await mod.downloadAndOpenMaskedResumePdfApi(7);
    expect(message).toContain('404');
    expect(uni.openDocumentCalls.length).toBe(0);
  });

  test('C3：401 ⇒ 先走续期出口（不再「见 401 就 hint」），刷新真失败 ⇒ 提示重新登录、不重发', async () => {
    const { mod, uni, renewCalls } = loadRecruit({ download: { statusCode: 401 } });
    const message = await mod.downloadAndOpenMaskedResumePdfApi(7);
    expect(message).toBe('登录已过期，请重新登录');
    expect(uni.openDocumentCalls.length).toBe(0);
    // 续期出口被真的调用，且参数形态 = (实发旧 token, allowRetry=true, silent=true)
    // silent=true 是下载契约（resolve 字符串交页面 toast），续期侧不再弹一份
    expect(renewCalls).toEqual([{ forToken: 'recruiter-access-token', allowRetry: true, silent: true }]);
    expect(uni.downloadFileCalls.length).toBe(1); // 刷新失败 ⇒ 不重发
  });

  test('C4：系统没有能打开 PDF 的应用 ⇒ 明确提示，不静默', async () => {
    const { mod } = loadRecruit({ download: { statusCode: 200, tempFilePath: '/tmp/x.pdf' }, open: { fail: true } });
    const message = await mod.downloadAndOpenMaskedResumePdfApi(7);
    expect(message).toBe('无法打开此文件');
  });

  test('C5：网络失败/超时也都返回可展示文案（页面只 toast，不需要 try/catch）', async () => {
    const { mod } = loadRecruit({ download: { fail: { errMsg: 'downloadFile:fail timeout' } } });
    expect(await mod.downloadAndOpenMaskedResumePdfApi(7)).toBe('文件下载超时，请稍后重试');
    const { mod: mod2 } = loadRecruit({ download: { fail: { errMsg: 'downloadFile:fail unknown' } } });
    expect(await mod2.downloadAndOpenMaskedResumePdfApi(7)).toBe('文件下载失败，请检查网络后重试');
  });

  test('C7（#1736 验收①）：401 → 续期成功 → 带**新** token 重发一次 → 200 ⇒ 成功（三段顺序可断言）', async () => {
    const { mod, uni, renewCalls } = loadRecruit({
      downloads: [{ statusCode: 401 }, { statusCode: 200, tempFilePath: '/tmp/masked.pdf' }],
      renew: true,
    });
    const message = await mod.downloadAndOpenMaskedResumePdfApi(7);
    expect(message).toBe('');
    // 顺序：第一次发出（旧 token）→ renewOrExpire（键=实发旧 token）→ 第二次发出（新 token）
    expect(uni.downloadFileCalls.length).toBe(2);
    expect(uni.downloadFileCalls[0].header.Authorization).toBe('Bearer recruiter-access-token');
    expect(renewCalls).toEqual([{ forToken: 'recruiter-access-token', allowRetry: true, silent: true }]);
    expect(uni.downloadFileCalls[1].header.Authorization).toBe('Bearer recruiter-refreshed-token');
    expect(uni.openDocumentCalls.length).toBe(1);
  });

  test('C8（#1736 验收①后半）：重发仍 401 ⇒ 回落 unauthorizedHint，**不发第三次**', async () => {
    const { mod, uni, renewCalls } = loadRecruit({
      downloads: [{ statusCode: 401 }, { statusCode: 401 }],
      renew: true,
    });
    const message = await mod.downloadAndOpenMaskedResumePdfApi(7);
    expect(message).toBe('登录已过期，请重新登录');
    expect(uni.downloadFileCalls.length).toBe(2);
    expect(renewCalls.length).toBe(1); // 重发的 401 不再进续期（isRetry 终态）
    expect(uni.openDocumentCalls.length).toBe(0);
  });

  test('C9（#1736 对齐面）：非 401 的失败形态零变化——404 仍带状态码、不进续期', async () => {
    const { mod, renewCalls } = loadRecruit({ download: { statusCode: 404 } });
    const message = await mod.downloadAndOpenMaskedResumePdfApi(7);
    expect(message).toContain('404');
    expect(renewCalls.length).toBe(0);
  });

  test('C6：上传 PDF 与打码 PDF 走**同一个**出路（同一函数、只有路径不同）', () => {
    const src = readText(RECRUIT);
    // 打码 PDF 端点走公共出口，而不是自带一份 downloadFile 实现
    const masked = src.slice(src.indexOf('export function downloadAndOpenMaskedResumePdfApi'));
    expect(masked).toContain('downloadAndOpenAuthedFile(');
    expect(masked).not.toContain('uni.downloadFile');
    // 全文只有一处 downloadFile / 一处 openDocument 调用点
    expect((src.match(/uni\.downloadFile\(/g) || []).length).toBe(1);
    expect((src.match(/uni\.openDocument\(/g) || []).length).toBe(1);
  });
});

describe('D. 发起交换与我的交换申请', () => {
  test('D1：发起交换 POST /recruit/contact-requests，body 用小写 snake_case 二键', async () => {
    const { mod, calls } = loadRecruit({ data: { id: 11, student_user_id: 7, status: 'pending', message: '您好' } });
    const dto = await mod.createRecruitContactRequestApi(7, '您好');
    expect(calls[0].url).toBe('/recruit/contact-requests');
    expect(calls[0].params.student_user_id).toBe(7);
    expect(calls[0].params.message).toBe('您好');
    expect(dto.status).toBe('pending');
    expect(dto.id).toBe(11);
  });

  test('D2：我的交换申请列表带 page/page_size=20；响应回显字段不再读取，续读由 total 推 hasMore', async () => {
    const { mod, calls } = loadRecruit({
      data: { items: [], page: 2, page_size: 20, total: 30 },
    });
    const r = await mod.getRecruitContactRequestsApi(2, 20);
    expect(calls[0].url).toBe('/recruit/contact-requests');
    expect(calls[0].params.page).toBe('2');
    expect(calls[0].params.page_size).toBe('20');
    // ADR-0037：page / page_size 是旧「读回显」形态（③ 明确不读）；2*20=40 不 < 30 ⇒ 到底
    expect(r.total).toBe(30);
    expect(r.hasMore).toBe(false);
    expect(r.page).toBeUndefined();
    expect(r.page_size).toBeUndefined();
    // 反向：total 41 ⇒ 2*20=40 < 41 ⇒ 还有下一页（推导链真的被走通）
    const more = await loadRecruit({ data: { items: [], total: 41 } }).mod.getRecruitContactRequestsApi(2, 20);
    expect(more.hasMore).toBe(true);
  });

  // D3 / D4：`company_disabled` 是**缺席式**可选键（后端 `contact_service.go:80` 的
  // `json:"company_disabled,omitempty"`，出现即恒 `true`）。映射层收不下它 = 后面所有
  // 消费面都拿不到「授权在但明文已收回」这一维，故在读取层就归一成 boolean。
  test('D3：交换申请行不带 `company_disabled` ⇒ 归一成 false（企业可用是常态，不是「未知」）', () => {
    const { mod } = loadRecruit({ data: {} });
    const row = mod.buildRecruitContactRequest({
      id: 12, student_user_id: 7, message: '您好', status: 'approved',
      created_at: '2026-09-20T10:00:00+08:00', updated_at: '2026-09-21T10:00:00+08:00',
      expires_at: '2026-10-04T10:00:00+08:00', source: 'recruiter',
    });
    expect(row.company_disabled).toBe(false);
  });

  test('D4：行带 `company_disabled: true` ⇒ 逐字读出，且列表路径与单条路径同一映射', async () => {
    const { mod } = loadRecruit({ data: {} });
    const row = mod.buildRecruitContactRequest({
      id: 13, student_user_id: 8, message: '您好', status: 'approved',
      created_at: '2026-09-20T10:00:00+08:00', updated_at: '2026-09-21T10:00:00+08:00',
      expires_at: '2026-10-04T10:00:00+08:00', source: 'recruiter', company_disabled: true,
    });
    expect(row.company_disabled).toBe(true);
    // 后端**从不**发 false（`if approved && !usable { = true }` 是唯一赋值点）；
    // 但若哪天发了 false，映射也不得把它折成 true。
    const { mod: mod2 } = loadRecruit({ data: {} });
    expect(mod2.buildRecruitContactRequest({ company_disabled: false }).company_disabled).toBe(false);
    // 列表路径必须走同一个函数：否则两处消费会各自漂移
    const { mod: mod3 } = loadRecruit({
      data: { items: [{ id: 14, status: 'approved', company_disabled: true }], page: 1, page_size: 20, total: 1 },
    });
    const list = await mod3.getRecruitContactRequestsApi(1, 20);
    expect(list.items[0].company_disabled).toBe(true);
  });
});

// E1 / E2：同一格键现在也挂在**驱动角标的简历卡面**（后端第十五波第④批 = PR #1298，
// `internal/resume/projection.go:286` 的 `RecruitResumeCard.CompanyDisabled`）。它是**另一个赋值点**：
// 卡面填在 `fillContactStates`（`internal/recruit/service.go:64`，赋值 `:84`；列表 `:203` 与详情
// `:229` 共用这一处），明文位置那条在 `internal/core/contact_service.go:237` —— 两处同键同判据
// （approved ∧ 企业不可用），但**不是同一段代码**。票面 #1267 的列表角标那半此前被这条契约
// 卡住：卡面收不到这一维，列表页就只能显示一个说谎的「已授权」。
describe('E. 简历卡面的可用性那一格（#1267 后半）', () => {
  /** 卡面响应：只写本组关心的键（其余键缺席即映射成零值，不影响判据） */
  function cardReply(extra) {
    return {
      data: {
        items: [Object.assign({ user_id: 7, contact_state: 'approved', contact_source: 'recruiter' }, extra)],
        total: 1,
      },
    };
  }

  test('E1：卡面不带 `company_disabled` ⇒ 归一成 false（企业可用是常态，不是「未知」）', async () => {
    const { mod } = loadRecruit(cardReply({}));
    const list = await mod.getRecruitResumesApi(emptyFilters(), 1);
    expect(list.items[0].company_disabled).toBe(false);
  });

  test('E2：卡面带 `company_disabled: true` ⇒ 逐字读出，且详情卡与列表卡同一映射', async () => {
    const { mod } = loadRecruit(cardReply({ company_disabled: true }));
    const list = await mod.getRecruitResumesApi(emptyFilters(), 1);
    expect(list.items[0].company_disabled).toBe(true);
    // 详情卡（`GET /recruit/resumes/:id`）必须走同一个函数：后端两处共用 `fillContactStates`，
    // 移动端若分两份映射就会造出「列表有、详情没有」的半态
    const { mod: detail } = loadRecruit({ data: {} });
    expect(detail.buildRecruitResumeCard({ user_id: 7, company_disabled: true }).company_disabled).toBe(true);
    // 「显式 false 也不得折成 true」与 D4 同判据（两个边界各测一次，不是重复用例）
    const { mod: explicitFalse } = loadRecruit({ data: {} });
    expect(explicitFalse.buildRecruitResumeCard({ company_disabled: false }).company_disabled).toBe(false);
  });
});

// #3287：招聘端简历库关键词搜索。key=keyword 只在**归一后非空**时出现，且与 8 维筛选共存；
// 空/纯空白必须回到「不带该键」的请求形状（否则后端会把空串当条件，列表被筛成 0 条）。
describe('F. 简历库关键词（#3287）', () => {
  test('F1：keyword 与筛选、页码共存，且两端空白被裁掉', async () => {
    const { mod, calls } = loadRecruit({ data: { items: [], total: 0 } });
    await mod.getRecruitResumesApi(
      { ...emptyFilters(), region: ' 江苏 ', job_nature: '全职' },
      2,
      ' 叉车 ',
    );
    expect(calls.length).toBe(1);
    expect(calls[0].url).toBe('/recruit/resumes');
    expect(calls[0].params.page).toBe('2');
    expect(calls[0].params.page_size).toBe('20');
    expect(calls[0].params.region).toBe('江苏');
    expect(calls[0].params.job_nature).toBe('全职');
    expect(calls[0].params.keyword).toBe('叉车');
  });

  test('F2：keyword 为空 / 纯空白 ⇒ 请求里没有 keyword 键（与 A1 同形）', async () => {
    for (const kw of ['', '   ']) {
      const { mod, calls } = loadRecruit({ data: { items: [], total: 0 } });
      await mod.getRecruitResumesApi(emptyFilters(), 1, kw);
      expect(Object.keys(calls[0].params).sort()).toEqual(['page', 'page_size']);
    }
  });
});
