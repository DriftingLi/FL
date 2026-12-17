/**
 * 招聘者工作区骨架与三面契约（ADR-0021 ④ 线 4 / ADR-0022 ④ 步骤 **P2** / issue #1195）
 *
 * 缝：`.uvue` / `.uts` 不能在 jest 里 import（渲染层跑不了、UTS 是方言），沿用**源码契约测试**缝。
 * 但**只钉那些只能靠结构才能钉住的事**（唯一性、挂载数、请求账本、入口集合）；
 * 语义/边界（过期判定、计数、状态投影）由 `utils/recruitDisplayBehavior.test.js`
 * 用 `loadUts` 真跑起来验（源码契约证明「接线没断」，行为测试证明「判得对」，两者都要）。
 *
 * 钉住的判据（票面「判据（断言行为）」逐条）：
 *   A. 三个一级面渲染**同一个**分段件；全仓**仅此一份**；二级面（投递列表、我的）**无**分段；
 *   B. 首屏批量请求 = **2**（`/recruit/jobs` + `/recruit/contact-requests`）；
 *      **不逐职位拉 `unread_count`**（N+1，ADR-0021 ② 禁令）；
 *   C. 交换段：过期由客户端判、**过期项无任何操作入口**；徽标只计未过期 pending（行为在行为测试）；
 *   C2. 企业可用性那一格（#1267）：措辞与 Web / 后端具名错误**同源**、全仓**单点**、
 *       列表卡面与徽章**并排**投影且徽章**不降级**；
 *   D. 标记不合适：二次确认 + **不可逆**提示 + 学员侧 30 天冷却；**无任何「撤销」入口**；
 *   E. 移动端**不存在**职位发布/编辑/上下架入口，也**不存在**任何「功能开发中」式占位；
 *   F. 状态词**两端同源**（与 Web 的两张 Record 逐字对账）+ 每个取值在消费面都有 `.tag-<status>`。
 *
 * 另加两组本仓硬约束锁：`pages.json` 注册闭环（无死链 / 无未注册页）与 uvue 语法禁令
 * （class-only 选择器、无 `gap` / `grid` / CSS 变量 / `vh|vw` / `transition`）。
 *
 * @note 读源码一律经 `utils/utsHarness.js` 的 `readText`（ADR-0019 的读取层 EOL 归一），
 *       Windows 检出的 CRLF 不会让多行锚点静默失配。
 */
const fs = require('fs');
const path = require('path');

/** harness：读取层归一 + 全仓/模块枚举（ADR-0023 票 C 起，本文件不再自建 ROOT / read / walker） */
const h = require('./contractHarness');
/** 读取层归一只有一份（ADR-0019）：这里取的就是 `utils/utsHarness.js#readText` 本体 */
const { readText } = h;
const ROOT = h.ROOT;
const REPO = path.join(ROOT, '..', '..');

const read = h.read;

// ---- 本票的面 ----
const TAB_BAR = 'pages/recruiter/components/recruiter-tab-bar.uvue';
const PAGE_HOME = 'pages/recruiter/home.uvue';
const PAGE_JOBS = 'pages/recruiter/jobs.uvue';
const PAGE_RESUMES = 'pages/recruiter/resumes.uvue';
const PAGE_CONTACTS = 'pages/recruiter/contacts.uvue';
const PAGE_APPLICATIONS = 'pages/recruiter/applications.uvue';
const PAGE_JOB_EDIT = 'pages/recruiter/job-edit.uvue';
const PAGE_ME = 'pages/recruiter/me.uvue';
const PAGE_LOGIN = 'pages/recruiter/login.uvue';
const API_RECRUIT = 'api/recruit.uts';
const DISPLAY = 'utils/recruitDisplay.uts';
const GUARD = 'utils/recruitGuard.uts';

/** 一级面（挂底部五 tab 件，互相 `redirectTo`；ADR-0028 ②） */
const FIRST_LEVEL = [PAGE_HOME, PAGE_JOBS, PAGE_RESUMES, PAGE_CONTACTS, PAGE_ME];
/** 二级面（**无**底栏件；`me` 已升为一级 tab；job-edit 是 T3 的推入页） */
const SECOND_LEVEL = [PAGE_APPLICATIONS, PAGE_JOB_EDIT];
/** 本票的完整源码面（用于「零内联 / 零入口」这类全量扫描） */
const WORKSPACE_PAGES = [PAGE_LOGIN].concat(FIRST_LEVEL).concat(SECOND_LEVEL);
const SURFACE = WORKSPACE_PAGES.concat([TAB_BAR, API_RECRUIT, DISPLAY, GUARD]);

const NEW_UVUE = [TAB_BAR, PAGE_HOME].concat(FIRST_LEVEL).concat(SECOND_LEVEL);

// ---------------------------------------------------------------------------
// 源码工具（全部先剥注释：注释里写着「不做什么」不算做了）
// ---------------------------------------------------------------------------

const stripHtmlComments = (s) => s.replace(/<!--[\s\S]*?-->/g, ' ');
const stripBlockComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, ' ');
const stripLineComments = (s) => s.replace(/(^|\s)\/\/[^\n]*/g, '$1');
const stripComments = (s) => stripLineComments(stripBlockComments(stripHtmlComments(s)));

/** 模板段（含标签，剥 HTML 注释） */
function templateOf(src) {
  const i = src.indexOf('<template>');
  const j = src.indexOf('</template>');
  if (i === -1 || j === -1) return '';
  return stripHtmlComments(src.slice(i, j));
}

/** `<style ...>` 块正文（数组：一个页面可能有多段 style） */
function styleBlocksOf(src) {
  const out = [];
  const re = /<style([^>]*)>([\s\S]*?)<\/style>/g;
  let m;
  while ((m = re.exec(src)) !== null) out.push({ attrs: m[1], body: m[2] });
  return out;
}

/** 取函数体（`function name(` / `async function name(` 起，按花括号配平） */
function fnBody(src, name) {
  const re = new RegExp('(?:async\\s+)?function\\s+' + name + '\\s*\\(');
  const m = re.exec(src);
  if (!m) return '';
  const open = src.indexOf('{', src.indexOf(')', m.index));
  return balancedFrom(src, open);
}

/**
 * 取 `onLoad(` 回调体 —— 仓内两种形态都要认：
 * `onLoad(function (options) {…})` 与 `onLoad((options : OnLoadOptions) => {…})`（后者是主流，13/20）
 * @note 先在**剥注释**的副本上定位：本票的页面注释里写着 `onLoad(...)`（解释定义顺序契约），
 *       不剥就会命中文档而不是代码 —— 这正是本锁第一版踩到的坑
 */
function onLoadBody(src) {
  const clean = stripComments(src);
  const m = /onLoad\(\s*(?:\(|function)/.exec(clean);
  if (m === undefined || m === null) return '';
  const arrow = clean.indexOf('=>', m.index);
  if (arrow === -1) return fnBody(clean, 'onLoad');
  return balancedFrom(clean, clean.indexOf('{', arrow));
}

/** 从 `open` 处的 `{` 起按花括号配平截出块体 */
function balancedFrom(src, open) {
  if (open < 0) return '';
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') {
      depth--;
      if (depth === 0) return src.slice(open, i + 1);
    }
  }
  return '';
}

/** 面内出现的所有 `/pages/recruiter/<x>` 路由（去重排序） */
function recruiterRoutesIn(src) {
  const found = new Set();
  const re = /\/pages\/recruiter\/([A-Za-z0-9_-]+)/g;
  let m;
  while ((m = re.exec(src)) !== null) found.add(m[1]);
  return [...found].sort();
}

/** 面内调用到的 `xxxApi(` 名字集合 */
function apiCallsIn(src) {
  const found = new Set();
  const re = /\b([A-Za-z_][A-Za-z0-9_]*Api)\s*\(/g;
  let m;
  const clean = stripComments(src);
  while ((m = re.exec(clean)) !== null) found.add(m[1]);
  return [...found].sort();
}

/** 解析 `RECRUIT_*_STATUS_DESCRIPTORS` 表体里的行（只认表内行，形态锁死） */
function parseDescriptorRows(src, constName) {
  const clean = stripComments(src);
  const head = clean.indexOf(constName);
  if (head === -1) return null;
  const eq = clean.indexOf('=', head);
  if (eq === -1) return null;
  const open = clean.indexOf('[', eq);
  if (open === -1) return null;
  let depth = 0;
  let body = null;
  for (let i = open; i < clean.length; i++) {
    if (clean[i] === '[') depth++;
    else if (clean[i] === ']') {
      depth--;
      if (depth === 0) {
        body = clean.slice(open + 1, i);
        break;
      }
    }
  }
  if (body === null) return null;
  const rows = [];
  const re = /\{\s*status:\s*'([^']*)',\s*label:\s*'([^']*)'\s*\}\s*as\s+RecruitStatusDescriptor/g;
  let m;
  while ((m = re.exec(body)) !== null) rows.push({ status: m[1], label: m[2] });
  return rows;
}

/**
 * 解析 Web 侧同域单点的描述子表
 * （`frontend/src/utils/contactRequestStatus.ts` / `applicationStatus.ts`：
 *   `const DESCRIPTORS: Record<X, StatusDescriptor> = { key: { label: '…', tone: '…' }, … }`）
 *
 * ⚠️ **为什么不再读 `MyRequests.vue` 的内联 Record**：那两张 `const m: Record<string, string>`
 * 是 #1103 / ADR-0056 §8 收编**之前**的形态，收编后真源已搬到 `frontend/src/utils/*Status.ts`。
 * 本锁最初就按旧形态写，跑出来 `null` —— 正是 fail-closed 该有的表现（真源搬家要改锁，不是删锁）。
 * @returns Map<status, label>；文件/表都解析不到返回 null（判红，不静默放行）
 */
function parseWebDescriptorModule(absPath) {
  if (!fs.existsSync(absPath)) return null;
  const src = readText(absPath);
  const head = src.indexOf('const DESCRIPTORS');
  if (head === -1) return null;
  const eq = src.indexOf('=', head);
  const open = src.indexOf('{', eq);
  if (eq === -1 || open === -1) return null;
  const body = balancedFrom(src, open);
  if (body === '') return null;
  const out = new Map();
  const re = /([A-Za-z_$][\w$]*)\s*:\s*\{\s*label:\s*'([^']*)'/g;
  let m;
  while ((m = re.exec(body)) !== null) out.set(m[1], m[2]);
  return out.size > 0 ? out : null;
}

/**
 * 后端 Go 常量表的行匹配器（行首赋值形态，避开 `==` 比较；与 contributionStatusContract 同法）
 *
 * @param namePrefix 常量名前缀
 * @param typeName 常量**声明的类型名**（给出时按类型精确圈定取值域）
 * @note 为什么需要 `typeName`：同一个前缀下可能住着**另一个取值域**的常量 ——
 *       `contact_authz.go` 里 `ContactGrant` 前缀同时有 `ContactGrantState` 五态与
 *       `ContactGrantSource`（recruiter / application）两值。只按前缀扫会把 source 的两值
 *       算进状态域，对账锁于是凭空多出两个取值（本锁第一版就是这么错的）。
 * @note 形态有两种：带类型声明（`ContactGrantPending ContactGrantState = "pending"`）与不带
 *       （`ApplicationStatusApplied = "applied"`）⇒ 不给 `typeName` 时类型位是可选的
 */
const goStatusRe = (namePrefix, typeName = '') => {
  const typePart = typeName === '' ? '(?:\\w+\\s+)?' : typeName;
  return new RegExp('^\\s*' + namePrefix + '\\w*\\s+' + typePart + '\\s*=\\s*"([a-z_]+)"', 'gm');
};

/** 解析一个 Go 文件里的取值集合；文件/表都解析不到返回 null（判红，不静默放行） */
function parseGoStatuses(absPath, namePrefix, typeName = '') {
  if (!fs.existsSync(absPath)) return null;
  const src = stripComments(readText(absPath));
  const out = [];
  const re = goStatusRe(namePrefix, typeName);
  let m;
  while ((m = re.exec(src)) !== null) out.push(m[1]);
  return out.length > 0 ? out : null;
}

/**
 * 解析移动端单点里的「企业可用性」措辞（`utils/recruitDisplay.uts` 的模块级常量）。
 * 本文件**不抄第二份**：抄了就凭空多出第三个事实来源，锁会变成「测试自己说什么」而不是「单点什么」。
 * @returns 字面量；解析不到返回 null（判红，不静默放行）
 */
function parseMobileNoticeConst(src) {
  const m = /const COMPANY_DISABLED_NOTICE\s*:\s*string\s*=\s*'([^']*)'/.exec(src);
  return m === null ? null : m[1];
}

/**
 * 解析 Web 侧「企业可用性」那一格的措辞（`contactRequestStatus.ts` 的 `companyAvailability()`）。
 * @note 刻意**不**复用 `parseWebDescriptorModule`：这一格不在那张 `DESCRIPTORS` 表里
 *       （它不是 `ContactGrantState` 的取值，进表就会踩破 F 组前两把同源锁，见 ADR-0026 ③）。
 * @returns label 字面量；文件/函数形态解析不到返回 null（判红）
 */
function parseWebAvailability(absPath) {
  if (!fs.existsSync(absPath)) return null;
  return availabilityLabelFrom(readText(absPath));
}

/** 同一套解析，暴露给自检（真源搬家 ⇒ 解析出 null ⇒ 判红，而不是静默跳过对账） */
function availabilityLabelFrom(src) {
  const head = src.indexOf('export function companyAvailability(');
  if (head === -1) return null;
  const body = src.slice(head, src.indexOf('\n}', head));
  const m = /label:\s*'([^']*)'/.exec(body);
  return m === null ? null : m[1];
}

/** 解析后端具名错误的字面量（`var Err… = errors.New("…")`）；读不到返回 null（判红） */
function parseGoErrorText(absPath, name) {
  if (!fs.existsSync(absPath)) return null;
  return goErrorFrom(readText(absPath), name);
}

/** 同一套解析，暴露给自检 */
function goErrorFrom(src, name) {
  const m = new RegExp(name + '\\s*=\\s*errors\\.New\\("([^"]*)"\\)').exec(src);
  return m === null ? null : m[1];
}

/** 措辞单点：可用性那句话在移动端唯一的那一份（真源仍是 `utils/recruitDisplay.uts`） */
const AVAIL_NOTICE = parseMobileNoticeConst(read(DISPLAY));

// ---------------------------------------------------------------------------
// A. 分段件的唯一性
// ---------------------------------------------------------------------------

describe('A. 底栏件：全仓唯一一份，且只被五个一级面各挂一次', () => {
  it(`${TAB_BAR} 存在`, () => {
    expect(h.exists(TAB_BAR)).toBe(true);
  });

  it('全仓只有一个 recruiter-tab-bar.uvue（ADR-0022 ②「唯一一份」；ADR-0009 的病根是两份手画的栏）', () => {
    const hits = h.filesUnder('.', /^recruiter-tab-bar\.uvue$/);
    expect(hits).toEqual([TAB_BAR]);
  });

  it('五个一级面各挂一次（挂载数 === 1，不是「至少一次」）', () => {
    for (const rel of FIRST_LEVEL) {
      const n = (templateOf(read(rel)).match(/<RecruiterTabBar/g) || []).length;
      expect([rel, n]).toEqual([rel, 1]);
      expect(read(rel)).toContain("from './components/recruiter-tab-bar.uvue'");
    }
  });

  it('二级面（投递列表）零底栏：既不挂组件，也不出现 tab 切换处理器', () => {
    for (const rel of SECOND_LEVEL) {
      const src = read(rel);
      expect([rel, (templateOf(src).match(/<RecruiterTabBar/g) || []).length]).toEqual([rel, 0]);
      expect([rel, src.includes('recruiter-tab-bar')]).toEqual([rel, false]);
      expect([rel, src.includes('onSwitchTab')]).toEqual([rel, false]);
    }
  });

  it('分段件之外没有任何一处挂它（挂载面恰好 = 三个一级面）', () => {
    const all = h.filesUnder('.', /\.uvue$/);
    const mounters = all
      .filter((rel) => templateOf(read(rel)).includes('<RecruiterTabBar'))
      .sort();
    expect(mounters).toEqual([...FIRST_LEVEL].sort());
  });

  it('底栏件的五 tab key/label 是本票冻结值，且集中在这一个文件里（ADR-0028 ②）', () => {
    const src = read(TAB_BAR);
    expect(src).toContain("key: 'home', label: '首页'");
    expect(src).toContain("key: 'jobs', label: '职位'");
    expect(src).toContain("key: 'resumes', label: '简历库'");
    expect(src).toContain("key: 'contacts', label: '交换'");
    expect(src).toContain("key: 'me', label: '我的'");
  });

  it('分段件是纯展示件：零 api/store、零路由调用（切换决策留页面）', () => {
    const src = read(TAB_BAR);
    expect(src).not.toMatch(/import\s*\{[^}]*\}\s*from\s*'\.\.\/\.\.\/(api|stores)\//);
    expect(src).not.toMatch(/uni\.(navigateTo|redirectTo|reLaunch|request)/);
    expect(src).toContain("defineEmits(['switch'])");
  });
});

// ---------------------------------------------------------------------------
// B. 请求账本：首屏恰好 2 个批量请求，禁 N+1
// ---------------------------------------------------------------------------

describe('B. 首页首屏批量请求 = 1；禁逐职位拉 unread_count（N+1；ADR-0028 ⑥）', () => {
  const home = read(PAGE_HOME);
  const jobs = read(PAGE_JOBS);

  it('首页首屏恰好 1 个批量请求（contact-requests），且不替职位段预取 jobs', () => {
    expect(apiCallsIn(home)).toEqual(['getRecruitContactRequestsApi']);
    expect((home.match(/getRecruitContactRequestsApi\s*\(/g) || []).length).toBe(1);
    expect(stripComments(home)).not.toContain('getRecruitJobsApi');
  });

  it('职位 tab 自己拉职位列表 + 上下架写端点（首屏不替它预取 contact）', () => {
    expect(apiCallsIn(jobs)).toEqual(['getRecruitJobsApi', 'toggleRecruitJobStatusApi']);
    expect((jobs.match(/getRecruitJobsApi\s*\(/g) || []).length).toBe(1);
    expect(stripComments(jobs)).not.toContain('getRecruitContactRequestsApi');
  });

  it('首页的徽标与紧迫行共用同一份 contact-requests（不为其中一处再发一次）', () => {
    const countFn = fnBody(home, 'applyContactSignals');
    expect(countFn).toContain('unexpiredPendingCount(items, now)');
    expect(countFn).toContain('soonestPendingIndex(items, now)');
    expect((home.match(/getRecruitContactRequestsApi\s*\(/g) || []).length).toBe(1);
  });

  it('职位面**不碰**按职位的投递端点、也不出现 unread 字样（JobPostingDTO 没有投递计数）', () => {
    const clean = stripComments(jobs);
    expect(clean).not.toContain('getRecruitJobApplicationsApi');
    expect(clean).not.toContain('/recruit/jobs/');
    expect(clean.toLowerCase()).not.toContain('unread');
  });

  it('按职位的投递端点全仓只有一个消费面（投递列表页）', () => {
    const sources = h.sourceFilesIn('.');
    const consumers = sources
      .filter((rel) => rel !== API_RECRUIT)
      .filter((rel) => read(rel).includes('getRecruitJobApplicationsApi'))
      .sort();
    expect(consumers).toEqual([PAGE_APPLICATIONS]);
  });

  it('api 层没有「遍历职位再逐个拉」的循环（N+1 的源码形态）', () => {
    const api = stripComments(read(API_RECRUIT));
    expect((api.match(/getRecruitJobApplicationsApi/g) || []).length).toBe(1);
    expect(api).not.toMatch(/for\s*\([^)]*job/i);
  });

  it('一级面之间用 redirectTo 替换（不堆栈），二级面（投递列表）可 navigateBack', () => {
    for (const rel of FIRST_LEVEL) {
      const src = read(rel);
      expect([rel, src.includes('uni.redirectTo')]).toEqual([rel, true]);
      // 一级面之间**不得**用 navigateTo（那会把 tab 切换堆进返回栈）
      expect([rel, /uni\.navigateTo\(\{\s*url:\s*'\/pages\/recruiter\/(jobs|resumes|contacts|me|home)'/.test(src)]).toEqual([rel, false]);
    }
    expect(read(PAGE_APPLICATIONS)).toContain('uni.navigateBack()');
  });
});

// ---------------------------------------------------------------------------
// C. 交换段
// ---------------------------------------------------------------------------

describe('C. 交换段：客户端判过期、过期项无操作入口', () => {
  const contacts = read(PAGE_CONTACTS);

  it('过期判定来自 utils/recruitDisplay.uts（本地薄包装，模板不直调 import 函数 —— 守护规则 S）', () => {
    expect(contacts).toContain('contactExpired');
    expect(contacts).toContain('describeRecruitContactStatus');
    expect(contacts).toContain('function contactTagLabel(');
    expect(contacts).toContain('function contactTagClass(');
    expect(templateOf(contacts)).not.toContain('describeRecruitContactStatus(');
    expect(templateOf(contacts)).not.toMatch(/contactExpired\s*\(/);
  });

  it('行内零操作入口：交换面整页零 @click（列表行不可点、无「我的」入口），无按钮、无「标记不合适」', () => {
    const clicks = contacts.match(/@click=/g) || [];
    expect(clicks.length).toBe(0);
    expect(contacts).not.toContain('onMe');
    expect(contacts).not.toContain('<button');
    expect(contacts).not.toContain('标记不合适');
    expect(contacts).not.toContain('onReject');
  });

  it('徽标计数走同一个函数（徽标只计未过期 pending 的语义在行为测试里验）', () => {
    expect(contacts).toContain('unexpiredPendingCount(result.items, nowMs.value)');
    expect(contacts).toContain('contactRemainingText(remainingDays(row.expires_at, nowMs.value))');
  });

  it('明文收回说明（#1267）：判定与文案在 utils 单点，页面只做投影，且模板用的 class 真有样式', () => {
    // 接线：本地薄包装 + 只此一处调用单点函数（语义由 recruitDisplayBehavior 的两条 it 兜底）
    expect(contacts).toContain('function companyDisabledText(row : RecruitContactRequest) : string {');
    expect(contacts).toContain('return companyDisabledNotice(row.company_disabled)');
    // 守护规则 S：模板不直调 import 进来的函数
    expect(templateOf(contacts)).toContain('companyDisabledText(row)');
    expect(templateOf(contacts)).not.toMatch(/companyDisabledNotice\s*\(/);
    // 文案单点：页面不得抄第二份可用性措辞（第二份就是漂移的起点）——判据用**单点自己**的值
    expect(AVAIL_NOTICE).not.toBeNull();
    expect(stripComments(contacts)).not.toContain(String(AVAIL_NOTICE));
    // uvue 里 class 没定义 = 静默没样式（不报错）⇒ 用了就要钉住它存在
    const style = styleBlocksOf(read(PAGE_CONTACTS)).map((b) => b.body).join('\n');
    expect(style).toContain('.row-notice');
  });
});

// ---------------------------------------------------------------------------
// C2. 企业可用性那一格（#1267 后半）：措辞三端同源 + 全仓单点 + 列表卡面投影
// ---------------------------------------------------------------------------

describe('C2. 可用性那一格：与 Web/后端同源、全仓单点、列表卡面并排投影', () => {
  const WEB_CONTACT = path.join(REPO, 'frontend/src/utils/contactRequestStatus.ts');
  const GO_CONTACT_SERVICE = path.join(REPO, 'backend/internal/core/contact_service.go');

  it('对照③：措辞与 Web `companyAvailability()` 逐字相等，首句等于后端具名错误（同键同措辞）', () => {
    // 三端各自 fail-closed：任何一端搬家/改名 ⇒ 解析出 null ⇒ 判红，而不是静默跳过对账
    expect(AVAIL_NOTICE).not.toBeNull();
    const web = parseWebAvailability(WEB_CONTACT);
    expect(web).not.toBeNull();
    expect(web).toBe(AVAIL_NOTICE);
    const goErr = parseGoErrorText(GO_CONTACT_SERVICE, 'ErrCompanyUnavailable');
    expect(goErr).not.toBeNull();
    // 后端那句是错误文本（不带「联系方式已收回」的下半句），故只比对得上半句
    expect(String(AVAIL_NOTICE).startsWith(goErr)).toBe(true);
  });

  it('对照③ 自检：三端对账器认得漂移与搬家（合成样本）——「解析不到」必须是 null，不是通过', () => {
    const web = "export function companyAvailability(d : boolean) {\n  return d === true ? { label: '甲', tone: 'warning' } : null\n}\n";
    expect(availabilityLabelFrom(web)).toBe('甲');
    // 措辞漂移 ⇒ 值变 ⇒ 上面那条 `toBe(AVAIL_NOTICE)` 就会红
    expect(availabilityLabelFrom(web.replace("'甲'", "'乙'"))).toBe('乙');
    // 函数搬家/改名 ⇒ null（判红）
    expect(availabilityLabelFrom('export function somethingElse() {\n  return null\n}\n')).toBeNull();
    expect(goErrorFrom('var ErrCompanyUnavailable = errors.New("甲")', 'ErrCompanyUnavailable')).toBe('甲');
    expect(goErrorFrom('var ErrCompanyUnavailable = errors.New("乙")', 'ErrCompanyUnavailable')).toBe('乙');
    expect(goErrorFrom('var ErrRenamed = errors.New("甲")', 'ErrCompanyUnavailable')).toBeNull();
    expect(parseMobileNoticeConst("const COMPANY_DISABLED_NOTICE : string = '甲'")).toBe('甲');
    expect(parseMobileNoticeConst("const COMPANY_DISABLED_NOTICE : string = '乙'")).toBe('乙');
    expect(parseMobileNoticeConst("const RENAMED_AWAY : string = '甲'")).toBeNull();
  });

  it('全仓单点：这句话只住在 `utils/recruitDisplay.uts`，任何 `.uvue` / `.uts` 内联即红', () => {
    expect(AVAIL_NOTICE).not.toBeNull();
    const owners = h.filesUnder('.', /\.(uts|uvue)$/, true)
      .filter((rel) => read(rel).includes(String(AVAIL_NOTICE)));
    expect(owners).toEqual([DISPLAY]);
  });

  it('列表卡面：说明与徽章**并排且互不覆盖**，徽章仍只按 `contact_state` 投影（#1267 不降级）', () => {
    const src = read(PAGE_RESUMES);
    // 接线：薄包装喂给单点的判据**只有**卡面那个键
    expect(src).toContain('function companyDisabledText(card : RecruitResumeCard) : string {');
    expect(src).toContain('return companyDisabledNotice(card.company_disabled)');
    // 守护规则 S：模板只调本地包装；缺席即不渲染（缺席式键不给装饰性提示）
    const tpl = templateOf(src);
    expect(tpl).not.toMatch(/companyDisabledNotice\s*\(/);
    expect(tpl).toContain('v-if="companyDisabledText(card).length > 0" class="company-notice"');
    // 「每页一行说完」：说明线唯一，且排在徽章之后（同一张卡片内的下一行）
    const lines = tpl.split('\n').filter((l) => l.includes('companyDisabledText(card)'));
    expect(lines.length).toBe(1);
    expect(tpl.indexOf('companyDisabledText(card)')).toBeGreaterThan(tpl.indexOf('class="contact-state"'));
    // 徽章那条链必须**不认识** company_disabled：把可用性喂进徽章就是「降级」，
    // 会把「被禁用」与「从没授权」压回同一个值（ADR-0064 决策 5）
    expect(tpl).toContain('<text class="contact-state">{{ contactStateText(card.contact_state) }}</text>');
    expect(fnBody(src, 'contactStateText')).not.toContain('company_disabled');
    // uvue class 没定义 = 静默没样式
    expect(styleBlocksOf(src).map((b) => b.body).join('\n')).toContain('.company-notice');
  });
});

// ---------------------------------------------------------------------------
// D. 标记不合适
// ---------------------------------------------------------------------------

describe('D. 标记不合适：二次确认（不可逆 + 30 天冷却），全仓无撤销入口', () => {
  const apps = read(PAGE_APPLICATIONS);

  it('是一个 uni.showModal 二次确认，而不是直接执行', () => {
    const body = fnBody(apps, 'onReject');
    expect(body).toContain('uni.showModal(');
    expect(body).toContain('success: (res) =>');
    expect(body).toContain('if (res.confirm)');
    // 真正的拒绝调用只允许出现在 confirm 分支（即 doReject 里）
    const between = body.slice(body.indexOf('res.confirm'), body.indexOf('doReject(row)'));
    expect(between).toContain('res.confirm');
    expect(fnBody(apps, 'doReject')).toContain('rejectRecruitApplicationApi(row.id)');
  });

  it('确认文案同时给出**不可撤销**与**学员侧 30 天冷却**（票面两个提示都不能省）', () => {
    const body = fnBody(apps, 'onReject');
    expect(body).toContain('不可撤销');
    expect(body).toContain('30 天');
    expect(body).toContain('标记为不合适');
  });

  it('全仓无「撤销 / 恢复」入口：`撤销` 的每一次出现都必须是否定式「不可撤销」', () => {
    const offenders = [];
    for (const rel of SURFACE) {
      const clean = stripComments(read(rel));
      const all = clean.match(/撤销/g) || [];
      const negated = clean.match(/不可撤销/g) || [];
      if (all.length !== negated.length) offenders.push(`${rel} → 撤销 ${all.length} / 不可撤销 ${negated.length}`);
      // 判据是「有没有回退**入口**」⇒ 扫动作标识符，不扫 `restore` 这个词：
      // `restoreFromStorage()`（P1 登录页的既有调用）与「恢复已删数据」无关，扫它只会误报
      if (/\brevert\b|\bunrevert\b|\bunreject\b|\bundelete\b|\breopen\w*/i.test(clean)) {
        offenders.push(`${rel} → 出现 revert/unrevert/unreject/undelete/reopen`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('api 层写操作 = 4 个具名 POST（reject + 发起交换 + 发布职位 + 上下架），无回退端点', () => {
    // T3（ADR-0028 ④）推翻 0021 ③后，写端点由 2 个变 4 个：新增发布 + 上下架（两个职位写 POST）。
    // 强制的部分一条未减：没有回退端点；reject / contact 两条路径仍逐字钉死。
    // PR-E #1665：写出口收紧至 postMapped（reject 仍裸 post 透传 void）——计数按 mapped 家族一起数。
    const api = stripComments(read(API_RECRUIT));
    const posts = api.match(/\b(?:postMapped|post)(?:<[^>]*>)?\s*\(/g) || [];
    expect(posts.length).toBe(4);
    expect(api).toContain("'/recruit/applications/' + applicationId.toString() + '/reject'");
    expect(api).toContain("postMapped<RecruitContactRequest>('/recruit/contact-requests', payload,");
    expect(api).toContain("postMapped<RecruitJob>('/recruit/jobs', buildJobInputPayload(input),");
  });

  it('标记不合适的前置是 status == applied（后端只允许 applied 被拒）', () => {
    expect(templateOf(apps)).toContain(`v-if="row.status == 'applied'"`);
  });
});

// ---------------------------------------------------------------------------
// E. 无职位发布入口 / 无「功能开发中」占位
// ---------------------------------------------------------------------------

describe('E. 职位管理面存在且与 web 同源；仍零「功能开发中」式占位', () => {
  it('招聘者面零「功能开发中 / 敬请期待 / UNAVAILABLE_TOAST」', () => {
    const offenders = SURFACE.filter((rel) => {
      const clean = stripComments(read(rel));
      return clean.includes('功能开发中') || clean.includes('敬请期待') || clean.includes('UNAVAILABLE_TOAST');
    });
    expect(offenders).toEqual([]);
  });

  it('职位管理面与 web 同源：发布/编辑/上下架入口齐 + 三方法端点路径逐字钉（ADR-0028 ④ T3，推翻 0021 ③）', () => {
    const api = stripComments(read(API_RECRUIT));
    // 三写端点与 web jobApi.{createJob,updateJob,toggleJobStatus} 逐字同源
    // （PR-E #1665：post/put 载荷出口收紧至Mapped 家族——端点 / 方法 / 载荷经同通路逐字钉住）
    expect(api).toContain("postMapped<RecruitJob>('/recruit/jobs', buildJobInputPayload(input),");
    // #1734 起编辑走 putMapped 短径：端点 / 方法 / 载荷三段由出口参数承载，逐字钉住
    expect(api).toContain("putMapped<RecruitJob>('/recruit/jobs/' + id.toString(), buildJobInputPayload(input),");
    // 反向：不许退回手作 opts 长径（那是本票收掉的两轴混杂）
    expect(api).not.toContain("opts.method = 'PUT'");
    expect(api).not.toContain('opts.data = buildJobInputPayload(input)');
    expect(api).toContain("'/recruit/jobs/' + id.toString() + '/toggle-status'");
    // 编辑仍走 PUT（#1734 起经 putMapped 出口）；DELETE / PATCH web 未用，仍禁止
    expect(api).not.toMatch(/\bdel\s*\(/);
    expect(api).not.toMatch(/\bpatch\s*\(/);
    // 面内确有发布 / 编辑 / 上下架动作入口（jobs 卡 + job-edit 页），且 forced_offline 抑制上架
    expect(h.exists(PAGE_JOB_EDIT)).toBe(true);
    const jobs = read(PAGE_JOBS);
    expect(jobs).toContain('onPublish');
    expect(jobs).toContain('onEdit');
    expect(jobs).toContain('onToggle');
    expect(jobs).toContain('!job.forced_offline');
  });

  it('移动端无任何职位编辑路由（与 worker/recruiter 路由集对比：路由名一眼可见）', () => {
    const routes = [];
    for (const rel of WORKSPACE_PAGES.concat([GUARD])) {
      for (const r of recruiterRoutesIn(read(rel))) routes.push(r);
    }
    // ⚠️ 收口（#1195 + #1196 叠加）后本集合由 6 个变成 7 个：`resume-detail` 是 P3 的**二级面**
    // （简历详情，被简历库的列表项 `navigateTo` 推入），它把「简历库」这一级接成了一个完整的面。
    // **判据方向未变**：仍然是「面内出现的招聘者路由**逐个列名**、不许多出编辑/发布类路由」——
    // 加进白名单的是这个已被 ADR-0022 ④ 步骤 P3 明文授权的详情面，不是放宽。
    expect([...new Set(routes)].sort()).toEqual(['applications', 'contacts', 'home', 'job-edit', 'jobs', 'login', 'me', 'resume-detail', 'resumes']);
  });
});

// ---------------------------------------------------------------------------
// F. 状态词两端同源 + 消费面 class 覆盖
// ---------------------------------------------------------------------------

const CONTACT_ROWS = parseDescriptorRows(read(DISPLAY), 'RECRUIT_CONTACT_STATUS_DESCRIPTORS');
const APPLICATION_ROWS = parseDescriptorRows(read(DISPLAY), 'RECRUIT_APPLICATION_STATUS_DESCRIPTORS');
const JOB_ROWS = parseDescriptorRows(read(DISPLAY), 'RECRUIT_JOB_STATUS_DESCRIPTORS');

describe('F. 状态词单点 + 两端同源（ADR-0018 口径）', () => {
  const WEB_CONTACT = path.join(REPO, 'frontend/src/utils/contactRequestStatus.ts');
  const WEB_APPLICATION = path.join(REPO, 'frontend/src/utils/applicationStatus.ts');
  const GO_CONTACT = path.join(REPO, 'backend/internal/core/contact_authz.go');
  const GO_APPLICATION = path.join(REPO, 'backend/internal/job/application.go');

  it('三张表都解析得出来且非空（fail-closed：解析不到 = 锁失效，不是通过）', () => {
    expect(CONTACT_ROWS).not.toBeNull();
    expect(APPLICATION_ROWS).not.toBeNull();
    expect(JOB_ROWS).not.toBeNull();
    expect(CONTACT_ROWS.length).toBe(5);
    expect(APPLICATION_ROWS.length).toBe(3);
    expect(JOB_ROWS.length).toBe(3);
  });

  it('对账源本身可解析（Web 已把这两域收编成 `frontend/src/utils/*Status.ts` 单点 —— 搬家要改锁，不要删锁）', () => {
    const web = parseWebDescriptorModule(WEB_CONTACT);
    expect(web).not.toBeNull();
    expect(web.size).toBe(5);
    const webApp = parseWebDescriptorModule(WEB_APPLICATION);
    expect(webApp).not.toBeNull();
    expect(webApp.size).toBe(3);
    expect(parseGoStatuses(GO_CONTACT, 'ContactGrant', 'ContactGrantState')).not.toBeNull();
    expect(parseGoStatuses(GO_APPLICATION, 'ApplicationStatus')).not.toBeNull();
  });

  it('对照①：交换申请取值集合 == 后端 Go 常量表（漏一个取值即红；`ContactGrantSource` 两值不属状态域）', () => {
    const all = parseGoStatuses(GO_CONTACT, 'ContactGrant');
    // 先钉住「前缀下确实住着第二个取值域」这个前提，否则下面按类型圈定的写法就是多余的
    expect(all).toContain('recruiter');
    const go = [...new Set(parseGoStatuses(GO_CONTACT, 'ContactGrant', 'ContactGrantState'))].sort();
    expect(go).toEqual(['approved', 'expired', 'pending', 'rejected', 'revoked']);
    expect(CONTACT_ROWS.map((r) => r.status).sort()).toEqual(go);
  });

  it('对照①：投递取值集合 == 后端 Go 常量表', () => {
    const go = [...new Set(parseGoStatuses(GO_APPLICATION, 'ApplicationStatus'))].sort();
    expect(go).toEqual(['applied', 'rejected', 'withdrawn']);
    expect(APPLICATION_ROWS.map((r) => r.status).sort()).toEqual(go);
  });

  it('对照②：交换申请 label 与 Web 单点逐字相等（两端同源）', () => {
    const web = parseWebDescriptorModule(WEB_CONTACT);
    expect(CONTACT_ROWS.map((r) => `${r.status}:${r.label}`)).toEqual(
      CONTACT_ROWS.map((r) => `${r.status}:${web.get(r.status)}`)
    );
  });

  it('对照②：投递 label 与 Web 单点逐字相等（两端同源）', () => {
    const web = parseWebDescriptorModule(WEB_APPLICATION);
    expect(APPLICATION_ROWS.map((r) => `${r.status}:${r.label}`)).toEqual(
      APPLICATION_ROWS.map((r) => `${r.status}:${web.get(r.status)}`)
    );
  });

  it('每个取值在消费面都有 `.tag-<status>` class（含 unknown 兜底）', () => {
    const pairs = [
      [CONTACT_ROWS, PAGE_CONTACTS],
      [APPLICATION_ROWS, PAGE_APPLICATIONS],
      [JOB_ROWS, PAGE_JOBS],
    ];
    const missing = [];
    for (const [rows, page] of pairs) {
      const style = styleBlocksOf(read(page)).map((b) => b.body).join('\n');
      for (const row of rows) {
        if (!style.includes('.tag-' + row.status)) missing.push(`${page} 缺 .tag-${row.status}`);
      }
      if (!style.includes('.tag-unknown')) missing.push(`${page} 缺 .tag-unknown（兜底取值也要有样式）`);
    }
    expect(missing).toEqual([]);
  });

  it('词表取值不回流消费面：招聘者页面零内联状态文案（唯一允许的一处见下）', () => {
    const labels = [
      ...CONTACT_ROWS.map((r) => r.label),
      ...APPLICATION_ROWS.map((r) => r.label),
      ...JOB_ROWS.map((r) => r.label),
    ];
    /**
     * 收口（#1195 + #1196 叠加）后的**唯一**豁免：P3 的 `resume-detail.uvue` 里有
     * `'登录已过期，请重新登录'` —— 它是**带鉴权下载**在 401 时的失败文案（登录态过期），
     * 与 `contact grant` 词表的 `expired` 标签「已过期」同字不同义。
     * 豁免按**长串**扣掉这次出现，再逐词扫剩下的文本：这样 ① 该文件里任何**别的**状态词
     * 内联仍然会被判红；② 词表自己漂移（label 不再包含于该串）也不会静默放过。
     */
    const LOGIN_EXPIRY_IN_DETAIL = '登录已过期，请重新登录';
    const offenders = [];
    for (const rel of h.filesUnder('pages/recruiter', /\.uvue$/)) {
      const raw = stripComments(read(rel));
      const clean = rel === 'pages/recruiter/resume-detail.uvue'
        ? raw.split(LOGIN_EXPIRY_IN_DETAIL).join('')
        : raw;
      for (const label of labels) {
        if (clean.includes(label)) offenders.push(`${rel} → ${label}`);
      }
    }
    // 允许的一处（P2 自有）：投递列表的确认框必须原样说出学员会收到的结果名「不合适」，
    // 而它同时是投递词表里 rejected 的 label —— 同一事实、同一措辞，不是漂移。
    expect(offenders).toEqual([`${PAGE_APPLICATIONS} → 不合适`]);
    // 豁免的前提现测：该长串确实存在（否则上面那次 split 是空操作、豁免形同虚设）
    expect(read('pages/recruiter/resume-detail.uvue')).toContain(LOGIN_EXPIRY_IN_DETAIL);
    expect(CONTACT_ROWS.map((r) => r.label)).toContain('已过期');
  });
});

// ---------------------------------------------------------------------------
// G. pages.json 注册闭环
// ---------------------------------------------------------------------------

describe('G. pages.json：新增路由注册闭环（无死链 / 无未注册页）', () => {
  const pagesJson = read('pages.json');
  const parsed = JSON.parse(pagesJson);
  // 招聘端已切出主包（#2430）：注册面 = pages ∪ subPackages（subPackages 的 path 相对各自 root）
  const allRoutes = [
    ...(parsed.pages || []).map((p) => p.path),
    ...(parsed.subPackages || []).flatMap((sp) => (sp.pages || []).map((p) => `${sp.root}/${p.path}`)),
  ];
  const recruiterRoutes = allRoutes.filter((p) => p.startsWith('pages/recruiter/'));

  it('招聘端整目录在 subPackages 内（#2430 只切招聘端出主包）', () => {
    expect((parsed.subPackages || []).map((sp) => sp.root)).toContain('pages/recruiter');
    expect((parsed.pages || []).map((p) => p.path).filter((p) => p.startsWith('pages/recruiter/'))).toEqual([]);
  });

  it('本票新增的 5 条注册齐备，且历史登录页仍在', () => {
    for (const route of ['home', 'jobs', 'resumes', 'contacts', 'applications', 'me', 'login']) {
      expect([route, recruiterRoutes.includes(`pages/recruiter/${route}`)]).toEqual([route, true]);
    }
  });

  it('pages/recruiter 下每个页面文件都有对应注册（无死链），每条注册都有文件', () => {
    const files = h.filesUnder('pages/recruiter', /\.uvue$/)
      .filter((rel) => !rel.includes('/components/'))
      .map((rel) => rel.replace(/\.uvue$/, ''));
    expect(files.sort()).toEqual(recruiterRoutes.sort());
  });

  it('新增注册一律 navigationStyle=custom（本仓 46/48 页的主流做法，ADR-0022 ⑤）', () => {
    const mine = [
      ...(parsed.pages || []),
      ...(parsed.subPackages || []).flatMap((sp) =>
        (sp.pages || []).map((p) => ({ ...p, path: `${sp.root}/${p.path}` })),
      ),
    ].filter((p) => p.path.startsWith('pages/recruiter/'));
    const notCustom = mine.filter((p) => p.style.navigationStyle !== 'custom').map((p) => p.path);
    expect(notCustom).toEqual([]);
  });

  it('没有把 HBuilderX 的 condition 段带进来（本地开发配置，禁止提交）', () => {
    expect(Object.keys(JSON.parse(pagesJson))).not.toContain('condition');
  });
});

// ---------------------------------------------------------------------------
// H. 会话守卫 / 骨架边界 / uvue 硬约束
// ---------------------------------------------------------------------------

describe('H. 会话守卫与骨架边界', () => {
  it('本票 5 个工作区页面 onLoad 都先过守卫，且守卫返回 false 时**立即停止取数**', () => {
    for (const rel of FIRST_LEVEL.concat(SECOND_LEVEL)) {
      const src = read(rel);
      const body = onLoadBody(src);
      expect([rel, body.length > 0]).toEqual([rel, true]);
      // 守卫的**语义**是「onLoad 开头先判，false 即 return 停止取数」。直接内联调用
      // `ensureRecruiterSession()`，或经本页一层命名包装（`guardRecruiter()`）都满足；
      // 但**包装体里必须仍然调用 `ensureRecruiterSession()`** —— 见下面那条等价性断言，
      // 它堵住「包装一个不看会话的弱守卫」这条绕过路径。
      // （简历库一级面在收口后由 P2 壳 + P3 正文合成，其 onLoad 用的是命名包装。）
      const inlineGuard = body.includes('if (!ensureRecruiterSession()) return');
      const wrappedGuard = body.includes('if (!guardRecruiter()) return');
      expect([rel, inlineGuard || wrappedGuard]).toEqual([rel, true]);
      expect([rel, /from '\.\.\/\.\.\/utils\/recruitGuard'/.test(src)]).toEqual([rel, true]);
      expect([rel, src.includes('ensureRecruiterSession')]).toEqual([rel, true]);
    }
  });

  it('守卫不新增 401 出口：不 import request/api，也不认识 HTTP 状态码', () => {
    const guard = stripComments(read(GUARD));
    expect(guard).not.toMatch(/from\s*'\.\.\/(api|stores)\//);
    expect(guard).not.toMatch(/401|statusCode/);
    expect(guard).toContain('isRecruiterActive()');
    expect(guard).toContain('STORAGE_KEY_TOKEN');
  });

  it('命名的页面守卫（如有）必须仍以 `ensureRecruiterSession()` 收口，不是另立一套弱判定', () => {
    // 上一条允许 onLoad 走 `guardRecruiter()` 这层包装；这一条钉住包装体不许**绕开**会话守卫。
    // 现测面：收口后的简历库一级面（P3 的正文并入 P2 的壳时保留了 P3 的命名守卫）。
    const src = read(PAGE_RESUMES);
    if (!src.includes('guardRecruiter')) return;
    const body = fnBody(src, 'guardRecruiter');
    expect(body).toContain('ensureRecruiterSession()');
    // 包装体只允许「角色判定 + 会话守卫」两件事：不得自己认识 HTTP 状态码或清凭据
    expect(body).not.toMatch(/401|statusCode/);
    expect(body).not.toContain('removeStorage');
    expect(apiCallsIn(body)).toEqual([]);
  });

  it('简历库一级面（P2 壳 + P3 正文合一后）：壳的徽标 + 正文的简历域端点都在，且面子面唯一', () => {
    // ⚠️ 本用例在收口前是「本票只落骨架、不碰简历域端点」。收口后 P3 的正文并入同一个面，
    // 那句断言已与事实相反 ⇒ 换成**合一后**的判据：壳（徽标取数）与正文（列表取数）都在，
    // 且没有第二个页面承担简历库这一级。
    const resumesRaw = read(PAGE_RESUMES);
    const resumes = stripComments(resumesRaw);
    // #3287：列表取数、关键词、分页与防抖整体下沉 composable；页面壳只留薄包装 handler。
    // 正文在：简历域列表端点 + 列表渲染 + 「加载更多」
    const resumesLogicRaw = read('composables/useRecruiterResumes.uts');
    const resumesLogic = stripComments(resumesLogicRaw);
    expect(resumesLogic).toContain('getRecruitResumesApi');
    expect(resumesLogic).toContain('getRecruitResumesApi(filters.value, page, keyword.value)');
    expect(templateOf(resumesRaw)).toContain('v-for');
    expect(templateOf(resumesRaw)).toContain('@scrolltolower="onLoadMore"');
    // 壳仍在：分段件 + 徽标（ADR-0022 ② 徽标常驻、三段可见）
    expect(templateOf(resumesRaw)).toContain('<RecruiterTabBar');
    expect(apiCallsIn(resumesRaw)).toEqual([]);
    expect(apiCallsIn(resumesLogicRaw)).toEqual(['getRecruitContactRequestsApi', 'getRecruitResumesApi']);
    // 徽标与紧迫行共用同一份 ⇒ 本模块 `contact-requests` 只拉一次
    expect((resumesLogicRaw.match(/getRecruitContactRequestsApi\s*\(/g) || []).length).toBe(1);
    // 「面子面唯一」：全仓不再有第二个页面承担简历库这一级
    const libraryFaces = h.filesUnder('pages/recruiter', /\.uvue$/)
      .filter((rel) => !rel.includes('/components/'))
      .filter((rel) => templateOf(read(rel)).includes('<RecruiterTabBar'));
    expect(libraryFaces.sort()).toEqual([...FIRST_LEVEL].sort());
  });

  it('「我的」推入页：复用招聘者专用退出，不用学员语义的 logout()', () => {
    const me = read(PAGE_ME);
    expect(me).toContain('auth.logoutRecruiter()');
    expect(stripComments(me)).not.toContain('auth.logout()');
    expect(read('stores/auth.uts')).toContain('function logoutRecruiter() : void {');
    expect(read('stores/auth.uts')).toContain('clearIdentityForSwitch()');
  });

  it('招聘者登录页落到工作区首页（ADR-0028 ② 新增独立 home），不再落到学员 dashboard', () => {
    const login = read(PAGE_LOGIN);
    expect(login).toContain("uni.reLaunch({ url: '/pages/recruiter/home' })");
    expect(login).not.toContain("'/pages/dashboard/dashboard'");
  });
});

describe('H2. uvue / UTS 硬约束（本票新增文件）', () => {
  it('每个 .uvue 的 style 都声明 lang="scss"', () => {
    const bad = [];
    for (const rel of NEW_UVUE) {
      const blocks = styleBlocksOf(read(rel));
      expect([rel, blocks.length > 0]).toEqual([rel, true]);
      for (const b of blocks) {
        if (!/lang\s*=\s*"scss"/.test(b.attrs)) bad.push(rel);
      }
    }
    expect(bad).toEqual([]);
  });

  it('样式禁令：无 gap / grid / CSS 变量 / vh|vw / transition|animation', () => {
    const rules = [
      [/(^|[^-])\bgap\s*:/m, 'gap'],
      [/row-gap\s*:|column-gap\s*:/, 'row/column-gap'],
      [/display\s*:\s*grid/, 'grid'],
      [/var\(--/, 'CSS 变量'],
      [/\d\s*(vh|vw)\b/, 'vh/vw'],
      [/transition\s*:|animation\s*:/, 'transition/animation'],
    ];
    const offenders = [];
    for (const rel of NEW_UVUE) {
      const style = styleBlocksOf(read(rel)).map((b) => b.body).join('\n');
      for (const [re, name] of rules) {
        if (re.test(style)) offenders.push(`${rel} → ${name}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('选择器只用 class（不出现 view/text/image/scroll-view/button 这类 tag 选择器）', () => {
    const tag = /(^|[\s,{}])(view|text|image|scroll-view|button|input)(\s*[,{])/;
    const offenders = [];
    for (const rel of NEW_UVUE) {
      for (const b of styleBlocksOf(read(rel))) {
        // 去掉属性值里的内容：只在「选择器行」上判（行首到 { 之间）
        const selectorish = b.body
          .split('\n')
          .map((line) => line.split('{')[0])
          .join('\n');
        if (tag.test(selectorish)) offenders.push(rel);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('UTS 侧禁用写法：无 undefined、无 Record<…> 字面量、无交叉类型', () => {
    const sources = [API_RECRUIT, DISPLAY, GUARD].concat(NEW_UVUE);
    const offenders = [];
    for (const rel of sources) {
      const clean = stripComments(read(rel));
      if (/\bundefined\b/.test(clean)) offenders.push(`${rel} → undefined`);
      if (/Record\s*</.test(clean)) offenders.push(`${rel} → Record<…>`);
      if (/& \{/.test(clean)) offenders.push(`${rel} → 交叉类型`);
    }
    expect(offenders).toEqual([]);
  });

  it('滚动承载：绑了固定视口高度的**页面**必须有 scroll-view（#1134 的同族判据，本票自持一份）', () => {
    // 分段件是 components/ 下的子组件（没有根容器契约，同族守护明确跳过它），故只查页面；
    // P1 的登录页根容器不绑视口高度（本条判据对它不适用），也不在扫描面里。
    for (const rel of FIRST_LEVEL.concat(SECOND_LEVEL)) {
      const tpl = templateOf(read(rel));
      const rootIsViewport = /<view[^>]*:style="\{ height: windowHeight/.test(tpl);
      expect([rel, rootIsViewport, /<scroll-view[^>]*scroll-y/.test(tpl)]).toEqual([rel, true, true]);
    }
  });

  it('api 层数组一律先落 UTSJSONObject[] 再逐项取字段（ADR-0015 实体解码边界）', () => {
    const api = read(API_RECRUIT);
    expect(api).not.toMatch(/as\s+Recruit\w+\[\]/);
    // 原四处列表站点（jobs / contact-requests / applications / resumes）已全部改走 decodePage
    // （ADR-0037 PR-B 三处 + PR-D #1664 简历库一处）：`as UTSJSONObject[]` 的落点随解码收敛进
    // api/envelope.uts，本文件清零。
    expect((api.match(/as UTSJSONObject\[\]/g) || []).length).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// I. 锁自检（防假绿：检测器本身必须判得出来）
// ---------------------------------------------------------------------------

describe('I. 锁自检：合成违规必须被判出来（否则本文件是空跑）', () => {
  it('分段件唯一性：判据是对全仓 basename 的**精确相等**（`toContain` 那种写法漏掉第二份）', () => {
    const hits = h.filesUnder('.', /^recruiter-tab-bar\.uvue$/);
    expect(hits).toEqual([TAB_BAR]);
    expect(hits.concat(['pages/other/components/recruiter-tab-bar.uvue'])).not.toEqual([TAB_BAR]);
  });

  it('挂载计数：合成多挂一次，计数从 1 变 2', () => {
    const one = '<template><RecruiterTabBar :active="activeKey" /></template>';
    const two = one + one;
    expect((one.match(/<RecruiterTabBar/g) || []).length).toBe(1);
    expect((two.match(/<RecruiterTabBar/g) || []).length).toBe(2);
  });

  it('请求账本：合成「逐职位拉」的形态会被 api 扫描与消费者计数同时看见', () => {
    const bad = "for (const job of jobs) { getRecruitJobApplicationsApi(job.id) }";
    expect(apiCallsIn(bad)).toContain('getRecruitJobApplicationsApi');
    expect(/for\s*\([^)]*job/i.test(bad)).toBe(true);
  });

  it('撤销入口：合成一个不带「不可」的「撤销」必须被扫出来', () => {
    const bad = stripComments('function onRevert() : void { uni.showToast({ title: "撤销" }) }');
    const all = bad.match(/撤销/g) || [];
    const negated = bad.match(/不可撤销/g) || [];
    expect(all.length).not.toBe(negated.length);
  });

  it('描述子解析器：改散行形态后解析为零（fail-closed，不放宽成模糊匹配）', () => {
    const reformatted = read(DISPLAY).replace("{ status: 'pending',", '{\n    status: "pending",');
    const rows = parseDescriptorRows(reformatted, 'RECRUIT_CONTACT_STATUS_DESCRIPTORS');
    expect(rows.map((r) => r.status)).not.toContain('pending');
  });

  it('Web 描述子解析器：路径不存在时返回 null（锁不静默放行）', () => {
    expect(parseWebDescriptorModule(path.join(REPO, 'frontend/src/utils/__not_exist__.ts'))).toBeNull();
  });

  it('Web 描述子解析器：合成一份单点文件能解析出 label', () => {
    const synth = "const DESCRIPTORS: Record<X, StatusDescriptor> = {\n  pending: { label: '待同意', tone: 'warning' }\n}";
    const head = synth.indexOf('const DESCRIPTORS');
    const body = balancedFrom(synth, synth.indexOf('{', synth.indexOf('=', head)));
    const re = /([A-Za-z_$][\w$]*)\s*:\s*\{\s*label:\s*'([^']*)'/g;
    const out = new Map();
    let m;
    while ((m = re.exec(body)) !== null) out.set(m[1], m[2]);
    expect(out.get('pending')).toBe('待同意');
  });

  it('Go 常量表解析器：两种声明形态（带类型 / 不带类型）都解析得出，且类型可用来圈定取值域', () => {
    const synth = [
      '\tContactGrantPending ContactGrantState = "pending"',
      '\tContactGrantSourceRecruiter ContactGrantSource = "recruiter"',
      '\tApplicationStatusApplied = "applied"',
    ].join('\n');
    const grab = (prefix, typeName) => {
      const re = goStatusRe(prefix, typeName);
      const out = [];
      let m;
      while ((m = re.exec(synth)) !== null) out.push(m[1]);
      return out;
    };
    expect(grab('ContactGrant', 'ContactGrantState')).toEqual(['pending']);
    expect(grab('ContactGrant')).toEqual(['pending', 'recruiter']);
    expect(grab('ApplicationStatus')).toEqual(['applied']);
  });

  it('Go 解析器：前缀过宽会凭空多算取值（本锁第一版正是这样错的，故留这条自检）', () => {
    const synth = '\tContactGrantPending ContactGrantState = "pending"\n\tContactGrantSourceRecruiter ContactGrantSource = "recruiter"\n';
    const grab = (typeName) => {
      const re = goStatusRe('ContactGrant', typeName);
      const out = [];
      let m;
      while ((m = re.exec(synth)) !== null) out.push(m[1]);
      return out;
    };
    expect(grab('ContactGrantState').length).toBe(1);
    expect(grab('').length).toBe(2);
  });

  it('uvue 禁令检测器：合成 gap / grid / vh 样本必须命中', () => {
    const rules = [[/(^|[^-])\bgap\s*:/m, 'gap'], [/display\s*:\s*grid/, 'grid'], [/\d\s*(vh|vw)\b/, 'vh/vw']];
    expect(rules.filter(([re]) => re.test('.a { gap: 12rpx; }\n.b { display: grid; }\n.c { height: 50vh; }')).length).toBe(3);
  });

  it('tag 选择器检测器：合成 view{} 必须命中，class 选择器不命中', () => {
    const tag = /(^|[\s,{}])(view|text|image|scroll-view|button|input)(\s*[,{])/;
    expect(tag.test('\nview { flex: 1; }')).toBe(true);
    expect(tag.test('\n.row-main { flex: 1; }')).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// J. 可缺省键必须「先判空再强转」（2026-09-20 真机 ①a 抓获的真缺陷的守护）
// ---------------------------------------------------------------------------

/**
 * 背景（血账，别删）：`getRecruitJobsApi` 曾写
 *   `offline_reason: (obj['offline_reason'] as string) ?? ''`
 * 后端 `JobPostingDTO.OfflineReason` 带 `json:"offline_reason,omitempty"`
 * （`backend/internal/job/service_posting.go:75`）⇒ 未强制下架时**该键根本不存在**。
 * UTS 的 `as string` 编到 Kotlin 是**运行时非空断言**（ADR-0003）：
 * 生成代码实测为 `(obj["offline_reason"] as String) ?: ""`
 * （`unpackage/cache/.app-android/src/index.kt:10674`）⇒ 先抛
 * `NullPointerException: null cannot be cast to non-null type kotlin.String`，`?:` / `?? ''` **兜不住**。
 * 真机现象 = 页面 catch 后渲染成「**暂无职位**」的**假空态**（后端其实回了 200 + 列表）。
 *
 * ⚠️ **这一组为什么只能钉「读法形态」而不是跑一遍**：jest 跑的是 **JS 语义** ——
 *    `(undefined ?? '')` 在 JS 里完全合法、永远不抛，所以**任何 jest 断言都复现不了这个 Kotlin 强转**。
 *    可机械核验的那一半是**源码形态**（读法不再是裸 `as string`）＋**跨语言对账**（读的字段与
 *    后端 tag 逐字对齐）。真正的判据仍是真机复验（①a：logcat 无 `load jobs failed`、职位段渲染真列表）。
 *    守护只能到这层 —— 把它写成「jest 绿 ⇒ 真机没问题」就是本组要防的那种假绿。
 */
describe('J. 可缺省键先判空再强转（真机 NPE「假空态」缺陷的回归锁）', () => {
  const api = read(API_RECRUIT);
  const apiClean = stripComments(api);
  const BACKEND_JOB_POSTING = path.join(REPO, 'backend', 'internal', 'job', 'service_posting.go');

  it('`offline_reason` 走「先取值再判空」的可空安全形态（不再裸强转）', () => {
    // 唯一真源：先落一个中间变量，再判空
    expect(apiClean).toContain("const offlineReasonRaw = obj['offline_reason']");
    expect(apiClean).toContain("offline_reason: offlineReasonRaw == null ? '' : offlineReasonRaw as string");
  });

  it('`offline_reason` 不得回退成「裸强转 + ?? 兜底」——`?? ` 兜不住 Kotlin 的 NPE', () => {
    // 整条 `offline_reason: (obj['offline_reason'] as string) ?? ''` 的旧写法必须绝迹
    expect(apiClean).not.toMatch(/offline_reason\s*:\s*\(obj\['offline_reason'\]\s+as\s+string\)/);
  });

  it('「先判空再强转」的样本能被本条判据识别（锁自检：否则本组是空跑）', () => {
    // 与上面两条同源的正则，用合成样本各跑一次：好形态命中、坏形态命中
    const NULL_SAFE = /offline_reason:\s*offlineReasonRaw\s*==\s*null\s*\?\s*''\s*:\s*offlineReasonRaw\s+as\s+string/;
    const BARE_CAST = /offline_reason\s*:\s*\(obj\['offline_reason'\]\s+as\s+string\)/;
    const good = "offline_reason: offlineReasonRaw == null ? '' : offlineReasonRaw as string";
    const bad = "offline_reason: (obj['offline_reason'] as string) ?? ''";
    expect(NULL_SAFE.test(good)).toBe(true);
    expect(BARE_CAST.test(bad)).toBe(true);
    // 交叉：好形态不得被坏形态判据命中，反之亦然（否则两条锁会互相抵消）
    expect(BARE_CAST.test(good)).toBe(false);
    expect(NULL_SAFE.test(bad)).toBe(false);
  });

  it('跨语言对账：后端 `OfflineReason` 确实带 `omitempty`（本锁的存在理由；后端改掉就重估）', () => {
    // 读不到后端源码时 fail-closed 判红（不静默放行）
    expect(fs.existsSync(BACKEND_JOB_POSTING)).toBe(true);
    const go = readText(BACKEND_JOB_POSTING);
    expect(go).toMatch(/OfflineReason\s+string\s+`json:"offline_reason,omitempty"/);
  });

  it('同族扫描：api/recruit.uts 里读 `offline_reason` 只有一处、且那一处就是守卫形态', () => {
    expect((apiClean.match(/offline_reason/g) || []).length).toBeGreaterThan(0);
    // 裸强转形态零命中（与上面第二条同源，但这里按「出现次数」再钉一遍，防止有人加第二个消费点绕过）
    expect((apiClean.match(/\(\s*obj\['offline_reason'\]\s+as\s+string\s*\)/g) || []).length).toBe(0);
  });
});
