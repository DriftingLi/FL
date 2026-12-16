// UiCollapse：折叠的语义是「高度过渡 + 内容常驻」，不是 display:none。
// 这里锁两件：关闭态给 inert（里面不能再被 Tab 到），以及 open 切换只换类、不卸载 slot。
import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import UiCollapse from '../UiCollapse.vue'

describe('UiCollapse', () => {
  it('关闭时压轨道并 inert，内容仍在 DOM 里', () => {
    const w = mount(UiCollapse, {
      props: { open: false },
      slots: { default: '<p class="collapse-body">内容</p>' }
    })
    const [root, inner] = w.findAll('div')
    expect(root.classes()).toContain('grid-rows-[0fr]')
    expect(inner.classes()).toContain('opacity-0')
    expect(inner.attributes('inert')).toBeDefined()
    expect(w.find('.collapse-body').exists()).toBe(true)
  })

  it('展开时轨道拉满、移除 inert；反向切换不卸载 slot', async () => {
    const w = mount(UiCollapse, {
      props: { open: false },
      slots: { default: '<p class="collapse-body">内容</p>' }
    })
    await w.setProps({ open: true })
    const [root, inner] = w.findAll('div')
    expect(root.classes()).toContain('grid-rows-[1fr]')
    expect(inner.classes()).toContain('opacity-100')
    expect(inner.attributes('inert')).toBeUndefined()
    expect(w.find('.collapse-body').exists()).toBe(true)
  })

  it('transition="shell"：不跑高度/透明度过渡，但仍保留 inert 与内容', () => {
    const w = mount(UiCollapse, {
      props: { open: false, transition: 'shell' },
      slots: { default: '<p class="collapse-body">内容</p>' }
    })
    const [root, inner] = w.findAll('div')
    // shell = 只让位：两条过渡类都不出现（祖先在过渡几何时，N 个折叠容器不许跟着做布局过渡）
    expect(root.classes()).toContain('transition-none')
    expect(root.classes()).not.toContain('transition-[grid-template-rows]')
    expect(inner.classes()).toContain('transition-none')
    expect(inner.classes()).not.toContain('transition-opacity')
    // 语义不变
    expect(root.classes()).toContain('grid-rows-[0fr]')
    expect(inner.attributes('inert')).toBeDefined()
    expect(w.find('.collapse-body').exists()).toBe(true)
    w.unmount()
  })

  it('transition 缺省仍是 content（过渡类在位）', () => {
    const w = mount(UiCollapse, {
      props: { open: true },
      slots: { default: '<p class="collapse-body">内容</p>' }
    })
    const [root, inner] = w.findAll('div')
    expect(root.classes()).toContain('transition-[grid-template-rows]')
    expect(root.classes()).not.toContain('transition-none')
    expect(inner.classes()).toContain('transition-opacity')
    w.unmount()
  })

  it('lazy：首次展开前不挂载内容，展开后保留（收起不卸载）', async () => {
    const w = mount(UiCollapse, {
      props: { open: false, lazy: true },
      slots: { default: '<p class="collapse-body">内容</p>' }
    })
    expect(w.find('.collapse-body').exists()).toBe(false)
    await w.setProps({ open: true })
    expect(w.find('.collapse-body').exists()).toBe(true)
    await w.setProps({ open: false })
    // 保留 DOM，离场高度才有内容可压
    expect(w.find('.collapse-body').exists()).toBe(true)
  })
})
