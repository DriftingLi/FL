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
const { loadUts, readText } = require('./utsHarness');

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
    let src = readText(PRESS_UTS);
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

/** #3308 评审修正：v-for 行内目标（回复里的 @提及 段、图片格）一次只亮被按的那一项。 */
describe('按 key 的按压组状态机（v-for 行内目标，一次只亮一项）', () => {
  function group() {
    const mod = loadUts(PRESS_UTS, {});
    expect(typeof mod.createPressGroupState).toBe('function');
    const g = mod.createPressGroupState();
    expect(g.pressedKey()).toBe('');
    return g;
  }

  it('downAt 亮被按的 key，其它 key 不同时高亮（共享单个布尔时这里必红）', () => {
    const g = group();
    expect(g.downAt('7:1')).toBe('7:1');
    expect(g.pressedKey()).toBe('7:1');
    expect(g.downAt('9:0')).toBe('9:0');
    expect(g.pressedKey()).toBe('9:0'); // 旧实现会是「两者都亮」
  });

  it('upAt 只清自己：A 抬起不影响已被 B 抢占的按压态', () => {
    const g = group();
    g.downAt('7:1');
    g.downAt('9:0');
    expect(g.upAt('7:1')).toBe('9:0');
    expect(g.pressedKey()).toBe('9:0');
    expect(g.upAt('9:0')).toBe('');
    expect(g.pressedKey()).toBe('');
  });

  it('cancelAt 只清自己；触摸被系统取消后不残留按压态', () => {
    const g = group();
    g.downAt('7:1');
    expect(g.cancelAt('7:1')).toBe('');
    expect(g.pressedKey()).toBe('');
    g.downAt('7:1');
    g.downAt('9:0');
    expect(g.cancelAt('7:1')).toBe('9:0');
    expect(g.cancelAt('9:0')).toBe('');
  });

  it('未按下时 up/cancel 幂等；重复 down 同一 key 不翻转；快速连点不残留', () => {
    const g = group();
    expect(g.upAt('x')).toBe('');
    expect(g.cancelAt('x')).toBe('');
    expect(g.downAt('x')).toBe('x');
    expect(g.downAt('x')).toBe('x');
    expect(g.upAt('x')).toBe('');
    expect(g.downAt('x')).toBe('x');
    expect(g.upAt('x')).toBe('');
  });

  it('各实例互相独立（不共享模块级 key）', () => {
    const a = group();
    const b = group();
    a.downAt('7:1');
    expect(a.pressedKey()).toBe('7:1');
    expect(b.pressedKey()).toBe('');
  });

  it('必红：upAt 无条件清空（不比对 key）⇒「A 抬起不影响 B」判据判红', () => {
    const src = readText(PRESS_UTS).replace('        if (pressedKey == key) pressedKey = \'\'\n        return pressedKey\n    }\n\n    function cancelAt', '        pressedKey = \'\'\n        return pressedKey\n    }\n\n    function cancelAt');
    expect(src.includes('function upAt(key : string) : string {\n        pressedKey = \'\'')).toBe(true);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'forum-press-group-'));
    const file = path.join(dir, path.basename(PRESS_UTS));
    fs.writeFileSync(file, src);
    const g = loadUts(file, {}).createPressGroupState();
    g.downAt('7:1');
    g.downAt('9:0');
    expect(g.upAt('7:1')).toBe(''); // 真实现是 9:0
  });

  it('必红：cancelAt 写成空壳 ⇒「触摸取消退出」判据判红', () => {
    const src = readText(PRESS_UTS).replace('    function cancelAt(key : string) : string {\n        if (pressedKey == key) pressedKey = \'\'', '    function cancelAt(key : string) : string {\n        if (pressedKey == key) pressedKey = pressedKey');
    expect(src.includes('function cancelAt(key : string) : string {\n        if (pressedKey == key) pressedKey = pressedKey')).toBe(true);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'forum-press-group-'));
    const file = path.join(dir, path.basename(PRESS_UTS));
    fs.writeFileSync(file, src);
    const g = loadUts(file, {}).createPressGroupState();
    g.downAt('7:1');
    expect(g.cancelAt('7:1')).toBe('7:1'); // 真实现是空串
  });
});
