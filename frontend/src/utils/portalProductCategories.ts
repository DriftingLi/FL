import type { Category } from '@/api/portalProducts'

export interface PortalCategoryIndex {
  byKey: Map<string, Category>
  children: Map<string, Category[]>
  pathOf: (key: string) => Category[]
  pathName: (key: string) => string
}

/** 建立一次性的分类索引：列表筛选、编辑器级联与差异页共用，避免每行/每次渲染反复 find + filter + sort。 */
export function indexPortalCategories(categories: Category[]): PortalCategoryIndex {
  const byKey = new Map<string, Category>()
  const children = new Map<string, Category[]>()
  for (const category of categories) {
    byKey.set(category.key, category)
    const siblings = children.get(category.parent)
    if (siblings) siblings.push(category)
    else children.set(category.parent, [category])
  }
  for (const siblings of children.values()) {
    siblings.sort((left, right) => left.order - right.order)
  }
  const pathCache = new Map<string, Category[]>()
  const pathOf = (key: string): Category[] => {
    const cached = pathCache.get(key)
    if (cached) return cached
    const path: Category[] = []
    const seen = new Set<string>()
    let current = byKey.get(key)
    while (current && !seen.has(current.key)) {
      seen.add(current.key)
      path.unshift(current)
      current = current.parent ? byKey.get(current.parent) : undefined
    }
    pathCache.set(key, path)
    return path
  }
  const pathName = (key: string) => pathOf(key).map((node) => node.name).join(' / ') || key
  return { byKey, children, pathOf, pathName }
}

export function portalCategoryPath(categories: Category[], key: string): Category[] {
  return indexPortalCategories(categories).pathOf(key)
}
