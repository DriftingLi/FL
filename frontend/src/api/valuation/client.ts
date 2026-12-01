// 估值模块 HTTP 客户端（统一信封 ADR-0005，异步处理受理时返回 202）
// 拦截器解包信封：成功直接返回业务负载 data（Promise<T>），业务失败抛错并统一 toast。
import { createHttpClient, createDefaultUnauthorizedPolicy } from '@/api/client'
import { clearLocalAuth } from '@/utils/storage'

// 维修培训 VITE_API_BASE_URL 默认为 /api（vite proxy 代理到 8080）；
// valuation 路由统一挂在 /api/valuation/* 下，故 baseURL 解析为 <base>/api/valuation
const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL || '/api').replace(/\/api$/, '') + '/api/valuation'

const client = createHttpClient({
  baseURL: API_BASE_URL,
  successCodes: [200, 202],
  // 统一 401 策略（client.ts 单点）：清登录态后跳主登录页
  onUnauthorized: createDefaultUnauthorizedPolicy({
    clearAuth: () => {
      // 延迟引入 auth store，避免循环依赖；store 不可用时兜底清 storage
      import('@/stores/auth')
        .then(({ useAuthStore }) => {
          try {
            useAuthStore().clearAuthData()
          } catch {
            clearLocalAuth()
          }
        })
        .catch(() => {
          clearLocalAuth()
        })
    },
    resolveLoginPath: () => '/login'
  })
})

export default client
