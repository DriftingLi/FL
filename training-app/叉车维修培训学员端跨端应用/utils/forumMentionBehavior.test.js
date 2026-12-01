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
