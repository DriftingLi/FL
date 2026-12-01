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

/**
 * 筛选栏「转换状态」的四个选项（#2980）。
 *
 * 三档 label 从 DOCX_CONVERT_META 派生而不是重抄一遍：筛选项与徽标指向同一个状态时，
 * 两处文案分叉的症状是「筛出来的行显示的词和筛选项不一样」，不报错。
 * 没有「未转换」这一档：后端过滤取值只有三档（存量无记录的文章靠「失败」之外的手段排查）。
 */
export const DOCX_CONVERT_FILTER_OPTIONS: { label: string; value: string }[] = [
  { label: '全部', value: '' },
  { label: DOCX_CONVERT_META.pending.label, value: 'pending' },
  { label: DOCX_CONVERT_META.ready.label, value: 'ready' },
  { label: DOCX_CONVERT_META.failed.label, value: 'failed' }
]

/** 筛选值 → 查询参数；空串 = 全部，不下发（后端把空串当「不过滤」）。 */
export function docxConvertFilterParam(value: string | null | undefined): string | undefined {
  const trimmed = (value ?? '').trim()
  return trimmed === '' ? undefined : trimmed
}

/**
 * 这一行能不能重转：只有 docx 行有正文要转。
 * markdown 行不给入口（点了也只会得到「不是 Word 正文」的回执，多一次无效点击）。
 */
export function canReconvertDocx(row: { content_type: string }): boolean {
  return row.content_type === 'docx'
}

/** 勾选的行 → 可重转的 id 列表（混选时静默剔掉 markdown 行，不因此整批不发）。 */
export function reconvertTargets(rows: Array<{ content_type: string; content_id: number }>): number[] {
  return rows.filter(canReconvertDocx).map((row) => row.content_id)
}

/** 重转回执的单条形状（adminFeaturedApi.reconvert 的返回子集）。 */
export interface DocxReconvertItemLike {
  content_id: number
  docx_convert_status?: string
  docx_convert_error?: string
}

export interface DocxReconvertHint {
  type: 'success' | 'warning'
  message: string
}

/**
 * 重转回执 → 一句反馈（#2980 AC7：进度/结果要看得见，失败原因要明示）。
 *
 * 回执里的状态恒为「转换中」——转换是异步的，请求不等它跑完。所以成功文案只能说
 * 「已重转（转换中）」，说成「已就绪」就是谎报：作者会以为现在就能在手机上读到。
 *
 * 成败按 **docx_convert_status 是否为空**判，不按 error 文案是否有字判：后端只在这篇真被
 * 排上队时写状态（见 FeaturedReconvertItemDTO），而原因为空是「没拿到原因」，不是「没失败」。
 */
export function describeReconvertResult(
  results: DocxReconvertItemLike[] | null | undefined
): DocxReconvertHint {
  const items = results ?? []
  if (items.length === 0) {
    return { type: 'warning', message: '没有可重转的内容（请勾选 Word 正文的文章）' }
  }
  const failed = items.filter((item) => (item.docx_convert_status ?? '').trim() === '')
  const okCount = items.length - failed.length
  if (failed.length === 0) {
    return { type: 'success', message: `${okCount} 篇已重转，正文转换中（稍后回列表看状态）` }
  }
  const detail = failed
    .map((item) => `#${item.content_id}：${(item.docx_convert_error ?? '').trim() || '未知原因'}`)
    .join('；')
  // 全失败时不写「0 篇已重转」：那个数没有信息量，还会让主句读起来像成功。
  const head = okCount > 0 ? `${okCount} 篇已重转，` : ''
  return { type: 'warning', message: `${head}${failed.length} 篇失败 —— ${detail}` }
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
