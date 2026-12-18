/**
 * 论坛写操作去抖 + loading 的成对取证（#3311）：把四类写 handler 的守卫换成永远放行的坏闸，
 * 窗口内第二次点击就会被放行 ⇒ 接线行为套件的窗口判据必红（证明判据有牙）。
 * 夹具在 utils/forumWriteBehaviorHarness.js。
 */
const path = require('path');
const { loadUts, readText } = require('./utsHarness');
const {
  ROOT, GUARD_UTS, flush, replyHarness, pickerHarness, detailHarness, settleDetail, createFormHarness, readyToPost, alwaysOpen,
} = require('./forumWriteBehaviorHarness');

const PAIR_SOURCE_RELS = [
  'pages/forum/composables/useForumCreateForm.uts',
  'composables/useReplyComposer.uts',
  'composables/useForumImagePicker.uts',
  'composables/useTopicDetail.uts',
  'utils/forumWriteGuard.uts',
];

it('前置对照：成对取证涉及的写 handler 与守卫真源可读', () => {
  for (const rel of PAIR_SOURCE_RELS) expect(readText(path.join(ROOT, rel)).length).toBeGreaterThan(0);
});

it('对照前提：真守卫可加载且会拒绝同刻第二次接受（坏闸放行才有判别力）', () => {
  const real = loadUts(GUARD_UTS, {}).createForumWriteGuard();
  expect(real.windowMs).toBe(300);
  expect(real.tryStart(0)).toBe(true);
  real.finish();
  expect(real.tryStart(100)).toBe(false);
});

let clock;
beforeEach(() => { clock = { now: 1000 }; jest.spyOn(Date, 'now').mockImplementation(() => clock.now); });
afterEach(() => { jest.restoreAllMocks(); });

describe('成对取证（必红）：接线层换掉守卫时窗口判据确实有牙（#3311）', () => {
  /** 坏闸：永远放行、loading 永远立即 false——等价于只有原 in-flight 闸、没有 300ms 窗口 */
  const alwaysOpen = () => ({ windowMs: 0, tryStart: () => true, finish: () => false, isLoading: () => false, remainingMs: () => 0 });

  it('必红 · 回复侧 300ms 窗口内第二次点击会被放行（真闸下不会）', async () => {
    const broken = replyHarness({ guard: alwaysOpen });
    broken.api.replyContent.value = 'x';
    const a = broken.api.onSubmitReply(7, () => {}, []);
    broken.rec.reply[0].d.resolve({ id: 1 });
    await a;
    clock.now = 1100;
    broken.api.replyContent.value = 'y';
    const b = broken.api.onSubmitReply(7, () => {}, []);
    expect(broken.rec.reply.length).toBe(2); // 真闸下是 1
    broken.rec.reply[1].d.resolve({ id: 2 });
    await b;
  });

  it('必红 · 上传侧 300ms 窗口内第二次点击会再次调起选图（真闸下不会）', async () => {
    const broken = pickerHarness({ guard: alwaysOpen, onChoose: (o) => o.success({ tempFilePaths: ['a.png'] }) });
    broken.api.onAddImage();
    broken.rec.upload[0].d.resolve('u1');
    await flush();
    clock.now = 1100;
    broken.api.onAddImage();
    expect(broken.rec.choose.length).toBe(2); // 真闸下是 1
    broken.rec.upload[1].d.resolve('u2');
    await flush();
  });

  it('必红 · 发帖侧 300ms 窗口内第二次点击会再次发请求（真闸下不会）', async () => {
    const broken = createFormHarness({ guard: alwaysOpen });
    readyToPost(broken.api);
    const first = broken.api.onSubmit();
    broken.rec.create[0].d.resolve({ id: 1 });
    await first;
    clock.now = 1100;
    const second = broken.api.onSubmit();
    expect(broken.rec.create.length).toBe(2); // 真闸下是 1
    broken.rec.create[1].d.resolve({ id: 2 });
    await second;
    await flush();
  });

  it('必红 · 采纳侧 300ms 窗口内第二次点击会再次发 acceptReplyApi（真闸下不会）', async () => {
    const broken = detailHarness({ guard: alwaysOpen });
    const first = broken.api.onAcceptReply(11);
    broken.rec.accept[0].d.resolve({ accepted_reply_id: 11, status: 'resolved' });
    await settleDetail(first, broken.rec, 0, true);
    clock.now = 1100;
    const second = broken.api.onAcceptReply(12);
    expect(broken.rec.accept.length).toBe(2); // 真闸下是 1
    broken.rec.accept[1].d.resolve({ accepted_reply_id: 12, status: 'resolved' });
    await settleDetail(second, broken.rec, 1, true);
  });
});
