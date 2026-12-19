import type { AdminProduct, Category, TranslationStatus } from '@/api/portalProducts'

export function samePortalValue(left: unknown, right: unknown): boolean {
  if (left === right) return true
  try {
    return JSON.stringify(left) === JSON.stringify(right)
  } catch {
    return false
  }
}

/** 分类表未变化时保留原引用，避免筛选下拉的 options 被无意义重算和重建。 */
export function mergeCategories(previous: Category[], incoming: Category[]): Category[] {
  return samePortalValue(previous, incoming) ? previous : incoming
}

export function mergeTranslations(
  previous: Record<string, TranslationStatus>,
  incoming: Record<string, TranslationStatus>,
): Record<string, TranslationStatus> {
  return samePortalValue(previous, incoming) ? previous : incoming
}

/** 轮询/重载合并行：语义未变的行沿用旧对象，避免整表重渲染与菜单抖动；全页未变时连数组也复用。 */
export function mergeProducts(previous: AdminProduct[], incoming: AdminProduct[]): AdminProduct[] {
  if (previous === incoming) return previous
  let changed = previous.length !== incoming.length
  const byCode = new Map(previous.map((row) => [row.code, row]))
  const merged = incoming.map((row, index) => {
    const old = byCode.get(row.code)
    if (old === row) return old
    if (old && samePortalValue(old, row)) {
      if (old !== previous[index]) changed = true
      return old
    }
    changed = true
    return row
  })
  return changed ? merged : previous
}
