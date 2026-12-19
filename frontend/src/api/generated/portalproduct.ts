// 生成文件，勿手改（ADR-0019 契约 codegen 专项 / ADR-0048 按域解冻；spec #940 片五③、#952 片一）。
// 域：官网产品
// 唯一事实源：后端注解 → backend/docs/swagger.json（CI 有新鲜度锁：backend-lint 的 swagger 步骤）。
// 再生成：cd backend && go run ./cmd/gen-apitypes
// 同步契约：backend/internal/apitypes/codegen_test.go 把本文件与注解渲染结果全等比对。
//
// 覆盖端点：
//   GET  /portal/products
//   GET  /portal/products/{code}
//   GET  /portal/product-counts
//   GET  /portal/product-images/{id}
//   GET  /admin/portal-products
//   GET  /admin/portal-products/{code}
//   GET  /admin/portal-products/stats
//   POST /admin/portal-products/{code}/translation/review
//   POST /admin/portal-products
//   PUT  /admin/portal-products/publication
//   POST /admin/portal-products/images
//   GET  /admin/portal-products/images/{id}
//   GET  /admin/portal-products/import/template
//   POST /admin/portal-products/import/preview
//   POST /admin/portal-products/import/confirm
//   GET  /admin/portal-products/translation-audit
//   POST /admin/portal-products/translation-repairs
//   POST /admin/portal-products/translation-confirmations
//   POST /admin/portal-products/{code}/translation
//   POST /admin/portal-products/{code}/translation/retry
//   DELETE /admin/portal-products/{code}
//
// 覆盖的 Go 类型：AdminList / AdminProduct / Category / Fields / ImageUpload / Preview / Product / ProductStats / ProductWorkspace / PublicProduct / RichDocument / RichMark / RichNode / RowIssue / TranslationAudit / TranslationAuditRow / TranslationIssue / TranslationStatus
//
// 可空性 / 缺省态由**注解层**表达，生成器只如实转写（Go 结构体 tag）：
//   - extensions:"x-nullable" → 字段渲染 'T | null'：键一定在，值为 null（Go 指针且无 omitempty）；
//   - extensions:"x-optional" → 字段渲染 'T?'：键**可能整个不存在**（Go omitempty）；
//   - 两者可同时标注（'T?' 且 '| null'）；未标注的一律按「键一定在、非 null」渲染 ——
//     swag 看不到 Go 的 omitempty，漏标即契约撒谎。
// 其余已知限制：
//   - Go 侧 any 字段在 swagger 里是空 schema，渲染 'unknown'（不猜结构）；
//   - 不生成 query / body 的入参类型（只生成响应形状）。
// 需要更精确的形状时先在注解层补齐（先例见 spec #940 片五②的差集清单）。

export interface AdminList {
  categories: Category[]
  page: number
  page_size: number
  products: AdminProduct[]
  total: number
  translation_pending: boolean
  translations: Record<string, TranslationStatus>
}

export interface AdminProduct {
  code: string
  created_at: string
  draft: Fields
  generated?: Record<string, boolean>
  issues?: TranslationIssue[]
  live: Fields
  published: boolean
  state: string
  updated_at: string
  version: number
}

export interface Category {
  en: string
  key: string
  mall_id?: string
  mall_name?: string
  name: string
  order: number
  parent: string
  ru: string
}

export interface Fields {
  category: string
  cover: string
  description: string
  description_en?: string
  description_rich?: RichDocument
  description_rich_en?: RichDocument
  description_rich_ru?: RichDocument
  description_ru?: string
  detail_images?: Record<string, string[]>
  image2?: string
  image3?: string
  model: string
  model_en?: string
  model_ru?: string
  name_en: string
  name_ru: string
  name_zh: string
  sort_order: number
}

export interface ImageUpload {
  id: string
}

export interface Preview {
  codes: string[]
  count: number
  image_counts?: Record<string, number>
  issues: RowIssue[]
  token: string
}

export interface Product {
  code: string
  created_at: string
  draft: Fields
  live: Fields
  published: boolean
  updated_at: string
  version: number
}

export interface ProductStats {
  counts: Record<string, number>
}

export interface ProductWorkspace {
  generated: Record<string, boolean>
  issues: TranslationIssue[]
  product: AdminProduct
  status: TranslationStatus
}

export interface PublicProduct {
  category: string
  description: string
  description_i18n: Record<string, string>
  description_rich?: RichDocument
  description_rich_i18n?: Record<string, RichDocument>
  detail_images?: Record<string, string[]>
  id: string
  image: string
  images?: string[]
  model: string
  model_i18n: Record<string, string>
  name: Record<string, string>
}

export interface RichDocument {
  content: RichNode[]
  type: string
}

export interface RichMark {
  type: string
}

export interface RichNode {
  attrs?: Record<string, number>
  content?: RichNode[]
  marks?: RichMark[]
  text?: string
  type: string
}

export interface RowIssue {
  message: string
  row: number
}

export interface TranslationAudit {
  rows: TranslationAuditRow[]
  scanned: number
}

export interface TranslationAuditRow {
  code: string
  issues: TranslationIssue[]
  live_issues: TranslationIssue[]
  name: string
  product?: AdminProduct
  status: TranslationStatus
  version: number
}

export interface TranslationIssue {
  key: string
  manual: boolean
  reason: string
  source: string
  value: string
}

export interface TranslationStatus {
  problems?: Record<string, string>
  reason: string
  status: string
}
