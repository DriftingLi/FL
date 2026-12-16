/**
 * 招聘者简历库 / 简历详情 —— **接线层**契约测试（ADR-0022 P3 = #1196）
 *
 * 与 `utils/recruiterResumeBehavior.test.js` 的分工：那个文件真跑 `api/recruit.uts`，
 * 断言请求形状与「下载后交系统打开」的行为；本文件断言**源码结构与字段边界** ——
 * 行为测试自己搭依赖，接线断了它照样可能绿。
 *
 * 守护分组（A–D 是 P3 本票的四条判据；E / R6 / R7 / F 是后续票加在同一个文件上的锁）：
 *   A. **脱敏字段清单与真源逐项对齐**：真源 = `backend/internal/resume/projection.go`
 *      的 `desensitize()`（ADR-0053 §4 / spec #1051）。**不是硬编码清单** ——
 *      本测试现读那个文件，把它的返回字段与移动端模型/映射/页面逐项对账：
 *      两端各自增一个字段都会被判红（票面要求「不得增删」）。
 *   B. **未授权态不渲染敏感面**：详情页源码里不得出现电话 / 微信 / 现居地 / 上传 PDF /
 *      工作照 / 证件原图的渲染锚点 —— 那六项只在 approved 后经 `/contact` 的 6 键取得。
 *   C. **已授权态**：真实姓名 / 电话 / 微信原生渲染；工作照可点开；上传 PDF 与打码 PDF
 *      走同一个「下载后交系统打开」的出路。
 *   D. **筛选抽屉 = 后端已支持的 8 维**（不多不少），列表「加载更多」按 page_size=20。
 *   F. **#1267 后半**：卡面 `company_disabled` 与后端 json tag 逐字对账（缺席式键 ⇒ 只认真值），
 *      且详情页在「授权在、明文已收回」那一支**不给**「发起交换」入口。
 *
 * 真源读取假设（fail-closed）：`backend/internal/resume/projection.go` 必须
 * 在**本分支的工作树里**且与 `origin/master` 逐字节一致（本票分支从 P1 切出时已带上）。
 * 读不到或读不出 `desensitize` 的返回块 ⇒ 直接判红，不静默跳过（静默跳过等于假的绿）。
 */
const fs = require('fs');
const path = require('path');

/** harness：读取层归一 + 模块归属面（ADR-0023 票 C 起，本文件不再自建 ROOT / walker） */
const h = require('./contractHarness');
/** 读取层归一只有一份（ADR-0019）：这里取的就是 `utils/utsHarness.js#readText` 本体 */
const { readText } = h;
const ROOT = h.ROOT;
const REPO_ROOT = path.join(ROOT, '..', '..');

const RECRUIT_UTS = path.join(ROOT, 'api', 'recruit.uts');
const REQUEST_UTS = path.join(ROOT, 'api', 'request.uts');
/**
 * ⚠️ 收口（#1195 + #1196 叠加）后，简历库**一级面**的唯一页面是 P2 建的
 * `pages/recruiter/resumes.uvue`（P3 原建的 `resume-library.uvue` 已并入它并删除）——
 * 本常量指向那个合并后的面。**判据一字未改**，改的只是「正文住在哪个文件里」这一层。
 */
const LIBRARY_UVUE = path.join(ROOT, 'pages', 'recruiter', 'resumes.uvue');
const DETAIL_UVUE = path.join(ROOT, 'pages', 'recruiter', 'resume-detail.uvue');
const DRAWER_UVUE = path.join(ROOT, 'pages', 'recruiter', 'components', 'recruiter-filter-drawer.uvue');
const PROJECTION_GO = path.join(REPO_ROOT, 'backend', 'internal', 'resume', 'projection.go');

const recruitSrc = readText(RECRUIT_UTS);
/**
 * #1735：DTO 类型定义已从 `api/recruit.uts` 迁到 `types/recruit.uts`（映射 / 端点 / 下载留在 api 侧）。
 * A3 / A5 / B3 / F1 的类型面与 R7 的字段对账面因此读**新文件**——**改读目标，不是删锁**：
 * 判据一字未改，只换真源所在文件。
 */
const RECRUIT_TYPES_UTS = path.join(ROOT, 'types', 'recruit.uts');
const recruitTypesSrc = readText(RECRUIT_TYPES_UTS);
const requestSrc = readText(REQUEST_UTS);
/**
 * #1734 两轴拆分后，403/404 的**写端真源**（状态码前缀常量 + handleStatus 分支）沉在
 * `api/transport.uts`，`api/request.uts` 只留一条转发 —— 本节「写端」判据因此读传输层。
 */
const TRANSPORT_UTS = path.join(ROOT, 'api', 'transport.uts');
const transportSrc = readText(TRANSPORT_UTS);
const librarySrc = readText(LIBRARY_UVUE);
const detailSrc = readText(DETAIL_UVUE);
const drawerSrc = readText(DRAWER_UVUE);
/** #3287：列表状态与取数移到 composable，纯判据在 utils；D4 的判据随真源换文件，不删锁 */
const composableSrc = readText(path.join(ROOT, 'composables', 'useRecruiterResumes.uts'));
const searchSrc = readText(path.join(ROOT, 'utils', 'recruiterResumeSearch.uts'));

/**
 * 真源：从 `desensitize()` 的 `return RecruitResumeCard{…}` 块里取 Go 字段名。
 * @returns {string[]} 形如 ['UserID','RealName',…]
 */
function desensitizeFieldsFromTruth() {
  if (!fs.existsSync(PROJECTION_GO)) {
    throw new Error(
      `真源不在此工作树：${PROJECTION_GO}\n`
      + '本票的字段清单必须与 resume/projection.go 逐项对账，读不到就不判（fail-closed，不静默跳过）。'
    );
  }
  const src = readText(PROJECTION_GO);
  const start = src.indexOf('func Desensitize(');
  if (start === -1) throw new Error('resume/projection.go 里找不到 Desensitize()');
  const retIdx = src.indexOf('return RecruitResumeCard{', start);
  if (retIdx === -1) throw new Error('desensitize() 里找不到 return RecruitResumeCard{');
  const end = src.indexOf('\n\t}', retIdx);
  if (end === -1) throw new Error('desensitize() 的返回块没找到结尾');
  const block = src.slice(retIdx, end);
  const fields = [];
  block.split('\n').forEach((line) => {
    const m = line.match(/^\s*([A-Z][A-Za-z0-9]*)\s*:/);
    if (m) fields.push(m[1]);
  });
  if (fields.length === 0) throw new Error('desensitize() 的返回块解析不出字段');
  return fields;
}

/** Go 字段名 → 后端 JSON 键（脱敏卡响应的键名，也是移动端读取的键名） */
const GO_FIELD_TO_JSON = {
  UserID: 'user_id',
  RealName: 'real_name',
  RealNameMasked: 'real_name_masked',
  ExpectedPositionID: 'expected_position_id',
  ExpectedPositionExtra: 'expected_position_extra',
  ExpectedRegions: 'expected_regions',
  SalaryMin: 'salary_min',
  SalaryMax: 'salary_max',
  SalaryNegotiable: 'salary_negotiable',
  AvailableIn: 'available_in',
  JobNature: 'job_nature',
  ExperienceYears: 'experience_years',
  SelfIntro: 'self_intro',
  ResumeExperiences: 'resume_experiences',
  ResumeCertifications: 'resume_certifications',
  UpdatedAt: 'updated_at',
};

/** 真源刻意**不含**的敏感面（Go 字段名）。出现即判失败 —— 票面判据一。 */
const FORBIDDEN_IN_DESENSITIZE = [
  'ContactPhone', 'Wechat', 'Region', 'ResumeFileURL', 'Photos', 'Visibility', 'CreatedAt',
];

describe('A. 脱敏字段清单与真源 resume/projection.go 逐项对账', () => {
  test('A1：真源可读，且 desensitize() 的字段集与票面 11 项口径一致', () => {
    const fields = desensitizeFieldsFromTruth();
    // 真源当前的实际字段（16 个 Go 字段 / 14 个业务面 + 2 个姓名别名 = 票面 11 项清单）
    expect(fields).toEqual([
      'UserID', 'RealName', 'RealNameMasked',
      'ExpectedPositionID', 'ExpectedPositionExtra', 'ExpectedRegions',
      'SalaryMin', 'SalaryMax', 'SalaryNegotiable',
      'AvailableIn', 'JobNature', 'ExperienceYears', 'SelfIntro',
      'ResumeExperiences', 'ResumeCertifications', 'UpdatedAt',
    ]);
  });

  test('A2：真源里**没有**任何敏感面字段（出现电话/微信/现居地/上传PDF/工作照/可见性即判失败）', () => {
    const fields = desensitizeFieldsFromTruth();
    const leaked = fields.filter((f) => FORBIDDEN_IN_DESENSITIZE.includes(f));
    expect(leaked).toEqual([]);
  });

  test('A3：真源字段 → 移动端 TypeScript 类型逐项齐备', () => {
    const block = recruitTypesSrc.slice(
      recruitTypesSrc.indexOf('export type RecruitResumeCard = {'),
      recruitTypesSrc.indexOf('}', recruitTypesSrc.indexOf('export type RecruitResumeCard = {')),
    );
    const missing = [];
    desensitizeFieldsFromTruth().forEach((goField) => {
      const jsonKey = GO_FIELD_TO_JSON[goField];
      if (!jsonKey) { missing.push(`${goField}(无 JSON 键映射)`); return; }
      if (!new RegExp(`\\b${jsonKey}\\s*:`).test(block)) missing.push(`${goField}→${jsonKey}`);
    });
    expect(missing).toEqual([]);
  });

  test('A4：真源字段 → 移动端映射函数 `buildRecruitResumeCard` 逐项读取（字段边界在此收敛）', () => {
    const start = recruitSrc.indexOf('export function buildRecruitResumeCard(');
    expect(start).toBeGreaterThan(-1);
    const body = recruitSrc.slice(start, recruitSrc.indexOf('\n}', start));
    const missing = [];
    desensitizeFieldsFromTruth().forEach((goField) => {
      const jsonKey = GO_FIELD_TO_JSON[goField];
      if (!jsonKey) { missing.push(`${goField}(无 JSON 键映射)`); return; }
      if (!body.includes(`obj['${jsonKey}']`)) missing.push(`${goField}→${jsonKey}`);
    });
    expect(missing).toEqual([]);
  });

  test('A5：移动端**不得读取**真源清单外的敏感键（即便后端误混进响应也读不出）', () => {
    // 只查脱敏卡映射与列表/详情页面：明文面（contact）本来就要读这些键，另行守护
    const desensitizeReads = ['contact_phone', 'wechat', 'resume_file_url', 'photos', 'image_urls', 'imageUrls'];
    const cardMapper = recruitSrc.slice(
      recruitSrc.indexOf('export function buildRecruitResumeCard('),
      recruitSrc.indexOf('\n}', recruitSrc.indexOf('export function buildRecruitResumeCard(')),
    );
    desensitizeReads.forEach((key) => {
      expect(cardMapper).not.toContain(`obj['${key}']`);
    });
    // `region`（现居地）与脱敏卡无关：卡片模型里不得有承接它的字段
    const cardType = recruitTypesSrc.slice(
      recruitTypesSrc.indexOf('export type RecruitResumeCard = {'),
      recruitTypesSrc.indexOf('}', recruitTypesSrc.indexOf('export type RecruitResumeCard = {')),
    );
    expect(cardType).not.toMatch(/\bregion\s*:/);
    expect(cardType).not.toMatch(/\bcontact_phone\s*:/);
    expect(cardType).not.toMatch(/\bwechat\s*:/);
  });
});

describe('B. 未授权态：只渲染真源清单内字段 + 给打码 PDF 次要出口', () => {
  test('B1：详情页的「联系方式」段在 contact 为空时只有「发起交换」，没有任何明文锚点', () => {
    const start = detailSrc.indexOf('<text class="section-title">联系方式</text>');
    expect(start).toBeGreaterThan(-1);
    const end = detailSrc.indexOf('<view class="card">', start);
    const section = detailSrc.slice(start, end === -1 ? detailSrc.length : end);
    // 未授权分支存在
    expect(section).toContain('v-if="!contactLoading && contact == null"');
    expect(section).toContain('发起交换');
    // 未授权分支里没有明文渲染（明文整段挂在 `contact != null` 之下）
    const unauthorizedBlock = section.slice(0, section.indexOf('contact != null'));
    expect(unauthorizedBlock).not.toContain('plainPhone');
    expect(unauthorizedBlock).not.toContain('plainWechat');
    expect(unauthorizedBlock).not.toContain('plainName');
    expect(unauthorizedBlock).not.toContain('resumeFileUrl');
    expect(unauthorizedBlock).not.toContain('photos');
  });

  test('B2：明文只在 `contact != null` 分支内取值（computed 在 contact 为空时恒空串）', () => {
    ['plainName', 'plainPhone', 'plainWechat', 'photos', 'plainCerts', 'resumeFileUrl'].forEach((name) => {
      const start = detailSrc.indexOf(`const ${name} = computed<`);
      expect(start).toBeGreaterThan(-1);
      const body = detailSrc.slice(start, detailSrc.indexOf('})', start));
      // 每个明文 computed 必须先判 contact == null 并提前返回空值
      expect(body).toContain('if (c == null) return');
    });
  });

  test('B3：脱敏卡的持证**已去图** —— 只有编号/有效期，没有证件原图', () => {
    // 卡片模型上无图片字段
    const certType = recruitTypesSrc.slice(
      recruitTypesSrc.indexOf('export type RecruitCertification = {'),
      recruitTypesSrc.indexOf('}', recruitTypesSrc.indexOf('export type RecruitCertification = {')),
    );
    expect(certType).not.toMatch(/image/i);
    // 未授权面的模板只用编号/有效期
    const maskedCertUse = detailSrc.slice(
      detailSrc.indexOf('v-for="(cert, idx) in certifications"'),
      detailSrc.indexOf('</view>', detailSrc.indexOf('v-for="(cert, idx) in certifications"')),
    );
    expect(maskedCertUse).toContain('cert.cert_no');
    expect(maskedCertUse).toContain('cert.expire_date');
    expect(maskedCertUse).not.toContain('imagesOf');
  });

  test('B4：打码 PDF 是**次要出口**且不要求授权（按钮在联系方式段之外，未授权也可点）', () => {
    expect(detailSrc).toContain('downloadAndOpenMaskedResumePdfApi(userId.value)');
    // 上传 PDF 的按钮以 resumeFileUrl 非空为前提（未授权时该值为空串 ⇒ 不渲染）
    expect(detailSrc).toMatch(/v-if="resumeFileUrl\.length > 0"/);
    expect(recruitSrc).toContain("'/recruit/resumes/' + userId.toString() + '/pdf'");
  });
});

describe('C. 已授权态：6 键明文 + 工作照可点开 + 同一个 PDF 出路', () => {
  test('C1：明文 6 键在 api 层逐键映射，且**恰好**这 6 个键', () => {
    const start = recruitSrc.indexOf('export function getRecruitResumeContactApi(');
    const body = recruitSrc.slice(start, recruitSrc.indexOf('\n}', start));
    ['real_name', 'contact_phone', 'wechat', 'resume_file_url', 'photos', 'resume_certifications'].forEach((k) => {
      expect(body).toContain(`data['${k}']`);
    });
    const readKeys = [...body.matchAll(/data\['([a-z_]+)'\]/g)].map((m) => m[1]);
    expect([...new Set(readKeys)].sort()).toEqual([
      'contact_phone', 'photos', 'real_name', 'resume_certifications', 'resume_file_url', 'wechat',
    ]);
  });

  test('C2：详情页把 6 键逐一渲染（真实姓名 / 电话 / 微信 / 工作照 / 证件 / 上传 PDF）', () => {
    expect(detailSrc).toContain('{{ emptyAsDash(plainName) }}');
    expect(detailSrc).toContain('{{ emptyAsDash(plainPhone) }}');
    expect(detailSrc).toContain('{{ emptyAsDash(plainWechat) }}');
    expect(detailSrc).toContain('v-if="photos.length > 0"');
    expect(detailSrc).toContain('v-if="plainCerts.length > 0"');
    expect(detailSrc).toContain('onPreviewPhoto(');
    expect(detailSrc).toContain('onDownloadUploadedPdf');
  });

  test('C3：上传 PDF 与打码 PDF 走同一个出口（同一个 api 函数家族）', () => {
    // 打码端点
    expect(detailSrc).toContain('downloadAndOpenMaskedResumePdfApi');
    // 上传 PDF 也走带鉴权的下载出口，而不是另起一套
    expect(detailSrc).toContain('downloadAndOpenAuthedFile(path,');
    // 页面层不得裸调 uni.downloadFile（先例：资料下载收在 api 层）
    expect(detailSrc).not.toContain('uni.downloadFile');
    expect(detailSrc).not.toContain('uni.openDocument');
  });

  test('C4：403 被当成「未授权」而不是失败 —— 不弹错误、不清登录态、不跳登录页', () => {
    expect(detailSrc).toContain('isContactForbidden(e)');
    // 详情页只有一处 reLaunch，且是招聘者身份守卫（不是 403 分支）
    const relaunches = [...detailSrc.matchAll(/uni\.reLaunch\(/g)];
    expect(relaunches.length).toBe(1);
    // 取 onLoad 钩子本体（它已按 UTS 无提升的要求挪到文件末）
    const guard = detailSrc.slice(detailSrc.indexOf('onLoad((options : OnLoadOptions)'));
    expect(guard).toContain("uni.reLaunch({ url: '/pages/recruiter/login' })");
    expect(guard).toContain('isRecruiterActive()');
    // 403 分支里不出现导航
    const contactFn = detailSrc.slice(
      detailSrc.indexOf('async function loadContact'),
      detailSrc.indexOf('async function loadDetail'),
    );
    expect(contactFn).not.toContain('reLaunch');
    expect(contactFn).not.toContain('navigateTo');
  });
});

describe('D. 筛选抽屉 = 后端 8 维（不多不少）+ 列表加载更多 page_size=20', () => {
  test('D1：抽屉渲染 8 个筛选维度，恰好对应后端 internal/recruit/handler.go 的参数名', () => {
    // 每个维度一个输入/一组 chip
    expect(drawerSrc).toContain('onRegionInput');       // region
    expect(drawerSrc).toContain('onPositionIdInput');   // position_id
    expect(drawerSrc).toContain('onCredentialIdInput'); // credential_id
    expect(drawerSrc).toContain('onSalaryMinInput');    // salary_min
    expect(drawerSrc).toContain('onSalaryMaxInput');    // salary_max
    expect(drawerSrc).toContain('onExperienceMinInput');// experience_min
    expect(drawerSrc).toContain('onJobNatureTap');      // job_nature
    expect(drawerSrc).toContain('onAvailableInTap');    // available_in
    // 8 个键在 emit 的对象里逐个落位
    const apply = drawerSrc.slice(drawerSrc.indexOf('function onApply'), drawerSrc.indexOf('function onClose'));
    ['region', 'position_id', 'credential_id', 'salary_min', 'salary_max', 'experience_min', 'job_nature', 'available_in']
      .forEach((k) => expect(apply).toContain(`${k}:`));
  });

  test('D2：本轮不用的两维（experience_years / experience_max）不得出现在抽屉与 api 的参数面', () => {
    // 注意匹配边界用 `(?![\w])` 而不是 `\b`：`_` 属于 `\w`，`\bexperience_years\b`
    // 在 `experience_years_x` 上判不出边界；同时用「非标识符字符」收尾，
    // 这样注释里写 `experience_years`（说明「本轮不用」）不会把合法的注释误伤 ——
    // 真正的判据是它们**不作为参数键**出现（下面 filterBuilder 那两条）。
    [drawerSrc].forEach((src) => {
      expect(src).not.toMatch(/experience_years(?![\w])/);
      expect(src).not.toMatch(/experience_max(?![\w])/);
    });
    const filterBuilder = recruitSrc.slice(
      recruitSrc.indexOf('function buildFilterParams('),
      recruitSrc.indexOf('/** 空筛选'),
    );
    expect(filterBuilder).not.toMatch(/experience_years(?![\w])/);
    expect(filterBuilder).not.toMatch(/experience_max(?![\w])/);
  });

  test('D3：region 未做本地归一（不拼省、不补「市」）—— 归一交给后端 RegionCityName', () => {
    expect(drawerSrc).toContain('region: region.value.trim()');
    expect(drawerSrc).not.toContain("+ '/'");
    // 「归一是后端职责」这句承重注释随 DTO 迁到 types/recruit.uts（#1735）
    expect(recruitTypesSrc).toContain('RegionCityName');
    // 移动端不得自带一份「市名 → 苏州市」的映射表（两侧都不得有）
    expect(recruitSrc).not.toMatch(/苏州市|浙江省|江苏省/);
    expect(recruitTypesSrc).not.toMatch(/苏州市|浙江省|江苏省/);
  });

  test('D4：列表「加载更多」按 page_size=20（RECRUIT_PAGE_SIZE 单点），且页码由请求侧自记', () => {
    expect(recruitSrc).toMatch(/export const RECRUIT_PAGE_SIZE : number = 20/);
    expect(recruitSrc).toMatch(/params\['page_size'\] = RECRUIT_PAGE_SIZE\.toString\(\)/);
    // 列表页累积并自增 page（响应不回显 page）
    expect(composableSrc).toContain('getRecruitResumesApi(filters.value, page, keyword.value)');
    expect(composableSrc).toContain('hasMoreRecruitResumes(page, result.items.length, result.total, RECRUIT_PAGE_SIZE)');
    // 到底判据只看「本批不足一页」或「已够 total」（判据本体在纯模块）
    expect(searchSrc).toContain('const loaded = (page - 1) * pageSize + batchCount');
    expect(searchSrc).toContain('return loaded < total');
    expect(librarySrc).toContain('@scrolltolower="onLoadMore"');
});

  test('D5：列表与详情都有招聘者身份守卫（学员态 reLaunch 到招聘者登录页，先于取数）', () => {
    [librarySrc, detailSrc].forEach((src) => {
      expect(src).toContain('isRecruiterActive()');
      expect(src).toContain("uni.reLaunch({ url: '/pages/recruiter/login' })");
    });
    // 守卫必须早于取数调用
    expect(librarySrc.indexOf('guardRecruiter()')).toBeLessThan(librarySrc.indexOf('loadResumes(true)'));
  });
});

describe('E. 403 分支在 request 出口里与 401 分开（不清态、不跳转）', () => {
  test('E1：handleStatus 有独立 403 分支（transport.uts），且不碰登录态与导航', () => {
    const start = transportSrc.indexOf('if (statusCode == 403) {');
    expect(start).toBeGreaterThan(-1);
    const body = transportSrc.slice(start, transportSrc.indexOf('\n    }', start));
    // 分支本体：读消息 → 提示 → 以消息前缀承载状态码 → 上抛 → 吃下这一支
    expect(body).toContain('showError(forbiddenMsg, silent)');
    expect(body).toContain('new Error(FORBIDDEN_MESSAGE_PREFIX + forbiddenMsg)');
    expect(body).toContain('reject(forbiddenErr)');
    expect(body).toContain('return true');
    expect(body).not.toContain('handleUnauthorized');
    expect(body).not.toContain('removeStorage');
    expect(body).not.toContain('reLaunch');
    // 401 仍是「返回 false 交给刷新/登出链」的那条（同函数，分支顺序在前）
    expect(transportSrc).toContain('if (statusCode == 401) {\n        return false\n    }');
    // 反向：request.uts 里不许留第二份解析真源（两轴拆分后 handleStatus 只有一处）
    expect(requestSrc).not.toContain('if (statusCode == 403) {');
  });

  test('E2：403 状态码**不得**再靠「给 any 动态加属性」承载（④a 编译门抓获的编不过写法）', () => {
    // 原实现 `const forbiddenAny = forbiddenErr as any; forbiddenAny.statusCode = 403`
    // 在 UTS→Kotlin 下报 error18「找不到名称 statusCode」，编译直接失败。
    // 注意：注释里可以出现这句话（作为血账记录），所以先把注释剥掉再判。
    const stripComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/\/\/[^\n]*/g, ' ');
    const code = stripComments(requestSrc) + '\n' + stripComments(transportSrc) + '\n' + stripComments(recruitSrc);
    expect(code).not.toMatch(/\.statusCode\s*=\s*\d/);
    expect(code).not.toMatch(/as any\)\.statusCode/);
  });

  test('E3：403 用**消息前缀**承载，读写两端共用同一常量（单点真源）', () => {
    // 写端：transport.uts 定义常量并在 403 分支前置到消息（#1734 后的写端真源）
    expect(transportSrc).toContain("export const FORBIDDEN_MESSAGE_PREFIX = '403:'");
    expect(transportSrc).toContain('new Error(FORBIDDEN_MESSAGE_PREFIX + forbiddenMsg)');
    // request.uts 只留转发：出口名不变（消费方仍从 './request' 取），字面量不再二次出现
    expect(requestSrc).toContain('export const FORBIDDEN_MESSAGE_PREFIX = TRANSPORT_FORBIDDEN_PREFIX');
    expect(requestSrc).not.toContain("export const FORBIDDEN_MESSAGE_PREFIX = '403:'");
    // 读端：recruit.uts 从 request import 同一常量并 startsWith 判定（不得自写字面量）
    expect(recruitSrc).toContain('FORBIDDEN_MESSAGE_PREFIX');
    expect(recruitSrc).toContain('msg.startsWith(FORBIDDEN_MESSAGE_PREFIX)');
    expect(recruitSrc).not.toContain("startsWith('403:')");
  });

  test('E4：`isContactForbidden` 的非 Error 入参走 false（fail-safe，不强转崩）', () => {
    const start = recruitSrc.indexOf('export function isContactForbidden');
    expect(start).toBeGreaterThan(-1);
    const body = recruitSrc.slice(start, recruitSrc.indexOf('\n}', start));
    expect(body).toContain('e == null');
    expect(body).toContain('e instanceof Error');
    expect(body).toContain('startsWith(FORBIDDEN_MESSAGE_PREFIX)');
  });

  test('E5：`uni.openDocument` 调用面不得出现 `showMenu`（该参数在本仓基座下不存在）', () => {
    const stripComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/\/\/[^\n]*/g, ' ');
    for (const src of [recruitSrc, requestSrc, transportSrc]) {
      const code = stripComments(src);
      // 只覆盖「openDocument 的参数对象紧跟着 showMenu」这一种形态；注释血账不算
      expect(code).not.toMatch(/openDocument\(\{[\s\S]{0,200}?showMenu\s*:/);
    }
  });

  test('E6：`API_BASE_URL` 必须来自 `config/env`（`request.uts` 并不 export 它）', () => {
    const line = recruitSrc.split('\n').find((l) => l.includes("from './request'") && l.includes('API_BASE_URL'));
    expect(line).toBeUndefined();
    expect(recruitSrc).toContain("import { API_BASE_URL } from '../config/env'");
    // 反向：confirm request.uts 确实不导出它（否则本条锁的前提变了）
    expect(requestSrc).not.toMatch(/export\s+const\s+API_BASE_URL/);
  });
});

// ---------------------------------------------------------------------------
// R6. `pages/<x>/components/**` 的相对 import 深度（④a 编译门抓获的真缺陷的形态锁）
// ---------------------------------------------------------------------------

/**
 * 背景（血账，别删）：`pages/recruiter/components/recruiter-filter-drawer.uvue` 曾写
 *   `import { JOB_NATURE_OPTIONS, … } from '../../api/recruit'`
 * 而该文件位于 `pages/recruiter/components/` ⇒ 两层只到 `pages/`，解析成 **`pages/api/recruit`（不存在）**；
 * 正确深度是**三层** `'../../../api/recruit'`。真机/编译侧现象是 ④a 编译门直接报
 *   `[plugin:uni:app-uvue] Could not resolve "../../api/recruit"  at …recruiter-filter-drawer.uvue:84:5`
 * （本地 release 与 dev 编译都在**打包/编译期**炸，属「本该编译期就红」的那类，不该拖到真机）。
 * 仓内同构位置先例全为三层：`pages/profile/components/activity-topic-card.uvue:25` → `'../../../utils/format'`、
 * `pages/profile/components/profile-user-row.uvue:31` → `'../../../stores/auth'`。
 *
 * ⚠️ **为什么只能钉「形态」而不是跑一遍**：jest **不编译 `.uvue`**（解析器是 HBuilderX 的 uvue 插件），
 *    所以这类路径错误在单测里既跑不出来、也不会 red —— 可机械核验的只有**源码形态**（相对深度）。
 *    真正的判据仍是 ④a（`npm run build:compile`）。写这条只为把同族错误拦在**源码评审**这一步。
 */
describe('R6. components 下的相对 import 深度必须三层（④a 编译门抓获的形态锁）', () => {
  // 只扫 `pages/<x>/components/**` 这一层：这一层的相对根面恰好在项目根下 **三层** 处
  const componentPages = h.filesUnder('pages', /\.uvue$/)
    .filter((p) => /\/pages\/[^/]+\/components\//.test(`/${p}`));

  test('R6a：该层至少扫到文件（fail-closed：扫不到 = 锁失效，不是通过）', () => {
    expect(componentPages.length).toBeGreaterThan(0);
    // 本条锁的当事人必须在这批里（搬家要改锁，不要删锁）
    expect(componentPages).toContain('pages/recruiter/components/recruiter-filter-drawer.uvue');
  });

  test('R6b：该层不得出现两层的 `../../api|utils|stores|types|constants` 相对 import', () => {
    const BAD = /from\s+'(\.\.\/\.\.\/(?:api|utils|stores|types|constants)\/)/;
    const offenders = [];
    for (const file of componentPages) {
      const src = readText(h.absOf(file));
      src.split('\n').forEach((line, i) => {
        if (BAD.test(line)) offenders.push(`${file}:${i + 1}  ${line.trim()}`);
      });
    }
    // 失败时把「哪一行」打出来，别只给一个 false
    expect(offenders).toEqual([]);
  });

  test('R6c：当事人现在是三层（回归锁）', () => {
    expect(drawerSrc).toContain("from '../../../api/recruit'");
    expect(drawerSrc).toContain("from '../../../api/helpers'");
    expect(drawerSrc).not.toContain("from '../../api/recruit'");
    expect(drawerSrc).not.toContain("from '../../api/helpers'");
    // #1735 后类型 import 也在这条路径纪律内（值仍走 api/recruit，类型走 types/index）
    expect(drawerSrc).toContain("from '../../../types/index'");
    expect(drawerSrc).not.toContain("from '../../types/index'");
  });

  test('R6d：锁自检 —— 合成坏样本必须被同一正则命中，好样本不命中', () => {
    const BAD = /from\s+'(\.\.\/\.\.\/(?:api|utils|stores|types|constants)\/)/;
    const GOOD = /from\s+'(\.\.\/\.\.\/\.\.\/(?:api|utils|stores|types|constants)\/)/;
    expect(BAD.test("import { x } from '../../api/recruit'")).toBe(true);
    expect(BAD.test("import { x } from '../../../api/recruit'")).toBe(false);
    expect(GOOD.test("import { x } from '../../../api/recruit'")).toBe(true);
  });

  test('R6e：仓内先例仍是三层（先例搬家/改名要改锁）', () => {
    const precedent = path.join(ROOT, 'pages', 'profile', 'components', 'activity-topic-card.uvue');
    expect(fs.existsSync(precedent)).toBe(true);
    expect(readText(precedent)).toContain("from '../../../utils/format'");
  });
});

// ---------------------------------------------------------------------------
// R7. 抽屉 ↔ api 层 filters：平铺标量 props（下行）+ 同源 emit 载荷（上行）
// ---------------------------------------------------------------------------

/**
 * 背景（血账 #1207 → #1322，别删）：
 * - **#1207（编译期）**：把跨模块对象类型挂进 `defineProps<{ filters : RecruitResumeFilters }>()`
 *   组件层逐个报 `error18 找不到名称"region"/"position_id"/…`（`import type` 与值 import 两种
 *   形态 ④a 实测都报）⇒ 当时在组件内就地声明结构等价的 `RecruitResumeFiltersProp` 绕过去。
 * - **#1322（运行期，就地类型的代价）**：编译产物 `index.kt` 里 `RecruitResumeFilters` 与
 *   `RecruitResumeFiltersProp` 是**两个互不相关的 open class**（各带自己的 `…ReactiveObject`）；
 *   父页传入值的运行时类是 `RecruitResumeFiltersReactiveObject : RecruitResumeFilters`
 *   ⇒ props 代理按声明类型强转即 `ClassCastException`，抽屉 setup 在第一处 `props.filters.*` 中断；
 *   `apply` 载荷反向同理（父页 handler 参数是 `RecruitResumeFilters`）。
 *   **结构等价 ≠ 名义兼容** —— 就地声明等于把编译期错误换成运行期错误。
 *
 * 现行形态（两半各治一边）：
 * - **下行（props）**：对象拍平成 8 个标量 props（ADR-0007 规则 N/P 全仓先例：
 *   `forum-topic-card` / `wrong-question-card`），声明 camelCase、父页按 Vue 惯例绑 kebab
 *   （先例 `:pending-count`→`pendingCount`、`:item-answer`→`itemAnswer`）；名字 camel→snake
 *   归一后与 `RecruitResumeFilters` 逐字对账（R7b），`show` 是 UI 开关不参与对账。
 * - **上行（emit）**：载荷用 `import type` 进来的**同一个 api 类型**构造对象字面量 —— 与父页
 *   `onApplyFilter(next : RecruitResumeFilters)` 的参数同一个类，名义兼容（R7d）。
 *   error18 的适用面是 **defineProps 的类型展开**，不是「组件里用 import type」：
 *   `forum-contribution-form.uvue:61,248` 有组件内 `import type` 注解的生产先例。
 *
 * ⚠️ jest 不编译 `.uvue`：这里锁的是**源码形态**；真正判据仍是 ④a（`npm run build:compile`）
 * 与 ①a 真机（`cannot be cast to …` 计数 = 0）。
 */
describe('R7. 抽屉 filters 平铺标量 props 与 api 层逐字对账 + emit 载荷同源（#1322 CCE 血账）', () => {
  const parseFields = (src, typeName) => {
    const re = new RegExp(`type\\s+${typeName}\\s*=\\s*\\{([\\s\\S]*?)\\}`);
    const m = src.match(re);
    if (!m) return null;
    return m[1]
      .split('\n')
      .map((l) => l.replace(/\/\/.*$/, '').trim())
      .filter((l) => l.length > 0 && l.includes(':'))
      .map((l) => l.split(':')[0].trim())
      .filter((n) => /^[A-Za-z_$][\w$]*$/.test(n));
  };

  /** defineProps 里允许出现的标量类型；对象 / 本地重复类型出现在 props = #1322 同族违规 */
  const SCALAR_PROP_TYPE = /^(?:string|number|boolean|string \| null|number \| null)$/;

  const camelToSnake = (s) => s.replace(/[A-Z]/g, (c) => '_' + c.toLowerCase());

  /**
   * 解析抽屉的 `defineProps<{ … }>()` 块：
   * `names` 保序（只收标量行），`nonScalar` 收违规行（对象类型 / 解析不了的行）。
   * 解析不到块本身 ⇒ null（fail-closed：由 R7a 判红，不是静默通过）。
   */
  const parseDrawerProps = (src) => {
    const m = src.match(/defineProps<\{([\s\S]*?)\}\s*>\(\)/);
    if (!m) return null;
    const names = [];
    const nonScalar = [];
    m[1].split('\n')
      .map((l) => l.replace(/\/\/.*$/, '').trim())
      .filter((l) => l.length > 0)
      .forEach((l) => {
        const fm = /^([A-Za-z_$][\w$]*)\s*:\s*(.+)$/.exec(l);
        if (fm === null || !SCALAR_PROP_TYPE.test(fm[2].trim())) { nonScalar.push(l); return; }
        names.push(fm[1]);
      });
    return { names, nonScalar };
  };

  test('R7a：两面都解析得出来（fail-closed：解析不到 = 锁失效，不是通过）', () => {
    expect(parseFields(recruitTypesSrc, 'RecruitResumeFilters')).not.toBeNull();
    expect(parseDrawerProps(drawerSrc)).not.toBeNull();
  });

  test('R7b：defineProps 标量 props（除 show）↔ api 层 8 维逐字对账（camel→snake 归一、保序）', () => {
    const api = parseFields(recruitTypesSrc, 'RecruitResumeFilters');
    const dp = parseDrawerProps(drawerSrc);
    expect(dp.nonScalar).toEqual([]);
    expect(camelToSnake('positionId')).toBe('position_id'); // 归一器自检（归一错 ⇒ 对账全盘失真）
    const dims = dp.names.filter((n) => n !== 'show').map(camelToSnake);
    expect(dims).toEqual(api);
    // 8 维的硬约束（后端 internal/recruit/handler.go 的参数面）—— 两处都必须是这 8 个
    expect(api).toEqual([
      'region', 'position_id', 'credential_id', 'salary_min',
      'salary_max', 'experience_min', 'job_nature', 'available_in',
    ]);
    expect(dp.names).toContain('show'); // UI 开关在，且不冒充筛选维
  });

  test('R7c：CCE 回归锁 —— 对象 prop 与就地重复类型都不许回来（#1322）', () => {
    const dp = parseDrawerProps(drawerSrc);
    expect(dp.nonScalar).toEqual([]); // defineProps 出现对象类型 = 名义分裂回归
    expect(drawerSrc).not.toContain('RecruitResumeFiltersProp'); // 当事人：编译产物里的第二个 open class
    expect(drawerSrc).not.toMatch(/^\s*type\s+RecruitResumeFilters\w*\s*=/m); // 同族就地类型
    // 锁自检：历史违规形态必须被同一解析器揪出来（否则本锁是恒真空转）
    const bad = parseDrawerProps('defineProps<{\n  show : boolean\n  filters : RecruitResumeFiltersProp\n}>()');
    expect(bad.nonScalar).toEqual(['filters : RecruitResumeFiltersProp']);
    expect(bad.names).toEqual(['show']);
  });

  test('R7d：emit 载荷同源 —— 两端参数是 api 层同一个类（名义兼容，反向 CCE 一并消除）', () => {
    expect(drawerSrc).toMatch(/import\s+type\s*\{\s*RecruitResumeFilters\s*\}\s*from\s*'\.\.\/\.\.\/\.\.\/types\/index'/);
    const apply = drawerSrc.slice(drawerSrc.indexOf('function onApply'), drawerSrc.indexOf('function onClose'));
    expect(apply).toContain('const next : RecruitResumeFilters =');
    expect(apply).toContain('} as RecruitResumeFilters');
    expect(apply).toContain("emit('apply', next)");
    // 父页 handler 的参数类型就是它（两端同一个类 ⇒ 桥接强转不会 CCE）
    expect(librarySrc).toContain('function onApplyFilter(next : RecruitResumeFilters)');
  });

  test('R7e：父页逐维绑定 8 个 props（漏绑一维 = undefined 下发，运行期才炸），且旧对象下发不回来', () => {
    const start = librarySrc.indexOf('<recruiter-filter-drawer');
    expect(start).toBeGreaterThan(-1);
    const tag = librarySrc.slice(start, librarySrc.indexOf('/>', start));
    const api = parseFields(recruitTypesSrc, 'RecruitResumeFilters');
    api.forEach((f) => {
      // 声明 camelCase、模板绑 kebab（Vue 归一；先例 :item-answer → itemAnswer）
      expect(tag).toContain(`:${f.replace(/_/g, '-')}="filters.${f}"`);
    });
    expect(tag).not.toContain(':filters=');
    expect(tag).toContain('@apply="onApplyFilter"'); // 上行接线仍在
  });

  test('R7f：锁自检 —— 字段对账器能识别增删（合成样本）', () => {
    const a = parseFields('export type T = {\n  x : string\n  y : number | null\n}', 'T');
    const b = parseFields('type T2 = {\n  x : string\n}', 'T2');
    expect(a).toEqual(['x', 'y']);
    expect(b).toEqual(['x']);
    expect(a).not.toEqual(b); // 少一维必须判不等
    // 对账面同样自检：模拟抽屉漏掉 salaryMax 一维，必须与 api 判不等
    const api = parseFields(recruitTypesSrc, 'RecruitResumeFilters');
    const drawerLike = ['show', 'region', 'positionId', 'credentialId', 'salaryMin', 'salaryMax', 'experienceMin', 'jobNature', 'availableIn'];
    const dims = (ns) => ns.filter((n) => n !== 'show').map(camelToSnake);
    expect(dims(drawerLike)).toEqual(api);
    expect(dims(drawerLike.filter((n) => n !== 'salaryMax'))).not.toEqual(api);
  });
});

// ---------------------------------------------------------------------------
// T. DTO 迁出 api 层（#1735）：类型落 types/recruit.uts，映射与出口留在 api/recruit.uts
// ---------------------------------------------------------------------------

/**
 * 背景：#1735 把 api/recruit.uts 的 12 个 DTO 类型定义搬到 types/recruit.uts（job / points /
 * featured / notification / search 已是这个形态：DTO 落 `types/<域>.uts`，页面经 `types/index`
 * 消费，api 层只做映射与出口）。本组是本票的**新增面**——上面 A3/A5/B3/F1/R7 只是换真源文件，
 * 这一组才判「搬得干净、没有留下第二处真源」。
 *
 * 判据取法与 `utils/apiBatchAContract.test.js` 的 job 段同构（那边 DOMAINS 不含 recruit，
 * 故 recruit 的同族锁落在这里，不新开测试文件——新增 suite 会连带炸 devFinishContract 的用例计数）。
 */
const TYPES_INDEX_UTS = path.join(ROOT, 'types', 'index.uts');
const typesIndexSrc = readText(TYPES_INDEX_UTS);

/** 本票搬走的 12 个 DTO（票面写「9 个」，实测 12 个 —— 见正文的差异说明） */
const RECRUIT_DTOS = [
  'RecruitJob', 'RecruitJobListResult', 'RecruitJobInput',
  'RecruitApplication', 'RecruitApplicationListResult', 'RecruitMe',
  'RecruitCertification', 'RecruitResumeCard', 'RecruitResumeListResult',
  'RecruitResumeFilters', 'RecruitContactPlain', 'RecruitContactRequest',
];

describe('T. DTO 落 types/recruit.uts（#1735）：单一真源 + api 层零内联 + 消费面重定向', () => {
  test('T1：12 个 DTO 全部在 types/recruit.uts 里声明', () => {
    RECRUIT_DTOS.forEach((t) => {
      expect(recruitTypesSrc).toContain(`export type ${t} = {`);
    });
  });

  test('T2：api/recruit.uts 零内联 `export type`，类型一律经 types/index 消费', () => {
    expect(recruitSrc).not.toMatch(/^export type /m);
    expect(recruitSrc).toMatch(/import\s+type\s*\{[^}]*\bRecruitResumeCard\b[^}]*\}\s*from\s*'\.\.\/types\/index'/);
    // 值导出仍在 api 侧（搬家不动出口面）
    RECRUIT_DTOS.forEach((t) => {
      expect(recruitSrc).not.toContain(`export type ${t}`);
    });
  });

  test('T3：types/index barrel re-export recruit 类型（UTS 合法形态：inline type modifier）', () => {
    expect(typesIndexSrc).toMatch(/export\s*\{[^}]*\btype RecruitResumeFilters\b[^}]*\}\s*from\s*'\.\/recruit'/);
    RECRUIT_DTOS.forEach((t) => {
      expect(typesIndexSrc).toContain(`type ${t}`);
    });
  });

  test('T4：消费面的 type import 指向 types/index，值 import 仍指向 api/recruit', () => {
    // 页面/工具：类型不再从 api/recruit 取
    [librarySrc, detailSrc, drawerSrc, readText(path.join(ROOT, 'utils', 'recruitDisplay.uts')),
      readText(path.join(ROOT, 'pages', 'recruiter', 'jobs.uvue')),
      readText(path.join(ROOT, 'pages', 'recruiter', 'home.uvue')),
      readText(path.join(ROOT, 'pages', 'recruiter', 'contacts.uvue')),
      readText(path.join(ROOT, 'pages', 'recruiter', 'applications.uvue')),
      readText(path.join(ROOT, 'pages', 'recruiter', 'job-edit.uvue')),
    ].forEach((src) => {
      expect(src).not.toMatch(/import\s+type\s*\{[^}]*\}\s*from\s*'\.\.(?:\/\.\.)*\/api\/recruit'/);
      expect(src).not.toMatch(/import\s*\{[^}]*\btype\s/); // inline type modifier 混在值 import 里也不许回来
    });
    // 值出口没搬家（抽两处代表：列表页的加载入口、抽屉的 chip 文案常量）
    expect(librarySrc).toContain("from '../../api/recruit'");
    expect(drawerSrc).toContain("from '../../../api/recruit'");
    // 类型确实是从 types/index 取的（不是就地重声明）
    expect(drawerSrc).not.toMatch(/^\s*type\s+RecruitResumeFilters\w*\s*=/m);
  });
});

// ---------------------------------------------------------------------------
// F. 企业可用性那一格（#1267 后半）：卡面键的字段边界 + 详情页的收口
// ---------------------------------------------------------------------------

const CARD_TYPE_GO = path.join(REPO_ROOT, 'backend', 'internal', 'resume', 'projection.go');

/**
 * 真源侧：后端 `RecruitResumeCard.CompanyDisabled` 的 json tag（含 `omitempty`）。
 * 卡类型随投影住 `backend/internal/resume/projection.go`（P2 波 4e 起；原先在 `internal/service/recruit_service.go`）。
 * 读不到 ⇒ 返回 null 由用例判红：真源搬家要**改锁**，不是把锁删掉当成通过。
 */
function cardCompanyDisabledTagFromTruth() {
  if (!fs.existsSync(CARD_TYPE_GO)) return null;
  return cardCompanyDisabledTagFrom(readText(CARD_TYPE_GO));
}

/** 同一套解析，暴露给自检（自检必须跑在锁真正用的那个解析器上，不是跑在它的手抄副本上） */
function cardCompanyDisabledTagFrom(src) {
  const m = /CompanyDisabled\s+bool\s+`json:"([^"]+)"/.exec(src);
  return m === null ? null : m[1];
}

/** 剥 HTML 注释后的详情页源码（注释里写着「保留唯一出口『发起交换』」，不剥就会自证通过） */
const detailClean = detailSrc.replace(/<!--[\s\S]*?-->/g, ' ');

describe('F. 卡面 company_disabled：字段边界只认真值 + 详情页「授权在、明文已收回」的收口', () => {
  test('F1：真源确有此键且是 omitempty ⇒ 移动端两处边界逐字同一个归一形状，且不写 false 分支', () => {
    expect(cardCompanyDisabledTagFromTruth()).toBe('company_disabled,omitempty');
    // 类型面：键在，且归一成 boolean（可空性由**字段边界**收口，不下渗给页面）
    const typeStart = recruitTypesSrc.indexOf('export type RecruitResumeCard = {');
    const cardType = recruitTypesSrc.slice(typeStart, recruitTypesSrc.indexOf('}', typeStart));
    expect(cardType).toMatch(/company_disabled\s*:\s*boolean/);
    // 映射面：缺席式键在**两处边界**逐字同一个归一形状（一个键折成两种形状 = 暗示它们不等价）
    const norm = "company_disabled: toBool(obj['company_disabled']),";
    expect((recruitSrc.match(new RegExp(norm.replace(/[?*()|[\]{}\\]/g, '\\$&'), 'g')) || []).length).toBe(2);
    // 出现即真 ⇒ 不得写 `== false` 分支：那等于把「后端还没这个键」读成「企业可用」
    const mapStart = recruitSrc.indexOf('export function buildRecruitResumeCard(');
    const body = recruitSrc.slice(mapStart, recruitSrc.indexOf('\n}', mapStart));
    expect(body).toContain(norm);
    expect(body).not.toMatch(/obj\['company_disabled'\]\s*(?:===?|!=)\s*false/);
    const crStart = recruitSrc.indexOf('export function buildRecruitContactRequest(');
    expect(recruitSrc.slice(crStart, recruitSrc.indexOf('\n}', crStart))).toContain(norm);
  });

  test('F1 自检：tag 对账器认得 `omitempty` 的增删（合成样本，跑的是锁真正用的那个解析器）', () => {
    expect(cardCompanyDisabledTagFrom('CompanyDisabled bool `json:"company_disabled,omitempty"`')).toBe('company_disabled,omitempty');
    // 真源哪天去掉 omitempty ⇒ 上面那条相等就会红（这里先证明解析器看得见那个变化）
    expect(cardCompanyDisabledTagFrom('CompanyDisabled bool `json:"company_disabled"`')).not.toBe('company_disabled,omitempty');
    // 字段改名 / 搬家 ⇒ null（判红，而不是拿一个空字符串去比不相等）
    expect(cardCompanyDisabledTagFrom('CompanyGone bool `json:"company_disabled,omitempty"`')).toBeNull();
  });

  test('F2：详情页措辞出自单点，且「已收回」优先于「未授权」两种成因（不互相顶替）', () => {
    expect(detailSrc).toMatch(/import\s*\{[^}]*companyDisabledNotice[^}]*\}\s*from\s*'\.\.\/\.\.\/utils\/recruitDisplay'/);
    const hintStart = detailSrc.indexOf('const contactStateHint = computed<');
    const hint = detailSrc.slice(hintStart, detailSrc.indexOf('\n    })', hintStart));
    // 单点函数是**第一**支：企业被停用时不能再说「需学员授权后才能查看」（那是另一种成因）
    expect(hint).toContain('companyDisabledNotice(companyDisabled.value)');
    expect(hint.indexOf('companyDisabledNotice')).toBeLessThan(hint.indexOf('已发起交换申请'));
    // 判据只有卡面那个键：详情页不得拿 `contact_state` 反推可用性（服务端事实不由客户端重推）
    const flagStart = detailSrc.indexOf('const companyDisabled = computed<');
    const flag = detailSrc.slice(flagStart, detailSrc.indexOf('\n    })', flagStart));
    expect(flag).toContain('c!.company_disabled');
    expect(flag).not.toContain('contact_state');
  });

  test('F3：企业被停用时**不给**「发起交换」入口（#705：必失败的入口比没有入口更贵）', () => {
    // 只数模板段：`onCreateRequest` 的函数声明本来就要在（那是出口的实现，不是入口）
    const tpl = detailClean.slice(0, detailClean.indexOf('</template>'));
    const lines = tpl.split('\n').filter((l) => l.includes('onCreateRequest'));
    expect(lines.length).toBe(1);
    expect(lines[0]).toContain('v-if="!companyDisabled"');
    // 唯一出口的门就在按钮那一行（下一行才是按钮文字）：门与出口之间不留缝
    const btnIdx = tpl.split('\n').indexOf(lines[0]);
    expect(tpl.split('\n')[btnIdx + 1]).toContain('发起交换');
    // 未授权（企业可用）那一支仍在：不能为了这一格把唯一出口整段删掉
    expect(detailClean).toContain('<text class="btn-primary-text">发起交换</text>');
    // 两种成因分面渲染：停用走 `.contact-notice`，未授权走 `.paragraph`（一行两态）
    expect(detailClean).toContain(
      '<text :class="companyDisabled ? \'contact-notice\' : \'paragraph\'">{{ contactStateHint }}</text>');
    // 那句话只有一处渲染行：复制成两行 = 多一个会各自漂移的落点（v-if/v-else 的写法就属于这一类）
    expect((detailClean.match(/\{\{ contactStateHint \}\}/g) || []).length).toBe(1);
    // uvue 里 class 没定义 = 静默没样式 ⇒ 用了就要钉住它存在
    expect(detailSrc.slice(detailSrc.indexOf('<style'))).toContain('.contact-notice');
  });
});
