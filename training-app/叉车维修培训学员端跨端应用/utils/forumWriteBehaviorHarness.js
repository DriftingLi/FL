// #3311 写操作去抖 + loading 接线行为套件的共享夹具（只出模块/替身，不做断言，口径同 forumChainHarness.js）
const path = require('path');
const { loadUts } = require('./utsHarness');
const { forumMentionModule, forumBodyModule } = require('./forumChainHarness');

const ROOT = path.join(__dirname, '..');
const GUARD_UTS = path.join(__dirname, 'forumWriteGuard.uts');
const CREATE_FORM_UTS = path.join(ROOT, 'pages', 'forum', 'composables', 'useForumCreateForm.uts');
const REPLY_UTS = path.join(ROOT, 'composables', 'useReplyComposer.uts');
const PICKER_UTS = path.join(ROOT, 'composables', 'useForumImagePicker.uts');
const DETAIL_UTS = path.join(ROOT, 'composables', 'useTopicDetail.uts');
const FEED_UTS = path.join(ROOT, 'composables', 'useTopicFeed.uts');
const PAGED_UTS = path.join(ROOT, 'composables', 'usePagedList.uts');
const PRESSABLE_UTS = path.join(ROOT, 'composables', 'usePressable.uts');

/** Vue 反应式最小替身（node 侧解析不到 vue，它是 uni-app-x 编译期依赖） */
const vueStub = () => ({
  ref: (v) => ({ value: v }),
  computed: (fn) => ({ get value() { return fn(); } }),
});

const realGuard = () => loadUts(GUARD_UTS, {}).createForumWriteGuard;

const flush = async () => {
  for (let i = 0; i < 5; i++) await new Promise((resolve) => setImmediate(resolve));
};

const deferred = () => {
  let resolve, reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
};

// ===== ① 回复 =====
function replyHarness(opts = {}) {
  const rec = { reply: [], toast: [], posted: [] };
  const body = forumBodyModule();
  const uni = { showToast: (o) => { rec.toast.push(o.title); } };
  const composer = loadUts(opts.file || REPLY_UTS, {
    ...vueStub(),
    replyForumTopicApi: (...args) => { const d = deferred(); rec.reply.push({ args, d }); return d.promise; },
    useForumImagePicker: () => ({
      images: { value: [] }, previewImages: { get value() { return []; } }, uploading: { value: false },
      onAddImage: () => {}, onRemoveImage: () => {}, onPreviewImage: () => {},
    }),
    FORUM_MAX_REPLY_IMAGES: 3,
    FORMAT_MARKDOWN: body.FORMAT_MARKDOWN,
    ...forumMentionModule(),
    createForumWriteGuard: opts.guard || realGuard(),
    uni,
  });
  return { api: composer.useReplyComposer(), rec };
}

// ===== ② 上传 =====
function pickerHarness(opts = {}) {
  const rec = { choose: [], upload: [], toast: [], show: [], hide: 0 };
  const uni = {
    chooseImage: (o) => { rec.choose.push(o); if (opts.onChoose) opts.onChoose(o, rec.choose.length); },
    showToast: (o) => { rec.toast.push(o.title); },
    showLoading: (o) => { rec.show.push(o.title); },
    hideLoading: () => { rec.hide += 1; },
  };
  const picker = loadUts(opts.file || PICKER_UTS, {
    ...vueStub(),
    uploadForumImageApi: (p) => { const d = deferred(); rec.upload.push({ p, d }); return d.promise; },
    previewImages: () => {},
    resolveFileUrl: (p) => p,
    createForumWriteGuard: opts.guard || realGuard(),
    uni,
  });
  return { api: picker.useForumImagePicker(9), rec };
}

// ===== ③ 采纳 / 取消采纳（详情） =====
function detailHarness(opts = {}) {
  const rec = { detail: [], accept: [], cancel: [], toast: [] };
  const notUsed = () => { throw new Error('本用例不该走到这条依赖'); };
  const uni = { showToast: (o) => { rec.toast.push(o.title); } };
  const mod = loadUts(opts.file || DETAIL_UTS, {
    ...vueStub(),
    uni,
    useAuthStore: () => ({ user: { value: null }, token: { value: '' } }),
    goBack: () => {},
    getForumTopicDetailApi: (...args) => { const d = deferred(); rec.detail.push({ args, d }); return d.promise; },
    deleteForumTopicApi: notUsed,
    deleteForumReplyApi: notUsed,
    likeTopicApi: notUsed,
    unlikeTopicApi: notUsed,
    likeReplyApi: notUsed,
    unlikeReplyApi: notUsed,
    checkFavoriteApi: () => Promise.resolve({ favorited: false, favorite_id: 0 }),
    addFavoriteApi: notUsed,
    removeFavoriteApi: notUsed,
    acceptReplyApi: (topicId, replyId) => { const d = deferred(); rec.accept.push({ topicId, replyId, d }); return d.promise; },
    cancelAcceptApi: (topicId) => { const d = deferred(); rec.cancel.push({ topicId, d }); return d.promise; },
    ...forumMentionModule(),
    createForumWriteGuard: opts.guard || realGuard(),
  });
  const api = mod.useTopicDetail();
  api.topicId.value = 5;
  api.topic.value = { id: 5, status: 'open', accepted_reply_id: 0, author_id: 1, replies_count: 2, liked: false, likes_count: 0, favorited: false };
  api.replies.value = [{ id: 11, is_accepted: false, liked: false, likes_count: 0 }, { id: 12, is_accepted: false, liked: false, likes_count: 0 }];
  return { api, rec };
}

const resolvedDetail = (accepted) => ({
  id: 5, status: accepted ? 'resolved' : 'open', accepted_reply_id: accepted ? 11 : 0, author_id: 1, replies_count: 2,
  liked: false, likes_count: 0, favorited: false,
  replies: [{ id: 11, is_accepted: accepted }, { id: 12, is_accepted: false }], hasMore: false, total: 2,
});

/** 让 pending 的采纳/取消采纳走完：先 resolve 写接口，再 resolve 它内部 await 的 loadDetail */
async function settleDetail(pending, rec, index, accepted) {
  await flush();
  expect(rec.detail.length).toBe(index + 1);
  rec.detail[index].d.resolve(resolvedDetail(accepted));
  await pending;
  await flush();
}

// ===== ④ 发帖 / 编辑（发帖表单） =====
function createFormHarness(opts = {}) {
  const rec = { create: [], update: [], detail: [], feedback: [], toast: [], show: [], hide: 0 };
  const body = forumBodyModule();
  const uni = {
    showToast: (o) => { rec.toast.push(o.title); },
    showLoading: (o) => { rec.show.push(o.title); },
    hideLoading: () => { rec.hide += 1; },
    showModal: () => {},
    navigateTo: () => {},
  };
  const mod = loadUts(opts.file || CREATE_FORM_UTS, {
    ...vueStub(),
    FORMAT_MARKDOWN: body.FORMAT_MARKDOWN,
    FORMAT_TEXT: body.FORMAT_TEXT,
    useForumImagePicker: () => ({
      images: { value: [] }, previewImages: { get value() { return []; } }, uploading: { value: false },
      onAddImage: () => {}, onRemoveImage: () => {}, onPreviewImage: () => {},
    }),
    FORUM_MAX_TOPIC_IMAGES: 9,
    createForumTopicApi: (...args) => { const d = deferred(); rec.create.push({ args, d }); return d.promise; },
    updateForumTopicApi: (...args) => { const d = deferred(); rec.update.push({ args, d }); return d.promise; },
    getForumTopicDetailApi: (...args) => { const d = deferred(); rec.detail.push({ args, d }); return d.promise; },
    submitFeedbackApi: (...args) => { const d = deferred(); rec.feedback.push({ args, d }); return d.promise; },
    FEEDBACK_CONTENT_MAX: 1000,
    getCurrentCredentialApi: () => Promise.resolve(null),
    goBack: () => {},
    createForumWriteGuard: opts.guard || realGuard(),
    uni,
  });
  const api = mod.useForumCreateForm();
  return { api, rec };
}

const readyToPost = (api) => { api.title.value = '故障码标题'; api.content.value = '正文内容'; };

/** 坏闸：永远放行、loading 永远立即 false——等价于只有原 in-flight 闸、没有 300ms 窗口 */
const alwaysOpen = () => ({ windowMs: 0, tryStart: () => true, finish: () => false, isLoading: () => false, remainingMs: () => 0 });

module.exports = {
  ROOT, GUARD_UTS, CREATE_FORM_UTS, REPLY_UTS, PICKER_UTS, DETAIL_UTS, FEED_UTS, PAGED_UTS, PRESSABLE_UTS,
  vueStub, flush, deferred, realGuard, replyHarness, pickerHarness, detailHarness, resolvedDetail, settleDetail,
  createFormHarness, readyToPost, alwaysOpen,
};
