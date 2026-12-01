// 管理端「批量/单篇重转 Word 正文」的**接线**补丁（#2980）。
//
// 为什么还要这一条：`FeaturedDocxReconvert.spec.ts` 把纯函数（可重转判定 / 回执文案）验得很细，
// 但「页面真的把它们接上了」是另一件事——`reconvert` 没进 useAdminTable 的 actions 映射、
// 成功后忘了 load()、失败回执错用了 ElMessage.success，这些都不会让那份 spec 变红，
// 症状只有在浏览器里点一下才看得到（且「显示成成功」会被当成真成功）。
//
// seam：组件层，mock 掉 API 层与确认框；断言落在「谁被调了、调到哪个 URL 参数上」。
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { ElMessage } from 'element-plus'
import { epLite } from '@/test/element-lite'

const routeState = vi.hoisted(() => ({ query: {} as Record<string, string> }))
const routerPush = vi.hoisted(() => vi.fn())
const { confirmMock } = vi.hoisted(() => ({ confirmMock: vi.fn() }))

vi.mock('vue-router', () => ({
  useRoute: () => routeState,
  useRouter: () => ({ push: routerPush })
}))

// 批量重转前面有一道确认：mock 掉，由各用例决定「确认」还是「取消」。
vi.mock('@/composables/useConfirm', () => ({
  useConfirm: () => ({ confirm: confirmMock, confirmDanger: confirmMock, prompt: vi.fn() })
}))

// 页面从 barrel 引 ElMessage；epLite 走 element-plus/es 子路径，不受此 mock 影响。
vi.mock('element-plus', () => ({ ElMessage: { success: vi.fn(), warning: vi.fn() } }))

vi.mock('@/api/featured', () => ({
  adminFeaturedApi: {
    getList: vi.fn(),
    publish: vi.fn(),
    update: vi.fn(),
    remove: vi.fn(),
    reconvert: vi.fn()
  },
  FEATURED_LANGUAGE_ENGLISH: 'en',
  FEATURED_LANGUAGE_RUSSIAN: 'ru',
  featuredCategoryOptions: [{ label: '行业新闻', value: 'industry' }],
  featuredEnglishCategoryOptions: [{ label: 'Industry News', value: 'industry' }],
  featuredRussianCategoryOptions: [{ label: 'Новости отрасли', value: 'industry' }],
  categoryLabel: (category: string) => category
}))

import { adminFeaturedApi, type FeaturedContentAdminListDTO } from '@/api/featured'
import FeaturedContentList from '../FeaturedContentList.vue'
import UiMoreMenu from '@/components/ui/UiMoreMenu.vue'

const successSpy = vi.mocked(ElMessage.success)
const warningSpy = vi.mocked(ElMessage.warning)
const reconvertMock = vi.mocked(adminFeaturedApi.reconvert)
const getListMock = vi.mocked(adminFeaturedApi.getList)

/** 一行 docx 文章（只有重转关心的列需要真实值）。 */
function docxRow(over: Partial<FeaturedContentAdminListDTO> = {}): FeaturedContentAdminListDTO {
  return {
    category: 'industry',
    category_label: '行业新闻',
    content_id: 1,
    content_type: 'docx',
    cover_image: '',
    created_at: '2026-11-28T10:00:00+08:00',
    docx_convert_attempted_at: null,
    docx_convert_error: '',
    docx_convert_status: 'failed',
    language: 'zh',
    published_at: '2026-11-28T10:00:00+08:00',
    scheduled_at: null,
    sort_order: 0,
    source: '',
    status: 1,
    summary: '',
    title: 'Word 文章',
    updated_at: '2026-11-28T10:00:00+08:00',
    view_count: 0,
    ...over
  }
}

/** 一行 markdown 文章（没有正文要转，不许出现重转入口）。 */
function markdownRow(over: Partial<FeaturedContentAdminListDTO> = {}): FeaturedContentAdminListDTO {
  return docxRow({
    content_id: 2,
    content_type: 'markdown',
    docx_convert_status: '',
    title: '图文文章',
    ...over
  })
}

function mountPage() {
  return mount(FeaturedContentList, { global: { plugins: [epLite()] } })
}

beforeEach(() => {
  vi.clearAllMocks()
  routeState.query = {}
  confirmMock.mockResolvedValue(undefined)
  getListMock.mockResolvedValue({ items: [], total: 0 })
})

/** 从表格里取出「操作」列的菜单并在其上触发一次命令（UiMoreMenu 是 teleport 的 dropdown，不复刻点击链路）。 */
function actionMenuOf(wrapper: ReturnType<typeof mountPage>, rowIndex: number) {
  const rows = wrapper.findAllComponents(UiMoreMenu)
  return rows[rowIndex]
}

describe('FeaturedContentList 重转接线', () => {
  it('行菜单里的 reconvert 走 actions 映射，真的打到重转端点', async () => {
    getListMock.mockResolvedValue({ items: [docxRow({ content_id: 7 })], total: 1 })
    reconvertMock.mockResolvedValue({
      results: [{ content_id: 7, docx_convert_status: 'pending', docx_convert_error: '' }]
    })
    const wrapper = mountPage()
    await flushPromises()

    const menu = actionMenuOf(wrapper, 0)
    expect(menu, 'docx 行应有操作菜单').toBeTruthy()
    // 菜单项来源是 actionItems(row)：没有 reconvert 这一项就说明入口没接上。
    const keys = (menu!.props('items') as Array<{ key: string }>).map((item) => item.key)
    expect(keys).toContain('reconvert')

    menu!.vm.$emit('select', 'reconvert')
    await flushPromises()

    // 单篇重转 = 只传一个 id 的批量（后端同一个端点）。
    expect(reconvertMock).toHaveBeenCalledTimes(1)
    expect(reconvertMock).toHaveBeenCalledWith([7])
    wrapper.unmount()
  })

  it('成功后调 load() 刷新列表，并给 success 提示', async () => {
    getListMock.mockResolvedValue({ items: [docxRow({ content_id: 7 })], total: 1 })
    reconvertMock.mockResolvedValue({
      results: [{ content_id: 7, docx_convert_status: 'pending', docx_convert_error: '' }]
    })
    const wrapper = mountPage()
    await flushPromises()
    const listCallsBefore = getListMock.mock.calls.length

    actionMenuOf(wrapper, 0)!.vm.$emit('select', 'reconvert')
    await flushPromises()

    // 状态从 pending 起跳，不刷新的话作者看到的还是「转换失败」那枚旧徽标。
    expect(getListMock.mock.calls.length).toBeGreaterThan(listCallsBefore)
    expect(successSpy).toHaveBeenCalledTimes(1)
    expect(successSpy.mock.calls[0]?.[0]).toContain('转换中')
    expect(warningSpy).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('失败回执走 warning（不是 success），且带逐篇原因', async () => {
    getListMock.mockResolvedValue({ items: [docxRow({ content_id: 7 })], total: 1 })
    reconvertMock.mockResolvedValue({
      results: [{ content_id: 7, docx_convert_status: '', docx_convert_error: '内容不存在' }]
    })
    const wrapper = mountPage()
    await flushPromises()

    actionMenuOf(wrapper, 0)!.vm.$emit('select', 'reconvert')
    await flushPromises()

    expect(warningSpy).toHaveBeenCalledTimes(1)
    expect(successSpy).not.toHaveBeenCalled()
    const message = String(warningSpy.mock.calls[0]?.[0])
    expect(message).toContain('#7')
    expect(message).toContain('内容不存在')
    wrapper.unmount()
  })

  it('markdown 行没有重转入口（菜单项由 canReconvertDocx 决定，不是无条件加）', async () => {
    getListMock.mockResolvedValue({ items: [markdownRow({ content_id: 2 })], total: 1 })
    const wrapper = mountPage()
    await flushPromises()

    const menu = actionMenuOf(wrapper, 0)
    if (menu) {
      const keys = (menu.props('items') as Array<{ key: string }>).map((item) => item.key)
      expect(keys).not.toContain('reconvert')
    }
    wrapper.unmount()
  })

  it('转换状态筛选把 docx_convert_status 下发给列表接口', async () => {
    getListMock.mockResolvedValue({ items: [], total: 0 })
    const wrapper = mountPage()
    await flushPromises()

    // 第三个筛选下拉是转换状态（前两个是分类与状态），见模板顺序。
    const selects = wrapper.findAllComponents({ name: 'ElSelect' })
    const docxSelect = selects[2]
    expect(docxSelect, '转换状态筛选下拉应存在').toBeTruthy()
    docxSelect!.vm.$emit('update:modelValue', 'failed')
    docxSelect!.vm.$emit('change', 'failed')
    await flushPromises()

    const params = getListMock.mock.calls.at(-1)?.[0] as Record<string, unknown>
    expect(params.docx_convert_status).toBe('failed')
    wrapper.unmount()
  })

  it('转换状态为「全部」时不下发该参数（空串 = 不过滤）', async () => {
    getListMock.mockResolvedValue({ items: [], total: 0 })
    const wrapper = mountPage()
    await flushPromises()

    const docxSelect = wrapper.findAllComponents({ name: 'ElSelect' })[2]
    docxSelect!.vm.$emit('update:modelValue', '')
    docxSelect!.vm.$emit('change', '')
    await flushPromises()

    const params = getListMock.mock.calls.at(-1)?.[0] as Record<string, unknown>
    expect('docx_convert_status' in params).toBe(false)
    wrapper.unmount()
  })
})
