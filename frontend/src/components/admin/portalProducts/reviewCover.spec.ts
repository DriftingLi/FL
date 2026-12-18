import { mount } from '@vue/test-utils'
import { expect, it, vi } from 'vitest'
import PortalProductCover from './PortalProductCover.vue'
import { acquirePortalImage } from './imageCache'

vi.mock('./imageCache', () => ({ acquirePortalImage: vi.fn() }))

it('only visible review covers request a lease', async () => {
  const callbacks: IntersectionObserverCallback[] = []
  vi.stubGlobal('IntersectionObserver', class {
    constructor(cb: IntersectionObserverCallback) { callbacks.push(cb) }
    observe() {}
    disconnect() {}
  })
  const release = vi.fn()
  vi.mocked(acquirePortalImage).mockResolvedValue({ url: 'data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=', release })
  const group = mount({
    components: { PortalProductCover },
    template: '<PortalProductCover v-for="i in 97" :key="i" :cover="String(i)" lazy full />',
  })
  try {
    expect(acquirePortalImage).not.toHaveBeenCalled()
    callbacks[0]!([{ isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver)
    await group.vm.$nextTick()
    await group.vm.$nextTick()
    expect(acquirePortalImage).toHaveBeenCalledTimes(1)
    expect(acquirePortalImage).toHaveBeenCalledWith('1')
  } finally {
    group.unmount()
    vi.unstubAllGlobals()
  }
  expect(release).toHaveBeenCalledOnce()
})
