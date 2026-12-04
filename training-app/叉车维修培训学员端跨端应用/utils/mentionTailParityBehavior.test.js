/**
 * @ 提及尾部口径 · **对拍**行为测试（#3090）
 *
 * 两份入口（文本档 `utils/forumMention.pickMentionIntoText` / 编辑器档
 * `utils/forumDeltaMarkdown.reconcileMentionQuery`）自 #3077 起各带一份同口径判据；
 * #3090 把它们合并到 `utils/mentionTail.uts` 单点。本套件钉的是合并的**目的本身**：
 * 同一组输入喂两份入口，结论必须相同 —— 不是「各自还对」，是「两侧一致」。
 *
 * 结论的归一化（两侧载体不同，先折到同一语义再比）：
 *   - 文本档：返回原串 ⇒ 'keep'（已提及 / 不动）；否则 ⇒ 'write:' + 产物。
 *   - 编辑器档：返回 null ⇒ 'keep'；否则 ⇒ 'write:' + deltaPlainText(产物) 剥尾部换行
 *     （编辑器文档恒以换行收尾，那不是口径的一部分）。
 *
 * 「查询词含分隔符」类按 #3090 裁定 2 断言：以 forumMention 侧语义为准（脏查询词经
 * trimMentionQuery 归一化当空串）。合并前该类两侧结论相反（票面调查评论有实例），
 * 本组用例在旧实现上必红 —— 这正是本票要收敛的那处边缘分歧。
 *
 * 缝：`utils/utsHarness.js` 的 `loadUts` 真执行两侧真源（经 forumChainHarness 注入
 * mentionTail leaf，不手抄镜像）。
 */
const { forumMentionModule, forumDeltaMarkdownModule } = require('./forumChainHarness');

const delta = (ops) => JSON.stringify({ ops });

/** 文本档入口 → 归一化结论 */
function textVerdict(m, text, query, name) {
    const out = m.pickMentionIntoText(text, query, name);
    return out === text ? 'keep' : 'write:' + out;
}

/** 编辑器档入口 → 归一化结论（正文 = 文本 + 编辑器恒有的尾部换行） */
function deltaVerdict(d, text, query, name) {
    const out = d.reconcileMentionQuery(delta([{ insert: text + '\n' }]), query, name);
    if (out === null) return 'keep';
    return 'write:' + d.deltaPlainText(out).replace(/\n$/, '');
}

/**
 * 对拍输入清单（票面 AC）：@张三 未点选 / @张三␣ 已选 / 裸 @ / 查询词含分隔符 / 空正文，
 * 外加前缀歧义、多人正文、尾部空白等边缘。每行 [正文, 查询词, 点选昵称]。
 */
const CASES = [
    ['', '', '张三'],                       // 空正文（底部入口首用路径）
    ['@张三', '张三', '张三'],              // 正在输入、未点选 ⇒ 仍可插入
    ['@张三 ', '', '张三'],                 // 已选（带尾空格）⇒ 不动
    ['@张三 你看下', '', '张三'],           // 已选且后文有字 ⇒ 不动
    ['你好 @', '', '张三'],                 // 裸 @ ⇒ 那个 @ 被替换
    ['你好 @张', '张', '张三'],             // 尾部活跃查询词 ⇒ 吃掉查询词
    ['先说一句', '', '张三'],               // 无活跃 @ ⇒ 追加
    ['先说一句 ', '', '张三'],              // 已以空格结尾 ⇒ 不补双空格
    ['@张三丰 你看下', '', '张三'],         // 前缀歧义 ⇒ 张三未被 @ 过，可追加
    ['@张三，', '张三，', '张三'],          // 脏查询词（含分隔符）⇒ 裁定 2：归一化当空串，已提及 ⇒ 不动
    ['你好 @张三，', '张三，', '张三'],     // 同上，正文中段有前文
    ['@张三，你好', '张三', '李四'],        // 已 @ 张三、点李四 ⇒ 追加李四
    ['@张三 ', '张三', '张三'],             // 查询词非空但正文已完整 @ 过 ⇒ 不动
    ['正文 @李四 ', '李四', '张三'],        // 已 @ 别人、点张三 ⇒ 追加
    ['@张三\t', '', '张三'],                // 尾部 tab（forumMention 剥全部空白）⇒ 已提及 ⇒ 不动
];

describe('@ 提及尾部口径对拍：同一输入喂两份入口结论相同（#3090）', () => {
    it.each(CASES)('正文=%j 查询词=%j 点选=%j ⇒ 两侧一致', (text, query, name) => {
        const m = forumMentionModule();
        const d = forumDeltaMarkdownModule();
        expect(deltaVerdict(d, text, query, name)).toBe(textVerdict(m, text, query, name));
    });

    it('对拍清单非空且覆盖票面五类（防空集合假绿）', () => {
        expect(CASES.length).toBeGreaterThanOrEqual(10);
        // 五类各有至少一行：未点选 / 已选 / 裸 @ / 脏查询词 / 空正文
        expect(CASES.some(([t, q]) => t === '@张三' && q === '张三')).toBe(true);
        expect(CASES.some(([t]) => t === '@张三 ')).toBe(true);
        expect(CASES.some(([t]) => t.endsWith('@'))).toBe(true);
        expect(CASES.some(([, q]) => q.includes('，'))).toBe(true);
        expect(CASES.some(([t]) => t === '')).toBe(true);
    });
});

describe('对拍的成对取证：把 leaf 的分隔符表改坏 ⇒ 两侧一起红（证明单点真的承重）', () => {
    it('分隔符表删掉中文逗号 ⇒ 「@张三，你好」不再算已提及，两侧同错（同源才同错）', () => {
        const fs = require('fs');
        const os = require('os');
        const path = require('path');
        const { loadUts, readText } = require('./utsHarness');
        const { TAIL_UTS, MENTION_UTS, DELTA_UTS } = require('./forumChainHarness');
        const anchor = '，,。.、！!？?；;：:）)】」』';
        const src = readText(TAIL_UTS);
        expect(src.includes(anchor)).toBe(true); // 锚点失效即红：变异必须真进去
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mention-tail-bad-'));
        const file = path.join(dir, 'mentionTail.uts');
        fs.writeFileSync(file, src.split(anchor).join(',。.、！!？?；;：:）)】」』'));
        const badTail = loadUts(file, {});
        // forumMention 的注入面经夹具单点映射取（坏 leaf 同样适用）；delta 侧白名单直注 leaf 导出
        const { mentionTailBindingsForMention } = require('./forumChainHarness');
        const m = loadUts(MENTION_UTS, mentionTailBindingsForMention(badTail));
        const d = loadUts(DELTA_UTS, { ...badTail });
        // 坏 leaf：中文逗号不再是分隔符 ⇒ 「@张三，你好」判成未提及 ⇒ 两侧都动手写第二遍
        const text = '@张三，你好';
        expect(m.pickMentionIntoText(text, '', '张三')).not.toBe(text);
        expect(d.reconcileMentionQuery(delta([{ insert: text + '\n' }]), '', '张三')).not.toBeNull();
        // 正 leaf（对照）：两侧都判已提及、不动
        const gm = forumMentionModule();
        const gd = forumDeltaMarkdownModule();
        expect(gm.pickMentionIntoText(text, '', '张三')).toBe(text);
        expect(gd.reconcileMentionQuery(delta([{ insert: text + '\n' }]), '', '张三')).toBeNull();
    });
});
