// 内容精选「三端交集子集」提示与发布端预览（ADR-0046 / #902 #903）。
//
// seam 同 ChapterDiscussion.spec：mount 真实页面，只 mock 网络层与编辑器（Vditor 替身）。
// 守的是：作者在编辑器里就被明确告知「门户与移动端不渲染表格/公式」，且提示**不阻断保存**；
// 预览里看到的是交集渲染结果，不是一张读者看不到的表。
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { defineComponent, h } from 'vue'
import { epLite } from '@/test/element-lite'
import UiSelect from '@/components/ui/UiSelect.vue'

const routeState = vi.hoisted(() => ({ params: {} as Record<string, string>, query: {} as Record<string, string> }))

vi.mock('@/api/featured', () => ({
  adminFeaturedApi: {
    getDetail: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    uploadImage: vi.fn()
  },
  FEATURED_ENGLISH_CATEGORY: 'english',
  FEATURED_LANGUAGE_CHINESE: 'zh',
  FEATURED_LANGUAGE_ENGLISH: 'en',
  FEATURED_LANGUAGE_RUSSIAN: 'ru',
  featuredCategoryOptions: [{ label: '行业资讯', value: 'news' }],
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
  ]
}))

vi.mock('vue-router', () => ({
  useRoute: () => routeState,
  useRouter: () => ({ push: vi.fn() })
}))

import FeaturedContentEdit from '../FeaturedContentEdit.vue'

const MarkdownEditorStub = defineComponent({
  name: 'MarkdownEditor',
  props: { modelValue: { type: String, default: '' } },
  emits: ['update:modelValue'],
  setup(props, { expose, emit }) {
    expose({ getValue: () => props.modelValue })
    return () =>
      h('textarea', {
        class: 'md-editor-stub',
        value: props.modelValue,
        onInput: (event: Event) => emit('update:modelValue', (event.target as HTMLTextAreaElement).value)
      })
  }
})

const TABLE = ['| 参数 | 值 |', '| --- | --- |', '| 扭矩 | 100 |'].join('\n')
const PLAIN = ['# 标题', '', '- 列表项', '', '普通段落文字'].join('\n')

function mountPage() {
  return mount(FeaturedContentEdit, {
    global: { plugins: [epLite()], stubs: { MarkdownEditor: MarkdownEditorStub } }
  })
}

let wrapper: ReturnType<typeof mountPage> | null = null

beforeEach(() => {
  wrapper = null
  routeState.params = {}
  routeState.query = {}
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
})

describe('FeaturedContentEdit 子集提示（#902；表格 2026-11 放开）', () => {
  it('正文含表格时**不**提示：门户与 Web 都渲染表格', async () => {
    wrapper = mountPage()
    await flushPromises()
    await wrapper.find('.md-editor-stub').setValue(TABLE)
    await flushPromises()
    expect(wrapper.find('.el-alert').exists()).toBe(false)
  })

  it('正文含公式时给出提示，主语只点名移动端', async () => {
    wrapper = mountPage()
    await flushPromises()
    await wrapper.find('.md-editor-stub').setValue('扭矩 $T = 9550P/n$ 时按此取值')
    await flushPromises()
    const alert = wrapper.find('.el-alert')
    expect(alert.exists()).toBe(true)
    expect(alert.text()).toContain('移动端不渲染')
    expect(alert.text()).toContain('公式')
    expect(alert.text()).not.toContain('门户')
  })

  it('子集内语法不触发提示（含表格）', async () => {
    wrapper = mountPage()
    await flushPromises()
    await wrapper.find('.md-editor-stub').setValue(`${TABLE}\n\n${PLAIN}`)
    await flushPromises()
    expect(wrapper.find('.el-alert').exists()).toBe(false)
  })

  it('提示不阻断保存：保存按钮仍可点击并发出请求', async () => {
    const { adminFeaturedApi } = await import('@/api/featured')
    vi.mocked(adminFeaturedApi.create).mockResolvedValue({} as never)
    wrapper = mountPage()
    await flushPromises()

    await wrapper.find('.md-editor-stub').setValue('扭矩 $T = 9550P/n$')
    await wrapper.find('input').setValue('标题')
    await flushPromises()

    const saveButton = wrapper.findAll('button').find((b) => b.text().includes('保存草稿'))
    expect(saveButton).toBeTruthy()
    await saveButton!.trigger('click')
    await flushPromises()
    expect(adminFeaturedApi.create).toHaveBeenCalled()
  })
})

describe('FeaturedContentEdit 英文分区', () => {
  it('隐藏中文分类选择，提交固定 category=english', async () => {
    const { adminFeaturedApi } = await import('@/api/featured')
    vi.mocked(adminFeaturedApi.create).mockResolvedValue({} as never)
    routeState.query = { section: 'english' }
    wrapper = mountPage()
    await flushPromises()

    expect(wrapper.find('h2').text()).toBe('新建英文内容')
    expect(wrapper.findAll('.el-form-item').some((item) => item.text().includes('分类'))).toBe(true)
    wrapper.findComponent(UiSelect).vm.$emit('update:modelValue', 'company')
    await flushPromises()
    await wrapper.find('.md-editor-stub').setValue('# English content')
    await wrapper.find('input').setValue('English title')
    await flushPromises()

    const saveButton = wrapper.findAll('button').find((b) => b.text().includes('保存草稿'))
    await saveButton!.trigger('click')
    await flushPromises()
    expect(adminFeaturedApi.create).toHaveBeenCalledWith(expect.objectContaining({
      title: 'English title',
      category: 'company',
      language: 'en',
      content: '# English content'
    }))
  })
})

describe('FeaturedContentEdit 俄文分区', () => {
  it('使用俄文分类并提交 language=ru', async () => {
    const { adminFeaturedApi } = await import('@/api/featured')
    vi.mocked(adminFeaturedApi.create).mockResolvedValue({} as never)
    routeState.query = { section: 'russian' }
    wrapper = mountPage()
    await flushPromises()

    expect(wrapper.find('h2').text()).toBe('新建俄文内容')
    wrapper.findComponent(UiSelect).vm.$emit('update:modelValue', 'industry')
    await flushPromises()
    await wrapper.find('.md-editor-stub').setValue('# Русский контент')
    await wrapper.find('input').setValue('Русский заголовок')
    await flushPromises()

    const saveButton = wrapper.findAll('button').find((b) => b.text().includes('保存草稿'))
    await saveButton!.trigger('click')
    await flushPromises()
    expect(adminFeaturedApi.create).toHaveBeenCalledWith(expect.objectContaining({
      title: 'Русский заголовок',
      category: 'industry',
      language: 'ru',
      content: '# Русский контент'
    }))
  })
})

describe('FeaturedContentEdit 发布端预览（#903）', () => {
  it('预览按交集渲染：表格是真表格、公式保持源码，说明只点名移动端', async () => {
    wrapper = mountPage()
    await flushPromises()
    await wrapper.find('.md-editor-stub').setValue(`${TABLE}\n\n扭矩 $T = 9550P/n$ 时按此取值`)
    await flushPromises()

    const previewButton = wrapper.findAll('button').find((b) => b.text().includes('发布端预览'))
    expect(previewButton).toBeTruthy()
    await previewButton!.trigger('click')
    await flushPromises()

    const dialog = wrapper.find('.el-dialog')
    expect(dialog.exists()).toBe(true)
    expect(dialog.find('table').exists()).toBe(true)
    expect(dialog.find('.katex').exists()).toBe(false)
    expect(dialog.text()).toContain('扭矩')
    expect(dialog.text()).toContain('$T = 9550P/n$')
    expect(dialog.text()).toContain('移动端不渲染')
  })
})
