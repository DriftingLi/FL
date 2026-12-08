/**
 * 回复半屏浮层的键盘/面板布局逻辑（ADR-0025 ⑪，票 #1473）· **行为级**测试
 *
 * 为什么是行为而不是源码文本：⑪ 的验收写的是「面板贴键盘上沿、同值不重复驱动、上限约半屏」——
 * 这些只有**跑起来看驱动次数与产出数值**才算数。断言 `.uvue` 里出现过 `onKeyboardHeightChange`
 * 是接线守护（不构成 ③ 门证据，见 docs/agents/guards.md），去抖被改坏（同值也驱动）它照样绿。
 *
 * #2691 起上限从「半屏」改为「视口 60%」：断言同步改值，判据仍是「跑函数看产出数值」。
 *
 * 缝：`utils/utsHarness.js` 的 `loadUts` 真执行 `utils/replyPanelLayout.uts`（先例 forumBodyBehavior）。
 *
 * **成对取证**（③ 判据③）：末组用「去掉同值守卫」的坏 tracker 证明去抖判据**有牙** ——
 * 坏实现下相同 height 会重复驱动 setter，被本判据抓红。
 */
const path = require('path');
const { loadUts } = require('./utsHarness');

const LAYOUT_UTS = path.join(__dirname, 'replyPanelLayout.uts');

const layout = () => loadUts(LAYOUT_UTS, {});

describe('⑪-4 键盘高度去抖：相同 height 不重复驱动面板 bottom', () => {
  it('连续相同 height 只驱动一次；变化（含收起归零）才再驱动', () => {
    const { createKeyboardHeightTracker } = layout();
    const driven = [];
    const onEvent = createKeyboardHeightTracker((h) => { driven.push(h); });
    // 微信文档：keyboardheightchange 可能多次触发相同 height ⇒ 相同值应忽略
    [280, 280, 280, 0, 0, 320, 320].forEach((h) => onEvent(h));
    expect(driven).toEqual([280, 0, 320]);
  });

  it('初值为 0（键盘未起）：首个 0 事件不驱动（与初始同值），起键盘才驱动', () => {
    const { createKeyboardHeightTracker } = layout();
    const driven = [];
    const onEvent = createKeyboardHeightTracker((h) => { driven.push(h); });
    onEvent(0);      // 与初始同值 ⇒ 忽略
    onEvent(280);    // 键盘起
    expect(driven).toEqual([280]);
  });
});

describe('⑪-1/⑪-2 面板 bottom 与 60% 上限', () => {
  it('面板开着时 bottom = 当前键盘高度；关闭时 bottom 归 0', () => {
    const { panelBottomPx } = layout();
    expect(panelBottomPx(280, true)).toBe(280);
    expect(panelBottomPx(280, false)).toBe(0);
    expect(panelBottomPx(0, true)).toBe(0);
  });

  it('微信键盘已缩小可视区时，不再重复扣键盘高度把面板顶出屏幕', () => {
    const { panelBottomPx } = layout();
    // Screenshot geometry normalized from the reported 768x1668 device capture.
    const visibleHeight = 477;
    const keyboardHeight = 357;
    const panelHeight = 135;
    const panelTop = visibleHeight - panelBottomPx(keyboardHeight, true, true) - panelHeight;
    expect(panelTop).toBeGreaterThanOrEqual(0);
  });

  it('面板高度上限 = 视口 75%（向下取整，不越过窗口七成半）', () => {
    const { panelMaxHeightPx } = layout();
    // #2959：60%（480@800）装不下「引文 + 200px 编辑区 + 工具行」，放到 75%
    expect(panelMaxHeightPx(800)).toBe(600);
    expect(panelMaxHeightPx(801)).toBe(600);   // 600.75 向下取整
    expect(panelMaxHeightPx(667)).toBe(500);   // 500.25 向下取整
    expect(panelMaxHeightPx(1000)).toBe(750);
  });
});

describe('面板主体上限：主体可滚，发送键常驻（P0 截断修复）', () => {
  it('主体上限 = 面板上限 − 非滚动部分（头部 + 底部操作区）', () => {
    const { panelMaxHeightPx, panelBodyMaxHeightPx, REPLY_PANEL_CHROME_PX } = layout();
    const panel = panelMaxHeightPx(800);          // 600
    expect(panelBodyMaxHeightPx(panel)).toBe(panel - REPLY_PANEL_CHROME_PX);
    // 主体 + 非滚动部分 == 面板上限：整体不越界，发送键不会落到面板外
    expect(panelBodyMaxHeightPx(panel) + REPLY_PANEL_CHROME_PX).toBe(panel);
  });

  it('面板上限很小时主体收口到 0，不再撑出面板（#3156 R4：删掉 240 下限）', () => {
    const { panelBodyMaxHeightPx, REPLY_BODY_PREFERRED_PX, REPLY_PANEL_CHROME_PX } = layout();
    // cap 200 ⇒ body = max(0, 200 − 160) = 40；cap ≤ 160 ⇒ 0（旧实现一律回 240，面板溢出）
    expect(panelBodyMaxHeightPx(200)).toBe(200 - REPLY_PANEL_CHROME_PX);
    expect(panelBodyMaxHeightPx(REPLY_PANEL_CHROME_PX)).toBe(0);
    expect(panelBodyMaxHeightPx(0)).toBe(0);
    // 240 只剩「设计期望」语义，不参与计算（先例 replyToolZoneMinHeightPx 的 min 口径）
    expect(REPLY_BODY_PREFERRED_PX).toBe(240);
  });
});

describe('成对取证：去抖判据有牙（坏实现必红）', () => {
  it('把 tracker 换成「无同值守卫」的坏版本 ⇒ 相同 height 被重复驱动 ⇒ 上面判据不成立', () => {
    // 坏实现：每次事件都驱动 setter（去掉 `if (h === last) return`）
    const brokenTracker = (setter) => (h) => { setter(h); };
    const driven = [];
    [280, 280, 280].forEach((h) => brokenTracker((x) => driven.push(x))(h));
    // 真判据要求 driven === [280]；坏实现给出 [280,280,280] ⇒ 证明判据能区分好坏
    expect(driven).not.toEqual([280]);
    expect(driven).toEqual([280, 280, 280]);
  });
});

describe('工具区下限与 peek 箭头状态机（#2963 第二段）', () => {
  it('工具区下限 200：入口行 44 + 视口约 155，扣 peek 24 仍装得下一整组工具（实测每组 73.22）', () => {
    const { REPLY_TOOLBAR_HEAD_PX, REPLY_TOOLS_MIN_PX } = layout();
    expect(REPLY_TOOLBAR_HEAD_PX).toBe(44);
    // #2963 第四段：96 在 667 档只剩 35.02px 视口，末项中心落到视口外 ⇒ 提到 200
    expect(REPLY_TOOLS_MIN_PX).toBeGreaterThanOrEqual(200);
    // 视口 = 下限 − 入口行 44，须先超过一行工具键（88rpx ≈ 44px 的两倍）
    expect(REPLY_TOOLS_MIN_PX - REPLY_TOOLBAR_HEAD_PX).toBeGreaterThan(88);
    // 判据要能保证「末项可点」：视口扣掉 peek 24px 后仍容得下一整组工具（实测 667 档每组 73.22）
    expect(REPLY_TOOLS_MIN_PX - REPLY_TOOLBAR_HEAD_PX - 24).toBeGreaterThanOrEqual(73.22);
  });

  it('reducer 全转移表：open→down、lower→up、upper→down、close→none、未知事件保持', () => {
    const { nextPeekDirection } = layout();
    expect(nextPeekDirection('none', 'open')).toBe('down');
    expect(nextPeekDirection('down', 'lower')).toBe('up');
    expect(nextPeekDirection('up', 'upper')).toBe('down');
    expect(nextPeekDirection('down', 'close')).toBe('none');
    // 未识别事件保持当前（初始化 / 事件名拼错都不该改方向）
    expect(nextPeekDirection('down', 'noop')).toBe('down');
    expect(nextPeekDirection('none', 'bogus')).toBe('none');
    // 真实序列：展开 → 滚到底 → 回到顶 → 收起
    let dir = 'none';
    for (const event of ['open', 'lower', 'upper', 'close']) dir = nextPeekDirection(dir, event);
    expect(dir).toBe('none');
    // 中间态也要对（不是只看终点）
    const afterOpen = nextPeekDirection('none', 'open');
    const afterLower = nextPeekDirection(afterOpen, 'lower');
    expect([afterOpen, afterLower]).toEqual(['down', 'up']);
  });
});

describe('两态高度分工的数值推演（#2963 第三段）', () => {
  it('667 视口：工具态面板定高 500，头尾 160 + 工具区下限 200 ⇒ 主体预算上界 140（实测收口后约 211）', () => {
    const { panelMaxHeightPx, panelBodyMaxHeightPx, REPLY_PANEL_CHROME_PX, REPLY_TOOLS_MIN_PX } = layout();
    const panel = panelMaxHeightPx(667);
    expect(panel).toBe(500);
    // 工具态：面板 height = 上限（确定高度，flex 列才有 free space 可分配给工具区）
    expect(panel - REPLY_PANEL_CHROME_PX - REPLY_TOOLS_MIN_PX).toBe(140);
    // 代价口径：预算 140 < 主体下限 240 ⇒ 667 展开态主体必然被压到下限之外，
    // 「引文 99.83 + 编辑区 207.99 = 307.82」装不下，只能靠主体自身滚动（#2963 第四段取舍）
    expect(panel - REPLY_PANEL_CHROME_PX - REPLY_TOOLS_MIN_PX).toBeLessThan(240);
    // 工具区拿到可用视口后，扣掉 peek 24 仍容得下一整组工具（实测每组 73.22）⇒ 末项可滚进视口
    expect(REPLY_TOOLS_MIN_PX - 44 - 24).toBeGreaterThanOrEqual(73.22);
    // 输入态：面板只有 maxHeight，主体仍按「上限 − 头尾」定高（第一段口径原样保留）
    expect(panelBodyMaxHeightPx(panel)).toBe(panel - REPLY_PANEL_CHROME_PX);
    expect(panelBodyMaxHeightPx(panel)).toBe(340);
  });
});

describe('成对取证：peek 判据有牙（坏实现必红）', () => {
  it('把 lower 也返回 down 的坏 reducer ⇒ 上面 lower→up 那条断言抓得到', () => {
    // 坏实现：滚到底仍显示「还有更多」（up 永远出不来）
    const brokenReducer = (current, event) => {
      if (event === 'close') return 'none';
      if (event === 'open') return 'down';
      if (event === 'upper') return 'down';
      if (event === 'lower') return 'down';
      return current;
    };
    expect(brokenReducer('down', 'lower')).toBe('down');
    // 真判据要求 lower ⇒ up；坏实现给出 down ⇒ 证明判据能区分好坏
    const { nextPeekDirection } = layout();
    expect(nextPeekDirection('down', 'lower')).toBe('up');
    expect(brokenReducer('down', 'lower')).not.toBe(nextPeekDirection('down', 'lower'));
    // 完整序列里坏实现停在 down，真实现到底后是 up
    let brokenDir = 'none';
    for (const event of ['open', 'lower']) brokenDir = brokenReducer(brokenDir, event);
    expect(brokenDir).toBe('down');
  });
});

describe('展开态上限与工具区可视高（#2964 几何口径）', () => {
  it('展开态上限 = 窗口高 − 顶部安全区 − 48（两条屏档：844/667，安全区 24）', () => {
    const { expandedPanelMaxHeightPx, REPLY_PANEL_TOP_GAP_PX, panelMaxHeightPx } = layout();
    expect(REPLY_PANEL_TOP_GAP_PX).toBe(48);
    expect(expandedPanelMaxHeightPx(844, 24)).toBe(772);
    expect(expandedPanelMaxHeightPx(667, 24)).toBe(595);
    // 展开态上限必须高于收起态 75%，否则「展开」反而更矮
    expect(expandedPanelMaxHeightPx(844, 24)).toBeGreaterThan(panelMaxHeightPx(844));
    expect(expandedPanelMaxHeightPx(667, 24)).toBeGreaterThan(panelMaxHeightPx(667));
    // 安全区越大上限越小；窗口过小时不产出负数
    expect(expandedPanelMaxHeightPx(844, 47)).toBe(749);
    expect(expandedPanelMaxHeightPx(40, 24)).toBe(0);
  });

  it('工具区可视高 = 面板上限 − 422，两档都装不下 403 的内容高', () => {
    const { expandedPanelMaxHeightPx, replyToolZoneVisiblePx, REPLY_PANEL_TOOL_RESERVED_PX } = layout();
    expect(REPLY_PANEL_TOOL_RESERVED_PX).toBe(422);
    const cap844 = expandedPanelMaxHeightPx(844, 24);
    const cap667 = expandedPanelMaxHeightPx(667, 24);
    expect(replyToolZoneVisiblePx(cap844)).toBe(350);
    expect(replyToolZoneVisiblePx(cap667)).toBe(173);
    // 原型 CSS 模型内容高 403：两档都需滚，844 约 53、667 约 230
    expect(403 - replyToolZoneVisiblePx(cap844)).toBe(53);
    expect(403 - replyToolZoneVisiblePx(cap667)).toBe(230);
    // 负预算收口到 0，不产出负数高度
    expect(replyToolZoneVisiblePx(0)).toBe(0);
  });

  it('工具区 min-height：可视高够时保持 200，667 档退到 173 不越过面板上限', () => {
    const { expandedPanelMaxHeightPx, replyToolZoneMinHeightPx } = layout();
    expect(replyToolZoneMinHeightPx(expandedPanelMaxHeightPx(844, 24))).toBe(200);
    expect(replyToolZoneMinHeightPx(expandedPanelMaxHeightPx(667, 24))).toBe(173);
    // 173 仍容得下一整组工具（实测 73.22）+ peek 24
    expect(replyToolZoneMinHeightPx(expandedPanelMaxHeightPx(667, 24)) - 24).toBeGreaterThanOrEqual(73.22);
  });
});

describe('#3074 @ 候选浮层几何：四行封顶 + 贴底部操作条上沿 + 小屏退化', () => {
  // 屏宽 375（rpx 基准 750 ⇒ 1rpx = 0.5px）：88rpx 行 = 44px、128rpx 底距 = 64px、四行 = 176px
  const W = 375;

  it('四行封顶：滚动区最高 = 4 × 行高（375 屏宽 ⇒ 176px），与面板上限无关', () => {
    const { mentionPanelScrollMaxPx, MENTION_PANEL_MAX_ROWS, MENTION_ROW_RPX } = layout();
    expect(MENTION_PANEL_MAX_ROWS).toBe(4);
    expect(MENTION_ROW_RPX).toBe(88);
    expect(mentionPanelScrollMaxPx(W)).toBe(176);
    // rpx 基准 750 ⇒ 屏宽 750 时 1rpx = 1px
    expect(mentionPanelScrollMaxPx(750)).toBe(352);
  });

  it('底距 128rpx：浮层贴底部操作条上沿，不压发送键（375 屏宽 ⇒ 64px）', () => {
    const { mentionPanelBottomPx, MENTION_PANEL_BOTTOM_RPX } = layout();
    expect(MENTION_PANEL_BOTTOM_RPX).toBe(128);
    expect(mentionPanelBottomPx(W)).toBe(64);
    expect(mentionPanelBottomPx(750)).toBe(128);
  });

  it('面板够高时浮层只长到四行（633 档：可用 525 − 提示行 32 = 493 > 四行 176 ⇒ 取 176，不覆盖编辑区）', () => {
    const { mentionPanelAvailablePx, mentionPanelScrollHeightPx, mentionPanelCoversEditor, panelMaxHeightPx } = layout();
    const cap = panelMaxHeightPx(844); // 633
    expect(cap).toBe(633);
    // 可用 = 633 − 64（底距）− 44（头部）= 525；#3077 起滚动区还要扣掉提示行 32px
    expect(mentionPanelAvailablePx(cap, W)).toBe(525);
    expect(mentionPanelScrollHeightPx(cap, W)).toBe(176);
    expect(mentionPanelCoversEditor(cap, W)).toBe(false);
  });

  it('小屏退化：可用高不足四行 ⇒ 高度退到可用高并判定覆盖编辑区（关闭即恢复）', () => {
    const { mentionPanelAvailablePx, mentionPanelScrollHeightPx, mentionPanelCoversEditor, MENTION_HINT_RPX, rpxToPx } = layout();
    const hintPx = rpxToPx(MENTION_HINT_RPX, W); // 64rpx ⇒ 32px（#3077）
    // 面板上限 200：可用 = 200 − 64 − 44 = 92 < 176；滚动区再扣提示行 32 ⇒ 60
    expect(mentionPanelAvailablePx(200, W)).toBe(92);
    expect(hintPx).toBe(32);
    expect(mentionPanelScrollHeightPx(200, W)).toBe(92 - 32);
    expect(mentionPanelCoversEditor(200, W)).toBe(true);
    // 恰好四行 + 提示行（176 + 64 + 44 + 32 = 316）：不算覆盖
    expect(mentionPanelScrollHeightPx(316, W)).toBe(176);
    expect(mentionPanelCoversEditor(316, W)).toBe(false);
    // 少 1px 就退化成覆盖，且高度跟着收
    expect(mentionPanelScrollHeightPx(315, W)).toBe(175);
    expect(mentionPanelCoversEditor(315, W)).toBe(true);
  });

  it('负预算收口：面板上限小于底距 + 头部时给 0，不产出负高度', () => {
    const { mentionPanelAvailablePx, mentionPanelScrollHeightPx, mentionPanelCoversEditor } = layout();
    expect(mentionPanelAvailablePx(0, W)).toBe(0);
    expect(mentionPanelScrollHeightPx(0, W)).toBe(0);
    expect(mentionPanelCoversEditor(0, W)).toBe(true);
  });

  it('rpxToPx：屏宽未就绪（<=0）返回 0，不产出 NaN 高度', () => {
    const { rpxToPx, mentionPanelScrollHeightPx } = layout();
    expect(rpxToPx(88, 0)).toBe(0);
    expect(rpxToPx(88, -1)).toBe(0);
    expect(mentionPanelScrollHeightPx(633, 0)).toBe(0);
    // 向下取整：375 屏宽下 89rpx = 44.5 ⇒ 44
    expect(rpxToPx(89, W)).toBe(44);
  });
});

describe('成对取证：#3074 四行封顶判据有牙（坏实现必红）', () => {
  it('不限行的坏实现（滚动区直接给可用高）⇒ 633 档高 525，被「= 176」判据抓红', () => {
    const { mentionPanelAvailablePx, mentionPanelScrollHeightPx, panelMaxHeightPx } = layout();
    const cap = panelMaxHeightPx(844);
    const broken = (panelMax, w) => mentionPanelAvailablePx(panelMax, w);
    expect(broken(cap, 375)).toBe(525);
    expect(mentionPanelScrollHeightPx(cap, 375)).toBe(176);
    expect(broken(cap, 375)).not.toBe(mentionPanelScrollHeightPx(cap, 375));
  });

  it('底距写成 0 的坏实现（浮层压住发送键）⇒ 可用高 589 ≠ 真值 525', () => {
    const { mentionPanelAvailablePx, panelMaxHeightPx } = layout();
    const cap = panelMaxHeightPx(844);
    const brokenNoBottom = (panelMax) => panelMax - 44;
    expect(brokenNoBottom(cap)).toBe(589);
    expect(mentionPanelAvailablePx(cap, 375)).toBe(525);
    expect(brokenNoBottom(cap)).not.toBe(mentionPanelAvailablePx(cap, 375));
  });
});

describe('成对取证：展开态上限判据有牙（坏实现必红）', () => {
  it('沿用 75% 当展开态上限的坏实现 ⇒ 844 档只有 633（低于真值 772）', () => {
    const { expandedPanelMaxHeightPx, panelMaxHeightPx } = layout();
    const broken = (windowHeight) => panelMaxHeightPx(windowHeight);
    expect(broken(844)).toBe(633);
    expect(expandedPanelMaxHeightPx(844, 24)).toBe(772);
    expect(broken(844)).not.toBe(expandedPanelMaxHeightPx(844, 24));
  });
});
describe('#3096 收起态主体高度按内容算：min(内容高, 上限)，不再恒等「上限 − 160」', () => {
  it('内容高 = 引文块 + 编辑区 + 字数行 + 提示带（+ 图片带），四项各由常量给', () => {
    const {
      replyBodyContentPx, REPLY_PANEL_QUOTE_BLOCK_PX, REPLY_PANEL_EDITOR_PX,
      REPLY_PANEL_COUNT_ROW_PX, REPLY_PANEL_NOTICE_BAND_PX, REPLY_PANEL_IMAGE_BAND_PX,
    } = layout();
    // 无引文、无图：编辑区 200 + 字数行 22 + 提示带 48
    expect(replyBodyContentPx(false, false)).toBe(REPLY_PANEL_EDITOR_PX + REPLY_PANEL_COUNT_ROW_PX + REPLY_PANEL_NOTICE_BAND_PX);
    expect(replyBodyContentPx(false, false)).toBe(270);
    // 有引文：再加完整引文块
    expect(replyBodyContentPx(true, false)).toBe(270 + REPLY_PANEL_QUOTE_BLOCK_PX);
    expect(replyBodyContentPx(true, false)).toBe(395);
    // 有图：再加图片带
    expect(replyBodyContentPx(true, true)).toBe(395 + REPLY_PANEL_IMAGE_BAND_PX);
    expect(replyBodyContentPx(true, true)).toBe(491);
  });

  it('内容矮于上限 ⇒ 取内容高（留白消失）；内容高于上限 ⇒ 停在上限（此时才有确定高度可滚）', () => {
    const { replyBodyHeightPx, panelBodyMaxHeightPx, panelMaxHeightPx } = layout();
    const cap633 = panelMaxHeightPx(844);          // 633
    const bodyCap = panelBodyMaxHeightPx(cap633);  // 473
    // 844 档无引文：270 < 473 ⇒ 270（现状恒给 473，多出 203px 空白）
    expect(replyBodyHeightPx(cap633, false, false)).toBe(270);
    // 844 档有引文：395 < 473 ⇒ 395（多出 78px 空白）
    expect(replyBodyHeightPx(cap633, true, false)).toBe(395);
    // 有图：491 > 473 ⇒ 封顶 473，主体自己滚
    expect(replyBodyHeightPx(cap633, true, true)).toBe(bodyCap);
    // 667 档有引文：395 > 340 ⇒ 封顶 340
    expect(replyBodyHeightPx(panelMaxHeightPx(667), true, false)).toBe(340);
  });

  it('小面板：主体按 cap − chrome 收，不再被 240 下限顶出面板（#3156 R4）', () => {
    const { replyBodyHeightPx, panelBodyMaxHeightPx } = layout();
    // 上限 200 ⇒ body 40；内容 270 > 40 ⇒ 取 40（旧实现给 240 ⇒ 面板总高 400 > 200）
    expect(panelBodyMaxHeightPx(200)).toBe(40);
    expect(replyBodyHeightPx(200, false, false)).toBe(40);
    expect(replyBodyHeightPx(0, false, false)).toBe(0);
  });

  it('成对取证：沿用「恒等于上限 − 160」的坏实现 ⇒ 844 档给 473，比真值多 78px 空白（必红）', () => {
    const { replyBodyHeightPx, panelBodyMaxHeightPx, panelMaxHeightPx } = layout();
    const cap = panelMaxHeightPx(844);
    const broken = (panelMax) => panelBodyMaxHeightPx(panelMax);
    expect(broken(cap)).toBe(473);
    expect(replyBodyHeightPx(cap, true, false)).toBe(395);
    expect(broken(cap)).not.toBe(replyBodyHeightPx(cap, true, false));
  });
});
describe('#3156 R4 浮层 cap：usable 决定上限、发送行始终在 cap 内可见', () => {
  // 四组真实档位：667 小屏 / 812 全面屏 / 844 大屏 / 568 极矮屏（#3156 裁定表）
  const TIERS = [
    { H: 667, k: 300, top: 44 },
    { H: 812, k: 336, top: 47 },
    { H: 844, k: 0, top: 47 },
    { H: 568, k: 260, top: 20 },
  ];

  it.each(TIERS)('H=$H k=$k top=$top：body≥0、panelTop≥top、body+chrome≤cap', ({ H, k, top }) => {
    const { panelMaxHeightPx, panelBodyMaxHeightPx, panelChromePx, replyBodyHeightPx, REPLY_PANEL_CHROME_PX } = layout();
    const cap = panelMaxHeightPx(H, k, top);
    const chrome = panelChromePx();
    const body = panelBodyMaxHeightPx(cap);
    expect(chrome).toBe(REPLY_PANEL_CHROME_PX);
    expect(body).toBeGreaterThanOrEqual(0);
    // 面板顶边不越过顶部安全区：panelTop = H − k − cap
    expect(H - k - cap).toBeGreaterThanOrEqual(top);
    // 主体 + 非滚动部分不越 cap ⇒ 发送行（在 body 之外、chrome 之内）始终可见
    expect(body + chrome).toBeLessThanOrEqual(cap);
    // 主体够不下的内容（引文 125 + 编辑区 200 + 字数 22 + 提示 48 + 图 96 = 491）封在 cap − chrome
    expect(replyBodyHeightPx(cap, true, true)).toBeLessThanOrEqual(cap - chrome);
    // 四档 cap 都容得下 chrome 本身（头部 44 + 发送行 44 + 内边距），否则「发送行可见」不成立
    expect(cap).toBeGreaterThanOrEqual(chrome);
  });

  it('成对取证：旧公式 max(240, cap−160) 在 667/300/44 下必然顶出面板 77px（必红）', () => {
    const { panelMaxHeightPx, panelChromePx } = layout();
    const cap = panelMaxHeightPx(667, 300, 44);
    expect(cap).toBe(323);
    const brokenBody = Math.max(240, cap - panelChromePx()); // #3156 R4 要删掉的旧下限
    expect(brokenBody).toBe(240);
    // 面板总高 400 > cap 323 ⇒ 顶出 77px，panelTop = −33 < top 44
    expect(brokenBody + panelChromePx()).toBeGreaterThan(cap);
    expect(667 - 300 - (brokenBody + panelChromePx())).toBeLessThan(44);
  });

  it('chrome 按行数记账：基准 2 行 = 160，每多一行 +5，主体同步让出', () => {
    const { panelChromePx, panelBodyMaxHeightPx, REPLY_PANEL_CHROME_BASE_LINES, REPLY_PANEL_CHROME_LINE_PX } = layout();
    expect(REPLY_PANEL_CHROME_BASE_LINES).toBe(2);
    expect(REPLY_PANEL_CHROME_LINE_PX).toBe(5);
    expect(panelChromePx()).toBe(160);
    expect(panelChromePx(3)).toBe(165);
    expect(panelChromePx(4)).toBe(170);
    // 行数再多也不越 cap：cap 323 下 3 行 chrome ⇒ body 158，和仍等于 323
    expect(panelBodyMaxHeightPx(323, 3) + panelChromePx(3)).toBe(323);
    // 行数不足基准时不倒扣（不会把 chrome 算到 160 以下）
    expect(panelChromePx(1)).toBe(160);
  });
});

describe('#3103 键盘弹起后两处上限按「键盘上沿 − 顶部安全区」封顶（不再按整屏高算）', () => {
  // 真机读数（#3103 正文 A 档，annibale 2510DRK44C：视口 846.8 / 键盘 363 / 状态栏 47 ⇒ 可用高 483.8）
  const WINDOW = 847;
  const KEYBOARD = 363;
  const STATUS_BAR = 47;

  it('可用高 = 视口高 − 键盘高，不低于 0', () => {
    const { keyboardUsableHeightPx } = layout();
    expect(keyboardUsableHeightPx(WINDOW, KEYBOARD)).toBe(484);
    expect(keyboardUsableHeightPx(WINDOW, 0)).toBe(WINDOW);
    expect(keyboardUsableHeightPx(400, 500)).toBe(0);
  });

  it('收起态：键盘收起时口径逐字不变（仍 floor(视口高 × 0.75)）', () => {
    const { panelMaxHeightPx } = layout();
    expect(panelMaxHeightPx(WINDOW)).toBe(635);
    expect(panelMaxHeightPx(WINDOW, 0, STATUS_BAR)).toBe(635);
  });

  it('收起态：键盘弹起 ⇒ 上限收到可用高，面板顶边落在状态栏下沿', () => {
    const { panelMaxHeightPx, keyboardUsableHeightPx } = layout();
    const cap = panelMaxHeightPx(WINDOW, KEYBOARD, STATUS_BAR);
    expect(cap).toBe(437);
    // 真机收起态面板实高 593；键盘弹起后取 min(593, 上限)
    expect(keyboardUsableHeightPx(WINDOW, KEYBOARD) - Math.min(593, cap)).toBe(STATUS_BAR);
  });

  it('收起态：键盘矮到压不住 75% 时仍取 75%（不因键盘存在就缩）', () => {
    const { panelMaxHeightPx } = layout();
    expect(panelMaxHeightPx(1000, 100, 24)).toBe(750);
  });

  it('展开态：键盘收起仍留 48px 视觉锚点；弹起后同样收到可用高（锚点让位给可用区）', () => {
    const { expandedPanelMaxHeightPx } = layout();
    expect(expandedPanelMaxHeightPx(WINDOW, STATUS_BAR)).toBe(752);
    expect(expandedPanelMaxHeightPx(WINDOW, STATUS_BAR, 0)).toBe(752);
    expect(expandedPanelMaxHeightPx(WINDOW, STATUS_BAR, KEYBOARD)).toBe(437);
  });

  it('成对取证：整屏高口径必红 —— 593 高的面板顶边跑到状态栏上方（−109 < 47）', () => {
    const { panelMaxHeightPx, keyboardUsableHeightPx } = layout();
    const usable = keyboardUsableHeightPx(WINDOW, KEYBOARD);
    // 坏实现：上限恒 floor(视口高 × 0.75) = 635，完全不看键盘（= 本票现象）
    const brokenCap = (windowHeightPx) => Math.floor(windowHeightPx * 0.75);
    expect(brokenCap(WINDOW)).toBe(635);
    expect(usable - Math.min(593, brokenCap(WINDOW))).toBe(-109);
    expect(usable - Math.min(593, panelMaxHeightPx(WINDOW, KEYBOARD, STATUS_BAR))).toBe(STATUS_BAR);
  });
});
