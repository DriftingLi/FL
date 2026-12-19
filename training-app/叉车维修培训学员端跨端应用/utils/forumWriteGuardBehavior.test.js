/**
 * 论坛写操作去抖守卫 · 行为级测试（#3311，父规格 #3305）
 *
 * 纯 .uts 真执行（utils/utsHarness.loadUts，无 Vue / uni / 计时器）。
 * 覆盖：窗口边界（300ms 恰好放行）、连点只触发一次、loading 置位/复位、
 * 失败路径复位、窗口内首请求已结束仍拦、窗口后恢复、独立实例隔离、幂等 finish。
 * 成对取证：临时变异副本上同一组判据必红。
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { loadUts, readText } = require('./utsHarness');

const GUARD_UTS = path.join(__dirname, 'forumWriteGuard.uts');

function guard(opts) {
  const mod = loadUts(GUARD_UTS, {});
  expect(typeof mod.createForumWriteGuard).toBe('function');
  return mod.createForumWriteGuard(opts);
}

describe('去抖窗口边界（#3311）', () => {
  it('首次接受后 loading=true；窗口内（0..299ms）连点一律拒绝且不重置窗口', () => {
    const g = guard(300);
    expect(g.isLoading()).toBe(false);
    expect(g.tryStart(1000)).toBe(true);
    expect(g.isLoading()).toBe(true);
    for (const now of [1000, 1100, 1299]) {
      expect(g.tryStart(now)).toBe(false);
    }
    g.finish();
    expect(g.isLoading()).toBe(false);
  });
  it('300ms 恰好是允许边界：窗口过期且首请求已结束 ⇒ 再次接受', () => {
    const g = guard(300);
    expect(g.tryStart(1000)).toBe(true);
    g.finish();
    expect(g.tryStart(1299)).toBe(false);
    expect(g.tryStart(1300)).toBe(true);
    expect(g.isLoading()).toBe(true);
  });
  it('超过 300ms 后恢复可触发（多次点击不累积/不重开窗口）', () => {
    const g = guard(300);
    expect(g.tryStart(0)).toBe(true);
    g.finish();
    for (let i = 1; i <= 5; i++) expect(g.tryStart(i)).toBe(false);
    expect(g.tryStart(300)).toBe(true);
    g.finish();
  });
  it('窗口内即使首请求已结束仍拒绝（in-flight 闸之外的独立窗口闸）', () => {
    const g = guard(300);
    expect(g.tryStart(5000)).toBe(true);
    g.finish();
    expect(g.isLoading()).toBe(false);
    expect(g.tryStart(5001)).toBe(false);
    expect(g.tryStart(5299)).toBe(false);
    expect(g.isLoading()).toBe(false);
  });
  it('窗口过期后上一请求仍 in-flight ⇒ 仍阻断，且不接受新请求也不重开窗口', () => {
    const g = guard(300);
    expect(g.tryStart(100)).toBe(true);
    expect(g.tryStart(150)).toBe(false);
    expect(g.tryStart(400)).toBe(false);
    expect(g.isLoading()).toBe(true);
    expect(g.finish()).toBe(true);
    expect(g.isLoading()).toBe(false);
    expect(g.tryStart(400)).toBe(true);
  });
  it('默认窗口为 300ms', () => {
    const g = guard();
    expect(g.windowMs).toBe(300);
    expect(g.tryStart(0)).toBe(true);
    g.finish();
    expect(g.tryStart(299)).toBe(false);
    expect(g.tryStart(300)).toBe(true);
  });
  it('remainingMs 指示窗口剩余；窗口外为 0', () => {
    const g = guard(300);
    expect(g.remainingMs(1000)).toBe(0);
    expect(g.tryStart(1000)).toBe(true);
    expect(g.remainingMs(1000)).toBe(300);
    expect(g.remainingMs(1100)).toBe(200);
    expect(g.remainingMs(1300)).toBe(0);
    expect(g.remainingMs(9999)).toBe(0);
    g.finish();
  });
});

describe('loading 与失败/幂等 finish（#3311）', () => {
  it('接受即 loading=true，成功 finish 后恢复 false', () => {
    const g = guard(300);
    expect(g.tryStart(0)).toBe(true);
    expect(g.isLoading()).toBe(true);
    expect(g.finish()).toBe(true);
    expect(g.isLoading()).toBe(false);
  });
  it('失败路径：调用方在 catch/finally 调 finish ⇒ loading=false；finish 幂等', () => {
    const g = guard(300);
    expect(g.tryStart(0)).toBe(true);
    expect(g.finish()).toBe(true);
    expect(g.finish()).toBe(false);
    expect(g.finish()).toBe(false);
    expect(g.isLoading()).toBe(false);
  });
  it('窗口内重复点击不改变 loading 状态，finish 后仍受窗口保护', () => {
    const g = guard(300);
    expect(g.tryStart(0)).toBe(true);
    expect(g.finish()).toBe(true);
    expect(g.tryStart(100)).toBe(false);
    expect(g.isLoading()).toBe(false);
    expect(g.finish()).toBe(false);
  });
  it('未开始时 finish 幂等，不产生 loading', () => {
    const g = guard(300);
    expect(g.finish()).toBe(false);
    expect(g.isLoading()).toBe(false);
  });
  it('被拒绝的点击不置 loading、不发起请求（调用方以 tryStart 返回值决定是否发）', () => {
    const g = guard(300);
    expect(g.tryStart(0)).toBe(true);
    g.finish();
    expect(g.tryStart(10)).toBe(false);
    expect(g.isLoading()).toBe(false);
  });
});

describe('独立写操作互不干扰（#3311）', () => {
  it('两个实例各自的窗口与 loading 独立', () => {
    const a = guard(300);
    const b = guard(300);
    expect(a.tryStart(0)).toBe(true);
    expect(a.isLoading()).toBe(true);
    expect(b.isLoading()).toBe(false);
    expect(b.tryStart(0)).toBe(true);
    a.finish();
    expect(a.tryStart(10)).toBe(false);
    expect(b.tryStart(10)).toBe(false);
    expect(a.isLoading()).toBe(false);
    expect(b.isLoading()).toBe(true);
  });
  it('不同操作串行：a 的窗口不挡 b 的首次触发', () => {
    const post = guard(300);
    const reply = guard(300);
    expect(post.tryStart(100)).toBe(true);
    expect(reply.tryStart(100)).toBe(true);
    expect(post.tryStart(100)).toBe(false);
    expect(reply.tryStart(100)).toBe(false);
  });
});

describe('成对取证（必红）：判据在坏实现上确实会红（#3311）', () => {
  function mutatedCopy(replacements) {
    let src = readText(GUARD_UTS);
    for (const [from, to] of replacements) {
      expect([from, src.includes(from)]).toEqual([from, true]);
      src = src.split(from).join(to);
    }
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'forum-write-guard-'));
    const file = path.join(dir, 'forumWriteGuard.uts');
    fs.writeFileSync(file, src);
    return file;
  }
  const loadMutated = (replacements) => loadUts(mutatedCopy(replacements), {}).createForumWriteGuard(300);
  it('必不红（对照）：原样副本与真源同结果', () => {
    const g = loadMutated([]);
    expect(g.tryStart(0)).toBe(true);
    g.finish();
    expect(g.tryStart(299)).toBe(false);
    expect(g.tryStart(300)).toBe(true);
  });
  it('必红 · 边界比较改成 <= 少放 1ms ⇒ 300ms 恰好放行判据必红', () => {
    const broken = loadMutated([['if (elapsed < windowMs) return false', 'if (elapsed <= windowMs) return false']]);
    broken.tryStart(0);
    broken.finish();
    expect(broken.tryStart(300)).toBe(false); // 真实现是 true
  });
  it('必红 · finish 不复位 loading ⇒ 成功后恢复判据必红', () => {
    const broken = loadMutated([['inFlight = false', 'inFlight = inFlight']]);
    broken.tryStart(0);
    broken.finish();
    expect(broken.isLoading()).toBe(true); // 真实现是 false
  });
  it('必红 · 去掉 in-flight 闸（窗口外仍允许）⇒ 窗口外仍阻断在飞判据必红', () => {
    const broken = loadMutated([['if (inFlight) return false', 'if (false) return false']]);
    broken.tryStart(0);
    expect(broken.tryStart(500)).toBe(true); // 真实现是 false
  });
});
