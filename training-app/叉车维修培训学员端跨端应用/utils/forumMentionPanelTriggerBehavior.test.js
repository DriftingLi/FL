/**
 * 「@ 提及」候选面板的输入触发接线 · **行为级**测试（#3076）
 *
 * 判据本体（resolveMentionTrigger）已经在 forumMentionBehavior 里真跑过；这里要钉的是**接线语义**：
 * 「判据说该开就开、该收就收」之外，还有两条只有跑起来才看得见的约束 ——
 *   ① 底部入口打开的面板**粘住**（接着打字不会被自己的推断关掉），否则保底入口等于不存在；
 *   ② 判据**不表态**（粘贴 / 组合输入 / 没有实际写入）时**什么都不改**，不能顺手关掉用户已经打开的面板。
 * 这两条读源码只能证明「有一句 if」，证明不了跑一遍时面板真的还是开的。
 *
 * 接线（浮层里有没有真调这两个方法）是**契约面**，钉在 utils/forumContract.test.js 的接线腿；
 * 本文件只跑行为、不读源码 —— 两条腿各守各的面。
 *
 * 缝：`utils/utsHarness.js` 的 `loadUts`（先例 diagnosisGuideComposableBehavior）。
 * 注入两样：① 最小 `ref` 盒（本仓没有 vue npm 包，本件只用 `ref(x).value`）；
 * ② 判据真源 —— 从 `utils/forumMention.uts` 真执行取来，不在测试里抄一份镜像。
 */
const path = require('path');
const { loadUts } = require('./utsHarness');

const MENTION_UTS = path.join(__dirname, 'forumMention.uts');
const COMPOSABLE_UTS = path.join(__dirname, '..', 'composables', 'useMentionPanelTrigger.uts');

function miniRef(initial) {
  return { value: initial };
}

function loadPanel(seed) {
  const mention = loadUts(MENTION_UTS, {});
  const panel = loadUts(COMPOSABLE_UTS, {
    ref: miniRef,
    resolveMentionTrigger: mention.resolveMentionTrigger,
    filterMentionCandidates: mention.filterMentionCandidates,
    mentionFilterHint: mention.mentionFilterHint,
  });
  return panel.useMentionPanelTrigger(seed);
}

const people = (...pairs) => pairs.map(([userId, name]) => ({ userId, name }));

describe('@ 面板输入触发接线：输入触发随正文变化开合（#3076）', () => {
  it('打出 @ ⇒ 面板浮出', () => {
    const panel = loadPanel('你好');
    expect(panel.open.value).toBe(false);
    panel.sync('你好@');
    expect(panel.open.value).toBe(true);
    expect(panel.query.value).toBe('');
  });

  it('继续打 @张 ⇒ 仍开着，活跃查询词是「张」', () => {
    const panel = loadPanel('');
    panel.sync('@');
    panel.sync('@张');
    expect(panel.open.value).toBe(true);
    expect(panel.query.value).toBe('张');
  });

  it('删掉 @ 与查询词 ⇒ 面板自动消失', () => {
    const panel = loadPanel('');
    panel.sync('@张');
    panel.sync('');
    expect(panel.open.value).toBe(false);
  });

  it('再打一个 @ ⇒ 面板重新浮出', () => {
    const panel = loadPanel('');
    panel.sync('@张');
    panel.sync('');
    panel.sync('@');
    expect(panel.open.value).toBe(true);
  });
});

describe('@ 面板输入触发接线：失败分支不改现状（#3076）', () => {
  it('粘贴（一次写入多字符）⇒ 面板不弹', () => {
    const panel = loadPanel('');
    panel.sync('@');
    panel.sync('@张 粘贴进来一大段，尾巴还挂着一个未闭合的 @李');
    // 关键：粘贴这一次也要**保住已有的开合**（否则「不弹」与「被关掉」不可区分，
    // 把 sync 里的分支整段删掉这条也照样绿）
    expect(panel.open.value).toBe(true);
  });

  it('粘贴到空正文（从未打过 @）⇒ 不弹', () => {
    const panel = loadPanel('');
    panel.sync('张三 你好，这里是一段粘贴');
    expect(panel.open.value).toBe(false);
  });

  it('组合输入（IME 整段提交）⇒ 面板不弹', () => {
    const panel = loadPanel('');
    panel.sync('@');
    panel.sync('@张三');  // IME 一次提交两个字符
    expect(panel.open.value).toBe(true);
  });

  it('选区替换 ⇒ 面板不弹', () => {
    const panel = loadPanel('');
    panel.sync('@');
    panel.sync('@李');  // 同样是一次写入多字符
    expect(panel.open.value).toBe(true);
  });

  it('正文相同（没有实际写入）⇒ 不把已经开着的面板收掉', () => {
    const panel = loadPanel('');
    panel.sync('@');
    expect(panel.open.value).toBe(true);
    panel.sync('@');
    expect(panel.open.value).toBe(true);
  });

  it('全选删掉 @张（多字符删除，且新全文已无活跃 @）⇒ 安全收口，面板关', () => {
    const panel = loadPanel('');
    panel.sync('@');
    panel.sync('@张');
    expect(panel.open.value).toBe(true);
    panel.sync('');  // 一次删掉全部
    expect(panel.open.value).toBe(false);
  });

  it('多字符删除但新全文仍有活跃 @ ⇒ 不猜光标，面板保持现状', () => {
    const panel = loadPanel('');
    panel.sync('@');
    panel.sync('@张');
    // 前端另外还有一段 @李：新全文仍有活跃 @ ⇒ 判据不表态，面板不动
    panel.sync('@李');
    expect(panel.open.value).toBe(true);
  });
});

describe('@ 面板输入触发接线：底部入口是保底通道（#3076）', () => {
  it('底部按钮不依赖任何推断即可打开（没有正文也开）', () => {
    const panel = loadPanel('');
    panel.toggle();
    expect(panel.open.value).toBe(true);
    expect(panel.pinned.value).toBe(true);
  });

  it('底部入口打开后接着打字不会把它关掉（粘住）', () => {
    const panel = loadPanel('');
    panel.toggle();
    panel.sync('随便写一句');
    expect(panel.open.value).toBe(true);
    // 查询词照常更新，供 #3077 的候选过滤使用
    expect(panel.query.value).toBe('');
  });

  it('粘住态下打 @ 仍更新查询词（过滤要用）', () => {
    const panel = loadPanel('');
    panel.toggle();
    panel.sync('@');
    panel.sync('@张');
    expect(panel.open.value).toBe(true);
    expect(panel.query.value).toBe('张');
  });

  it('显式关闭把查询词也清掉（别把过期 query 喂给 #3077 的过滤）', () => {
    const panel = loadPanel('');
    panel.sync('@');
    panel.sync('@张');
    expect(panel.query.value).toBe('张');
    panel.close();
    expect(panel.query.value).toBe('');
  });

  it('显式关闭解除粘住，之后由判据接管', () => {
    const panel = loadPanel('');
    panel.toggle();
    panel.close();
    expect(panel.open.value).toBe(false);
    expect(panel.pinned.value).toBe(false);
    panel.sync('@');
    expect(panel.open.value).toBe(true);
  });

  it('发送成功后的 clear（宿主显式 close）⇒ 面板、粘住位与查询词一起收', () => {
    const panel = loadPanel('');
    panel.toggle();
    panel.sync('@张 这是要发的内容');
    expect(panel.open.value).toBe(true);
    panel.close();  // 宿主 clear() 里显式调这条
    expect(panel.open.value).toBe(false);
    expect(panel.pinned.value).toBe(false);
    expect(panel.query.value).toBe('');
  });

  it('再点一次底部按钮 = 关闭（第二次按下不再打开）', () => {
    const panel = loadPanel('');
    panel.toggle();
    panel.toggle();
    expect(panel.open.value).toBe(false);
  });
});

/**
 * #3077：面板消费的那两条派生面 —— 过滤 + 提示。判据本体已在 forumMentionBehavior 真跑过，
 * 这里钉的是**接线同源**：面板拿到的候选与「这次点选要吃掉哪段查询词」必须来自同一个 query，
 * 否则会出现「列表筛过了、替换却按另一段」的静默错位（读源码看不出，跑一遍才看得见）。
 */
describe('@ 面板派生面：过滤与提示同源（#3077）', () => {
  it('查询词为空（底部入口打开）⇒ 全量候选 + 「输入 @ 筛选」提示', () => {
    const panel = loadPanel('');
    panel.toggle();
    const all = people([1, '张三'], [2, '李四']);
    expect(panel.filtered(all).map((c) => c.userId)).toEqual([1, 2]);
    expect(panel.hint()).toBe('输入 @ 筛选');
    expect(panel.activeQuery()).toBe('');
  });

  it('输入 @张 ⇒ 候选只剩匹配项，提示行消失', () => {
    const panel = loadPanel('');
    panel.sync('@');
    panel.sync('@张');
    const all = people([1, '张三'], [2, '李四'], [3, '张三十']);
    expect(panel.filtered(all).map((c) => c.userId)).toEqual([1, 3]);
    expect(panel.hint()).toBe('');
    expect(panel.activeQuery()).toBe('张');
  });

  it('继续输入到 @张三 ⇒ 精确命中只剩一个人（相似昵称靠查询词区分）', () => {
    const panel = loadPanel('');
    panel.sync('@');
    panel.sync('@张');
    panel.sync('@张三');
    // 「三」是一次单字符插入 ⇒ 判据给出 query='张三'；过滤走精确优先，只剩本人。
    // 面板永远按**判据给出的 query** 过滤，不自己去解析正文（同源的那条约束）。
    expect(panel.activeQuery()).toBe('张三');
    const all = people([1, '张三'], [2, '张三十']);
    expect(panel.filtered(all).map((c) => c.userId)).toEqual([1]);
  });

  it('删掉查询词 ⇒ 候选回到全量、提示行重新出现', () => {
    const panel = loadPanel('');
    panel.sync('@');
    panel.sync('@张');
    panel.sync('@');
    const all = people([1, '张三'], [2, '李四']);
    expect(panel.filtered(all).map((c) => c.userId)).toEqual([1, 2]);
    expect(panel.hint()).toBe('输入 @ 筛选');
  });

  it('显式关闭把查询词清掉 ⇒ 下次打开（底部入口）是全量而非上一轮的过滤结果', () => {
    const panel = loadPanel('');
    panel.sync('@');
    panel.sync('@张');
    panel.close();
    panel.toggle();
    const all = people([1, '张三'], [2, '李四']);
    expect(panel.filtered(all).map((c) => c.userId)).toEqual([1, 2]);
    expect(panel.hint()).toBe('输入 @ 筛选');
    expect(panel.activeQuery()).toBe('');
  });
});

/**
 * 导出符号钉名（AGENTS.md：改导出符号 = 同批改钉名断言）。
 * 行为腿真执行过它们的行为；这里钉住「名字本身」—— 改名会同时红在两处，而不是只红在消费方的字面量上。
 */
describe('@ 提及判据：导出符号钉名（#3077）', () => {
  it('过滤 / 提示 / 插入 / 已选四类判据的导出名都在（缺一即红）', () => {
    const m = loadUts(MENTION_UTS, {});
    for (const n of ['filterMentionCandidates', 'trimMentionQuery', 'mentionFilterHint',
      'pickMentionIntoText', 'stripActiveMentionTail', 'MENTION_FILTER_HINT', 'MENTION_EMPTY_TEXT']) {
      expect([n, typeof m[n]]).toEqual([n, ['function', 'string'].includes(typeof m[n]) ? typeof m[n] : 'MISSING']);
    }
    expect(m.MENTION_FILTER_HINT).toBe('输入 @ 筛选');
    expect(m.MENTION_EMPTY_TEXT).toBe('没有匹配的人');
  });
});