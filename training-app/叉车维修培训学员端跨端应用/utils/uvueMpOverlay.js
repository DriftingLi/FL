/**
 * MP 覆盖层（#3164 / ADR-0082）—— `<style>` 内 `/* #ifdef MP-WEIXIN *\/` 段的切分与剥离。
 *
 * 为什么需要它：适老化字号跟随把「值」留在原 rpx 声明里（App 分支的事实源），把「跟随斜率」
 * 叠成同 class 的 calc 覆盖层放进 MP 条件编译段。于是同一个 class 在**源码**里有两条
 * font-size 声明 —— 只看源码的「禁 calc」类契约会把合法覆盖层判红。
 *
 * 口径：**MP 覆盖层是唯一允许出现 calc() 的位置**。剥离后再判「禁 calc」既保住原判据的牙
 * （覆盖层之外的 calc 仍然判红），又不会把本机制的写法当成违规。
 *
 * 与 ADR-0082 的分工：那段注释解释「为什么 calc 只能待在 MP 分支」（App 编译器
 * `supported values are: number|pixel`）；本文件只做文本切分，不判语义。
 */
'use strict';

/** 覆盖层开标记（块注释形态；行首缩进不计） */
const MP_OPEN = /\/\*\s*#ifdef\s+MP-WEIXIN\s*\*\//;
/** 覆盖层闭标记 */
const MP_CLOSE = /\/\*\s*#endif\s*\*\//;

/**
 * 纯函数：文本 → `{ base, overlay }`。
 * - `base`：所有 MP 覆盖层段被抹掉的文本（保留等量换行，行号不漂）；
 * - `overlay`：所有覆盖层段**内容**的拼接（不含开闭标记）。
 * 没有闭合标记时按「到文末」处理（宁可多剥，不静默放过半开段）。
 */
function splitMpOverlay(text) {
  const src = String(text);
  const base = [];
  const overlay = [];
  let i = 0;
  while (i < src.length) {
    const open = src.slice(i).search(MP_OPEN);
    if (open < 0) {
      base.push(src.slice(i));
      break;
    }
    const openAt = i + open;
    base.push(src.slice(i, openAt));
    const afterOpen = src.indexOf('*/', openAt) + 2;
    const closeRel = src.slice(afterOpen).search(MP_CLOSE);
    const closeAt = closeRel < 0 ? src.length : afterOpen + closeRel;
    overlay.push(src.slice(afterOpen, closeAt));
    // 行号对齐：段内换行原样补回 base
    base.push('\n'.repeat((src.slice(openAt, closeAt).match(/\n/g) || []).length));
    i = closeRel < 0 ? src.length : src.indexOf('*/', closeAt) + 2;
  }
  return { base: base.join(''), overlay: overlay.join('\n') };
}

/** 纯函数：抹掉 MP 覆盖层后的文本（「禁 calc」类判据的输入）。 */
function stripMpOverlay(text) {
  return splitMpOverlay(text).base;
}

/** 纯函数：文本里 MP 覆盖层段的个数（成对计数，半开段也算 1）。 */
function mpOverlayCount(text) {
  return (String(text).match(/\/\*\s*#ifdef\s+MP-WEIXIN\s*\*\//g) || []).length;
}

module.exports = { splitMpOverlay, stripMpOverlay, mpOverlayCount, MP_OPEN, MP_CLOSE };
