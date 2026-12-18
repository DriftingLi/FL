import { epLite } from '@/test/element-lite'
import { describe, it, expect, vi, afterEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import ShowWorkspace from '../ShowWorkspace.vue'
import { showApi } from '@/api/showcases'
import type { Entry } from '@/api/generated/portalshowcase'
import { normalizeDraft } from '@/components/admin/showSync'

const mocks = vi.hoisted(() => ({
  route: { path: '/admin/portal-cases/demo/edit', params: { code: 'demo' } },
  confirmDanger: vi.fn(),
}))
vi.mock('vue-router', () => ({
  useRoute: () => mocks.route,
  useRouter: () => ({}),
  onBeforeRouteLeave: vi.fn(),
  onBeforeRouteUpdate: vi.fn(),
}))
vi.mock('@/composables/useConfirm', () => ({
  useConfirm: () => ({ confirmDanger: mocks.confirmDanger }),
}))
vi.mock('@/api/portalProducts', () => ({
  portalProductsApi: { list: async () => ({ products: [], categories: [] }) },
}))
vi.mock('@/api/showcases', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/showcases')>()),
  showApi: {
    list: vi.fn(),
    media: vi.fn(),
    industries: async () => [],
    read: vi.fn(),
    save: vi.fn(),
  },
}))

function draft() {
  return normalizeDraft({
    code: 'demo',
    kind: 'case',
    version: 1,
    verified: false,
    notes: '',
    status: { 'ru:title': 'queued' },
    draft: {
      slug: 'demo',
      country: '',
      quantity: '',
      type: 'delivery',
      cover: 'asset',
      gallery: [],
      categories: [],
      products: [],
      industries: [],
      related: [],
      blocks: [],
      languages: {},
    },
  } as unknown as Entry)
}
let wrapper: ReturnType<typeof mount>
async function setup(review = false) {
  mocks.route.path = review
    ? '/admin/portal-cases/review/demo'
    : '/admin/portal-cases/demo/edit'
  vi.mocked(showApi.list).mockResolvedValue([draft()])
  vi.mocked(showApi.media).mockResolvedValue([])
  const translated = draft()
  translated.version++
  translated.status['ru:title'] = 'done'
  translated.draft.languages.ru.title = 'Экскаватор'
  vi.mocked(showApi.read).mockResolvedValue(translated)
  wrapper = mount(ShowWorkspace, {
    global: {
      plugins: [epLite()],
      stubs: {
        ShowPreview: true,
        ShowPicker: true,
        ShowFile: true,
        ShowText: true,
      },
    },
  })
  await flushPromises()
}
afterEach(() => {
  wrapper?.unmount()
  vi.resetAllMocks()
})
function save() {
  window.dispatchEvent(
    new KeyboardEvent('keydown', { ctrlKey: true, key: 's' }),
  )
  return flushPromises()
}
describe('编辑与翻译并发', () => {
  it('保存期间继续输入时以已提交版本为基线，下一次保存保留新输入', async () => {
    await setup()
    await wrapper.get('input[placeholder="如 RU"]').setValue('RU')
    let resolve!: (e: Entry) => void
    vi.mocked(showApi.save).mockImplementationOnce(
      () =>
        new Promise<Entry>((r) => {
          resolve = r
        }),
    )
    await save()
    await wrapper.get('input[placeholder="如 3 台"]').setValue('7')
    resolve({ ...vi.mocked(showApi.save).mock.calls[0][0], version: 2 })
    await flushPromises()
    expect(wrapper.text()).toContain('保存期间有新修改')
    vi.mocked(showApi.save).mockImplementationOnce(async (e) => ({
      ...e,
      version: 3,
    }))
    await save()
    expect(vi.mocked(showApi.save).mock.calls[1][0]).toMatchObject({
      version: 2,
      draft: { country: 'RU', quantity: '7' },
    })
  })
  it('编辑中自动同步翻译，不丢弃本地输入', async () => {
    await setup()
    await wrapper.get('input[placeholder="如 RU"]').setValue('RU')
    window.dispatchEvent(new Event('focus'))
    await flushPromises()
    vi.mocked(showApi.save).mockImplementationOnce(async (e) => ({
      ...e,
      version: 3,
    }))
    await save()
    expect(vi.mocked(showApi.save).mock.calls[0][0]).toMatchObject({
      version: 2,
      draft: { country: 'RU', languages: { ru: { title: 'Экскаватор' } } },
    })
  })
  it('保存时收到409，只合并翻译结果并重试', async () => {
    await setup()
    await wrapper.get('input[placeholder="如 RU"]').setValue('RU')
    await wrapper.get('input[placeholder="如 3 台"]').setValue('3')
    vi.mocked(showApi.save)
      .mockRejectedValueOnce({ response: { status: 409 } })
      .mockImplementationOnce(async (e) => ({ ...e, version: 3 }))
    await save()
    expect(showApi.save).toHaveBeenCalledTimes(2)
    expect(vi.mocked(showApi.save).mock.calls[1][0]).toMatchObject({
      version: 2,
      draft: {
        country: 'RU',
        quantity: '3',
        languages: { ru: { title: 'Экскаватор' } },
      },
    })
    expect(wrapper.text()).toContain('已保存')
  })
  it('人工编辑冲突不重试，取消重新加载保留输入', async () => {
    await setup()
    const changed = draft()
    changed.version++
    changed.notes = '另一位编辑'
    vi.mocked(showApi.read).mockResolvedValue(changed)
    vi.mocked(showApi.save).mockRejectedValue(new Error('HTTP 409'))
    const country = wrapper.get('input[placeholder="如 RU"]')
    await country.setValue('RU')
    await save()
    expect(showApi.save).toHaveBeenCalledTimes(1)
    mocks.confirmDanger.mockRejectedValue('cancel')
    await wrapper
      .findAll('button')
      .find((b) => b.text() === '重新加载')!
      .trigger('click')
    await flushPromises()
    expect(mocks.confirmDanger).toHaveBeenCalled()
    expect((country.element as HTMLInputElement).value).toBe('RU')
  })
  it('审核页获得焦点时更新授权和译文', async () => {
    await setup(true)
    vi.mocked(showApi.media).mockResolvedValue([
      { id: 'asset', name: 'test.jpg', auth: 'public', state: 'ready' },
    ] as Awaited<ReturnType<typeof showApi.media>>)
    window.dispatchEvent(new Event('focus'))
    await flushPromises()
    expect(wrapper.text()).toContain('已授权')
    expect(wrapper.text()).toContain('翻译已更新')
  })
})
