// 通用助手页（FeatureChatPage，AIGeneral）页面级 spec。
//
// 锁三条页面差异线（接错时单测全绿而页面是坏的）：
//   ① 布局与其他两个智能体一致：输入框贴底（dock-input），不是居中态；
//   ② 服务未配置提示放在欢迎区（welcome-bottom），与诊断页提示条同位置，不再沉在输入框下方；
//   ③ 通用助手的四个分类入口全部砍掉：工具下拉（日常问答/维保知识/图纸识别/习题解答）
//      与欢迎区 quickOptions 分类 chip 都不渲染。
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { reactive } from 'vue'
import { epLite } from '@/test/element-lite'

const elMessage = vi.hoisted(() => ({ warning: vi.fn(), error: vi.fn(), success: vi.fn() }))
vi.mock('element-plus', () => ({ ElMessage: elMessage }))

const route = vi.hoisted(() => ({
  name: 'AIGeneral',
  path: '/agents/general',
  fullPath: '/agents/general',
  query: {} as Record<string, string>
}))
vi.mock('vue-router', () => ({
  useRoute: () => route,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() })
}))

const stores = vi.hoisted(() => ({ store: undefined as unknown }))
vi.mock('@/stores/aiAssistant', () => ({ useAIAssistantStore: () => stores.store }))

// 壳替身：暴露页面用到的槽 + dockInput prop，方便断言布局与安全提示落点。
vi.mock('@/components/ai-assistant/ChatPageShell.vue', () => ({
  default: {
    name: 'ChatPageShell',
    props: {
      canSend: { type: Boolean, default: false },
      inputText: { type: String, default: '' },
      dockInput: { type: Boolean, default: false }
    },
    emits: ['send', 'update:inputText', 'suggest', 'new-session'],
    template: `
      <div class="shell-stub" :data-dock-input="dockInput ? '1' : '0'" :data-can-send="canSend ? '1' : '0'" :data-input-text="inputText">
        <div class="welcome-top-host"><slot name="welcome-top" /></div>
        <div class="welcome-bottom-host"><slot name="welcome-bottom" /></div>
        <div class="input-toolbar-host"><slot name="input-toolbar" /></div>
        <div class="input-footer-left-host"><slot name="input-footer-left" /></div>
        <div class="input-extra-host"><slot name="input-extra" /></div>
      </div>
    `
  }
}))

vi.mock('@/components/ui/UiUpload.vue', () => ({
  default: { name: 'UiUpload', emits: ['change'], template: '<div class="upload-stub"><slot /></div>' }
}))

vi.mock('@/utils/imageCompress', () => ({ compressImage: vi.fn(async (f: File) => ({ file: f, compressed: false })) }))

const api = vi.hoisted(() => ({
  getDiagnosisHealth: vi.fn(),
  listDiagnosisIntents: vi.fn()
}))
vi.mock('@/api/aiAssistant', async () => {
  const actual = await vi.importActual<Record<string, unknown>>('@/api/aiAssistant')
  return { ...actual, aiAssistantApi: api }
})

import FeatureChatPage from '../FeatureChatPage.vue'
import ChatPageShell from '@/components/ai-assistant/ChatPageShell.vue'
import UiSelect from '@/components/ui/UiSelect.vue'

type MockFn = ReturnType<typeof vi.fn>
interface StoreStub {
  streaming: boolean
  modeModels: { normal: boolean; expert: boolean } | null
  selectedMode: string
  selectMode: MockFn
  initWorkspace: MockFn
  startDraft: MockFn
  send: MockFn
  uploadImage: MockFn
}
const store = () => stores.store as StoreStub

let wrapper: ReturnType<typeof mount> | null = null

function mountPage() {
  wrapper = mount(FeatureChatPage, {
    global: { plugins: [epLite()], stubs: { MarkdownRender: true } }
  })
  return wrapper
}

beforeEach(() => {
  route.query = {}
  api.getDiagnosisHealth.mockReset().mockResolvedValue({ ok: true })
  api.listDiagnosisIntents.mockReset().mockResolvedValue({ brands: [], faq: [] })
  stores.store = reactive({
    streaming: false,
    modeModels: null,
    selectedMode: 'normal',
    selectMode: vi.fn(),
    initWorkspace: vi.fn(),
    startDraft: vi.fn(),
    send: vi.fn().mockResolvedValue(undefined),
    uploadImage: vi.fn().mockResolvedValue('/uploads/x.png')
  })
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
  vi.restoreAllMocks()
})

describe('通用助手布局与其他智能体一致', () => {
  it('输入框贴底（dock-input 打开），与残值评估、诊断一致', async () => {
    mountPage()
    await flushPromises()
    expect(wrapper!.findComponent(ChatPageShell).props('dockInput')).toBe(true)
  })
})

describe('服务未配置提示位置与诊断一致', () => {
  it('未配置时提示渲染在欢迎区（welcome-bottom），不在输入框下方（input-extra）', async () => {
    mountPage()
    await flushPromises()
    // store.modeModels 为空 ⇒ 通用助手服务未配置
    expect(wrapper!.find('.welcome-bottom-host').text()).toContain('日常问答暂未配置')
    expect(wrapper!.find('.input-extra-host').text()).not.toContain('日常问答暂未配置')
  })
})

describe('通用助手四个分类入口全部砍掉', () => {
  it('不渲染工具下拉（日常问答/维保知识/图纸识别/习题解答）', async () => {
    mountPage()
    await flushPromises()
    expect(wrapper!.find('.input-toolbar-host').text()).not.toContain('通用助手工具')
    expect(wrapper!.find('.input-toolbar-host').findAllComponents(UiSelect)).toHaveLength(0)
  })

  it('不渲染欢迎区 quickOptions 分类 chip', async () => {
    mountPage()
    await flushPromises()
    expect(wrapper!.find('.welcome-top-host').findAll('.quick-option-chip')).toHaveLength(0)
    expect(wrapper!.find('.welcome-top-host').text()).not.toContain('保养类型')
    expect(wrapper!.find('.welcome-top-host').text()).not.toContain('识别模式')
    expect(wrapper!.find('.welcome-top-host').text()).not.toContain('解答模式')
  })

  it('发送内容不再注入分类前缀（buildContent 对通用助手直通）', async () => {
    mountPage()
    await flushPromises()
    const shell = wrapper!.findComponent(ChatPageShell)
    shell.vm.$emit('update:inputText', '叉车日常检查项目有哪些？')
    shell.vm.$emit('send')
    await flushPromises()
    expect(store().send).toHaveBeenCalledWith('叉车日常检查项目有哪些？', expect.objectContaining({ featureKey: 'ai_assistant' }))
    const sent = store().send.mock.calls[0][0] as string
    expect(sent).not.toContain('[')
  })
})
