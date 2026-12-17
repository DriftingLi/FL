/**
 * 诊断回答结构化解析单测（#3277）
 *
 * **本文件真执行 `utils/aiDiagnosisAnswer.uts`**（缝 = `utils/utsHarness.js#loadUts`，
 * 去类型后当 JS 跑），断言的是跑起来的产出物 —— 不是源码字面量。
 * 模块刻意零运行期依赖，故 `loadUts(UTS, {})` 注入空绑定即跑（先例 `utils/aiSourcesDisplay.test.js`）。
 *
 * 样本取自后端注册表的提示词口径（`backend/internal/aiassistant/feature_registry.go`
 * `diagnosisSystemPrompt`：「可能原因 → 排查步骤 → 处理方法 → 安全警示」），
 * 再叠上模型实际会加的「故障判断 / 关键标准值 / 知识来源」三种标题。
 */
const path = require('path');
const { loadUts } = require('./utsHarness');

const UTS = path.join(__dirname, 'aiDiagnosisAnswer.uts');
/** 每次一个全新模块实例：模块无状态，但类常量独立可读 */
const mod = () => loadUts(UTS, {});

/** 一份「像真的」诊断回答：粗体原因 + 步骤列表 + 标准值表 + 处理方法 + 安全警示 */
const ANSWER = [
  '先说明：以下是按液压系统常见故障给出的排查思路。',
  '',
  '## 可能原因',
  '1. **液压泵磨损**（概率最高）',
  '2. 油液污染 / 吸油滤芯堵塞',
  '3. 溢流阀压力设定偏低',
  '',
  '## 排查步骤',
  '- 停机、断电、泄压后检查油箱油位与油质',
  '- 用量程 25 MPa 的压力表测系统压力',
  '① 检查吸油管是否吸扁',
  '2、检查多路阀中位泄漏',
  '',
  '## 关键标准值',
  '| 项目 | 标准 | 判定 |',
  '| --- | --- | --- |',
  '| 系统压力 | 16–18 MPa | 正常 |',
  '| 油液清洁度 | NAS 9 级 | 超标 |',
  '',
  '## 处理方法',
  '- 更换磨损的液压泵并补油',
  '',
  '## 安全警示',
  '操作前必须停机、断电，并将液压系统完全泄压。',
].join('\n');

describe('diagnosisSectionsOf 切段', () => {
  test('按标题切成五段、保持出现顺序、引言丢弃', () => {
    const m = mod();
    const sections = m.diagnosisSectionsOf(ANSWER);
    expect(sections.map((s) => s.kind)).toEqual(['verdict', 'steps', 'values', 'fix', 'notice']);
    expect(sections[0].title).toBe('可能原因');
    expect(sections[0].body).toContain('液压泵磨损');
    expect(sections[0].body).not.toContain('先说明');
  });

  test('整行粗体与【】独行也认作标题；序号前缀被剥掉', () => {
    const m = mod();
    const raw = ['**故障判断**', '主因是液压泵磨损。', '', '【安全警示】', '先泄压。'].join('\n');
    const sections = m.diagnosisSectionsOf(raw);
    expect(sections.map((s) => s.kind)).toEqual(['verdict', 'notice']);
    expect(sections[0].title).toBe('故障判断');
    expect(sections[1].title).toBe('安全警示');

    const numbered = m.diagnosisSectionsOf(['### 一、可能原因', '油液污染。'].join('\n'));
    expect(numbered.length).toBe(1);
    expect(numbered[0].title).toBe('可能原因');
  });

  test('未识别的标题不切段（留在上一段正文里）', () => {
    const m = mod();
    const raw = ['## 排查步骤', '- 查油位', '## 小结', '先换油再复测'].join('\n');
    const sections = m.diagnosisSectionsOf(raw);
    expect(sections.length).toBe(1);
    expect(sections[0].body).toContain('## 小结');
    expect(sections[0].body).toContain('先换油再复测');
  });

  test('只有标题没有正文的空段不产出', () => {
    const m = mod();
    const raw = ['## 可能原因', '## 排查步骤', '- 查油位'].join('\n');
    const sections = m.diagnosisSectionsOf(raw);
    expect(sections.map((s) => s.kind)).toEqual(['steps']);
  });
});

describe('isStructuredDiagnosis 判据', () => {
  test('普通问答与单标题回答都不算结构化', () => {
    const m = mod();
    expect(m.isStructuredDiagnosis('液压泵磨损会导致起升无力，建议先测压力。')).toBe(false);
    expect(m.isStructuredDiagnosis(['## 结论', '先测压力。'].join('\n'))).toBe(false);
    expect(m.isStructuredDiagnosis('')).toBe(false);
  });

  test('≥2 段才升成诊断卡', () => {
    const m = mod();
    expect(m.isStructuredDiagnosis(ANSWER)).toBe(true);
    expect(m.isStructuredDiagnosis(['## 可能原因', '泵磨损。', '## 安全警示', '先泄压。'].join('\n'))).toBe(true);
  });
});

describe('diagnosisStepsOf 步骤条目', () => {
  test('剥掉 - / 圈码 / 数字+顿号 三种记号，保留正文', () => {
    const m = mod();
    const body = ['- 停机断电', '① 检查吸油管', '2、检查多路阀', '普通一行'].join('\n');
    expect(m.diagnosisStepsOf(body)).toEqual(['停机断电', '检查吸油管', '检查多路阀', '普通一行']);
  });

  test('段内粗体与行内码在步骤里被抹平（模板按纯文本渲染）', () => {
    const m = mod();
    expect(m.diagnosisStepsOf('- 量 **E01** 电压，见 `手册`')).toEqual(['量 E01 电压，见 手册']);
  });
});

describe('diagnosisRowsOf 标准值表', () => {
  test('表头 + 数据行，分隔行剔除，单元格去记号', () => {
    const m = mod();
    const body = [
      '| 项目 | 标准 | 判定 |',
      '| --- | :---: | --- |',
      '| 系统压力 | **16–18 MPa** | 正常 |',
      '| 清洁度 | NAS 9 级 | 超标 |',
    ].join('\n');
    const rows = m.diagnosisRowsOf(body);
    expect(rows.length).toBe(3);
    expect(rows[0]).toEqual(['项目', '标准', '判定']);
    expect(rows[1]).toEqual(['系统压力', '16–18 MPa', '正常']);
    expect(rows[2][2]).toBe('超标');
  });

  test('无竖线的段落不产出行', () => {
    const m = mod();
    expect(m.diagnosisRowsOf('- 只是列表')).toEqual([]);
  });
});

describe('judgementToneOf 语义色阶', () => {
  test('先判否定词：不合格是红不是绿', () => {
    const m = mod();
    expect(m.judgementToneOf('不合格')).toBe('bad');
    expect(m.judgementToneOf('不符合要求')).toBe('bad');
    expect(m.judgementToneOf('合格')).toBe('ok');
    expect(m.judgementToneOf('正常')).toBe('ok');
    expect(m.judgementToneOf('16–18 MPa')).toBe('');
    expect(m.judgementToneOf('')).toBe('');
  });
});

describe('plainInlineText 行内记号', () => {
  test('剥成对粗体/斜体/行内码，不碰下划线标识符', () => {
    const m = mod();
    expect(m.plainInlineText('**粗体** 与 `代码` 与 *斜体*')).toBe('粗体 与 代码 与 斜体');
    expect(m.plainInlineText('E01_code')).toBe('E01_code');
  });
});
