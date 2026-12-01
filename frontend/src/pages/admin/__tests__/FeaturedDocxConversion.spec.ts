import { describe, expect, it } from 'vitest'
import {
  DOCX_CONVERT_META,
  describeDocxUploadResult,
  docxConvertError,
  docxConvertMeta
} from '../featuredDocxConversion'

describe('docxConvertMeta', () => {
  it('markdown 行没有转换状态', () => {
    expect(docxConvertMeta({ content_type: 'markdown' })).toBeNull()
    expect(
      docxConvertMeta({ content_type: 'markdown', docx_convert_status: 'ready' })
    ).toBeNull()
  })

  it('三档状态各自落到词表', () => {
    expect(docxConvertMeta({ content_type: 'docx', docx_convert_status: 'pending' })).toEqual(
      DOCX_CONVERT_META.pending
    )
    expect(docxConvertMeta({ content_type: 'docx', docx_convert_status: 'ready' })).toEqual(
      DOCX_CONVERT_META.ready
    )
    expect(docxConvertMeta({ content_type: 'docx', docx_convert_status: 'failed' })).toEqual(
      DOCX_CONVERT_META.failed
    )
  })

  it('没有转换记录的 docx 行显示「未转换」而不是空白', () => {
    expect(docxConvertMeta({ content_type: 'docx' })).toEqual({ label: '未转换', tone: 'neutral' })
    expect(docxConvertMeta({ content_type: 'docx', docx_convert_status: '' })).toEqual({
      label: '未转换',
      tone: 'neutral'
    })
  })

  it('不认识的状态不抛错，退成「未知状态」', () => {
    expect(docxConvertMeta({ content_type: 'docx', docx_convert_status: 'weird' })).toEqual({
      label: '未知状态',
      tone: 'neutral'
    })
  })
})

describe('docxConvertError', () => {
  it('只有 docx 行才暴露原因', () => {
    expect(docxConvertError({ content_type: 'docx', docx_convert_error: ' 文件损坏 ' })).toBe('文件损坏')
    expect(docxConvertError({ content_type: 'markdown', docx_convert_error: '噪声' })).toBe('')
    expect(docxConvertError({ content_type: 'docx' })).toBe('')
  })
})

describe('describeDocxUploadResult', () => {
  it('转换中说「正在转换」，不谎报已就绪', () => {
    const hint = describeDocxUploadResult({ docx_convert_status: 'pending' })
    expect(hint.type).toBe('success')
    expect(hint.message).toContain('正在转换')
  })

  it('已就绪才说正文已好', () => {
    expect(describeDocxUploadResult({ docx_convert_status: 'ready' }).message).toContain('正文已就绪')
  })

  it('失败时带上原因，且明确「文档已上传」', () => {
    const hint = describeDocxUploadResult({
      docx_convert_status: 'failed',
      docx_convert_error: 'LibreOffice 转换 docx 失败(rc=1)'
    })
    expect(hint.type).toBe('warning')
    expect(hint.message).toContain('文档已上传')
    expect(hint.message).toContain('LibreOffice 转换 docx 失败(rc=1)')
  })

  it('失败但没带原因时给出兜底文案，不出现空白原因', () => {
    const hint = describeDocxUploadResult({ docx_convert_status: 'failed' })
    expect(hint.message).toContain('未知原因')
  })

  it('无状态（旧响应 / 未配置转换服务）只说上传成功', () => {
    expect(describeDocxUploadResult(null)).toEqual({ type: 'success', message: '文档上传成功' })
  })
})
