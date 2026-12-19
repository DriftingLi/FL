import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { epLite } from '@/test/element-lite'

const push = vi.hoisted(() => vi.fn())
vi.mock('vue-router', () => ({ useRouter: () => ({ push }) }))
vi.mock('element-plus', () => ({ ElMessage: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }))
vi.mock('@/api/portalProducts', () => ({ portalProductsApi: { list: vi.fn() } }))

import { portalProductsApi, type AdminProduct, type Category } from '@/api/portalProducts'
import UiSelect from '@/components/ui/UiSelect.vue'
import PortalProducts from '../PortalProducts.vue'

const categories: Category[] = [{ key: 'root', name: '整机', en: 'root', ru: 'root', order: 1, parent: '' }]
const draft = {
  category: 'root', name_zh: '电动叉车', name_en: '', name_ru: '', model: 'CPD25',
  description: '', cover: '', sort_order: 0,
}
function product(version = 1): AdminProduct {
  return { code: 'P-1', draft: { ...draft }, live: { ...draft }, published: false, state: 'draft', version, created_at: '', updated_at: '' }
}
function response(status = 'running') {
  return {
    categories: categories.map((item) => ({ ...item })),
    products: [product()],
    translations: { 'P-1': { status, reason: '' } },
    page: 1, page_size: 20, total: 1, translation_pending: status === 'running',
  } as never
}

describe('官网产品列表后台轮询', () => {
  afterEach(() => {
    vi.clearAllTimers()
    vi.useRealTimers()
    document.body.innerHTML = ''
  })

  it('轮询返回等价分类与产品时保留 options 引用；下拉打开时暂缓，关闭后补一次', async () => {
    vi.useFakeTimers()
    vi.mocked(portalProductsApi.list).mockResolvedValue(response())
    const wrapper = mount(PortalProducts, { global: { plugins: [epLite()] } })
    await flushPromises()
    expect(portalProductsApi.list).toHaveBeenCalledTimes(1)
    const categorySelect = wrapper.findAllComponents(UiSelect)[0]!
    const optionsBefore = categorySelect.props('options')

    await vi.advanceTimersByTimeAsync(4000)
    await flushPromises()
    expect(portalProductsApi.list).toHaveBeenCalledTimes(2)
    expect(wrapper.findAllComponents(UiSelect)[0]!.props('options')).toBe(optionsBefore)
    expect(wrapper.text()).toContain('电动叉车')

    categorySelect.vm.$emit('visible-change', true)
    await vi.advanceTimersByTimeAsync(4000)
    await flushPromises()
    expect(portalProductsApi.list).toHaveBeenCalledTimes(2)

    vi.mocked(portalProductsApi.list).mockResolvedValueOnce(response('done'))
    categorySelect.vm.$emit('visible-change', false)
    await flushPromises()
    expect(portalProductsApi.list).toHaveBeenCalledTimes(3)
    wrapper.unmount()
  })
})
