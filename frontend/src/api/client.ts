// 共享 HTTP 客户端工厂：Bearer 附加、{code,message,data} 解包、401 策略、错误提示单点实现。
// 三个模块（主体系 / 估值 / AI 助手）各自以 createHttpClient 创建实例，只注入差异：
// baseURL、成功码集合与 401 策略。token 读写统一走 utils/storage.ts（单点 key）。
//
// 证件作用域（ADR-0047 §4）：事实源在服务端（端点声明作用域，缺省读用户当前证件），
// 客户端**不再**维护「哪些端点要注入 credential_id」的豁免表。
// 信封解包（ADR-0005）：拦截器成功（code ∈ 成功码集合）直接返回业务负载 data（Promise<T>），
// 业务失败抛错并统一 toast。responseType 为 blob/arraybuffer 时直接放行二进制数据。
import axios from 'axios'
import type { AxiosError, AxiosRequestConfig, AxiosInstance } from 'axios'
import { ElMessage } from 'element-plus'
import { getToken, setToken } from '@/utils/storage'
import type { RefreshResultDTO } from './generated/auth'

/**
 * 错误的语义分类，供上层决定「能否重试」「渲染哪种错误态」。
 *
 * 只作为字段挂在 reject 出去的 Error 上，**不改变现有 toast 逻辑与 reject 的值本身**，
 * 因此对所有既有调用方完全向后兼容。
 */
export type ApiErrorKind =
  | 'network'
  | 'timeout'
  | 'server'
  | 'auth'
  | 'forbidden'
  | 'notfound'
  | 'business'

function classifyError(err: AxiosError): ApiErrorKind {
  if (
    err.code === 'ECONNABORTED' ||
    /timeout\s+of\s+\d+\s+ms\s+exceeded/i.test(err.message || '')
  ) {
    return 'timeout'
  }
  const status = err.response?.status
  if (status === 401) return 'auth'
  if (status === 403) return 'forbidden'
  if (status === 404) return 'notfound'
  if (status && status >= 500) return 'server'
  if (status && status >= 400) return 'business'
  return 'network'
}

function attachKind(err: unknown): ApiErrorKind {
  const e = err as AxiosError & { kind?: ApiErrorKind }
  const kind = classifyError(e)
  e.kind = kind
  return kind
}

// ===== 双令牌静默刷新（ADR-0016 / ADR-0067）：模块级共享的单飞行，三端实例并发去重 =====
// 401 时用 refresh 换新 access + 新 refresh，再重试原请求；
// 刷新失败才走各实例的 onUnauthorized（清登录态 + 跳登录）。
//
// ADR-0067（票 #1363）：浏览器侧的 refresh **只经 httpOnly Cookie 走**——
// 本文件既不读也不写 JS 可达的 refresh（结构锁见 `api/__tests__/refreshCookieChannel.spec.ts`）。
// 服务端读取顺序是 Cookie → 请求体，请求体通道留给移动端与非浏览器客户端。
let refreshPromise: Promise<boolean> | null = null

// 刷新专用裸 client（不走本工厂拦截器，避免 401 递归）；路径固定为全局 /api/auth/refresh。
// withCredentials：refresh cookie 的 Path 收在认证族前缀 /api/auth（ADR-0067 决策 2 的落点），
// 不带凭证就发不出去 —— 这是浏览器侧的唯一通道。
const refreshHttp = axios.create({ baseURL: '/api', timeout: 30000, withCredentials: true })

/**
 * 续期请求的「族线索」头：把 storage 里那支 access 原样发出去，**过期也发**。
 *
 * 它在这里**不参与认证**（服务端只从载荷里读 role、不验签，见 security.accessRoleOf），
 * 作用只有一个：回答「本次续期属于哪一族」。两族 refresh cookie 可以在同一父域上并存
 * （招聘者子域收得到父域的学员那枚），服务端若按 Cookie 名序选族，招聘者页的静默续期就会
 * 轮换掉学员那一族 ⇒ 登录态被静默换成另一个身份（#1376 跨端评审 · 移动端 ADR-0030 ②）。
 * access cookie 不能当这条线索：它的 Max-Age 是 2 小时，而续期恰恰发生在它已死之后。
 */
function familyClueHeaders(): Record<string, string> {
  const token = getToken()
  return token ? { Authorization: `Bearer ${token}` } : {}
}

const studentAuthSubmissions = new Set([
  '/auth/login', '/auth/email/login', '/auth/phone/login', '/auth/email/register', '/auth/phone/register'
])

function isRefreshEndpoint(url: string): boolean {
  return url.includes('/auth/refresh')
}

/**
 * 本地是否有登录态（可作为「值不值得发一次刷新」的判据）。
 * 注意事实源仍是 access：ADR-0067 决策 3 明确本轮不动 access 的存放面。
 */
function hasLocalSession(): boolean {
  return !!getToken()
}

/** 静默刷新（单飞行）：并发 401 只发一次刷新请求，成功后更新 access（refresh 在 Cookie 里，前端拿不到也不必拿） */
function tryRefreshTokens(): Promise<boolean> {
  if (!refreshPromise) {
    refreshPromise = refreshHttp
      // 请求体不带 refresh_token：Cookie 在场时服务端以 Cookie 为准（票 #1363 判据 1），
      // 空对象只是保持 Content-Type: application/json 与既有线上形状兼容。
      // 头里带族线索（见 familyClueHeaders）：Cookie 通道读哪一族由它决定，无线索时服务端
      // 一枚 Cookie 都不看（不回退名序），续期就会退化成 401。
      // 响应形状来自生成面 RefreshResultDTO（后端注解是唯一事实源）：raw axios 拿不到
      // unwrappedRequest 的解包，故这里显式声明信封（ADR-0009 的统一 {code,message,data}）。
      .post<{ data: RefreshResultDTO }>('/auth/refresh', {}, { headers: familyClueHeaders() })
      .then(res => {
        const data = res.data?.data
        if (data?.token) {
          setToken(data.token)
          return true
        }
        return false
      })
      .catch(() => false)
      .finally(() => {
        refreshPromise = null
      })
  }
  return refreshPromise
}

/** 解析 JWT 载荷并判断 access 是否已过期（解析失败视为过期，走刷新） */
function isAccessTokenExpired(token: string): boolean {
  try {
    const payload = token.split('.')[1]
    const json = JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/')))
    return typeof json.exp !== 'number' || json.exp * 1000 <= Date.now()
  } catch {
    return true
  }
}

/**
 * 获取当前有效的 access token：
 *  本地未过期 → 直接返回；已过期/缺失且存在 refresh → 静默刷新后返回新 token；
 *  刷新失败或未登录 → null。
 * 供绕过 client 拦截器的裸请求（featured 上传 / AI 助手 fetch 等）在发起前
 * 换取新鲜 token，避免 401 后因不经过拦截器而无法自动续期。
 */
export async function getValidAccessToken(): Promise<string | null> {
  const token = getToken()
  if (token && !isAccessTokenExpired(token)) {
    return token
  }
  const refreshed = await tryRefreshTokens()
  return refreshed ? getToken() : null
}

/** 后端通用 JSON 响应格式（code = HTTP 状态码，统一信封，见 ADR-0005） */
export interface ApiResponse<T = any> {
  code: number
  message: string
  data: T
}

/** Raw blob 响应：同时携带响应头，供需要读取 Content-Disposition 等响应头做文件名解析的下载场景（导出文件名单点，#230）。 */
export interface RawBlobResponse<T = Blob> {
  data: T
  headers: Record<string, string | string[] | undefined>
}

/** 解包客户端类型：拦截器成功直接返回业务负载 T；responseType 为 blob/arraybuffer 时返回二进制数据 */
type UnwrappedRequest = {
  get<T = any>(url: string, config: AxiosRequestConfig & { responseType: 'blob'; raw: true }): Promise<RawBlobResponse<T>>
  get<T = any>(url: string, config: AxiosRequestConfig & { responseType: 'blob' }): Promise<Blob>
  get<T = any>(url: string, config: AxiosRequestConfig & { responseType: 'arraybuffer' }): Promise<ArrayBuffer>
  get<T = any>(url: string, config?: AxiosRequestConfig): Promise<T>
  post<T = any>(url: string, data: any, config: AxiosRequestConfig & { responseType: 'blob' }): Promise<Blob>
  post<T = any>(url: string, data?: any, config?: AxiosRequestConfig): Promise<T>
  put<T = any>(url: string, data?: any, config?: AxiosRequestConfig): Promise<T>
  delete<T = any>(url: string, config: AxiosRequestConfig & { responseType: 'blob' }): Promise<Blob>
  delete<T = any>(url: string, config?: AxiosRequestConfig): Promise<T>
  patch<T = any>(url: string, data?: any, config?: AxiosRequestConfig): Promise<T>
  request<T = any>(config: AxiosRequestConfig): Promise<T>
  defaults: typeof axios.defaults
  interceptors: AxiosInstance['interceptors']
}

export interface HttpClientOptions {
  /** 请求前缀：'/api' / '/api/valuation' / '/api/ai-assistant' */
  baseURL: string
  /** 携带父域名 Cookie（子域名共享登录）；默认 false */
  withCredentials?: boolean
  /** 成功判定集合（默认 [200, 201]） */
  successCodes?: number[]
  /** 401 处理策略：由各模块提供（清登录态 + 按模块决定跳转）；可用 createDefaultUnauthorizedPolicy 收敛 */
  onUnauthorized: () => void
}

/** X-Silent 请求头：静默模式不弹错误提示（如轮询类请求） */
function isSilent(config: AxiosRequestConfig | undefined): unknown {
  return config?.headers?.['X-Silent'] || config?.headers?.['x-silent']
}

export interface UnauthorizedPolicyOptions {
  /** 清理登录态（auth store 不可用时需自带 storage 兜底） */
  clearAuth: () => void
  /** 是否跳转登录页；false = 仅清态不跳转（如 AI 助手未登录临时会话） */
  redirect?: boolean
  /** 登录页路径解析；默认恒为主登录页 /login */
  resolveLoginPath?: (currentPath: string) => string
}

/** 统一 401 策略：清登录态 + 仅需登录的页面跳登录页（单点实现，各实例只注入差异） */
export function createDefaultUnauthorizedPolicy(opts: UnauthorizedPolicyOptions): () => void {
  return () => {
    opts.clearAuth()
    if (opts.redirect === false) return
    // 延迟引入 router，避免与路由模块循环依赖
    import('@/router')
      .then(({ default: router }) => {
        if (router.currentRoute.value.matched.some(r => r.meta?.requiresAuth === true)) {
          router.push(opts.resolveLoginPath?.(router.currentRoute.value.path) ?? '/login')
        }
      })
      .catch(() => {
        // router 加载失败时不强制跳转，避免在公开页面误跳登录页
      })
  }
}

/** 创建共享客户端实例（Bearer 附加 / 解包 / 401 分发单点实现） */
export function createHttpClient<O extends HttpClientOptions>(opts: O): UnwrappedRequest {
  const successCodes = opts.successCodes ?? [200, 201]

  const client = axios.create({
    baseURL: opts.baseURL,
    timeout: 30000,
    ...(opts.withCredentials ? { withCredentials: true } : {}),
    headers: {
      'Content-Type': 'application/json; charset=utf-8'
    }
  })

  client.interceptors.request.use(
    config => {
      const token = getToken()
      if (token) {
        config.headers.Authorization = `Bearer ${token}`
      }
      return config
    },
    err => Promise.reject(err)
  )

  client.interceptors.response.use(
    response => {
      // 二进制响应：默认直接放行 Blob/ArrayBuffer 本身；请求标记 raw 时返回含响应头的完整对象
      //（供读取 Content-Disposition 等响应头的下载场景解析文件名，#230）。
      if (response.config.responseType === 'blob' || response.config.responseType === 'arraybuffer') {
        if ((response.config as AxiosRequestConfig & { raw?: boolean }).raw) {
          return {
            data: response.data,
            headers: response.headers
          }
        }
        return response.data
      }

      const body = response.data
      if (body && typeof body === 'object' && 'code' in body) {
        if (successCodes.includes(body.code)) {
          // 解包模式：成功（code ∈ 成功码集合）直接返回业务负载 data，调用方拿 Promise<T>
          return body.data
        }
        const msg = body.message || '请求失败'
        if (!isSilent(response.config)) {
          ElMessage.error(msg)
        }
        return Promise.reject(new Error(msg))
      }
      return body
    },
    async err => {
      const kind = attachKind(err)
      if (err.code === 'ERR_CANCELED' && err.config?.signal?.aborted) return Promise.reject(err)
      if (err.response) {
        const status = err.response.status
        const data = err.response.data
        if (status === 401) {
          const url = err.config?.url || ''
          if (err.config?.method === 'post' && studentAuthSubmissions.has(url)) {
            if (!isSilent(err.config)) ElMessage.error(data?.message || '学员身份验证失败')
            return Promise.reject(err)
          }
          const cfg = err.config as AxiosRequestConfig & { _retry?: boolean }
          // 双令牌（ADR-0016 + ADR-0067）：非刷新端点、未重试过、本地有登录态 → 静默刷新后重试原请求。
          // 判据从「本地有没有 refresh」换成「本地有没有会话」：refresh 已在 httpOnly Cookie 里，
          // JS 读不到、也不该读（票 #1363 判据 3）。
          if (!isRefreshEndpoint(url) && !cfg._retry && hasLocalSession()) {
            const refreshed = await tryRefreshTokens()
            if (refreshed) {
              cfg._retry = true
              // 重走本 client：请求拦截器重新读取已更新的 access token，再走解包
              return client.request(cfg)
            }
          }
          opts.onUnauthorized()
          if (!isSilent(err.config)) {
            ElMessage.error('登录已过期，请重新登录')
          }
          return Promise.reject(err)
        }
        if (!isSilent(err.config)) {
          switch (status) {
            case 403:
              ElMessage.error(data?.message || '没有权限访问')
              break
            case 404:
              // 票 5 配套（#1168）：后端哨兵文案优先（「主题不存在」这类明确事实），硬编码只兜底缺失
              ElMessage.error(data?.message || '请求的资源不存在')
              break
            case 500:
              ElMessage.error(data?.message || '服务器错误，请稍后重试')
              break
            default: {
              const msg = data?.message || `请求失败 (${status})`
              ElMessage.error(msg)
            }
          }
        }
      } else if (kind === 'timeout') {
        if (!isSilent(err.config)) {
          ElMessage.error('请求超时，请检查网络或稍后重试')
        }
      } else if (!isSilent(err.config)) {
        ElMessage.error('网络连接失败，请检查后端服务是否启动')
      }
      return Promise.reject(err)
    }
  )

  return client as unknown as UnwrappedRequest
}
