// 管理端「官网产品」列表（组件层 seam：mock @/api/portalProducts，不依赖真实后端）。
// 覆盖：渲染 / 筛选 / 勾选批量发布 / 空态 / 错误态重试 / 行内菜单进入独立编辑页。
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { nextTick, reactive } from 'vue'
import { epLite } from '@/test/element-lite'

const push=vi.hoisted(()=>vi.fn())
vi.mock('vue-router',()=>({useRouter:()=>({push})}))
const ElMessage = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), warning: vi.fn() }))
const confirmDanger = vi.hoisted(() => vi.fn())
vi.mock('element-plus', () => ({ ElMessage }))
vi.mock('@/composables/useConfirm', () => ({
  useConfirm: () => ({ confirm: confirmDanger, confirmDanger, prompt: vi.fn() }),
}))

vi.mock('@/api/portalProducts', () => ({
  portalProductsApi: {
    list: vi.fn(),
    queueTranslation: vi.fn(),
    publication: vi.fn(),
    upload: vi.fn(),
    image: vi.fn(),
    save: vi.fn(),
    remove: vi.fn(),
  },
}))

import { portalProductsApi, type AdminProduct, type Category, type Fields } from '@/api/portalProducts'
import UiAlert from '@/components/ui/UiAlert.vue'
import UiEmptyState from '@/components/ui/UiEmptyState.vue'
import UiErrorState from '@/components/ui/UiErrorState.vue'
import UiInput from '@/components/ui/UiInput.vue'
import UiMoreMenu from '@/components/ui/UiMoreMenu.vue'
import UiSelect from '@/components/ui/UiSelect.vue'
import PortalProductEditor from '@/components/admin/portalProducts/PortalProductEditor.vue'
import UiPagination from '@/components/ui/UiPagination.vue'
import PortalProducts from '../PortalProducts.vue'

const CATEGORIES: Category[] = [
  { key: 'root', name: '整机', en: 'x', ru: 'x', order: 1, parent: '' },
  { key: 'child', name: '电动', en: 'x', ru: 'x', order: 1, parent: 'root' },
]

function fields(over: Partial<Fields> = {}): Fields {
  return {
    category: 'child', name_zh: '电动叉车', name_en: 'Electric', name_ru: 'Электро',
    model: 'CPD25', description: '', cover: '', sort_order: 0, ...over,
  }
}

function productOf(code: string, over: Partial<AdminProduct> = {}): AdminProduct {
  const draft = fields()
  return {
    code, draft, live: draft, published: false, state: 'draft', version: 3,
    created_at: '', updated_at: '', ...over,
  }
}

function mockList(
  products: AdminProduct[],
  translations: Record<string, { status: string; reason: string }> = {},
  over: { total?: number; page?: number; page_size?: number; translation_pending?: boolean } = {}
) {
  vi.mocked(portalProductsApi.list).mockResolvedValue({
    categories: CATEGORIES, products, translations,
    page: over.page ?? 1,
    page_size: over.page_size ?? 20,
    total: over.total ?? products.length,
    translation_pending: over.translation_pending ?? false,
  } as never)
}

function mountPage() {
  return mount(PortalProducts, { global: { plugins: [epLite()] } })
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(portalProductsApi.publication).mockResolvedValue(undefined as never)
  confirmDanger.mockResolvedValue('confirm')
})

describe('PortalProducts 官网产品列表', () => {
  it('渲染产品名、编号、分类与状态标签（状态取服务端给的 row.state）', async () => {
    // draft === live 但 state 是 pending：证明前端不再自己拿两份 JSON 比较推导状态
    const sameDraft = fields()
    mockList([
      productOf('P-1', { state: 'offline', published: false, live: fields({ name_zh: '旧版' }) }),
      productOf('P-2', { state: 'pending', published: true, draft: sameDraft, live: sameDraft }),
    ])
    const w = mountPage()
    await flushPromises()

    expect(w.text()).toContain('电动叉车')
    expect(w.text()).toContain('P-1')
    expect(w.text()).toContain('整机 / 电动')
    expect(w.text()).toContain('已下架')
    expect(w.text()).toContain('待发布修改')
    w.unmount()
  })

  it('关键词筛选下推到服务端：去抖后带 keyword 回第一页重装', async () => {
    vi.useFakeTimers()
    try {
      mockList([productOf('P-1')])
      const w = mountPage()
      await flushPromises()
      expect(portalProductsApi.list).toHaveBeenCalledTimes(1)

      // UiInput 把 @input 透传给内层 el-input；测试里直接 emit 它（v-model 先落地，再触发去抖）
      await w.findComponent(UiInput).vm.$emit('update:modelValue', '内燃')
      await w.findComponent(UiInput).vm.$emit('input', '内燃')
      // 去抖窗口内不请求：每敲一个字都发一次既费流量又会让结果闪烁
      await vi.advanceTimersByTimeAsync(200)
      expect(portalProductsApi.list).toHaveBeenCalledTimes(1)

      mockList([productOf('P-2')], {}, { total: 1 })
      await vi.advanceTimersByTimeAsync(150)
      await flushPromises()

      expect(portalProductsApi.list).toHaveBeenCalledTimes(2)
      expect(vi.mocked(portalProductsApi.list).mock.calls[1]?.[0]).toMatchObject({
        page: 1, page_size: 20, keyword: '内燃',
      })
      w.unmount()
    } finally {
      vi.useRealTimers()
    }
  })

  it('状态筛选下推到服务端：带 status 回第一页重装', async () => {
    mockList([productOf('P-1')])
    const w = mountPage()
    await flushPromises()

    mockList([productOf('P-2', { published: true, state: 'online' })])
    const statusSelect = w.findAllComponents(UiSelect)[1]!
    await statusSelect.vm.$emit('update:modelValue', 'online')
    await statusSelect.vm.$emit('change', 'online')
    await flushPromises()

    expect(vi.mocked(portalProductsApi.list).mock.calls.at(-1)?.[0]).toMatchObject({
      page: 1, page_size: 20, status: 'online',
    })
    w.unmount()
  })

  it('勾选后批量上架：核对弹窗确认后调用 publication 并刷新', async () => {
    mockList([productOf('P-1')])
    const w = mountPage()
    await flushPromises()

    const table = w.findComponent({ name: 'ElTable' })
    await table.vm.$emit('selection-change', [productOf('P-1')])
    await flushPromises()

    const batch = w.findAll('button').find(button => button.text().includes('批量上架或发布修改'))
    expect(batch?.attributes('disabled')).toBeUndefined()
    await batch!.trigger('click')
    await flushPromises()
    await nextTick()

    const confirm = w.findAll('.el-dialog__footer button')[1]!
    await confirm.trigger('click')
    await flushPromises()

    expect(portalProductsApi.publication).toHaveBeenCalledWith([{ code: 'P-1', version: 3 }], true)
    expect(w.findComponent(UiAlert).exists()).toBe(true)
    w.unmount()
    document.body.innerHTML = ''
  })

  it('首次装载带分页参数，并按服务端 total 渲染分页器', async () => {
    mockList([productOf('P-1')], {}, { total: 57 })
    const w = mountPage()
    await flushPromises()

    expect(vi.mocked(portalProductsApi.list).mock.calls[0]?.[0]).toMatchObject({ page: 1, page_size: 20 })
    const pagination = w.findComponent(UiPagination)
    expect(pagination.exists()).toBe(true)
    expect(pagination.props('total')).toBe(57)
    w.unmount()
  })

  it('翻页只请求下一页（不再整表取回）', async () => {
    mockList([productOf('P-1')], {}, { total: 57 })
    const w = mountPage()
    await flushPromises()

    mockList([productOf('P-21')], {}, { total: 57, page: 2 })
    w.findComponent(UiPagination).vm.$emit('update:currentPage', 2)
    w.findComponent(UiPagination).vm.$emit('current-change', 2)
    await flushPromises()

    expect(vi.mocked(portalProductsApi.list).mock.calls.at(-1)?.[0]).toMatchObject({ page: 2, page_size: 20 })
    expect(w.text()).toContain('P-21')
    w.unmount()
  })

  it('无产品时渲染空态', async () => {
    mockList([])
    const w = mountPage()
    await flushPromises()

    expect(w.findComponent(UiEmptyState).exists()).toBe(true)
    w.unmount()
  })

  it('装载失败渲染错误态，重试可恢复', async () => {
    vi.mocked(portalProductsApi.list).mockRejectedValueOnce(new Error('boom'))
    const w = mountPage()
    await flushPromises()

    expect(w.findComponent(UiErrorState).exists()).toBe(true)
    mockList([productOf('P-1')])
    const retryButton = w.findAll('button').find(button => button.text().includes('重试'))
    await retryButton!.trigger('click')
    await flushPromises()

    expect(w.findComponent(UiErrorState).exists()).toBe(false)
    expect(w.text()).toContain('P-1')
    w.unmount()
  })

  it('行内菜单选「编辑」进入独立编辑页', async () => {
    mockList([productOf('P-1')])
    const w = mountPage()
    await flushPromises()

    w.findComponent(UiMoreMenu).vm.$emit('select', 'edit')
    await flushPromises()

    expect(push).toHaveBeenCalledWith(expect.objectContaining({name:'AdminPortalProductEdit',params:{code:'P-1'}}))
    w.unmount()
    document.body.innerHTML = ''
  })

  it('行内菜单选「删除」：已上架产品确认文案提示官网立即不可见，确认后带版本号调用并刷新', async () => {
    mockList([productOf('P-1', { published: true })])
    vi.mocked(portalProductsApi.remove).mockResolvedValue(undefined as never)
    const w = mountPage()
    await flushPromises()

    w.findComponent(UiMoreMenu).vm.$emit('select', 'delete')
    await flushPromises()

    expect(confirmDanger).toHaveBeenCalledTimes(1)
    expect(confirmDanger.mock.calls[0]?.[0]).toContain('官网会立即不可见')
    expect(portalProductsApi.remove).toHaveBeenCalledWith('P-1', 3)
    expect(portalProductsApi.list).toHaveBeenCalledTimes(2)
    expect(w.findComponent(UiAlert).text()).toContain('已删除产品')
    w.unmount()
    document.body.innerHTML = ''
  })

  it('删除确认框被取消时不发请求', async () => {
    mockList([productOf('P-1')])
    confirmDanger.mockRejectedValueOnce('cancel')
    const w = mountPage()
    await flushPromises()

    w.findComponent(UiMoreMenu).vm.$emit('select', 'delete')
    await flushPromises()

    expect(portalProductsApi.remove).not.toHaveBeenCalled()
    w.unmount()
    document.body.innerHTML = ''
  })

  it('删除失败（版本冲突）给出刷新提示并重新拉列表', async () => {
    mockList([productOf('P-1')])
    vi.mocked(portalProductsApi.remove).mockRejectedValueOnce(new Error('conflict'))
    const w = mountPage()
    await flushPromises()

    w.findComponent(UiMoreMenu).vm.$emit('select', 'delete')
    await flushPromises()

    expect(w.findComponent(UiAlert).text()).toContain('请刷新后重试')
    expect(portalProductsApi.list).toHaveBeenCalledTimes(2)
    w.unmount()
    document.body.innerHTML = ''
  })
})

afterEach(() => {
  document.body.innerHTML = ''
})

it('移除封面后附图依次补位并保存', async () => {
  const product = productOf('P-1', { draft: fields({ cover: 'one', image2: 'two', image3: 'three' }) })
  const w = mount(PortalProductEditor, {
    props: { draft: reactive(JSON.parse(JSON.stringify(product.draft))), locked:false, product, categories: CATEGORIES },
    global: { plugins: [epLite()] },
  })
  await flushPromises()
  await w.findAll('button').find(button => button.text() === '删除')!.trigger('click')
  await flushPromises()
  expect(w.props('draft')).toEqual(fields({cover:'two',image2:'three'}))
  w.unmount()
})

it('批量上传详情图按选择顺序保存，支持排序且不修改原草稿', async () => {
  const product = productOf('P-1', { draft: fields({ detail_images: { common: ['first'], en: ['english'] } }) })
  const editor = mount(PortalProductEditor, {
    props: { draft: reactive(JSON.parse(JSON.stringify(product.draft))), locked:false, product, categories: CATEGORIES },
    global: { plugins: [epLite()] }
  })
  await flushPromises()
  vi.mocked(portalProductsApi.upload).mockResolvedValueOnce({ id: 'second' }).mockResolvedValueOnce({ id: 'third' })
  const upload = editor.findAllComponents({ name: 'UiUpload' }).at(-1)!
  const request = upload.vm.$attrs['http-request'] as (option: { file: File }) => Promise<void>
  await Promise.all(['2.png', '3.png'].map(name => request({ file: new File([], name) })))
  await flushPromises()
  await editor.findAll('button').find(button => button.text() === '下移')!.trigger('click')
  await flushPromises()
  expect(editor.props('draft').detail_images)
    .toEqual({ common: ['second', 'first', 'third'], en: ['english'] })
  expect(product.draft.detail_images?.common).toEqual(['first'])
  editor.unmount()
})