import type { Fields, RichDocument, RichNode } from '@/api/generated/portalproduct'
export const languages = { zh: '中文', en: 'English', ru: 'Русский' }
export type Lang = keyof typeof languages
export const keys = {
  zh: ['description', 'description_rich', 'name_zh', 'model'],
  en: ['description_en', 'description_rich_en', 'name_en', 'model_en'],
  ru: ['description_ru', 'description_rich_ru', 'name_ru', 'model_ru'],
} as const
export function plain(n: RichNode): string {
  if (n.type === 'hardBreak') return '\n'
  return n.text ?? n.content?.map(plain).join(['paragraph', 'heading'].includes(n.type) ? '' : '\n') ?? ''
}
export function fromText(text: string): RichDocument {
  return {
    type: 'doc',
    content: text.split(/\r?\n/).map((line) => ({
      type: 'paragraph',
      content: line ? [{ type: 'text', text: line }] : [],
    })),
  }
}
export function clean(node: RichNode): RichNode {
  const next: RichNode = { type: node.type }
  if (node.text) next.text = node.text
  if (node.type === 'heading') next.attrs = { level: 3 }
  if (node.type === 'text' && node.marks?.some((m) => m.type === 'bold')) next.marks = [{ type: 'bold' }]
  if (node.content?.length) next.content = node.content.map(clean)
  return next
}
export function paste(html: string) {
  const doc = new DOMParser().parseFromString(html, 'text/html')
  doc.querySelectorAll('script,style,iframe,object,img,video,embed,svg,template').forEach((n) => n.remove())
  doc.querySelectorAll('table').forEach((table) => {
    const p = doc.createElement('p')
    for (const row of table.rows)
      p.append(Array.from(row.cells, (cell) => cell.textContent).join('  '), doc.createElement('br'))
    table.replaceWith(p)
  })
  for (const el of doc.body.querySelectorAll('*')) {
    for (const attr of Array.from(el.attributes)) el.removeAttribute(attr.name)
    if (/^H[1-6]$/.test(el.tagName)) {
      const h = doc.createElement('h3')
      h.append(...el.childNodes)
      el.replaceWith(h)
    }
  }
  doc.querySelectorAll('p + p').forEach((p) => {
    if (!p.textContent?.trim() && !p.previousElementSibling?.textContent?.trim()) p.remove()
  })
  return doc.body.innerHTML
}
export const emptyDraft = (): Fields => ({
  category: '',
  name_zh: '',
  name_en: '',
  name_ru: '',
  model: '',
  description: '',
  cover: '',
  sort_order: 0,
})
