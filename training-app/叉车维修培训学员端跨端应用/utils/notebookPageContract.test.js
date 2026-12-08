/**
 * 「我的笔记」页契约测试（#1082，parent #1078 笔记域泛化）
 *
 * .uvue 无法在 jest 中渲染，故按仓库惯例（materialsPageContract / profilePage）以源码契约钉住
 * **产物级**事实 —— 不只断言「字面量出现过」，而是断言**跨文件对得上**：
 * ① 入口 path 必须命中 pages.json 已注册路由（死链 = 判红）+ 路由页文件真的存在；
 * ② 页面 import 的 api/note 符号必须真的被该文件导出（缺导出 = 编译期才炸）；
 * ③ 三态必须是**互斥分支**且失败态排在空态之前（#816：失败不许退化成「暂无数据」）；
 * ④ 跳题 URL 的目标页必须真的读 mode + question_id（否则徽标点不动 = 静默失效，先例 #1071）；
 * ⑤ 编辑形态与 practice-do 的笔记**逐值同构**（maxlength 取自对方源码，不写死第二份）；
 * ⑥ 老写入路径（/api/questions/:id/note + usePracticeNotes）逐字未动。
 *
 * 自命中防护：断言里必然出现被锁 token，故按文件读源码做包含判断，不做全域零引用扫描。
 */
const fs = require('fs');
const path = require('path');

/** 读源码一律经共享读者归一 EOL（ADR-0019）：与检出平台无关，Windows CRLF 也免疫。 */
const { readText } = require('./utsHarness');
/** #3164：MP 覆盖层剥离（覆盖层是唯一允许 calc() 的位置，见 utils/uvueMpOverlay.js）。 */
const { stripMpOverlay } = require('./uvueMpOverlay');
const ROOT = path.join(__dirname, '..');
const PAGE_REL = 'pages/profile/notebook.uvue';
const read = (rel) => readText(path.join(ROOT, rel));
const exists = (rel) => fs.existsSync(path.join(ROOT, rel));

const page = read(PAGE_REL);
const pageScript = page.slice(page.indexOf('<script'), page.lastIndexOf('</script>'));
// #3164：MP 覆盖层里的 calc() 是机制本身（ADR-0082），禁 calc 判据只看剥离后的基座。
const pageStyle = stripMpOverlay(page.slice(page.indexOf('<style'), page.lastIndexOf('</style>')));
const pageTemplate = page.slice(page.indexOf('<template>'), page.lastIndexOf('</template>'));
const api = read('api/note.uts');

/** 模板里被绑定的事件处理函数名（@click / @click.stop / 弹窗壳的 @close / @confirm；带实参的取函数名） */
function eventHandlers(tpl) {
  const names = new Set();
  for (const m of tpl.matchAll(/@(?:click(?:\.stop)?|close|confirm)="([A-Za-z_$][\w$]*)/g)) names.add(m[1]);
  return [...names];
}

describe('#1082 入口接线：notebook 占位已接上已注册路由（不是死链）', () => {
  const pagesConf = JSON.parse(read('pages.json'));
  const registered = new Set(pagesConf.pages.map((p) => p.path));

  it('新页已注册且在盘上', () => {
    expect(registered.has('pages/profile/notebook')).toBe(true);
    expect(exists(PAGE_REL)).toBe(true);
  });

  it('profile 工具宫格 notebook 条目 available=true 且 path 指向已注册路由', () => {
    const profile = read('pages/profile/profile.uvue');
    const m = /key: 'notebook'[^}]*title: '([^']+)'[^}]*path: '([^']*)'[^}]*available: (true|false)/.exec(profile);
    expect(m).not.toBeNull();
    expect(m[3]).toBe('true');
    expect(m[2]).toBe('/pages/profile/notebook');
    expect(registered.has(m[2].slice(1))).toBe(true);
  });

  it('「笔记本」仍是原型里的文案与图标（接线不改原型条目）', () => {
    // #2522：视觉基准改 979:1540，宫格图标由 emoji 换成切图文件名（模板拼 /static/icons/profile/<icon>.png）
    expect(read('pages/profile/profile.uvue')).toContain("key: 'notebook', title: '笔记本', icon: 'notebook'");
  });
});

describe('#1082 数据面：走 api/note，符号必须真的被导出', () => {
  it('页面取数走域 api、不直发 request（列表走 api/note；题目笔记单条走 api/questionInteraction，ADR-0055 两副面孔）', () => {
    expect(pageScript).toMatch(/from '\.\.\/\.\.\/api\/note'/);
    expect(pageScript).toMatch(/from '\.\.\/\.\.\/api\/questionInteraction'/);
    expect(pageScript).not.toMatch(/from '[^']*api\/request/);
  });

  it('页面用到的 api/note 导出符号都已在该文件 export（缺导出 = 编译期才炸）', () => {
    const imported = /import\s*\{([^}]*)\}\s*from\s*'\.\.\/\.\.\/api\/note'/.exec(pageScript)[1];
    const names = imported.split(',').map((s) => s.trim()).filter(Boolean);
    // B3 #2519：页面双视图共用 scope=all，NOTE_SCOPE_QUESTION/STANDALONE 留在 api 层不再进页面 import
    expect(names.length).toBeGreaterThanOrEqual(6);
    for (const n of names) {
      expect({ name: n, exported: api.includes('export function ' + n) || api.includes('export const ' + n) })
        .toEqual({ name: n, exported: true });
    }
  });

  it('四个端点与 scope 三态都在 api 层成文（页面不自己拼 URL）', () => {
    // ADR-0037 PR-B：列表出口收敛到信封归一的 getPaged（page/page_size + scope 走 query）
    expect(api).toContain("getPaged<NoteItem>('/notes'");
    expect(api).toContain("postMapped<NoteItem>('/notes'");
    // #1734 问题 2：出口家族补齐 putMapped，改笔记从「requestMapped + opts 三步」换为短径；
    // 端点 / 方法（由出口名承载）/ 载荷仍是逐字判据。
    expect(api).toContain("putMapped<NoteItem>('/notes/' + id.toString(), payload,");
    expect(api).toContain("del('/notes/' + id.toString()");
    expect(api).toContain("export const NOTE_SCOPE_ALL = 'all'");
    expect(api).toContain("export const NOTE_SCOPE_QUESTION = 'question'");
    expect(api).toContain("export const NOTE_SCOPE_STANDALONE = 'standalone'");
    expect(pageTemplate).not.toMatch(/\/notes(\?|')/);
  });

  it('question_id 走 toNumberOrNull（NULL 是独立笔记的语义，不许压成 0）', () => {
    expect(api).toContain("question_id: toNumberOrNull(obj['question_id'])");
  });
});

describe('#1082 三态：失败 / 加载 / 空互斥，且失败优先于空', () => {
  it('三态是互斥分支（v-if + v-else-if 链）', () => {
    expect(pageTemplate).toContain('v-if="loadError.length > 0"');
    expect(pageTemplate).toContain('v-else-if="loading"');
    expect(pageTemplate).toContain('v-else-if="items.length == 0"');
  });

  it('失败态排在空态之前（请求失败不许退化成「暂无笔记」）', () => {
    const err = pageTemplate.indexOf('v-if="loadError.length > 0"');
    const empty = pageTemplate.indexOf('v-else-if="items.length == 0"');
    expect(err).toBeGreaterThan(-1);
    expect(empty).toBeGreaterThan(err);
  });

  it('失败态给可点重试位，且重试真的重新取数（不是空壳按钮）', () => {
    expect(pageTemplate).toContain('@click="onRetry"');
    expect(pageScript).toMatch(/function onRetry\(\)\s*:\s*void\s*\{\s*loadNotes\(\)/);
  });

  it('翻页失败只在页脚补重试位、不清屏（已加载部分不丢）', () => {
    expect(pageTemplate).toContain('v-else-if="moreError"');
    expect(pageTemplate).toContain('@click="onRetryMore"');
    expect(pageScript).toMatch(/function onRetryMore\(\)\s*:\s*void\s*\{\s*onLoadMore\(\)/);
    // 翻页失败分支里不得把 items 清空
    const catchBlock = pageScript.slice(pageScript.indexOf('load more failed'));
    expect(catchBlock.slice(0, 200)).not.toContain('items.value = []');
  });

  it('空态文案按筛选项分档（三档都有，且取自 notebookDisplay 唯一实现）', () => {
    expect(pageScript).toMatch(/noteEmptyText\(scope\.value\)/);
    const util = read('utils/notebookDisplay.uts');
    for (const t of ['还没有笔记', '还没有题目笔记', '还没有独立笔记']) {
      expect(util).toContain(t);
    }
  });
});

describe('#1082 列表：倒序分页 + 防重入 + 切段重取', () => {
  it('触底翻页走 scrolltolower，且分页参数进 api', () => {
    expect(pageTemplate).toContain('@scrolltolower="onLoadMore"');
    expect(pageScript).toContain('listNotesApi(scope.value, next, pageSize)');
    expect(pageScript).toContain('listNotesApi(scope.value, 1, pageSize)');
  });

  it('防重入：加载中 / 翻页中 / 已到底都不再发请求', () => {
    expect(pageScript).toMatch(/if \(loading\.value \|\| loadingMore\.value \|\| noMore\.value\) return/);
    expect(pageScript).toMatch(/if \(loading\.value\) return/);
  });

  it('双视图同源不重取（B3 #2519：最新/分类是同一份列表的两种排法，切视图不发请求、不清屏）', () => {
    const fn = pageScript.slice(pageScript.indexOf('function onViewMode'));
    const body = fn.slice(0, fn.indexOf('\n    }'));
    expect(body).toContain('if (viewMode.value == mode) return');
    expect(body).toContain('viewMode.value = mode');
    expect(body).not.toContain('loadNotes()');
  });

  it('双视图 chips 与原型 769:1567/769:1625 同名（最新/分类），scope 三态仍留在 api 层', () => {
    expect(pageTemplate).toContain('>最新</text>');
    expect(pageTemplate).toContain('>分类</text>');
    expect(pageScript).toContain('const scope = ref<string>(NOTE_SCOPE_ALL)');
  });

  it('编辑器是页内新增态（B3 #2519 按原型 769:1854 + G1 Q12 裁定，不再走弹窗壳）', () => {
    // G1 Q12：769:1854 = notebook 页内新增态 —— 弹窗壳（InfoDialog）退役，整页承载
    expect(pageScript).not.toContain('import InfoDialog');
    expect(pageTemplate).not.toContain('<InfoDialog');
    // 真值源仍在页面：draft / saving 由页面持有，题目挂靠走老契约 upsert
    expect(pageScript).toContain("const draft = ref<string>('')");
    expect(pageScript).toContain('const saving = ref<boolean>(false)');
    expect(pageScript).toContain('saveNoteApi(editorQuestionId.value, content)');
  });
});

describe('#1082 卡片：首行标题 + 摘要 + 时间 + 可跳题的题目徽标', () => {
  it('卡片用 notebookDisplay 的三件套（首行标题 / 摘要 / 分组标签），不自己重写截断', () => {
    expect(pageScript).toMatch(/noteTitle\(content\)/);
    expect(pageScript).toMatch(/noteExcerpt\(content\)/);
    expect(pageTemplate).toContain('titleText(item.content)');
    expect(pageTemplate).toContain('excerptText(item.content)');
    // 徽标文案（B3 #2519）：卡片顶行改「查看原题」，题干徽标文案随分组标签走 utils/notebookGroups
    const util = read('utils/notebookDisplay.uts');
    expect(util).toContain('noteBadgeText(item.question_content)');
    expect(pageScript).toContain('notebookGroups(items.value)');
  });

  it('独立笔记走纯标签、题目笔记走可点徽标（二选一，不是同一块）', () => {
    expect(pageTemplate).toContain('v-if="isStandalone(item)"');
    expect(pageTemplate).toMatch(/v-else class="note-tag note-tag-question"/);
  });

  it('徽标点击真的发起到 practice-do 的跳转，且带 question_id', () => {
    expect(pageTemplate).toContain('@click="onJumpQuestion(item)"');
    expect(pageScript).toContain("'/pages/practice/practice-do?mode=single&question_id=' + qid!.toString()");
  });

  it('跳题目标页真的读 mode 与 question_id（传了不读 = 静默失效，先例 #1071）', () => {
    const target = read('pages/practice/practice-do.uvue');
    const onLoadAt = target.indexOf('onLoad((options');
    expect(onLoadAt).toBeGreaterThan(-1);
    const body = target.slice(onLoadAt, onLoadAt + 600);
    expect(body).toContain("options['mode']");
    expect(body).toContain("options['question_id']");
  });

  it('没有 question_id 时不跳（独立笔记/脏数据不产生死跳转）', () => {
    const fn = pageScript.slice(pageScript.indexOf('function onJumpQuestion'));
    const body = fn.slice(0, fn.indexOf('\n    }'));
    expect(body).toContain('if (qid == null || qid <= 0) return');
  });

  it('时间取 updated_at（列表按更新时间倒序的口径）', () => {
    expect(pageTemplate).toContain('displayTime(item.updated_at)');
  });
});

describe('#1082 编辑：新建独立笔记 + 编辑同构 practice-do（纯文本 2000）', () => {
  it('新建走 createNoteApi、编辑走 updateNoteApi（按 editingId 分流）', () => {
    const fn = pageScript.slice(pageScript.indexOf('async function onSave'));
    const body = fn.slice(0, fn.indexOf('\n    }'));
    expect(body).toContain('updateNoteApi(editingId.value, content, images)');
    expect(body).toContain('createNoteApi(content, images)');
  });

  it('textarea 上限 2000（B3 #2519：编辑面收敛到笔记本单处，practice-do 不再有第二份输入框）', () => {
    expect(pageTemplate).toContain('maxlength="2000"');
    // 反向判据：practice-do 只读展示笔记（loadNote），不再持有 textarea 编辑面
    const practiceDo = read('pages/practice/practice-do.uvue');
    expect(practiceDo).not.toContain('note-textarea');
  });

  it('空内容不许提交（后端 400 前置拦在端上）', () => {
    expect(pageScript).toContain("content.trim().length == 0");
    expect(pageScript).toContain("'笔记内容不能为空'");
  });

  it('保存失败保持浮层打开（输入不丢），成功才关', () => {
    const fn = pageScript.slice(pageScript.indexOf('async function onSave'));
    const body = fn.slice(0, fn.indexOf('\n    }'));
    const catchAt = body.indexOf('save failed');
    expect(catchAt).toBeGreaterThan(-1);
    // catch 段内不得关闭浮层
    expect(body.slice(catchAt)).not.toContain('editorVisible.value = false');
  });

  it('删除走确认框 + removeNoteApi', () => {
    expect(pageScript).toContain('uni.showModal(');
    expect(pageScript).toContain('removeNoteApi(item.id)');
    expect(pageScript).toContain("确定删除这条笔记吗？");
  });

  it('模板里每个事件处理函数都在 script 内定义（无死绑定）', () => {
    const handlers = eventHandlers(pageTemplate);
    expect(handlers.length).toBeGreaterThanOrEqual(9);
    const missing = handlers.filter((h) => !new RegExp('function ' + h + '\\(').test(pageScript));
    expect(missing).toEqual([]);
  });

  it('#1949 图片上限与后端同源：页面从 api 的唯一常量取，不写第二份字面量', () => {
    expect(pageScript).toContain('const noteImageLimit = NOTE_IMAGES_MAX');
    // 页内不得出现 `max: 3` / `max = 3` 这类散落的图片上限字面量（限额只走 NOTE_IMAGES_MAX）
    expect(/max\s*[:=]\s*\d/.test(pageScript)).toBe(false);
  });

  it('#1949 图片区整域收在模块私有组件里（页面只收全量结果，不自己拼选图流水线）', () => {
    const strip = read('pages/profile/components/note-image-strip.uvue');
    // 组件内是唯一持有者：选图器 + 上限取自 props
    expect(strip).toContain('useForumImagePicker(props.max)');
    expect(strip).toContain('emit(\'change\', next.slice())');
    // 页面侧：只读回显 + 编辑器两处用法，都从 noteImageLimit 取上限
    expect(pageTemplate).toContain(':urls="item.images"');
    expect(pageTemplate).toContain(':urls="editorImages"');
    expect(pageScript).toContain('function onEditorImagesChange(urls : string[]) : void {');
    // 页面不再直接持有选图器（防两套流水线再次分叉）
    expect(pageScript).not.toContain('useForumImagePicker(');
  });

  it('#1949 编辑器把当前全量灌进去、保存时整份提交（全量替换语义）', () => {
    expect(pageScript).toContain('editorImages.value = images.slice()');
    expect(pageScript).toContain('const images = editorImages.value.slice()');
    expect(pageScript).toContain('上传中');
  });
});

describe('#1082 老路径不受影响：/api/questions/:id/note 与 practice-do 笔记写入', () => {
  it('题目维度三个端点逐字仍在 api/questionInteraction.uts（出口家族已收口至 mapper，端点字面量不变）', () => {
    const qi = read('api/questionInteraction.uts');
    // PR-E #1665 的出口收紧只换「谁发这个请求」（get/put → getMapped/requestMapped），
    // 端点路径三处逐字原样 —— 老契约（path + method）没动。
    expect(qi).toContain('getMapped<QuestionNote>(`/questions/${questionId}/note`, null,');
    // #1734 问题 2：PUT 面收口到 putMapped 短径（方法由出口名承载），端点模板逐字不变
    expect(qi).toContain('putMapped<QuestionNote>(`/questions/${questionId}/note`, payload,');
    expect(qi).toContain('del(`/questions/${questionId}/note`)');
  });

  it('usePracticeNotes 仍从老 api 取三件套（写入路径未被本票改写）', () => {
    const uts = read('pages/practice/composables/usePracticeNotes.uts');
    expect(uts).toContain("import { getNoteApi, saveNoteApi, deleteNoteApi } from '../../../api/questionInteraction'");
    expect(uts).toContain('saveNoteApi(questionId, noteContent.value)');
  });

  it('新页不碰 practice-do 与 usePracticeNotes（同一资源两条路径各自成立）', () => {
    expect(api).toContain('api/questionInteraction.uts');
    expect(api).toContain('逐字不变');
    expect(page).not.toContain('usePracticeNotes');
  });
});

describe('#1082 判据自检：关键断言能判红（不是恒绿的假守护）', () => {
  const pagesConf = JSON.parse(read('pages.json'));
  const registered = new Set(pagesConf.pages.map((p) => p.path));

  it('路由登记判据能判红：没注册的 path 不会被认作已注册', () => {
    expect(registered.has('pages/profile/notebook')).toBe(true);
    expect(registered.has('pages/profile/notebook-typo')).toBe(false);
  });

  it('跳题键判据能判红：目标页读 question_id，但不读 camelCase questionId', () => {
    const target = read('pages/practice/practice-do.uvue');
    const body = target.slice(target.indexOf('onLoad((options'), target.indexOf('onLoad((options') + 600);
    expect(body).toContain("options['question_id']");
    expect(body).not.toContain("options['questionId']");
  });

  it('三态顺序判据有区分度：失败态与空态锚点互不相同（否则顺序断言恒空跑）', () => {
    const err = pageTemplate.indexOf('v-if="loadError.length > 0"');
    const empty = pageTemplate.indexOf('v-else-if="items.length == 0"');
    expect(err).toBeGreaterThan(-1);
    expect(empty).toBeGreaterThan(-1);
    expect(err).not.toBe(empty);
  });
});

describe('#1082 uvue 兼容性（pages/profile/notebook.uvue 单编译单元）', () => {
  it('不使用 uvue 不支持的 CSS 属性与单位', () => {
    expect(/(^|[;{\s])gap\s*:/.test(pageStyle)).toBe(false);
    expect(pageStyle.includes('row-gap')).toBe(false);
    expect(pageStyle.includes('column-gap')).toBe(false);
    expect(pageStyle.includes('var(--')).toBe(false);
    expect(pageStyle.includes('currentColor')).toBe(false);
    expect(pageStyle.includes('calc(')).toBe(false);
    expect(/\d+(vh|vw)\b/.test(pageStyle)).toBe(false);
    expect(pageStyle.includes('display: grid')).toBe(false);
    expect(/transition|animation/.test(pageStyle)).toBe(false);
    expect(pageStyle.includes('max-height')).toBe(false);
  });

  it('只使用 class 选择器（无 tag / id / 伪类 / 属性选择器）', () => {
    expect(/:(hover|active|focus|first-child|last-child|nth-child|before|after)/.test(pageStyle)).toBe(false);
    expect(/^\s*(view|text|image|scroll-view|button|textarea)\s*\{/m.test(pageStyle)).toBe(false);
    expect(/^\s*#[\w-]+\s*\{/m.test(pageStyle)).toBe(false);
    expect(/^[^.@}\s][\w-]*\s*\{/m.test(pageStyle)).toBe(false);
  });

  it('模板与样式中的 class 一一对应（无死样式、无裸 class）', () => {
    const script = pageScript;
    const used = new Set();
    for (const m of pageTemplate.matchAll(/(?<!:)class="([^"]+)"/g)) {
      m[1].split(/\s+/).filter(Boolean).forEach((c) => used.add(c));
    }
    for (const m of pageTemplate.matchAll(/:class="([^"]+)"/g)) {
      const expr = m[1];
      for (const q of expr.matchAll(/'?([A-Za-z][A-Za-z0-9_-]*)'?\s*:/g)) used.add(q[1]);
      for (const q of expr.matchAll(/'([^']+)'/g)) {
        const after = expr.slice(q.index + q[0].length);
        const before = expr.slice(0, q.index).trimEnd();
        if (q[1].length > 0 && !after.trimStart().startsWith(':') && !/(==|!=|===|!==)$/.test(before)) used.add(q[1]);
      }
    }
    expect(script.length).toBeGreaterThan(0);
    const defined = new Set();
    for (const m of pageStyle.matchAll(/\.([A-Za-z][A-Za-z0-9_-]*)/g)) defined.add(m[1]);

    expect([...used].filter((c) => !defined.has(c))).toEqual([]);
    expect([...defined].filter((c) => !used.has(c))).toEqual([]);
  });

  it('样式块声明 lang="scss"（本页无 SCSS 变量，但遵守 .uvue 约定）', () => {
    expect(page).toMatch(/<style lang="scss">/);
  });
});
