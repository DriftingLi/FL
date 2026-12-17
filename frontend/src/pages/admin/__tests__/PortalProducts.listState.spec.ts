import { describe, expect, it } from 'vitest'
import type { AdminProduct, Category, TranslationStatus } from '@/api/portalProducts'
import { mergeCategories, mergeProducts, mergeTranslations } from '@/components/admin/portalProducts/listState'

const categories: Category[] = [{ key: 'root', name: '整机', en: 'root', ru: 'root', order: 1, parent: '' }]
const fields = {
  category: 'root', name_zh: '电动叉车', name_en: '', name_ru: '', model: 'CPD25',
  description: '', cover: '', sort_order: 0,
}
function row(code: string, version = 1): AdminProduct {
  return { code, draft: { ...fields }, live: { ...fields }, published: false, state: 'draft', version, created_at: '', updated_at: '' }
}

describe('产品列表轮询合并', () => {
  it('分类/译文语义未变时保留旧引用，避免重建下拉 options', () => {
    const oldCategories = mergeCategories([], categories)
    expect(mergeCategories(oldCategories, JSON.parse(JSON.stringify(categories)) as Category[])).toBe(oldCategories)
    expect(mergeCategories(oldCategories, [...categories, { ...categories[0]!, key: 'next' }])).not.toBe(oldCategories)
    const oldTranslations: Record<string, TranslationStatus> = { P1: { status: 'running', reason: '' } }
    expect(mergeTranslations(oldTranslations, { P1: { status: 'running', reason: '' } })).toBe(oldTranslations)
    expect(mergeTranslations(oldTranslations, { P1: { status: 'done', reason: '' } })).not.toBe(oldTranslations)
  })

  it('未变行沿用旧对象；只有变化的行换成新对象，全部未变时连数组也复用', () => {
    const previous = [row('P1'), row('P2')]
    const same = [row('P1'), row('P2')]
    expect(mergeProducts(previous, same)).toBe(previous)
    const changed = [row('P1'), row('P2', 2)]
    const merged = mergeProducts(previous, changed)
    expect(merged).not.toBe(previous)
    expect(merged[0]).toBe(previous[0])
    expect(merged[1]).toBe(changed[1])
    expect(mergeProducts(previous, [row('P2'), row('P1')]).map((p) => p.code)).toEqual(['P2', 'P1'])
  })
})
