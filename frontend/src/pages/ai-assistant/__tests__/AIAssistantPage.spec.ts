import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { reactive } from 'vue'
import { epLite } from '@/test/element-lite'

// 页面从 barrel 引 ElMessage；epLite 走 element-plus/es 子路径，不受此 mock 影响
const elMessage = vi.hoisted(() => ({ warning: vi.fn(), success: vi.fn(), error: vi.fn() }))
vi.mock('element-plus', () => ({ ElMessage: elMessage }))

const route = vi.hoisted(() => ({ query: {} as Record<string, string> }))
vi.mock('vue-router', () => ({ useRoute: () => route, useRouter: () => ({ push: vi.fn() }) }))

const stores = vi.hoisted(() => ({ store: undefined as unknown }))
vi.mock('@/stores/aiAssistant', () => ({ useAIAssistantStore: () => stores.store }))

// 壳替身：只暴露本页要断言的两个槽（input-toolbar=专项功能胶囊、input-extra=空态引导），
// 并用两个按钮驱动页面逻辑——「填入文本」对应学员打字，「发送」对应按 Enter（真壳同一 emit）。
vi.mock('@/components/ai-assistant/ChatPageShell.vue', () => ({
  default: {
    name: 'ChatPageShell',
    props: ['inputText'],
    emits: ['send', 'update:inputText'],
    template: `
      <div class="shell-stub">
        <slot name="input-toolbar" />
        <slot name="input-extra" />
        <span class="stub-input">{{ inputText }}</span>
        <button class="stub-type" @click="$emit('update:inputText', '叉车液压压力不足怎么查？')">type</button>
        <button class="stub-send" @click="$emit('send')">send</button>
      </div>
    `
  }
}))

import AIAssistantPage from '../AIAssistantPage.vue'

/** 复现线上状态：双模式皆未绑定（#1044 的 `/modes` → {normal:null,expert:null}） */
function makeStore(overrides: Record<string, unknown> = {}) {
  const modeModels = (overrides.modeModels as { normal: unknown; expert: unknown }) ?? { normal: null, expert: null }
  const modeAvailable = !!(modeModels.normal || modeModels.expert)
  return reactive({
    streaming: false,
    selectedMode: 'normal',
    modeModels,
    selectMode: vi.fn(),
    initWorkspace: vi.fn(),
    // 真 store 的前置校验语义（#1061）：通用模式未绑定时 send 抛可执行文案，页面不得吞掉
    send: modeAvailable
      ? vi.fn().mockResolvedValue(undefined)
      : vi.fn().mockRejectedValue(new Error('通用对话暂不可用（平台模型未配置）；可改用「智能维修诊断」等专项功能，或联系管理员配置')),
    retryLastTurn: vi.fn().mockResolvedValue(undefined),
    lastTurnError: null,
    ...overrides
  })
}

function mountPage() {
  return mount(AIAssistantPage, { global: { plugins: [epLite()] } })
}

let wrapper: ReturnType<typeof mountPage> | null = null

beforeEach(() => {
  elMessage.warning.mockClear()
  route.query = {}
  stores.store = makeStore()
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
})

describe('残值评估助手入口', () => {
  it('初始化估值会话并显示草稿入口，聊天内没有智能体切换项', () => {
    wrapper = mountPage()
    expect((stores.store as any).initWorkspace).toHaveBeenCalledWith('valuation_draft_suggest')
    expect(wrapper.text()).toContain('车辆草稿')
    expect(wrapper.find('select').exists()).toBe(false)
  })

  it('发送失败时保留输入和反馈', async () => {
    wrapper = mountPage()
    await wrapper.find('.stub-type').trigger('click')
    await wrapper.find('.stub-send').trigger('click')
    await flushPromises()
    expect((stores.store as any).send).toHaveBeenCalledWith('叉车液压压力不足怎么查？')
    expect(elMessage.warning).toHaveBeenCalledOnce()
    expect(wrapper.find('.stub-input').text()).toBe('叉车液压压力不足怎么查？')
  })

  it('成功发送后清空输入', async () => {
    stores.store = makeStore({ send: vi.fn().mockResolvedValue(undefined) })
    wrapper = mountPage()
    await wrapper.find('.stub-type').trigger('click')
    await wrapper.find('.stub-send').trigger('click')
    await flushPromises()
    expect((stores.store as any).send).toHaveBeenCalledOnce()
    expect(wrapper.find('.stub-input').text()).toBe('')
  })

  it('空输入不发起请求', async () => {
    wrapper = mountPage()
    await wrapper.find('.stub-send').trigger('click')
    expect((stores.store as any).send).not.toHaveBeenCalled()
  })

  it('大厅示例问句（?prompt=）只预填输入框，不自动发送', async () => {
    route.query = { prompt: '合力 3 吨柴油叉车，2020 年出厂，累计 6200 小时' }
    wrapper = mountPage()
    await flushPromises()
    expect(wrapper.find('.stub-input').text()).toBe('合力 3 吨柴油叉车，2020 年出厂，累计 6200 小时')
    expect((stores.store as any).send).not.toHaveBeenCalled()
  })
})
