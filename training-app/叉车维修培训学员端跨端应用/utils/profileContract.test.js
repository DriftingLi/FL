/**
 * profile 模块手术契约测试（refs #641 / refactor epic #638 T03）
 *
 * 沿用源码契约缝（.uvue/.uts 不可 jest import）。先例：mallPilotContract、quickLoginContract。
 * 逐切片补块：本文件随手术推进追加剧本（域 api 收紧 → 页面拆分/预算/接线）。
 *
 * 本票域 api 收紧口径：仅「有 DTO 映射」的函数经 *Mapped 出口家族；
 * 返回 UTSJSONObject/void 的原样透传函数不硬套 identity map（避免无意义中间层）。
 */
/** harness：读取层归一 + 模块归属面（ADR-0023 票 C 起，本文件不再自建 ROOT / read / walker） */
const h = require('./contractHarness');
const ROOT = h.ROOT;
const read = h.read;

/** 提取 export function 函数体（从声明到顶层 "\n}"，先例 quickLoginContract） */
function fnBodyOf(fileSrc, name) {
  const start = fileSrc.indexOf(`export function ${name}`);
  if (start === -1) throw new Error(`未找到 ${name}`);
  const end = fileSrc.indexOf('\n}', start);
  return fileSrc.slice(start, end);
}

describe('出口家族完备性（postMapped 为 T03 前置补全）', () => {
  const req = read('api/request.uts');
  it('postMapped 存在：POST 形态与历史 post() 逐字一致（opts.data 同通路），委派 requestMapped', () => {
    const start = req.indexOf('export function postMapped');
    expect(start).toBeGreaterThan(-1);
    const body = req.slice(start, req.indexOf('\n}', start));
    expect(body).toContain("opts.method = 'POST'");
    expect(body).toContain('opts.data = data');
    expect(body).toContain('requestMapped<T>(opts, map)');
  });
});

describe('student 域收紧（profile 主页面数据源）', () => {
  const src = read('api/student.uts');
  it('引入 getMapped', () => {
    expect(src).toMatch(/import\s*\{[^}]*getMapped[^}]*\}\s*from\s*'\.\/request'/);
  });
  it.each(['getProfileApi', 'getStudyStatsApi', 'getStudentCoursesApi', 'getStudentCourseDetailApi'])(
    '%s 经 getMapped 且出口零 catch/mock 回退（#1731 后失败一律上抛）', (fn) => {
      const body = fnBodyOf(src, fn);
      expect(body).toContain('getMapped<');
      // #1731：口子反转 —— 原先锁「保留 .catch」，现在锁「零 .catch / 零 getMock*」，
      // 吞错回退会让页面把示例学员当真数据渲染（ADR-0037 ③ 不做 fail-loud，但也不许伪数据）
      expect(body).not.toContain('.catch(');
      expect(body).not.toContain('getMock');
    });
  it('getStudentCoursesApi 装载内联信封出口 decodeList（#1737 三参壳 buildStudentCourseListResult 消亡）', () => {
    const body = fnBodyOf(src, 'getStudentCoursesApi');
    expect(body).toContain("decodeList<StudentCourse>(data, '/student/courses'");
    expect(body).toContain("['courses']");
    expect(body).toContain("data['continue_learning']");
    expect(src).not.toMatch(/function\s+buildStudentCourseListResult/);
  });
  it('getRecordsApi 改走信封出口 getPaged（PR-F #1666 页面侧重命名：出口统一 Page<StudyRecord>）', () => {
    const body = fnBodyOf(src, 'getRecordsApi');
    expect(body).toContain('getPaged<StudyRecord>');
    expect(body).toContain("['records']");
    expect(body).not.toContain('getMapped<');
    expect(src).not.toMatch(/function\s+buildStudyRecordsResult/);
  });
  // #1731：档案 / 统计两个站点的 mock 回退一并退役，口径与 points 域 #709「失败要可见」、
  // getRecordsApi PR-F #1666「不许伪数据」同源：api 层不再造占位学员，错误交页面可见地呈现。
  it('student 域 mock 降级已退役（#1731）：源码零 getMock*，档案/统计出口零 .catch(', () => {
    const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/[^\n]*/g, '$1');
    expect(code).not.toMatch(/getMock/);
    expect(fnBodyOf(code, 'getProfileApi')).not.toContain('.catch(');
    expect(fnBodyOf(code, 'getStudyStatsApi')).not.toContain('.catch(');
    // 三个消费点（profile.uvue:174/184、resume.uvue:174、useResourcePoints.uts:26）各自已在
    // then/catch 或 try/catch 里，上抛不会变成未捕获 rejection —— 页面侧无需再改。
    expect(src).not.toMatch(/function\s+getMockProfile/);
    expect(src).not.toMatch(/function\s+getMockStudyStats/);
  });
  it('判据有判别力（#1731）：把 mock 回退注回 getProfileApi 会同时踩中两条锁', () => {
    const regressed = src.replace(
      '\t})\n}\n\n/** 学习统计',
      '\t}).catch((e) : StudentProfile => getMockProfile())\n}\n\n/** 学习统计');
    expect(regressed).not.toBe(src);
    const code = regressed.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/[^\n]*/g, '$1');
    expect(code).toMatch(/getMock/);
    expect(fnBodyOf(code, 'getProfileApi')).toContain('.catch(');
  });
  it('getRecordsApi 的 mock 回填已退役（PR-F #1666：吞错点清零）', () => {
    // PR-F #1666：分页站点回填 mock 会让页面把示例数据当真记录渲染，改为向上抛由页面提示
    expect(fnBodyOf(src, 'getRecordsApi')).not.toContain('getMockRecords()');
    expect(fnBodyOf(src, 'getRecordsApi')).toContain('throw new Error');
    expect(src).not.toMatch(/function\s+getMockRecords/);
  });
});

describe('wrongQuestion 域收紧（错题本）', () => {
  const src = read('api/wrongQuestion.uts');
  it('引入 getMapped', () => {
    expect(src).toMatch(/import\s*\{[^}]*getMapped[^}]*\}\s*from\s*'\.\/request'/);
  });
  it('getWrongQuestionStatsApi 经 getMapped + build* 映射', () => {
    const body = fnBodyOf(src, 'getWrongQuestionStatsApi');
    expect(body).toContain('getMapped<');
    expect(body).toMatch(/buildWrongQuestionStats\(/);
  });
  it('getWrongQuestionsApi 改走信封出口 getPaged（PR-F #1666 页面侧重命名：出口统一 Page<WrongQuestionItem>）', () => {
    const body = fnBodyOf(src, 'getWrongQuestionsApi');
    expect(body).toContain('getPaged<WrongQuestionItem>');
    expect(body).toContain("['items']");
    expect(body).not.toContain('getMapped<');
    expect(src).not.toMatch(/function\s+buildWrongQuestionListResult/);
  });
});

describe('favorite 域收紧（收藏段）', () => {
  const src = read('api/favorite.uts');
  it('引入 getMapped 与 postMapped', () => {
    expect(src).toMatch(/import\s*\{[^}]*getMapped[^}]*\}\s*from\s*'\.\/request'/);
    expect(src).toMatch(/import\s*\{[^}]*postMapped[^}]*\}\s*from\s*'\.\/request'/);
  });
  it('getFavoritesApi 经 getMapped 箭头包裹、装载内联 decodePage（#1737 三参壳消亡），具名键 favorites 由 keys 声明承载', () => {
    const body = fnBodyOf(src, 'getFavoritesApi');
    expect(body).toContain('getMapped<');
    // mapper 必须箭头包裹：UTS→Kotlin 不支持具名顶层函数直传高阶参数（error17）
    expect(body).toMatch(/getMapped<FavoriteListResult>\([^)]*\(data : UTSJSONObject\) : FavoriteListResult => \{/);
    expect(body).toContain("decodePage<FavoriteItem>(data, '/favorites'");
    const b = read('api/favorite.uts');
    // #1737：三参自算家族的载体整体消亡 —— api 层不许再有 buildXxxListResult 壳
    expect(b).not.toMatch(/function buildFavoriteListResult/);
    // 具名键 favorites 改由信封出口的 keys 声明承载（PR-D），不再是手写索引读
    expect(b).toContain("['favorites']");
  });
  it('addFavoriteApi 经 postMapped 映射 FavoriteItem', () => {
    expect(fnBodyOf(src, 'addFavoriteApi')).toContain('postMapped<FavoriteItem>');
  });
  it('checkFavoriteApi 经 getMapped 且提取了 buildFavoriteCheckResult', () => {
    expect(fnBodyOf(src, 'checkFavoriteApi')).toContain('getMapped<');
    expect(read('api/favorite.uts')).toMatch(/function buildFavoriteCheckResult/);
  });
});

describe('points 域收紧（积分余额/流水/任务，#709 改口径）', () => {
  const src = read('api/points.uts');
  it('引入 getMapped / postMapped', () => {
    expect(src).toMatch(/import\s*\{[^}]*getMapped[^}]*\}\s*from\s*'\.\/request'/);
  });
  it.each(['getPointsBalanceApi', 'getPointsTasksApi', 'claimPointsTaskApi'])('%s 经 mapper-callback 出口', (fn) => {
    expect(fnBodyOf(src, fn)).toMatch(/(get|post)Mapped</);
  });
  it('getPointsLedgerApi 改走信封出口 getPaged（PR-F #1666 页面侧重命名：出口统一 Page<PointsLedgerItem>）', () => {
    const body = fnBodyOf(src, 'getPointsLedgerApi');
    expect(body).toContain('getPaged<PointsLedgerItem>');
    expect(body).toContain("['items']");
    expect(body).not.toContain('getMapped<');
    expect(src).not.toMatch(/function\s+buildPointsLedgerResult/);
  });
  // #709 前的锁是「mock 降级保持」（profile 首屏零网络依赖）；幻影 404 被它盖了三个月，
  // 口径反转为「失败要可见」：points 域一律不得再出现占位回退（见 pointsRealApiContract）。
  it('points 域 mock 降级已退役（#709）：无 getMock* 且出口零 .catch(', () => {
    const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/[^\n]*/g, '$1');
    expect(code).not.toMatch(/getMock/);
    expect(code).not.toContain('.catch(');
  });
});

describe('raw .then 收紧完成度（本票四域 DTO 函数零残留）', () => {
  const targets = ['api/student.uts', 'api/wrongQuestion.uts', 'api/favorite.uts', 'api/points.uts'];
  it.each(targets)('%s 不再出现 get/post(...).then((data : UTSJSONObject) : DTO 形态', (rel) => {
    const src = read(rel);
    expect(src).not.toMatch(/return (get|post)\([^)]*\)\s*\.then\(\(data : UTSJSONObject\) : (?!UTSJSONObject)/);
  });
});

/* ══ T03f 模块级汇总（refs #678）：预算复检 / 接线收口 / 零直发请求 ══
 * 前置票（#675/#676/#677 及主页面/api 收紧）已各自切片机检；
 * 本块是模块口径的总锁——预算按 pages/profile/** 全量走查（不止四手术文件），
 * 接线按「拆出物全挂载 + components/composables 零孤儿」收口。
 * （原第四类「allowlist 模块级清零」随 #654 删除豁免机制退场：名单为空时该断言恒真，
 *   执法点收回 `utsAndroidCompile.test.js` 的无豁免全量断言。）
 * 「零直发请求」是 #641 模块 AC 的本模块锁；不新增全工程守护规则
 * （ADR-0007 明示该守护留待 #654 收尾票立项）。 */

describe('页面预算落袋锁（手术目标本身也断言，防「只挪注释」的假达标；模块全量预算 / 深度已由声明面执法，#1219）', () => {
  it('走查范围非空（防路径断链导致空集合假绿：四页 + 8 组件 + flows + 其余页 ≥14）', () => {
    expect(h.sourceFilesIn('pages/profile').length).toBeGreaterThanOrEqual(14);
  });

  it('四超预算文件全部预算内复检（错题本 1137 / 个人信息 1011 / 个人动态 722 / 主页 687 的落袋锁）', () => {
    const over = [
      'pages/profile/wrong-questions.uvue',
      'pages/profile/personal-info.uvue',
      'pages/profile/personal-activity.uvue',
      'pages/profile/profile.uvue',
    ].map((rel) => ({ file: rel, lines: read(rel).split('\n').length }))
      .filter((x) => x.lines > 600);
    expect(over).toEqual([]);
  });
});

describe('组件接线汇总（T03 拆出物 8 组件 + 1 composable：显式 import + 模板挂载）', () => {
  const WIRING = [
    ['ProfileUserRow', 'pages/profile/profile.uvue', './components/profile-user-row.uvue'],
    ['WrongStatsCard', 'pages/profile/wrong-questions.uvue', './components/wrong-stats-card.uvue'],
    ['WrongQuestionCard', 'pages/profile/wrong-questions.uvue', './components/wrong-question-card.uvue'],
    ['WrongFilterBar', 'pages/profile/wrong-questions.uvue', './components/wrong-filter-bar.uvue'],
    ['InfoDialog', 'pages/profile/personal-info.uvue', './components/info-dialog.uvue'],
    ['ActivityUserCard', 'pages/profile/personal-activity.uvue', './components/activity-user-card.uvue'],
    ['ActivityTabBar', 'pages/profile/personal-activity.uvue', './components/activity-tab-bar.uvue'],
    ['ActivityTopicCard', 'pages/profile/personal-activity.uvue', './components/activity-topic-card.uvue'],
  ];

  it.each(WIRING)('<%s>：%s 显式 import %s 且模板挂载', (tag, pageRel, importRel) => {
    const page = read(pageRel);
    expect(page).toContain(importRel);
    expect(page).toMatch(new RegExp(`<${tag}[\\s/>]`));
  });

  it('personal-info flows composable 经模块内显式相对 import（Q17 安置）', () => {
    expect(read('pages/profile/personal-info.uvue')).toContain('./composables/personal-info-flows.uts');
  });

  it('拆出物零孤儿：components/ 与 composables/ 每个文件都被模块内源文件 import（新增拆出物必须接线）', () => {
    const pageSrcs = h.sourceFilesIn('pages/profile')
      .filter((f) => !f.includes('/components/') && !f.includes('/composables/'))
      .map(read);
    const orphanOf = (dir, prefix) => h.sourceFilesIn(`pages/profile/${dir}`)
      .map((rel) => rel.split('/').pop())
      .filter((n) => !pageSrcs.some((s) => s.includes(`${prefix}/${n}`)))
      .sort();
    const orphans = [
      ...orphanOf('components', './components').map((n) => `components/${n}`),
      ...orphanOf('composables', './composables').map((n) => `composables/${n}`),
    ];
    expect(orphans).toEqual([]);
  });
});

describe('学员头像默认图统一', () => {
  it('主页保留真实头像优先，无头像时使用工人默认图', () => {
    const userRow = read('pages/profile/components/profile-user-row.uvue');
    expect(userRow).toMatch(/<image v-if="avatarUrl\.length > 0"[^>]*:src="avatarUrl"/);
    expect(userRow).toMatch(/<image v-else[^>]*src="\/static\/icons\/avatar\/avatar-default-worker\.png"/);
    expect(userRow).not.toContain('avatar-default-youth.png');
  });
});

describe('页面层零直发请求（网络一律经域 api 函数，#641 收紧口径）', () => {
  it('pages/profile/** 无源文件 import api/request 或裸调 uni.request', () => {
    const hits = [];
    for (const rel of h.sourceFilesIn('pages/profile')) {
      const src = read(rel);
      if (/from\s*'[^']*api\/request(\.uts)?'/.test(src)) hits.push(`${rel}: import api/request`);
      if (/uni\.request\s*\(/.test(src)) hits.push(`${rel}: uni.request 裸调`);
      if (/uni\.(upload|download)File\s*\(/.test(src)) hits.push(`${rel}: uni.uploadFile/downloadFile 裸调`);
    }
    expect(hits).toEqual([]);
  });
});

describe('学员侧退出入口收敛（#1554：pages/profile 只剩一处 authStore.logout()）', () => {
  /**
   * 只数**调用行**：settings 页那处调用点上方带着一条同文的说明注释
   * （「`authStore.logout()` 内部已包含 logoutApi 调用」）⇒ 拿整页字符串计数会把注释也算成
   * 调用点（`git grep -c` 每页显 2 就是这个原因），机检必须剥掉行首注释才成立。
   */
  function logoutCallLines(src) {
    return src.split('\n').filter((line) => {
      const t = line.trim();
      if (!t.includes('authStore.logout()')) return false;
      return !(t.startsWith('//') || t.startsWith('/*') || t.startsWith('*'));
    }).length;
  }

  it('逐页普查：唯一调用点是 settings.uvue 的那一处', () => {
    const hits = [];
    for (const rel of h.sourceFilesIn('pages/profile')) {
      const n = logoutCallLines(read(rel));
      if (n > 0) hits.push(`${rel}=${n}`);
    }
    expect(hits).toEqual(['pages/profile/settings.uvue=1']);
  });

  it('保留那处整块在位（入口文案 + 确认框 + 调用），落地目标仍由 store 给出', () => {
    const s = read('pages/profile/settings.uvue');
    expect(s).toContain('logout-text">退出登录<');
    expect(s).toContain("content: '确认退出登录？'");
    expect(logoutCallLines(s)).toBe(1);
  });

  it('判据有判别力（调用行注回 personal-info ⇒ 普查立刻显出两处；注释伪装不算）', () => {
    const src = read('pages/profile/personal-info.uvue');
    expect(logoutCallLines(src)).toBe(0);
    const regressed = src.replace('\n  onUnload(() => {',
      '\n  function onLogout() : void {\n    authStore.logout()\n  }\n\n  onUnload(() => {');
    expect(regressed).not.toBe(src);
    expect(logoutCallLines(regressed)).toBe(1);
    // 对照组：同一条判据遇到说明注释必须计 0（否则「2 变 1」的机检本身是假的）
    expect(logoutCallLines('  // authStore.logout() 内部已包含 logoutApi 调用，无需重复调用')).toBe(0);
  });
});
