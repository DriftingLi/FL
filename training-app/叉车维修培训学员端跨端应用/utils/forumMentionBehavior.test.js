/**
 * 「@ 提及」判据 · **行为级**测试（#2973）
 *
 * 为什么跑函数而不是断言 `.uvue` 里出现过什么：判据是「正文里到底 @ 了谁」，只有把正文真喂进去
 * 看产出才算数（接线守护见 forumContract，不构成 ③ 证据）。
 *
 * 缝：`utils/utsHarness.js` 的 `loadUts` 真执行 `utils/forumMention.uts`（先例 forumReplyQuoteBehavior）。
 */
const path = require('path');
const { loadUts } = require('./utsHarness');

const MENTION_UTS = path.join(__dirname, 'forumMention.uts');

const mention = () => loadUts(MENTION_UTS, {});

const people = (...pairs) => pairs.map(([userId, name]) => ({ userId, name }));

describe('@ 提及：正文判据必须带右边界', () => {
  it('@张三丰 不算 @ 过张三（前缀歧义）', () => {
    const { textContainsMention, collectMentionIds } = mention();
    const text = '@张三丰 你看下这个问题';
    expect(textContainsMention(text, '张三')).toBe(false);
    expect(collectMentionIds(text, people([1, '张三'], [2, '张三丰']))).toEqual([2]);
  });

  it('行尾、空格、中英文标点都算说完', () => {
    const { textContainsMention } = mention();
    expect(textContainsMention('@张三', '张三')).toBe(true);
    expect(textContainsMention('@张三 你好', '张三')).toBe(true);
    expect(textContainsMention('@张三，你好', '张三')).toBe(true);
    expect(textContainsMention('@张三。', '张三')).toBe(true);
    expect(textContainsMention('谢谢 @张三！', '张三')).toBe(true);
  });

  it('紧贴字母数字不算说完（@张三2 不是 @ 张三）', () => {
    const { textContainsMention } = mention();
    expect(textContainsMention('@张三2 你好', '张三')).toBe(false);
  });

  it('同一人前一处是前缀、后一处真的 @ 了 ⇒ 算命中（逐次前移）', () => {
    const { textContainsMention } = mention();
    expect(textContainsMention('@张三丰 与 @张三 都看下', '张三')).toBe(true);
  });

  it('正文里没写 / 名字为空 ⇒ 不命中', () => {
    const { textContainsMention, collectMentionIds } = mention();
    expect(textContainsMention('随便说说', '张三')).toBe(false);
    expect(textContainsMention('@ 前面没名字', '')).toBe(false);
    expect(collectMentionIds('', people([1, '张三']))).toEqual([]);
  });

  it('多个人按候选顺序出 id（后端据此落 forum_mentions）', () => {
    const { collectMentionIds } = mention();
    const list = people([7, '张三'], [9, '张三丰'], [11, '李四']);
    expect(collectMentionIds('@李四 和 @张三丰 看一下', list)).toEqual([9, 11]);
  });
});

describe('@ 提及：候选集', () => {
  it('去掉自己、匿名（空名）与非法 id', () => {
    const { buildMentionCandidates } = mention();
    const out = buildMentionCandidates(
      people([1, '楼主'], [2, '我'], [0, '无主'], [3, '']),
      2
    );
    expect(out.map((c) => c.name)).toEqual(['楼主']);
  });

  it('按 userId 去重，但同名不同人保留（名字只保证唯一、不保证不重名）', () => {
    const { buildMentionCandidates } = mention();
    const out = buildMentionCandidates(people([1, '张三'], [1, '张三'], [5, '张三']), 0);
    expect(out.map((c) => c.userId)).toEqual([1, 5]);
  });

  it('currentUserId 未知（0）时不排除任何人', () => {
    const { buildMentionCandidates } = mention();
    const out = buildMentionCandidates(people([1, '楼主'], [2, '我']), 0);
    expect(out.length).toBe(2);
  });
});

/**
 * #3075：注销账号的论坛内容整体改挂「已注销用户」占位账号（后端 auth.DeleteAccount 把
 * forum_topics / forum_replies 的 user_id 改写成该占位用户，其 username 就是这个字面量）。
 * 放进候选只会让学员 @ 一个收不到通知的账号，故按**界面显示名精确相等**剔除。
 */
describe('@ 提及：已注销占位账号不进候选（#3075）', () => {
  const GONE = '已注销用户';

  it('显示名精确等于「已注销用户」的候选被剔除', () => {
    const { buildMentionCandidates } = mention();
    const out = buildMentionCandidates(people([1, '楼主'], [9, GONE]), 0);
    expect(out.map((c) => c.userId)).toEqual([1]);
  });

  it('名字里带「已注销用户」字样的真人仍在候选里（不按包含 / 前缀匹配）', () => {
    const { buildMentionCandidates } = mention();
    const out = buildMentionCandidates(
      people([1, GONE + '反馈员'], [2, '请找' + GONE], [3, GONE + '张三'], [9, GONE]),
      0
    );
    expect(out.map((c) => c.userId)).toEqual([1, 2, 3]);
  });

  it('剔除后其余候选顺序不变（楼主在前、回复按页序）', () => {
    const { buildMentionCandidates } = mention();
    const out = buildMentionCandidates(
      people([7, '楼主'], [8, GONE], [11, '回复甲'], [12, GONE], [13, '回复乙']),
      0
    );
    expect(out.map((c) => c.name)).toEqual(['楼主', '回复甲', '回复乙']);
  });

  it('手工输入的 @已注销用户 不产生 mentioned_user_ids（与提交侧同一份判据）', () => {
    const { buildMentionCandidates, collectMentionIds } = mention();
    const candidates = buildMentionCandidates(people([1, '张三'], [9, GONE]), 0);
    expect(collectMentionIds('@已注销用户 帮看下，@张三 也看下', candidates)).toEqual([1]);
    // 判据在收集侧也生效：即使有人把占位账号原样塞进候选，正文里的 @ 也不该落成 id
    expect(collectMentionIds('@已注销用户 帮看下', people([9, GONE]))).toEqual([]);
  });
});

describe('@ 提及：弱端追加', () => {
  it('空正文只写 @昵称', () => {
    const { appendMention } = mention();
    expect(appendMention('', '张三')).toBe('@张三 ');
  });

  it('已有正文时追加到末尾、不覆盖（票面裁定的那条既有缺陷）', () => {
    const { appendMention } = mention();
    expect(appendMention('先说一句', '张三')).toBe('先说一句 @张三 ');
  });

  it('已以空白结尾时不补双空格', () => {
    const { appendMention } = mention();
    expect(appendMention('先说一句 ', '张三')).toBe('先说一句 @张三 ');
    expect(appendMention('第一行\n', '张三')).toBe('第一行\n@张三 ');
  });

  it('连续追加两个人 ⇒ 两人都能被收集到', () => {
    const { appendMention, collectMentionIds } = mention();
    const list = people([1, '张三'], [2, '李四']);
    let text = appendMention('', '张三');
    text = appendMention(text, '李四');
    expect(text).toBe('@张三 @李四 ');
    expect(collectMentionIds(text, list)).toEqual([1, 2]);
  });
});

describe('@ 提及：渲染侧匹配（#3049）', () => {
  const records = (...rows) => rows.map(([userId, name, mentionedName]) => ({ userId, name, mentionedName }));

  it('快照命中：改名后正文里的旧名仍指向同一 user_id，展示当前名', () => {
    const { applyMentionsToText } = mention();
    const out = applyMentionsToText('@旧名 你看下', records([3, '新名', '旧名']));
    expect(out).toEqual([
      { text: '@新名', userId: 3 },
      { text: ' 你看下', userId: 0 },
    ]);
  });

  it('存量行快照为空 ⇒ 退化为按当前昵称匹配', () => {
    const { applyMentionsToText } = mention();
    const out = applyMentionsToText('@张三 看下', records([3, '张三', '']));
    expect(out[0]).toEqual({ text: '@张三', userId: 3 });
  });

  it('右边界同发送侧：@张三丰 不切给张三，且同起点取最长匹配', () => {
    const { applyMentionsToText } = mention();
    const out = applyMentionsToText('@张三丰 看下', records([1, '张三', ''], [2, '张三丰', '']));
    expect(out).toEqual([{ text: '@张三丰', userId: 2 }, { text: ' 看下', userId: 0 }]);
  });

  it('没有匹配到任何人的 @ 原样留在普通段，不吞字', () => {
    const { applyMentionsToText } = mention();
    const out = applyMentionsToText('邮箱 a@b.com 和 @无此人', records([1, '张三', '']));
    expect(out).toEqual([{ text: '邮箱 a@b.com 和 @无此人', userId: 0 }]);
  });

  it('多个提及与普通文字交替，顺序与原文一致', () => {
    const { applyMentionsToText } = mention();
    const out = applyMentionsToText('@A 和 @B 都看', records([1, 'A', ''], [2, 'B', '']));
    expect(out).toEqual([
      { text: '@A', userId: 1 },
      { text: ' 和 ', userId: 0 },
      { text: '@B', userId: 2 },
      { text: ' 都看', userId: 0 },
    ]);
  });

  it('Markdown run：代码与已有链接不切，普通文字切出 mention:// 伪 URL', () => {
    const { applyMentionsToRuns } = mention();
    const code = { text: '@A 不是提及', bold: false, italic: false, strike: false, code: true, link: '' };
    expect(applyMentionsToRuns(code, records([1, 'A', '']))).toEqual([code]);
    const link = { text: '@A', bold: false, italic: false, strike: false, code: false, link: 'https://x.test' };
    expect(applyMentionsToRuns(link, records([1, 'A', '']))).toEqual([link]);
    const plain = { text: '你好 @A 看下', bold: true, italic: false, strike: false, code: false, link: '' };
    const out = applyMentionsToRuns(plain, records([1, 'A', '']));
    expect(out).toEqual([
      { text: '你好 ', bold: true, italic: false, strike: false, code: false, link: '' },
      { text: '@A', bold: true, italic: false, strike: false, code: false, link: 'mention://1' },
      { text: ' 看下', bold: true, italic: false, strike: false, code: false, link: '' },
    ]);
  });
});

