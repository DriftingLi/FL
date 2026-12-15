import { unwrappedRequest } from './request'
import type { AdminList, Fields, ImageUpload, Preview, Product } from './generated/portalproduct'

export type { Category, Fields, Preview, Product, TranslationStatus } from './generated/portalproduct'

type Change = Pick<Product, 'code' | 'version'>

export const portalProductsApi = {
  list: () => unwrappedRequest.get<AdminList>('/admin/portal-products'),
  save: (data: Change & { draft: Fields }) => unwrappedRequest.post<Product>('/admin/portal-products', data),
  publication: (products: Change[], publish: boolean) =>
    unwrappedRequest.put('/admin/portal-products/publication', { products, publish }),
  upload(file: File) {
    const body = new FormData()
    body.set('file', file)
    return unwrappedRequest.post<ImageUpload>('/admin/portal-products/images', body, {
      headers: { 'Content-Type': 'multipart/form-data' },
    })
  },
  image: (id: string) =>
    unwrappedRequest.get(`/admin/portal-products/images/${encodeURIComponent(id)}`, { responseType: 'blob' }),
  template: () => unwrappedRequest.get('/admin/portal-products/import/template', { responseType: 'blob' }),
  preview(excel: File, zip: File) {
    const body = new FormData()
    body.set('excel', excel)
    body.set('zip', zip)
    return unwrappedRequest.post<Preview>('/admin/portal-products/import/preview', body, {
      headers: { 'Content-Type': 'multipart/form-data' },
      timeout: 180000,
    })
  },
  confirm: (token: string, autoTranslate: boolean) =>
    unwrappedRequest.post<string[]>('/admin/portal-products/import/confirm', { token, auto_translate: autoTranslate }),
  queueTranslation: (code: string) =>
    unwrappedRequest.post(`/admin/portal-products/${encodeURIComponent(code)}/translation`),
  remove: (code: string, version: number) =>
    unwrappedRequest.delete(`/admin/portal-products/${encodeURIComponent(code)}`, { params: { version } }),
}