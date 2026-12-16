// 侧栏分组头：只出文字，不再复用叶子图标（#2150 反馈）。
// 折叠态也不能换回图标 —— 分组头退化为分隔线，保留分组边界。
import { describe, it, expect, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { h } from 'vue'
import type { NavItem } from '@/config/navigation'

vi.mock('vue-router', () => ({
  useRoute: () => ({ name: 'CourseList', params: {} })
}))

import AppSidebar from '../AppSidebar.vue'

const menuItems: NavItem[] = [
  {
    key: 'study',
    label: '学习中心',
    icon: () => h('span', { class: 'group-test-icon' }),
    children: [
      { key: 'dashboard', label: '仪表盘', routeName: 'CourseList', icon: () => h('span') }
    ]
  }
] as NavItem[]

function mountSidebar(collapsed = false) {
  return mount(AppSidebar, {
    props: { menuItems, collapsed },
    global: {
      stubs: { RouterLink: { template: '<a><slot /></a>' } }
    }
  })
}

const twoGroups: NavItem[] = [
  {
    key: 'study',
    label: '学习中心',
    children: [{ key: 'dashboard', label: '仪表盘', routeName: 'CourseList' }]
  },
  {
    key: 'exam',
    label: '题库与考试',
    children: [{ key: 'mock', label: '模拟考试', routeName: 'MockExam' }]
  }
] as NavItem[]

function mountGroups(collapsed: boolean, expandActiveGroup = true) {
  return mount(AppSidebar, {
    props: { menuItems: twoGroups, collapsed, expandActiveGroup },
    global: { stubs: { RouterLink: { template: '<a><slot /></a>' } } }
  })
}

describe('侧栏收起不连带分组展开态（#2840 回归）', () => {
  it('收起/展开侧栏不改写分组展开态：非激活分组保持收起', async () => {
    const w = mountGroups(false)
    const headers = () => w.findAll('.nav-group-label')
    // 手风琴：路由命中的分组展开，其余收起
    expect(headers()[0].attributes('aria-expanded')).toBe('true')
    expect(headers()[1].attributes('aria-expanded')).toBe('false')

    // 收起侧栏：非激活分组不得被 effectiveCollapsed 顺带打开（那会触发 N 组同时跑高度过渡）
    await w.setProps({ collapsed: true })
    expect(headers()[1].attributes('aria-expanded')).toBe('false')

    await w.setProps({ collapsed: false })
    expect(headers()[0].attributes('aria-expanded')).toBe('true')
    expect(headers()[1].attributes('aria-expanded')).toBe('false')
    w.unmount()
  })

  it('收起态的分组容器不跑高度过渡（transition="shell"）', async () => {
    const w = mountGroups(false)
    // .nav-group-collapse 本身就是 UiCollapse 的 grid 根节点
    const collapseClass = () =>
      w.findAll('.nav-group-collapse').map(el => Array.from(el.element.classList).join(' '))
    // 展开态：组容器在跑 grid-template-rows 过渡
    expect(collapseClass()).toEqual([
      expect.stringContaining('transition-[grid-template-rows]'),
      expect.stringContaining('transition-[grid-template-rows]')
    ])

    await w.setProps({ collapsed: true })
    // 收起态：外壳在过渡宽度，组容器必须让位而不是同时做布局过渡
    const collapsed = collapseClass()
    expect(collapsed).toHaveLength(2)
    for (const cls of collapsed) {
      expect(cls).toContain('transition-none')
      expect(cls).not.toContain('transition-[grid-template-rows]')
    }
    w.unmount()
  })
})

describe('侧栏分组头（AppSidebar）', () => {
  it('展开态只渲染分组文字，不渲染分组图标', () => {
    const w = mountSidebar(false)
    const header = w.find('.sidebar-nav .nav-group-label')
    expect(header.exists()).toBe(true)
    expect(header.find('.nav-group-text').text()).toBe('学习中心')
    expect(header.find('.nav-group-icon').exists()).toBe(false)
    expect(header.find('.group-test-icon').exists()).toBe(false)
    w.unmount()
  })

  it('折叠态分组头仍在（退化成分隔线），也不复活图标', async () => {
    const w = mountSidebar(true)
    expect(w.find('.app-sidebar').classes()).toContain('collapsed')
    const header = w.find('.sidebar-nav .nav-group-label')
    expect(header.exists()).toBe(true)
    expect(header.find('.nav-group-icon').exists()).toBe(false)
    expect(header.find('.group-test-icon').exists()).toBe(false)
    w.unmount()
  })
})
