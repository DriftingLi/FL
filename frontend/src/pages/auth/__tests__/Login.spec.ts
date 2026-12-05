// 登录页渲染回归测试：主登录按钮初始为「登 录」而非「登录中...」。
// 锁定 useAuthFlow 的 loading 解包契约（曾因返回普通对象导致嵌套 ref 不解包、按钮永久 loading）。
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { epLite } from '@/test/element-lite'
import { createPinia } from 'pinia'

const navigation = vi.hoisted(() => ({
  push: vi.fn(),
  query: {} as Record<string, string>,
  subdomain: 'training'
}))

vi.mock('@/api/auth', () => ({
  authApi: {
    login: vi.fn(), emailLogin: vi.fn(), phoneLogin: vi.fn(),
    tutorLogin: vi.fn(), adminLogin: vi.fn(), getUserInfo: vi.fn(),
    getCaptcha: vi.fn(), sendPhoneCode: vi.fn(), sendEmailCode: vi.fn(),
    logout: vi.fn(), updateProfile: vi.fn(), uploadAvatar: vi.fn()
  }
}))
vi.mock('@/stores/auth', () => ({
  useAuthStore: () => ({ userInfo: { role: 'hrwai_user' }, isLoggedIn: false, setAuthData: vi.fn(), clearAuthData: vi.fn(), refreshUserInfo: vi.fn() })
}))
vi.mock('vue-router', () => ({
  useRouter: () => ({ push: navigation.push }),
  useRoute: () => ({ query: navigation.query }),
  RouterLink: { template: '<a><slot /></a>' }
}))
vi.mock('@/utils/subdomain', () => ({
  getSubdomain: () => navigation.subdomain,
  getRoleForSubdomain: () => 'hrwai_user',
  getDefaultWorkspaceBySubdomain: () => '/training',
  getTargetSubdomainForPath: vi.fn()
}))

import { authApi } from '@/api/auth'
import Login from '../Login.vue'

describe('Login 按钮初始状态', () => {
  beforeEach(() => {
    navigation.push.mockClear()
    navigation.query = {}
    navigation.subdomain = 'training'
    vi.mocked(authApi.getCaptcha).mockResolvedValue({ id: 'c1', image: 'data:image/png;base64,AA==' })
  })

  it('挂载后主登录按钮显示「登 录」且不带 loading 态', async () => {
    const wrapper = mount(Login, { global: { plugins: [epLite(), createPinia()] } })
    await flushPromises()
    const btn = wrapper.find('button.auth-btn')
    expect(btn.exists()).toBe(true)
    expect(btn.text()).toContain('登 录')
    expect(btn.classes()).not.toContain('is-loading')
    expect(btn.attributes('disabled')).toBeUndefined()
  })

  it('点击登录后按钮不残留 loading 态', async () => {
    const wrapper = mount(Login, { global: { plugins: [epLite(), createPinia()] } })
    await flushPromises()
    await wrapper.find('button.auth-btn').trigger('click')
    await flushPromises()
    expect(wrapper.find('button.auth-btn').classes()).not.toContain('is-loading')
  })

  it.each(['/agents', '/agents/diagnosis?prompt=E41'])('AI 工作台登录成功后回到 %s', async (redirect) => {
    navigation.subdomain = 'ai'
    navigation.query = { redirect }
    vi.mocked(authApi.login).mockResolvedValueOnce({
      account: 'testuser',
      refresh_token: 'test-refresh',
      token: 'test-token',
      user_id: 1,
      username: 'testuser',
      role: 'hrwai_user'
    })
    const wrapper = mount(Login, { global: { plugins: [epLite(), createPinia()] } })
    await wrapper.find('input[placeholder="账号或手机号"]').setValue('testuser')
    await wrapper.find('input[type="password"]').setValue('test-password')
    await wrapper.find('button.auth-btn').trigger('click')
    await flushPromises()

    expect(navigation.push).toHaveBeenCalledWith(redirect)
  })
})
