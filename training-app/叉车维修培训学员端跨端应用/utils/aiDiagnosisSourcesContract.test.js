/**
 * 诊断来源资料契约测试（#988）—— 源码契约测试缝（读源文本、断言语义；与
 * `aiFeatureEntryWiringContract` / `aiChatImageContract` 同款）。
 *
 * 为什么需要它：`pages/ai-assistant/ai-assistant.uvue` 与新增的
 * `components/ai-chat/ai-chat-sources.uvue` 都无法在 jest import（uvue），而本票的
 * 行为链横跨四层，任何一层断了都「不报错、不崩溃、只是看不见出处」：
 *
 *   后端 SSE `sources` 事件 → `handleStreamSSEEvent` 分支 → `onSources` 回调
 *   → `useAiChat` 挂到助手消息 → 气泡渲染来源组件
 *   回看路径：`GET /sessions/:id/messages` 的 sources 列 → `buildSessionMessage` → 同一字段
 *
 * 断言纪律（沿用 #999 的教训，重要）：**不得**靠「某行存在」代替「在正确的位置被调用」。
 * 本文件把每条断言压在**函数体切片**里（`fnBody()` 大括号配平，防 #921 那个「切片越界到文件尾」
 * 的假绿路径），并对**注入变异的样本**断言检测器会判红（防「空跑假绿」）。
 *
 * 已知边界（如实声明）：本票**无后端改动**（`sources` 事件与 `ai_chat_messages.sources` 列
 * 早在 ADR-0032 / ADR-0033 落地）。契约测试只能钉客户端这一半；真机门与本地编译门
 * （移动端 `docs/adr/0008` 的 ①②④）另行执行并在 PR 证据段如实记录。
 */
const path = require('path');

/** 读源码一律经共享读者归一 EOL（ADR-0019）：与检出平台无关，Windows CRLF 也免疫。 */
const { readText } = require('./utsHarness');
const ROOT = path.join(__dirname, '..');
const read = (p) => readText(path.join(ROOT, p));

const API = read('api/aiAssistant.uts');
const CHAT = read('composables/useAiChat.uts');
const TYPES = read('types/ai.uts');
const TYPES_INDEX = read('types/index.uts');
const SOURCES = read('components/ai-chat/ai-chat-sources.uvue');
const BUBBLE = read('components/ai-chat/ai-chat-bubble.uvue');
const PAGE = read('pages/ai-assistant/ai-assistant.uvue');
// 诊断入口的唯一载体（#2593 / ADR-0009 2026-11-16 修订 ②）：专项页已退役，诊断对话是同一页
// 的 fault_diagnosis scope ⇒ 本文件全部判据读 PAGE，按 isDiagnosis / activeScope 断言。

/** 取某个函数体（大括号配平，切到闭合处为止）—— 防止切片越界到文件尾造成假绿。 */
function fnBody(src, sig) {
  const start = src.indexOf(sig);
  if (start < 0) throw new Error(`找不到源码片段: ${sig}`);
  const open = src.indexOf('{', start);
  if (open < 0) throw new Error(`片段后找不到 '{': ${sig}`);
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') {
      depth--;
      if (depth === 0) return src.slice(open + 1, i);
    }
  }
  throw new Error(`大括号不配平: ${sig}`);
}

/** SSE 处理器里 `sources` 分支之后的那段文本（分支被删/被搬走 ⇒ 返回空串） */
function sseSourcesBranch(src) {
  const body = fnBody(src, 'function handleStreamSSEEvent');
  const i = body.indexOf("event == 'sources'");
  return i < 0 ? '' : body.slice(i);
}

/** 来源组件 `<style>` 块内容 */
function styleBlock(src) {
  const m = src.match(/<style[^>]*>([\s\S]*?)<\/style>/);
  if (!m) throw new Error('找不到 <style> 块');
  return m[1];
}

describe('#988 诊断来源资料消费契约', () => {
  // ────────────────────────────────────────────────────────────────
  describe('① SSE：`sources` 事件必须被解析并回调（此前被静默丢弃）', () => {
    it('`sources` 分支在 handleStreamSSEEvent 内、且真的调用了解析与回调', () => {
      const branch = sseSourcesBranch(API);
      expect(branch.length).toBeGreaterThan(0);                       // 锚点：分支得在
      expect(branch).toContain('parseDiagnosisSources(');              // 解析走单点
      expect(branch).toContain('callbacks.onSources(');                // 回调真的被调用
    });

    it('①b 检测器自检：删掉整个分支后，① 的判据必须判红（防空跑假绿）', () => {
      const branch = sseSourcesBranch(API);
      const mutated = API.replace(branch, '\n\t\t// 分支被删（变异样本）\n');
      expect(sseSourcesBranch(mutated)).toBe('');                      // 切片找不到入口
      expect(sseSourcesBranch(mutated)).not.toContain('callbacks.onSources(');
    });

    it('①c 检测器自检：分支还在、但回调被换成空实现时，① 的判据必须判红', () => {
      const branch = sseSourcesBranch(API);
      const mutated = API.replace(branch, branch.replace(
        'callbacks.onSources(parseDiagnosisSources(raw as Array<UTSJSONObject>))',
        'void 0'));
      expect(sseSourcesBranch(mutated)).not.toContain('callbacks.onSources(');
    });

    it('`StreamChatCallbacks` 暴露 onSources（否则回调无从传进来）', () => {
      const t = fnBody(API, 'export type StreamChatCallbacks');
      expect(t).toMatch(/onSources\s*\?:\s*\(/);
    });

    it('兜底：分支带 try/catch，坏 payload 不得把整条流打断', () => {
      const branch = sseSourcesBranch(API);
      expect(branch).toContain('try {');
      expect(branch).toContain('catch');
    });
  });

  // ────────────────────────────────────────────────────────────────
  describe('② 单点解析：实时与回看走同一份实现（形状必须一致）', () => {
    it('`parseDiagnosisSources` 只定义一次', () => {
      const defs = API.match(/function parseDiagnosisSources\s*\(/g) || [];
      expect(defs.length).toBe(1);
    });

    it('定义体把 metadata 展平并按字段兜底（page_start / page_end / source_url）', () => {
      const body = fnBody(API, 'export function parseDiagnosisSources');
      expect(body).toContain("item['metadata']");
      expect(body).toContain("m['page_start']");
      expect(body).toContain("m['page_end']");
      expect(body).toContain("m['source_url']");
      expect(body).toContain('toNumber(');            // 数字字段兜底
    });

    it('空 text 的坏条目被丢弃（不给用户渲染空气泡）', () => {
      const body = fnBody(API, 'export function parseDiagnosisSources');
      expect(body).toMatch(/text\.length == 0\)\s*continue/);
    });

    it('两处调用点都在：SSE 分支 与 buildSessionMessage', () => {
      expect(sseSourcesBranch(API)).toContain('parseDiagnosisSources(');
      expect(fnBody(API, 'function buildSessionMessage')).toContain('parseDiagnosisSources(');
    });
  });

  // ────────────────────────────────────────────────────────────────
  describe('③ 回看：`buildSessionMessage` 必须读 sources 列并落到消息字段上', () => {
    it('读 `obj[\'sources\']` 且赋给 `msg.sources`', () => {
      const body = fnBody(API, 'function buildSessionMessage');
      expect(body).toContain("obj['sources']");
      expect(body).toContain('msg.sources = ');
    });

    it('③b 检测器自检：删掉映射后必须判红', () => {
      const body = fnBody(API, 'function buildSessionMessage');
      const mutated = API.replace(body, body.replace('msg.sources = ', '/* dropped */ '));
      expect(fnBody(mutated, 'function buildSessionMessage')).not.toContain('msg.sources = ');
    });

    it('空数组不写入字段（避免 `sources: []` 让气泡的多余判断为真）', () => {
      const body = fnBody(API, 'function buildSessionMessage');
      expect(body).toMatch(/list\.length > 0[\s\S]{0,40}msg\.sources = list/);
    });
  });

  // ────────────────────────────────────────────────────────────────
  describe('④ 类型层：AiSessionMessage 有 sources，AiDiagnosisSource 已导出', () => {
    it('`AiDiagnosisSource` 三字段形状（id/text 必填，页码与 URL 可选）', () => {
      const body = fnBody(TYPES, 'export type AiDiagnosisSource');
      expect(body).toMatch(/id\s*:\s*string/);
      expect(body).toMatch(/text\s*:\s*string/);
      expect(body).toMatch(/page_start\s*\?\s*:\s*number/);
      expect(body).toMatch(/page_end\s*\?\s*:\s*number/);
      expect(body).toMatch(/source_url\s*\?\s*:\s*string/);
    });

    it('`AiSessionMessage.sources` 是可选字段', () => {
      const body = fnBody(TYPES, 'export type AiSessionMessage');
      expect(body).toMatch(/sources\s*\?\s*:\s*AiDiagnosisSource\[\]/);
    });

    it('barrel 导出带上新类型（消费方从 types/index 取）', () => {
      expect(TYPES_INDEX).toContain('type AiDiagnosisSource');
    });
  });

  // ────────────────────────────────────────────────────────────────
  describe('⑤ composable：当轮来源必须挂到那条助手消息上', () => {
    it('`doStreamChat` 给 streamChatApi 传了 onSources 且写入 assistantMsg.sources', () => {
      const body = fnBody(CHAT, 'function doStreamChat');
      expect(body).toContain('onSources:');                       // 回调注册
      expect(body).toContain('assistantMsg.sources = sources');   // 落到同一字段
    });

    it('⑤b 检测器自检：把赋值删掉后必须判红', () => {
      const body = fnBody(CHAT, 'function doStreamChat');
      const mutated = CHAT.replace(
        body, body.replace('assistantMsg.sources = sources', '/* dropped */'));
      expect(fnBody(mutated, 'function doStreamChat'))
        .not.toContain('assistantMsg.sources = sources');
    });
  });

  // ────────────────────────────────────────────────────────────────
  describe('⑥ 渲染：来源组件 + 气泡接线 + 页面传参', () => {
    it('来源组件**不再自己解析**：纯函数走 utils/aiSourcesDisplay（ADR-0007 单点，禁第二实现）', () => {
      // 为什么这条是承重的：这些纯函数原先住在组件里 ⇒ jest 无法 import `.uvue` ⇒ 守护只能
      // 断言**源码文本**（改坏行为、文本还在，测试照样绿）。抽到 utils 后行为由**真执行**的
      // 单测守（`utils/aiSourcesDisplay.test.js` 经 `loadUts` 跑 `.uts` 本体），
      // 本组只守「组件没有长出第二实现」。
      expect(SOURCES).toContain("import { stripImageMarkers, pageLabel } from '../../utils/aiSourcesDisplay'");
      expect(SOURCES).not.toContain('function stripAssistantPrefix');
      expect(SOURCES).not.toContain('function extractImagePaths');
      expect(SOURCES).not.toContain('function stripImageMarkers');
      expect(SOURCES).not.toContain('function pageLabel');
      expect(SOURCES).not.toContain("const IMAGE_OPEN = '<<IMAGE:'");
    });

    it('真单测在位且**真执行**被测物（防「退回手抄镜像、只留文本断言」的回潮）', () => {
      // 锚点：`<<IMAGE:…>>` 的解析行为必须由一份**执行 `.uts` 本体**的测试守（guards.md：
      // 手抄镜像属接线守护、不构成 ③ 门证据）。判据落在执行调用上，不是「文件里有这些名字」。
      const displayTest = read('utils/aiSourcesDisplay.test.js');
      expect(displayTest).toContain("require('./utsHarness')");
      expect(displayTest).toContain("const SRC_REL = 'utils/aiSourcesDisplay.uts'");
      for (const fn of ['extractImagePaths', 'stripImageMarkers', 'expandImageMarkers', 'pageLabel']) {
        expect(displayTest).toContain(fn + '(');          // 四个函数都被**调用**过
      }
      // 反例防线：镜像手抄的形态不得回来（手抄一份函数体 = 本文件迁移前的样子）。
      expect(displayTest).not.toMatch(/^function (extractImagePaths|stripImageMarkers|expandImageMarkers)\(/m);
      // ⚠️ 这里**不**把执行调用写成字面量当锚点：分类器按文本扫「`loadUts` 紧跟左括号」，
      // 写了就会把本文件这个接线守护**误判成行为守护**（实跑 `scripts/classify-guards.mjs` 复核过）。
      // 「有没有真执行」由 `guardClassification.test.js`（H5 迁移台账）+ 分类器判，不归本文件。
    });

    // ── #2262：来源面**不再产出任何 URL**（v1 代理端点随 #2237 退役）──────────────
    it('来源组件不 import 任何 URL 构造器，也不自己拼 base', () => {
      // 反向守：`aiManualUrl` 已随 v1 代理端点退役删除（`api/aiAssistant.uts` 里也没有了），
      // 谁把它引回来（或自己拼 `API_BASE_URL + …`）就等于复活一个「点了必 404」的中间态。
      expect(SOURCES).not.toContain('aiManualUrl');
      expect(SOURCES).not.toContain('API_BASE_URL');
      expect(SOURCES).not.toMatch(/API_BASE_URL\s*\+/);
      expect(API).not.toContain('aiManualUrl');
      expect(API).not.toContain('/diagnosis/manual');
    });

    it('来源面板只出文字 + 页码：没有图片渲染、没有大图预览', () => {
      expect(SOURCES).not.toMatch(/<image\b/);
      expect(SOURCES).not.toContain('uni.previewImage');
      expect(SOURCES).toContain('{{ card.text }}');
      expect(SOURCES).toContain('{{ card.page }}');
    });

    // ── #1279：正文标记展开（气泡是纯文本直出，标记成形即把内网路径露给学员）──────
    it('气泡正文经**本地包装**调 `expandImageMarkers`，且**在插值处**（不是存着不用）', () => {
      expect(BUBBLE).toContain("import { expandImageMarkers } from '../../utils/aiSourcesDisplay'");
      // 断言**产物形状**：`{{ }}` 里真的调了包装函数。只断「import 在」会放过「import 了但模板
      // 仍直出 `{{ content }}`」这种坏实现（本仓反复踩的「片段断言放过 404」同款）。
      // #2328 起插值吃的是**归一后的** `messageContent`（可空 prop 落 null 会把整帧渲染打断）；
      // 断言形状不变：`{{ }}` 里真的调了包装函数，而不是直出正文。
      expect(BUBBLE).toMatch(/\{\{\s*displayContent\(messageContent\)\s*\}\}/);
      expect(BUBBLE).not.toMatch(/\{\{\s*content\s*\}\}/);
      // 包装必须**真的转发**给 utils（否则「包一层」会变成「把展开悄悄丢掉」）。
      expect(BUBBLE).toContain('return expandImageMarkers(value)');
      // 模板**不得**直调 import 函数：uni-app x 编成 `.invoke()` ⇒ Kotlin error18（全工程判据在
      // `utsAndroidCompile.test.js` S 组；本条钉的是「改成合规形状后仍然接得上」这半边）。
      expect(BUBBLE).not.toMatch(/\{\{\s*expandImageMarkers\(/);
    });

    it('⑥c 检测器自检：插值改回直出、或包装不再转发，都必须判红', () => {
      const reverted = BUBBLE.replace('{{ displayContent(messageContent) }}', '{{ content }}');
      expect(/\{\{\s*displayContent\(messageContent\)\s*\}\}/.test(reverted)).toBe(false);
      expect(/\{\{\s*content\s*\}\}/.test(reverted)).toBe(true);   // 反例形状确实长这样
      const stubbed = BUBBLE.replace('return expandImageMarkers(value)', 'return value');
      expect(stubbed).not.toContain('return expandImageMarkers(value)');
    });

    it('展开的实现没在组件里长出第二份（单点在 utils，ADR-0007）', () => {
      for (const f of ['expandImageMarkers', 'pathSegmentOf', 'captionSegmentOf']) {
        expect(BUBBLE).not.toContain(`function ${f}`);
        expect(SOURCES).not.toContain(`function ${f}`);
      }
      expect(SOURCES).not.toContain('expandImageMarkers(');   // 来源面仍用 strip，不是 expand
    });

    it('气泡在助手消息且有来源时才渲染来源组件', () => {
      expect(BUBBLE).toContain("import AiChatSources from './ai-chat-sources.uvue'");
      // #2328：`sources` 是 nullable（历史映射与助手占位消息都填 null），模板只能读归一后的
      // `messageSources` —— 直接 `sources.length` 就是那次「发消息不回复」的崩溃本位。
      // #3277 裁定 3：结构化诊断卡自带「知识来源」段 ⇒ 卡外折叠件让位（同一批来源不重复出现）。
      expect(BUBBLE).toMatch(/v-if="role == 'assistant' && !assistantStructured && messageSources\.length > 0"/);
      expect(BUBBLE).toContain(':sources="messageSources"');
      expect(BUBBLE).not.toMatch(/\bsources\.length\b/);
      expect(BUBBLE).toContain('<AiChatSources');
    });

    it('气泡的 sources 默认值是空数组 ⇒ 未传值的调用方零 diff（R2）', () => {
      expect(BUBBLE).toMatch(/sources\s*:\s*\(\)\s*=>\s*\[\]\s*as\s*AiDiagnosisSource\[\]/);
    });

    it('页面把消息上的 sources 传进气泡（通用区与专项 scope 共用同一处）', () => {
      expect(PAGE).toContain(':sources="msg.sources"');
      expect(PAGE.match(/:sources="msg\.sources"/g).length).toBe(1);
    });
  });

  // ────────────────────────────────────────────────────────────────
  describe('⑧ uvue 约束：新组件的样式块不得踩原生端不支持的写法', () => {
    it('`<style>` 声明 lang="scss"', () => {
      expect(SOURCES).toMatch(/<style lang="scss">/);
    });

    it('样式里没有 `gap`（uvue 静默忽略 ⇒ 布局会坏）', () => {
      expect(styleBlock(SOURCES)).not.toMatch(/\bgap\s*:/);
    });

    it('样式里没有 tag 选择器（uvue 只支持 class / group）', () => {
      expect(styleBlock(SOURCES))
        .not.toMatch(/^\s*(view|text|image|scroll-view|input)\s*\{/m);
    });

    it('样式里没有 CSS 变量（原生端不支持 var(--x)）', () => {
      expect(styleBlock(SOURCES)).not.toContain('var(--');
    });

    it('间距用子元素 margin class（对齐 `gap` 替换模式）', () => {
      expect(styleBlock(SOURCES)).toContain('margin-top');
      expect(SOURCES).toContain("'source-card-gap': ci > 0");
    });
  });

  // ────────────────────────────────────────────────────────────────
  describe('⑨ 专项 scope 不得引入模型前置校验（#2593 结构口径；替代 #1059 的「专项页」断言）', () => {
    // 背景：#988 早期的第二个提交曾给**通用页**的守卫加 `featureKey.length == 0` 前缀，让带键通道
    // 绕开「平台模型列表为空」这道门。**该实现已作废**：#1040 把专项对话搬到独立页，#2593 又把它
    // 并成同一页的 scope ⇒ 结构性判据改为「两条模型校验都只在通用分支（if (!scoped)）里」。
    // 本组守护的是**新结构**：若有人把通用区那道守卫挪到 scope 判断之外，就等于把 #1045 报过的
    // 缺陷重新引入一次 —— 平台模型列表为空时，专项 scope 会再次静默失效（只弹 toast、不发请求）。

    /** 模型前置校验是否只出现在通用分支里：const picked 之后的尾巴不该再有模型列表判断。 */
    function modelGuardsOnlyInGeneric(src) {
      const fn = fnBody(src, 'function onInputSend');
      const cut = fn.indexOf('const picked');
      if (cut < 0) return false;
      const tail = fn.slice(cut);
      if (/models\.value\.length|userModels\.value\.length|请先配置自定义模型/.test(tail)) return false;
      return fn.indexOf('if (!scoped) {') > -1;
    }

    it('专项 scope 的发送路径不做任何模型前置校验', () => {
      const fn = fnBody(PAGE, 'function onInputSend');
      expect(fn.length).toBeGreaterThan(0);              // 锚点：函数在
      expect(fn).toContain('sendInput(');                // 锚点：它确实在发送
      expect(fn).toContain('if (!scoped) {');            // 锚点：通用分支存在
      expect(modelGuardsOnlyInGeneric(PAGE)).toBe(true);
    });

    it('⑨b 检测器自检：把模型守卫挪出通用分支后必须判红', () => {
      const fn = fnBody(PAGE, 'function onInputSend');
      const mutated = PAGE.replace(fn, fn.replace(
        'if (!canSend(text, picked.length)) return',
        "if (models.value.length == 0) { uni.showToast({ title: '暂无可用的 AI 模型', icon: 'none' }); return }\n\t\tif (!canSend(text, picked.length)) return"));
      expect(modelGuardsOnlyInGeneric(mutated)).toBe(false);
    });

    it('专项 scope 不消费模型列表：模型栏与模型选择器都按 !isScoped 收起', () => {
      // #2787：芯片的专业版门去净后，专项态收起仍只靠 isScoped（这条断言的作用不变）
      expect(PAGE).toContain(':show-model-bar="!isScoped"');
      expect(PAGE).toMatch(/<AiChatModelPicker[^>]*v-if="!isScoped"/);
    });
  });
});
