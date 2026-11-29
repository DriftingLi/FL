// 内容精选「Word 转换状态」的前端纯函数（#2976 / ADR-0114 决定 2）。
//
// 为什么抽成纯函数并单测：三档文案（转换中 / 已就绪 / 失败 + 原因）与「哪一行才有状态」
// 都是**规则**，不是布局。留在模板里只能靠点 UI 才验得到，而它一旦漂移，症状是
// 「失败的行看起来像还没转完」或「markdown 行挂着一个空状态」—— 两种都不报错。
import type { UiTagTone } from '@/components/ui/UiTag.vue'

/** 后端 docx_convert_status 的取值；空串 = 没有转换记录（存量文章 / markdown）。 */
export type FeaturedDocxConvertStatus = '' | 'pending' | 'ready' | 'failed'

/** 列表行 / 详情里与转换相关的四格（只声明用到的键，避免绑死整份 DTO）。 */
export interface FeaturedDocxRowLike {
  content_type: string
  docx_convert_status?: string
  docx_convert_error?: string
  docx_convert_attempted_at?: string | null
}

export interface DocxConvertMeta {
  label: string
  tone: UiTagTone
}

/** 三档状态词表（管理端列表列与编辑页提示共用；后端取值见 featured/docx_conversion.go）。 */
export const DOCX_CONVERT_META: Record<'pending' | 'ready' | 'failed', DocxConvertMeta> = {
  pending: { label: '转换中', tone: 'warning' },
  ready: { label: '已就绪', tone: 'success' },
  failed: { label: '转换失败', tone: 'danger' }
}

/**
 * 行 → 状态徽标；非 docx 行返回 null（表格里落「—」）。
 * 空串是「没有转换记录」——存量 Word 文章还没转过，读者端沿用 docx 卡，这里如实显示「未转换」。
 */
export function docxConvertMeta(row: FeaturedDocxRowLike): DocxConvertMeta | null {
  if (row.content_type !== 'docx') return null
  const status = row.docx_convert_status ?? ''
  if (!status) return { label: '未转换', tone: 'neutral' }
  return DOCX_CONVERT_META[status as keyof typeof DOCX_CONVERT_META] ?? { label: '未知状态', tone: 'neutral' }
}

/** 失败原因（仅 docx 行、仅失败时有值）——列表里作为悬停提示，不占一列。 */
export function docxConvertError(row: FeaturedDocxRowLike): string {
  if (row.content_type !== 'docx') return ''
  return (row.docx_convert_error ?? '').trim()
}

/** 上传接口的响应形状（adminFeaturedApi.uploadDocx 的返回子集）。 */
export interface DocxUploadResultLike {
  docx_convert_status?: string
  docx_convert_error?: string
}

export interface DocxUploadHint {
  type: 'success' | 'warning'
  message: string
}

/**
 * 上传完成后的即时提示。上传是「落原文 + 起转换」，所以成功落盘与转换结果要分开说：
 * 转换中/失败都不该被写成「上传失败」（原文已经能下载，作者只需知道正文还没好）。
 */
export function describeDocxUploadResult(res: DocxUploadResultLike | null | undefined): DocxUploadHint {
  const status = res?.docx_convert_status ?? ''
  const reason = (res?.docx_convert_error ?? '').trim()
  if (status === 'ready') {
    return { type: 'success', message: '文档上传成功，正文已就绪' }
  }
  if (status === 'failed') {
    return {
      type: 'warning',
      message: `文档已上传，但正文转换失败：${reason || '未知原因'}（可稍后重试）`
    }
  }
  if (status === 'pending') {
    return { type: 'success', message: '文档上传成功，正在转换正文（可稍后回列表查看状态）' }
  }
  return { type: 'success', message: '文档上传成功' }
}
