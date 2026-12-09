/**
 * practice 模块手术契约测试（T06，parent #644 / ADR-0007）
 *
 * 钉住 practice 手术交付的契约（编号是类别不是 describe 数；1) 与 4) 不是本文件的锁，
 * 是「执法点在别处」的口径登记）：
 * 1) 600 行软预算 / 模块目录 ≤2 层：**已由声明面执法**（`utils/modules.js` +
 *    `utils/modulesDeclarationContract.test.js` 的 A3/A5/A10），本文件不再各写一遍（ADR-0023 票 C #1219）
 * 2) composable 接线：practice-do.uvue / practice.uvue 以显式 import 使用 composable
 * 3) 组件接线零孤儿：页面 import 的组件文件必须存在，组件文件必须被页面引用
 *    （#779 回归教训：practice.uvue 改为 import 四个组件却从未创建文件，master 编译中断）
 * 4) 域文件机械坑位（catch : any / .detail 直取）：本文件不再写这类锁——#654 起豁免面已删，
 *    执法点只有全工程守护 `utils/utsAndroidCompile.test.js` 规则 H/I 一处
 * 5) 零直发请求：页面层不直接 uni.request
 */
/** harness：读取层归一 + 模块归属面（ADR-0023 票 C 起，本文件不再自建 ROOT / read / walker） */
const h = require('./contractHarness');
const { scanRoutes } = require('./backendRouteHarness');
const ROOT = h.ROOT;
const read = h.read;

const PRACTICE_PAGES = ['pages/practice/practice.uvue', 'pages/practice/practice-do.uvue', 'pages/practice/real-exam-papers.uvue'];

describe('composable 接线契约（T06 拆分：显式 import composable）', () => {
  const doPage = read('pages/practice/practice-do.uvue');
  const mainPage = read('pages/practice/practice.uvue');

  it('practice-do.uvue import usePracticeSession composable', () => {
    expect(doPage).toContain('./composables/usePracticeSession');
  });

  it('practice-do.uvue import usePracticeComments composable', () => {
    expect(doPage).toContain('./composables/usePracticeComments');
  });

  it('practice-do.uvue import usePracticeNotes composable', () => {
    expect(doPage).toContain('./composables/usePracticeNotes');
  });

  it('practice.uvue import usePracticeOverview composable', () => {
    expect(mainPage).toContain('./composables/usePracticeOverview');
  });
});

describe('离开页面停表（#1727：系统返回/手势返回不走 onExit）', () => {
  const doPage = read('pages/practice/practice-do.uvue');

  function hookBody(name) {
    const re = new RegExp(name + '\\s*\\(\\s*\\(\\s*\\)\\s*:\\s*void\\s*=>\\s*\\{([\\s\\S]*?)\\n\\s*\\}\\s*\\)');
    const m = doPage.match(re);
    return m ? m[1] : '';
  }

  it('导入 onHide / onUnload 生命周期钩子', () => {
    expect(doPage).toMatch(/import\s*\{[^}]*\bonHide\b[^}]*\bonUnload\b[^}]*\}\s*from\s*'@dcloudio\/uni-app'/);
  });

  it('onHide 停表（页面隐藏/进后台）', () => {
    expect(hookBody('onHide')).toContain('session.stopTimer()');
  });

  it('onUnload 停表（页面销毁兜底）', () => {
    expect(hookBody('onUnload')).toContain('session.stopTimer()');
  });
});

describe('组件接线零孤儿（#779 回归锁：import 的组件文件必须存在）', () => {
  it('页面 import 的每个模块私有组件文件都真实存在', () => {
    const missing = [];
    for (const page of PRACTICE_PAGES) {
      const src = read(page);
      const re = /from\s+'\.\/components\/([^']+\.uvue)'/g;
      let m;
      while ((m = re.exec(src)) !== null) {
        if (!h.exists('pages/practice/components/' + m[1])) missing.push(page + ' -> components/' + m[1]);
      }
    }
    expect(missing).toEqual([]);
  });

  it('组件目录内不存在孤儿文件（每个 .uvue 都被某页面显式 import）', () => {
    const relDir = 'pages/practice/components';
    if (!h.exists(relDir)) return;
    const pagesSrc = PRACTICE_PAGES.map((p) => read(p)).join('\n');
    const orphans = h.sourceFilesIn(relDir)
      .map((rel) => rel.split('/').pop())
      .filter((f) => f.endsWith('.uvue'))
      .filter((f) => !pagesSrc.includes('./components/' + f));
    expect(orphans).toEqual([]);
  });
});

describe('题库练习原型位图契约（banner 与四入口）', () => {
  const banner = read('pages/practice/components/practice-banner-card.uvue');
  const grid = read('pages/practice/components/practice-feature-grid.uvue');
  const page = read('pages/practice/practice.uvue');
  const list = read('pages/practice/components/practice-module-list.uvue');

  it('banner 走 cdn app-assets（2026-12-09 起 200 K 线按全局合计，分包图不进包）', () => {
    expect(banner).toContain('src="https://cdn.gdyidao.cn/app-assets/practice/practice-banner.png"');
    expect(h.exists('pages/practice/static/practice-banner.png')).toBe(false);
    expect(banner).not.toMatch(/🏗️|banner-emoji|linear-gradient/);
  });

  it('四入口使用同套 3D 切片（cdn 直出），主包共用图仍走包内', () => {
    const cdnAssets = [
      'https://cdn.gdyidao.cn/app-assets/practice/past-paper.png',
      'https://cdn.gdyidao.cn/app-assets/practice/mock-exam.png',
      'https://cdn.gdyidao.cn/app-assets/practice/mock-contest.png',
    ];
    for (const asset of cdnAssets) {
      expect(grid).toContain(`src="${asset}"`);
    }
    expect(grid).toContain('src="/static/icons/profile/wrong-questions.png"');
    expect(h.exists('static/icons/profile/wrong-questions.png')).toBe(true);
    expect(grid).not.toMatch(/📄|📋|🏆|❌/);
  });

  it('地区行搜索与下拉使用切片图标，不渲染文本符号', () => {
    expect(page).toContain('src="/static/icons/mall/search.png"');
    expect(page).toContain('src="/static/icons/dashboard/credential-arrow.png"');
    expect(page).not.toMatch(/🔍|∨/);
  });

  it('错误态与空态删除装饰性 emoji', () => {
    expect(list).not.toMatch(/⚠️|📭/);
  });
});

describe('零直发请求（页面层不直接 uni.request）', () => {
  it('practice-do.uvue 不直接调用 uni.request', () => {
    const src = read('pages/practice/practice-do.uvue');
    expect(src).not.toMatch(/uni\.request\s*\(/);
  });

  it('practice.uvue 不直接调用 uni.request', () => {
    const src = read('pages/practice/practice.uvue');
    expect(src).not.toMatch(/uni\.request\s*\(/);
  });
});

describe('域 api 收紧（T06 / ADR-0007）：DTO 函数经 mapper-callback 出口', () => {
  const api = read('api/practice.uts');

  it('引入 getMapped / postMapped 出口家族', () => {
    expect(api).toMatch(/import\s*\{[^}]*getMapped[^}]*postMapped[^}]*\}\s*from\s*'\.\/request'/);
  });

  const DTO_FNS = [
    'getFreePracticeApi',
    'getSequentialPracticeApi',
    'getTagPracticeApi',
    'getQuestionByIdApi',
    'submitAnswerApi',
    'getPracticeProgressApi',
    'getPracticeOverviewApi',
    'getPracticeStatsApi',
    'getPracticeHistoryApi',
  ];

  it.each(DTO_FNS)('%s 经 mapper 出口（getMapped/postMapped + 箭头包裹 build*）', (name) => {
    const start = api.indexOf('export function ' + name);
    expect(start).toBeGreaterThan(-1);
    const body = api.slice(start, api.indexOf('\n}', start));
    // URL 允许「字面量」与「字面量 + id 变量拼接」两种形态（by-id 端点后者才有意义，先例 examContract）
    // 形态一：整体箭头包裹 build*(data)（原状）
    // 形态二（ADR-0037 PR-B）：装载改走信封归一出口 decodeList/decodePage，仍由箭头包裹的 build*(obj) 逐项映射
    expect(body).toMatch(/(get|post)Mapped<[A-Za-z_$][\w$]*(?:<[A-Za-z_$][\w$]*>)?(?:\[\])?>\('[^']+'(?:\s*\+\s*[^,]+)?, [^,]+, \(data : UTSJSONObject\) : [A-Za-z_$][\w$]*(?:\[\])? => build[A-Za-z_$][\w$]*\(data\)\)|(get|post)Mapped<[A-Za-z_$][\w$]*(?:<[A-Za-z_$][\w$]*>)?(?:\[\])?>\('[^']+'(?:\s*\+\s*[^,]+)?, [^,]+, \(data : UTSJSONObject\) : [^=]+=> decode(?:List|Page)<[A-Za-z_$][\w$]*>\(data, '[^']+', [^;]*build[A-Za-z_$][\w$]*\(obj\)/);
  });

  // raw 透传白名单：刻意保留裸 get/post（不硬套 identity map，T03/T05 口径）
  const RAW_PASSTHROUGH = [
    'getQuestionBankStatsApi',
    'getQuestionListApi',
    'savePracticeProgressApi',
    'getPracticeReportApi',
  ];

  it.each(RAW_PASSTHROUGH)('%s 保持 raw 透传（裸 get/post），未误加 DTO', (name) => {
    const start = api.indexOf('export function ' + name);
    expect(start).toBeGreaterThan(-1);
    const body = api.slice(start, api.indexOf('\n}', start));
    expect(body).toMatch(/return (get|post)\('/);
    expect(body).not.toMatch(/Mapped</);
  });
});

describe('幻影路由锁（#662 口径）：api 层路由必须落在后端已注册清单内', () => {
  /** 抹掉注释（`://` 例外，防误杀 URL 字面量） */
  function stripComments(s) {
    return s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/[^\n]*/g, '$1');
  }

  it('practice 域 api 的每个路由都在 practicemode/handler.go / questionbank/handler.go 已注册', () => {
    // 前缀由 group 链自己算（#2776）：`legacy := g.Group("")` 上的 /free /tag /sequential 等
    // 以前被 `g\.` 单接收者的正则漏掉，真路由被判幻影
    const registered = [
      ...scanRoutes(read('../../backend/internal/practicemode/handler.go')),
      ...scanRoutes(read('../../backend/internal/questionbank/handler.go')),
    ];
    // 路径集合（同路径多方法只算一条）：practicemode 11（含 attempts 与 legacy 两个分组）+ questionbank 11
    // （#2839 增 /question-bank/questions/:question_id/public-visibility，此前该钉数漏跟）
    expect(registered.length).toBe(22);

    const api = stripComments(read('api/practice.uts'));
    // 拼接连形态：'/question-bank/questions/' + <id 变量> → /question-bank/questions/:question_id
    // （后端把路径参数写作 :question_id，故拼接段归一成同名占位符，先例 examContract 的 :mock_exam_id）
    const concatRe = /'(\/(?:practice-mode|question-bank)\/[^']*\/)'\s*\+\s*[A-Za-z_$][\w$.]*/g;
    const used = [];
    let c;
    while ((c = concatRe.exec(api)) !== null) used.push(c[1] + ':question_id');
    const rest = api.replace(concatRe, '');
    used.push(...[...rest.matchAll(/'(\/(?:practice-mode|question-bank)\/[^']*)'/g)].map((m) => m[1]));
    expect(used.length).toBeGreaterThan(8);

    const phantom = used.filter((u) => !registered.includes(u));
    expect(phantom).toEqual([]);
  });

  it('扫描器按 group 链解析前缀（#2776）：子分组与自带完整前缀的分组都不能漏', () => {
    const fixture = [
      'func RegisterRoutes(rg *gin.RouterGroup) {',
      '  attempts := rg.Group("/practice-mode/attempts")',
      '  attempts.POST("", h.A)',
      '  g := rg.Group("/practice-mode")',
      '  g.GET("/stats", h.B)',
      '  g.GET("/progress", h.C)',
      '  legacy := g.Group("", credentialScoped)',
      '  legacy.GET("/free", h.D)',
      '  legacy.POST("/progress", h.E)',
      '  rt := other.New()',
      '  rt.GET("/ghost", h.F)',
      '}',
    ].join('\n');
    // /progress 有 GET 与 POST 两条，路径集合里只留一条；rt 这种认不出的接收者不算进来
    // （宁可漏判成红，也不能静默放行一个没人认领的注册点）
    expect(scanRoutes(fixture)).toEqual([
      '/practice-mode/attempts',
      '/practice-mode/stats',
      '/practice-mode/progress',
      '/practice-mode/free',
    ]);
  });

  it('扫描器在真 handler 上认得 legacy 分组（#2776 回归：这些路由以前被判幻影）', () => {
    const registered = scanRoutes(read('../../backend/internal/practicemode/handler.go'));
    const legacyRoutes = [
      '/practice-mode/free',
      '/practice-mode/tag',
      '/practice-mode/sequential',
      '/practice-mode/sequential-progress',
      '/practice-mode/attempts',
    ];
    expect(legacyRoutes.filter((p) => !registered.includes(p))).toEqual([]);
  });
});

describe('api 层零静默回退（失败要可见）', () => {
  const api = read('api/practice.uts');

  it('api/practice.uts 不含 mock 占位数据构造', () => {
    expect(api).not.toMatch(/mock/i);
  });

  it('api/practice.uts 不吞错：零 .catch(，失败直带上抛页面', () => {
    expect(api).not.toContain('.catch(');
  });
});

describe('考点正确率接线（#1948：摘 mockAccuracy，改接 stats 的 by_tag）', () => {
  const list = read('pages/practice/components/practice-module-list.uvue');
  const comp = read('pages/practice/composables/usePracticeOverview.uts');
  const page = read('pages/practice/practice.uvue');
  const apiSrc = read('api/practice.uts');
  const types = read('types/practice.uts');

  it('组件里 mock 彻底离场（函数、调用、派生式三者都不得残留）', () => {
    expect(list).not.toContain('mockAccuracy');
    expect(list).not.toMatch(/60 \+ \(tagId/);
  });

  it('副标题文案来自 utils/practiceModuleDisplay 唯一实现（组件不自带第二份文案）', () => {
    expect(list).toContain("import { moduleMetaText } from '../../../utils/practiceModuleDisplay'");
    expect(list).toContain('return moduleMetaText(m.completed, m.total, m.accuracy, m.has_accuracy)');
    expect(list).not.toMatch(/\n\s*function accuracyText\(/);
  });

  it('api 层导出 by_tag 装载出口并读后端新键', () => {
    expect(apiSrc).toContain('export function getPracticeTagAccuracyApi');
    expect(apiSrc).toContain("data['by_tag']");
  });

  it('正确率与题数落同一证件分区（#702 口径：不传则两处会错开）', () => {
    expect(apiSrc).toContain("params['credential_id']");
    expect(comp).toContain('getPracticeTagAccuracyApi(browseCredentialId)');
  });

  it('composable 声明新两字段并消费装载出口（悬空 import 是编译盲区，#779 同类）', () => {
    expect(comp).toContain('accuracy : number; has_accuracy : boolean');
    expect(comp).toContain('getPracticeTagAccuracyApi');
    expect(comp).toContain('has_accuracy: false');
  });

  it('类型面有 PracticeTagAccuracy 且 index 有出口（缺出口则消费侧 error18 找不到名称）', () => {
    expect(types).toContain('export type PracticeTagAccuracy');
    expect(read('types/index.uts')).toContain('type PracticeTagAccuracy');
  });

  it('回本页轻量刷正确率，不重跑逐标签进度面', () => {
    expect(comp).toContain('loadTagAccuracy');
    expect(page).toContain('loadTagAccuracy()');
  });
});

describe('积分解锁兑换接线（#2462：二次确认 → 兑换 → 以 entitled 为准重拉）', () => {
  const papersPage = read('pages/practice/real-exam-papers.uvue');

  /** 取函数体：从声明处到下一个 8 空格缩进的 `}`（页面里没有嵌套到同级的块） */
  function bodyOf(signature) {
    const start = papersPage.indexOf(signature);
    expect(start).toBeGreaterThan(-1);
    return papersPage.slice(start, papersPage.indexOf('\n    }', start));
  }

  const redeem = bodyOf('async function doRedeemPaper');
  const click = bodyOf('function onRedeem');

  it('只有未解锁卷渲染解锁按钮，已解锁卷不留按钮', () => {
    expect(papersPage).toMatch(/<app-button v-if="!p\.entitled"[^>]*@click="onRedeem\(p\)"><\/app-button>/);
  });

  it('按钮文案与在途文案来自 utils/realExamPapersDisplay（页面不留第二份字面量）', () => {
    expect(papersPage).toContain('paperRedeemButtonText(redeemingPaperId.value == p.paper_id)');
    expect(papersPage).not.toMatch(/'积分解锁'/);
  });

  it('在途期间所有解锁按钮禁用、且点击守卫再拦一次（AC④ 不可重复点击）', () => {
    expect(papersPage).toMatch(/<app-button v-if="!p\.entitled"[^>]*:disabled="redeemingPaperId != 0"/);
    expect(click).toMatch(/redeemingPaperId\.value != 0\)\s*\{\s*\n\s*return/);
  });

  it('点击先出二次确认，确认文案含该卷价格；仅确认才发请求（取消不发，AC①）', () => {
    expect(click).toContain('uni.showModal(');
    expect(click).toMatch(/content:\s*paperRedeemConfirmText\(p\.price\)/);
    expect(click).toMatch(/if \(res\.confirm\) \{\s*\n\s*doRedeemPaper\(p\)/);
    expect(click).not.toContain('redeemPaperApi');
  });

  it('兑换走 api/realExam 的 redeemPaperApi（页面不直连请求，AC⑥ 无后端改动）', () => {
    expect(papersPage).toMatch(/import\s*\{[^}]*redeemPaperApi[^}]*\}\s*from\s*'\.\.\/\.\.\/api\/realExam'/);
    expect(redeem).toContain('await redeemPaperApi(p.paper_id)');
    expect(papersPage).not.toMatch(/uni\.request\s*\(/);
  });

  it('成败都重拉列表：catch 只记原因、不 return 不提前收尾，await loadPapers(true) 在 catch 之后（AC②③）', () => {
    expect(redeem).toMatch(/catch[\s\S]*?errMsg\(e, '兑换失败，请稍后重试'\)/);
    expect(redeem).not.toMatch(/catch[\s\S]*?\breturn\b/);
    expect(redeem.indexOf('await loadPapers(true)')).toBeGreaterThan(redeem.indexOf('catch'));
  });

  it('解锁状态只认服务端：entitled / price 一概不本地赋值（AC⑤）', () => {
    expect(papersPage).not.toMatch(/\.entitled\s*=(?!=)/);
    expect(papersPage).not.toMatch(/\.price\s*=(?!=)/);
  });

  it('全链路没有按响应文案判「已兑换」的字符串比对（AC⑤ / ADR-0024）', () => {
    expect(papersPage).not.toMatch(/(indexOf|includes|match|test)\(\s*['"]已兑换/);
    expect(papersPage).not.toMatch(/['"]已兑换['"]/);
  });

  it('失败提示 = 后端原因 + 重拉后的真实状态，并给出下一步落点（AC③）', () => {
    const fail = bodyOf('function notifyRedeemFailed');
    expect(fail).toMatch(/content:\s*paperRedeemFailText\(reason, stillLocked\)/);
    expect(fail).toContain("uni.navigateTo({ url: '/pages/points/task-center' })");
  });
});
describe('按卷练习承载（#2463：答题页新增 paper 承载 + 续练，既有四种承载不动）', () => {
  const papersPage = read('pages/practice/real-exam-papers.uvue');
  const doPage = read('pages/practice/practice-do.uvue');
  const comp = read('pages/practice/composables/usePracticeSession.uts');
  const paperUtil = read('utils/realExamPaperPractice.uts');

  it('列表页已解锁卷给「开始练习」入口，跳答题页并带 mode=paper + paper_id（AC①）', () => {
    expect(papersPage).toContain('onStartPractice');
    expect(papersPage).toContain("'/pages/practice/practice-do?mode=paper&paper_id='");
    expect(papersPage).toContain('PAPER_START_PRACTICE_TEXT');
    expect(read('utils/realExamPapersDisplay.uts')).toContain("export const PAPER_START_PRACTICE_TEXT");
  });

  it('答题页 onLoad 实读 paper_id（空转参数会让幻影路由锁判红）并走 paper 装载', () => {
    expect(doPage).toContain("options['paper_id']");
    expect(doPage).toContain('session.loadPaperQuestions(session.paperId.value, true)');
    expect(doPage).toContain("mode.value = 'paper'");
  });

  it('paper 装载 = 按卷取题 + 读 paper:<id> 进度行还原游标与作答（AC②③）', () => {
    expect(comp).toContain("from '../../../api/realExam'");
    expect(comp).toContain('startPaperPracticeApi(pid)');
    expect(comp).toContain('getPracticeProgressApi(paperProgressMode(pid))');
    expect(comp).toContain('parsePaperAnswerStates(prog.answers_state)');
    expect(comp).toContain('resolvePaperResumeIndex(paper.current_index, prog.index');
  });

  it('保存 paper 进度的键是 paper:<卷 id>，值是对象（与 Web 同型才读得回对错）', () => {
    expect(comp).toContain('paperProgressMode(paperId.value)');
    expect(comp).toContain('paperAnswerStateValue(s)');
    // 既有两承载的键不得被改写
    expect(comp).toContain("'tag:' + tagId.toString()");
  });

  it('提交练习类型仍是 mode 直传（paper 走封闭枚举，不硬编码单题/随机分支）', () => {
    expect(comp).toContain("practice_type: mode == 'single' ? 'free' : mode");
  });

  it('装载失败落到页面可见文案，不当白屏（AC④）：paper 兜底 + 优先透出 errorText', () => {
    expect(comp).toContain("errorText.value = paperLoadErrorText(errMsg(e, PAPER_LOAD_FAIL_TEXT))");
    expect(doPage).toContain("'该卷暂无已发布题目'");
    expect(doPage).toContain('session.errorText.value');
  });

  it('续练落点已答过的题要回填选中项与判题结果（AC③「作答状态读回」）', () => {
    expect(comp).toContain('function restoreAnswerStateOf(qid : number)');
    expect(comp).toContain('restoreAnswerStateOf(currentQuestion.value.question_id)');
    // 进度行里若是裸字符串（异端写入方）就没有 correct_answer ⇒ 只回填选中项，不伪造对错
    expect(comp).toContain('showResult.value = st.correct_answer.length > 0');
  });

  it('「再练一次」对 paper 不读回旧进度（resume=false）；其余承载分支原样保留', () => {
    expect(doPage).toContain('session.loadPaperQuestions(session.paperId.value, false)');
    expect(doPage).toContain('session.loadQuestions(mode.value, practiceCount.value, tagId.value, 0)');
  });

  it('退出（隐藏/销毁）也存一次 paper 进度，未提交就退出不丢游标（AC③）', () => {
    expect(doPage).toContain("if (isPaper.value) session.saveProgress('paper', 0)");
    expect(comp).toContain('saveProgress: (mode : string, tagId : number) => saveProgress(mode, tagId)');
  });

  it('paper 游标写 0 基（与读侧 resolvePaperResumeIndex / Web 同口径），既有两承载维持 1 基', () => {
    expect(comp).toContain('paperProgressIndex(currentIndex.value)');
    expect(comp).toContain('currentIndex.value + 1');
  });

  it('404 前缀与 transport 同源（否则剥前缀会静默失效）', () => {
    const pick = (src, name) => {
      const m = src.match(new RegExp('export const ' + name + "\\s*(?::\\s*string)?\\s*=\\s*'([^']*)'"));
      return m ? m[1] : null;
    };
    const transportPrefix = pick(read('api/transport.uts'), 'NOT_FOUND_MESSAGE_PREFIX');
    expect(transportPrefix).toBe('404:');
    expect(pick(paperUtil, 'PAPER_NOT_FOUND_PREFIX')).toBe(transportPrefix);
  });
});

