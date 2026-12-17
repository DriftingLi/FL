import { portalProductsApi } from '@/api/portalProducts'

interface CacheEntry {
  url: string
  refs: number
  lastUsed: number
}

const MAX_IDLE_KEEP = 160
const cache = new Map<string, CacheEntry>()
const pending = new Map<string, Promise<CacheEntry>>()

function trimIdle() {
  if (cache.size <= MAX_IDLE_KEEP) return
  const idle = [...cache.entries()]
    .filter(([, entry]) => entry.refs === 0)
    .sort((left, right) => left[1].lastUsed - right[1].lastUsed)
  for (let index = 0; index < idle.length && cache.size > MAX_IDLE_KEEP; index++) {
    const [id, entry] = idle[index]!
    cache.delete(id)
    URL.revokeObjectURL(entry.url)
  }
}

export interface PortalImageLease {
  url: string
  release: () => void
}

/** 同一图片在列表、预览与对比两侧只下载一次；引用计数归零后才允许淘汰并 revoke。 */
export async function acquirePortalImage(id: string): Promise<PortalImageLease> {
  let entry = cache.get(id)
  if (!entry) {
    let request = pending.get(id)
    if (!request) {
      request = portalProductsApi.image(id)
        .then((blob) => URL.createObjectURL(blob))
        .then((url) => {
          const created: CacheEntry = { url, refs: 0, lastUsed: Date.now() }
          cache.set(id, created)
          pending.delete(id)
          return created
        })
        .catch((error) => {
          pending.delete(id)
          throw error
        })
      pending.set(id, request)
    }
    entry = await request
  }
  entry.refs += 1
  entry.lastUsed = Date.now()
  let released = false
  const held = entry
  return {
    url: held.url,
    release() {
      if (released) return
      released = true
      held.refs = Math.max(0, held.refs - 1)
      held.lastUsed = Date.now()
      trimIdle()
    },
  }
}

/** 仅测试用：清理共享缓存，避免用例间互相污染。 */
export function clearPortalImageCache() {
  for (const entry of cache.values()) URL.revokeObjectURL(entry.url)
  cache.clear()
  pending.clear()
}
