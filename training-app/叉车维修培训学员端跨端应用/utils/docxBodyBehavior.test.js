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
const FORMAT = path.join(__dirname, 'format.uts');

/** 列表项 / 图片 / 表格块的契约常量（#2979 与后端 docx_blocks.py 同名） */
const KIND_LIST = 'list';
const KIND_IMAGE = 'image';
const KIND_TABLE = 'table';

/** 协议闸复用真实现（单点：`utils/markdownInline.inlineLinkSafe`），不在这里重写第二份 */
const inline = loadUts(MARKDOWN_INLINE, {});
/** resolveFileUrl 复用真实现（`utils/format`），钉「相对 docx 图地址补静态域名」这条口径 */
const format = loadUts(FORMAT, { API_BASE_URL: 'https://api.example.test/api' });
const docxBody = () => loadUts(DOCX_BODY, {
  inlineLinkSafe: inline.inlineLinkSafe,
  resolveFileUrl: format.resolveFileUrl,
});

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
      block({ type: 'video', runs: [run('未知类型')] }),
      block({ runs: [] }),
      block({ runs: [run('')] }),
      block({ type: KIND_LIST, ordered: false, items: [] }),
      block({ type: KIND_IMAGE, src: '', alt: '' }),
      block({ type: KIND_TABLE, columns: 1, rows: [] }),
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

  it('H 列表：有序用编号、无序用符号，层级缩进，逐项一行且顺序原样', () => {
    const b = docxBody();
    const rows = b.docxBodyRows([
      {
        type: KIND_LIST,
        ordered: false,
        items: [
          { level: 1, ordered: false, runs: [run('一级')] },
          { level: 2, ordered: true, runs: [run('二级')] },
          { level: 1, ordered: false, runs: [run('另一个一级')] },
        ],
      },
    ]);
    expect(rows.length).toBe(3);
    expect(rows.map((r) => r.kind)).toEqual([KIND_LIST, KIND_LIST, KIND_LIST]);
    // marker 令牌：序号 / 符号随 item.ordered 走；level 决定缩进（模板按 level 叠类）
    expect(rows.map((r) => r.marker)).toEqual(['•', '1.', '•']);
    expect(rows.map((r) => r.level)).toEqual([1, 2, 1]);
    expect(rows.map((r) => r.texts.join(''))).toEqual(['一级', '二级', '另一个一级']);
    // 三数组等长纪律照旧成立（#905 血账）
    expect(rows[0].styles.length).toBe(rows[0].texts.length);
    expect(rows[0].hrefs.length).toBe(rows[0].texts.length);
  });

  it('I 图片：src/alt/width/height 落在行字段上，协议闸过滤 src', () => {
    const b = docxBody();
    const rows = b.docxBodyRows([
      {
        type: KIND_IMAGE,
        src: 'https://cdn.example.test/docx-media/abc.png',
        alt: '接管位置',
        width: 307,
        height: 173,
      },
      { type: KIND_IMAGE, src: 'javascript:alert(1)', alt: '坏图', width: 10, height: 10 },
      { type: KIND_IMAGE, src: '/static/uploads/featured/docx-media/rel.png', alt: '相对图', width: 20, height: 20 },
    ]);
    expect(rows.length).toBe(3);
    expect(rows[0].kind).toBe(KIND_IMAGE);
    expect(rows[0].texts).toEqual(['接管位置']); // alt 落在 texts[0]，渲染占位用
    expect(rows[0].src).toBe('https://cdn.example.test/docx-media/abc.png');
    expect(rows[0].width).toBe(307);
    expect(rows[0].height).toBe(173);
    expect(rows[1].src).toBe(''); // 危险协议同样守图片 src
    expect(rows[2].src).toBe('https://api.example.test/static/uploads/featured/docx-media/rel.png'); // 相对路径补静态域名
  });

  it('J 表格：合并单元格展开成不错位的网格，colspan / rowspan 生效', () => {
    const b = docxBody();
    const cell = (text, over = {}) => Object.assign(
      { colspan: 1, rowspan: 1, header: false, blocks: [block({ runs: [run(text)] })] },
      over,
    );
    const rows = b.docxBodyRows([{
      type: KIND_TABLE,
      columns: 4,
      rows: [
        [cell('序号'), cell('工具'), cell('数量'), cell('备注')],
        [cell('1', { rowspan: 2 }), cell('千斤顶'), cell('3'), cell('液压')],
        [cell('合计 3 件', { colspan: 2 })],
      ],
    }]);
    // 表头一行 + 正文两行 = 3 个 table 行；每行 4 个 cell 的扁平串，rowspan 占位补空串
    expect(rows.map((r) => r.kind)).toEqual([KIND_TABLE, KIND_TABLE, KIND_TABLE]);
    expect(rows.length).toBe(3);
    // 第 2 行第 0 格纵向合并跨到第 3 行 ⇒ 第 3 行首格是占位空串，不把后面的「合计」挤错位
    const flat = rows.map((r) => r.texts.join('|'));
    expect(flat[2].startsWith('|')).toBe(true);
    expect(flat[2]).toContain('合计 3 件');
    // colspan / rowspan 落在平行数组上，渲染层据此配 flex 宽度（#905：不嵌套自定义类型数组）
    expect(rows[0].cellTexts.length).toBe(4);
    expect(rows[0].cellSpans.length).toBe(4);
    expect(rows[2].cellPlaceholders[0]).toBe(true); // 纵向合并占位
    expect(rows[2].cellTexts.length).toBe(4);
  });
});
