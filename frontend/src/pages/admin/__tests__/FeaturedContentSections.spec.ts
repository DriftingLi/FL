import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { epLite } from '@/test/element-lite'

const routeState = vi.hoisted(() => ({ query: {} as Record<string, string> }))
const routerPush = vi.hoisted(() => vi.fn())

vi.mock('vue-router', () => ({
  useRoute: () => routeState,
  useRouter: () => ({ push: routerPush })
}))

vi.mock('@/api/featured', () => ({
  adminFeaturedApi: {
    getList: vi.fn().mockResolvedValue({ items: [], total: 0 }),
    publish: vi.fn(),
    update: vi.fn(),
    remove: vi.fn()
  },
  FEATURED_ENGLISH_CATEGORY: 'english',
  FEATURED_LANGUAGE_ENGLISH: 'en',
  FEATURED_LANGUAGE_RUSSIAN: 'ru',
  featuredCategoryOptions: [{ label: '行业新闻', value: 'industry' }],
  featuredEnglishCategoryOptions: [
    { label: 'Company News', value: 'company' },
    { label: 'Industry News', value: 'industry' },
    { label: 'Product Updates', value: 'product' },
    { label: 'Policies & Regulations', value: 'news' }
  ],
  featuredRussianCategoryOptions: [
    { label: 'Новости компании', value: 'company' },
    { label: 'Новости отрасли', value: 'industry' },
    { label: 'Обновления продуктов', value: 'product' },
    { label: 'Правила и нормативы', value: 'news' }
  ],
  categoryLabel: (category: string) => category
}))

import FeaturedContentList from '../FeaturedContentList.vue'

describe('FeaturedContentList 中英俄分区', () => {
  beforeEach(() => {
    routeState.query = {}
    routerPush.mockClear()
  })

  it('英文视图只请求 category=english，新建入口保留英文分区', async () => {
    routeState.query = { section: 'english' }
    const wrapper = mount(FeaturedContentList, {
      global: { plugins: [epLite()] }
    })
    await flushPromises()

    const { adminFeaturedApi } = await import('@/api/featured')
    expect(adminFeaturedApi.getList).toHaveBeenCalledWith({
      page: 1,
      page_size: 10,
      language: 'en'
    })
    expect(wrapper.find('h2').text()).toBe('英文内容精选管理')

    const createButton = wrapper.findAll('button').find((button) => button.text().includes('新建英文内容'))
    expect(createButton).toBeTruthy()
    await createButton!.trigger('click')
    expect(routerPush).toHaveBeenCalledWith({
      name: 'AdminFeaturedContentEdit',
      query: { section: 'english' }
    })
    wrapper.unmount()
  })

  it('俄文视图只请求 language=ru，新建入口保留俄文分区', async () => {
    routeState.query = { section: 'russian' }
    const wrapper = mount(FeaturedContentList, {
      global: { plugins: [epLite()] }
    })
    await flushPromises()

    const { adminFeaturedApi } = await import('@/api/featured')
    expect(adminFeaturedApi.getList).toHaveBeenCalledWith({
      page: 1,
      page_size: 10,
      language: 'ru'
    })
    expect(wrapper.find('h2').text()).toBe('俄文内容精选管理')

    const createButton = wrapper.findAll('button').find((button) => button.text().includes('新建俄文内容'))
    expect(createButton).toBeTruthy()
    await createButton!.trigger('click')
    expect(routerPush).toHaveBeenCalledWith({
      name: 'AdminFeaturedContentEdit',
      query: { section: 'russian' }
    })
    wrapper.unmount()
  })
})
