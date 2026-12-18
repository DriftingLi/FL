/**
 * 适老化 G0「定高文字容器」扫描器与白名单（#3163；判定式来自 #3156 R1）。
 *
 * 判定式（违规 = 三条全部成立）：
 *   ① 某 class C 的规则声明 height: Nrpx（属性名就是 height，不含 line-height）；
 *   ② 模板里至少一个 class 含 C 的节点 n，其**子树**含文字载体
 *      （<text>/<button> 有非空文本；<input>/<textarea>/<editor>/<picker> 有实例）；
 *   ③ n 不满足例外 E1 / E2（见下）。
 *
 * 白名单三类（照 uvueWhiteSpaceContract 的 LEGAL_CARRIER_SITES 机制）：
 *   · E1 滚动视口：n 是 scroll-view 且定高来自 usableHeight 计算 —— 本扫描只认 CSS 字面量，
 *     故 E1 恒为空；字面量定高登记成 E1 会被 validateAllowed 拒绝。
 *   · E2 行数钉死对齐锚点：子树每个文字载体都有 lines: N + text-overflow: ellipsis，
 *     且 N × 64rpx ≤ heightPx。
 *   · native-nav：register / forgot-password 两页只豁免页头（表单/按钮仍计入）。
 *
 * 基线：302 是本扫描器的文件级自测读数，不是 #3154 的 99（页面单元口径、脚本未入仓、
 * 文件级不可复现；#3163 开工时已裁定由契约自测重定基线）。**只减不增**用等号守。
 */
'use strict';

const {
  listUvue,
  readSource,
  lineAt,
  styleTextOf,
  templateOf,
  stripCssComments,
  stripHtmlComments,
  literalHeightMap,
  parseTemplate,
  subtreeHasCarrier,
  collectCarriers,
  walkNodes,
  classDecls,
} = require('./uvueTemplateScan');

const FILES = listUvue();

/** 白名单登记位（三类都收）。清站点时必须同批删条目，否则 liveness 判红。 */
const FIXED_HEIGHT_TEXT_ALLOWED = [
  {
    file: 'components/app-nav-bar/app-nav-bar.uvue',
    className: 'nav-bar-title-block',
    kind: 'E2',
    why:
      'R6 页头对齐锚点：88rpx 定高 + 单行标题（lines:1 + ellipsis，最大档行盒 64rpx ≤ 88rpx）；' +
      '#3164 批 1 已把副标题移出锚点，子树只剩单行标题，E2 条件成立。',
  },
];

const ALLOWED_KINDS = ['E1', 'E2', 'native-nav'];

/** 走微信原生导航的两页：页头由微信适配（表单/按钮仍计入基线）。 */
const NATIVE_NAV_PAGES = [
  'pages/register/register.uvue',
  'pages/forgot-password/forgot-password.uvue',
];

/**
 * 基线读数（文件级自测值）。等号守：加一处判红，清一处也要同批减。
 * 302（#3163 落盘）→ 301（#3164 批 1：nav-bar-title-block 移出副标题后登记为 E2 实例）。
 * → 299（#3307：forum-report-dialog 两枚 report-btn-hit 定高盒改 min-height 88rpx，命中减 2）。
 */
const FIXED_HEIGHT_TEXT_BASELINE = 299;

/** 单行最大档行盒上界（rpx）：E2 的 N × 64 ≤ heightPx。 */
const MAX_LINE_BOX_RPX = 64;

function isAllowed(occ, allowed) {
  return allowed.some((a) => a.file === occ.file && a.className === occ.className);
}

/**
 * 纯函数：单个 .uvue 源码 + 仓根相对路径 → { occurrences, violations, carriers }。
 * allowed 可注入（自检用假登记表），默认走真实 FIXED_HEIGHT_TEXT_ALLOWED。
 */
function scanFixedHeightText(file, source, allowed = FIXED_HEIGHT_TEXT_ALLOWED) {
  const tpl = stripHtmlComments(templateOf(source));
  const css = stripCssComments(styleTextOf(source));
  const heights = literalHeightMap(css);
  const occurrences = [];
  const carriers = new Map();

  if (heights.size > 0) {
    walkNodes(parseTemplate(tpl), (node) => {
      if (node.classes.size === 0) return;
      const hitClasses = [...node.classes].filter((c) => heights.has(c));
      if (hitClasses.length === 0 || !subtreeHasCarrier(node, tpl)) return;
      const owner = heights.get(hitClasses[0]);
      const carriersOf = collectCarriers(node, tpl);
      carriers.set(file + ':' + lineAt(tpl, node.start) + ':' + hitClasses[0], carriersOf);
      occurrences.push({
        file,
        line: lineAt(tpl, node.start),
        tag: node.tag,
        className: hitClasses[0],
        classes: hitClasses,
        px: owner.px,
        ruleLine: owner.line,
        carriers: carriersOf,
      });
    });
  }

  const violations = occurrences
    .filter((occ) => !isAllowed(occ, allowed))
    .map((occ) => ({ ...occ, reason: '定高文字容器未改 min-height（#3156 R1）' }));
  return { occurrences, violations, carriers };
}

/** 白名单校验：类型合法 / 理由够长 / 文件在仓内 / 三类各自的成立条件。 */
function validateAllowed(allowed, files = FILES, sources = null) {
  const problems = [];
  const readSrc = (rel) => (sources ? sources[rel] : readSource(rel));
  for (const entry of allowed) {
    const tag = entry.file + ' .' + entry.className;
    if (!ALLOWED_KINDS.includes(entry.kind)) problems.push(tag + ': kind=' + entry.kind + ' 不在 ' + ALLOWED_KINDS.join('/') + ' 里');
    if (!entry.why || entry.why.length <= 20) problems.push(tag + ': why 必须是一句可复核的理由（>20 字）');
    if (!files.includes(entry.file)) { problems.push(tag + ': 文件不存在'); continue; }
    if (entry.kind === 'E1') {
      problems.push(tag + ': E1 的定高必须来自 usableHeight 计算 ⇒ 不出现在 CSS 字面量扫描里；字面量定高不得登记为 E1');
    }
    if (entry.kind === 'native-nav' && !NATIVE_NAV_PAGES.includes(entry.file)) {
      problems.push(tag + ': native-nav 只认 ' + NATIVE_NAV_PAGES.join(' / '));
    }
    if (entry.kind === 'E2') {
      const css = stripCssComments(styleTextOf(readSrc(entry.file)));
      const hit = scanFixedHeightText(entry.file, readSrc(entry.file), allowed)
        .occurrences.find((o) => o.className === entry.className);
      if (!hit) { problems.push(tag + ': E2 锚点在模板里没有承载（或没有字面量定高）'); continue; }
      let maxLines = 1;
      for (const carrier of hit.carriers) {
        const perClass = carrier.classes.map((cls) => classDecls(css, cls));
        const proved = perClass.some((decls) => {
          const lines = decls.find((d) => d.prop === 'lines' && /^\d+$/.test(d.value));
          const ellipsis = decls.some((d) => d.prop === 'text-overflow' && /ellipsis/i.test(d.value));
          return Boolean(lines) && ellipsis;
        });
        if (!proved) problems.push(tag + ': E2 要求每个文字载体都有 lines + text-overflow: ellipsis（.' + carrier.classes.join('.') + ' 缺）');
        const nums = perClass.flatMap((decls) => decls.filter((d) => d.prop === 'lines' && /^\d+$/.test(d.value)).map((d) => parseInt(d.value, 10)));
        if (nums.length > 0) maxLines = Math.max(maxLines, ...nums);
      }
      if (maxLines * MAX_LINE_BOX_RPX > hit.px) {
        problems.push(tag + ': E2 的 ' + maxLines + ' 行 × ' + MAX_LINE_BOX_RPX + 'rpx = ' + maxLines * MAX_LINE_BOX_RPX + 'rpx > height ' + hit.px + 'rpx');
      }
    }
  }
  return problems;
}

function deadAllowed(allowed, occurrences) {
  return allowed.filter((a) => !occurrences.some((o) => o.file === a.file && o.className === a.className));
}

module.exports = {
  FILES,
  FIXED_HEIGHT_TEXT_ALLOWED,
  ALLOWED_KINDS,
  NATIVE_NAV_PAGES,
  FIXED_HEIGHT_TEXT_BASELINE,
  MAX_LINE_BOX_RPX,
  scanFixedHeightText,
  validateAllowed,
  deadAllowed,
};