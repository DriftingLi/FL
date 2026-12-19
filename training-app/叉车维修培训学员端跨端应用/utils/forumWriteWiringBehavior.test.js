/**
 * 论坛回复 / 上传 / 采纳 / 发帖 300ms 去抖 + loading 的接线行为测试（#3311，父规格 #3305）
 *
 * 真执行四个 composable（loadUts 去类型后当 JS 跑），只替换网络出口 / uni / Vue 反应式替身；
 * 写守卫注入真件 utils/forumWriteGuard.uts。假时钟只替 Date.now，不发任何真实等待。
 * 夹具在 utils/forumWriteBehaviorHarness.js；成对取证见 utils/forumWriteWiringPairBehavior.test.js。
 */
const path = require('path');
const { loadUts, readText } = require('./utsHarness');
const {
  ROOT, GUARD_UTS, CREATE_FORM_UTS, REPLY_UTS, PICKER_UTS, DETAIL_UTS, FEED_UTS, PAGED_UTS,
  vueStub, flush, replyHarness, pickerHarness, detailHarness, resolvedDetail, settleDetail,
  createFormHarness, readyToPost,
} = require('./forumWriteBehaviorHarness');

const WRITE_SOURCE_RELS = [
  'pages/forum/composables/useForumCreateForm.uts',
  'composables/useReplyComposer.uts',
  'composables/useForumImagePicker.uts',
  'composables/useTopicDetail.uts',
  'utils/forumWriteGuard.uts',
];

/** 真守卫：真执行 utils/forumWriteGuard.uts，不替换成假闸 */
const realGuard = () => loadUts(GUARD_UTS, {}).createForumWriteGuard;

/** 假时钟：只替 Date.now，setImmediate / 微任务保持真实 */
let clock;
beforeEach(() => { clock = { now: 1000 }; jest.spyOn(Date, 'now').mockImplementation(() => clock.now); });
afterEach(() => { jest.restoreAllMocks(); });

it('前置对照：四个写 handler 与守卫真源可读（受影响子集映射的直接依赖）', () => {
  for (const rel of WRITE_SOURCE_RELS) expect(readText(path.join(ROOT, rel)).length).toBeGreaterThan(0);
});

it('前置对照：真守卫从 utils/forumWriteGuard.uts 加载，窗口内拒绝第二次接受、窗口外放行', () => {
  const g = realGuard()();
  expect(g.tryStart(0)).toBe(true);
  g.finish();
  expect(g.tryStart(299)).toBe(false);
  expect(g.tryStart(300)).toBe(true);
  g.finish();
});

// ===== ① 回复 =====

describe('回复（useReplyComposer.onSubmitReply）· #3311', () => {
  it('300ms 内连点 5 次只发一次请求；请求期间 submitting=true，成功后复位', async () => {
    const { api, rec } = replyHarness();
    api.replyContent.value = '  第一条回复  ';
    const pending = [];
    for (let i = 0; i < 5; i++) pending.push(api.onSubmitReply(7, (r) => { rec.posted.push(r); }, []));
    expect(rec.reply.length).toBe(1);
    expect(rec.reply[0].args[0]).toBe(7);
    expect(api.submitting.value).toBe(true);
    rec.reply[0].d.resolve({ id: 77 });
    await Promise.all(pending);
    await flush();
    expect(api.submitting.value).toBe(false);
    expect(rec.posted).toEqual([{ id: 77 }]);
    expect(api.replyContent.value).toBe('');
  });

  it('窗口内首请求已结束仍不再触发；1299 拒绝、1300 恰好恢复', async () => {
    const { api, rec } = replyHarness();
    api.replyContent.value = '一问';
    const first = api.onSubmitReply(7, () => {}, []);
    rec.reply[0].d.resolve({ id: 1 });
    await first;
    expect(api.submitting.value).toBe(false);
    api.replyContent.value = '窗口内再点';
    clock.now = 1299;
    await api.onSubmitReply(7, () => {}, []);
    expect(rec.reply.length).toBe(1);
    expect(api.submitting.value).toBe(false);
    clock.now = 1300;
    const second = api.onSubmitReply(7, () => {}, []);
    expect(rec.reply.length).toBe(2);
    expect(api.submitting.value).toBe(true);
    rec.reply[1].d.resolve({ id: 2 });
    await second;
    expect(api.submitting.value).toBe(false);
  });

  it('失败（reject）后 submitting 复位，窗口内仍拒绝、窗口外重试成功', async () => {
    const { api, rec } = replyHarness();
    api.replyContent.value = '失败重试';
    const first = api.onSubmitReply(7, () => {}, []);
    rec.reply[0].d.reject(new Error('boom'));
    await first;
    expect(api.submitting.value).toBe(false);
    expect(rec.toast).toContain('回复失败');
    expect(api.replyContent.value).toBe('失败重试'); // 失败不清草稿
    clock.now = 1299;
    await api.onSubmitReply(7, () => {}, []);
    expect(rec.reply.length).toBe(1);
    clock.now = 1300;
    const second = api.onSubmitReply(7, () => {}, []);
    expect(rec.reply.length).toBe(2);
    rec.reply[1].d.resolve({ id: 2 });
    await second;
    expect(api.submitting.value).toBe(false);
  });
});

// ===== ② 上传 =====

describe('上传（useForumImagePicker.onAddImage / uploadPicked）· #3311', () => {
  it('300ms 内连点 5 次只调起一次选图 + 一次上传；uploading 期间 true，结束后 false', async () => {
    const { api, rec } = pickerHarness({ onChoose: (o) => o.success({ tempFilePaths: ['a.png'] }) });
    for (let i = 0; i < 5; i++) api.onAddImage();
    expect(rec.choose.length).toBe(1);
    expect(rec.upload.length).toBe(1);
    expect(rec.upload[0].p).toBe('a.png');
    expect(api.uploading.value).toBe(true);
    rec.upload[0].d.resolve('https://e.com/a.png');
    await flush();
    expect(api.uploading.value).toBe(false);
    expect(api.images.value).toEqual(['https://e.com/a.png']);
    expect(rec.hide).toBe(1);
  });

  it('上传在窗口内结束 ⇒ 再次点击仍被窗口挡住；1300ms 恢复', async () => {
    const { api, rec } = pickerHarness({ onChoose: (o) => o.success({ tempFilePaths: ['a.png'] }) });
    api.onAddImage();
    rec.upload[0].d.resolve('https://e.com/a.png');
    await flush();
    expect(api.uploading.value).toBe(false);
    clock.now = 1299;
    api.onAddImage();
    expect(rec.choose.length).toBe(1);
    expect(api.uploading.value).toBe(false);
    clock.now = 1300;
    api.onAddImage();
    expect(rec.choose.length).toBe(2);
    expect(rec.upload.length).toBe(2);
    expect(api.uploading.value).toBe(true);
    rec.upload[1].d.resolve('https://e.com/a2.png');
    await flush();
    expect(api.uploading.value).toBe(false);
    expect(api.images.value).toEqual(['https://e.com/a.png', 'https://e.com/a2.png']);
  });

  it('窗口过期但上传仍 in-flight ⇒ 仍阻断（窗口闸之外保留 in-flight 闸）', async () => {
    const { api, rec } = pickerHarness({ onChoose: (o) => o.success({ tempFilePaths: ['a.png'] }) });
    api.onAddImage();
    clock.now = 5000; // 远超 300ms，但首张仍在上传
    api.onAddImage();
    expect(rec.choose.length).toBe(1);
    expect(rec.upload.length).toBe(1);
    expect(api.uploading.value).toBe(true);
    rec.upload[0].d.resolve('https://e.com/a.png');
    await flush();
    expect(api.uploading.value).toBe(false);
    api.onAddImage(); // 首请求已结束且窗口已过期 ⇒ 恢复
    expect(rec.choose.length).toBe(2);
    rec.upload[1].d.resolve('https://e.com/b.png');
    await flush();
  });

  it('上传失败（reject）：uploading 复位、失败计数提示、窗口内仍挡住、窗口外恢复', async () => {
    const { api, rec } = pickerHarness({ onChoose: (o) => o.success({ tempFilePaths: ['bad.png', 'ok.png'] }) });
    api.onAddImage();
    rec.upload[0].d.reject(new Error('boom'));
    await flush();
    expect(rec.upload.length).toBe(2); // 逐张继续不中断
    expect(api.uploading.value).toBe(true);
    rec.upload[1].d.resolve('https://e.com/ok.png');
    await flush();
    expect(api.uploading.value).toBe(false);
    expect(api.images.value).toEqual(['https://e.com/ok.png']);
    expect(rec.toast).toContain('1 张图片上传失败，请重试');
    clock.now = 1299;
    api.onAddImage();
    expect(rec.choose.length).toBe(1);
    clock.now = 1300;
    api.onAddImage();
    expect(rec.choose.length).toBe(2);
    rec.upload[2].d.resolve('https://e.com/x.png');
    await flush();
  });

  it('选图取消（fail）/ 空选择：不置 uploading，释放 in-flight 但窗口仍有效', async () => {
    for (const mode of ['fail', 'empty']) {
      clock.now = 1000;
      const { api, rec } = pickerHarness({ onChoose: (o, n) => { if (mode === 'fail') o.fail({ errMsg: 'cancel' }); else o.success({ tempFilePaths: [] }); } });
      api.onAddImage();
      expect(rec.choose.length).toBe(1);
      expect(rec.upload.length).toBe(0);
      expect(api.uploading.value).toBe(false);
      clock.now = 1299;
      api.onAddImage();
      expect(rec.choose.length).toBe(1);
      clock.now = 1300;
      api.onAddImage();
      expect(rec.choose.length).toBe(2);
    }
  });
});

// ===== ③ 采纳 / 取消采纳（详情） =====

describe('采纳 / 取消采纳（useTopicDetail）· #3311', () => {
  it('采纳：300ms 内连点 5 次只发一次 acceptReplyApi；accepting 期间为 true，结束后 false', async () => {
    const { api, rec } = detailHarness();
    const calls = [api.onAcceptReply(11), api.onAcceptReply(11), api.onAcceptReply(11), api.onAcceptReply(11), api.onAcceptReply(11)];
    expect(rec.accept.length).toBe(1);
    expect(api.accepting.value).toBe(true);
    expect(api.cancellingAccept.value).toBe(false);
    rec.accept[0].d.resolve({ accepted_reply_id: 11, status: 'resolved' });
    await settleDetail(calls[0], rec, 0, true);
    await Promise.all(calls);
    expect(api.accepting.value).toBe(false);
    expect(rec.accept.length).toBe(1);
    expect(api.topic.value.status).toBe('resolved');
    expect(api.topic.value.accepted_reply_id).toBe(11);
  });

  it('采纳成功后窗口内仍拒绝，1300ms 恢复；首请求失败也复位 accepting 且窗口内仍拒绝', async () => {
    const { api, rec } = detailHarness();
    const first = api.onAcceptReply(11);
    rec.accept[0].d.reject(new Error('boom'));
    await first;
    expect(api.accepting.value).toBe(false);
    expect(rec.toast).toContain('boom');
    expect(api.topic.value.status).toBe('open');
    clock.now = 1299;
    await api.onAcceptReply(12);
    expect(rec.accept.length).toBe(1);
    expect(api.accepting.value).toBe(false);
    clock.now = 1300;
    const second = api.onAcceptReply(12);
    expect(rec.accept.length).toBe(2);
    expect(rec.accept[1].replyId).toBe(12);
    expect(api.accepting.value).toBe(true);
    rec.accept[1].d.resolve({ accepted_reply_id: 12, status: 'resolved' });
    await settleDetail(second, rec, 0, true);
    expect(api.accepting.value).toBe(false);
  });

  it('取消采纳：300ms 内连点 5 次只发一次 cancelAcceptApi；cancellingAccept 置位/复位，窗口内仍拒绝、窗口外恢复', async () => {
    const { api, rec } = detailHarness();
    api.topic.value.status = 'resolved';
    api.topic.value.accepted_reply_id = 11;
    api.replies.value[0].is_accepted = true;
    const first = api.onCancelAccept();
    const extra = [api.onCancelAccept(), api.onCancelAccept(), api.onCancelAccept(), api.onCancelAccept()];
    expect(rec.cancel.length).toBe(1);
    expect(api.cancellingAccept.value).toBe(true);
    expect(api.accepting.value).toBe(false);
    rec.cancel[0].d.resolve({ accepted_reply_id: 0, status: 'open' });
    await settleDetail(first, rec, 0, false);
    await Promise.all(extra);
    expect(api.cancellingAccept.value).toBe(false);
    expect(api.topic.value.status).toBe('open');
    clock.now = 1299;
    await api.onCancelAccept();
    expect(rec.cancel.length).toBe(1);
    expect(api.cancellingAccept.value).toBe(false);
    clock.now = 1300;
    const again = api.onCancelAccept();
    expect(rec.cancel.length).toBe(2);
    expect(api.cancellingAccept.value).toBe(true);
    rec.cancel[1].d.reject(new Error('boom'));
    await again;
    expect(api.cancellingAccept.value).toBe(false);
    expect(api.topic.value.status).toBe('open'); // 取消采纳本身已成功，回滚到操作前状态
    expect(rec.toast).toContain('操作失败');
  });

  it('采纳与取消采纳共用同一采纳域守卫：采纳成功后窗口内点取消被拒不置 loading，窗口外才允许', async () => {
    const { api, rec } = detailHarness();
    const first = api.onAcceptReply(11);
    rec.accept[0].d.resolve({ accepted_reply_id: 11, status: 'resolved' });
    await settleDetail(first, rec, 0, true);
    clock.now = 1100;
    await api.onCancelAccept();
    expect(rec.cancel.length).toBe(0);
    expect(api.cancellingAccept.value).toBe(false);
    clock.now = 1300;
    const cancel = api.onCancelAccept();
    expect(rec.cancel.length).toBe(1);
    expect(api.cancellingAccept.value).toBe(true);
    rec.cancel[0].d.resolve({ accepted_reply_id: 0, status: 'open' });
    await settleDetail(cancel, rec, 1, false);
    expect(api.cancellingAccept.value).toBe(false);
    expect(api.accepting.value).toBe(false);
  });
});

// ===== ④ 发帖 / 编辑（发帖表单） =====

describe('发帖（useForumCreateForm.onSubmit）· #3311', () => {
  beforeEach(() => { jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick', 'queueMicrotask'] }); jest.setSystemTime(1000); });
  afterEach(() => { jest.useRealTimers(); });

  it('300ms 内连点 5 次只发一次发帖请求；期间 submitting=true / 按钮发布中... / canSubmit=false，成功后复位', async () => {
    const { api, rec } = createFormHarness();
    readyToPost(api);
    expect(api.submitLabel.value).toBe('发布');
    const pending = [];
    for (let i = 0; i < 5; i++) pending.push(api.onSubmit());
    expect(rec.create.length).toBe(1);
    expect(rec.create[0].args[0]).toBe('故障码标题');
    expect(rec.create[0].args[1]).toBe('正文内容');
    expect(api.submitting.value).toBe(true);
    expect(api.submitLabel.value).toBe('发布中...');
    expect(api.canSubmit.value).toBe(false);
    expect(rec.show).toEqual(['发布中...']);
    rec.create[0].d.resolve({ id: 9 });
    await Promise.all(pending);
    await flush();
    expect(rec.create.length).toBe(1);
    expect(api.submitting.value).toBe(false);
    expect(api.submitLabel.value).toBe('发布');
    expect(api.canSubmit.value).toBe(true);
    expect(rec.hide).toBe(1);
  });

  it('成功后窗口内仍拒绝、1300ms 恢复；窗口已过期但请求仍 in-flight 也拒绝', async () => {
    const { api, rec } = createFormHarness();
    readyToPost(api);
    const first = api.onSubmit();
    rec.create[0].d.resolve({ id: 9 });
    await first;
    await flush();
    expect(api.submitting.value).toBe(false);
    jest.setSystemTime(1299);
    await api.onSubmit();
    expect(rec.create.length).toBe(1);
    expect(api.submitting.value).toBe(false);
    jest.setSystemTime(1300);
    const second = api.onSubmit();
    expect(rec.create.length).toBe(2);
    expect(api.submitting.value).toBe(true);
    jest.setSystemTime(9000); // 窗口过期但第二次仍未结束
    await api.onSubmit();
    expect(rec.create.length).toBe(2);
    expect(api.submitting.value).toBe(true);
    rec.create[1].d.resolve({ id: 10 });
    await second;
    await flush();
    expect(api.submitting.value).toBe(false);
  });

  it('失败（reject）：submitting 复位、错误 toast、窗口内仍拒绝、窗口外恢复', async () => {
    const { api, rec } = createFormHarness();
    readyToPost(api);
    const first = api.onSubmit();
    rec.create[0].d.reject(new Error('今日发帖额度已满'));
    await first;
    expect(api.submitting.value).toBe(false);
    expect(api.submitLabel.value).toBe('发布');
    expect(rec.toast).toContain('今日发帖额度已满');
    expect(api.title.value).toBe('故障码标题'); // 失败保留草稿
    jest.setSystemTime(1299);
    await api.onSubmit();
    expect(rec.create.length).toBe(1);
    jest.setSystemTime(1300);
    const second = api.onSubmit();
    expect(rec.create.length).toBe(2);
    rec.create[1].d.resolve({ id: 10 });
    await second;
    await flush();
    expect(api.submitting.value).toBe(false);
  });

  it('被校验拦下的点击不消耗窗口：空标题退回后补齐同一时刻可提交', async () => {
    const { api, rec } = createFormHarness();
    api.content.value = '正文';
    await api.onSubmit();
    expect(rec.create.length).toBe(0);
    expect(rec.toast).toContain('请输入标题');
    expect(api.submitting.value).toBe(false);
    api.title.value = '补齐标题';
    const pending = api.onSubmit();
    expect(rec.create.length).toBe(1);
    expect(api.submitting.value).toBe(true);
    rec.create[0].d.resolve({ id: 9 });
    await pending;
    await flush();
    expect(api.submitting.value).toBe(false);
  });

  it('反馈提交 onSubmitFeedback 不在本票四类写操作内，不共用发帖守卫', async () => {
    const { api, rec } = createFormHarness();
    readyToPost(api);
    const first = api.onSubmit();
    rec.create[0].d.resolve({ id: 9 });
    await first;
    await flush();
    expect(api.submitting.value).toBe(false);
    api.initFromOptions({ scope: 'feedback' });
    api.feedbackContent.value = '希望增加夜间模式';
    expect(api.canSubmitFeedback.value).toBe(true);
    const feedback = api.onSubmitFeedback();
    expect(rec.feedback.length).toBe(1);
    expect(api.feedbackSubmitting.value).toBe(true);
    rec.feedback[0].d.resolve({ id: 1 });
    await feedback;
    expect(api.feedbackSubmitting.value).toBe(false);
    expect(api.feedbackSubmitted.value).toBe(true);
    jest.setSystemTime(1100);
    await api.onSubmit();
    expect(rec.create.length).toBe(1); // 发帖仍在自己的 300ms 窗口内
  });
});
