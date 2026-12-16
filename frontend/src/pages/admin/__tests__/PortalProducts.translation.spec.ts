import { flushPromises, mount } from '@vue/test-utils'
import { expect, it, vi } from 'vitest'
import { epLite } from '@/test/element-lite'
import { portalProductsApi, type AdminProduct, type Fields } from '@/api/portalProducts'
import UiMoreMenu from '@/components/ui/UiMoreMenu.vue'
import PortalProducts from '../PortalProducts.vue'

vi.mock('element-plus', () => ({ ElMessage: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }))
vi.mock('@/api/portalProducts', () => ({
  portalProductsApi: { list: vi.fn(), queueTranslation: vi.fn() },
}))

it('只为有缺失译文且未在队列中的产品显示补翻译入口', async () => {
  const draft = {
    category: '', name_zh: '电动叉车', name_en: 'Electric forklift', name_ru: '',
    model: 'CPD25', description: '', cover: '', sort_order: 0,
  }
  const product = (code: string, fields = draft): AdminProduct => ({
    code, draft: fields, live: fields, published: false, state: 'draft', version: 1, created_at: '', updated_at: '',
  })
  const data = {
    categories: [],
    products: [product('missing'), product('busy'), product('complete', { ...draft, name_ru: 'Электропогрузчик' })],
    translations: { busy: { status: 'running', reason: '' } },
    page: 1, page_size: 20, total: 3, translation_pending: true,
  }
  vi.mocked(portalProductsApi.list).mockResolvedValueOnce(data).mockResolvedValueOnce({
    ...data, translations: { ...data.translations, missing: { status: 'queued', reason: '' } },
  } as never)
  const wrapper = mount(PortalProducts, { global: { plugins: [epLite()] } })
  try {
    await flushPromises()
    const translateMenus = () => wrapper
      .findAllComponents(UiMoreMenu)
      .filter(menu => (menu.props('items') as { key: string }[]).some(item => item.key === 'translate'))
    expect(translateMenus()).toHaveLength(1)
    translateMenus()[0]!.vm.$emit('select', 'translate')
    await flushPromises()
    expect(portalProductsApi.queueTranslation).toHaveBeenCalledExactlyOnceWith('missing')
    expect(translateMenus()).toHaveLength(0)
    expect(wrapper.text()).toContain('已排队补翻译')
  } finally {
    wrapper.unmount()
    document.body.innerHTML = ''
  }
})

it('型号含中文且译文缺失时也显示补翻译入口，纯编码型号不显示', async () => {
  const complete: Fields = {
    category: '', name_zh: '电动叉车', name_en: 'Electric forklift', name_ru: 'Электропогрузчик',
    model: '', description: '', cover: '', sort_order: 0,
  }
  const product = (code: string, fields = complete): AdminProduct => ({
    code, draft: fields, live: fields, published: false, state: 'draft', version: 1, created_at: '', updated_at: '',
  })
  vi.mocked(portalProductsApi.list).mockResolvedValue({
    categories: [],
    products: [
      product('han-model', { ...complete, model: '3吨电动叉车' }),
      product('code-model', { ...complete, model: 'CPD25' }),
      product('han-model-done', { ...complete, model: '3吨电动叉车', model_en: '3t electric forklift', model_ru: '3 т электропогрузчик' }),
    ],
    translations: {},
    page: 1, page_size: 20, total: 3, translation_pending: false,
  } as never)
  const wrapper = mount(PortalProducts, { global: { plugins: [epLite()] } })
  try {
    await flushPromises()
    const translateMenus = () => wrapper
      .findAllComponents(UiMoreMenu)
      .filter(menu => (menu.props('items') as { key: string }[]).some(item => item.key === 'translate'))
    expect(translateMenus()).toHaveLength(1)
    expect(portalProductsApi.queueTranslation).not.toHaveBeenCalled()
    translateMenus()[0]!.vm.$emit('select', 'translate')
    await flushPromises()
    expect(portalProductsApi.queueTranslation).toHaveBeenCalledExactlyOnceWith('han-model')
  } finally {
    wrapper.unmount()
    document.body.innerHTML = ''
  }
})