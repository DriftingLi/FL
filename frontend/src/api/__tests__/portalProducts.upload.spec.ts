import type { AxiosAdapter, AxiosInstance } from 'axios'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { portalProductsApi } from '@/api/portalProducts'
import { unwrappedRequest } from '@/api/request'

vi.mock('element-plus', () => ({ ElMessage: { error: vi.fn() } }))
vi.mock('@/stores/auth', () => ({ useAuthStore: vi.fn() }))

const { defaults } = unwrappedRequest as unknown as AxiosInstance
const originalAdapter = defaults.adapter

afterEach(() => {
  defaults.adapter = originalAdapter
})

describe('官网产品文件上传', () => {
  function captureRequest() {
    const adapter = vi.fn<AxiosAdapter>(async config => ({
      data: { code: 200, data: {} },
      status: 200,
      statusText: 'OK',
      headers: {},
      config,
    }))
    defaults.adapter = adapter
    return adapter
  }

  it('以 multipart 发送 Excel 和 ZIP', async () => {
    const adapter = captureRequest()
    const excel = new File(['excel'], 'products.xlsx')
    const zip = new File(['zip'], 'covers.zip')

    await portalProductsApi.preview(excel, zip)

    const [request] = adapter.mock.calls[0]!
    expect(request.headers.get('Content-Type')).toBe('multipart/form-data')
    expect(request.data).toBeInstanceOf(FormData)
    expect(request.data.get('excel')).toBe(excel)
    expect(request.data.get('zip')).toBe(zip)
  })

  it('以 multipart 发送单个封面', async () => {
    const adapter = captureRequest()
    const image = new File(['image'], 'cover.png')

    await portalProductsApi.upload(image)

    const [request] = adapter.mock.calls[0]!
    expect(request.headers.get('Content-Type')).toBe('multipart/form-data')
    expect(request.data).toBeInstanceOf(FormData)
    expect(request.data.get('file')).toBe(image)
  })
})
