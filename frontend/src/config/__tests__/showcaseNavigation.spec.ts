import { describe, expect, it } from 'vitest'
import { buildNavigation, tabOwnerOf } from '../navigation'

describe('官网展示独立侧栏分组', () => {
  it('官网产品留在内容运营，新增四个页面在独立的官网展示分组', () => {
    const nav = buildNavigation('manage')
    const content = nav.find(item => item.key === 'content')
    const showcase = nav.find(item => item.key === 'showcase')
    expect(content?.label).toBe('内容运营')
    expect(content?.children?.map(item => item.routeName)).toContain('AdminPortalProducts')
    expect(content?.children?.map(item => item.routeName)).not.toContain('AdminPortalSolutions')
    expect(showcase?.label).toBe('官网展示')
    expect(showcase?.icon).toBe('building-2')
    expect(showcase?.children?.map(item => item.label)).toEqual(['解决方案', '客户案例', '素材库', '行业分类'])
    expect(showcase?.children?.map(item => item.routeName)).toEqual(['AdminPortalSolutions', 'AdminPortalCases', 'AdminPortalMedia', 'AdminPortalIndustries'])
    expect(nav.findIndex(item => item.key === 'showcase')).toBe(nav.findIndex(item => item.key === 'content') + 1)
  })

  it('新增、编辑、审核子路由归属对应列表，不落入官网产品', () => {
    for (const name of ['AdminPortalSolutionsNew', 'AdminPortalSolutionsEdit', 'AdminPortalSolutionsReview', 'AdminPortalSolutionsReviewItem']) {
      expect(tabOwnerOf(name)).toBe('AdminPortalSolutions')
    }
    for (const name of ['AdminPortalCasesNew', 'AdminPortalCasesEdit', 'AdminPortalCasesReview', 'AdminPortalCasesReviewItem']) {
      expect(tabOwnerOf(name)).toBe('AdminPortalCases')
    }
    // 列表自身就是页签，不需要归属到别的列表；它们各自有独立侧栏项。
    expect(tabOwnerOf('AdminPortalMedia')).toBeNull()
    expect(tabOwnerOf('AdminPortalIndustries')).toBeNull()
    expect(tabOwnerOf('AdminPortalProducts')).toBeNull()
  })
})
