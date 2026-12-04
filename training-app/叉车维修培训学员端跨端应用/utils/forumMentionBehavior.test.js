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
const { mentionTailModule, mentionTailBindingsForMention } = require('./forumChainHarness');

// 载体真源（H3 要求行为守护引用仓内载体）：utils/forumMention.uts
const MENTION_UTS = path.join(__dirname, 'forumMention.uts');

// #3090 起 forumMention 白名单依赖 mentionTail leaf。这里直接 loadUts 真执行（保住行为腿的
// 执行判据），注入面经夹具的单点映射取（不各抄一份）。
const mention = () => loadUts(MENTION_UTS, mentionTailBindingsForMention(mentionTailModule()));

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

/**
 * #3076：@ 面板由**输入触发**。判据靠「输入前后两份全文 diff」反推插入点 ——
 * 平台没有取光标位置的 API，全文是现有刷新通道本来就有的东西。
 *
 * 断言只看外部行为：给两份正文，回答「面板该不该出、活跃查询词是什么」。
 * 失败侧同样是判据的一部分：粘贴 / 组合输入 / 选区替换必须走失败分支（宁可不弹不要乱弹）。
 */
describe('@ 面板输入触发：全文 diff 反推活跃查询词（#3076）', () => {
  it('打出 @ ⇒ 浮出，查询词为空串', () => {
    const { resolveMentionTrigger, MENTION_TRIGGER_INSERT } = mention();
    const out = resolveMentionTrigger('你好', '你好@');
    expect(out.open).toBe(true);
    expect(out.query).toBe('');
    expect(out.decided).toBe(true);
    expect(out.reason).toBe(MENTION_TRIGGER_INSERT);
  });

  it('继续打出 @张 ⇒ 仍在，活跃查询词是「张」', () => {
    const { resolveMentionTrigger } = mention();
    const out = resolveMentionTrigger('你好@', '你好@张');
    expect(out.open).toBe(true);
    expect(out.query).toBe('张');
  });

  it('删掉查询词 ⇒ 面板消失（@ 本身还在，查询词回到空串仍是活跃的）', () => {
    const { resolveMentionTrigger } = mention();
    // @张 → @：还有活跃 @，面板不该收
    expect(resolveMentionTrigger('你好@张', '你好@').open).toBe(true);
    // @ → 空：@ 也删了，面板该收
    const gone = resolveMentionTrigger('你好@', '你好');
    expect(gone.open).toBe(false);
    expect(gone.decided).toBe(true);
  });

  it('再打一个 @ ⇒ 面板重新浮出（删除后重新触发）', () => {
    const { resolveMentionTrigger } = mention();
    expect(resolveMentionTrigger('你好@张三 ', '你好@张三 @').open).toBe(true);
  });

  it('在正文中间打 @ ⇒ 也能按插入点定位（不只看尾部）', () => {
    const { resolveMentionTrigger, MENTION_TRIGGER_INSERT } = mention();
    // 在「你好世界」的「好」后插入 @：光标前是 @，查询词为空
    const out = resolveMentionTrigger('你好世界', '你好@世界');
    expect(out.open).toBe(true);
    expect(out.query).toBe('');
    expect(out.reason).toBe(MENTION_TRIGGER_INSERT);
  });

  it('@ 前面已有收尾的分隔符 ⇒ 不算活跃（旧的 @ 已完结）', () => {
    const { resolveMentionTrigger } = mention();
    // 「@张三 」后面打普通字：cursor 前最近的是空格，往回走撞到分隔符就停
    const out = resolveMentionTrigger('@张三 ', '@张三 好');
    expect(out.open).toBe(false);
    expect(out.decided).toBe(true);
  });
});

describe('@ 面板输入触发：fail-closed 失败例（#3076）', () => {
  it('粘贴（一次写入多字符，新全文仍留有活跃 @）⇒ 不表态，面板不弹也不被关', () => {
    const { resolveMentionTrigger, MENTION_TRIGGER_MULTI_WRITE } = mention();
    // 尾部挂着一个未闭合的 @李 ⇒ 光标相关的结论不可得，走「不表态」
    const out = resolveMentionTrigger('你好', '你好@张三 这里是粘贴的一大段 @李');
    expect(out.open).toBe(false);
    expect(out.decided).toBe(false);
    expect(out.reason).toBe(MENTION_TRIGGER_MULTI_WRITE);
  });

  it('粘贴（一次写入多字符，新全文已无任何活跃 @）⇒ 与光标无关的确定收口', () => {
    const { resolveMentionTrigger } = mention();
    // 「@张三 」后面跟着分隔符 ⇒ 全文里不存在未闭合的 @ 查询词 ⇒ 无论光标在哪都不可能有活跃查询
    const out = resolveMentionTrigger('你好', '你好@张三 这里是粘贴的一大段');
    expect(out.open).toBe(false);
    expect(out.decided).toBe(true);
  });

  it('组合输入（IME 一次提交整段）⇒ 失败分支', () => {
    const { resolveMentionTrigger } = mention();
    const out = resolveMentionTrigger('你好@', '你好@张三');
    expect(out.open).toBe(false);
    expect(out.decided).toBe(false);
  });

  it('选区替换（删一段再写一段，长度差为 0）⇒ 失败分支', () => {
    const { resolveMentionTrigger } = mention();
    const out = resolveMentionTrigger('你好张三', '你好@李');
    expect(out.open).toBe(false);
    expect(out.decided).toBe(false);
  });

  it('空正文：删到空 / 从空开始打字都不弹（没有活跃查询词）', () => {
    const { resolveMentionTrigger } = mention();
    expect(resolveMentionTrigger('', '').decided).toBe(false);
    expect(resolveMentionTrigger('@', '').open).toBe(false);
    expect(resolveMentionTrigger('', '好').open).toBe(false);
  });

  it('无 @ 的正文：普通打字不弹面板', () => {
    const { resolveMentionTrigger } = mention();
    const out = resolveMentionTrigger('今天天气', '今天天气好');
    expect(out.open).toBe(false);
    expect(out.decided).toBe(true);
  });

  it('前后全文相同（没有实际写入）⇒ 不表态，不把已有的面板收掉', () => {
    const { resolveMentionTrigger, MENTION_TRIGGER_NO_CHANGE } = mention();
    const out = resolveMentionTrigger('同样的一行', '同样的一行');
    expect(out.decided).toBe(false);
    expect(out.open).toBe(false);
    expect(out.reason).toBe(MENTION_TRIGGER_NO_CHANGE);
  });

  it('插入点有歧义（写入字符与邻居同值）⇒ 不猜光标（票面 fail-closed 优先于兜底）', () => {
    const { resolveMentionTrigger, MENTION_TRIGGER_AMBIGUOUS } = mention();
    // 'a@张' → 'aa@张'：新字符与邻居同值，插入点有两个解；尾部那个 @张 完全可能是旧内容，
    // 按尾部读会猜错光标（实测过这条反例），故一律不表态。
    const out = resolveMentionTrigger('a@张', 'aa@张');
    expect(out.open).toBe(false);
    expect(out.decided).toBe(false);
    expect(out.reason).toBe(MENTION_TRIGGER_AMBIGUOUS);
  });
});

describe('@ 面板输入触发：光标前查询词的边界（#3076）', () => {
  it('取光标前最近一个 @ 到光标之间的字', () => {
    const { mentionQueryAt } = mention();
    expect(mentionQueryAt('@张三', 3)).toEqual({ found: true, query: '张三' });
    expect(mentionQueryAt('说一句 @张', 6)).toEqual({ found: true, query: '张' });
  });

  it('中间隔了分隔符 ⇒ 前一个 @ 不再活跃', () => {
    const { mentionQueryAt } = mention();
    expect(mentionQueryAt('@张三 你好', 6)).toEqual({ found: false, query: '' });
    expect(mentionQueryAt('@张三，', 4)).toEqual({ found: false, query: '' });
  });

  it('两个 @ 相邻时取后一个（后一个才是这次要接的）', () => {
    const { mentionQueryAt } = mention();
    expect(mentionQueryAt('@张三 @李', 6)).toEqual({ found: true, query: '李' });
  });

  it('光标越界一律当「没有」（fail-closed）', () => {
    const { mentionQueryAt } = mention();
    expect(mentionQueryAt('@张', -1).found).toBe(false);
    expect(mentionQueryAt('@张', 99).found).toBe(false);
  });
});

/**
 * #3077：活跃查询词 → 候选过滤 + 点选插入（取代 #2973 裁定 2 的「点选后保持列表打开 + 多选置灰」）
 *
 * 断言只看外部行为：给一段活跃查询词与一组候选，回答「面板里还剩谁、该不该提示输入 @」；
 * 给一个昵称与查询词，回答「插入后正文长什么样」。不读任何内部状态位。
 */
describe('@ 候选按查询词过滤（#3077）', () => {
  it('查询词为空（底部按钮打开）⇒ 全量候选原样返回', () => {
    const { filterMentionCandidates } = mention();
    const all = people([1, '张三'], [2, '李四'], [3, '王五']);
    expect(filterMentionCandidates(all, '').map((c) => c.userId)).toEqual([1, 2, 3]);
  });

  it('@张 ⇒ 只剩名字含「张」的人（本地子串匹配，不新增搜索接口）', () => {
    const { filterMentionCandidates } = mention();
    const all = people([1, '张三'], [2, '李四'], [3, '张三十'], [4, '小张']);
    expect(filterMentionCandidates(all, '张').map((c) => c.userId)).toEqual([1, 3, 4]);
  });

  it('继续输入到 @张三 ⇒ 只剩精确匹配项（相似昵称靠继续输入区分）', () => {
    const { filterMentionCandidates } = mention();
    // 子串匹配下「张三十」「张三丰」都含「张三」，光靠子串永远筛不干净；
    // 票面 AC 要求「只剩精确匹配项」⇒ 精确命中优先，查询词是完整名字时其余都是噪音。
    const all = people([1, '张三'], [2, '张三十'], [3, '张三丰']);
    expect(filterMentionCandidates(all, '张三').map((c) => c.userId)).toEqual([1]);
  });

  it('@张三 但没有人的名字正好叫这个 ⇒ 退回子串匹配（不把面板清空）', () => {
    const { filterMentionCandidates } = mention();
    const all = people([2, '张三十'], [3, '张三丰'], [4, '李四']);
    expect(filterMentionCandidates(all, '张三').map((c) => c.userId)).toEqual([2, 3]);
  });

  it('查询词无匹配 ⇒ 空数组（面板按「没有可提及的人」呈现，不回落成全量）', () => {
    const { filterMentionCandidates } = mention();
    expect(filterMentionCandidates(people([1, '张三'], [2, '李四']), '赵六')).toEqual([]);
  });

  it('候选顺序不因过滤而改变（仍是楼主在前、回复按页序）', () => {
    const { filterMentionCandidates } = mention();
    const all = people([1, '张甲'], [2, '李四'], [3, '张乙']);
    expect(filterMentionCandidates(all, '张').map((c) => c.name)).toEqual(['张甲', '张乙']);
  });

  it('查询词含分隔符 / 纯空白 ⇒ 当空查询词处理（分隔符不是名字的一部分）', () => {
    const { filterMentionCandidates } = mention();
    const all = people([1, '张三'], [2, '李四']);
    // 用户可能刚打出「@张 」—— 空格是收尾符，不该参与匹配
    expect(filterMentionCandidates(all, ' ').map((c) => c.userId)).toEqual([1, 2]);
    expect(filterMentionCandidates(all, '\t').map((c) => c.userId)).toEqual([1, 2]);
    expect(filterMentionCandidates(all, '\n').map((c) => c.userId)).toEqual([1, 2]);
  });

  it('已 @ 过的人仍留在过滤结果里（置灰由面板负责，不在这里悄悄吞掉）', () => {
    const { filterMentionCandidates, collectMentionIds } = mention();
    const all = people([1, '张三'], [2, '李四']);
    const body = '@张三 '
    expect(collectMentionIds(body, all)).toEqual([1]);
    // 过滤只看查询词：把已选的人从结果里删掉会让「为什么少了一行」变成第二套去重口径
    expect(filterMentionCandidates(all, '张').map((c) => c.userId)).toEqual([1]);
  });
});

describe('@ 面板的「输入 @ 筛选」提示（#3077）', () => {
  it('查询词为空 ⇒ 提示输入 @ 筛选（底部按钮打开的形态）', () => {
    const { mentionFilterHint } = mention();
    expect(mentionFilterHint('')).toBe('输入 @ 筛选');
  });

  it('已有查询词 ⇒ 不提示（作者已经在筛了）', () => {
    const { mentionFilterHint } = mention();
    expect(mentionFilterHint('张')).toBe('');
  });

  it('查询词只是空白 ⇒ 仍按空查询词提示', () => {
    const { mentionFilterHint } = mention();
    expect(mentionFilterHint(' ')).toBe('输入 @ 筛选');
  });
});

/**
 * 点选即插入并关闭（#3077，取代 #2973 裁定 2）：插入带尾空格的 @昵称、把活跃查询词吃掉。
 *
 * 没有光标 API（移动端 ADR-0078），故插入是「在正文尾部替换活跃查询词」，判据落纯函数；
 * 编辑器侧的落点在 utils/forumDeltaMarkdown 的 reconcileMentionQuery（另一条行为测试）。
 */
describe('@ 点选插入：纯文本档的替换口径（#3077）', () => {
  it('空正文 + 空查询词 ⇒ 只写 @昵称 与尾空格', () => {
    const { pickMentionIntoText } = mention();
    expect(pickMentionIntoText('', '', '张三')).toBe('@张三 ');
  });

  it('正文末尾的活跃 @查询词被替换成 @昵称（不留下 @张@张三）', () => {
    const { pickMentionIntoText } = mention();
    expect(pickMentionIntoText('你好 @张', '张', '张三')).toBe('你好 @张三 ');
  });

  it('查询词为空但正文尾部有裸 @ ⇒ 那个 @ 被替换（不留双 @）', () => {
    const { pickMentionIntoText } = mention();
    expect(pickMentionIntoText('你好 @', '', '张三')).toBe('你好 @张三 ');
  });

  it('正文里没有活跃 @（底部按钮打开的面板）⇒ 追加到末尾，不覆盖已写正文', () => {
    const { pickMentionIntoText } = mention();
    expect(pickMentionIntoText('先说一句', '', '张三')).toBe('先说一句 @张三 ');
    // 已以空白结尾时不补双空格（与 appendMention 同口径）
    expect(pickMentionIntoText('先说一句 ', '', '张三')).toBe('先说一句 @张三 ');
  });

  it('插入后接着打字不会被吞进昵称（尾空格生效）', () => {
    const { pickMentionIntoText, collectMentionIds } = mention();
    let body = pickMentionIntoText('', '', '张三');
    body = body + '你好'
    expect(body).toBe('@张三 你好');
    // 尾空格是右边界 ⇒ 收集侧认得出这个人
    expect(collectMentionIds(body, people([1, '张三']))).toEqual([1]);
  });

  it('再打一个 @ 可以 @ 第二个人（路径与第一次完全一致）', () => {
    const { pickMentionIntoText, collectMentionIds } = mention();
    let body = pickMentionIntoText('', '', '张三');
    body = body + '@李'
    body = pickMentionIntoText(body, '李', '李四');
    expect(body).toBe('@张三 @李四 ');
    expect(collectMentionIds(body, people([1, '张三'], [2, '李四']))).toEqual([1, 2]);
  });

  it('已经 @ 过的人不再插第二遍（同一份正文判据推导，不立第二套去重口径）', () => {
    const { pickMentionIntoText, collectMentionIds } = mention();
    const list = people([1, '张三'], [2, '李四']);
    const body = '@张三 '
    // 调用方用 collectMentionIds 判「已选」；这里钉住纯函数侧的退化行为：原样返回、不再插入
    expect(collectMentionIds(body, list)).toEqual([1]);
    expect(pickMentionIntoText(body, '', '张三')).toBe('@张三 ');
  });
});

/**
 * #3077 页面观测捡回来的缺陷：**正在输入的**那段 @查询词不算「已 @ 过」。
 *
 * 现象（B 档实测）：打 `@张三`（还没点选、还没尾空格）时，正文已经完整包含 `@张三`，
 * `collectMentionIds` 按右边界判成「已提及」⇒ 候选行置灰、点不了 —— 而作者恰恰是在这一刻要点它。
 * 判据仍只有一套（collectMentionIds），这里只是先剥掉尾部那段**活跃查询词**再交给它。
 */
describe('@ 面板的「已选」判定：活跃查询词不算已提及（#3077 页面观测捡回）', () => {
  it('打 @张三 还没点选 ⇒ 剥掉尾部查询词后没人被算作已提及（行仍可点）', () => {
    const { stripActiveMentionTail, collectMentionIds } = mention();
    const list = people([1, '张三'], [2, '李四']);
    expect(stripActiveMentionTail('@张三', '张三')).toBe('');
    expect(collectMentionIds(stripActiveMentionTail('@张三', '张三'), list)).toEqual([]);
  });

  it('真的 @ 完了（带尾空格）仍算已提及 ⇒ 行置灰（去重口径不变）', () => {
    const { stripActiveMentionTail, collectMentionIds } = mention();
    const list = people([1, '张三'], [2, '李四']);
    // 正文尾部是另一个人的活跃查询词 ⇒ 只剥那一段，前一个人仍在
    expect(stripActiveMentionTail('@张三 你好 @李', '李')).toBe('@张三 你好 ');
    expect(collectMentionIds(stripActiveMentionTail('@张三 你好 @李', '李'), list)).toEqual([1]);
  });

  it('查询词为空（底部入口打开）⇒ 只剥尾部裸 @，其余原样', () => {
    const { stripActiveMentionTail } = mention();
    expect(stripActiveMentionTail('@张三 你好', '')).toBe('@张三 你好');
    // 尾部有裸 @ 但查询词为空 ⇒ 也当活跃查询词剥掉（那个 @ 就是这次要接的）
    expect(stripActiveMentionTail('@张三 你好 @', '')).toBe('@张三 你好 ');
  });

  it('尾部不是活跃查询词 ⇒ 原样返回（不误剥正文里已写好的 @）', () => {
    const { stripActiveMentionTail } = mention();
    expect(stripActiveMentionTail('@张三 你好', '李')).toBe('@张三 你好');
    expect(stripActiveMentionTail('随便写一句', '张')).toBe('随便写一句');
  });

  it('打 @张三 时点选自己 ⇒ 插入带尾空格的 @张三（不再被当成「已提过」而原地不动）', () => {
    const { pickMentionIntoText, collectMentionIds } = mention();
    expect(pickMentionIntoText('@张三', '张三', '张三')).toBe('@张三 ');
    expect(collectMentionIds(pickMentionIntoText('@张三', '张三', '张三'), people([1, '张三']))).toEqual([1]);
  });

  it('同一人真的已 @ 过（带分隔符）⇒ 点选仍不再写第二遍', () => {
    const { pickMentionIntoText } = mention();
    expect(pickMentionIntoText('@张三 ', '', '张三')).toBe('@张三 ');
    expect(pickMentionIntoText('@张三 你看下', '', '张三')).toBe('@张三 你看下');
  });
});
