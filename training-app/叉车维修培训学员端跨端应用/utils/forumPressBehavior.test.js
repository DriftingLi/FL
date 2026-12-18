/**
 * 论坛共享按压状态机的行为守护（#3306，父规格 #3305）
 *
 * 只跑纯 .uts（utils/utsHarness.loadUts），不测 UVUE 渲染，不测 CSS 字面量。
 * 覆盖：down → 按压；up / cancel → 退出；快速连点不残留；重复 up / cancel 幂等；down 后再次 down 仍按压。
 * 成对取证：把真源复制到临时目录并注入坏实现，断言同一组判据在坏实现上必红。
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { loadUts } = require('./utsHarness');

const PRESS_UTS = path.join(__dirname, 'forumPressState.uts');

function press() {
  const mod = loadUts(PRESS_UTS, {});
  expect(typeof mod.createPressState).toBe('function');
  return mod.createPressState();
}

describe('按压状态机（#3306）', () => {
  it('初始未按压', () => {
    const s = press();
    expect(s.isPressed()).toBe(false);
  });

  it('down → 按压态', () => {
    const s = press();
    expect(s.down()).toBe(true);
    expect(s.isPressed()).toBe(true);
  });

  it('down → up → 退出按压态', () => {
    const s = press();
    s.down();
    expect(s.up()).toBe(false);
    expect(s.isPressed()).toBe(false);
  });

  it('down → cancel（触摸被系统取消）→ 必须退出按压态（永久高亮红线）', () => {
    const s = press();
    s.down();
    expect(s.isPressed()).toBe(true);
    expect(s.cancel()).toBe(false);
    expect(s.isPressed()).toBe(false);
  });

  it('快速连点 down/up/down/up：两次 down 都在按压态，结束不残留', () => {
    const s = press();
    const seen = [];
    seen.push(s.down());
    expect(s.isPressed()).toBe(true);
    expect(s.up()).toBe(false);
    expect(s.isPressed()).toBe(false);
    seen.push(s.down());
    expect(s.isPressed()).toBe(true);
    expect(s.up()).toBe(false);
    expect(s.isPressed()).toBe(false);
    expect(seen).toEqual([true, true]);
  });

  it('up / cancel 后重复 up / cancel 幂等不抛', () => {
    const s = press();
    expect(s.up()).toBe(false);
    expect(s.cancel()).toBe(false);
    expect(s.isPressed()).toBe(false);
    s.down();
    expect(s.up()).toBe(false);
    expect(s.up()).toBe(false);
    expect(s.cancel()).toBe(false);
    expect(s.cancel()).toBe(false);
    expect(s.isPressed()).toBe(false);
  });

  it('down 后再次 down 仍为按压态（不翻转）', () => {
    const s = press();
    s.down();
    expect(s.down()).toBe(true);
    expect(s.isPressed()).toBe(true);
    s.cancel();
    expect(s.isPressed()).toBe(false);
    expect(s.cancel()).toBe(false);
  });

  it('多次 down 后一次 up 即恢复', () => {
    const s = press();
    s.down();
    s.down();
    expect(s.up()).toBe(false);
    expect(s.isPressed()).toBe(false);
  });

  it('各实例状态互相独立（不共享模块级布尔）', () => {
    const a = press();
    const b = press();
    a.down();
    expect(a.isPressed()).toBe(true);
    expect(b.isPressed()).toBe(false);
  });
});

describe('成对取证（必红）：同一组判据在注入坏实现上确实会红（#3306）', () => {
  /** 读真源 → 注入变异 → 落临时目录；锚点不在即红（变异必须真的进去了） */
  function mutatedCopy(replacements) {
    let src = fs.readFileSync(PRESS_UTS, 'utf8');
    for (const [from, to] of replacements) {
      expect([from, src.includes(from)]).toEqual([from, true]);
      src = src.split(from).join(to);
    }
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'forum-press-'));
    const file = path.join(dir, path.basename(PRESS_UTS));
    fs.writeFileSync(file, src);
    return file;
  }
  const loadModule = (replacements) => loadUts(mutatedCopy(replacements), {});
  const loadMutated = (replacements) => loadModule(replacements).createPressState();

  it('必不红 · 原样副本（不注入）与真源同结果 —— 红不是临时目录带来的', () => {
    const same = loadMutated([]);
    same.down();
    expect(same.isPressed()).toBe(true);
    expect(same.up()).toBe(false);
  });

  it('必红 · cancel 不退出（触摸被取消后仍保持 pressed）⇒「cancel → 必须退出」判据必然判红', () => {
    const broken = loadMutated([
      ['    function cancel() : boolean {\n        pressed = false', '    function cancel() : boolean {\n        pressed = pressed'],
    ]);
    broken.down();
    expect(broken.cancel()).toBe(true); // 真实现是 false
    expect(broken.isPressed()).toBe(true); // 真实现是 false；永久高亮坏实现
    expect(broken.isPressed() === false).toBe(false); // 真实现下「已退出」为 true
  });

  it('必红 · up 不清 pressed ⇒「up → 恢复」判据必然判红', () => {
    const broken = loadMutated([
      ['    function up() : boolean {\n        pressed = false', '    function up() : boolean {\n        pressed = pressed'],
    ]);
    broken.down();
    broken.up();
    expect(broken.isPressed()).toBe(true); // 真实现是 false
  });

  it('必红 · down 误写成翻转（连点下第二次就退出）⇒「两次 down 都 pressed」判据必然判红', () => {
    const broken = loadMutated([
      ['    function down() : boolean {\n        pressed = true', '    function down() : boolean {\n        pressed = !pressed'],
    ]);
    broken.down();
    expect(broken.down()).toBe(false); // 真实现是 true（连点不残留、不翻转）
  });

  it('必红 · 状态写成模块级共享 ⇒「各实例互相独立」判据必然判红', () => {
    const mod = loadModule([
      ['export function createPressState() : PressState {\n    let pressed : boolean = false', 'let sharedPressed : boolean = false\nexport function createPressState() : PressState {\n    let pressed : boolean = false'],
      ['    function down() : boolean {\n        pressed = true', '    function down() : boolean {\n        sharedPressed = true\n        pressed = true'],
      ['    function isPressed() : boolean {\n        return pressed', '    function isPressed() : boolean {\n        return sharedPressed'],
    ]);
    const first = mod.createPressState();
    const other = mod.createPressState();
    first.down();
    expect(other.isPressed()).toBe(true); // 真实现是 false（每实例独立）
    expect(loadModule([]).createPressState().isPressed()).toBe(false);
  });
});
