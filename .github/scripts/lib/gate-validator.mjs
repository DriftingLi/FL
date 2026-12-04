// ============================================================================
// pr-evidence 校验器 —— 判据的**单一来源**（#1770）
//
// **A1 形态（2026-10-29，#2100 裁定）**：证据主键 = PR 正文里的**一行**。
//   行里写 `跑于 <sha7>` + 门自带的机读读数行（`KOTLIN_ALL_RESULT` / `COMPILE_RESULT`）；② 的
//   `MP_WEIXIN_RESULT` 已于 2026-11-05 随门退役（#2320），不再要求、写了也只当备注。
//   退役的四样（本文件不再有任何代码路径）：sha 绑定门评论、三候选集（PR / commit / 票评论）、
//   marker 与展示副本、①③④b 的字段签核。
//
// 为什么降到这里：整套取证仪式是从「多个陌生 agent 并发推同一仓、必须互相取证」长出来的；
// 单账号串行开发的形态不持有那个前提（#2099 实读：pr-evidence / mobile-gates 都不在 ruleset 必检，
// 这套门本来就是荣誉制）。留着它只是让人照着一页执行单写 A1、却撞上旧校验器判红。
//
// 为什么只剩这两道门：真正挡住 bug 的是「测试绿 + 编译过」（#2099 盘点）。
//   ② 是投放主渠道（微信小程序）的运行时抖动唯一机判；④ 是编译面。① 已在 ADR-0043 降为发版前一次、
//   ①b 已整体退役（#2103）；③ 与 ④b 已判纯税（两腿 / 打包链路都在 CI 与发版流程里，正文再抄一遍零信息）。
//
// 纯函数 + 单一注入点：输入 files / body / headSha / fetchCompare，输出
// { ok, errors, notes, runtime, needs4b, gates }。fetchCompare 是**注入的**取数回调
// （测试注桩、不打网络）：入参 { base, head }，返回 { status, mergeBaseSha, files, filesTruncated }；
// 取不到即返回 null（fail-closed）。因注入了异步回调，本函数返回 Promise，调用方必须 await。
//
// 消费者三处，读的都是这一份源码：
//   ① .github/workflows/pr-evidence.yml —— 不 checkout，用 repos.getContent 取本文件 → new Function 求值
//   ② .github/scripts/preflight-pr.mjs —— 直接 import（本地预检，与 CI 同一份判据）
//   ③ .github/scripts/pr-evidence-check.test.mjs —— 直接 import
// 注意 ① 的求值方式要求**本文件自包含**（不得 import 别的模块），改结构时别拆文件。
// ============================================================================

// 「验收证据行该长什么样」的**唯一真源**（#1920 起；A1 下缩到两门 + 行首形态 +
// 「跑于」锚点）。node 侧当对象字面量读，PowerShell 侧（证据生成器）抽 marker 之间的**同一段字节**
// `ConvertFrom-Json` —— 两个消费者读的字节完全相同。
// 块内规则（PowerShell 的 JSON 解析器不认别的东西）：**不加注释、不加尾逗号、正则只给 source 与 flags**。
// 加一道**走已有触发面**的门 = 往 gates 里加一条；加**新触发面**的门还要同时扩触发判定
// （`isRuntimeFile` / `hitsMpWeixinFace` 是硬编码清单，不是配置）——别以为加条 gates 就够了。
// ===== GATE_EVIDENCE_DESCRIPTOR BEGIN =====
export const GATE_EVIDENCE = {
  "heading": "## 验收证据",
  "listItem": {
    "source": "^\\s*[-*]\\s",
    "prefixStrip": "^\\s*[-*]\\s+",
    "prefix": "- "
  },
  "ranAt": {
    "label": "跑于",
    "source": "跑于\\s*`?([0-9a-fA-F]{7,40})`?"
  },
  "fieldSeparator": {
    "strip": "[·|]\\s*$",
    "display": " · "
  },
  "readingValue": {
    "source": "[A-Za-z_][\\w.-]*\\s*=\\s*\\S+",
    "hint": "token 后面必须跟着门真打出来的键值对（如 `errors=0` / `pages=3`），只写 token 或写 `...` 都是占位"
  },
  "evidenceSections": ["编译", "测试", "页面观测"],
  "readingTokens": [
    "ANDROID_SDK_SETUP_RESULT",
    "COMPILE_RESULT",
    "DEVICE_CAPTURE_RESULT",
    "DEV_CLOSE_RESULT",
    "EMULATOR_SMOKE_RESULT",
    "GIT_QUOTEPATH_RESULT",
    "KOTLIN_ALL_RESULT",
    "MERGE_RESULT",
    "MP_OBSERVE_RESULT",
    "MP_WEIXIN_BUILDONLY_RESULT",
    "MP_WEIXIN_RESULT",
    "PRIVATE_COMPONENT_UI_BASELINE_RESULT",
    "TEST_BEHAVIOR_CHANGED_RESULT",
    "TEST_BEHAVIOR_LOCAL_RESULT",
    "TEST_BEHAVIOR_RESULT",
    "TEST_UNIT_CHANGED_RESULT",
    "TEST_UNIT_LOCAL_RESULT",
    "TEST_UNIT_RESULT"
  ],
  "gates": [
    {
      "key": "②",
      "label": "微信开发者工具无报错",
      "requires": "mpweixin",
      "retired": true,
      "tokens": ["MP_WEIXIN_RESULT"],
      "tokenHint": "门自带的 `MP_WEIXIN_RESULT` 读数行（已退役，不再要求）"
    },
    {
      "key": "④",
      "label": "本地编译门",
      "requires": "runtime",
      "tokens": ["KOTLIN_ALL_RESULT", "COMPILE_RESULT"],
      "tokenHint": "门自带的 `KOTLIN_ALL_RESULT`（④c）或 `COMPILE_RESULT`（④a）读数行"
    }
  ]
};
// ===== GATE_EVIDENCE_DESCRIPTOR END =====

const toRe = (spec) => new RegExp(spec.source, spec.flags || '');

// 报错文案里给一行可照抄的形状（判据与提示同源，别在两处各写一份）。
const EVIDENCE_LINE_HINT = '跑于 `<sha7>` · <门读数行原样>（已退役的 ② 不要求；截图不再作为证据）';

// ---- 读数 token 真实性（#3098）----
//
// **要防的那件事**：正文里写一行「看起来是门打的」读数，而那个 token 仓内根本没有脚本会打。
// #3097 就是这么过的：`TEST_UNIT_GATE_RESULT ok=1 suites=158 passed`，`git grep` 全仓 0 命中
// （真 token 是 `TEST_UNIT_RESULT`）。它比缺证据更危险——缺证据看起来是空的，编造的行看起来是绿的。
//
// **为什么必须在免分支之前跑**：`runtime.length === 0` 时函数直接返回，正文一个字都不读；
// 而编造读数行的那类 PR（只改脚本 / 文档）恰好全是未命中运行时面的 ⇒ 写在后面的判据对它永不执行。
//
// **作用域只到「门子段 / 带 `跑于` 的行」**：`### 验收项逐条` 这类叙述子段里引用一次性探针输出
// （如 #2900 的 `PROBE_READ_RESULT`）是正常写法，扫进去就是误红。300 个已合并 PR 上实测：
// 全段扫 3 红（#3097 + #2900 两行），按本作用域扫 **1 红（只有 #3097）**。
//
// **只判 token 存在性，不判字段集**：字段集要为每个 token 维护「脚本打哪些字段」的镜像，
// 且 `errors=env reason=…` 的 env 形态与正常形态字段不同 ⇒ 必然要豁免语法 ⇒ 正是 #2317 判据 C
// 的「新文档语法 = 新漂移面」。token 白名单直接住进 `GATE_EVIDENCE`（加门本来就要动它），不另造清单。
const READING_TOKEN_RE = /[A-Z][A-Z0-9_]{5,}_RESULT/g;

/** 取一行里的读数 token（按标识符边界切，`X_TEST_UNIT_RESULT` 不算 `TEST_UNIT_RESULT`）。 */
function readingTokensIn(line) {
  const out = [];
  READING_TOKEN_RE.lastIndex = 0;
  let m;
  while ((m = READING_TOKEN_RE.exec(line)) !== null) {
    const start = m.index;
    const end = start + m[0].length;
    const before = start > 0 ? line[start - 1] : '';
    const after = end < line.length ? line[end] : '';
    if (/[A-Za-z0-9_]/.test(before) || /[A-Za-z0-9_]/.test(after)) continue;
    out.push(m[0]);
  }
  return out;
}

/**
 * 找出「门面」上出现的、但不在白名单里的读数 token。
 * 返回 [{ token, where }]（where 用来在报错里指出是哪一段）；无证据段时返回空数组（不判）。
 */
function findUnknownReadingTokens(bodyText) {
  const escReLocal = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const text = String(bodyText || '').replace(/<!--[\s\S]*?-->/g, '');
  const head = text.match(new RegExp(`^${escReLocal(GATE_EVIDENCE.heading)}\\s*$`, 'm'));
  if (!head) return [];
  const rest = text.slice(head.index + head[0].length);
  const next = rest.search(/^##\s/m);
  const section = next === -1 ? rest : rest.slice(0, next);

  const known = new Set(GATE_EVIDENCE.readingTokens || []);
  const gateSections = new Set(GATE_EVIDENCE.evidenceSections || []);
  const RAN_AT_RE = toRe(GATE_EVIDENCE.ranAt);
  const out = [];
  let sub = null;
  for (const line of section.split('\n')) {
    const h = line.match(/^###\s*(.+?)\s*$/);
    if (h) {
      sub = h[1];
      continue;
    }
    // 门面 = 段首（还没进任何 ### 子段）/ 门子段 / 带 `跑于` 的行；叙述子段不扫。
    const inScope = sub === null || gateSections.has(sub) || RAN_AT_RE.test(line);
    if (!inScope) continue;
    for (const token of readingTokensIn(line)) {
      if (!known.has(token)) out.push({ token, where: sub === null ? '段首' : sub });
    }
  }
  return out;
}

// 「这张改动单算不算碰了交付形态」——运行时面与 ② 触发面共用同一判据，
// 免得「门被点亮的理由」和「门证据的失效条件」两套口径各走一路。
const RUNTIME_JSON = ['manifest.json', 'pages.json', 'platformConfig.json'];
export function isRuntimeFile(p) {
  if (p.endsWith('.uvue') || p.endsWith('.uts')) return true;
  if (!p.startsWith('training-app/')) return false;
  return RUNTIME_JSON.includes(p.split('/').pop());
}

// ④b 触发条件（ADR-0008，2026-09-11 修订）：按「交付形态」触发 —— 打包链路（AAPT2 资源合并、
// AndroidManifest 合并、R8/aar 依赖解析、证书签名）只有真打包才覆盖，本地编译门不覆盖。
// A1 下它**不判红**（正文不再写 ④b 行），只作为发版前提醒出现在 notes 里 —— 判据删了，
// 「这件事存在」的事实不该跟着消失。
function touchesPackaging(files) {
  // 这份清单与上面的 `RUNTIME_JSON` **当前恰好同集**，但概念不同：一个是「算不算运行时面」（触发 ④），
  // 一个是「算不算碰了交付形态」（触发 ④b 的 notes）。别因为看着一样就合并 —— 将来任一侧要分叉
  // （例如打包面单独加某份资源），合并的写法会把两件事绑死。
  const PACKAGE_FILES = ['manifest.json', 'pages.json', 'platformConfig.json'];
  return files.some((f) => {
    const p = f.filename;
    if (p.startsWith('training-app/') && PACKAGE_FILES.includes(p.split('/').pop())) return true;
    if (/uni_modules\/[^/]+\/utssdk\/app-android\//.test(p)) return true;
    if (/\.aar$/.test(p)) return true;
    if (/(^|\/)libs\/[^/]+\.jar$/.test(p)) return true;
    return false;
  });
}

// ② 触发条件（ADR-0008，2026-09-15 修订 #1030；2026-11-04 补第 ③ 条文件级判据）：
// 命中 MP-WEIXIN **面**，不是「文本里出现了这个词」。三条并列：
//   ① 文件清单：training-app 下的 manifest.json / platformConfig.json；
//   ② 运行时面文件的 diff 里**增删了一条真正的条件编译指令行**（去掉 +/- 后行首、允许注释/引号包装，
//      是 `#ifdef|#ifndef|#if`，且表达式里含 MP-WEIXIN）。表达式**之后**的部分不判 ——
//      `// #ifdef APP-PLUS // 与 MP-WEIXIN 分支不同` 这类「真指令行 + 同行散文提及」不算命中（#1028 实证）。
//   ③ **文件级内容扫描**（补 ② 的覆盖空洞）：`#ifdef MP-WEIXIN` 块早就存在的 `.uvue` / `.uts`，之后只改
//      块内实现（例如块里的 `uni.*` 调用）时，diff 里没有指令行增删 ⇒ ② 永不点亮。ADR-0008 把这登记为
//      「平台 API 包装不是可机检的触发面」，本条就是把它补成可机检的：对**改动到的** `.uvue` / `.uts`
//      取基线版与当前版正文，任一侧出现指令行即命中。两版本取**并集**，所以新增文件（基线侧无）与删除
//      文件（当前侧无）都覆盖得到；扫描面按「改了哪些运行时面文件」动态推导，**不写死文件名单**（新增
//      的微信专属文件自动纳入），也不引入 AST —— 判据仍是一行正则 `MP_WEIXIN_DIRECTIVE`。
//      `pages.json` 明确不在本判据内：它属 ④ / ④b 的面，且 `-Pages auto` 的清单只认 `pages/**/*.uvue`，
//      只改 `pages.json` 时 ② 会去跑两个没被改的页（#2101 的「覆盖为零的绿」），加上来是纯成本。
// 已知边界（写实）：第 ② 条读 `patch`，GitHub 对超大 diff / 二进制不给 `patch` ⇒ 该路径 fail-open；
//   第 ③ 条要正文，调用方不注入 `fetchFileText` 时退化为第 ①② 条判据（本地预检与 CI 都注入，见两个调用点）。
const MP_WEIXIN_FILES = ['manifest.json', 'platformConfig.json'];
const MP_WEIXIN_DIRECTIVE = /^\s*(?:\/{2,}|\/\*|<!--|["'])?\s*#\s*(?:ifdef|ifndef|if)\s+[A-Za-z0-9_\s|&()!-]*\bMP-WEIXIN\b/;
// 第 ③ 条的扫描面：只管 uni-app x 的两个源文件后缀，别的（含三份 json）归 ①② 条。
const MP_SCAN_FILE = /\.(?:uvue|uts)$/;
// 正文取一次的 API 预算：改动面超过这个数就不逐个取（见 scanMpFiles 的 fail-closed 分支）。
const MP_SCAN_LIMIT = 40;
const hasMpWeixinDirective = (patch) =>
  String(patch || '')
    .split('\n')
    .filter((line) => /^[+-]/.test(line) && !/^(?:\+\+\+|---)/.test(line))
    .map((line) => line.slice(1))
    .some((content) => MP_WEIXIN_DIRECTIVE.test(content));
// 第 ③ 条复用同一条正则：判据只有一份，文件级与 diff 级不会漂成两套口径。
const hasMpWeixinDirectiveInText = (text) =>
  String(text || '')
    .split('\n')
    .some((line) => MP_WEIXIN_DIRECTIVE.test(line));
const hitsMpWeixinFace = (f) => {
  const p = f.filename;
  if (p.startsWith('training-app/') && MP_WEIXIN_FILES.includes(p.split('/').pop())) return true;
  return isRuntimeFile(p) && hasMpWeixinDirective(f.patch);
};

// 第 ③ 条的正文扫描。只在第 ①② 条**没命中**时才调（已命中就不白花时间）。
// 取不到正文的两种**正常**情形（该侧文件不存在 = 新增 / 删除 / 重命名）由调用方注入的函数返 null 表达；
// 抛异常、或两侧都读不到 ⇒ 扫描失败 ⇒ 按命中处理（fail-closed：宁可多跑一次 ②，也不静默放过块内改动）。
async function scanMpFiles({ files, fetchFileText, baseRef, headRef }) {
  // 重命名要两面都算：`previous_filename` 是基线侧的旧路径，只扫 `filename` 会漏掉
  // 「带 MP 指令的文件被改名/挪目录」这一类（改名后新路径在基线不存在、旧路径在 head 不存在）。
  const targets = [];
  for (const f of files) {
    for (const p of [f.filename, f.previousFilename]) {
      if (p && MP_SCAN_FILE.test(p) && !targets.includes(p)) targets.push(p);
    }
  }
  if (targets.length === 0) return { hits: [], scanned: 0, skipped: '本次没有 `.uvue` / `.uts` 改动' };
  if (typeof fetchFileText !== 'function' || !baseRef || !headRef) {
    return { hits: [], scanned: 0, skipped: '调用方未注入正文读取（只剩文件清单与指令行两条判据）' };
  }
  if (targets.length > MP_SCAN_LIMIT) {
    return {
      hits: targets.slice(),
      scanned: 0,
      skipped: `改动 ${targets.length} 个 .uvue/.uts，超过 ${MP_SCAN_LIMIT} 个的正文预算 ⇒ 按命中处理`,
    };
  }
  const hits = [];
  for (const p of targets) {
    // 并集：基线侧与当前侧**各读一次**（不因一侧缺失短路）。新增文件基线侧为 null、删除文件
    // 当前侧为 null —— 后者正是「删掉了整个微信专属文件」那条需要点亮 ② 的路径。
    const sides = [
      { path: p, ref: headRef },
      { path: p, ref: baseRef },
    ];
    let read = 0;
    try {
      for (const s of sides) {
        let text;
        try {
          text = await fetchFileText({ path: s.path, ref: s.ref });
        } catch (e) {
          // 「这一侧没有这个文件」与「读取本身坏了」是两件事：前者正常（新增 / 删除），
          // 后者必须 fail-closed。用调用方约定表达前者（返 null），异常一律当后者。
          throw new Error(`${s.path}@${String(s.ref).slice(0, 7)}：${e && e.message ? e.message : e}`);
        }
        if (text !== null && text !== undefined) {
          read += 1;
          if (hasMpWeixinDirectiveInText(text)) { hits.push(p); break; }
        }
      }
    } catch (e) {
      return { hits: targets.slice(), scanned: 0, skipped: `正文扫描失败 ⇒ 按命中处理（${e.message}）` };
    }
    if (read === 0) {
      return { hits: targets.slice(), scanned: 0, skipped: `两侧都读不到 ${p} 的正文 ⇒ 按命中处理` };
    }
  }
  return { hits, scanned: targets.length, skipped: '' };
}

// ============================================================================
// ADR-0052（移动端）② 门三档分层的**影子分档器** —— 波 2：只记录，不判红、不免除。
//
// 输入 = 改动文件清单（带 patch/status）+ 注入的核心名单（.github/scripts/lib/
// mobile-gate-core-list.json；本文件必须自包含，名单只能由调用方取好传进来）+ PR 正文。
// 输出 = tiering 对象（附在返回值上）与若干条 `SHADOW-0052` note。**errors 永不经它**。
//
// 阶梯（ADR-0052 决策 3/4，兜底永远向上；判定不动 → 按最高档记）：
//   full         全门：核心页前缀 / 公共目录 / App.uvue·main.uts / 三份 json / 非 modified 状态
//                （新增·删除·改名）/ `.uts`（逻辑档已退役，按全门）/ scope 根外的运行时文件 /
//                patch 缺失或内容识别不出 / script 块、import、组件标签、数据与事件绑定
//   lite-targeted2  非核心页 `.uvue`，diff 触到 DOM 结构、布局属性、安全区、导航栏、静态类名
//   lite-exempt2    非核心页 `.uvue`，只有文本行与非布局样式值
// PR 档 = 各文件最坏值（混档自动升全门由 max 聚合天然成立）。
//
// **代码级锁定**：名单 switches 在本波只读不生效。exemptionActive
// 被翻真时不改判，只记 anomaly（波 3b 才接线）——「Shadow 期间不可能被提前打开」。
// ============================================================================

const LITE_RANK = { 'lite-exempt2': 1, 'lite-targeted2': 2, 'full': 3 };
const BUILTIN_TAGS = new Set(['view','text','image','button','input','textarea','swiper','swiper-item','scroll-view','cover-view','cover-image','icon','rich-text','progress','checkbox','checkbox-group','radio','radio-group','form','label','picker','picker-view','slider','switch','navigator','video','camera','map','canvas','ad','official-account','open-data','template','slot','block','include','list','list-item','cell','cell-group','refresh-indicator','web-view','movable-area','movable-view','page-meta','view-group','layout','span','p','div','ul','li']);
const LAYOUT_CSS = /(?:^|[;{\s])(?:display|flex(?:-[\w-]+)?|grid(?:-[\w-]+)?|justify-content|align-(?:items|content|self)|position|top|left|right|bottom|width|height|min-[\w-]+|max-[\w-]+|margin(?:-[\w-]+)?|padding(?:-[\w-]+)?|gap|line-height|transform|z-index)\b/;
const EXEMPT_CSS = /(?:^|[;{\s])(?:color|background(?:-color)?|font(?:-weight|-family)?|font-style|letter-spacing|text-align|text-decoration|text-shadow|opacity|visibility|border(?:-radius|-style|-color)?|box-shadow)\b\s*:/;
const VISUAL_WORD = /safe-area|safeArea|statusBar|statusbar|navigationBarTitleText|navigationStyle/i;

// 名单形状校验（不是业务校验）：字段缺失/类型不对 ⇒ null ⇒ 调用方按「名单不可用」fail-closed。
export function parseCoreList(raw) {
  let obj = raw;
  if (typeof raw === 'string') { try { obj = JSON.parse(raw); } catch { return null; } }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;
  if (obj.version !== 1 || typeof obj.scopeRoot !== 'string') return null;
  for (const k of ['corePagePrefixes', 'alwaysFullGateDirPrefixes', 'alwaysFullGateFilePrefixes']) {
    if (!Array.isArray(obj[k]) || obj[k].some((p) => typeof p !== 'string' || !p)) return null;
  }
  if (!obj.switches || typeof obj.switches.exemptionActive !== 'boolean') return null;
  // 已退役字段（#2228）：logicLiteTierOpen 不再被任何代码读取，名单里残留它时**不静默放过**——
  // 否则「翻一个什么都不做的开关」这一隐患原样复现。不认 ⇒ 调用方按「名单不可用」fail-closed（只影响影子注记，errors 不经此路径）。
  if ('logicLiteTierOpen' in obj.switches) return null;
  return obj;
}

const inPrefixSegments = (rel, prefixes) =>
  prefixes.some((p) => rel === p || rel.startsWith(p.replace(/\/+$/, '') + '/'));

// diff 内容阶梯：只看增删行（去 +/- 前缀；排除 +++/--- 文件头）。返回该文件档位。
function classifyUvuePatch(patch, list) {
  const content = String(patch || '').split('\n')
    .filter((l) => /^[+-]/.test(l) && !/^(?:\+\+\+|---)/.test(l))
    .map((l) => l.slice(1));
  if (content.length === 0) return { tier: 'full', why: 'patch 缺失或无增删行 ⇒ 识别不出，fail-closed' };
  let rank = 0; let why = '';
  const bump = (r, w) => { if (r > rank) { rank = r; why = w; } };
  const coreDirRe = new RegExp(`(?:pages)/(?:${list.corePagePrefixes.map((p) => p.replace(/^pages\//, '')).join('|')})/`);
  for (const c of content) {
    const t = c.trim();
    if (!t) continue;
    // —— 全门触发（3）——
    if (/<\/?script/i.test(t) || /^\s*(?:\/\/)?\s*(?:const|let|var|function|import|export|class|async|await)\b/.test(t)) { bump(3, 'script/顶层代码行增删'); continue; }
    if (/^\s*import\b/.test(t) || coreDirRe.test(t)) { bump(3, '依赖引用变化（import/核心路径）'); continue; }
    if (/(?:^|\s)[:@][A-Za-z_][\w.-]*\s*=|v-(?:if|else|for|model|show|bind|on|html|slot)\b|\{\{/.test(t)) { bump(3, '数据/事件绑定或插值'); continue; }
    const tagM = t.match(/<\/?([A-Za-z][\w-]*)/);
    if (tagM && !BUILTIN_TAGS.has(tagM[1].toLowerCase())) { bump(3, '自定义组件标签增删'); continue; }
    // —— ② 定向触发（2）——
    if (tagM) { bump(2, '内置标签/DOM 结构增删'); continue; }
    if (VISUAL_WORD.test(t) || LAYOUT_CSS.test(t)) { bump(2, '布局/安全区/导航栏'); continue; }
    if (/\bclass\s*=/.test(t)) { bump(2, '静态类名改动（布局影响未证）'); continue; }
    // —— 可免 ②（1）——
    if (EXEMPT_CSS.test(t)) { bump(1, '非布局样式值'); continue; }
    if (!/[<>{}]|=\s*["']/.test(t)) { bump(1, '纯文本内容行'); continue; }
    // 落不进任何一级：识别不出 ⇒ 保守（不 bump，保持当前 rank；rank 仍 0 时下面收口成 full）
  }
  if (rank === 0) return { tier: 'full', why: '增删行落不进阶梯任何一级 ⇒ 识别不出，fail-closed' };
  return { tier: rank === 3 ? 'full' : rank === 2 ? 'lite-targeted2' : 'lite-exempt2', why };
}

// 正文档位声明：`- 档位：全门|模板减配`（段内任意位置，半全角冒号都认）。
// 「逻辑减配」档已由 #2219 裁定退役（ADR-0052 ⑥ 节），声明值一并停认（#2228）。
export function parseDeclaredTier(bodyText) {
  const m = String(bodyText || '').match(/^\s*[-*]?\s*档位\s*[:：]\s*(全门|模板减配)/m);
  return m ? m[1] : null;
}

export function classifyTiering({ files, coreList, bodyText }) {
  const runtimeFiles = (files || []).filter((f) => isRuntimeFile(f.filename));
  const declared = parseDeclaredTier(bodyText);
  const out = { state: 'shadow', tier: 'n/a', declared, verified: 'n/a', triggers: [], anomalies: [], planned: { state: 'absent' } };
  if (runtimeFiles.length === 0) { out.verified = '不适用（未命中运行时面）'; return out; }
  const list = parseCoreList(coreList);
  if (!list) {
    out.tier = 'full'; out.verified = '名单不可用';
    out.anomalies.push('名单缺失/形状不合 ⇒ fail-closed 按全门记录');
    out.planned = judgePlannedCert(bodyText, 'full');
    return out;
  }
  if (list.switches.exemptionActive) out.anomalies.push('名单 exemptionActive=true，但波 2 校验器未接线 ⇒ 忽略开关、继续影子（转正属波 3b）');
  const scope = list.scopeRoot.replace(/\/+$/, '') + '/';
  let rank = 0;
  for (const f of runtimeFiles) {
    const fn = String(f.filename || '');
    const rel = fn.startsWith(scope) ? fn.slice(scope.length) : null;
    const put = (r, why) => {
      if (r > rank) { rank = r; out.tier = r === 3 ? 'full' : r === 2 ? 'lite-targeted2' : 'lite-exempt2'; }
      if (out.triggers.length < 8) out.triggers.push(`${rel || fn}：${why}`);
    };
    if (rel === null) { put(3, 'scope 根外的运行时文件 ⇒ 不识别'); continue; }
    const base = rel.split('/').pop();
    if (['manifest.json', 'pages.json', 'platformConfig.json'].includes(base)) { put(3, '三份 json（性质判据）'); continue; }
    if (f.status && f.status !== 'modified') { put(3, `状态 ${f.status}（新增/删除/改名一律保守）`); continue; }
    if (list.alwaysFullGateFilePrefixes.includes(rel)) { put(3, '全局升档文件（App.uvue/main.uts）'); continue; }
    if (inPrefixSegments(rel, list.alwaysFullGateDirPrefixes)) { put(3, '公共目录改动（核心依赖传播面）'); continue; }
    if (inPrefixSegments(rel, list.corePagePrefixes)) { put(3, '核心页模块'); continue; }
    if (!rel.startsWith('pages/')) { put(3, '不在名单覆盖面（页面外路径）⇒ fail-closed'); continue; }
    if (rel.endsWith('.uts')) { put(3, '页面局部 .uts 逻辑（逻辑档已退役，按全门）'); continue; }
    if (rel.endsWith('.uvue')) { const r = classifyUvuePatch(f.patch, list); put(LITE_RANK[r.tier] || 3, r.why); continue; }
    put(3, '识别不出的文件形态 ⇒ fail-closed');
  }
  out.tier = rank === 3 ? 'full' : rank === 2 ? 'lite-targeted2' : 'lite-exempt2';
  // 核身（声明 vs 事实）：本波只记不符，不判红。声明高于事实=保守方向，接受。
  if (!declared) { out.verified = '未声明（影子按记录全门对待）'; }
  else if (declared === '全门') { out.verified = out.tier === 'full' ? '符' : '保守方向声明（事实更轻，接受）'; }
  else if (declared === '模板减配') {
    out.verified = out.tier === 'lite-exempt2' ? '符'
      : out.tier === 'lite-targeted2' ? '不符：实际需 ② 定向'
      : '不符：事实为全门';
  }
  out.planned = judgePlannedCert(bodyText, out.tier);
  return out;
}

// planned=0 双证链（ADR-0052 决策 6）：正文出现 changed 读数行才判；影子期只记状态。
// 合法 planned=0 ⇔ 同行 `discovered=N`（N>0，证明发现过程健康）且档位为模板级
//（页面模板改动天然无套件映射）。runner 侧 `discovered=` 的产出接线属波 3a 前置。
function judgePlannedCert(bodyText, tier) {
  const lines = String(bodyText || '').match(/TEST_(?:UNIT|BEHAVIOR)_CHANGED_RESULT[^\n]*/g) || [];
  if (lines.length === 0) return { state: 'absent', why: '正文无 changed 读数行（A1 下 ③ 不入正文，常态即此）' };
  const issues = [];
  let zeroProved = 0;
  for (const line of lines) {
    const pm = line.match(/\bplanned=(\d+)/);
    if (!pm) { issues.push('planned= 缺失'); continue; }
    if (pm[1] !== '0') continue;
    const dm = line.match(/\bdiscovered=(\d+)/);
    if (!dm) { issues.push('planned=0 但同行无 discovered ⇒ 双证缺一（发现过程未证明）'); continue; }
    if (dm[1] === '0') { issues.push('discovered=0 ⇒ 测试配置失效/发现异常'); continue; }
    // 全门档的 planned=0 不靠它免任何东西（③ 两腿在 CI 全量跑），模板档才是双证链要保护的档位。
    if (tier !== 'full') zeroProved += 1;
  }
  if (issues.length > 0) return { state: 'anomaly', why: issues.join('；') };
  return { state: 'ok', why: `planned=0 均有 discovered>0 同行双证（模板档命中 ${zeroProved} 行）` };
}

//  sha 前缀比较：A1 正文只写 7 位，compare 回来的是 40 位 —— 严格 `!==` 会让祖先口径**永假**。
const shaMatches = (a, b) => Boolean(a) && Boolean(b) && (a.startsWith(b) || b.startsWith(a));

export async function validatePrEvidence({
  files, body, headSha = '', fetchCompare = null, coreList = null,
  fetchFileText = null, baseRef = '', headRef = '',
}) {
  // 错误带上门归属：例外通道要按门豁免，字符串数组做不到「只清 ②、④ 照红」。
  // 返回给调用方前统一渲染成字符串（三个消费者的接口不变）。
  const errors = [];
  const err = (gate, text) => errors.push({ gate, text });
  const notes = [];

  const runtime = files.filter((f) => isRuntimeFile(f.filename)).map((f) => f.filename);
  const needs2Why = files.filter(hitsMpWeixinFace).map((f) => f.filename);
  let needs2 = needs2Why.length > 0;
  const needs4b = touchesPackaging(files);
  const headLc = String(headSha || '').toLowerCase();

  // ② 第 ③ 条（文件级内容扫描）：只在 ①② 条没命中、且本次确有运行时面改动时才花 API。
  // 命中就直接算进 needs2 / needs2Why —— 对下游（门状态、errors、notes）与 ①② 条命中完全同形。
  let mpScan = null;
  if (!needs2 && runtime.length > 0) {
    mpScan = await scanMpFiles({ files, fetchFileText, baseRef, headRef });
    if (mpScan.hits.length > 0) {
      needs2 = true;
      needs2Why.push(...mpScan.hits);
    }
  }

  const gates = {
    '②': { required: false, retired: true, hit: needs2, bound: false, commit: '', reason: '', why: needs2 ? needs2Why.slice(0, 5) : [] },
    '④': { required: runtime.length > 0, bound: false, commit: '', reason: '', why: runtime.slice(0, 5) },
  };

  // 读数 token 真实性（#3098）：**必须在免分支之前**。编造读数行的 PR 恰好都是
  // 「未命中运行时面」的工具链 / 文档改动 —— 放在下面任何位置，对它们都永不执行。
  // 归属门号用 `*`：它不属于 ② / ④ 任何一道门，例外通道点名门号也就豁免不掉它。
  const unknownTokens = findUnknownReadingTokens(body);
  for (const { token, where } of unknownTokens) {
    err('*', `\`## ${GATE_EVIDENCE.heading.replace(/^#+\s*/, '')}\` 段的「${where}」里出现了 \`${token}\` —— 本仓没有任何脚本会打这个读数 token，属**编造的读数行**（#3098）。真 token 见 \`.github/scripts/lib/gate-validator.mjs\` 描述符的 \`readingTokens\`；照抄门自己输出的那一行即可。`);
  }

  // 未命中运行时面 ⇒ 整段免（分级判据，ADR-0008）。空正文也放行，这一条与改动前同义。
  if (runtime.length === 0) {
    notes.push(`未命中运行时面（改动 ${files.length} 个文件），按 ADR-0008 免人工门与 ④ 编译门。`);
    if (unknownTokens.length > 0) {
      return {
        ok: false, errors: errors.map((e) => e.text), notes, runtime, needs4b, gates,
        tiering: { state: 'shadow', tier: 'n/a', declared: null, verified: '不适用（未命中运行时面）', triggers: [], anomalies: [], planned: { state: 'absent', why: '未命中运行时面' } },
      };
    }
    return {
      ok: true, errors, notes, runtime, needs4b, gates,
      tiering: { state: 'shadow', tier: 'n/a', declared: null, verified: '不适用（未命中运行时面）', triggers: [], anomalies: [], planned: { state: 'absent', why: '未命中运行时面' } },
    };
  }

  const clean = String(body || '').replace(/<!--[\s\S]*?-->/g, '');

  // ② 第 ③ 条的读数只说事实：扫了几个、命中没命中、为什么没扫。沉默的「没命中」与「没扫」
  // 在 PR 上看不出区别，而这正是 #2101「覆盖为零的绿」的成因。
  if (mpScan) {
    if (mpScan.hits.length > 0) {
      notes.push(`② 文件级扫描命中（块内改动，diff 里没有指令行增删；仅供参考，门已退役 #2320）：${mpScan.hits.slice(0, 5).join('、')}${mpScan.hits.length > 5 ? ' 等' : ''}。`);
      // fail-closed 兜底也会产生 hits，但它是「没读成 ⇒ 按命中处理」，必须把**为什么**说出来，
      // 否则维护者无法区分「真命中」与「读取坏了」，也就无从修（用户约束③：不得静默判定）。
      if (mpScan.skipped) notes.push(`② 文件级扫描未能给出确定结论：${mpScan.skipped}。`);
    } else if (mpScan.skipped) {
      notes.push(`② 文件级扫描未执行：${mpScan.skipped}。`);
    } else {
      notes.push(`② 文件级扫描：${mpScan.scanned} 个 \`.uvue\` / \`.uts\` 改动文件的基线版与当前版均无 MP-WEIXIN 条件编译指令。`);
    }
  }

  // ---- ADR-0052 影子分档（波 2）：算档、核身、planned 双证，全部只进 notes/tiering，
  // 不进 errors —— 本函数对 ok 的影响恒为「无」。----
  const tiering = classifyTiering({ files, coreList, bodyText: clean });
  notes.push(`SHADOW-0052 分档：档=${tiering.tier} 声明=${tiering.declared || '未声明'} 核身=${tiering.verified}（影子记录，不参与判据；转正属波 3b）`);
  if (tiering.triggers.length > 0) {
    notes.push(`SHADOW-0052 判据出处：${tiering.triggers.slice(0, 4).join(' / ')}${tiering.triggers.length > 4 ? ' 等' : ''}。`);
  }
  for (const a of tiering.anomalies) notes.push(`SHADOW-0052 异常：${a}`);
  if (tiering.planned.state !== 'absent') notes.push(`SHADOW-0052 planned 双证：${tiering.planned.state} —— ${tiering.planned.why}`);
  // 段名从描述符取：写死正则会让「改描述符」只动生成侧、校验侧静默不跟（第二套口径）。
  const escRe = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const head = clean.match(new RegExp(`^${escRe(GATE_EVIDENCE.heading)}\\s*$`, 'm'));
  if (!head) {
    err('*', `缺 \`${GATE_EVIDENCE.heading}\` 段（段名固定，见 .github/PULL_REQUEST_TEMPLATE.md）。`);
    return { ok: false, errors: errors.map((e) => e.text), notes, runtime, needs4b, gates, tiering };
  }
  const rest = clean.slice(head.index + head[0].length);
  const next = rest.search(/^##\s/m);
  const section = next === -1 ? rest : rest.slice(0, next);

  // 例外通道：显式风险接受，**必须点名哪道门**（#2100 决策 4；2026-10-29 review 收窄）。
  //
  // 旧实现是 `/已接受未验证风险/.test(clean)` —— 全文任意位置命中即清空全部 errors，
  // 于是「本 PR 不适用『已接受未验证风险』通道」这种**否认句**也会命中，五个字空正文也能过。
  // 收窄的三条（都不靠加填字，全靠现有结构）：
  //   ① 只在 `## 验收证据` 段内生效 ⇒ 背景叙述 / 引用的旧例子不会误触发；
  //   ② 声明必须点名门号（`- 例外：已接受未验证风险 ②`）⇒ 写得含糊就清不掉任何东西，自动退回红；
  //   ③ 只清空**被点名门**的 errors ⇒ ④ 有缺项时写 ② 的豁免救不了它。
  const WAIVE_HINT = '- 例外：已接受未验证风险 <门号>';
  const GATE_KEY_RE = new RegExp(`${GATE_EVIDENCE.gates.map((g) => escRe(g.key)).join('|')}(?![a-z])`, 'g');
  const waived = new Set();
  for (const line of section.split('\n')) {
    if (!/已接受未验证风险/.test(line)) continue;
    for (const k of line.match(GATE_KEY_RE) || []) waived.add(k);
  }

  const LIST_ITEM = toRe(GATE_EVIDENCE.listItem);
  const LIST_ITEM_PREFIX = new RegExp(GATE_EVIDENCE.listItem.prefixStrip);
  const RAN_AT = toRe(GATE_EVIDENCE.ranAt);
  const READING_VALUE = toRe(GATE_EVIDENCE.readingValue);

  // ④ 全家（④ / ④a / ④b / ④c）都含「④」⇒ 按行首编号匹配，④a / ④b 行不能顶替 ④ 行。
  const matchesGate = (line, gate) => {
    const core = line.replace(LIST_ITEM_PREFIX, '');
    if (!core.startsWith(gate.key)) return false;
    if (gate.key === '④') return !/[a-z]/.test(core.charAt(1));
    return true;
  };

  // 绑定判定（ADR-0008，2026-09-12 放宽）：sha7 等于 head，或它是 head 的祖先**且**其间运行时面未变。
  // **fail-closed**：compare 取不到（未知 sha / 异常 / 截断）一律判不满足，不得因 API 抖动放行。
  const compareCache = new Map();
  const compareOnce = async (base) => {
    if (typeof fetchCompare !== 'function') return null;
    if (compareCache.has(base)) return compareCache.get(base);
    let res = null;
    try {
      res = await fetchCompare({ base, head: headLc });
    } catch {
      res = null;
    }
    compareCache.set(base, res || null);
    return res || null;
  };
  const judgeBinding = async (sha) => {
    if (!headLc) return { ok: false, reason: '本次事件没给出 head sha（fail-closed）' };
    if (shaMatches(sha, headLc)) return { ok: true, reason: `等于 head` };
    const cmp = await compareOnce(sha);
    if (!cmp) {
      return { ok: false, reason: `取不到 compare(\`${sha}\`…head) 结果（未知 sha / API 异常 / 超时）⇒ fail-closed 不满足，重跑一次并写当前 head 的前 7 位` };
    }
    const status = String(cmp.status || '');
    const mergeBase = String(cmp.mergeBaseSha || '').toLowerCase();
    if ((status !== 'ahead' && status !== 'identical') || !shaMatches(sha, mergeBase)) {
      return { ok: false, reason: `它不是当前 head 的祖先（compare status=${status || '未知'}）` };
    }
    if (cmp.filesTruncated) {
      return { ok: false, reason: '与 head 之间的 diff 过大被 GitHub 截断（files ≥300）⇒ 判不出运行时面是否变过，fail-closed 不满足' };
    }
    const changed = Array.isArray(cmp.files) ? cmp.files.filter((f) => isRuntimeFile(String(f || ''))) : [];
    if (changed.length > 0) {
      return { ok: false, reason: `之后运行时面文件已变更（${changed.slice(0, 3).join('、')}${changed.length > 3 ? ' 等' : ''}）⇒ 需重跑并把 \`跑于\` 改成当前 head 的前 7 位` };
    }
    return { ok: true, reason: `是 head 的祖先且其间运行时面（\`.uvue\` / \`.uts\` / 三份 json）未变，当前 head=${headLc.slice(0, 7)}` };
  };

  const lines = section.split('\n').filter((l) => LIST_ITEM.test(l));
  for (const gate of GATE_EVIDENCE.gates) {
    const state = gates[gate.key];
    if (gate.retired) {
      // #2320（2026-11-05 裁定）：② 微信开发者工具门退役 —— 不再要求 MP_WEIXIN_RESULT 读数行。
      // 命中面仍如实记进 notes（可见、可审计），但不再产生 errors；手动运行时诊断脚本保留。
      notes.push(`② ${gate.label}：已退役（#2320）⇒ 默认跳过，不再要求读数行，也不要求跳过声明；本 PR 是否命中 MP-WEIXIN 面见下方提示。`);
      continue;
    }
    if (!state.required) {
      // 「默认跳过」是**判定结果**，不是「允许你自己跳」：#2207 的原口径是「非触发面默认跑、可自选跳过」，
      // 2026-11-04 翻成「非触发面默认跳过」—— 普通 PR 不跑 ② 不再需要理由行，也不再被提示追着要。
      // 补上第 ③ 条文件级扫描后，「没命中」才真的等价于「这个 PR 里没有 MP-WEIXIN 面的东西」。
      notes.push(`${gate.key} ${gate.label}：未触发（${gate.requires === 'mpweixin' ? '未命中 MP-WEIXIN 面（文件清单 / 指令行增删 / 文件级扫描三条均未命中），ADR-0008' : '未命中运行时面'}）⇒ 默认跳过，不需要读数行，也不要写跳过声明。`);
      continue;
    }
    const where = `${gate.key} ${gate.label}`;
    const line = lines.find((l) => matchesGate(l, gate));
    if (!line) {
      err(gate.key, `${where}：缺该行。按模板写一行 \`- ${gate.key} ${EVIDENCE_LINE_HINT}\`。`);
      continue;
    }
    const token = gate.tokens.find((t) => line.includes(t));
    if (!token) {
      err(gate.key, `${where}：该行没有${gate.tokenHint} —— 门自带的机读行原样贴进来即可，不要改写它。`);
    } else {
      // token 只是「门名」，不能单独算读数。模板曾预置 `MP_WEIXIN_RESULT ...`，只判 includes
      // 就等于「照抄模板即绿」（2026-10-29 review 的 P0）。token 之后必须跟着门真打出来的键值对。
      const after = line.slice(line.indexOf(token) + token.length);
      if (!READING_VALUE.test(after)) {
        err(gate.key, `${where}：${gate.tokenHint} 后面没有实际读数 —— ${GATE_EVIDENCE.readingValue.hint}。`);
      }
    }
    // `coverage=` 是 ② 的字段；② 于 #2320 退役后该形态校验一并消失。
    const m = line.match(RAN_AT);
    if (!m) {
      err(gate.key, `${where}：缺 \`跑于 <sha7>\`（门是在哪个 commit 上跑的，写它的前 7 位）。`);
      continue;
    }
    const sha = m[1].toLowerCase();
    const v = await judgeBinding(sha);
    if (v.ok) {
      state.bound = true;
      state.commit = sha.slice(0, 7);
      state.reason = v.reason;
      // 祖先绑定要明示（不静默放宽）：证据是在**旧 commit** 上产出的，
      // 写成「已绑」而不说是哪个 sha，读起来像「证据是在当前 head 上跑的」——这在只校结构的门里属往更可信方向失真。
      if (v.reason !== '等于 head') notes.push(`${where}：绑定 ${sha.slice(0, 7)} —— ${v.reason}。`);
    } else {
      state.reason = v.reason;
      err(gate.key, `${where}：\`跑于 ${sha.slice(0, 7)}\` 绑不上当前 head —— ${v.reason}。`);
    }
  }

  if (needs2) {
    notes.push(`② 命中 MP-WEIXIN 面（仅供参考，门已退役 #2320）：${needs2Why.slice(0, 5).join('、')}${needs2Why.length > 5 ? ' 等' : ''}。`);
  }
  if (needs4b) {
    notes.push('④b 打包面命中（三份 json / utssdk 原生面 / *.aar / libs/*.jar）：A1 下不判红、正文不写 ④b 行，但**发版前必须跑** release 云打包（ADR-0008）。');
  }

  // 例外通道只在「点名门覆盖了**全部**缺项」时放行；否则照红，并说明差在哪。
  if (errors.length > 0 && waived.size > 0) {
    const absorbed = errors.filter((e) => waived.has(e.gate));
    const blocking = errors.filter((e) => !waived.has(e.gate));
    // 点名了但该门其实没缺项 ⇒ 记 note（防模板残留，也防「我写了豁免 = 全都免了」的误读）
    const idle = [...waived].filter((k) => !errors.some((e) => e.gate === k));
    if (blocking.length === 0) {
      return {
        ok: true,
        errors: [],
        notes: [
          `⚠️ 走「已接受未验证风险」例外通道，豁免门：${[...waived].join(' / ')}。`,
          ...absorbed.map((e) => `⚠️ 已豁免：${e.text}`),
          ...idle.map((k) => `⚠️ 例外声明点了 ${k}，但那道门本次没有缺项（多写了一句，不影响结论）。`),
          '⚠️ 例外通道下必须由人执行合并（AGENTS.md：agent 不得自行合并触及运行时面的 PR）。',
          ...notes,
        ],
        runtime,
        needs4b,
        gates,
        tiering,
      };
    }
    notes.push(`例外声明只覆盖了 ${[...waived].join(' / ')}，仍有未被覆盖的缺项（见下）—— 要豁免就点名对应门号（\`${WAIVE_HINT}\`）。`);
  }
  if (errors.length === 0) {
    if (waived.size > 0) notes.push(`例外声明写了 ${[...waived].join(' / ')}，但本次没有缺项 —— 可以删掉那句话。`);
    else notes.push('证据结构完整（pr-evidence 只校结构与 sha 绑定，真伪由维护者判定）。');
  }
  return {
    ok: errors.length === 0,
    errors: errors.map((e) => e.text),
    notes,
    runtime,
    needs4b,
    gates,
    tiering,
  };
}
