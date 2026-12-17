import { describe, expect, it } from 'vitest'
import type { Category, Fields } from '@/api/portalProducts'
import { buildProductDiff, diffRich, diffText } from '@/components/admin/portalProducts/diff'
import ProductDiff from '@/components/admin/portalProducts/ProductDiff.vue'
import UiCheckbox from '@/components/ui/UiCheckbox.vue'
import { flushPromises, mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { epLite } from '@/test/element-lite'

function fields(over: Partial<Fields> = {}): Fields {
  return {
    category: '', name_zh: '电动叉车', name_en: 'Electric forklift', name_ru: 'Электропогрузчик',
    model: 'CPD25', description: '', cover: '', sort_order: 0, ...over,
  }
}

const categories: Category[] = [
  { key: 'root', name: '整机', en: 'root', ru: 'root', order: 1, parent: '' },
  { key: 'child', name: '电动', en: 'child', ru: 'child', order: 1, parent: 'root' },
]

function changedText(before: string, after: string) {
  const rows = diffText(before, after)
  return {
    rows,
    old: rows.flatMap((row) => row.old?.runs ?? []).filter((run) => run.kind === 'remove').map((run) => run.text).join(''),
    new: rows.flatMap((row) => row.new?.runs ?? []).filter((run) => run.kind === 'add').map((run) => run.text).join(''),
  }
}

describe('官网产品差异引擎', () => {
  it('相同文本没有差异；修改数字/俄文词只标出变化片段', () => {
    expect(diffText('动力 80V\n载重 2.5t', '动力 80V\n载重 2.5t').some((row) => row.changed)).toBe(false)
    const number = changedText('动力 80V，载重 2500kg', '动力 80V，载重 3000kg')
    expect(number.rows.some((row) => row.changed)).toBe(true)
    expect(number.old).toBe('2500')
    expect(number.new).toBe('3000')
    const russian = changedText('Электропогрузчик CPD25', 'Электропогрузчик CPD30')
    expect(russian.old).toBe('25')
    expect(russian.new).toBe('30')
  })

  it('多段修改按段落对齐，不会把中间全部连成一大块删除线', () => {
    const before = '第一段保持不变\n第二段旧内容\n第三段也保持\n第四段旧结尾'
    const after = '第一段保持不变\n第二段新内容\n第三段也保持\n第四段新结尾'
    const rows = diffText(before, after)
    const changed = rows.filter((row) => row.changed)
    expect(changed).toHaveLength(2)
    expect(rows.filter((row) => !row.changed)).toHaveLength(2)
    expect(changed[0]!.old!.runs.filter((run) => run.kind === 'same').map((run) => run.text).join('')).toContain('第二段')
  })

  it('富文本只改粗体或改列表结构也算变化', () => {
    const plain = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: '动力强劲' }] }] }
    const bold = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: '动力强劲', marks: [{ type: 'bold' }] }] }] }
    const list = { type: 'doc', content: [{ type: 'bulletList', content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: '动力强劲' }] }] }] }] }
    expect(diffRich(plain, bold).some((row) => row.changed)).toBe(true)
    expect(diffRich(plain, list).some((row) => row.changed)).toBe(true)
    expect(diffRich(plain, plain).some((row) => row.changed)).toBe(false)
  })

  it('字段模型合并简介与排版，分类显示路径名，图片记录新增/删除/替换与顺序调整', () => {
    const before = fields({
      category: 'child', description: '旧简介', description_rich: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: '旧简介' }] }] },
      cover: 'a', image2: 'b', detail_images: { common: ['one', 'two'], zh: ['zh1'] },
    })
    const after = fields({
      category: 'child', description: '新简介', description_rich: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: '新简介' }] }] },
      cover: 'c', image2: 'b', image3: 'd', detail_images: { common: ['two', 'one', 'three'], zh: ['zh1'] },
    })
    const model = buildProductDiff(before, after, categories)
    const labels = model.fields.map((field) => field.label)
    expect(labels).toContain('中文简介')
    expect(labels).not.toContain('中文简介排版')
    expect(labels.filter((label) => label === '中文简介')).toHaveLength(1)
    const category = model.fields.find((field) => field.label === '分类')!
    expect(category.kind).toBe('text')
    if (category.kind === 'text') expect(category.rows[0]!.old!.runs.map((run) => run.text).join('')).toBe('整机 / 电动')
    const cover = model.fields.find((field) => field.label === '封面')!
    expect(cover.kind === 'image' && cover.status).toBe('replaced')
    const image3 = model.fields.find((field) => field.label === '附图 2')!
    expect(image3.kind === 'image' && image3.status).toBe('added')
    const common = model.groups.find((group) => group.key === 'common')!
    expect(common.changed).toBe(true)
    expect(common.before.map((item) => item.status)).toEqual(['moved', 'moved'])
    expect(common.after.map((item) => item.status)).toEqual(['moved', 'moved', 'added'])
    expect(model.groups.find((group) => group.key === 'zh')!.changed).toBe(false)
  })
})

describe('ProductDiff 组件', () => {
  it('默认只显示有变化的字段，样式走语义 token，取消过滤显示未变字段', async () => {
    const before = fields({ description: '旧简介', detail_images: { common: ['one'] } })
    const after = fields({ description: '新简介', detail_images: { common: ['one', 'two'] } })
    const wrapper = mount(ProductDiff, {
      props: { before, after, categories, published: true },
      global: { plugins: [epLite()] },
    })
    await flushPromises()
    expect(wrapper.text()).toContain('中文简介')
    expect(wrapper.text()).not.toContain('简介排版')
    expect(wrapper.text()).not.toContain('中文型号')
    expect(wrapper.html()).toContain('bg-ok-soft')
    expect(wrapper.html()).toContain('bg-bad-soft')
    expect(wrapper.html()).not.toContain('bg-primary-50')
    await wrapper.findComponent(UiCheckbox).vm.$emit('update:modelValue', false)
    await nextTick()
    expect(wrapper.text()).toContain('中文型号')
    wrapper.unmount()
  })

  it('官网版本与草稿一致时给出空态；未发布时标明无官网版本', async () => {
    const draft = fields({ description: '相同简介' })
    const same = mount(ProductDiff, { props: { before: draft, after: { ...draft }, published: true }, global: { plugins: [epLite()] } })
    await flushPromises()
    expect(same.text()).toContain('官网版本与待发布草稿一致')
    same.unmount()
    const fresh = mount(ProductDiff, { props: { before: fields({ name_zh: '', name_en: '', name_ru: '', model: '', sort_order: 0 }), after: draft, published: false }, global: { plugins: [epLite()] } })
    await flushPromises()
    expect(fresh.text()).toContain('尚未发布')
    fresh.unmount()
  })
})
