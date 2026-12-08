/**
 * 「我的」页面静态契约测试（校验 pages/profile/profile.uvue）
 *
 * .uvue 无法在 jest 中渲染，故以源码文本断言三类契约：
 * 1) 与原型图一致的分区、宫格条目与顺序；原型没有的入口不得残留
 * 2) 所有跳转目标都已在 pages.json 注册，且 navigateTo 不指向 tabBar 页
 * 3) 样式仅使用 uni-app-x 原生渲染器支持的 CSS 子集（见 AGENTS.md），且无死样式
 */
const fs = require('fs');
const path = require('path');

/** 读源码一律经共享读者归一 EOL（ADR-0019）：与检出平台无关，Windows CRLF 也免疫。 */
const { readText } = require('./utsHarness');
const { stripMpOverlay } = require('./uvueMpOverlay');
const PAGE_PATH = path.join(__dirname, '..', 'pages', 'profile', 'profile.uvue');
const PAGES_JSON = path.join(__dirname, '..', 'pages.json');

const src = readText(PAGE_PATH);
const pagesConf = JSON.parse(readText(PAGES_JSON));
// 注册面 = pages ∪ subPackages（subPackages 的 path 相对各自 root）——#2579 起非 tabBar 页整目录切出主包，
// 只认 pages 段会把分包页误判成死链（同 #2430 招聘端切分包时的口径）。
const registeredPages = new Set([
  ...pagesConf.pages.map((p) => p.path),
  ...(pagesConf.subPackages || []).flatMap((sp) => (sp.pages || []).map((p) => `${sp.root}/${p.path}`)),
]);
const tabPages = new Set(
  pagesConf.tabBar && pagesConf.tabBar.list ? pagesConf.tabBar.list.map((t) => t.pagePath) : []
);

/**
 * 样式块（App 端形态）：适老化 calc 覆盖层只进 MP 构建（#3164/#3165），
 * 判据剥离后按 App 端原 rpx 声明判 —— 否则「uvue 不支持 calc」这条会被覆盖层误伤。
 */
function styleOf(file) {
  const s = stripMpOverlay(readText(file));
  return s.slice(s.indexOf('<style'), s.lastIndexOf('</style>'));
}

/** 模块编译单元：主页面 + ./components 下全部组件（T03 手术后各为独立 .uvue 编译单元） */
const COMPONENT_DIR = path.join(__dirname, '..', 'pages', 'profile', 'components');
function moduleFiles() {
  const out = [PAGE_PATH];
  if (fs.existsSync(COMPONENT_DIR)) {
    for (const e of fs.readdirSync(COMPONENT_DIR)) {
      if (e.endsWith('.uvue')) out.push(path.join(COMPONENT_DIR, e));
    }
  }
  return out;
}

/** 跨 <script>/<style> 抽取指定区块体：template 取页面模板并内联组件模板（保原型顺序），script/style 聚合全部单元 */
function section(name) {
  const files = moduleFiles();
  if (name === 'template') {
    const pageSrc = readText(PAGE_PATH);
    const tpl = pageSrc.slice(pageSrc.indexOf('<template>'), pageSrc.lastIndexOf('</template>'));
    return inlineComponents(tpl);
  }
  const re = name === 'script' ? /<script[^>]*>([\s\S]*?)<\/script>/ : /<style[^>]*>([\s\S]*?)<\/style>/;
  return files.map((f) => {
    const s = readText(f);
    const m = re.exec(s);
    return m ? m[1] : '';
  }).join('\n');
}

/**
 * 组件模板内联：把自闭合的 PascalCase 组件标签替换为组件文件自身的模板体。
 * 原型区块顺序契约跨越组件边界依然成立——此为路径指向更新，断言强度不变。
 */
function inlineComponents(tpl) {
  return tpl.replace(/<([A-Z][A-Za-z0-9]*)\b[^>]*\/>/g, (whole, tag) => {
    const kebab = tag.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();
    const compPath = path.join(COMPONENT_DIR, kebab + '.uvue');
    if (!fs.existsSync(compPath)) return whole;
    const csrc = readText(compPath);
    const open = csrc.indexOf('<template>');
    const close = csrc.lastIndexOf('</template>');
    if (open === -1 || close === -1) return whole;
    return csrc.slice(open + 10, close);
  });
}

const template = section('template');
const script = section('script');

/** 解析形如 { key, title, icon, path, available } 的宫格条目数组 */
function entryList(varName) {
  const decl = src.indexOf('const ' + varName + ' :');
  if (decl === -1) throw new Error('未找到数组：' + varName);
  const blockStart = src.indexOf('[', decl);
  const blockEnd = src.indexOf('\n    ]', blockStart);
  const block = src.slice(blockStart, blockEnd);
  const re = /\{\s*key:\s*'([^']+)'[^}]*?title:\s*'([^']+)'[^}]*?icon:\s*'([^']*)'[^}]*?path:\s*'([^']*)'[^}]*?available:\s*(true|false)/g;
  const out = [];
  let m;
  while ((m = re.exec(block)) !== null) {
    out.push({ key: m[1], title: m[2], icon: m[3], path: m[4], available: m[5] === 'true' });
  }
  return out;
}

const toolItems = entryList('toolItems');
const serviceItems = entryList('serviceItems');
const allEntries = toolItems.concat(serviceItems);

describe('「我的」页面原型图契约', () => {
  it('自上而下包含原型要求的全部区块', () => {
    const markers = [
      // #1608 批5：页头迁 app-nav-bar（N05 transparent），自绘 .nav-title 消失——顺序锚改为页头件标签
      '<app-nav-bar transparent :left-icon="\'\'" title="我的" />',
      'class="checkin-pill"',
      '学习时长',
      '坚持天数',
      '可用积分',
      '我的课程',
      'class="section-title">工具<',
      'class="section-title">服务<',
    ];
    let last = -1;
    for (const marker of markers) {
      const at = template.indexOf(marker);
      expect(at).toBeGreaterThan(-1);
      expect(at > last).toBe(true);
      last = at;
    }
  });

  it('工具宫格条目与原型一致（含顺序）', () => {
    // #1950（Q20/Q21）：点不开的「学练计划」死占位已摘，工具宫格回到 8 项。
    // #2522：视觉基准改 979:1540，原型第 5 格「学练计划」按 #2512 裁定落「练习记录」
    // （学练计划无页面无 API），故练习记录从末位前移到第 5 位。
    expect(toolItems.map((i) => i.title)).toEqual([
      '学习记录', '收藏夹', '错题本', '笔记本', '练习记录', '学习资料', '就业在线', '任务中心',
    ]);
  });

  it('服务宫格条目与原型一致（含顺序，设置落在第二行）', () => {
    // #1950：无落地页的「我的订单」「地址管理」死占位一并摘除（点不开的入口不再摆放）。
    // #2522：979:1540 首格按 G2 G-00 改语义为「我的已购」→ 积分兑换记录（#2518 已把
    // pages/orders/* 整屏取消，复用 points-exchange-records，不新建路由）。
    expect(serviceItems.map((i) => i.title)).toEqual([
      '我的已购', '帮助中心', '消息中心', '设置',
    ]);
  });

  it('三张数据卡的标签与原型一致', () => {
    expect(template).toContain('学习时长');
    expect(template).toContain('坚持天数');
    expect(template).toContain('可用积分');
    // 原型是三张独立卡片，而非单卡片内的三列
    expect((template.match(/class="stats-card/g) || []).length).toBe(3);
  });

  it('原型没有的入口不残留', () => {
    for (const removed of ['我的钱包', '我的考试目标', '退出登录', '连续签到', '已打卡', '去签到']) {
      expect(src.includes(removed)).toBe(false);
    }
    // 「设置」只能作为服务宫格条目出现，不应再有独立菜单列表
    expect(template.includes('menu-item')).toBe(false);
  });

  it('每项入口都有图标与文案，签到胶囊保留今日签到状态', () => {
    // #1950 起 8 项工具 + 3 项服务（学练计划 / 我的订单 / 地址管理 三处死占位已摘）；
    // #2522 服务宫格补「我的已购」⇒ 8 + 4 = 12。icon 自 #2522 起是切图文件名
    // （/static/icons/profile/<icon>.png），不再是 emoji 字面。
    expect(toolItems.length).toBe(8);
    expect(allEntries.length).toBe(12);
    for (const item of allEntries) {
      expect(item.icon.length).toBeGreaterThan(0);
      expect(item.title.length).toBeGreaterThan(0);
    }
    expect(src.includes('todayChecked')).toBe(true);
    expect(src.includes('getCheckInCalendarApi')).toBe(true);
  });
});

describe('「我的」页面跳转契约', () => {
  it('available 条目必须有已注册的 path，占位条目 path 必须为空', () => {
    expect(allEntries.length).toBeGreaterThan(0);
    for (const item of allEntries) {
      if (item.available) {
        expect(item.path.startsWith('/pages/')).toBe(true);
        expect(registeredPages.has(item.path.slice(1))).toBe(true);
      } else {
        expect(item.path).toBe('');
      }
    }
  });

  it('死占位清零：没有对应页的入口不再摆放（#1950 Q20/Q21）', () => {
    const placeholder = allEntries.filter((i) => !i.available).map((i) => i.key);
    // 三处无落地页入口（学练计划 / 我的订单 / 地址管理）已整体摘除，而不是继续挂在宫格里点一下弹 toast
    expect(placeholder.sort()).toEqual([]);
    for (const gone of ['study-plan', 'orders', 'address']) {
      expect(allEntries.some((i) => i.key === gone)).toBe(false);
    }
  });

  it('已落地的入口不再停留在占位态（#1082 笔记本接线）', () => {
    const notebook = allEntries.find((i) => i.key === 'notebook');
    expect(notebook).toBeDefined();
    expect(notebook.available).toBe(true);
    expect(notebook.path).toBe('/pages/profile/notebook');
    expect(registeredPages.has(notebook.path.slice(1))).toBe(true);
  });

  it('#1011 练习记录已接线：宫格项存在 + 跳转目标已在 pages.json 注册', () => {
    const route = 'pages/profile/practice-records';
    const entry = toolItems.find((i) => i.key === 'practice-records');
    expect(entry).toBeDefined();
    expect(entry.title).toBe('练习记录');
    expect(entry.available).toBe(true);
    expect(entry.path).toBe('/' + route);
    // 跳转目标必须已注册（死链 = 判红），且不是 tabBar 页（onEntryClick 走 navigateTo）
    expect(registeredPages.has(route)).toBe(true);
    expect(tabPages.has(route)).toBe(false);

    // 判据自检：未注册路由不会被认作已注册（防「路由集合恒真」的假守护）
    expect(registeredPages.has(route + '-typo')).toBe(false);
  });

  it('写死的跳转 url 均已注册，且区分 switchTab 与 navigateTo', () => {
    const re = /uni\.(navigateTo|switchTab|reLaunch|redirectTo)\(\{\s*url:\s*'([^']+)'/g;
    const found = [];
    let m;
    while ((m = re.exec(script)) !== null) found.push({ kind: m[1], url: m[2] });
    expect(found.length).toBeGreaterThan(0);
    for (const nav of found) {
      expect(nav.url.startsWith('/pages/')).toBe(true);
      const page = nav.url.slice(1);
      expect(registeredPages.has(page)).toBe(true);
      if (nav.kind === 'switchTab') {
        expect(tabPages.has(page)).toBe(true);
      } else {
        // navigateTo 到 tabBar 页面在 uni-app 中会失败
        expect(tabPages.has(page)).toBe(false);
      }
    }
  });
});

describe('「我的」页面 uvue 兼容性（逐编译单元：页面 + 各组件独立样式作用域）', () => {
  const units = moduleFiles();
  it.each(units.map((f) => [path.basename(f), f]))('%s 不使用 uvue 不支持的 CSS 属性与单位', (_name, file) => {
    const s = readText(file);
    const st = styleOf(file);
    expect(/(^|[;{\s])gap\s*:/.test(st)).toBe(false);
    expect(st.includes('row-gap')).toBe(false);
    expect(st.includes('column-gap')).toBe(false);
    expect(st.includes('var(--')).toBe(false);
    expect(st.includes('currentColor')).toBe(false);
    expect(st.includes('calc(')).toBe(false);
    expect(/\d+(vh|vw)\b/.test(st)).toBe(false);
    expect(st.includes('display: grid')).toBe(false);
    expect(/transition|animation/.test(st)).toBe(false);
    expect(st.includes('max-height')).toBe(false);
  });

  it.each(units.map((f) => [path.basename(f), f]))('%s 只使用 class 选择器', (_name, file) => {
    const s = readText(file);
    const st = styleOf(file);
    expect(/:(hover|active|focus|first-child|last-child|nth-child|before|after)/.test(st)).toBe(false);
    expect(/^\s*(view|text|image|scroll-view|button)\s*\{/m.test(st)).toBe(false);
    expect(/^\s*#[\w-]+\s*\{/m.test(st)).toBe(false);
    expect(/^[^.@}\s][\w-]*\s*\{/m.test(st)).toBe(false);
  });

  it.each(units.map((f) => [path.basename(f), f]))('%s 模板与样式中的 class 一一对应（无死样式、无裸 class）', (_name, file) => {
    const s = readText(file);
    const tpl = s.slice(s.indexOf('<template>'), s.lastIndexOf('</template>'));
    const script = s.slice(s.indexOf('<script'), s.lastIndexOf('</script>'));
    const st = styleOf(file);
    const used = new Set();
    for (const m of tpl.matchAll(/(?<!:)class="([^"]+)"/g)) {
      m[1].split(/\s+/).filter(Boolean).forEach((c) => used.add(c));
    }
    for (const m of tpl.matchAll(/:class="([^"]+)"/g)) {
      const expr = m[1];
      // 对象语法键（'x': 或 x:）是类名；后随冒号的引号串是键而非裸类
      for (const q of expr.matchAll(/'?([A-Za-z][A-Za-z0-9_-]*)'?\s*:/g)) used.add(q[1]);
      for (const q of expr.matchAll(/'([^']+)'/g)) {
        const after = expr.slice(q.index + q[0].length);
        const before = expr.slice(0, q.index).trimEnd();
        // 对象键（后随冒号）已由键正则收集；比较值（前随 ==/!=）不是类名
        if (q[1].length > 0 && !after.trimStart().startsWith(':') && !/(==|!=|===|!==)$/.test(before)) used.add(q[1]);
      }
      // 函数绑定 :class="fn(...)"：类名由 script 中该函数的字符串字面量返回（如 getOptionClass）
      for (const fn of expr.matchAll(/([A-Za-z_$][\w$]*)\s*\(/g)) {
        const fstart = script.indexOf('function ' + fn[1] + '(');
        if (fstart === -1) continue;
        const fend = script.indexOf('\n    }', fstart);
        const body = script.slice(fstart, fend === -1 ? undefined : fend);
        for (const q of body.matchAll(/'([^'\n]+)'/g)) if (q[1].length > 0) used.add(q[1]);
      }
    }
    const defined = new Set();
    for (const m of st.matchAll(/\.([A-Za-z][A-Za-z0-9_-]*)/g)) defined.add(m[1]);

    const undefinedClasses = [...used].filter((c) => !defined.has(c));
    const deadClasses = [...defined].filter((c) => !used.has(c));
    expect({ file: path.basename(file), undefinedClasses }).toEqual({ file: path.basename(file), undefinedClasses: [] });
    expect({ file: path.basename(file), deadClasses }).toEqual({ file: path.basename(file), deadClasses: [] });
  });

  it('主页面 class 使用面保持规模（原型未缩水）', () => {
    const used = new Set();
    for (const m of template.matchAll(/(?<!:)class="([^"]+)"/g)) {
      m[1].split(/\s+/).filter(Boolean).forEach((c) => used.add(c));
    }
    expect(used.size).toBeGreaterThan(20);
  });
});

