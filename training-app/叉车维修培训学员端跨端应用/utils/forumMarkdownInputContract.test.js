/**
 * 论坛**输入区形态**契约（#1240 P3；ADR-0025 ⑥-5/⑥-6、**⑨**，根 ADR-0052 决策①/②/⑧）
 *
 * ## 这是**接线守护**，不是 ③ 门证据（`docs/agents/guards.md`）
 *
 * 它守的是「形态接线没有被悄悄拆掉」：模板里那几条 `v-if` 闸门、两组控件没被换成同款、
 * 图片的入口还在、两个页面共用同一个组件。这些都是**源码结构**，node 里跑不出来
 * （`.uvue` 的模板/样式不参与 UTS 行为缝）。
 *
 * **行为面由谁承重**（缺了它本文件会假绿，故逐条点名）：
 *   · 「按钮承诺的语法必须真能渲染」⇒ `utils/markdownToolbarBehavior.test.js`（真执行 round-trip，
 *     含「加一枚未声明按钮」「代码块承诺落空」两种坏实现的必红取证）；
 *   · 「格式档位选哪一支」⇒ `utils/forumBodyBehavior.test.js`（真执行 `forumContentBlocks` 产出物）；
 *   · 「作者的声明真的进/不进载荷」⇒ `utils/forumContentFormatBehavior.test.js`（真执行 `api/forum.uts`，
 *     创建/回复**必须带**、编辑**必须不带**两个反方向）；
 *   · 「图片入口交给选择器的来源与额度」⇒ `utils/forumImagePickerBehavior.test.js`（真执行 picker）。
 *
 * ## 判据来源（逐条对应票面验收标准，不自己加戏）
 *
 * ADR-0025 ⑥-5：编写/预览可切；工具栏可横滑；长按出中文提示；**图片走单一入口**（⑨ 于 2026-09-22
 * **取代 ⑦ 的双入口**）；**纯文本档不出现 tab / 工具栏 / 能力提示行**；能力提示行只讲边界、不讲能力清单。
 * 根 ADR-0052 决策②：**数据档位（会永久保存）与视图档位（临时）形态必须不同** ——
 * 同卡片并排两组同款胶囊，用户分不清哪组会永久保存。
 */
const path = require('path');

/** 读源码一律经共享读者归一 EOL（ADR-0019）：与检出平台无关，Windows CRLF 也免疫。 */
const { readText } = require('./utsHarness');
const ROOT = path.join(__dirname, '..');
const read = (rel) => readText(path.join(ROOT, rel));

const INPUT_REL = 'pages/forum/components/forum-markdown-input.uvue';
const CREATE_REL = 'pages/forum/forum-create.uvue';
const DETAIL_REL = 'pages/forum/forum-detail.uvue';
const COMPOSER_REL = 'composables/useReplyComposer.uts';
const PICKER_REL = 'composables/useForumImagePicker.uts';
/** #2641：发帖页表单域整域搬进 composable（页面壳层零自持状态），格式轴判据随之落在这里 */
const FORM_REL = 'pages/forum/composables/useForumCreateForm.uts';

const input = read(INPUT_REL);
const createPage = read(CREATE_REL);
const detailPage = read(DETAIL_REL);
/** #2691：回复浮层（含输入区实例与平台分叉）已从详情页拆出（ADR-0023 ③ 拆而不覆盖） */
const replyPanel = read('pages/forum/components/forum-reply-panel.uvue');
const composer = read(COMPOSER_REL);
const form = read(FORM_REL);

// ===== ① 形态只有一份：发帖与回复共用同一个组件 =====

describe('形态只有一份：发帖表单与回复栏共用同一个输入区组件（根 ADR-0052 决策①）', () => {
  it('发帖用共享记号输入区；回复浮层改用 WYSIWYG（能力端）/ 保留记号输入区（平台例外）', () => {
    // 发帖面（#2641 尚未接 WYSIWYG）继续用共享记号输入区
    expect(createPage).toContain("from './components/forum-markdown-input.uvue'");
    expect(createPage).toContain('variant="topic"');
    // 回复面（本票 #2642）：能力端走 WYSIWYG，平台例外仍用同一份记号输入区
    // #2691：输入区实例随浮层搬进 forum-reply-panel（详情页只挂浮层）
    expect(replyPanel).toContain("from '../../../components/forum-wysiwyg-input.uvue'");
    expect(replyPanel).toContain('variant="reply"');
  });

  it('平台例外在**编译期**摘掉 WYSIWYG（与发帖面同一口径），页面不自己探测端别', () => {
    // 无 editor 的小程序上，组件连 import 都不该进包 —— 运行期 if 挡不住「模块不存在」的编译错误
    expect(replyPanel).toContain('#ifndef MP-ALIPAY || MP-BAIDU || MP-TOUTIAO');
    // ADR-0032：平台判据全仓唯一（composables/useLoginProviders.uts），页面不得再探测
    expect(detailPage).not.toContain('uniPlatform');
    expect(detailPage).not.toContain('getProviderSync');
  });

  it('旧的重复形态已退场：页面里不再自持 textarea / 回复行输入（否则会与组件里的那份漂移）', () => {
    expect(createPage).not.toContain('class="form-textarea"');
    expect(detailPage).not.toContain('class="reply-input"');
    // 也删掉了配套的死 CSS（ui-conventions：删 hint / 迁形态时同步删 class）
    expect(createPage).not.toContain('.form-textarea {');
    expect(detailPage).not.toContain('.reply-bar-row {');
  });

  it('五键工具栏（#3309：标题/列表/引用/代码/分割）只在这一个文件里实现', () => {
    expect(input).toContain('@longpress="onToolbarLongPress(idx)"');
    expect(input).toContain('@click="onToolbarTap(idx)"');
    for (const [rel, src] of [[CREATE_REL, createPage], [DETAIL_REL, detailPage]]) {
      expect([rel, src.includes('@longpress')]).toEqual([rel, false]);
    }
  });
});

// ===== ② 纯文本档不出现 tab / 工具栏 / 能力提示行（⑥-5）=====

describe('纯文本档不出现 tab / 工具栏 / 边界提示行（ADR-0025 ⑥-5，照根 ADR-0052 决策⑧）', () => {
  it('视图档位（下划线 tab）由 `isMarkdown` 闸门把守', () => {
    expect(input).toContain('<view v-if="isMarkdown" class="view-tabs">');
    expect(input).toContain('<text class="view-tab-text"');
    // 「编写 | 预览」两档都在
    expect(input).toContain("onSelectView('edit')");
    expect(input).toContain("onSelectView('preview')");
  });

  it('工具栏由 `isMarkdown` 闸门把守：五枚中文键固定单行，不横滑不折行（#3309）', () => {
    expect(input).toContain('<view v-if="isMarkdown" class="toolbar-row">');
    expect(input).not.toContain('toolbar-scroll');
    expect(input).not.toContain('scroll-x="true"');
    expect(input).toContain('v-for="(btn, idx) in toolbarButtons"');
    expect(input).toContain('{{ btn.label }}');
    expect(input).not.toContain('{{ btn.syntax }}');
    // 五键规格：高 88rpx / 圆角 12rpx / 1px 边框 / 间距 16rpx / 字号 28rpx
    expect(input).toMatch(/\.toolbar-row \{[\s\S]*?flex-direction: row;/);
    expect(input).toMatch(/\.toolbar-row \{[\s\S]*?margin-top: 16rpx;/);
    expect(input).toMatch(/\.toolbar-row \{[\s\S]*?\}/);
    const rowBlock = input.match(/\.toolbar-row \{[\s\S]*?\}/)[0];
    expect(rowBlock).not.toContain('flex-wrap');
    expect(input).toMatch(/\.toolbar-cell \{[\s\S]*?flex: 1;[\s\S]*?padding-left: 16rpx;/);
    expect(input).toMatch(/\.toolbar-cell-first \{[\s\S]*?padding-left: 0;/);
    // 高 88rpx 走 min-height（uvueFixedHeightTextContract R1：定高文字容器会随字号跟随裁字）
    expect(input).toMatch(/\.toolbar-item \{[\s\S]*?flex: 1;[\s\S]*?min-height: 88rpx;[\s\S]*?border-radius: 12rpx;[\s\S]*?border: 1px solid \$border-color;/);
    const itemBlock = input.match(/\.toolbar-item \{[\s\S]*?\}/)[0];
    expect(itemBlock).not.toMatch(/(?<!min-)height:/);
    expect(input).toMatch(/\.toolbar-item-text \{[\s\S]*?font-size: 28rpx;/);
    expect(input).not.toContain('font-family: monospace');
  });

  it('五键按固定顺序渲染中文文案（标题、列表、引用、代码、分割），不再是 ### - > ``` --- 记号壳', () => {
    expect(input).toContain('label: toolbarLabel(members[i])');
    expect(input).not.toContain('toolbarSyntax');
    for (const label of ['标题', '列表', '引用', '代码', '分割']) {
      // 模板不硬编码中文键名，文案单点在 utils/markdownToolbar.toolbarLabel（只查可见模板，注释里的说明不算：剥注释）
      const tmplVisible = input.slice(0, input.indexOf('<script')).replace(/<!--[\s\S]*?-->/g, '');
      expect([label, tmplVisible.includes(label)]).toEqual([label, false]);
    }
  });

  it('五键复用 #3306 共享按压原语：模板挂 pressClass / hoverClass / 三触摸事件，共享类后置导入', () => {
    expect(input).toContain("import { usePressable } from '../../../composables/usePressable'");
    expect(input).toContain('const { pressClass, hoverClass, onDown, onUp, onCancel } = usePressable()');
    const tag = input.match(/<view class="toolbar-item"[\s\S]*?>/);
    expect(tag).not.toBeNull();
    for (const attr of [':class="pressClass"', ':hover-class="hoverClass"', '@touchstart="onDown"', '@touchend="onUp"', '@touchcancel="onCancel"']) {
      expect([attr, tag[0].includes(attr)]).toEqual([attr, true]);
    }
    expect(tag[0]).not.toContain('FORUM_PRESS_CLASS');
    // 共享视觉类必须在基础规则与 MP 覆盖层之后导入，才能覆盖 .toolbar-item 的底色
    const style = input.slice(input.indexOf('<style'));
    const imp = style.indexOf("@import '../../../styles/forum-press.scss';");
    expect(imp).toBeGreaterThan(style.indexOf('.toolbar-item {'));
    expect(imp).toBeGreaterThan(style.lastIndexOf('/* #endif */'));
    expect(input).not.toContain('background-color: rgba(0, 0, 0, 0.06)');
  });

  it('能力提示行由 `isMarkdown` 闸门把守，且**只讲边界**（不提能力清单）', () => {
    expect(input).toContain('<text v-if="isMarkdown" class="boundary-notice">{{ boundaryNotice }}</text>');
    // 判据是「闸门表达式里没有取反」：纯文本档不许出现这三样
    const guarded = input.match(/v-if="isMarkdown[^"]*"/g) || [];
    expect(guarded.length).toBeGreaterThanOrEqual(3);
    expect(input).not.toMatch(/v-if="!isMarkdown/);
    // 文案单点在 utils/forumDisplay，组件不另抄一份中文
    expect(input).toContain('FORUM_MARKDOWN_BOUNDARY_NOTICE');
    expect(input).not.toContain('表格与图表显示原文');
  });
});

// ===== ③ 两组档位形态必须不同（根 ADR-0052 决策②）=====

describe('数据档位死胶囊已删（#3312）：视图下划线 tab 保留', () => {
  it('「纯文本｜Markdown」胶囊整个退出：模板 / 数据 / 按压实例 / 事件 / 样式 / 档位常量 import 都不在', () => {
    for (const dead of ['format-row', 'format-chip', 'format-chip-hit', 'format-chip-text', 'formatOptions',
      'FORMAT_TEXT', 'FORMAT_MARKDOWN', 'onSelectFormat', 'showFormatSwitch', 'show-format-switch',
      'fmtPressClass', 'fmtHoverClass', 'fmtDown', 'fmtUp', 'fmtCancel', 'update:format', '.ml-16']) {
      expect([dead, input.includes(dead)]).toEqual([dead, false]);
    }
    expect(input).not.toContain('纯文本');
    expect(input).not.toContain('Markdown</text>');
  });

  it('视图档位 = 下划线 tab（靠 border-bottom 表达选中），不是第二个胶囊', () => {
    // #2536（规格 #2493 批 B+C）：旧主色 #2979ff 清退后，下划线改走 $primary-color
    expect(input).toMatch(/\.view-tab\.active \{[\s\S]*?border-bottom: 4rpx solid \$primary-color/);
    // 两类不共用样式类
    for (const cls of ['format-row', 'format-chip', 'format-chip-text']) {
      expect([cls, input.includes('view-tab ' + cls)]).toEqual([cls, false]);
    }
  });
});

// ===== ④ 图片：单一入口 → 系统选择器（ADR-0025 ⑨，2026-09-22 取代 ⑦ 的双入口）=====

describe('图片走**单一入口**：一个 add-image PNG 方块弹系统选择器（相册 / 相机由系统给）', () => {
  it('组件只渲染一个入口，事件里不再带来源（双入口形态已退场）', () => {
    expect(input).toContain('@click="onAddImage"');
    expect(input).toContain("emit('add-image')");
    // 双入口（两个常驻方块、各自传来源）与它的两份文案都已退场
    expect(input).not.toContain("onAddImage('camera')");
    expect(input).not.toContain("onAddImage('album')");
    expect(input).not.toContain("'拍照'");
    expect(input).not.toContain("'相册'");
    // #3312：方块上的功能图标换成统一 PNG（uploading 时的截断省略号仍是字符）；回复侧仍不出计数（`variant` 闸门）
    expect(input).not.toContain('＋');
    expect(input).toContain('/static/icons/forum/add-image.png');
    expect(input).toContain('imageCounter');
    expect(input).toContain("variant != 'reply'");
  });

  it('图片流水线只有一份：`sourceType: [\'album\', \'camera\']` 落在共享 picker 里，宿主不再各持 chooseImage', () => {
    const picker = read(PICKER_REL);
    expect(picker).toContain("sourceType: ['album', 'camera']");
    // 双入口的「来源直达」（`sourceType: [source]`）在三个文件里都已退场
    for (const [rel, src] of [[CREATE_REL, createPage], [COMPOSER_REL, composer], [PICKER_REL, picker]]) {
      expect([rel, src.includes('sourceType: [source]')]).toEqual([rel, false]);
    }
    // 宿主不再自持流水线 —— 否则就是评审指出过的「形态只有一份、图片却是两份」
    for (const [rel, src] of [[CREATE_REL, createPage], [COMPOSER_REL, composer]]) {
      expect([rel, src.includes('uni.chooseImage')]).toEqual([rel, false]);
      expect([rel, src.includes('uploadForumImageApi')]).toEqual([rel, false]);
    }
  });

  it('图片限额只有一处来源（`constants/app`），宿主各报自己那一档、组件不持缺省值', () => {
    const appConst = read('constants/app.uts');
    expect(appConst).toContain('export const FORUM_MAX_TOPIC_IMAGES = 9');
    expect(appConst).toContain('export const FORUM_MAX_REPLY_IMAGES = 3');
    expect(createPage).toContain(':max-images="topicImageLimit"');
    expect(detailPage).toContain(':max-images="replyImageLimit"');
    // 组件不持第三个缺省值：`maxImages` 是**必填** prop
    expect(input).toContain('maxImages: number');
    expect(input).not.toContain('maxImages: 9');
  });
});

// ===== ⑤ 编辑态：不出现档位控件，按帖子原格式呈现（Q5 裁定）=====

describe('编辑态不给档位控件，只按帖子**原格式**决定形态（编辑不变式的形态侧）', () => {
  it('档位控件已整体退出（#2641 偏好不再存在；#3312 两个调用点的死 prop 与组件侧 prop 一并删除）', () => {
    expect(createPage).not.toContain('showFormatSwitch');
    expect(createPage).not.toContain('show-format-switch');
    expect(input).not.toContain('showFormatSwitch');
    expect(form).not.toContain('authorFormat');
  });

  it('编辑态回填读详情 DTO 的 `content_format`（选择形态的依据），且**不写回载荷**', () => {
    expect(form).toContain('editFormat.value = data.content_format');
    // 生效档位：资源态恒纯文本；编辑态用帖子原格式；新建态一律 markdown（#2641 AC①）
    expect(form).toMatch(/if \(isResourceMode\.value\) return FORMAT_TEXT/);
    expect(form).toMatch(/return isEdit\.value \? editFormat\.value : FORMAT_MARKDOWN/);
    // 「不写回载荷」的行为面由 forumContentFormatBehavior 真执行承重（PUT 键集合不含 content_format）
    expect(form).not.toMatch(/updateForumTopicApi\([^)]*content_format/);
  });

  it('作者记忆位两腿都退出：发帖侧 #2641 已撤、回复侧 #2642 已撤，模块与存储键 #2643 下线', () => {
    // 模块本体已删 ⇒ 钉「模块路径 + 存储键」，不钉已不存在的函数名（#2643）
    for (const src of [createPage, form, composer]) {
      expect(src).not.toContain('forumFormatPreference');
      expect(src).not.toContain('forum_author_content_format');
    }
    // 回复侧（本票）：不再读写作者格式偏好，序列化产物固定发 markdown
    expect(composer).toContain('FORMAT_MARKDOWN');
    expect(composer).not.toContain('replyFormat');
    // 平台例外与发帖面同一口径：编译期摘除，不是运行期探测
    expect(composer).toContain('#ifdef MP-ALIPAY || MP-BAIDU || MP-TOUTIAO');
  });
});

// ===== ⑥ 界面层不直引档位常量 / 解析器（P2 立的口径延伸到新组件）=====

describe('界面层只经格式轴：不直引档位常量、不直连解析器', () => {
  it('输入区组件不 import `utils/markdown`，也不出现档位常量或解析器名', () => {
    expect(input).not.toContain("from '../../../utils/markdown'");
    expect(input).not.toContain('SUBSET_');
    expect(input).not.toContain('parseMarkdown');
  });

  it('它接的是三条单点：按钮集 / 格式轴 / 块组件（预览与发布同源）', () => {
    expect(input).toContain('forumToolbarMembers()');
    expect(input).toContain('forumContentBlocks(props.content, props.format)');
    expect(input).toContain('isMarkdownFormat(props.format)');
    expect(input).toContain("from './forum-markdown-blocks.uvue'");
  });
});

// ===== ⑦ 「我的动态」的回复原文 =====
//
// P2 遗留缺口的收口断言（my-forum 的 .reply-content 接格式轴）已随 #1610 删页整块摘除：
// 承载页 pages/forum/my-forum.uvue 是孤儿页（被 personal-activity 四主 tab 覆盖），
// 「我的回复」tab 经 ActivityTopicCard 的 content-format prop 走同一条格式轴
// （activity-topic-card → getContentPreview，#1273）。