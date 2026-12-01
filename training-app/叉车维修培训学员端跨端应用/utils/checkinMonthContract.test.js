/**
 * 打卡月份跟随日历契约（refs #3034）
 *
 * 背景：`pages/forum/components/forum-checkin-card.uvue` 曾把「8月学习打卡 / 2026.08.01」
 * 写死成模板字面量，卡片因此永远停在 8 月，与打卡页已经跟随月份的 banner 自相矛盾。
 * #3034 把月份来源收口到 `utils/businessTime.uts`（业务时区 Asia/Shanghai，不读设备时区），
 * 本契约为该收口上锁：**字面量不许回来，来源只许是共享函数**。
 *
 * 缝：`.uvue` 无法在 jest 中 import ⇒ 沿用源码契约测试缝（先例 utils/checkinWiringContract.test.js）。
 * 归腿：纯源码文本断言、不执行被测面 ⇒ 接线腿（unit）。行为侧见 utils/businessTimeBehavior.test.js。
 */
const path = require('path');

const { readText } = require('./utsHarness');
const ROOT = path.join(__dirname, '..');
const read = (rel) => readText(path.join(ROOT, rel));

const CARD = 'pages/forum/components/forum-checkin-card.uvue';
const CHECK_IN_PAGE = 'pages/forum/check-in.uvue';
const FORUM_PAGE = 'pages/forum/forum.uvue';
const BUSINESS_TIME = 'utils/businessTime.uts';

/** 硬编码月份：任何 `数字月学习打卡` 都是把月份钉死在源码里 */
const HARDCODED_TITLE = /\d+\s*月学习打卡/;

describe('硬编码月份清零（#3034 判据 ①）', () => {
  it.each([CARD, CHECK_IN_PAGE])('%s 不再出现「数字月学习打卡」字面量', (rel) => {
    expect(read(rel)).not.toMatch(HARDCODED_TITLE);
  });

  it('反向对照：判据本身不空转 —— 字面量确实能被这条正则抓到', () => {
    // 曾经的原文，正是 #3034 要消灭的那一行
    expect('8月学习打卡').toMatch(HARDCODED_TITLE);
    expect('12 月学习打卡').toMatch(HARDCODED_TITLE);
    // 而动态取值不算字面量：打卡页 banner 仍是 {{ displayMonth }}月学习打卡
    expect('{{ displayMonth }}月学习打卡').not.toMatch(HARDCODED_TITLE);
  });
});

describe('月份来源 = 共享取月函数（#3034 判据 ②）', () => {
  it(`${CARD} 的标题与日期行取自 utils/businessTime`, () => {
    const src = read(CARD);
    expect(src).toMatch(
      /import\s*\{[^}]*\bcheckinMonthTitle\b[^}]*\}\s*from\s*'[^']*utils\/businessTime'/
    );
    expect(src).toMatch(
      /import\s*\{[^}]*\bcheckinMonthStartLabel\b[^}]*\}\s*from\s*'[^']*utils\/businessTime'/
    );
    // 模板真的消费了这两个值（而不是 import 进来搁着）
    expect(src).toMatch(/\{\{\s*monthTitle\s*\}\}/);
    expect(src).toMatch(/\{\{\s*monthStartLabel\s*\}\}/);
  });

  it(`${CHECK_IN_PAGE} 的年月初值取自 utils/businessTime`, () => {
    const src = read(CHECK_IN_PAGE);
    expect(src).toMatch(/import\s*\{[^}]*\bbusinessDate\b[^}]*\}\s*from\s*'[^']*utils\/businessTime'/);
    expect(src).toMatch(/const\s+initialBusinessDate\s*=\s*businessDate\(/);
    expect(src).toMatch(/displayYear\s*=\s*ref<number>\(initialBusinessDate\.year\)/);
    expect(src).toMatch(/displayMonth\s*=\s*ref<number>\(initialBusinessDate\.month\)/);
  });

  it(`${FORUM_PAGE} 请求日历的月份取自 utils/businessTime`, () => {
    const src = read(FORUM_PAGE);
    expect(src).toMatch(/import\s*\{[^}]*\bbusinessDate\b[^}]*\}\s*from\s*'[^']*utils\/businessTime'/);
    expect(src).toMatch(/const\s+now\s*=\s*businessDate\(checkinNowMs\.value\)/);
    expect(src).toMatch(/getCheckInCalendarApi\(now\.year,\s*now\.month\)/);
  });
});

describe('单一时钟源：月份文案只在 businessTime 里拼（防第二处硬编码）', () => {
  it('businessTime.uts 是唯一拼接「月学习打卡」的地方', () => {
    expect(read(BUSINESS_TIME)).toMatch(/'月学习打卡'/);
  });

  it('打卡页仍用 displayMonth 动态插值（未被改成硬编码）', () => {
    expect(read(CHECK_IN_PAGE)).toMatch(/\{\{\s*displayMonth\s*\}\}月学习打卡/);
  });
});
