import type { Category, Fields, RichDocument, RichNode } from '@/api/generated/portalproduct'
import { indexPortalCategories } from '@/utils/portalProductCategories'
import { fromText, keys, languages, type Lang } from './rich'

export type DiffKind = 'same' | 'add' | 'remove'
export type RichBlockKind = 'p' | 'h3' | 'ul' | 'ol'
export interface DiffToken { text: string; bold: boolean; kind: DiffKind }
export interface RichDiffSide { kind: RichBlockKind; marker: string; runs: DiffToken[] }
export interface RichDiffRow { old: RichDiffSide | null; new: RichDiffSide | null; changed: boolean }

interface RichRun { text: string; bold: boolean }
interface RichBlock { kind: RichBlockKind; marker: string; runs: RichRun[]; canonical: string }
interface DiffOp<T> { kind: DiffKind; a?: T; b?: T }

const TOKEN_RE = /\s+|\p{Script=Han}|[\p{N}_]+|[\p{L}_]+|[^\s]/gu
const MAX_DP_CELLS = 250000

/** 带记忆的 LCS：超限时退化为整块删除+新增，不让超长文案拖住界面。 */
function lcsOps<T>(a: T[], b: T[], equal: (left: T, right: T) => boolean): DiffOp<T>[] {
  const n = a.length
  const m = b.length
  if (!n) return b.map((value) => ({ kind: 'add', b: value }))
  if (!m) return a.map((value) => ({ kind: 'remove', a: value }))
  if (n * m > MAX_DP_CELLS) {
    return [
      ...a.map((value) => ({ kind: 'remove' as const, a: value })),
      ...b.map((value) => ({ kind: 'add' as const, b: value })),
    ]
  }
  const width = m + 1
  const dp = new Uint32Array((n + 1) * width)
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i * width + j] = equal(a[i]!, b[j]!)
        ? dp[(i + 1) * width + j + 1]! + 1
        : Math.max(dp[(i + 1) * width + j]!, dp[i * width + j + 1]!)
    }
  }
  const ops: DiffOp<T>[] = []
  let i = 0
  let j = 0
  while (i < n && j < m) {
    if (equal(a[i]!, b[j]!)) {
      ops.push({ kind: 'same', a: a[i], b: b[j] })
      i++
      j++
    } else if (dp[(i + 1) * width + j]! >= dp[i * width + j + 1]!) {
      ops.push({ kind: 'remove', a: a[i++] })
    } else {
      ops.push({ kind: 'add', b: b[j++] })
    }
  }
  while (i < n) ops.push({ kind: 'remove', a: a[i++] })
  while (j < m) ops.push({ kind: 'add', b: b[j++] })
  return ops
}

function mergeRuns(runs: DiffToken[]): DiffToken[] {
  const merged: DiffToken[] = []
  for (const run of runs) {
    if (!run.text) continue
    const last = merged[merged.length - 1]
    if (last && last.kind === run.kind && last.bold === run.bold) last.text += run.text
    else merged.push({ ...run })
  }
  return merged
}

function collectRuns(node: RichNode, inheritedBold = false): RichRun[] {
  const bold = inheritedBold || !!node.marks?.some((mark) => mark.type === 'bold')
  if (node.type === 'text') return node.text ? [{ text: node.text, bold }] : []
  if (node.type === 'hardBreak') return [{ text: '\n', bold: false }]
  const out: RichRun[] = []
  for (const child of node.content ?? []) out.push(...collectRuns(child, bold))
  return out
}

function mergeRichRuns(runs: RichRun[]): RichRun[] {
  const merged: RichRun[] = []
  for (const run of runs) {
    if (!run.text) continue
    const last = merged[merged.length - 1]
    if (last && last.bold === run.bold) last.text += run.text
    else merged.push({ ...run })
  }
  return merged
}

function makeBlock(kind: RichBlockKind, runs: RichRun[], marker: string): RichBlock {
  const merged = mergeRichRuns(runs)
  const canonical = kind + '|' + merged.map((run) => (run.bold ? 'b:' : 'n:') + JSON.stringify(run.text)).join('|')
  return { kind, marker, runs: merged, canonical }
}

/** 把官网富文本（或纯文本转成的文档）展平为行内片段块，供差异对齐与高亮。 */
export function richBlocks(doc?: RichDocument | RichNode): RichBlock[] {
  const blocks: RichBlock[] = []
  for (const node of doc?.content ?? []) {
    if (node.type === 'heading') {
      blocks.push(makeBlock('h3', collectRuns(node), ''))
    } else if (node.type === 'paragraph') {
      blocks.push(makeBlock('p', collectRuns(node), ''))
    } else if (node.type === 'bulletList' || node.type === 'orderedList') {
      const kind: RichBlockKind = node.type === 'bulletList' ? 'ul' : 'ol'
      ;(node.content ?? []).forEach((item, index) => {
        blocks.push(makeBlock(kind, collectRuns(item), kind === 'ul' ? '•' : `${index + 1}.`))
      })
    } else {
      const runs = collectRuns(node)
      if (runs.length) blocks.push(makeBlock('p', runs, ''))
    }
  }
  return blocks
}

function tokenizeRuns(runs: RichRun[]): RichRun[] {
  const tokens: RichRun[] = []
  for (const run of runs) {
    for (const match of run.text.matchAll(TOKEN_RE)) tokens.push({ text: match[0], bold: run.bold })
  }
  return tokens
}

function sideFrom(block: RichBlock, kind: DiffKind): RichDiffSide {
  return { kind: block.kind, marker: block.marker, runs: block.runs.map((run) => ({ ...run, kind })) }
}

function pairedSides(oldBlock: RichBlock, newBlock: RichBlock): { old: RichDiffSide; new: RichDiffSide } {
  const oldTokens = tokenizeRuns(oldBlock.runs)
  const newTokens = tokenizeRuns(newBlock.runs)
  const ops = lcsOps(oldTokens, newTokens, (left, right) => left.text === right.text)
  const oldRuns: DiffToken[] = []
  const newRuns: DiffToken[] = []
  const typeChanged = oldBlock.kind !== newBlock.kind
  for (const op of ops) {
    if (op.kind === 'same') {
      const left = op.a!
      const right = op.b!
      const formatChanged = typeChanged || left.bold !== right.bold
      const changedKind: DiffKind = formatChanged ? 'remove' : 'same'
      oldRuns.push({ text: left.text, bold: left.bold, kind: changedKind })
      newRuns.push({ text: right.text, bold: right.bold, kind: formatChanged ? 'add' : 'same' })
    } else if (op.kind === 'remove') {
      oldRuns.push({ text: op.a!.text, bold: op.a!.bold, kind: 'remove' })
    } else {
      newRuns.push({ text: op.b!.text, bold: op.b!.bold, kind: 'add' })
    }
  }
  return {
    old: { kind: oldBlock.kind, marker: oldBlock.marker, runs: mergeRuns(oldRuns) },
    new: { kind: newBlock.kind, marker: newBlock.marker, runs: mergeRuns(newRuns) },
  }
}

/** 富文本差异：按块 LCS 对齐，配对块再做词/字级内联 diff；粗体、标题、列表等排版变化也计入差异。 */
export function diffRich(beforeDoc?: RichDocument | RichNode, afterDoc?: RichDocument | RichNode): RichDiffRow[] {
  const before = richBlocks(beforeDoc)
  const after = richBlocks(afterDoc)
  const ops = lcsOps(before, after, (left, right) => left.canonical === right.canonical)
  const rows: RichDiffRow[] = []
  let cursor = 0
  while (cursor < ops.length) {
    const op = ops[cursor]!
    if (op.kind === 'same') {
      rows.push({ old: sideFrom(op.a!, 'same'), new: sideFrom(op.b!, 'same'), changed: false })
      cursor++
      continue
    }
    const removed: RichBlock[] = []
    const added: RichBlock[] = []
    while (cursor < ops.length && ops[cursor]!.kind !== 'same') {
      const current = ops[cursor]!
      if (current.kind === 'remove') removed.push(current.a!)
      else added.push(current.b!)
      cursor++
    }
    const pairs = Math.min(removed.length, added.length)
    for (let index = 0; index < pairs; index++) {
      const sides = pairedSides(removed[index]!, added[index]!)
      rows.push({ ...sides, changed: true })
    }
    for (let index = pairs; index < removed.length; index++) {
      rows.push({ old: sideFrom(removed[index]!, 'remove'), new: null, changed: true })
    }
    for (let index = pairs; index < added.length; index++) {
      rows.push({ old: null, new: sideFrom(added[index]!, 'add'), changed: true })
    }
  }
  return rows
}

/** 普通文本走同一套富文本块 diff（纯文本转段落后再按词/字比较）。 */
export function diffText(before: unknown, after: unknown): RichDiffRow[] {
  return diffRich(fromText(String(before ?? '')), fromText(String(after ?? '')))
}

function storyDoc(fields: Fields | undefined, lang: Lang): RichDocument {
  const [textKey, richKey] = keys[lang]
  const rich = fields?.[richKey]
  if (rich) return rich
  return fromText(String(fields?.[textKey] ?? ''))
}

export interface ProductTextFieldDiff {
  key: string
  label: string
  kind: 'text' | 'rich'
  rows: RichDiffRow[]
  changed: boolean
}
export interface ProductImageFieldDiff {
  key: 'cover' | 'image2' | 'image3'
  label: string
  kind: 'image'
  before: string
  after: string
  status: 'same' | 'added' | 'removed' | 'replaced'
  changed: boolean
}
export type ProductFieldDiff = ProductTextFieldDiff | ProductImageFieldDiff
export interface DetailImageItem { id: string; status: 'same' | 'added' | 'removed' | 'moved' }
export interface DetailGroupDiff { key: keyof typeof detailLabels | 'common'; label: string; changed: boolean; before: DetailImageItem[]; after: DetailImageItem[] }
export interface ProductDiffModel { fields: ProductFieldDiff[]; groups: DetailGroupDiff[]; changedCount: number }

const detailLabels = { ...languages }
const galleryFields: { key: 'cover' | 'image2' | 'image3'; label: string }[] = [
  { key: 'cover', label: '封面' },
  { key: 'image2', label: '附图 1' },
  { key: 'image3', label: '附图 2' },
]

function textField(label: string, before: unknown, after: unknown, kind: 'text' | 'rich'): ProductTextFieldDiff {
  const rows = kind === 'rich' ? diffRich(before as RichDocument | undefined, after as RichDocument | undefined) : diffText(before, after)
  return { key: label, label, kind, rows, changed: rows.some((row) => row.changed) }
}

/** 组装修改对比模型：同一逻辑字段只出现一次（富文本简介与纯文本简介合并）。 */
export function buildProductDiff(before: Fields | undefined, after: Fields | undefined, categories: Category[] = []): ProductDiffModel {
  const categoryIndex = indexPortalCategories(categories)
  const fields: ProductFieldDiff[] = []
  const pushText = (label: string, beforeValue: unknown, afterValue: unknown, kind: 'text' | 'rich' = 'text') => {
    const item = textField(label, beforeValue, afterValue, kind)
    item.key = label
    fields.push(item)
  }
  const beforeCategory = before?.category ? categoryIndex.pathName(before.category) : ''
  const afterCategory = after?.category ? categoryIndex.pathName(after.category) : ''
  pushText('分类', beforeCategory, afterCategory)
  pushText('排序', Number(before?.sort_order ?? 0), Number(after?.sort_order ?? 0))
  for (const lang of Object.keys(keys) as Lang[]) {
    const [, , nameKey, modelKey] = keys[lang]
    const label = languages[lang]
    pushText(`${label}名称`, before?.[nameKey] ?? '', after?.[nameKey] ?? '')
    pushText(`${label}型号`, before?.[modelKey] ?? '', after?.[modelKey] ?? '')
    const beforeDoc = storyDoc(before, lang)
    const afterDoc = storyDoc(after, lang)
    const rows = diffRich(beforeDoc, afterDoc)
    fields.push({
      key: `${lang}-intro`, label: `${label}简介`, kind: 'rich', rows, changed: rows.some((row) => row.changed),
    })
  }
  for (const gallery of galleryFields) {
    const beforeId = String(before?.[gallery.key] ?? '')
    const afterId = String(after?.[gallery.key] ?? '')
    const status = beforeId === afterId ? 'same' : !beforeId ? 'added' : !afterId ? 'removed' : 'replaced'
    fields.push({ key: gallery.key, label: gallery.label, kind: 'image', before: beforeId, after: afterId, status, changed: status !== 'same' })
  }
  const groups: DetailGroupDiff[] = []
  for (const key of ['common', 'zh', 'en', 'ru'] as const) {
    const oldIds = before?.detail_images?.[key] ?? []
    const newIds = after?.detail_images?.[key] ?? []
    const oldIndex = new Map(oldIds.map((id, index) => [id, index]))
    const newIndex = new Map(newIds.map((id, index) => [id, index]))
    const changed = oldIds.length !== newIds.length || oldIds.some((id, index) => newIds[index] !== id)
    const commonOld = oldIds.filter((id) => newIndex.has(id))
    const commonNew = newIds.filter((id) => oldIndex.has(id))
    const reordered = commonOld.some((id, index) => commonNew[index] !== id)
    const oldRank = new Map(commonOld.map((id, index) => [id, index]))
    const newRank = new Map(commonNew.map((id, index) => [id, index]))
    const beforeItems: DetailImageItem[] = oldIds.map((id) => {
      if (!newIndex.has(id)) return { id, status: 'removed' }
      return { id, status: reordered && oldRank.get(id) !== newRank.get(id) ? 'moved' : 'same' }
    })
    const afterItems: DetailImageItem[] = newIds.map((id) => {
      if (!oldIndex.has(id)) return { id, status: 'added' }
      return { id, status: reordered && oldRank.get(id) !== newRank.get(id) ? 'moved' : 'same' }
    })
    groups.push({ key, label: key === 'common' ? '通用' : detailLabels[key], changed, before: beforeItems, after: afterItems })
  }
  const changedCount = fields.filter((field) => field.changed).length + groups.filter((group) => group.changed).length
  return { fields, groups, changedCount }
}
