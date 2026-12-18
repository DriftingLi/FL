export function changed(a: unknown, b: unknown) {
  return JSON.stringify(a) !== JSON.stringify(b)
}

export type DiffPart = { text: string; type: 'same' | 'removed' | 'added' }

const TOKEN_RE = /\s+|\p{Script=Han}|[\p{N}_]+|[\p{L}]+|[^\s]/gu
const MAX_CELLS = 250000

export function tokenizeText(text: string) {
  return text.match(TOKEN_RE) || []
}

function push(out: DiffPart[], type: DiffPart['type'], text: string) {
  if (!text) return
  const last = out[out.length - 1]
  if (last && last.type === type) last.text += text
  else out.push({ text, type })
}

/** 词/数字/西里尔词/中文单字级对齐；超长文本退化为整段删除与新增，始终保留原文。 */
export function diffText(before: string, after: string): DiffPart[] {
  if (before === after) return [{ text: after, type: 'same' }]
  const a = tokenizeText(before)
  const b = tokenizeText(after)
  if (!a.length) return [{ text: after, type: 'added' }]
  if (!b.length) return [{ text: before, type: 'removed' }]
  if (a.length * b.length > MAX_CELLS) {
    const out: DiffPart[] = []
    push(out, 'removed', before)
    push(out, 'added', after)
    return out
  }
  const dp = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1))
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1])
    }
  }
  const out: DiffPart[] = []
  let i = 0
  let j = 0
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { push(out, 'same', a[i]); i++; j++ }
    else if (dp[i + 1][j] >= dp[i][j + 1]) { push(out, 'removed', a[i]); i++ }
    else { push(out, 'added', b[j]); j++ }
  }
  while (i < a.length) push(out, 'removed', a[i++])
  while (j < b.length) push(out, 'added', b[j++])
  return out
}
