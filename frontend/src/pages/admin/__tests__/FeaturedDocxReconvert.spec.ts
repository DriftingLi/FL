import { describe, expect, it } from 'vitest'
import {
  DOCX_CONVERT_FILTER_OPTIONS,
  DOCX_CONVERT_META,
  canReconvertDocx,
  describeReconvertResult,
  docxConvertFilterParam,
  reconvertTargets
} from '../featuredDocxConversion'

describe('DOCX_CONVERT_FILTER_OPTIONS', () => {
  it('四档：全部 + 三档状态', () => {
    expect(DOCX_CONVERT_FILTER_OPTIONS.map((o) => o.value)).toEqual([
      '',
      'pending',
      'ready',
      'failed'
    ])
  })

  it('三档文案取自同一张词表，不另写一份', () => {
    const labels = DOCX_CONVERT_FILTER_OPTIONS.map((o) => o.label)
    expect(labels).toContain(DOCX_CONVERT_META.pending.label)
    expect(labels).toContain(DOCX_CONVERT_META.ready.label)
    expect(labels).toContain(DOCX_CONVERT_META.failed.label)
    expect(labels[0]).toBe('全部')
  })

  it('不含「未转换」：那一档后端没有对应的过滤取值', () => {
    expect(DOCX_CONVERT_FILTER_OPTIONS.map((o) => o.value)).not.toContain('none')
  })
})

describe('docxConvertFilterParam', () => {
  it('空串是「全部」，不下发参数', () => {
    expect(docxConvertFilterParam('')).toBeUndefined()
    expect(docxConvertFilterParam(undefined)).toBeUndefined()
  })

  it('三档状态原样下发', () => {
    expect(docxConvertFilterParam('failed')).toBe('failed')
    expect(docxConvertFilterParam('pending')).toBe('pending')
    expect(docxConvertFilterParam('ready')).toBe('ready')
  })
})

describe('canReconvertDocx', () => {
  it('只有 docx 行能重转', () => {
    expect(canReconvertDocx({ content_type: 'docx' })).toBe(true)
    expect(canReconvertDocx({ content_type: 'markdown' })).toBe(false)
  })

  it('判定只看正文形态，不看当前状态（失败的要能重转，已就绪的也能）', () => {
    // 用完整的行形状而不是逐条字面量：调用点拿到的就是整行 DTO，判定必须忽略状态
    const rows = ['', 'pending', 'ready', 'failed'].map((status) => ({
      content_type: 'docx',
      docx_convert_status: status
    }))
    for (const row of rows) expect(canReconvertDocx(row)).toBe(true)
    for (const row of rows) expect(canReconvertDocx({ ...row, content_type: 'markdown' })).toBe(false)
  })
})

describe('reconvertTargets', () => {
  it('只留下能重转的行', () => {
    const rows = [
      { content_id: 1, content_type: 'docx' },
      { content_id: 2, content_type: 'markdown' },
      { content_id: 3, content_type: 'docx' }
    ]
    expect(reconvertTargets(rows)).toEqual([1, 3])
  })

  it('没有可选行时返回空数组（调用方据此不发请求）', () => {
    expect(reconvertTargets([{ content_id: 9, content_type: 'markdown' }])).toEqual([])
    expect(reconvertTargets([])).toEqual([])
  })
})

describe('describeReconvertResult', () => {
  it('全部成功：说篇数 + 正文正在转换（异步，不谎报已就绪）', () => {
    const hint = describeReconvertResult([
      { content_id: 1, docx_convert_status: 'pending', docx_convert_error: '' },
      { content_id: 2, docx_convert_status: 'pending', docx_convert_error: '' },
      { content_id: 3, docx_convert_status: 'pending', docx_convert_error: '' }
    ])
    expect(hint.type).toBe('success')
    expect(hint.message).toContain('3 篇')
    expect(hint.message).not.toContain('失败')
    expect(hint.message).toContain('转换中')
  })

  it('部分失败：成功数 + 失败数 + 逐条原因', () => {
    const hint = describeReconvertResult([
      { content_id: 1, docx_convert_status: 'pending', docx_convert_error: '' },
      { content_id: 2, docx_convert_status: '', docx_convert_error: '内容不存在' },
      { content_id: 3, docx_convert_status: 'pending', docx_convert_error: '' }
    ])
    expect(hint.type).toBe('warning')
    expect(hint.message).toContain('2 篇已重转')
    expect(hint.message).toContain('1 篇失败')
    expect(hint.message).toContain('内容不存在')
  })

  it('失败原因里带上 id，多篇失败时能对上号', () => {
    const hint = describeReconvertResult([
      { content_id: 7, docx_convert_status: '', docx_convert_error: '压缩失败' },
      { content_id: 8, docx_convert_status: '', docx_convert_error: '文件损坏' }
    ])
    expect(hint.message).toContain('#7')
    expect(hint.message).toContain('#8')
    expect(hint.message).toContain('压缩失败')
    expect(hint.message).toContain('文件损坏')
  })

  it('全部失败时不出现「0 篇已重转」这种噪声', () => {
    const hint = describeReconvertResult([
      { content_id: 5, docx_convert_status: '', docx_convert_error: '内容不存在' }
    ])
    expect(hint.type).toBe('warning')
    expect(hint.message).not.toContain('0 篇')
    expect(hint.message).toContain('内容不存在')
  })

  it('失败但没带原因时给兜底文案，不出现空白原因', () => {
    const hint = describeReconvertResult([
      { content_id: 6, docx_convert_status: '', docx_convert_error: '  ' }
    ])
    expect(hint.message).toContain('未知原因')
  })

  it('空回执（后端没给 results）退成成功提示外的中性文案，不冒充重转成功', () => {
    const hint = describeReconvertResult([])
    expect(hint.message).toContain('没有可重转')
  })
})
