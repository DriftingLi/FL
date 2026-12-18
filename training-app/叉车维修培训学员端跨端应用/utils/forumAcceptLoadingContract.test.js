/**
 * #3311 采纳 / 取消采纳可见 loading 态契约（接线守护）。
 * 行为真源：useTopicDetail 的 accepting / cancellingAccept 在请求期间为 true、finally 复位（forumWriteWiringBehavior）。
 * 本文件钉模板消费与拒绝重复触发，防 loading 只存在于 ref 而界面无感。
 */
const path = require('path');
const { readText } = require('./utsHarness');
const ROOT = path.join(__dirname, '..');
const read = (rel) => readText(path.join(ROOT, rel));
const DETAIL = 'pages/forum/forum-detail.uvue';
const LIST = 'pages/forum/components/forum-reply-list.uvue';
const TOPIC = 'composables/useTopicDetail.uts';

function functionBody(src, name) {
  const at = src.indexOf('function ' + name + '(');
  if (at < 0) return '';
  const open = src.indexOf('{', at);
  let depth = 0;
  for (let i = open; i < src.length; i += 1) {
    if (src[i] === '{') depth += 1;
    else if (src[i] === '}') { depth -= 1; if (depth === 0) return src.slice(open + 1, i); }
  }
  return '';
}

describe('#3311 采纳/取消采纳：可见 loading 与重复点击闸', () => {
  it('详情页从 useTopicDetail 取 accepting / cancellingAccept 并下发 ForumReplyList', () => {
    const detail = read(DETAIL);
    expect(detail).toMatch(/isTopicOwner, onAcceptReply, onCancelAccept, accepting, cancellingAccept, mentionCandidates,/);
    expect(detail).toContain(':accepting="accepting"');
    expect(detail).toContain(':cancelling-accept="cancellingAccept"');
  });
  it('回复列表声明两枚 loading props，默认 false，随请求结束自动复位', () => {
    const list = read(LIST);
    const propsAt = list.indexOf('defineProps<');
    const block = list.slice(propsAt, list.indexOf('}>', propsAt));
    expect(block).toMatch(/accepting\? : boolean/);
    expect(block).toMatch(/cancellingAccept\? : boolean/);
    const defaults = list.slice(list.indexOf('}>', propsAt), list.indexOf('const emit'));
    expect(defaults).toMatch(/accepting:\s*false/);
    expect(defaults).toMatch(/cancellingAccept:\s*false/);
  });
  it('模板按 props 切换可见文案：采纳中... / 取消中...，非 loading 保留原文案', () => {
    const list = read(LIST);
    expect(list).toMatch(/<text class="reply-accept-btn-text">\{\{ accepting \? '采纳中\.\.\.' : '采纳此回答' \}\}<\/text>/);
    expect(list).toMatch(/<text class="reply-cancel-accept-btn-text">\{\{ cancellingAccept \? '取消中\.\.\.' : '取消采纳' \}\}<\/text>/);
  });
  it('loading 期间 onAccept / onCancelAccept 早退不再 emit（防弹窗二次触发）', () => {
    const list = read(LIST);
    const accept = functionBody(list, 'onAccept');
    const cancel = functionBody(list, 'onCancelAccept');
    expect(accept).toMatch(/if \(props\.accepting\) return/);
    expect(accept.indexOf('if (props.accepting) return')).toBeLessThan(accept.indexOf("emit('acceptReply', id)"));
    expect(cancel).toMatch(/if \(props\.cancellingAccept\) return/);
    expect(cancel.indexOf('if (props.cancellingAccept) return')).toBeLessThan(cancel.indexOf("emit('cancelAccept')"));
  });
  it('拒绝守卫判别力：去掉守卫生成的变体必被同判据拦住', () => {
    const list = read(LIST);
    const mutated = list.replace('if (props.accepting) return', '');
    const accept = functionBody(mutated, 'onAccept');
    expect(accept).not.toMatch(/if \(props\.accepting\) return/);
  });
  it('loading 的两枚 ref 仍由请求周期驱动：开始置 true、finally 复位 false（useTopicDetail 真源）', () => {
    const topic = read(TOPIC);
    const acceptFn = functionBody(topic, 'onAcceptReply');
    expect(acceptFn).toMatch(/accepting\.value = true/);
    expect(acceptFn).toMatch(/finally/);
    expect(acceptFn).toMatch(/accepting\.value = false/);
    const cancelFn = functionBody(topic, 'onCancelAccept');
    expect(cancelFn).toMatch(/cancellingAccept\.value = true/);
    expect(cancelFn).toMatch(/finally/);
    expect(cancelFn).toMatch(/cancellingAccept\.value = false/);
  });
  it('既有六属性按压接线未削弱（采纳 / 取消采纳两枚 hit 各自保留）', () => {
    const list = read(LIST);
    expect(list).toContain('class="reply-accept-hit" :class="acceptPressClass" :hover-class="acceptHoverClass" @touchstart="acceptDown" @touchend="acceptUp" @touchcancel="acceptCancel" @click="onAccept(item.id)"');
    expect(list).toContain('class="reply-cancel-accept-hit" :class="cancelAcceptPressClass" :hover-class="cancelAcceptHoverClass" @touchstart="cancelAcceptDown" @touchend="cancelAcceptUp" @touchcancel="cancelAcceptCancel" @click="onCancelAccept"');
  });
});
