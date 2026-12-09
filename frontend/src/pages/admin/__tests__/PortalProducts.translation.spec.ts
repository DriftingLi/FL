import { flushPromises, shallowMount } from '@vue/test-utils'
import { expect, it, vi } from 'vitest'
import { portalProductsApi, type Product } from '@/api/portalProducts'
import PortalProducts from '../PortalProducts.vue'

vi.mock('@/api/portalProducts', () => ({
  portalProductsApi: { list: vi.fn(), queueTranslation: vi.fn() },
}))

it('只为有缺失译文且未在队列中的产品显示补翻译按钮', async () => {
  const draft = {
    category: '', name_zh: '电动叉车', name_en: 'Electric forklift', name_ru: '',
    model: 'CPD25', description: '', cover: '', sort_order: 0,
  }
  const product = (code: string, fields = draft): Product => ({
    code, draft: fields, live: draft, published: false, version: 1, created_at: '', updated_at: '',
  })
  const data = {
    categories: [],
    products: [product('missing'), product('busy'), product('complete', { ...draft, name_ru: 'Электропогрузчик' })],
    translations: { busy: { status: 'running', reason: '' } },
  }
  vi.mocked(portalProductsApi.list).mockResolvedValueOnce(data).mockResolvedValueOnce({
    ...data, translations: { ...data.translations, missing: { status: 'queued', reason: '' } },
  })
  const wrapper = shallowMount(PortalProducts, {
    global: { stubs: { UiButton: { template: '<button><slot /></button>' } } },
  })
  try {
    await flushPromises()
    const buttons = () => wrapper.findAll('button').filter(button => button.text() === '补翻译')
    expect(buttons()).toHaveLength(1)
    await buttons()[0]!.trigger('click')
    await flushPromises()
    expect(portalProductsApi.queueTranslation).toHaveBeenCalledExactlyOnceWith('missing')
    expect(buttons()).toHaveLength(0)
    expect(wrapper.text()).toContain('已排队补翻译')
  } finally {
    wrapper.unmount()
  }
})
