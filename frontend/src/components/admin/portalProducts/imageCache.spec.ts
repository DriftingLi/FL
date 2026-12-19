import { afterEach, expect, it, vi } from 'vitest'
import { portalProductsApi } from '@/api/portalProducts'
import { acquirePortalImage } from './imageCache'

vi.mock('@/api/portalProducts', () => ({ portalProductsApi: { image: vi.fn() } }))
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('paces distinct images, shares pending downloads and backs off the queue on 429', async () => {
  vi.useFakeTimers()
  vi.stubGlobal('URL', { createObjectURL: () => 'blob:test' })
  const starts: number[] = []
  let active = 0
  let peak = 0
  vi.mocked(portalProductsApi.image).mockImplementation(async () => {
    starts.push(Date.now())
    if (starts.length === 1) throw { response: { status: 429, headers: { 'retry-after': '2' } } }
    peak = Math.max(++active, peak)
    await new Promise(resolve => setTimeout(resolve, 500))
    active--
    return new Blob()
  })
  const leases = Promise.all(['a', 'a', 'b', 'c', 'd', 'e', 'f'].map(acquirePortalImage))
  await vi.advanceTimersByTimeAsync(1999)
  expect(starts).toHaveLength(1)
  await vi.runAllTimersAsync()
  for (const lease of await leases) lease.release()
  expect(starts).toHaveLength(7)
  expect(peak).toBe(4)
  starts.slice(1).forEach((time, i) => expect(time - starts[i]!).toBeGreaterThanOrEqual(90))
})
