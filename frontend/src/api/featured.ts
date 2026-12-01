import axios from 'axios'
import { unwrappedRequest } from './request'
import { getValidAccessToken } from './client'
// 票 6（ADR-0060 决策 6）：管理端列表在出口处归一为中立容器 Page<T>
import { toPage, type Page } from './page'
import type {
  FeaturedContentAdminDetailDTO,
  FeaturedContentAdminListDTO,
  FeaturedContentAdminPageResult,
  FeaturedContentDetailDTO,
  FeaturedContentDTO,
  FeaturedContentPageResult,
  FeaturedDeleteResult,
  FeaturedDocxUploadResult,
  FeaturedReconvertResult
} from './generated/featured'

// 响应类型**不再手写**：唯一事实源是后端注解 → backend/docs/swagger.json →
// `cd backend && go run ./cmd/gen-apitypes`（ADR-0048 决策 1/3，issue #965 片七）。
// 入参（query / body）类型不生成、仍手写（ADR-0048 决策 3）。
//
// 差异处置（详见片七字段级差异清单）：旧的 `FeaturedContent` 是**列表项与详情混用**的一份
// 全可选 interface（凭空多出 content 字段、可选性全面放宽），与注解产物不一一对应，
// 归类②「手写类型过时」→ 删旧名，列表用 FeaturedContentDTO、详情用 FeaturedContentAdminDetailDTO。
// #1748 起管理端列表单独一份行类型（多一列 scheduled_at）：公开 DTO 一行未动。
export type { FeaturedContentDTO, FeaturedContentAdminListDTO, FeaturedContentAdminDetailDTO, FeaturedContentAdminPageResult, FeaturedContentPageResult, FeaturedDeleteResult, FeaturedDocxUploadResult, FeaturedReconvertResult }

export const FEATURED_ENGLISH_CATEGORY = 'english'
export const FEATURED_LANGUAGE_CHINESE = 'zh'
export const FEATURED_LANGUAGE_ENGLISH = 'en'
export const FEATURED_LANGUAGE_RUSSIAN = 'ru'

/** 内容精选分类标签映射 */
export const featuredCategoryLabels: Record<string, string> = {
  company: '公司动态',
  industry: '行业新闻',
  product: '产品资讯',
  news: '政策法规',
  exam: '考情',
  notice: '公告',
  [FEATURED_ENGLISH_CATEGORY]: '英文内容'
}

/** 内容精选分类选项（管理端表单下拉用） */
export const featuredCategoryOptions = [
  { value: 'company', label: '公司动态' },
  { value: 'industry', label: '行业新闻' },
  { value: 'product', label: '产品资讯' },
  { value: 'news', label: '政策法规' },
  { value: 'exam', label: '考情' },
  { value: 'notice', label: '公告' }
]

export const featuredEnglishCategoryOptions = [
  { value: 'company', label: 'Company News' },
  { value: 'industry', label: 'Industry News' },
  { value: 'product', label: 'Product Updates' },
  { value: 'news', label: 'Policies & Regulations' }
]

export const featuredRussianCategoryOptions = [
  { value: 'company', label: 'Новости компании' },
  { value: 'industry', label: 'Новости отрасли' },
  { value: 'product', label: 'Обновления продуктов' },
  { value: 'news', label: 'Правила и нормативы' }
]

const featuredEnglishCategoryLabels: Record<string, string> = Object.fromEntries(
  featuredEnglishCategoryOptions.map((option) => [option.value, option.label])
)

const featuredRussianCategoryLabels: Record<string, string> = Object.fromEntries(
  featuredRussianCategoryOptions.map((option) => [option.value, option.label])
)

/** 获取分类标签 */
export function categoryLabel(category: string, language?: string): string {
  if (language === FEATURED_LANGUAGE_ENGLISH) {
    if (category === FEATURED_ENGLISH_CATEGORY) return 'Uncategorized'
    return featuredEnglishCategoryLabels[category] ?? category
  }
  if (language === FEATURED_LANGUAGE_RUSSIAN) {
    return featuredRussianCategoryLabels[category] ?? category
  }
  // 未知类别回落成**原值**，不再静默冒充「政策法规」（#2063）：字典会继续扩、后端也可能先行
  // 上线新类别，此时把不认识的值显示成别的一类等于静默错标——错标不报错，比原值更糟。
  return featuredCategoryLabels[category] ?? category
}

// ===== 公开详情：本仓 training 域的第二个消费者（ADR-0049 决策 4）=====
// 公开列表/计数端点的消费者仍是独立 Nuxt 门户仓（ADR-0001，portal/api/featured.ts）；
// 但**详情**自 ADR-0049 决策 4 起也被训练域消费——搜索结果的「内容精选」落点需要一个
// 自包含的详情页（不再把学员带出工作区），故这里保留一个公开详情读取。
export const featuredApi = {
  /** 内容精选详情（公开端点；默认计数阅读量，传 no_view=1 时不计数） */
  getDetail(id: number, params?: { no_view?: string }) {
    return unwrappedRequest.get<FeaturedContentDetailDTO>(`/featured-content/${id}`, { params })
  }
}

/** 管理端接口 */
export const adminFeaturedApi = {
  /**
   * 管理端列表（含草稿与定时中；后端行键 = `items`）。
   * `state`（#1748）：draft 草稿 / scheduled 定时中 / published 已发布；空 = 全部。
   * 旧的 `status`（0/1）已由后端移除 —— 它表达不了「定时中」，而三态是这次要看清的东西。
   * `docx_convert_status`（#2980）：pending 转换中 / ready 已就绪 / failed 转换失败；空 = 全部。
   *   markdown 文章不会命中任何一档（后端过滤同时要求 content_type=docx）。
   */
  async getList(params: { page?: number; page_size?: number; category?: string; state?: string; language?: string; docx_convert_status?: string } = {}): Promise<Page<FeaturedContentAdminListDTO>> {
    const res = await unwrappedRequest.get<FeaturedContentAdminPageResult>('/admin/featured-contents', { params })
    return toPage(res?.items, res?.total)
  },

  /** 管理端详情 */
  getDetail(id: number) {
    return unwrappedRequest.get<FeaturedContentAdminDetailDTO>(`/admin/featured-content/${id}`)
  },

  /** 创建内容精选（published_at：#1748 可选发布时间，RFC3339；缺省 = 立即发布，空串 = 用现在）
   *  content_type / docx_url（2026-11）：省略 = markdown；docx 文章必须带 docx_url */
  create(data: {
    title: string
    category: string
    language?: string
    summary?: string
    cover_image?: string
    content?: string
    content_type?: string
    docx_url?: string
    source?: string
    status?: number
    sort_order?: number
    published_at?: string
  }) {
    return unwrappedRequest.post<FeaturedContentAdminDetailDTO>('/admin/featured-content', data)
  },

  /** 更新内容精选（published_at 同上；未携带 = 不指定，排期会被清空） */
  update(id: number, data: {
    title?: string
    category?: string
    language?: string
    summary?: string
    cover_image?: string
    content?: string
    content_type?: string
    docx_url?: string
    source?: string
    status?: number
    sort_order?: number
    published_at?: string
  }) {
    return unwrappedRequest.put<FeaturedContentAdminDetailDTO>(`/admin/featured-content/${id}`, data)
  },

  /** 删除内容精选 */
  remove(id: number) {
    return unwrappedRequest.delete<FeaturedDeleteResult>(`/admin/featured-content/${id}`)
  },

  /**
   * 发布内容精选（#1748）：无 body = 立即发布；带 published_at 时按该时间落定
   * （未来时间 = 转为定时中）。
   */
  publish(id: number, data?: { published_at?: string }) {
    return unwrappedRequest.post<FeaturedContentAdminDetailDTO>(`/admin/featured-content/${id}/publish`, data)
  },

  /** 上传图片（Markdown 编辑器内嵌 + 封面）
   *  后端返回 Vditor 期望格式：{ msg, code: 0|1, data: { errFiles, succMap } }
   *  注意：code=0 表示成功（Vditor 约定），与全局拦截器（仅放行 200/201）冲突，
   *  因此此处改用原生 axios 绕过全局拦截器，调用方需通过 res.data.code 判断成败。
   *
   *  该响应**不是统一信封**（Vditor 协议），注解层只登记端点、不指认 data
   *  （域声明 NoData:true），故这里保留内联的非信封形状（ADR-0048 决策 6 口径）。
   */
  async uploadImage(file: File) {
    const fd = new FormData()
    fd.append('file', file)
    // 原生 axios 绕过全局拦截器（Vditor code=0 约定），无法依赖 401→自动刷新；
    // 发起前显式换取新鲜 access token（本地过期则静默刷新），避免登录 2h 后上传持续 401
    const headers: Record<string, string> = {}
    const token = await getValidAccessToken()
    if (token) headers.Authorization = `Bearer ${token}`
    const baseURL = import.meta.env.VITE_API_BASE_URL || '/api'
    const res = await axios.post(`${baseURL}/admin/featured-content/upload-image`, fd, { headers })
    // 直接返回后端原始 Vditor 格式数据
    return res.data as {
      msg: string
      code: number
      data: { errFiles: string[]; succMap: Record<string, string> }
    }
  },

  /**
   * 上传 docx 文档（2026-11 导入原始 Word）。
   *
   * 与 uploadImage 的差别：本端点回**统一信封**（{code,message,data}），走正常拦截器即可；
   * 只有 Vditor 那个端点因为第三方协议才要绕开。单文件上限 50MB（后端也校验一次）。
   */
  uploadDocx(file: File) {
    const fd = new FormData()
    fd.append('file', file)
    return unwrappedRequest.post<FeaturedDocxUploadResult>('/admin/featured-content/upload-docx', fd, {
      headers: { 'Content-Type': 'multipart/form-data' }
    })
  },

  /**
   * 按 id 重转 Word 正文（#2980）：单篇与批量是**同一个端点** —— 单篇就是只传一个 id。
   * 转换异步进行，回执里逐篇给出此刻的状态与失败原因（一篇失败不影响其余）。
   *
   * 去重后最多 200 个 id（后端上限）：再多就分批发。超限由拦截器统一提示，页面不必自己判。
   */
  reconvert(contentIds: number[]) {
    return unwrappedRequest.post<FeaturedReconvertResult>('/admin/featured-content/reconvert', {
      content_ids: contentIds
    })
  }
}
