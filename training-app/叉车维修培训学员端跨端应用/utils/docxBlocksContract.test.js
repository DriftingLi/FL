/**
 * docx 正文块渲染件契约（#2977 · 接线腿）
 *
 * 钉两件事，都是「文本读得到、真跑不到」的那类判据（先例 `markdownTypographyContract`）：
 *  1. **刻度不另立**：渲染件必须复用 `markdownTiers`，字号 / 间距一律取 `$md-*` 变量 ——
 *     否则 Word 正文会悄悄长出第二套字号表（「改一次四面同时生效」就不是物理事实）；
 *  2. **形状不回流**：props 是压平后的渲染行（`DocxBodyRow[]`），不是后端 `DocxBlock[]`；
 *     行内样式位走 `texts / styles / hrefs` 三数组下标，不许把 runs 塞进 prop（#905 血账）。
 *
 * 组 ③ 是模块登记面：新增目录不登记会被 `modulesDeclarationContract` 判红，
 * 这里顺手钉住 featured 域的归属，避免将来有人把它挪走却没改登记表。
 */
const path = require('path');
const fs = require('fs');
const { readText } = require('./utsHarness');

const ROOT = path.join(__dirname, '..');
const COMPONENT = readText(path.join(ROOT, 'components', 'docx', 'docx-blocks.uvue'));
const ROW_MODULE = readText(path.join(ROOT, 'utils', 'docxBody.uts'));
const PAGE = readText(path.join(ROOT, 'pages', 'featured', 'featured-detail.uvue'));
const MODULES = readText(path.join(ROOT, 'utils', 'modules.js'));

/** 抹注释：本件的注释里就写着 `$md-*` 与 `DocxBlock[]`，不抹会把解释文字当判据 */
const stripComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/[^\n]*/g, '$1');
const CODE = stripComments(COMPONENT);

describe('docx 正文块渲染件（#2977）', () => {
  it('A 组件在 components/docx/docx-blocks.uvue 且 props 是压平的渲染行', () => {
    expect(fs.existsSync(path.join(ROOT, 'components', 'docx', 'docx-blocks.uvue'))).toBe(true);
    expect(CODE).toContain("import type { DocxBodyRow } from '../../utils/docxBody'");
    expect(CODE).toContain('rows? : DocxBodyRow[]');
    // 渲染行没有 runs 字段 —— 三数组是 #905 血账的解法，不许回流成嵌套自定义类型数组
    expect(ROW_MODULE).toContain('texts : string[]');
    expect(ROW_MODULE).toContain('styles : string[]');
    expect(ROW_MODULE).toContain('hrefs : string[]');
  });

  it('B 刻度复用 markdownTiers，字号 / 间距不写字面量', () => {
    expect(CODE).toContain("from '../../utils/markdownTypography'");
    expect(CODE).toContain('markdownTiers(blocks)');
    // 字号：只许 $md-size-* / $md-line-*（模板也不许写 rpx 字号）
    const sizes = COMPONENT.match(/font-size\s*:\s*([^;]+);/g) || [];
    expect(sizes.length).toBeGreaterThan(0);
    for (const decl of sizes) expect(decl).toMatch(/\$md-size-/);
    // 间距：四态间距同样只取 $md-space-*
    const spaces = COMPONENT.match(/margin-top\s*:\s*([^;]+);/g) || [];
    for (const decl of spaces) expect(decl).toMatch(/\$md-space-/);
    // 红线：只认 .class、必须 lang="scss"、禁 gap / calc / var() / transition
    expect(COMPONENT).toContain('<style lang="scss">');
    expect(CODE).not.toMatch(/(^|[\s>])gap\s*:/);
    expect(CODE).not.toContain('calc(');
    expect(CODE).not.toContain('var(--');
    expect(CODE).not.toContain('transition');
  });

  it('C 行内样式位与链接走三数组下标，点可点 run 才 emit', () => {
    // 逐 run 出字（子 <text> 不继承父样式，ADR-0025 C1）
    expect(CODE).toContain('v-for="(t, ri) in row.texts"');
    expect(CODE).toContain('row.styles[ri]');
    expect(CODE).toContain('row.hrefs[ri]');
    expect(CODE).toContain("emit('linkClick'");
    // 标题 / 段落两分支都在（#2977 的渲染范围）
    expect(CODE).toContain("row.kind == 'heading'");
    expect(CODE).toContain("defineEmits(['linkClick'])");
  });

  it('D 页面接线 + 模块登记（新目录不登记会被 modulesDeclarationContract 判红）', () => {
    expect(PAGE).toContain("from '../../components/docx/docx-blocks.uvue'");
    expect(PAGE).toContain("from '../../utils/docxBody'");
    // 登记表：featured 域拥有 components/docx（照 cert-selector 先例）
    expect(MODULES).toContain("extraDirs: ['components/docx']");
    expect(MODULES).toContain("'components/docx/docx-blocks.uvue'");
    expect(MODULES).toContain("extractDirs: ['components/docx']");
  });

  it('E 归一件的块类型常量与后端契约同名（heading / paragraph）', () => {
    expect(ROW_MODULE).toContain("DOCX_BLOCK_HEADING : string = 'heading'");
    expect(ROW_MODULE).toContain("DOCX_BLOCK_PARAGRAPH : string = 'paragraph'");
    expect(ROW_MODULE).toContain("from './markdownInline'");
  });
});
