/**
 * 适老化 G0 契约共用的「UVUE 源码扫描」原语（#3163）。
 *
 * 为什么单独成文：两份契约（uvueFixedHeightTextContract / uvueTextOverflowRoleContract）
 * 都要把 <style> 与 <template> 取出来、把 CSS 解析成规则、把模板解析成节点树、判断
 * 「哪个节点的子树里有文字载体」。同一件事写两份必然漂移（血账 #974 的形态），且
 * .githooks/pre-commit 的新增文件 20000 字节闸也要求按功能拆开。
 *
 * 与 uvueWhiteSpaceContract 的关系：那边**自带**一份同类原语（它的判据轴是空白与承载物，
 * 与本文件的定高/省略口径无关）。本文件不改它，也不试图合并 —— 两份口径各自独立演进，
 * 免得改一处同时动两条门。
 *
 * 边界（写实）：纯文本扫描，不执行 .uvue、不解析 SCSS 变量、不判 CSS 级联优先级。
 * 行号一律取声明/节点在**源文件**里的行（调用方按需用 styleTextOf/templateOf 的换行补齐）。
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');

/** 读源码一律经共享读者归一 EOL（ADR-0019）：Windows CRLF 也免疫。 */
const { readText } = require('./utsHarness');

const SKIP_DIRS = new Set(['unpackage', 'node_modules', 'uni_modules']);

function collectUvue(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    // 与 contractHarness.filesUnder 同一口径：点开头的目录/文件是仓外草稿或本地工具产物（如 .scratch 快照），不是本工程源码。
    if (SKIP_DIRS.has(e.name) || e.name.startsWith('.')) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) collectUvue(p, out);
    else if (e.name.endsWith('.uvue')) out.push(p);
  }
  return out;
}

/** 仓根：本文件在 <root>/utils/ 下。 */
const ROOT = path.join(__dirname, '..');

/** 全仓 .uvue 的仓根相对路径（'/' 分隔，排序稳定）。 */
function listUvue() {
  return collectUvue(ROOT).map((p) => path.relative(ROOT, p).split(path.sep).join('/')).sort();
}

const readSource = (rel) => readText(path.join(ROOT, rel));

function lineAt(text, index) {
  return text.slice(0, index).split('\n').length;
}

/** 取 <style> 块，并把行号对齐到源文件（块前用等量换行顶替）。 */
function styleTextOf(source) {
  const out = [];
  const re = /<style[^>]*>[\s\S]*?<\/style>/g;
  let m;
  while ((m = re.exec(source)) !== null) out.push('\n'.repeat(lineAt(source, m.index) - 1) + m[0]);
  return out.join('\n');
}

/** 取 <template> 块，同样对齐行号。 */
function templateOf(source) {
  const start = source.indexOf('<template>');
  const end = source.lastIndexOf('</template>');
  if (start === -1 || end === -1 || end < start) return '';
  return '\n'.repeat(lineAt(source, start) - 1) + source.slice(start, end);
}

const stripCssComments = (text) => text.replace(/\/\*[\s\S]*?\*\//g, ' ');
const stripHtmlComments = (text) => text.replace(/<!--[\s\S]*?-->/g, ' ');

/**
 * 纯函数：CSS 文本 → 扁平规则数组 [{ selector, line, decls: [{ prop, value, line }] }]。
 * 大括号栈支持 @media 嵌套；声明按 ; / } 收口，行号取声明的首行。
 */
function cssRules(css) {
  const rules = [];
  const stack = [];
  let buf = '';
  let line = 1;
  let bufStart = 1;
  const flushDecl = (owner) => {
    const text = buf.trim();
    buf = '';
    if (!text || !owner) return;
    const m = /^([-A-Za-z]+)\s*:\s*([\s\S]*)$/.exec(text);
    if (!m) return;
    owner.decls.push({ prop: m[1].toLowerCase(), value: m[2].trim(), line: bufStart });
  };
  for (let i = 0; i < css.length; i++) {
    const ch = css[i];
    if (ch === '{') {
      const rule = { selector: buf.trim(), line: bufStart, decls: [], children: [] };
      buf = '';
      if (stack.length > 0) stack[stack.length - 1].children.push(rule);
      else rules.push(rule);
      stack.push(rule);
      continue;
    }
    if (ch === '}') {
      if (stack.length > 0) flushDecl(stack.pop());
      buf = '';
      continue;
    }
    if (ch === ';') {
      flushDecl(stack[stack.length - 1]);
      buf = '';
      continue;
    }
    if (ch === '\n') {
      line += 1;
      buf += ch;
      continue;
    }
    if (buf.trim() === '' && !/\s/.test(ch)) bufStart = line;
    buf += ch;
  }
  return rules;
}

function flattenRules(rules, out = []) {
  for (const r of rules) {
    out.push(r);
    flattenRules(r.children, out);
  }
  return out;
}

/** 选择器最后一段 compound 的 class（'.a .b.c' → ['b','c']）—— 声明落在它指的元素上。 */
function selectorClasses(selector) {
  const compounds = String(selector).split(/[\s>+~]+/).filter(Boolean);
  const last = compounds[compounds.length - 1] || '';
  const out = [];
  for (const m of last.matchAll(/\.(-?[_A-Za-z][\w-]*)/g)) out.push(m[1]);
  return out;
}

/** 字面量 height: Nrpx（只认 property 就是 height；line-height 天然不进）。 */
function literalHeightPx(decl) {
  if (decl.prop !== 'height') return null;
  const m = /^(-?\d+(?:\.\d+)?)rpx$/i.exec(decl.value.replace(/\s+/g, ''));
  return m ? parseFloat(m[1]) : null;
}

/** class → { px, line, selector }（同一 class 多处声明时后者覆盖，与 CSS 级联同向）。 */
function literalHeightMap(css) {
  const map = new Map();
  for (const rule of flattenRules(cssRules(css))) {
    const classes = selectorClasses(rule.selector);
    if (classes.length === 0) continue;
    for (const d of rule.decls) {
      const px = literalHeightPx(d);
      if (px === null) continue;
      for (const cls of classes) map.set(cls, { px, line: d.line, selector: rule.selector });
    }
  }
  return map;
}

/** 某个 class 的全部声明（同 class 多条规则合并，保持源码顺序）。 */
function classDecls(css, cls) {
  const out = [];
  for (const rule of flattenRules(cssRules(css))) {
    if (!selectorClasses(rule.selector).includes(cls)) continue;
    out.push(...rule.decls);
  }
  return out;
}

/**
 * 模板里的 class 名（静态 + 动态，口径同 uvueWhiteSpaceContract.classCarriers）：
 * 静态 class="a b"、:class 对象键（带/不带引号）、三元分支字面量；比较值不算。
 */
function nodeClasses(attrs) {
  const out = new Set();
  for (const m of attrs.matchAll(/(?:^|\s)class\s*=\s*"([^"]*)"/g)) {
    m[1].split(/\s+/).filter(Boolean).forEach((c) => out.add(c));
  }
  for (const m of attrs.matchAll(/(?:^|\s)class\s*=\s*'([^']*)'/g)) {
    m[1].split(/\s+/).filter(Boolean).forEach((c) => out.add(c));
  }
  for (const m of attrs.matchAll(/:class\s*=\s*"([^"]*)"/g)) {
    const expr = m[1];
    for (const q of expr.matchAll(/'([^'\n]*)'/g)) {
      const raw = q[1];
      if (!raw) continue;
      const after = expr.slice(q.index + q[0].length);
      const before = expr.slice(0, q.index).trimEnd();
      if (after.trimStart().startsWith(':')) { out.add(raw); continue; }
      if (/(==|!=|===|!==)\s*$/.test(before)) continue;
      out.add(raw);
    }
    for (const k of expr.matchAll(/(?:^|[{,\s])([A-Za-z_][\w-]*)\s*:/g)) out.add(k[1]);
  }
  return out;
}

/** 模板里 class / :class 属性出现过的所有候选类名（防「空登记」用；不扫散文）。 */
function templateClassTokens(tpl) {
  const out = new Set();
  for (const m of tpl.matchAll(/(?<!:)class\s*=\s*"([^"]*)"/g)) {
    for (const token of m[1].split(/[^\w-]+/)) if (token) out.add(token);
  }
  for (const m of tpl.matchAll(/(?<!:)class\s*=\s*'([^']*)'/g)) {
    for (const token of m[1].split(/[^\w-]+/)) if (token) out.add(token);
  }
  for (const m of tpl.matchAll(/:class\s*=\s*"([^"]*)"/g)) {
    for (const token of m[1].split(/[^\w-]+/)) if (token) out.add(token);
  }
  for (const m of tpl.matchAll(/:class\s*=\s*'([^']*)'/g)) {
    for (const token of m[1].split(/[^\w-]+/)) if (token) out.add(token);
  }
  return out;
}

const TEXT_CARRIER_TAGS = new Set(['text', 'button']);
const VALUE_CARRIER_TAGS = new Set(['input', 'textarea', 'editor', 'picker']);

/**
 * 纯函数：模板文本 → 元素树。开/闭标签用同一正则；<image /> 这类自闭合按 />
 * 或「全文没有对应闭标签」判定（uvue 模板里 image/input 常省略斜杠）。
 */
function parseTemplate(tpl) {
  const closingTags = new Set();
  for (const m of tpl.matchAll(/<\/([A-Za-z][\w-]*)>/g)) closingTags.add(m[1].toLowerCase());
  const re = /<(\/?)([A-Za-z][\w-]*)((?:"[^"]*"|'[^']*'|[^>"'])*)>/g;
  const root = { tag: '#root', attrs: '', classes: new Set(), children: [], start: 0, end: 0, innerEnd: tpl.length, parent: null };
  const stack = [root];
  let m;
  while ((m = re.exec(tpl)) !== null) {
    const closing = m[1] === '/';
    const tag = m[2].toLowerCase();
    const attrs = m[3];
    if (closing) {
      for (let i = stack.length - 1; i > 0; i--) {
        if (stack[i].tag === tag) {
          stack[i].innerEnd = m.index;
          while (stack.length > i) stack.pop();
          break;
        }
      }
      continue;
    }
    const selfClosing = /\/\s*$/.test(attrs) || !closingTags.has(tag);
    const node = {
      tag,
      attrs,
      classes: nodeClasses(attrs),
      children: [],
      start: m.index,
      end: m.index + m[0].length,
      innerEnd: m.index + m[0].length,
      parent: stack[stack.length - 1],
    };
    stack[stack.length - 1].children.push(node);
    if (!selfClosing) stack.push(node);
  }
  return root;
}

/** 节点自身是不是文字载体（<text> / <button> 要求非空文本；后四者只要实例）。 */
function isOwnCarrier(node, tpl) {
  if (VALUE_CARRIER_TAGS.has(node.tag)) return true;
  if (!TEXT_CARRIER_TAGS.has(node.tag)) return false;
  const inner = stripHtmlComments(tpl.slice(node.end, Math.max(node.end, node.innerEnd)))
    .replace(/<[^>]*>/g, ' ')
    .trim();
  return inner.length > 0;
}

function subtreeHasCarrier(node, tpl) {
  if (isOwnCarrier(node, tpl)) return true;
  return node.children.some((c) => subtreeHasCarrier(c, tpl));
}

/** 子树里的文字载体（E2 校验用）：[{ tag, classes }]。 */
function collectCarriers(node, tpl, out = []) {
  if (isOwnCarrier(node, tpl)) out.push({ tag: node.tag, classes: [...node.classes] });
  for (const c of node.children) collectCarriers(c, tpl, out);
  return out;
}

/** 深度优先遍历元素树（不含 #root）。 */
function walkNodes(root, visit) {
  const walk = (node) => {
    if (node.tag !== '#root') visit(node);
    for (const c of node.children) walk(c);
  };
  walk(root);
}

module.exports = {
  ROOT,
  SKIP_DIRS,
  TEXT_CARRIER_TAGS,
  VALUE_CARRIER_TAGS,
  collectUvue,
  listUvue,
  readSource,
  lineAt,
  styleTextOf,
  templateOf,
  stripCssComments,
  stripHtmlComments,
  cssRules,
  flattenRules,
  selectorClasses,
  literalHeightPx,
  literalHeightMap,
  classDecls,
  nodeClasses,
  templateClassTokens,
  parseTemplate,
  isOwnCarrier,
  subtreeHasCarrier,
  collectCarriers,
  walkNodes,
};
