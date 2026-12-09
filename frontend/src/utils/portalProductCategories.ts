import type { Category } from '@/api/portalProducts'

export function portalCategoryPath(categories: Category[], key: string): Category[] {
  const path: Category[] = []
  let current = categories.find(category => category.key === key)
  while (current) {
    path.unshift(current)
    const parent = current.parent
    current = parent ? categories.find(category => category.key === parent) : undefined
  }
  return path
}
