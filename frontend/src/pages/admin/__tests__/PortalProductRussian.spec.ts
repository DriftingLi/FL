import { mount, flushPromises } from '@vue/test-utils'
import { it, expect, vi } from 'vitest'
import { epLite } from '@/test/element-lite'
import { portalProductsApi } from '@/api/portalProducts'
import PortalTranslationAudit from '@/components/admin/portalProducts/PortalTranslationAudit.vue'

vi.mock('@/api/portalProducts', () => ({
  portalProductsApi: { translationAudit: vi.fn(), repairTranslations: vi.fn(), confirmTranslations: vi.fn() },
}))
vi.mock('@/composables/useConfirm', () => ({ useConfirm: () => ({ confirm: vi.fn() }) }))

it('历史俄文修复仅预选俄文缺译及机器错译，保留英文、人工和仅线上异常的字段', async () => {
  const bad = {
    key: 'model_ru',
    source: '适用于新昌490B',
    reason: 'pinyin',
    value: 'для Xinchang 490B',
    manual: false,
  }
  const row = {
    code: 'old',
    name: '旧产品',
    version: 4,
    status: { status: 'done', reason: '' },
    live_issues: [bad],
    issues: [
      bad,
      { ...bad, key: 'name_ru', manual: true },
      { ...bad, key: 'description_en', value: 'Only English' },
    ],
  }
  vi.mocked(portalProductsApi.translationAudit).mockResolvedValue({
    scanned: 2,
    rows: [row, { ...row, code: 'live', issues: [] }],
  })
  const w = mount(PortalTranslationAudit, {
    props: { modelValue: true, russian: true },
    global: { plugins: [epLite()] },
  })
  await flushPromises()
  expect(w.text()).toContain('俄文中残留拼音')
  expect(w.text()).not.toContain('Only English')
  expect(w.text()).toContain('人工或来源不明')
  expect(w.text()).toContain('官网上的俄文型号')
  await w
    .findAll('button')
    .find((b) => b.text().includes('批量修复译文'))!
    .trigger('click')
  await flushPromises()
  expect(portalProductsApi.repairTranslations).toHaveBeenCalledWith([
    { code: 'old', version: 4, fields: ['model_ru'], replace: [] },
  ])
  w.unmount()
})

it('可把勾选的人工译文确认为无误，并重新检测', async () => {
  const issue = {
    key: 'name_ru',
    source: '林德手动叉车',
    reason: 'brand',
    value: 'Ручная гидравлическая тележка Линде',
    manual: true,
  }
  const row = {
    code: 'old',
    name: '林德手动叉车',
    version: 4,
    status: { status: 'review', reason: '' },
    live_issues: [],
    issues: [issue, { ...issue, key: 'model_ru', reason: 'chinese', value: '电动叉车' }],
  }
  vi.mocked(portalProductsApi.translationAudit).mockResolvedValue({ scanned: 1, rows: [row] })
  vi.mocked(portalProductsApi.confirmTranslations).mockResolvedValue(undefined)
  const w = mount(PortalTranslationAudit, {
    props: { modelValue: true, russian: true },
    global: { plugins: [epLite()] },
  })
  await flushPromises()
  await w.findAll('button').find((b) => b.text().includes('选择人工确认项'))!.trigger('click')
  await flushPromises()
  await w.findAll('button').find((b) => b.text().includes('确认所选无误'))!.trigger('click')
  await flushPromises()
  expect(portalProductsApi.confirmTranslations).toHaveBeenCalledWith([
    { code: 'old', version: 4, fields: ['name_ru'] },
  ])
  w.unmount()
})
