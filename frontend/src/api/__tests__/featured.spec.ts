// featured.ts 分类字典契约：中文六态 + 英文/俄文分区、未知类别回落原值。
import { describe, it, expect, vi } from 'vitest'

vi.mock('@/api/request', () => ({
  unwrappedRequest: { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() }
}))
vi.mock('@/api/client', () => ({ getValidAccessToken: vi.fn() }))

import { categoryLabel, featuredCategoryLabels, featuredCategoryOptions, featuredEnglishCategoryOptions, featuredRussianCategoryOptions } from '../featured'

describe('内容精选分类字典（#2063）', () => {
  it('标签齐：中文六态 + 英文/俄文分区', () => {
    expect(featuredCategoryLabels).toEqual({
      company: '公司动态',
      industry: '行业新闻',
      product: '产品资讯',
      news: '政策法规',
      exam: '考情',
      notice: '公告',
      english: '英文内容'
    })
  })

  it('管理端下拉选项与字典同源（六项）', () => {
    expect(featuredCategoryOptions).toHaveLength(6)
    for (const opt of featuredCategoryOptions) {
      expect(opt.label).toBe(featuredCategoryLabels[opt.value])
    }
  })

  it('categoryLabel 对新类别给出正确中文', () => {
    expect(categoryLabel('exam')).toBe('考情')
    expect(categoryLabel('notice')).toBe('公告')
    expect(categoryLabel('english')).toBe('英文内容')
  })

  it('英文分类使用四个英文标签', () => {
    expect(featuredEnglishCategoryOptions).toEqual([
      { value: 'company', label: 'Company News' },
      { value: 'industry', label: 'Industry News' },
      { value: 'product', label: 'Product Updates' },
      { value: 'news', label: 'Policies & Regulations' }
    ])
    expect(categoryLabel('company', 'en')).toBe('Company News')
    expect(categoryLabel('english', 'en')).toBe('Uncategorized')
  })

  it('俄文分类使用四个俄文标签', () => {
    expect(featuredRussianCategoryOptions).toEqual([
      { value: 'company', label: 'Новости компании' },
      { value: 'industry', label: 'Новости отрасли' },
      { value: 'product', label: 'Обновления продуктов' },
      { value: 'news', label: 'Правила и нормативы' }
    ])
    expect(categoryLabel('company', 'ru')).toBe('Новости компании')
    expect(categoryLabel('news', 'ru')).toBe('Правила и нормативы')
  })

  it('未知类别回落原值，不再静默显示成「政策法规」', () => {
    expect(categoryLabel('legacy_cat')).toBe('legacy_cat')
    expect(categoryLabel('')).toBe('')
  })
})
