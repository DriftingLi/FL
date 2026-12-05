/**
 * 包内图片字面量必须解析到真实文件 —— 源码契约守护（#3132 落地，CLI 拍板 2026-12-05）。
 *
 * 为什么需要它（它补的是另两条守护都管不到的那一处）：
 *   · envelope 棘轮（`staticBudgetContract`）数的是 `Σ bytes(static/**)` —— 主包页仍留
 *     旧路径引用时字节数**没变**，照样绿；
 *   · 前缀守护（`subpackageStaticRefContract`）认的是「主包引用分包前缀」—— 违规是
 *     **旧路径 `/static/icons/points/task-x.png`**（图已搬走、前缀里没有 `pages/<root>`），
 *     它也照样绿。
 * 于是「图搬走了、主包页没跟着改」这条真实故障两条都漏。本守护用最直接的一条判据堵它：
 *
 *     `/static/...` 或 `pages/<root>/static/...` 的**完整图片字面量**必须 resolve 到真实文件。
 *
 * 这与「主包不得引用分包图」是**两条不同性质的判据**，不是同一条的两版：
 *   · 前缀守护回答「引用的是不是别人家的图」（空间归属，防回退）
 *   · 本守护回答「引用的图还在不在」（完整性，防搬走不同步）
 *
 * 只认**完整字面量**：`'/static/icons/points/' + taskIconFile(...)` 这类拼接写法的**前缀**
 * 本身不是文件名，不归本守护管（它由前缀守护覆盖）。故这里只判以图片扩展名结尾的字面量。
 *
 * 实测起点（2026-12-05，master 0ae30964）：159 条字面量、**零悬空** ⇒ 零命中通过。
 */
const fs = require('fs');
const path = require('path');

const { readText } = require('./utsHarness');

const ROOT = path.join(__dirname, '..');
const PAGES_JSON = path.join(ROOT, 'pages.json');

const SOURCE_DIRS = ['pages', 'components', 'utils', 'composables', 'constants', 'api', 'stores', 'types'];
const SKIP_DIRS = new Set(['unpackage', 'node_modules', '.git', '.ci-verify', '.scratch']);
const SCAN_EXTS = ['.uvue', '.uts'];

/** 包内图片扩展名（包内禁 webp，ADR-0066 ①；这里仍收 webp 以便「放了 webp」也被解析到） */
const IMAGE_EXT_RE = /\.(?:png|jpe?g|gif|svg|webp)$/i;

/**
 * 包内绝对式图片字面量：`/static/...` 或 `pages/<root>/static/...`（#3107 实测「只有绝对式可交付」）。
 *
 * 用引号夹住来取完整字面量：拼接写法的片段（`'/static/icons/points/'`）不以图片扩展名结尾，
 * 会被 `IMAGE_EXT_RE` 滤掉，不会误判成悬空。
 */
const LITERAL_RE = /(['"])((?:\/?pages\/[^'"]*?\/static\/|\/static\/)[^'"\n]+?)\1/g;

function loadSubpackageRoots(pagesJsonPath) {
  const json = JSON.parse(fs.readFileSync(pagesJsonPath, 'utf8'));
  if (!Array.isArray(json.subPackages) || json.subPackages.length === 0) {
    throw new Error(`pages.json 的 subPackages 缺失或为空：${pagesJsonPath}`);
  }
  return json.subPackages.map((s) => s && s.root).filter((r) => typeof r === 'string' && r);
}

function collectSources(dir, acc = []) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return acc;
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
 * 抽出源码里所有包内图片字面量（去重前，带行号）。
 * @param {string} text
 * @returns {{ literal: string, line: number }[]}
 */
function extractImageLiterals(text) {
  const out = [];
  let m;
  LITERAL_RE.lastIndex = 0;
  while ((m = LITERAL_RE.exec(text)) !== null) {
    const literal = m[2];
    if (!IMAGE_EXT_RE.test(literal)) continue; // 前缀片段 / 非图片资源不归本判据
    out.push({ literal, line: text.slice(0, m.index).split('\n').length });
  }
  return out;
}

/**
 * 悬空清单：字面量 resolve 不到 `<项目根>/<字面量去前导 />`。
 *
 * @param {{ rel: string, text: string }[]} sources
 * @param {(p: string) => boolean} exists 存在性判据（测试注入合成实现）
 * @returns {{ file: string, line: number, literal: string }[]}
 */
function scanDanglingLiterals(sources, exists) {
  const offenders = [];
  for (const src of sources) {
    for (const { literal, line } of extractImageLiterals(src.text)) {
      if (!exists(literal)) offenders.push({ file: src.rel, line, literal });
    }
  }
  return offenders;
}

// ---------------------------------------------------------------- 测试

describe('包内图片字面量必须解析到真实文件（#3132）', () => {
  const ROOTS = loadSubpackageRoots(PAGES_JSON);
  const existsInRepo = (literal) => fs.existsSync(path.join(ROOT, literal.replace(/^\//, '')));

  // ---- 先证检测器有效 ----
  describe('检测器自证（防空跑假绿）', () => {
    it('完整字面量指向不存在的文件 ⇒ 抓到并点名', () => {
      const v = scanDanglingLiterals(
        [{ rel: 'pages/a/a.uvue', text: '<image src="/static/ghost.png" />' }],
        () => false,
      );
      expect(v).toHaveLength(1);
      expect(v[0].literal).toBe('/static/ghost.png');
      expect(v[0].line).toBe(1);
    });

    it('字面量指向存在的文件 ⇒ 放过', () => {
      const v = scanDanglingLiterals(
        [{ rel: 'pages/a/a.uvue', text: '<image src="/static/real.png" />' }],
        () => true,
      );
      expect(v).toHaveLength(0);
    });

    it('下沉后的新路径同样受判（pages/<root>/static/...）', () => {
      const v = scanDanglingLiterals(
        [{ rel: 'pages/practice/p.uvue', text: "<image src=\"/pages/practice/static/banner.png\" />" }],
        () => false,
      );
      expect(v).toHaveLength(1);
    });

    it('前缀拼接的**片段**不算悬空（它不是完整文件名，归前缀守护管）', () => {
      const v = scanDanglingLiterals(
        [{ rel: 'pages/points/t.uvue', text: "<image :src=\"'/static/icons/points/' + taskIconFile(code)\" />" }],
        () => false,
      );
      expect(v).toHaveLength(0);
    });

    it('非图片资源不归本判据（静态 JSON / 字体等）', () => {
      const v = scanDanglingLiterals(
        [{ rel: 'pages/a/a.uts', text: "const p = '/static/config/theme.json'" }],
        () => false,
      );
      expect(v).toHaveLength(0);
    });

    it('多行文件行号准确', () => {
      const v = scanDanglingLiterals(
        [{ rel: 'pages/a/a.uvue', text: 'line1\nline2\n<image src="/static/ghost.png" />' }],
        () => false,
      );
      expect(v[0].line).toBe(3);
    });
  });

  // ---- 再对真实源码断言 ----
  describe('真实仓库零悬空', () => {
    const files = [];
    for (const d of SOURCE_DIRS) files.push(...collectSources(path.join(ROOT, d)));

    it('扫描面有效、且真扫到字面量（防「一条都没扫到」式假绿）', () => {
      expect(files.length).toBeGreaterThan(100);
      const sources = files.map((f) => ({ rel: relOf(f), text: readText(f) }));
      const total = sources.reduce((n, s) => n + extractImageLiterals(s.text).length, 0);
      // 实测 159 条；留足余量但不设 0 —— 0 条说明正则或 walker 失效
      expect(total).toBeGreaterThan(100);
    });

    it('分包根取自 pages.json 真源', () => {
      expect(ROOTS.length).toBeGreaterThan(0);
    });

    it('没有一处包内图片字面量指向不存在的文件', () => {
      const sources = files.map((f) => ({ rel: relOf(f), text: readText(f) }));
      const offenders = scanDanglingLiterals(sources, existsInRepo);
      const report = offenders
        .map((o) => `${o.file}:${o.line}  ${o.literal} —— 文件不存在`)
        .join('\n');
      expect(report).toBe('');
    });
  });
});
