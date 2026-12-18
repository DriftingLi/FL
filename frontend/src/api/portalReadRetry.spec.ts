import { expect, it, vi } from 'vitest'
import { portalProductsApi } from './portalProducts'
import { unwrappedRequest } from './request'

vi.mock('./request', () => ({ unwrappedRequest: { get: vi.fn() } }))

it('waits Retry-After and retries review queue with the same filter once', async () => {
  vi.useFakeTimers()
  try {
    const get = vi.mocked(unwrappedRequest.get)
    get.mockRejectedValueOnce({ response: { status: 429, headers: { 'retry-after': '2' } } }).mockResolvedValueOnce({ total: 97 })
    const params = { translation: 'issues', page: 1, page_size: 100 }
    const result = portalProductsApi.list(params)
    await vi.advanceTimersByTimeAsync(1999)
    expect(get).toHaveBeenCalledOnce()
    await vi.advanceTimersByTimeAsync(1)
    expect(await result).toEqual({ total: 97 })
    expect(get).toHaveBeenLastCalledWith('/admin/portal-products', { params })
  } finally {
    vi.useRealTimers()
  }
})
