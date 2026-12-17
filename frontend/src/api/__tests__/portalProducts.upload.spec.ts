import type { AxiosAdapter, AxiosInstance } from 'axios'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ElMessage } from 'element-plus'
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

    const controller = new AbortController()
    const progress = vi.fn()
    await portalProductsApi.preview(excel, zip, controller.signal, progress)

    const [request] = adapter.mock.calls[0]!
    expect(request.headers.get('Content-Type')).toBe('multipart/form-data')
    expect(request.data).toBeInstanceOf(FormData)
    expect(request.data.get('excel')).toBe(excel)
    expect(request.data.get('zip')).toBe(zip)
    expect(request.timeout).toBe(960000)
    expect(request.signal).toBe(controller.signal)
    request.onUploadProgress?.({ loaded: 3, total: 4, bytes: 3, lengthComputable: true })
    expect(progress).toHaveBeenCalledWith(75)
  })

  it('以 multipart 发送单个封面', async () => {
    const adapter = captureRequest()
    const image = new File(['image'], 'cover.png')

    const controller = new AbortController()
    await portalProductsApi.upload(image, controller.signal)

    const [request] = adapter.mock.calls[0]!
    expect(request.headers.get('Content-Type')).toBe('multipart/form-data')
    expect(request.data).toBeInstanceOf(FormData)
    expect(request.data.get('file')).toBe(image)
    expect(request.timeout).toBe(360000)
    expect(request.signal).toBe(controller.signal)
  })

  it('取消预检不会提示网络连接失败', async () => {
    const controller = new AbortController()
    vi.mocked(ElMessage.error).mockClear()
    defaults.adapter = async config => {
      controller.abort()
      throw Object.assign(new Error('canceled'), { code: 'ERR_CANCELED', config })
    }
    await expect(portalProductsApi.preview(new File([], 'a.xlsx'), new File([], 'a.zip'), controller.signal))
      .rejects.toMatchObject({ code: 'ERR_CANCELED' })
    expect(ElMessage.error).not.toHaveBeenCalled()
  })

  it.each([true, false])('随确认导入发送自动翻译选择 %s', async autoTranslate => {
    const adapter = captureRequest()

    await portalProductsApi.confirm('preview-token', autoTranslate)

    const [request] = adapter.mock.calls[0]!
    expect(request.url).toBe('/admin/portal-products/import/confirm')
    expect(JSON.parse(request.data)).toEqual({ token: 'preview-token', auto_translate: autoTranslate })
  })

  it('删除产品带版本号查询参数并编码编号', async () => {
    const adapter = captureRequest()

    await portalProductsApi.remove('prd 001', 7)

    const [request] = adapter.mock.calls[0]!
    expect(request.method).toBe('delete')
    expect(request.url).toBe('/admin/portal-products/prd%20001')
    expect(request.params).toEqual({ version: 7 })
  })
})
