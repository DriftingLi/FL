// 生成文件，勿手改（ADR-0019 契约 codegen 专项 / ADR-0048 按域解冻；spec #940 片五③、#952 片一）。
// 域：内容精选管理端（/api/admin/featured-content*：列表 / 详情 / 增删改 / 发布 / 图片上传 / docx 导入 / 按 id 重转）
// 唯一事实源：后端注解 → backend/docs/swagger.json（CI 有新鲜度锁：backend-lint 的 swagger 步骤）。
// 再生成：cd backend && go run ./cmd/gen-apitypes
// 同步契约：backend/internal/apitypes/codegen_test.go 把本文件与注解渲染结果全等比对。
//
// 覆盖端点：
//   GET  /featured-contents
//   GET  /featured-content/{id}
//   GET  /admin/featured-contents
//   GET  /admin/featured-content/{id}
//   POST /admin/featured-content
//   PUT  /admin/featured-content/{id}
//   DELETE /admin/featured-content/{id}
//   POST /admin/featured-content/{id}/publish
//   POST /admin/featured-content/upload-image
//   POST /admin/featured-content/upload-docx
//   POST /admin/featured-content/reconvert
//
// 覆盖的 Go 类型：DocxBlocks / FeaturedContentAdminDetailDTO / FeaturedContentAdminListDTO / FeaturedContentAdminPageResult / FeaturedContentDTO / FeaturedContentDetailDTO / FeaturedContentPageResult / FeaturedDeleteResult / FeaturedDocxUploadResult / FeaturedNavDTO / FeaturedReconvertItemDTO / FeaturedReconvertResult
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

export interface DocxBlocks {
  blocks: Record<string, unknown>[]
  version: number
}

export interface FeaturedContentAdminDetailDTO {
  category: string
  category_label: string
  content: string
  content_id: number
  content_type: string
  cover_image: string
  created_at: string
  docx_blocks: DocxBlocks | null
  docx_convert_attempted_at: string | null
  docx_convert_error: string
  docx_convert_status: string
  docx_url: string
  language: string
  published_at: string | null
  scheduled_at: string | null
  sort_order: number
  source: string
  status: number
  summary: string
  title: string
  updated_at: string
  view_count: number
}

export interface FeaturedContentAdminListDTO {
  category: string
  category_label: string
  content_id: number
  content_type: string
  cover_image: string
  created_at: string
  docx_convert_attempted_at: string | null
  docx_convert_error: string
  docx_convert_status: string
  language: string
  published_at: string | null
  scheduled_at: string | null
  sort_order: number
  source: string
  status: number
  summary: string
  title: string
  updated_at: string
  view_count: number
}

export interface FeaturedContentAdminPageResult {
  items: FeaturedContentAdminListDTO[]
  page: number
  pages: number
  total: number
}

export interface FeaturedContentDTO {
  category: string
  category_label: string
  content_id: number
  cover_image: string
  created_at: string
  language: string
  published_at: string | null
  sort_order: number
  source: string
  status: number
  summary: string
  title: string
  updated_at: string
  view_count: number
}

export interface FeaturedContentDetailDTO {
  category: string
  category_label: string
  content: string
  content_id: number
  content_type: string
  cover_image: string
  created_at: string
  docx_blocks: DocxBlocks | null
  docx_convert_status: string
  docx_url: string
  language: string
  next: FeaturedNavDTO
  prev: FeaturedNavDTO
  published_at: string | null
  related: FeaturedContentDTO[]
  sort_order: number
  source: string
  status: number
  summary: string
  title: string
  updated_at: string
  view_count: number
}

export interface FeaturedContentPageResult {
  items: FeaturedContentDTO[]
  page: number
  pages: number
  total: number
}

export interface FeaturedDeleteResult {
  content_id: number
}

export interface FeaturedDocxUploadResult {
  docx_convert_error: string
  docx_convert_status: string
  docx_url: string
  file_name: string
  file_size: number
}

export interface FeaturedNavDTO {
  category: string
  category_label: string
  content_id: number
  language: string
  published_at: string
  title: string
}

export interface FeaturedReconvertItemDTO {
  content_id: number
  docx_convert_error: string
  docx_convert_status: string
}

export interface FeaturedReconvertResult {
  results: FeaturedReconvertItemDTO[]
}
