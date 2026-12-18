// 生成文件，勿手改（ADR-0019 契约 codegen 专项 / ADR-0048 按域解冻；spec #940 片五③、#952 片一）。
// 域：官网方案与案例
// 唯一事实源：后端注解 → backend/docs/swagger.json（CI 有新鲜度锁：backend-lint 的 swagger 步骤）。
// 再生成：cd backend && go run ./cmd/gen-apitypes
// 同步契约：backend/internal/apitypes/codegen_test.go 把本文件与注解渲染结果全等比对。
//
// 覆盖端点：
//   GET  /portal/solutions
//   GET  /portal/solutions/{slug}
//   GET  /portal/cases
//   GET  /portal/cases/{slug}
//   GET  /portal/industries
//   GET  /portal/case-filters
//   GET  /portal/showcase-featured
//   GET  /portal/products/{code}/related
//   GET  /portal/media/{id}/{variant}
//   GET  /admin/portal-showcases
//   GET  /admin/portal-showcases/stats
//   GET  /admin/portal-showcases/{code}
//   POST /admin/portal-showcases
//   PUT  /admin/portal-showcases/publication
//   POST /admin/portal-showcases/{code}/translation
//   POST /admin/portal-showcases/{code}/translation/review
//   PUT  /admin/portal-showcases/{code}/verification
//   GET  /admin/portal-industries
//   POST /admin/portal-industries
//   GET  /admin/portal-media
//   POST /admin/portal-media
//   GET  /admin/portal-media/{id}
//   GET  /admin/portal-media/{id}/{variant}
//   PUT  /admin/portal-media/{id}
//   POST /admin/portal-media/{id}/retry
//   POST /admin/portal-media/{id}/poster
//   PUT  /admin/portal-media/{id}/authorization
//   DELETE /admin/portal-media/{id}
//
// 覆盖的 Go 类型：PublicProduct / RichDocument / RichMark / RichNode / Asset / Block / Collection / Content / Entry / Industry / Language / Preview / Public / Stats / Text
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

export interface Asset {
  audio: boolean
  auth: string
  bytes: number
  codec: string
  createdAt: string
  duration: number
  focus: number
  height: number
  id: string
  name: string
  notes: string
  original: string
  poster: number
  refs: string[]
  source: string
  state: string
  subtitle: boolean
  tags: string
  taken: string
  uploader: string
  version: number
  video: boolean
  width: number
}

export interface Block {
  id: string
  layout: string
  media: string[]
  type: string
}

export interface Collection {
  filters: Record<string, string[]>
  industries: Industry[]
  items: Public[]
  total: number
}

export interface Content {
  banner: string
  blocks: Block[]
  categories: string[]
  country: string
  cover: string
  date: string
  featured: boolean
  gallery: string[]
  industries: string[]
  languages: Record<string, Language>
  products: string[]
  quantity: string
  rank: number
  related: string[]
  slug: string
  type: string
}

export interface Entry {
  code: string
  draft: Content
  kind: string
  live: Content | null
  notes: string
  publishedAt: string | null
  status: Record<string, string>
  updatedAt: string
  verified: boolean
  version: number
}

export interface Industry {
  cover: string
  enabled: boolean
  icon: string
  id: string
  names: Record<string, string>
  rank: number
  version: number
}

export interface Language {
  blocks: Record<string, Text>
  description: string
  overrides: Record<string, string>
  seo: string
  summary: string
  title: string
}

export interface Preview {
  duration: number
  focus: number
  video: boolean
}

export interface Public {
  code: string
  data: Content
  kind: string
  media: Record<string, Preview>
  models: PublicProduct[]
  publishedAt: string
}

export interface Stats {
  pending: number
  published: number
  total: number
}

export interface Text {
  caption: string
  doc?: RichDocument
}
