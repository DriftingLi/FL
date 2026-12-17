import { unwrappedRequest } from './request'
import type { ProductStats, ProductWorkspace, AdminList, Fields, ImageUpload, Preview, Product, TranslationAudit } from './generated/portalproduct'

export type {
  AdminProduct,
  Category,
  Fields,
  Preview,
  Product,
  TranslationAuditRow,
  TranslationIssue,
  TranslationStatus
} from './generated/portalproduct'

type Change = Pick<Product, 'code' | 'version'>
export type TranslationRepair = Change & { fields: string[], replace: string[] }

/** 管理端列表的查询参数：分页 + 三条筛选轴（服务端执行）。 */
export interface PortalProductListQuery {
  page: number
  page_size: number
  keyword?: string
  category?: string
  translation?: string
  codes?: string
  queue?: number
  status?: string
}

export const portalProductsApi = {
  workspace: (code: string) => unwrappedRequest.get<ProductWorkspace>('/admin/portal-products/' + encodeURIComponent(code)),
  stats: () => unwrappedRequest.get<ProductStats>('/admin/portal-products/stats'),
  decide: (code: string, version: number, field: string, translate: boolean) =>
    unwrappedRequest.post('/admin/portal-products/' + encodeURIComponent(code) + '/translation/review', { version, field, translate }),
  list: (params: PortalProductListQuery) =>
    unwrappedRequest.get<AdminList>('/admin/portal-products', { params }),
  save: (data: Change & { draft: Fields }) => unwrappedRequest.post<Product>('/admin/portal-products', data),
  publication: (products: Change[], publish: boolean) =>
    unwrappedRequest.put('/admin/portal-products/publication', { products, publish }),
  upload(file: File, signal?: AbortSignal) {
    const body = new FormData()
    body.set('file', file)
    return unwrappedRequest.post<ImageUpload>('/admin/portal-products/images', body, {
      signal, timeout: 6 * 60_000,
      headers: { 'Content-Type': 'multipart/form-data' },
    })
  },
  image: (id: string) =>
    unwrappedRequest.get(`/admin/portal-products/images/${encodeURIComponent(id)}`, { responseType: 'blob' }),
  template: () => unwrappedRequest.get('/admin/portal-products/import/template', { responseType: 'blob' }),
  preview(excel: File, zip: File, signal?: AbortSignal, progress?: (percent: number) => void) {
    const body = new FormData()
    body.set('excel', excel)
    body.set('zip', zip)
    return unwrappedRequest.post<Preview>('/admin/portal-products/import/preview', body, {
      headers: { 'Content-Type': 'multipart/form-data' },
      signal, timeout: 16 * 60_000,
      onUploadProgress: ({ loaded, total }) => {
        if (total) progress?.(Math.floor(100 * loaded / total))
      },
    })
  },
  confirm: (token: string, autoTranslate: boolean) =>
    unwrappedRequest.post<string[]>('/admin/portal-products/import/confirm', { token, auto_translate: autoTranslate }),
  queueTranslation: (code: string) =>
    unwrappedRequest.post(`/admin/portal-products/${encodeURIComponent(code)}/translation`),
  translationAudit: (codes?: string[]) =>
    unwrappedRequest.get<TranslationAudit>('/admin/portal-products/translation-audit', {
      params: codes?.length ? { codes: codes.join(',') } : undefined,
    }),
  repairTranslations: (products: TranslationRepair[]) =>
    unwrappedRequest.post('/admin/portal-products/translation-repairs', { products }),
  remove: (code: string, version: number) =>
    unwrappedRequest.delete(`/admin/portal-products/${encodeURIComponent(code)}`, { params: { version } }),
}
