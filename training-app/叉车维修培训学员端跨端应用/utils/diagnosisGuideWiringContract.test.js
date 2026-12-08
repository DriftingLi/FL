/**
 * 诊断引导面的**接线契约**（#2296）—— 源码契约测试缝（读源文本、断言语义）
 *
 * 本文件守的是**票面验收里那几条「接线」判据**，行为那半在 `utils/diagnosisGuideBehavior.test.js`：
 *   · 页面上的诊断专有判定**只经单一判据函数**，不出现按功能键字面比较；
 *   · 引导区整块留白只有一个判据（`guideVisible`），且 `health.ok=false` ⇒ 不渲染；
 *   · 组好的句子**进输入框、不自动发送**（票面「可编辑后再发送」）；
 *   · 取数只有四个 GET（intents / health / systems / faults），没有第五条自造端点。
 *
 * 断言纪律（沿用 #921 评审修正）：函数体一律用 `fnBody()` 限在函数体内（大括号配平），
 * 且「检测器有没有牙」用手工变形样本自证 —— 存在性断言是本仓踩过的假绿。
 */
const path = require('path');

const { readText } = require('./utsHarness');
const { stripMpOverlay } = require('./uvueMpOverlay');
const ROOT = path.join(__dirname, '..');
const read = (p) => readText(path.join(ROOT, p));

// #2593：专项页退役，诊断引导面并入 ai-assistant 的故障诊断 scope
const PAGE = read('pages/ai-assistant/ai-assistant.uvue');
const GUIDE_UI = read('components/ai-chat/ai-chat-diagnosis-guide.uvue');
const COMPOSABLE = read('composables/useDiagnosisGuide.uts');
const API = read('api/aiAssistant.uts');
const CONSTANTS = read('pages/ai-assistant/ai-assistant-constants.uts');
const COMPOSE = read('utils/diagnosisCompose.uts');
const STATE = read('utils/diagnosisGuide.uts');
const INPUT = read('components/ai-chat/ai-chat-input.uvue');

/** 取函数体（大括号配平）——防止切片越界到文件尾造成假绿 */
function fnBody(src, sig) {
  const start = src.indexOf(sig);
  if (start < 0) throw new Error('找不到源码片段: ' + sig);
  const open = src.indexOf('{', start);
  if (open < 0) throw new Error('片段后找不到 { : ' + sig);
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    if (src[i] === '{') depth += 1;
    else if (src[i] === '}') {
      depth -= 1;
      if (depth === 0) return src.slice(open, i + 1);
    }
  }
  throw new Error('大括号未配平: ' + sig);
}

/** 取页面上每个 `setInterval(…)` / `setTimeout(…)` 的调用实参（圆括号配平） */
function timerCalls(src) {
  const out = [];
  const re = /set(?:Interval|Timeout)\(/g;
  let m = re.exec(src);
  while (m !== null) {
    const open = src.indexOf('(', m.index);
    let depth = 0;
    for (let i = open; i < src.length; i++) {
      if (src[i] === '(') depth += 1;
      else if (src[i] === ')') {
        depth -= 1;
        if (depth === 0) {
          out.push(src.slice(open, i + 1));
          break;
        }
      }
    }
    m = re.exec(src);
  }
  return out;
}

/** 去模板/JS 注释：「注释里提到某个字段」不等于「代码里用了它」 */
function stripCodeComments(text) {
  return text
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|\s)\/\/[^\n]*/g, '$1');
}

/** 页面上有没有「按功能键字面量比较」的诊断判定（禁形态） */
function hasFeatureKeyLiteralCompare(src) {
  const code = stripCodeComments(src);
  return /featureKey\s*={2,3}\s*'fault_diagnosis'/.test(code)
    || /(currentFeatureKey|featureKey|activeScope)\.value\s*={2,3}\s*'fault_diagnosis'/.test(code);
}

describe('诊断引导面接线契约（#2296）', () => {
  describe('① 单一判据函数（票面：诊断专有判定只经一个函数，不按功能键字面比较）', () => {
    it('页面用 isDiagnosisFeature 判「当前 scope 是不是诊断区」，不做字面比较', () => {
      // 判据是「从常量表拿到这个函数」，不是 import 的具体排列（合并 import 不算违背单一判据）
      expect(PAGE).toMatch(/import \{[^}]*\bisDiagnosisFeature\b[^}]*\} from '.\/ai-assistant-constants'/);
      // #2593：判据的入参从「入口项的键」变成「页内 scope」
      expect(PAGE).toMatch(/isDiagnosisFeature\(activeScope\.value\)/);
      expect(hasFeatureKeyLiteralCompare(PAGE)).toBe(false);
    });

    it('判据函数读注册表 adapter 列（不是键集合）—— 换一个诊断类功能键不需要改页面', () => {
      const fn = fnBody(CONSTANTS, 'function isDiagnosisFeature');
      expect(fn).toMatch(/adapter == 'diagnosis'/);
      expect(fn).not.toMatch(/'fault_diagnosis'/);
    });

    it('页面里每一处诊断专有渲染都挂在 isDiagnosis 上（欢迎区与引导入口各一处）', () => {
      expect(PAGE).toMatch(/v-if="isDiagnosis && guideVisible && messages\.length == 0"/);
      // #2812：兜底态不开面板（第二层同源必 502）⇒ 入口球要一并让位
      expect(PAGE).toMatch(/v-if="isDiagnosis && guideVisible && !catalogDegraded"/);
    });

    it('检测器有牙：塞一处字面量比较必须判红', () => {
      const mutated = PAGE.replace(
        'isDiagnosisFeature(activeScope.value)',
        "activeScope.value == 'fault_diagnosis'"
      );
      expect(mutated).not.toBe(PAGE);
      expect(hasFeatureKeyLiteralCompare(mutated)).toBe(true);
    });
  });

  describe('② 留白判定只有一处判据（health 为否 ⇒ 整块不渲染；intents 单独失败 ⇒ 静态兜底，#2812）', () => {
    it('health 失败 ⇒ 整块留白且字典一并丢掉；intents 单独失败 ⇒ 静态兜底并标降级（#2812）', () => {
      const fn = fnBody(COMPOSABLE, 'async function loadIntents');
      // ① 上游整体不可达：仍是「整块留白 + 清空字典」，不留点得动却没反应的卡
      expect(fn).toMatch(/if \(!healthOk\) \{/);
      expect(fn).toMatch(/brands\.value = \[\]/);
      expect(fn).toMatch(/faq\.value = \[\]/);
      expect(fn).toMatch(/guideVisible\.value = false/);
      // ② 词表端点单独坏（生产实测形态）：用兜底字典 + 降级标记，且**不许**再落到留白分支
      expect(fn).toMatch(/if \(!intentsOk\) \{/);
      expect(fn).toMatch(/brands\.value = fallbackBrands\(\)/);
      expect(fn).toMatch(/faq\.value = fallbackFaq\(\)/);
      expect(fn).toMatch(/catalogDegraded\.value = true/);
      expect(fn).not.toMatch(/if \(!healthOk \|\| !intentsOk\)/);
    });

    it('进页拉一次、不轮询（没有定时重拉引导）', () => {
      // 组合层：引导取数自己的文件里一个定时器都不许有（轮询只会长在这里）
      expect(COMPOSABLE).not.toMatch(/setInterval/);
      // 页面上「有定时器」本身不是违规 —— #2298 的等待秒数每秒跳 +1 就是一个正常的 setInterval。
      // 本判据要的是「不许定时重拉引导」，所以只扫每个定时回调的实参：
      // 里面出现引导取数（loadDiagnosisIntents / getDiagnosis*Api）才算轮询。
      for (const body of timerCalls(PAGE)) {
        expect(body).not.toContain('loadDiagnosisIntents');
        expect(body).not.toContain('getDiagnosis');
      }
      // 有牙自证：把同一判据套到注入轮询的样本上，必须当场判红（存在性断言不算证据）
      const polled = PAGE + "\nsetInterval(() : void => { loadDiagnosisIntents() }, 5000)\n";
      const polling = timerCalls(polled).filter((b) => b.includes('loadDiagnosisIntents'));
      expect(polling.length).toBe(1);
    });

    it('非诊断 scope 不发引导请求（进页默认通用区，不白打四个 GET）', () => {
      // 进页不预拉：默认 scope 是通用区（activeScope 空串）
      const onLoad = fnBody(PAGE, 'onLoad((options : OnLoadOptions)');
      expect(onLoad).not.toMatch(/loadDiagnosisIntents\(\)/);
      // 切到诊断 scope 才拉，且按切换后的 scope 判（#2593）
      const sw = fnBody(PAGE, 'function switchScope');
      expect(sw).toMatch(/if \(isDiagnosis\.value\) \{/);
      expect(sw).toMatch(/loadDiagnosisIntents\(\)/);
    });

    it('检测器有牙：把两条判据各自改成恒真，两条断言都要判红', () => {
      const blanked = COMPOSABLE.replace('if (!healthOk) {', 'if (false) {');
      expect(blanked).not.toBe(COMPOSABLE);
      expect(fnBody(blanked, 'async function loadIntents')).not.toMatch(/if \(!healthOk\) \{/);

      const degraded = COMPOSABLE.replace('if (!intentsOk) {', 'if (false) {');
      expect(degraded).not.toBe(COMPOSABLE);
      expect(fnBody(degraded, 'async function loadIntents')).not.toMatch(/if \(!intentsOk\) \{/);
    });
  });

  describe('③ 组好句进输入框、不自动发送（票面：可编辑后再发送）', () => {
    it('「填入输入框」只写草稿并关面板，不调 sendInput', () => {
      const fn = fnBody(PAGE, 'function onConfirmSentence');
      expect(fn).toMatch(/draftText\.value = text/);
      expect(fn).toMatch(/closeGuide\(\)/);
      expect(fn).not.toMatch(/sendInput\(/);
    });

    it('草稿经 AiChatInput 的 draft 属性送到输入框（不是直接改 useAiChat 的 inputText）', () => {
      expect(PAGE).toMatch(/<AiChatInput[^>]*:draft="draftText"/);
      expect(INPUT).toMatch(/draft\?: string/);
      // 判据是「草稿变化会写进输入框」这条语义，不钉具体的取源写法（typed computed 是 ④c 逼出来的）
      expect(INPUT).toMatch(/const draftText = computed<string>/);
      expect(INPUT).toMatch(/watch\(draftText, \(v : string\) => \{/);
    });

    it('发出去之后草稿作废（否则同一句会被反复塞回输入框）', () => {
      const fn = fnBody(PAGE, 'function onInputSend');
      expect(fn).toMatch(/draftText\.value = ''/);
    });

    it('检测器有牙：把「填入输入框」改成直接发送必须判红', () => {
      const mutated = PAGE.replace('draftText.value = text', 'sendInput(featureTitle.value, buildBody, [], currentFeatureKey.value)');
      expect(mutated).not.toBe(PAGE);
      const fn = fnBody(mutated, 'function onConfirmSentence');
      expect(fn).toMatch(/sendInput\(/);
    });
  });

  describe('④ 取数只有四个 GET（没有自造端点）', () => {
    it('四个封装都指向 /ai-assistant/diagnosis/*，且 health 的失败被当作业务态', () => {
      expect(API).toMatch(/'\/ai-assistant\/diagnosis\/health'/);
      expect(API).toMatch(/'\/ai-assistant\/diagnosis\/intents'/);
      expect(API).toMatch(/'\/ai-assistant\/diagnosis\/systems'/);
      expect(API).toMatch(/'\/ai-assistant\/diagnosis\/faults'/);
      // 全仓不再出现旧的四个只读端点（已随 #2237 硬删，接回来必 404）
      expect(API).not.toMatch(/diagnosis\/(brands|models|fault-codes|manual)/);
    });

    it('集合恒非空数组：解析层空集合就是空数组，不抛给调用方', () => {
      const fn = fnBody(API, 'function asObjectArray');
      expect(fn).toMatch(/if \(raw == null\) return \[\] as Array<UTSJSONObject>/);
    });

    it('型号档恒给第二层搜索框（不靠「条目 >15」的隐式巧合，#2310）', () => {
      const code = stripCodeComments(GUIDE_UI);
      expect(code).toMatch(/isModelPicker \|\| secondItems\.length > 15/);
      expect(code).toMatch(/pickerKindOf\(brand\.value\) == 'model'/);
    });

    it('两档第二层都走 systems（#2310：不再按 picker 分支到 faults 根层）', () => {
      const fn = fnBody(STATE, 'function secondSourceOf');
      expect(fn).toMatch(/'systems'/);
      expect(fn).not.toMatch(/'faults-root'/);
      expect(fn).not.toMatch(/pickerKindOf/);
      const load = fnBody(COMPOSABLE, 'async function loadSecond');
      expect(load).toMatch(/getDiagnosisSystemsApi\(brandId\)/);
      // 旧锚：把 faults 根层当型号列表的那条分支必须消失
      expect(load).not.toMatch(/getDiagnosisFaultsApi\(brandId, ''\)/);
      expect(load).not.toMatch(/'faults-root'/);
    });

    it('检测器有牙：把健康探测删掉必须判红（否则会画出点不动的品牌卡）', () => {
      const mutated = COMPOSABLE.replace('const h = await getDiagnosisHealthApi()', 'const h = { ok: true, app_configured: true } as DiagnosisHealth');
      expect(mutated).not.toBe(COMPOSABLE);
      expect(fnBody(mutated, 'async function loadIntents')).not.toMatch(/getDiagnosisHealthApi\(\)/);
    });
  });

  describe('⑤ 面板是浮层不是新页面（不碰打包面门）', () => {
    it('pages.json 没有新增诊断引导页', () => {
      const pages = JSON.parse(read('pages.json'));
      const flat = JSON.stringify(pages);
      expect(flat).not.toMatch(/ai-chat-diagnosis-guide/);
    });

    it('面板组件绝对定位盖住页面（与既有 pro-sheet 同形态），且没有 transition / gap 之类原生端不支持的能力', () => {
      // #3166：适老化 calc 覆盖层只进 MP 构建，「禁 calc」按 App 端原声明判（剥覆盖层，行号不漂）。
      const appUi = stripMpOverlay(GUIDE_UI);
      const style = appUi.slice(appUi.indexOf('<style'));
      expect(style).toMatch(/lang="scss"/);
      expect(style).toMatch(/position: absolute/);
      expect(style).not.toMatch(/\bgap\s*:/);
      expect(style).not.toMatch(/\btransition\s*:/);
      expect(style).not.toMatch(/calc\(/);
    });
  });

  describe('⑥ 拼句与判档是纯函数模块（页面/组件不各写一份）', () => {
    it('组句只在 utils/diagnosisCompose.uts 里实现，页面与面板都只 import', () => {
      expect(PAGE).not.toMatch(/我的\$\{|出现故障现象：/);
      expect(GUIDE_UI).not.toMatch(/我的\$\{|出现故障现象：/);
      expect(COMPOSE).toMatch(/export function composeDiagnosisSentence/);
      expect(COMPOSE).toMatch(/export function pickerKindOf/);
    });

    it('面板的标题随档位变（型号档问维修部位，系统档问故障现象）', () => {
      expect(GUIDE_UI).toMatch(/pickerKindOf\(brand\.value\) == 'model'/);
      expect(GUIDE_UI).toMatch(/选要查的维修部位 \/ 主题/);
      expect(GUIDE_UI).toMatch(/选故障现象/);
    });
  });
});