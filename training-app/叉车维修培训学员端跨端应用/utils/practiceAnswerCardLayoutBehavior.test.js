/**
 * 答题卡弹层宫格高度（#3043）· **行为级**测试
 *
 * 为什么是行为而不是源码文本：票面验收写的是「30 题能滚到最后一行、标题与交卷不滚走、
 * 100+ 题不塌、个位数题不拉伸、375/390/414 不溢出」—— 这些取决于高度**算出来是多少**，
 * 而不是 .uvue 里出现过 max-height 字样。断言样式文本是接线守护（见 docs/agents/guards.md），
 * 把比例或列数改坏它照样绿。
 *
 * 缝：utils/utsHarness.js 的 loadUts 真执行 utils/practiceAnswerCardLayout.uts
 * （先例 replyPanelLayoutBehavior）。
 *
 * **成对取证**（③ 判据③）：末组用「不取小 / 不取整 / 不夹窗口 / 写死 px」的坏实现证明判据有牙。
 */
const path = require('path');
const { loadUts } = require('./utsHarness');

const LAYOUT_UTS = path.join(__dirname, 'practiceAnswerCardLayout.uts');

const layout = () => loadUts(LAYOUT_UTS, {});

describe('#3043 弹层封顶高度 = 窗口高 75%（向下取整）', () => {
  it('常见屏档的封顶值：800→600、801→600、667→500、1000→750', () => {
    const { answerCardSheetMaxHeightPx } = layout();
    expect(answerCardSheetMaxHeightPx(800)).toBe(600);
    // 600.75 向下取整：宁可少 1px 也不越过窗口七成半
    expect(answerCardSheetMaxHeightPx(801)).toBe(600);
    expect(answerCardSheetMaxHeightPx(667)).toBe(500);   // 500.25
    expect(answerCardSheetMaxHeightPx(1000)).toBe(750);
  });

  it('比例常量是 0.75（与 forum-reply-panel 的面板上限同档）', () => {
    const { ANSWER_CARD_SHEET_RATIO } = layout();
    expect(ANSWER_CARD_SHEET_RATIO).toBe(0.75);
  });

  it('窗口高取不到（0 / 负数）时返回 0，不产出负数高度', () => {
    const { answerCardSheetMaxHeightPx } = layout();
    expect(answerCardSheetMaxHeightPx(0)).toBe(0);
    expect(answerCardSheetMaxHeightPx(-100)).toBe(0);
  });
});

describe('#3043 矮窗口兜底：封顶不高于窗口、不低于下限', () => {
  it('窗口高 400（75% = 300 < 下限 320）⇒ 抬到下限 320，仍矮于窗口', () => {
    const { answerCardSheetMaxHeightPx, ANSWER_CARD_SHEET_MIN_PX } = layout();
    expect(ANSWER_CARD_SHEET_MIN_PX).toBe(320);
    expect(answerCardSheetMaxHeightPx(400)).toBe(320);
  });

  it('窗口本身比下限还矮（300）⇒ 取窗口高，绝不把标题推出屏幕外', () => {
    const { answerCardSheetMaxHeightPx } = layout();
    expect(answerCardSheetMaxHeightPx(300)).toBe(300);
    expect(answerCardSheetMaxHeightPx(320)).toBe(320);
  });
});

describe('#3043 宫格可视上限 = 封顶 − 标题行/底条/内距（rpx 随屏宽换算）', () => {
  it('375 宽、无底部安全区：chrome 352rpx = 176px；667 窗口 ⇒ 500 − 176 = 324', () => {
    const { answerCardGridMaxHeightPx, ANSWER_CARD_SHEET_CHROME_RPX } = layout();
    expect(ANSWER_CARD_SHEET_CHROME_RPX).toBe(352);
    expect(answerCardGridMaxHeightPx(667, 375, 0)).toBe(324);
    expect(answerCardGridMaxHeightPx(800, 375, 0)).toBe(424);
  });

  it('414 宽：chrome 352rpx = 194px（不按 375 的 px 硬算，封顶值随屏宽收窄）', () => {
    const { answerCardGridMaxHeightPx } = layout();
    // 352 * 414 / 750 = 194.3 → floor 194
    expect(answerCardGridMaxHeightPx(667, 414, 0)).toBe(306);
    expect(answerCardGridMaxHeightPx(667, 414, 0)).toBeLessThan(answerCardGridMaxHeightPx(667, 375, 0));
  });

  it('底部安全区（home indicator）一并扣掉：bottomInset 34rpx ⇒ 宫格再少 17px（375 宽）', () => {
    const { answerCardGridMaxHeightPx } = layout();
    // (352 + 34) * 375 / 750 = 193 → 500 − 193 = 307
    expect(answerCardGridMaxHeightPx(667, 375, 34)).toBe(307);
    expect(answerCardGridMaxHeightPx(667, 375, 34)).toBeLessThan(answerCardGridMaxHeightPx(667, 375, 0));
  });

  it('尺寸取不到或窗口过矮时不产出负数高度', () => {
    const { answerCardGridMaxHeightPx } = layout();
    expect(answerCardGridMaxHeightPx(0, 375, 0)).toBe(0);
    expect(answerCardGridMaxHeightPx(667, 0, 0)).toBe(0);
    expect(answerCardGridMaxHeightPx(200, 375, 0)).toBe(24);
    expect(answerCardGridMaxHeightPx(100, 375, 0)).toBe(0);
  });
});

describe('#3043 宫格定高 = min(内容高, 可视上限)：题少收短、题多封顶', () => {
  // 375 逻辑宽 ⇒ 1rpx = 0.5px；每行 120rpx = 60px；五列
  it('30 题（6 行 360px）超过 324 上限 ⇒ 停在 324（此时才有确定高度可滚）', () => {
    const { answerCardGridHeightPx } = layout();
    expect(answerCardGridHeightPx(30, 375, 667, 0)).toBe(324);
  });

  it('个位数题（1 / 2 / 5 / 7）按内容收短，不被拉伸成一整屏', () => {
    const { answerCardGridHeightPx } = layout();
    expect(answerCardGridHeightPx(1, 375, 667, 0)).toBe(60);   // 1 行
    expect(answerCardGridHeightPx(2, 375, 667, 0)).toBe(60);   // 1 行
    expect(answerCardGridHeightPx(5, 375, 667, 0)).toBe(60);   // 恰好 1 行，不多给空行
    expect(answerCardGridHeightPx(7, 375, 667, 0)).toBe(120);  // 2 行
  });

  it('100+ 题不塌：宫格停在封顶值，不随题数继续变高', () => {
    const { answerCardGridHeightPx, answerCardGridMaxHeightPx } = layout();
    const cap = answerCardGridMaxHeightPx(667, 375, 0);
    expect(answerCardGridHeightPx(100, 375, 667, 0)).toBe(cap);
    expect(answerCardGridHeightPx(1000, 375, 667, 0)).toBe(cap);
    expect(answerCardGridHeightPx(100, 375, 667, 0)).toBe(answerCardGridHeightPx(30, 375, 667, 0));
  });

  it('三档逻辑宽（375 / 390 / 414）都算出确定高度且不超上限（不溢出）', () => {
    const { answerCardGridHeightPx, answerCardGridMaxHeightPx } = layout();
    for (const width of [375, 390, 414]) {
      const cap = answerCardGridMaxHeightPx(667, width, 0);
      const h = answerCardGridHeightPx(30, width, 667, 0);
      expect(h).toBeGreaterThan(0);
      expect(h).toBeLessThanOrEqual(cap);
      // 30 题 6 行在任何一档都超过可视上限 ⇒ 一律封顶（封顶值随屏宽收窄，仍不溢出）
      expect(h).toBe(cap);
    }
  });

  it('题数为 0 或宽度取不到时返回 0（不渲染宫格）', () => {
    const { answerCardGridHeightPx } = layout();
    expect(answerCardGridHeightPx(0, 375, 667, 0)).toBe(0);
    expect(answerCardGridHeightPx(30, 0, 667, 0)).toBe(0);
  });
});

describe('成对取证：五条判据都有牙（坏实现必红）', () => {
  it('不取小的坏实现 ⇒ 30 题给出 360，越过 324 上限（弹层被撑出屏幕）', () => {
    const { answerCardGridHeightPx } = layout();
    const broken = (count, width) => Math.floor(Math.floor((count + 4) / 5) * 120 * width / 750);
    expect(broken(30, 375)).toBe(360);
    expect(answerCardGridHeightPx(30, 375, 667, 0)).toBe(324);
    expect(broken(30, 375)).not.toBe(answerCardGridHeightPx(30, 375, 667, 0));
  });

  it('chrome 写死 px（不随屏宽换算）的坏实现 ⇒ 414 档给出 324，比真值多 18px 而溢出', () => {
    const { answerCardGridMaxHeightPx } = layout();
    const broken = (windowHeightPx) => Math.floor(windowHeightPx * 0.75) - 176;
    expect(broken(667)).toBe(324);
    expect(answerCardGridMaxHeightPx(667, 414, 0)).toBe(306);
    expect(broken(667)).not.toBe(answerCardGridMaxHeightPx(667, 414, 0));
  });

  it('忽略底部安全区的坏实现 ⇒ 375 宽 + 34rpx 安全区时给出 324，把末行压到 home indicator 下', () => {
    const { answerCardGridMaxHeightPx } = layout();
    const broken = (windowHeightPx, windowWidthPx) => Math.floor(windowHeightPx * 0.75) - Math.floor(352 * windowWidthPx / 750);
    expect(broken(667, 375)).toBe(324);
    expect(answerCardGridMaxHeightPx(667, 375, 34)).toBe(307);
    expect(broken(667, 375)).not.toBe(answerCardGridMaxHeightPx(667, 375, 34));
  });

  it('不向下取整的坏实现 ⇒ 801 档给出 600.75，被整数断言抓红', () => {
    const { answerCardSheetMaxHeightPx } = layout();
    const broken = (windowHeightPx) => windowHeightPx * 0.75;
    expect(broken(801)).toBe(600.75);
    expect(answerCardSheetMaxHeightPx(801)).toBe(600);
    expect(broken(801)).not.toBe(answerCardSheetMaxHeightPx(801));
  });

  it('不兜下限的坏实现 ⇒ 400 档只给 300，装不下标题行 + 一行宫格 + 交卷键', () => {
    const { answerCardSheetMaxHeightPx } = layout();
    const broken = (windowHeightPx) => (windowHeightPx <= 0 ? 0 : Math.floor(windowHeightPx * 0.75));
    expect(broken(400)).toBe(300);
    expect(answerCardSheetMaxHeightPx(400)).toBe(320);
    expect(answerCardSheetMaxHeightPx(400)).toBeGreaterThan(broken(400));
  });

  it('不夹窗口的坏实现 ⇒ 300 档给出下限 320，弹层高过窗口、标题被推出屏幕', () => {
    const { answerCardSheetMaxHeightPx, ANSWER_CARD_SHEET_MIN_PX } = layout();
    const broken = () => ANSWER_CARD_SHEET_MIN_PX;
    expect(broken(300)).toBe(320);
    expect(answerCardSheetMaxHeightPx(300)).toBe(300);
    expect(answerCardSheetMaxHeightPx(300)).toBeLessThan(broken(300));
  });
});
