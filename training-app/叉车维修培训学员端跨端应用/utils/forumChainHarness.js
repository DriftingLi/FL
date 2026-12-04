/**
 * 论坛**格式轴**的真执行链夹具：`markdown.uts` → `forumBody.uts` → `forumDisplay.uts`
 *
 * 为什么要有这一处（#1273）：`utils/forumDisplay.uts` 从本票起 import 格式轴（列表摘要要先剥成
 * 纯文本，根 ADR-0044），于是**载入它就必须先把上游两层真执行出来**。`utsHarness.loadUts` 是
 * fail-closed 的（缺绑定即抛错），三个在跑 forumDisplay 的套件（`forumBodyBehavior` /
 * `forumImagePickerBehavior` / `markdownToolbarBehavior`）各自抄一份「先 md 再 body 再 display」
 * 的注入表 = 三处需要同步的事实，注入表一变（下次给 forumDisplay 加依赖）就要同时改三处、
 * 漏一处只是多一个红。故收成这一处。
 *
 * **只出模块、不做断言**（口径同 `contractHarness.js`）：判据留在各套件里。
 *
 * ⚠️ 每层都可传**替换后的文件路径**（成对取证把源码改坏后落临时目录再真执行），其余层仍取真源 ——
 * 注入的解析器始终是**真执行**出来的那一份，不是手抄镜像（③ 判据②「它测的是该测的那一支吗」）。
 */
const path = require('path');

const { loadUts } = require('./utsHarness');

const MD_UTS = path.join(__dirname, 'markdown.uts');
const INLINE_UTS = path.join(__dirname, 'markdownInline.uts');
const BODY_UTS = path.join(__dirname, 'forumBody.uts');
const DISPLAY_UTS = path.join(__dirname, 'forumDisplay.uts');
const MENTION_UTS = path.join(__dirname, 'forumMention.uts');
const TAIL_UTS = path.join(__dirname, 'mentionTail.uts');
const DELTA_UTS = path.join(__dirname, 'forumDeltaMarkdown.uts');

/**
 * @ 提及尾部口径 leaf（真执行的 `utils/mentionTail.uts`；#3090 起是 forumMention 与
 * forumDeltaMarkdown 的共同上游）。它自身零依赖（白名单锁的前提），空绑定即可载入。
 */
function mentionTailModule(file) {
  return loadUts(file || TAIL_UTS, {});
}

/** 解析器与档位常量（真执行的 `utils/markdown.uts`）。`file` 传**变异副本**时用它（成对取证）。 */
function markdownModule(file) {
  return loadUts(file || MD_UTS, {});
}

/**
 * 行内分词器（真执行的 `utils/markdownInline.uts`）。#1472 起它是格式轴的**第二个上游**：
 * `forumBody` 既桥解析器出块，也桥它出 runs / 取投影叶子。
 */
function markdownInlineModule(file) {
  return loadUts(file || INLINE_UTS, {});
}

/**
 * forumMention 的 leaf 注入面（#3090 单点，唯一一份映射）：只给它实际 import 的五个名字，
 * 三个以别名映射（避免与 forumMention 自身导出/私有函数同名撞「Identifier already declared」，
 * #1404 同族）。不整包 spread leaf —— leaf 的 activeMentionStartAtTail 与 forumMention 同名
 * 私有函数会撞重复声明。消费方（forumMentionModule / forumMentionBehavior / 对拍成对取证）
 * 一律经此取注入面，别各抄一份（抄一份就多一个漂移面）。
 */
function mentionTailBindingsForMention(tail) {
  return {
    isMentionBoundary: tail.isMentionBoundary,
    isMentionedInText: tail.isMentionedInText,
    leafTrimMentionQuery: tail.trimMentionQuery,
    leafStripActiveMentionTail: tail.stripActiveMentionTail,
    leafActiveMentionStartAtTail: tail.activeMentionStartAtTail,
  };
}

/** @ 提及纯函数（真执行的 `utils/forumMention.uts`；#3049 起是格式轴的第三个上游，#3090 起注入 mentionTail leaf） */
function forumMentionModule(file) {
  return loadUts(file || MENTION_UTS, mentionTailBindingsForMention(mentionTailModule()));
}

/**
 * delta 序列化器（真执行的 `utils/forumDeltaMarkdown.uts`；#3090 起白名单依赖 mentionTail leaf）。
 * 白名单恰好一条（forumDeltaMarkdownBehavior「模块契约」组钉死），故注入面 = leaf 的导出，不加别的。
 */
function forumDeltaMarkdownModule(file) {
  return loadUts(file || DELTA_UTS, { ...mentionTailModule() });
}

/** 格式轴（真执行的 `utils/forumBody.uts`，注入上游那三份：解析器 + 分词器 + 提及） */
function forumBodyModule(md, file, inline, mention) {
  const m = md || markdownModule();
  const k = inline || markdownInlineModule();
  const t = mention || forumMentionModule();
  return loadUts(file || BODY_UTS, {
    parseMarkdown: m.parseMarkdown,
    SUBSET_FORUM: m.SUBSET_FORUM,
    SUBSET_CHAPTER: m.SUBSET_CHAPTER,
    splitInlineRuns: k.splitInlineRuns,
    inlineRunsPlainText: k.inlineRunsPlainText,
    inlineLinkDomain: k.inlineLinkDomain,
    applyMentionsToRuns: t.applyMentionsToRuns,
  });
}

/** 展示层（真执行的 `utils/forumDisplay.uts`，注入上游那一份格式轴） */
function forumDisplayModule(body, file) {
  const b = body || forumBodyModule();
  return loadUts(file || DISPLAY_UTS, {
    forumContentPlainText: b.forumContentPlainText,
    FORMAT_TEXT: b.FORMAT_TEXT,
  });
}

/** 一次拿到全链（各套件按需要的那一层取用；`overrides` 传 `{ md?, inline?, body?, display? }` 变异副本路径） */
function forumChain(overrides) {
  const o = overrides || {};
  const md = markdownModule(o.md);
  const inline = markdownInlineModule(o.inline);
  const body = forumBodyModule(md, o.body, inline);
  return { md, inline, mention: forumMentionModule(o.mention), body, display: forumDisplayModule(body, o.display) };
}

module.exports = {
  MD_UTS,
  INLINE_UTS,
  BODY_UTS,
  DISPLAY_UTS,
  MENTION_UTS,
  TAIL_UTS,
  DELTA_UTS,
  markdownModule,
  markdownInlineModule,
  mentionTailModule,
  mentionTailBindingsForMention,
  forumMentionModule,
  forumDeltaMarkdownModule,
  forumBodyModule,
  forumDisplayModule,
  forumChain,
};
