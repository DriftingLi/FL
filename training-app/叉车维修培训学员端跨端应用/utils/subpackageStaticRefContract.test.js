/**
 * 主包不得引用分包图 —— 源码契约守护（#3132 落地，裁定 ADR-0080 第四问）。
 *
 * 为什么必须独立于 envelope 棘轮（`utils/staticBudgetContract.test.js`）：
 * 棘轮数的是 `Σ bytes(static/**)`，**分包目录不在这个和里**。所以「把 pages/<root>/static/
 * 的图倒回主包页引用」在棘轮眼里是**字节数不变**、静默通过。两条各守一件事：
 *   · 棘轮 = 绝对上限（且按裁定不自动下调 ⇒ 整批搬回主包也照样绿）
 *   · 本守护 = 唯一的**防回退线**
 *
 * 判据（#3132 拍板，2026-12-05）：**目录前缀**，不是文件名。
 *
 *     不属于 pages/<root> 的源码，不得出现 'pages/<root>/static/'
 *
 * 为什么是前缀而不是 basename（票面初稿写的是 basename，实测作废）：basename 判据在本仓
 * 产生**永久假红**，两处都改不掉 ——
 *   ① `components/app-level-badge/app-level-badge.uvue` 引用主包合法的 `level/star.png`，
 *      而 `star.png` 是下沉图 `pages/search/static/star.png` 的**子串** ⇒ 判红；
 *   ② `pages/points/task-center.uvue` 的 `'task-mock-exam.png'` 里含 `mock-exam.png`，
 *      是下沉图 `pages/practice/static/mock-exam.png` 的**子串** ⇒ 判红。
 * 前缀判据同时**天然覆盖前缀拼接**写法（`'/pages/points/static/' + taskIconFile(...)`）：
 * 字面量里已经带着完整前缀，不需要「按前缀 + 文件名还原」那一步。
 *
 * 扫描面：`.uvue` + `.uts`（实测带 `/static/` 字面量的 .uts 有 8 个；只扫 .uvue 会留下
 * 「把路径藏进 .uts」的静默通道），**排除 `*.test.js`** —— 契约测试点名路径是合法的
 * （#3133 要改的 6 个契约测试就在其中），把它们纳入会造出永远消不掉的假红。
 *
 * 边界（如实声明）：本守护只认**路径前缀**。`components/` 下的共享组件若被某个分包
 * 独占使用、且引用该分包的 static，会被判红 —— 这是有意的：ADR-0080 的下沉范围限定
 * 「分包树内可达」（含 `pages/<root>/components/`），共享组件不属于任何分包，
 * 真要引用分包图应当把图留在主包。
 */
const fs = require('fs');
const path = require('path');

/** 读源码一律经共享读者归一 EOL（ADR-0019） */
const { readText } = require('./utsHarness');

const ROOT = path.join(__dirname, '..');
const PAGES_JSON = path.join(ROOT, 'pages.json');

/** 源码目录（构建产物与依赖不算源码） */
const SOURCE_DIRS = ['pages', 'components', 'utils', 'composables', 'constants', 'api', 'stores', 'types'];
/** 跳过：构建产物、依赖、工作树留档 */
const SKIP_DIRS = new Set(['unpackage', 'node_modules', '.git', '.ci-verify', '.scratch']);
/** 扫描面的源码扩展名：.uvue 是模板，.uts 是逻辑（两者都可能装包内路径字面量） */
const SCAN_EXTS = ['.uvue', '.uts'];

/**
 * 分包根集合 —— **真源是 pages.json**，不硬编码。
 * fail-closed：读不出 / 结构不对直接抛（不许返回空集合 ⇒ 空集合上判绿就是本仓防的那件事）。
 *
 * @param {string} pagesJsonPath
 * @returns {string[]}
 */
function loadSubpackageRoots(pagesJsonPath) {
  const raw = fs.readFileSync(pagesJsonPath, 'utf8');
  const json = JSON.parse(raw);
  if (!Array.isArray(json.subPackages)) {
    throw new Error(`pages.json 缺 subPackages 数组：${pagesJsonPath}`);
  }
  const roots = json.subPackages.map((s) => s && s.root).filter((r) => typeof r === 'string' && r);
  if (roots.length === 0) {
    throw new Error(`pages.json 的 subPackages 为空（零分包时本判据会恒真）：${pagesJsonPath}`);
  }
  return roots;
}

/** 递归收集源码文件（跳过产物 / 依赖 / 测试文件） */
function collectSources(dir, acc = []) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return acc; // 目录不存在（例如某个 SOURCE_DIR 尚未建）= 该目录无源码，不是错误
  }
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (SKIP_DIRS.has(e.name)) continue;
      collectSources(full, acc);
    } else if (SCAN_EXTS.includes(path.extname(e.name)) && !e.name.endsWith('.test.js')) {
      acc.push(full);
    }
  }
  return acc;
}

function relOf(abs) {
  return path.relative(ROOT, abs).split(path.sep).join('/');
}

/**
 * 违规清单：不属于 `pages/<root>` 的源码里出现了 `pages/<root>/static/`。
 *
 * @param {{ rel: string, text: string }[]} sources 已读源码（rel 为项目内相对路径、正斜杠）
 * @param {string[]} roots 分包根
 * @returns {{ file: string, line: number, root: string, text: string }[]}
 */
function scanSubpackageStaticRefs(sources, roots) {
  const offenders = [];
  for (const src of sources) {
    const ownRoot = roots.find((r) => src.rel.startsWith(r + '/'));
    for (const root of roots) {
      if (root === ownRoot) continue; // 本分包引用自己的 static 是合法形态
      const needle = root + '/static/';
      const idx = src.text.indexOf(needle);
      if (idx === -1) continue;
      const line = src.text.slice(0, idx).split('\n').length;
      const lineText = src.text.split('\n')[line - 1] || '';
      offenders.push({ file: src.rel, line, root, text: lineText.trim() });
    }
  }
  return offenders;
}

// ---------------------------------------------------------------- 测试

describe('主包不得引用分包图（ADR-0080 第四问 / #3132）', () => {
  const ROOTS = loadSubpackageRoots(PAGES_JSON);

  // ---- 先证检测器有效：注入违规必须被抓到（否则「零命中」可能只是没在扫） ----
  describe('检测器自证（防空跑假绿）', () => {
    it('主包页引用分包图（完整路径）⇒ 抓到并点名', () => {
      const v = scanSubpackageStaticRefs(
        [{ rel: 'pages/profile/profile.uvue', text: '<image src="/pages/practice/static/mock-exam.png" />' }],
        ['pages/practice'],
      );
      expect(v).toHaveLength(1);
      expect(v[0].root).toBe('pages/practice');
      expect(v[0].line).toBe(1);
    });

    it('**前缀拼接**式违规 ⇒ 同样抓到（本守护不依赖完整文件名）', () => {
      const v = scanSubpackageStaticRefs(
        [{ rel: 'pages/profile/profile.uvue', text: '<image :src="\'/pages/points/static/\' + taskIconFile(code)" />' }],
        ['pages/points'],
      );
      expect(v).toHaveLength(1);
    });

    it('跨分包引用（A 包引用 B 包图）⇒ 抓到', () => {
      const v = scanSubpackageStaticRefs(
        [{ rel: 'pages/mall/mall.uvue', text: '<image src="/pages/practice/static/banner.png" />' }],
        ['pages/mall', 'pages/practice'],
      );
      expect(v).toHaveLength(1);
      expect(v[0].root).toBe('pages/practice');
    });

    it('本分包引用自己的 static ⇒ 放过（合法形态）', () => {
      const v = scanSubpackageStaticRefs(
        [{ rel: 'pages/practice/practice.uvue', text: '<image src="/pages/practice/static/banner.png" />' }],
        ['pages/practice'],
      );
      expect(v).toHaveLength(0);
    });

    it('主包图与 basename 子串都不算违规（票面 basename 判据的两处永久假红）', () => {
      // ① 主包合法引用主包图 level/star.png，basename 与下沉图 star.png 相同
      expect(
        scanSubpackageStaticRefs(
          [{ rel: 'components/app-level-badge/app-level-badge.uvue', text: '<image src="/static/icons/level/star.png" />' }],
          ['pages/search'],
        ),
      ).toHaveLength(0);
      // ② 返回文件名 'task-mock-exam.png' 里含子串 mock-exam.png
      expect(
        scanSubpackageStaticRefs(
          [{ rel: 'pages/points/task-center.uvue', text: "if (code == 'growth_mock') return 'task-mock-exam.png'" }],
          ['pages/practice'],
        ),
      ).toHaveLength(0);
    });

    it('同一文件命中多个分包根 ⇒ 每个根各报一条', () => {
      const v = scanSubpackageStaticRefs(
        [{ rel: 'pages/profile/p.uvue', text: 'a = "/pages/points/static/x.png"\nb = "/pages/mall/static/y.png"' }],
        ['pages/points', 'pages/mall'],
      );
      expect(v).toHaveLength(2);
    });
  });

  // ---- 再对真实源码断言：本票交付判据 ----
  describe('真实仓库零违规', () => {
    const files = [];
    for (const d of SOURCE_DIRS) files.push(...collectSources(path.join(ROOT, d)));

    it('扫描面有效（防 walker 静默失效）', () => {
      expect(files.length).toBeGreaterThan(100);
      // .uts 必须真在扫描面内（只扫 .uvue 会留静默通道）
      expect(files.some((f) => f.endsWith('.uts'))).toBe(true);
      // 契约测试不得在扫描面内（它们点名路径是合法的）
      expect(files.some((f) => f.endsWith('.test.js'))).toBe(false);
    });

    it('分包根取自 pages.json 真源（不硬编码）', () => {
      expect(ROOTS.length).toBeGreaterThan(0);
      expect(ROOTS).toContain('pages/practice');
      expect(ROOTS.every((r) => typeof r === 'string' && r.length > 0)).toBe(true);
    });

    it('没有一处主包源码引用分包 static 路径', () => {
      const sources = files.map((f) => ({ rel: relOf(f), text: readText(f) }));
      const offenders = scanSubpackageStaticRefs(sources, ROOTS);
      const report = offenders
        .map((o) => `${o.file}:${o.line}  引用 ${o.root}/static/  —— ${o.text}`)
        .join('\n');
      expect(report).toBe('');
    });
  });
});
