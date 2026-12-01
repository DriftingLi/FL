/**
 * 打卡「今天 / 本月」业务时区判定 · **行为级**测试（#3034）
 *
 * 为什么是行为而不是源码文本：本票唯一真正要证明的事是「**设备时区改了，结果不变**」。
 * 源码契约测试只能证明「某个字面量出现过」，证明不了 UTC-5 的机器上取到的是上海的日期。
 *
 * 缝：`utils/utsHarness.js` 的 `loadUts` 把 `.uts` 去类型后当 JS 执行；`utils/businessTime.uts`
 * 故意做成**零运行期依赖**（无 import），因此注入空绑定即可。
 *
 * 口径**与检出平台无关**：期望值由 `Date.UTC` 现算（正交真源，独立于被测实现），
 * 不写死时间戳、不读工作树真源。
 *
 * 设备时区那组用 `process.env.TZ` 现切（Node 允许运行期改，实测 v24 生效）：
 * 断言的是「同一毫秒在 NY / 东京 / UTC 下给出同一个业务日期」——这正是 #3034 的
 * 「10 月显示 10 月」在跨时区设备上仍然成立的充分条件。
 */
const path = require('path');
const { execFileSync } = require('node:child_process');

const { loadUts } = require('./utsHarness');

const BUSINESS_TIME_UTS = path.join(__dirname, 'businessTime.uts');

/** 每次取一个**全新模块实例**（模块级常量幂等，互不串） */
const bt = () => loadUts(BUSINESS_TIME_UTS, {});

const MINUTE = 60000;

/** 北京时间某刻 → epoch 毫秒（用 Date.UTC 表达，避免宿主时区参与） */
const beijing = (y, mo, d, h = 0, mi = 0) => Date.UTC(y, mo - 1, d, h - 8, mi);

describe('businessDate：毫秒 → 业务时区（Asia/Shanghai）年月日', () => {
  const { businessDate } = bt();

  it('已知锚点：北京时间整点 / 零点 / 月末', () => {
    expect(businessDate(beijing(2026, 8, 1, 10, 0))).toEqual({ year: 2026, month: 8, day: 1 });
    expect(businessDate(beijing(2026, 10, 31, 23, 59))).toEqual({ year: 2026, month: 10, day: 31 });
    expect(businessDate(beijing(2026, 11, 1, 0, 0))).toEqual({ year: 2026, month: 11, day: 1 });
    expect(businessDate(beijing(2027, 1, 1, 0, 0))).toEqual({ year: 2027, month: 1, day: 1 });
  });

  it('跨零点边界逐秒对账：北京 10-31 23:59:59 仍是 10 月，11-01 00:00:00 翻到 11 月', () => {
    const cutoff = Date.UTC(2026, 9, 31, 16, 0, 0); // 北京 11-01 00:00:00
    expect(businessDate(cutoff - 1000).month).toBe(10);
    expect(businessDate(cutoff - 1000).day).toBe(31);
    expect(businessDate(cutoff).month).toBe(11);
    expect(businessDate(cutoff).day).toBe(1);
  });

  it('与正交真源对账：全月每一天的日期键 == 按 UTC+8 手算的那一天', () => {
    for (let day = 1; day <= 31; day++) {
      const ms = beijing(2026, 10, day, 12, 0);
      expect(businessDate(ms)).toEqual({ year: 2026, month: 10, day: day });
    }
  });

  it('负时刻与 epoch 原点也不越界（floor 而非截断）', () => {
    expect(businessDate(0)).toEqual({ year: 1970, month: 1, day: 1 });
    expect(businessDate(-8 * 3600000 - 1)).toEqual({ year: 1969, month: 12, day: 31 });
  });
});

describe('设备时区无关：换宿主时区不改结果（#3034 决策 3/7 的充分条件）', () => {
  /**
   * 为什么不在本进程里改 `process.env.TZ`：jest 的 worker 在启动时就固定了时区解释，
   * 进程内改环境变量对 `Date` 不生效（实测：改完 `getMonth()` 仍是上海），那样的断言
   * 只会**看起来**验证了跨时区，实际什么都没验证。⇒ 起一个**真子进程**，把 TZ 放进
   * 它的环境变量（进程启动前就位，必然生效），在子进程里对账。
   */
  const runUnderTz = (tz, script) => {
    const out = execFileSync(process.execPath, ['-e', script], {
      cwd: __dirname,
      env: { ...process.env, TZ: tz },
      encoding: 'utf8',
    });
    return JSON.parse(out.trim());
  };

  /** 子进程脚本：同一毫秒在「设备时区」与「业务时区」下的两种读法各取一次 */
  const probeScript = (ms) => `
    const path = require('path');
    const { loadUts } = require('./utsHarness');
    const bt = loadUts(path.join(__dirname, 'businessTime.uts'), {});
    const ms = ${ms};
    process.stdout.write(JSON.stringify({
      deviceMonth: new Date(ms).getMonth() + 1,
      deviceDay: new Date(ms).getDate(),
      business: bt.businessDate(ms),
      todayKey: bt.businessTodayKey(ms),
      title: bt.checkinMonthTitle(ms),
      label: bt.checkinMonthStartLabel(ms),
    }));
  `;

  // 北京 2026-11-01 00:30 = 纽约 2026-10-31 12:30 —— 双侧都跨月，最能暴露设备时区偏差
  const MS = Date.UTC(2026, 10, 1, 0, 30) - 8 * 3600000;

  it('纽约（UTC-5）：设备读成 10-31，业务读成 11-01', () => {
    const r = runUnderTz('America/New_York', probeScript(MS));
    expect(r.deviceMonth).toBe(10);
    expect(r.deviceDay).toBe(31);
    expect(r.business).toEqual({ year: 2026, month: 11, day: 1 });
    expect(r.todayKey).toBe('2026-11-01');
    expect(r.title).toBe('11月学习打卡');
    expect(r.label).toBe('2026.11.01');
  });

  it('东京（UTC+9）/ 基里巴斯（UTC+14）/ UTC：设备读法各不相同，业务读法逐字一致', () => {
    const expected = {
      business: { year: 2026, month: 11, day: 1 },
      todayKey: '2026-11-01',
      title: '11月学习打卡',
      label: '2026.11.01',
    };
    const deviceMonths = [];
    for (const tz of ['Asia/Tokyo', 'Pacific/Kiritimati', 'UTC', 'Asia/Shanghai']) {
      const r = runUnderTz(tz, probeScript(MS));
      deviceMonths.push(r.deviceMonth);
      expect(r.business).toEqual(expected.business);
      expect(r.todayKey).toBe(expected.todayKey);
      expect(r.title).toBe(expected.title);
      expect(r.label).toBe(expected.label);
    }
    // 反向对照：这四台「设备」读出来的月份确实不是同一个值 —— 证明上面的循环不是空转
    expect(new Set(deviceMonths).size).toBeGreaterThan(1);
  });
});

describe('日期键与展示文案', () => {
  const { businessTodayKey, businessMonthKey, checkinMonthTitle, checkinMonthStartLabel } = bt();

  it('日期键零填充，与后端 days[].date 同格式', () => {
    expect(businessTodayKey(beijing(2026, 1, 5, 9, 0))).toBe('2026-01-05');
    expect(businessMonthKey(beijing(2026, 1, 5, 9, 0))).toBe('2026-01');
    expect(businessMonthKey(beijing(2026, 11, 1, 0, 0))).toBe('2026-11');
  });

  it('卡片标题「N月学习打卡」不带年份（跨年也如此，年份由日期行承担）', () => {
    expect(checkinMonthTitle(beijing(2026, 10, 15, 12, 0))).toBe('10月学习打卡');
    expect(checkinMonthTitle(beijing(2026, 11, 1, 0, 0))).toBe('11月学习打卡');
    expect(checkinMonthTitle(beijing(2027, 1, 1, 0, 0))).toBe('1月学习打卡');
  });

  it('日期行恒为当月 1 号，格式 YYYY.MM.01，不随日变化', () => {
    expect(checkinMonthStartLabel(beijing(2026, 10, 1, 0, 0))).toBe('2026.10.01');
    expect(checkinMonthStartLabel(beijing(2026, 10, 15, 12, 0))).toBe('2026.10.01');
    expect(checkinMonthStartLabel(beijing(2026, 10, 31, 23, 59))).toBe('2026.10.01');
    expect(checkinMonthStartLabel(beijing(2026, 11, 1, 0, 0))).toBe('2026.11.01');
  });

  it('北京时间 23:59 与次日 00:01 跨月：标题与日期行同一帧内一起翻', () => {
    const before = beijing(2026, 10, 31, 23, 59);
    const after = before + 2 * MINUTE;
    expect(checkinMonthTitle(before) + '|' + checkinMonthStartLabel(before)).toBe('10月学习打卡|2026.10.01');
    expect(checkinMonthTitle(after) + '|' + checkinMonthStartLabel(after)).toBe('11月学习打卡|2026.11.01');
  });
});
