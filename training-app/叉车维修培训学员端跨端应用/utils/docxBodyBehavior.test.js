/**
 * docx 正文块 → 渲染行 行为锁（#2977 · 行为腿）
 *
 * 守的那条：后端把 Word 解析成**块**（`docx_blocks.blocks`）随详情下发，移动端必须能把它
 * 变成手机可渲染的**行**——标题层级还在、段落顺序不变、粗体/斜体/链接位不丢、坏块不炸。
 *
 * 为什么是行为守护：钉的是「输入块 JSON → 输出渲染行」的**外部行为**（判据不看实现内部），
 * 且真执行 `utils/docxBody.uts`（不吃源码文本）。
 *
 * 形状纪律（#905 血账）：渲染行没有 `runs` 数组字段，而是 texts / styles / hrefs 三条**等长**
 * 原始类型数组 —— 本套件同时把「等长」钉成断言：任何一天有人把它改回嵌套自定义类型数组，
 * 这里先红，而不是等 kotlinc 报 60 条 unresolved reference。
 */
const path = require('path');
const { loadUts } = require('./utsHarness');

const DOCX_BODY = path.join(__dirname, 'docxBody.uts');
const MARKDOWN_INLINE = path.join(__dirname, 'markdownInline.uts');

/** 协议闸复用真实现（单点：`utils/markdownInline.inlineLinkSafe`），不在这里重写第二份 */
const inline = loadUts(MARKDOWN_INLINE, {});
const docxBody = () => loadUts(DOCX_BODY, { inlineLinkSafe: inline.inlineLinkSafe });

/** 一个块的最小形状（后端 docx_blocks.py 的契约） */
const block = (over = {}) => Object.assign({ type: 'paragraph', runs: [] }, over);
const run = (text, over = {}) => Object.assign({ text }, over);

describe('docx 正文块 → 渲染行（#2977）', () => {
  it('A 块顺序原样保留；标题带层级，段落 level 为 0', () => {
    const b = docxBody();
    const rows = b.docxBodyRows([
      block({ type: 'heading', level: 2, runs: [run('操作规程')] }),
      block({ runs: [run('第一条：开机前检查液压油位。')] }),
      block({ type: 'heading', level: 4, runs: [run('附录')] }),
    ]);
    expect(rows.length).toBe(3);
    expect(rows[0].kind).toBe('heading');
    expect(rows[0].level).toBe(2);
    expect(rows[0].texts).toEqual(['操作规程']);
    expect(rows[1].kind).toBe('paragraph');
    expect(rows[1].level).toBe(0);
    expect(rows[1].texts).toEqual(['第一条：开机前检查液压油位。']);
    expect(rows[2].level).toBe(4);
  });

  it('B 一个块的多个 run 压平成等长三数组（texts / styles / hrefs）', () => {
    const b = docxBody();
    const rows = b.docxBodyRows([
      block({ runs: [run('普通'), run('粗体', { bold: true }), run('斜体', { italic: true }), run('粗斜', { bold: true, italic: true })] }),
    ]);
    expect(rows[0].texts).toEqual(['普通', '粗体', '斜体', '粗斜']);
    // 令牌顺序固定：b → i
    expect(rows[0].styles).toEqual(['', 'b', 'i', 'bi']);
    expect(rows[0].hrefs).toEqual(['', '', '', '']);
    expect(rows[0].styles.length).toBe(rows[0].texts.length);
    expect(rows[0].hrefs.length).toBe(rows[0].texts.length);
  });

  it('C 链接过协议闸：http(s) 保留，javascript: / # / 相对路径 / mailto 一律清空', () => {
    const b = docxBody();
    const rows = b.docxBodyRows([
      block({ runs: [
        run('官网', { href: 'https://example.test/a' }),
        run('http 站', { href: 'http://example.test/b' }),
        run('坏协议', { href: 'javascript:alert(1)' }),
        run('锚点', { href: '#section' }),
        run('相对', { href: '/docs/a.docx' }),
        run('邮件', { href: 'mailto:a@example.test' }),
      ] }),
    ]);
    expect(rows[0].hrefs).toEqual(['https://example.test/a', 'http://example.test/b', '', '', '', '']);
  });

  it('D 未支持的块类型与空块被丢弃，不产生空行', () => {
    const b = docxBody();
    const rows = b.docxBodyRows([
      block({ runs: [run('保留段落')] }),
      block({ type: 'list', ordered: false, items: [] }),
      block({ type: 'image', src: 'https://cdn.example.test/a.png', alt: '图' }),
      block({ type: 'table', columns: 1, rows: [] }),
      block({ type: 'video', runs: [run('未知类型')] }),
      block({ runs: [] }),
      block({ runs: [run('')] }),
      block({ type: 'heading', level: 1, runs: [run('保留标题')] }),
    ]);
    expect(rows.map((r) => r.texts.join(''))).toEqual(['保留段落', '保留标题']);
  });

  it('E 坏输入不炸：缺 runs / runs 非数组里的坏项 / level 非数字', () => {
    const b = docxBody();
    const rows = b.docxBodyRows([
      block({ runs: undefined }),
      block({ type: 'heading', level: 'x', runs: [run('坏层级')] }),
      block({ type: 'heading', level: null, runs: [run('空层级')] }),
      block({ runs: [run('末尾')] }),
    ]);
    expect(rows.length).toBe(3);
    // 非数字 / 缺省都落到 1（h1 档），渲染层四档折法兜住更深的层级
    expect(rows[0].level).toBe(1);
    expect(rows[1].level).toBe(1);
    expect(rows[2].texts).toEqual(['末尾']);
  });

  it('F 空数组 / null 块数组 → 空行数组（页面不再发请求、也不渲染空壳）', () => {
    const b = docxBody();
    expect(b.docxBodyRows([])).toEqual([]);
  });

  it('G 常量与判定件口径一致（页面按 kind 判标题分支）', () => {
    const b = docxBody();
    expect(typeof b.DOCX_BLOCK_HEADING).toBe('string');
    expect(b.DOCX_BLOCK_HEADING).toBe('heading');
    expect(b.DOCX_BLOCK_PARAGRAPH).toBe('paragraph');
  });
});
