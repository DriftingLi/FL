import catalog from './previewCatalog.json'
import type { Lang } from './portalProducts/rich'

type Names = Record<Lang, string>
const categories: Record<string, Names> = catalog.names
export const categoryName = (id: string, lang: Lang) => categories[id]?.[lang] || id
export const caseTypes: Record<string, Names> = {
  delivery: { zh:'整机交付', en:'Equipment delivery', ru:'Поставка техники' },
  parts: { zh:'配件供应', en:'Spare parts', ru:'Запчасти' },
  application: { zh:'行业应用', en:'Field applications', ru:'Применение' },
}
