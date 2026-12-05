// ChatPageShell 壳测试（#398）：槽位渲染、安全渲染单点（markstream escape、无裸 v-html）、
// 侧栏会话操作（重命名/删除/选中）、输入区变体与发送事件、自动滚底钩子不回归。
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { reactive, nextTick, h } from 'vue'
import { epLite } from '@/test/element-lite'
import { testRouter } from '@/test/router'

// 壳在重试被拒时把原因弹给用户（断言用；epLite 走 element-plus/es 子路径，不受影响）
const ElMessage = vi.hoisted(() => ({ warning: vi.fn(), error: vi.fn(), success: vi.fn() }))
const confirmDanger = vi.hoisted(() => vi.fn())
vi.mock('element-plus', () => ({ ElMessage }))
vi.mock('@/composables/useConfirm', () => ({
  useConfirm: () => ({ confirmDanger })
}))

import ChatPageShell from '../ChatPageShell.vue'
import ChatComposer from '../ChatComposer.vue'
import ChatSidebar from '../ChatSidebar.vue'
import ChatMessageList from '../ChatMessageList.vue'

// ===== 模块替身：store / auth / 路由工具 / markstream =====
const mocks = vi.hoisted(() => ({ store: undefined as any }))

vi.mock('@/stores/aiAssistant', () => ({
  useAIAssistantStore: () => mocks.store
}))
vi.mock('@/stores/auth', () => ({
  useAuthStore: () => ({
    userInfo: { username: 'tester' },
    // 票1：登出单点——壳只调 signOut，不再各写 revoke+清理
    signOut: vi.fn().mockResolvedValue({ revoked: true })
  })
}))
vi.mock('@/utils/subdomain', () => ({
  buildSubdomainUrl: vi.fn(() => '/')
}))
vi.mock('markstream-vue', () => ({
  default: {
    name: 'MarkdownRender',
    props: ['mode', 'content', 'final', 'htmlPolicy', 'fade'],
    template: '<div class="markdown-stub">{{ content }}</div>'
  }
}))
vi.mock('markstream-vue/index.css', () => ({}))
// 主题 store 是 pinia store 且模块顶层创建 matchMedia —— 测试中 mock 掉
vi.mock('@/stores/theme', () => ({
  useThemeStore: () => ({
    mode: 'system',
    resolved: 'light',
    setMode: vi.fn(),
    cycle: vi.fn()
  })
}))

function makeStore(overrides: Record<string, unknown> = {}) {
  return reactive({
    isLoggedIn: true,
    sessionsLoading: false,
    sessions: [{ id: 1, title: '会话一', updated_at: '2026-01-01T00:00:00Z' }],
    currentSessionId: 1,
    messages: [] as Array<Record<string, unknown>>,
    messagesLoading: false,
    streaming: false,
    streamingContent: '',
    streamingStatus: '',
    // #620：当轮 usage 独立 state + 状态变更 action（壳渲染脚注、登出走 action）
    lastUsage: null as Record<string, number> | null,
    // #1104：发送判据（壳把页面 prop 与 store 闸门合成）与当轮失败/中断独立通道
    canSend: true,
    lastTurnError: null as Record<string, unknown> | null,
    retryLastTurn: vi.fn().mockResolvedValue(undefined),
    clearMessages: vi.fn(),
    loadSessions: vi.fn().mockResolvedValue(undefined),
    selectSession: vi.fn(),
    deleteSession: vi.fn().mockResolvedValue(undefined),
    renameSession: vi.fn().mockResolvedValue(undefined),
    stopStreaming: vi.fn(),
    ...overrides
  })
}

// 路由表从页面描述符派生：壳里的 href('StudentProfile') / href('Login') 是具名位置，
// 通配 catch-all 只吃路径不吃名字。见 @/test/router。
const router = testRouter()

function mountShell(props: Record<string, unknown> = {}, slots: Record<string, any> = {}, stubs: Record<string, any> = {}) {
  return mount(ChatPageShell, {
    props: {
      logoSub: 'AI 叉车助手 · 测试',
      inputText: '',
      loginRedirect: '/ai-assistant',
      welcomeIcon: 'message-circle',
      welcomeTitle: '欢迎标题',
      ...props
    },
    slots,
    global: {
      plugins: [epLite(), router],
      ...(Object.keys(stubs).length > 0 ? { stubs } : {})
    }
  })
}

beforeEach(() => {
  mocks.store = makeStore()
  confirmDanger.mockReset()
  confirmDanger.mockResolvedValue('confirm')
  localStorage.removeItem('ai-sidebar-collapsed')
})

afterEach(() => {
  vi.restoreAllMocks()
  localStorage.removeItem('ai-sidebar-collapsed')
})

function mockViewport(matches: boolean, reducedMotion = false) {
  const listeners = new Set<(event: MediaQueryListEvent) => void>()
  let currentMatches = matches
  const mql = {
    get matches() { return currentMatches },
    media: '(max-width: 768px)',
    onchange: null,
    addEventListener: (_type: string, listener: (event: MediaQueryListEvent) => void) => listeners.add(listener),
    removeEventListener: (_type: string, listener: (event: MediaQueryListEvent) => void) => listeners.delete(listener),
    addListener: (listener: (event: MediaQueryListEvent) => void) => listeners.add(listener),
    removeListener: (listener: (event: MediaQueryListEvent) => void) => listeners.delete(listener),
    dispatchEvent: () => true
  } as unknown as MediaQueryList
  vi.spyOn(window, 'matchMedia').mockImplementation(query => {
    if (query === '(max-width: 768px)') return mql
    return {
      matches: query === '(prefers-reduced-motion: reduce)' && reducedMotion,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn()
    } as unknown as MediaQueryList
  })
  return {
    setMatches(next: boolean) {
      currentMatches = next
      const event = { matches: next, media: mql.media } as MediaQueryListEvent
      listeners.forEach(listener => listener(event))
    }
  }
}

describe('ChatPageShell 子件装配', () => {
  it('真实挂载 Composer/Sidebar/MessageList，根节点保留原 DOM 钩子', () => {
    const w = mountShell({ canSend: true })
    const composer = w.findComponent(ChatComposer)
    const sidebar = w.findComponent(ChatSidebar)
    const messages = w.findComponent(ChatMessageList)
    expect(composer.exists()).toBe(true)
    expect(sidebar.exists()).toBe(true)
    expect(messages.exists()).toBe(true)
    expect(composer.element.classList.contains('chat-input-area')).toBe(true)
    expect(sidebar.find('.session-sidebar').exists()).toBe(true)
    expect(messages.element.classList.contains('message-list')).toBe(true)
    expect(w.find('.ai-chat-shell').exists()).toBe(true)
  })

  it('调用方未传 input-prefix 时底部行左侧为空，传入后落在 input-tools 内', () => {
    const plain = mountShell({})
    expect(plain.find('.input-tools').exists()).toBe(true)
    expect(plain.find('.input-tools .upload-slot').exists()).toBe(false)
    const withPrefix = mountShell({}, {
      'input-prefix': '<button class="upload-slot">上传</button>'
    })
    expect(withPrefix.find('.input-tools .upload-slot').exists()).toBe(true)
  })
})

describe('ChatPageShell 槽位', () => {
  it('空状态渲染欢迎区：welcome-top 槽位 → 预设提示词网格 → welcome-bottom 槽位顺序', async () => {
    const w = mountShell(
      { suggestions: ['问题一', '问题二', '问题三', '问题四'] },
      {
        'welcome-top': '<div class="slot-top">快捷选项</div>',
        'welcome-bottom': '<div class="slot-bottom">功能入口</div>'
      }
    )
    const area = w.find('.welcome-area')
    expect(area.exists()).toBe(true)
    const html = area.html()
    expect(html.indexOf('slot-top')).toBeGreaterThan(-1)
    expect(html.indexOf('slot-top')).toBeLessThan(html.indexOf('suggestion-grid'))
    expect(html.indexOf('suggestion-grid')).toBeLessThan(html.indexOf('slot-bottom'))
    // 游客提示仅未登录时渲染
    expect(w.find('.guest-hint').exists()).toBe(false)
  })

  it('预设提示词全部渲染在网格里（不翻页、不省略）', async () => {
    const w = mountShell({ suggestions: ['一', '二', '三', '四'] })
    const grid = w.find('.suggestion-grid')
    expect(grid.exists()).toBe(true)
    const bubbles = grid.findAll('.suggestion-bubble')
    expect(bubbles.length).toBe(4)
    expect(bubbles.map(b => b.text())).toEqual(['一', '二', '三', '四'])
    // 翻页器已退役
    expect(w.find('.suggestion-pager').exists()).toBe(false)
    expect(w.findAll('.suggestion-page')).toHaveLength(0)
  })

  it('建议词为空时不渲染网格', () => {
    const w = mountShell({ suggestions: [] })
    expect(w.find('.suggestion-grid').exists()).toBe(false)
  })

  it('点建议词发出 suggest 事件（载荷是那句原文）', async () => {
    const w = mountShell({ suggestions: ['叉车季度保养项目有哪些？'] })
    await w.find('.suggestion-bubble').trigger('click')
    expect(w.emitted('suggest')).toEqual([['叉车季度保养项目有哪些？']])
  })

  it('欢迎区横排：只有一句话标题，没有副标题位（welcomeDesc 通道已删）', () => {
    const w = mountShell({ welcomeTitle: '上传图纸即读懂部件原理' })
    const head = w.find('.welcome-head')
    expect(head.exists()).toBe(true)
    expect(head.text()).toBe('上传图纸即读懂部件原理')
    expect(w.find('.welcome-desc').exists()).toBe(false)
  })

  it('气泡自动换行不省略（无 truncate，超长撑开）', () => {
    const w = mountShell({ suggestions: ['一', '二', '三', '四'] })
    const bubbles = w.findAll('.suggestion-bubble')
    expect(bubbles.length).toBeGreaterThan(0)
    for (const b of bubbles) {
      expect(b.classes()).not.toContain('truncate')
    }
  })

  it('assistant-caps 与 assistant-extra 按消息透传，分别位于 Markdown 前后', () => {
    mocks.store = makeStore({
      messages: [{ id: 2, role: 'assistant', content: '回答', meta: { badges: ['维修知识库'] } }]
    })
    const w = mountShell({}, {
      'assistant-caps': ({ message }: { message: { meta?: { badges?: string[] } } }) =>
        h('div', { class: 'caps-slot' }, message.meta?.badges?.[0]),
      'assistant-extra': ({ message }: { message: { content: string } }) =>
        h('div', { class: 'extra-slot' }, message.content)
    })
    const html = w.find('.message-item.assistant .message-text').html()
    expect(w.find('.caps-slot').text()).toBe('维修知识库')
    expect(w.find('.extra-slot').text()).toBe('回答')
    expect(html.indexOf('caps-slot')).toBeLessThan(html.indexOf('markdown-stub'))
    expect(html.indexOf('markdown-stub')).toBeLessThan(html.indexOf('extra-slot'))
  })

  it('输入区全部槽位顺序稳定：toolbar → above → textarea → footer（prefix/footer-left/actions）→ extra', () => {
    const w = mountShell({}, {
      'input-toolbar': '<div class="toolbar-slot">工具栏</div>',
      'input-above': '<div class="above-slot">图片队列</div>',
      'input-prefix': '<button class="prefix-slot">上传</button>',
      'input-footer-left': '<div class="footer-left-slot">模式</div>',
      'input-extra': '<div class="extra-input-slot">模式告警</div>'
    })
    const html = w.find('.chat-input-area').html()
    expect(html.indexOf('toolbar-slot')).toBeLessThan(html.indexOf('above-slot'))
    expect(html.indexOf('above-slot')).toBeLessThan(html.indexOf('textarea'))
    expect(html.indexOf('textarea')).toBeLessThan(html.indexOf('prefix-slot'))
    expect(html.indexOf('prefix-slot')).toBeLessThan(html.indexOf('footer-left-slot'))
    expect(html.indexOf('footer-left-slot')).toBeLessThan(html.indexOf('input-actions'))
    expect(html.indexOf('input-actions')).toBeLessThan(html.indexOf('extra-input-slot'))
    // prefix 与 footer-left 都落在底部行左侧的工具组里
    expect(w.find('.input-tools .prefix-slot').exists()).toBe(true)
    expect(w.find('.input-tools .footer-left-slot').exists()).toBe(true)
  })

  it('建议词更新后网格按新内容渲染（无残留页）', async () => {
    const w = mountShell({ suggestions: ['一', '二', '三', '四'] })
    expect(w.findAll('.suggestion-bubble').map(b => b.text())).toEqual(['一', '二', '三', '四'])
    await w.setProps({ suggestions: ['新一', '新二'] })
    expect(w.findAll('.suggestion-bubble').map(b => b.text())).toEqual(['新一', '新二'])
  })

  it('空态：grid 三行布局——输入框正中行精确居中、欢迎区第一行底对齐依托其上；有消息沉底 1200', async () => {
    const welcome = mountShell({})
    const mainEl = welcome.find('.chat-main')
    expect(mainEl.classes()).toContain('grid')
    expect(mainEl.classes()).toContain('grid-rows-[1fr_auto_1fr]')
    expect(welcome.find('.message-list').classes()).toContain('row-start-1')
    expect(welcome.find('.message-list').classes()).toContain('self-end')
    const inputArea = welcome.find('.chat-input-area')
    expect(inputArea.classes()).toContain('row-start-2')
    expect(inputArea.classes()).toContain('max-w-[760px]')

    mocks.store.messages = [{ id: 2, role: 'user', content: 'hi' }]
    const chatting = mountShell({})
    expect(chatting.find('.welcome-area').exists()).toBe(false)
    expect(chatting.find('.message-list').classes()).toContain('max-w-[1200px]')
    expect(chatting.find('.chat-input-area').classes()).toContain('max-w-[1200px]')
  })

  it('dockInput：空态也走 flex 列、输入框贴底，且首问前后位置不跳变（票 2305）', () => {
    // 默认（其它功能页/助手主页）仍是居中态
    expect(mountShell({}).find('.chat-main').classes()).toContain('grid-rows-[1fr_auto_1fr]')

    const docked = mountShell({ dockInput: true })
    const mainEl = docked.find('.chat-main')
    expect(mainEl.classes()).toContain('flex')
    expect(mainEl.classes()).toContain('flex-col')
    expect(mainEl.classes()).not.toContain('grid')
    expect(mainEl.classes()).not.toContain('grid-rows-[1fr_auto_1fr]')
    // 空态时列表已是 flex-1 滚动容器，欢迎区不再自己滚（避免双滚动条）
    const list = docked.find('.message-list')
    expect(list.classes()).toContain('flex-1')
    expect(list.classes()).toContain('overflow-y-auto')
    expect(list.classes()).not.toContain('row-start-1')
    expect(docked.find('.welcome-area').classes()).not.toContain('overflow-y-auto')
    // 输入区不再占 grid 行、不再居中
    const inputArea = docked.find('.chat-input-area')
    expect(inputArea.classes()).not.toContain('row-start-2')
    expect(inputArea.classes()).toContain('max-w-[760px]')
    expect(inputArea.classes()).toContain('shrink-0')

    // 有消息后仍是同一套 flex 列 —— 输入框不会在首问之后换位置
    mocks.store.messages = [{ id: 2, role: 'user', content: 'hi' }]
    const chatting = mountShell({ dockInput: true })
    expect(chatting.find('.chat-main').classes()).not.toContain('grid-rows-[1fr_auto_1fr]')
    expect(chatting.find('.chat-input-area').classes()).toContain('shrink-0')
  })

  it('input-toolbar 与 input-above 共存：工具栏在上、图片队列在下（图纸/习题页无挤占回归）', () => {
    const w = mountShell({}, {
      'input-toolbar': '<div class="toolbar-slot">胶囊</div>',
      'input-above': '<div class="pending-slot">图片队列</div>'
    })
    const area = w.find('.chat-input-area')
    expect(area.find('.toolbar-slot').exists()).toBe(true)
    expect(area.find('.pending-slot').exists()).toBe(true)
    const html = area.html()
    expect(html.indexOf('toolbar-slot')).toBeLessThan(html.indexOf('input-wrap'))
    // 图片队列挂输入框上方（input-above），不进消息区、不顶回答正文
    expect(html.indexOf('pending-slot')).toBeLessThan(html.indexOf('input-wrap'))
  })

  it('assistant-extra 槽位透传助手消息（诊断逐轮来源回放挂载点）', () => {
    mocks.store = makeStore({
      messages: [{ id: 2, role: 'assistant', content: '回答', sources: [{ id: 1 }] }]
    })
    const w = mountShell({}, {
      'assistant-extra': '<div class="extra-slot">{{ JSON.stringify({ n: 1 }) }}</div>'
    })
    expect(w.find('.extra-slot').exists()).toBe(true)
  })

  it('输入区是单一形态：整块卡 = 全宽文本框 + 底部行（左侧工具组、右侧动作），不再有 raised / has-image 分支', () => {
    const w = mountShell(
      {},
      {
        'input-prefix': '<button class="upload-slot">上传</button>',
        'input-footer-left': '<div class="mode-slot">模式</div>',
        'input-above': '<div class="pending-slot">图片队列</div>'
      }
    )
    // 旧的双形态分支已退役
    expect(w.find('.input-wrap--raised').exists()).toBe(false)
    expect(w.find('.input-wrap').classes()).not.toContain('has-image')
    // 全宽文本框在底部行之前
    const wrapHtml = w.find('.input-wrap').html()
    expect(wrapHtml.indexOf('textarea')).toBeLessThan(wrapHtml.indexOf('input-footer'))
    // 工具组（prefix + footer-left）与动作分居底部行两侧
    expect(w.find('.input-tools .upload-slot').exists()).toBe(true)
    expect(w.find('.input-tools .mode-slot').exists()).toBe(true)
    expect(w.find('.input-footer .input-actions').exists()).toBe(true)
    expect(w.find('.pending-slot').exists()).toBe(true)
  })
})

describe('ChatPageShell 安全渲染', () => {
  it('助手消息统一走 markstream escape（html-policy 透传），无裸 v-html 渲染点', async () => {
    mocks.store.messages = [
      { id: 2, role: 'assistant', content: '<script>alert(1)</script>**hi**' }
    ]
    const w = mountShell({})
    const stub = w.findComponent({ name: 'MarkdownRender' })
    expect(stub.exists()).toBe(true)
    expect(stub.props('htmlPolicy')).toBe('escape')
    expect(stub.props('content')).toContain('**hi**')
    // 页面自身不再有 markdown-body / v-html 渲染点
    expect(w.find('.markdown-body').exists()).toBe(false)
    expect(w.find('.message-text .markdown-stub').exists()).toBe(true)
  })

  it('流式增量内容同样经 markstream 渲染', async () => {
    mocks.store.streaming = true
    mocks.store.streamingContent = '生成中…'
    const w = mountShell({})
    const stub = w.findComponent({ name: 'MarkdownRender' })
    expect(stub.exists()).toBe(true)
    expect(stub.props('htmlPolicy')).toBe('escape')
  })

  it('流式过程文案在等待态显示，不混入消息正文', () => {
    mocks.store.streaming = true
    mocks.store.streamingStatus = '正在调取维修资料…'
    const w = mountShell({})
    expect(w.find('.loading-status').text()).toBe('正在调取维修资料…')
    expect(w.findAll('.message-text').map(el => el.text()).join('')).not.toContain('正在调取维修资料')
  })
})

// ===== 助手消息：去卡片化 + 逐轮动作 =====
describe('ChatPageShell 助手消息形态', () => {
  it('助手正文不再套卡片（无描边、无底色），用户气泡保持实心', () => {
    mocks.store.messages = [
      { id: 1, role: 'user', content: '问题' },
      { id: 2, role: 'assistant', content: '回答' }
    ]
    const w = mountShell({})
    const assistant = w.find('.message-item.assistant .message-text')
    expect(assistant.classes()).not.toContain('border')
    expect(assistant.classes()).not.toContain('bg-panel')
    expect(assistant.classes()).not.toContain('rounded-card')
    const user = w.find('.message-item.user .message-text')
    expect(user.classes()).toContain('bg-ui-600')
    expect(user.classes()).toContain('rounded-card')
  })

  it('每条有正文的助手消息都有复制动作；正文为空（纯卡片消息）时不出按钮', () => {
    mocks.store.messages = [
      { id: 1, role: 'assistant', content: '回答一' },
      { id: 2, role: 'assistant', content: '回答二' },
      { id: 3, role: 'assistant', content: '' }
    ]
    const w = mountShell({})
    const actions = w.findAll('.message-item.assistant .message-actions')
    expect(actions).toHaveLength(2)
    expect(actions[0].text()).toContain('复制')
  })

  it('流式气泡不渲染复制动作（内容未定稿）', () => {
    mocks.store.streaming = true
    mocks.store.streamingContent = '生成中…'
    const w = mountShell({})
    expect(w.find('.message-item.assistant .message-actions').exists()).toBe(false)
  })
})

describe('ChatPageShell 侧栏与会话操作', () => {
  it('未登录渲染登录引导侧栏（无会话项）；登录后渲染会话项', async () => {
    mocks.store = makeStore({ isLoggedIn: false })
    const guest = mountShell({})
    expect(guest.find('.session-sidebar').exists()).toBe(true)
    expect(guest.text()).toContain('登录 HRWAI 账号')
    expect(guest.find('.session-item').exists()).toBe(false)

    mocks.store = makeStore()
    const logged = mountShell({})
    expect(logged.find('.session-item').exists()).toBe(true)
  })

  it('点击会话触发 selectSession；开启新对话按钮发出 new-session', async () => {
    const w = mountShell({})
    await w.find('.session-item').trigger('click')
    expect(mocks.store.selectSession).toHaveBeenCalledWith(1)
    await w.find('.new-chat-btn').trigger('click')
    expect(w.emitted('new-session')).toBeTruthy()
  })

  it('enable-rename 时显示重命名按钮，点击进入编辑态', async () => {
    const w = mountShell({ enableRename: true })
    expect(w.find('.session-rename').exists()).toBe(true)
    await w.find('.session-rename').trigger('click')
    await nextTick()
    expect(w.find('.session-item.editing').exists()).toBe(true)
    expect(w.find('.session-item.editing input').exists()).toBe(true)
  })

  it('未启用 enable-rename 时不渲染重命名按钮（功能页零 diff）', () => {
    const w = mountShell({})
    expect(w.find('.session-rename').exists()).toBe(false)
    expect(w.find('.session-delete').exists()).toBe(true)
  })

  it('会话按更新时间倒序分入五档，非法日期归入更早', () => {
    const day = 86_400_000
    const now = Date.now()
    mocks.store = makeStore({
      sessions: [
        { id: 5, title: '更早', updated_at: new Date(now - 40 * day).toISOString() },
        { id: 1, title: '三十天内', updated_at: new Date(now - 10 * day).toISOString() },
        { id: 4, title: '坏日期', updated_at: 'not-a-date' },
        { id: 3, title: '七天内', updated_at: new Date(now - 3 * day).toISOString() },
        { id: 2, title: '今天', updated_at: new Date(now).toISOString() }
      ]
    })
    const w = mountShell({})
    expect(w.findAll('.session-title').map(el => el.text())).toEqual(['今天', '七天内', '三十天内', '更早', '坏日期'])
    expect(w.text()).toContain('7 天内')
    expect(w.text()).toContain('30 天内')
  })

  it('桌面折叠写入 localStorage，侧栏 inert/aria-hidden，悬浮入口反向显隐', async () => {
    localStorage.setItem('ai-sidebar-collapsed', '1')
    const w = mountShell({})
    const sidebar = w.find('.session-sidebar')
    expect(sidebar.classes()).toContain('-ml-[260px]')
    expect(sidebar.attributes('inert')).toBeDefined()
    expect(sidebar.attributes('aria-hidden')).toBe('true')

    await w.find('button[aria-label="展开侧栏"]').trigger('click')
    expect(localStorage.getItem('ai-sidebar-collapsed')).toBe('0')
    expect(sidebar.attributes('inert')).toBeUndefined()
    expect(sidebar.attributes('aria-hidden')).toBeUndefined()
    const floating = w.find('button[aria-label="展开侧栏"]').element.parentElement!.parentElement!
    expect(floating.getAttribute('inert')).not.toBeNull()
    expect(floating.getAttribute('aria-hidden')).toBe('true')

    await w.find('button[aria-label="收起侧栏"]').trigger('click')
    expect(localStorage.getItem('ai-sidebar-collapsed')).toBe('1')
    expect(sidebar.attributes('inert')).toBeDefined()
  })

  it('移动端抽屉遮罩、关闭与选中会话后收抽屉；切回桌面强制关闭', async () => {
    const viewport = mockViewport(true)
    mocks.store.selectSession = vi.fn().mockResolvedValue(undefined)
    const w = mountShell({})
    await nextTick()
    const sidebar = w.find('.session-sidebar')
    expect(sidebar.classes()).toContain('fixed')
    expect(sidebar.classes()).toContain('-translate-x-full')
    expect(sidebar.attributes('inert')).toBeDefined()
    expect(sidebar.attributes('aria-hidden')).toBe('true')
    expect(w.find('.fixed.inset-0.z-30').exists()).toBe(false)

    await w.find('button[aria-label="打开会话栏"]').trigger('click')
    expect(sidebar.classes()).toContain('translate-x-0')
    expect(sidebar.attributes('inert')).toBeUndefined()
    expect(sidebar.attributes('aria-hidden')).toBeUndefined()
    expect(w.find('.fixed.inset-0.z-30').exists()).toBe(true)

    await w.find('.fixed.inset-0.z-30').trigger('click')
    expect(sidebar.classes()).toContain('-translate-x-full')
    expect(sidebar.attributes('inert')).toBeDefined()

    await w.find('button[aria-label="打开会话栏"]').trigger('click')
    await w.find('.session-item').trigger('click')
    await flushPromises()
    expect(sidebar.classes()).toContain('-translate-x-full')

    await w.find('button[aria-label="打开会话栏"]').trigger('click')
    await w.find('button[aria-label="关闭会话栏"]').trigger('click')
    expect(sidebar.classes()).toContain('-translate-x-full')

    await w.find('button[aria-label="打开会话栏"]').trigger('click')
    viewport.setMatches(false)
    await nextTick()
    expect(sidebar.classes()).toContain('relative')
    expect(sidebar.classes()).toContain('ml-0')
    expect(sidebar.attributes('inert')).toBeUndefined()
    expect(sidebar.attributes('aria-hidden')).toBeUndefined()
  })

  it('重命名 Enter 与 blur 只提交一次；Esc 取消不提交', async () => {
    const w = mountShell({ enableRename: true })
    await w.find('.session-rename').trigger('click')
    const input = w.find('.session-item.editing input')
    await input.setValue('新标题')
    await input.trigger('keydown.enter')
    await input.trigger('blur')
    await flushPromises()
    expect(mocks.store.renameSession).toHaveBeenCalledTimes(1)
    expect(mocks.store.renameSession).toHaveBeenCalledWith(1, '新标题')

    await w.find('.session-rename').trigger('click')
    await w.find('.session-item.editing input').trigger('keydown.esc')
    expect(mocks.store.renameSession).toHaveBeenCalledTimes(1)
    expect(w.find('.session-item.editing').exists()).toBe(false)
  })

  it('删除会话经统一确认，取消不删除', async () => {
    const w = mountShell({})
    await w.find('.session-delete').trigger('click')
    await flushPromises()
    expect(confirmDanger).toHaveBeenCalledTimes(1)
    expect(mocks.store.deleteSession).toHaveBeenCalledWith(1)

    confirmDanger.mockRejectedValueOnce('cancel')
    await w.find('.session-delete').trigger('click')
    await flushPromises()
    expect(mocks.store.deleteSession).toHaveBeenCalledTimes(1)
  })
})

describe('ChatPageShell 输入与发送', () => {
  it('输入触发 update:inputText，点击发送按钮发出 send', async () => {
    const w = mountShell({ canSend: true })
    await w.find('textarea').setValue('你好')
    expect(w.emitted('update:inputText')?.[0]).toEqual(['你好'])
    await w.find('textarea').trigger('keydown.enter')
    expect(w.emitted('send')).toBeTruthy()
    const sendBtn = w.find('button[aria-label="发送"]')
    expect(sendBtn.exists()).toBe(true)
    await sendBtn.trigger('click')
    expect(w.emitted('send')!.length).toBe(2)
  })

  it('Enter 与发送按钮读同一判据（#1104）：不能发送时两者都不发出 send', async () => {
    const w = mountShell({ canSend: false })
    await w.find('textarea').trigger('keydown.enter')
    expect(w.emitted('send')).toBeFalsy()
    const sendBtn = w.find('button[aria-label="发送"]')
    expect(sendBtn.attributes('disabled')).toBeDefined()
    await sendBtn.trigger('click')
    expect(w.emitted('send')).toBeFalsy()
  })

  it('Enter 与发送按钮读同一判据：store 闸门关闭（流式中）时 Enter 也不发出 send', async () => {
    mocks.store.canSend = false
    mocks.store.streaming = true
    const w = mountShell({ canSend: true })
    await w.find('textarea').trigger('keydown.enter')
    expect(w.emitted('send')).toBeFalsy()
  })

  it('流式进行中：「新对话」入口显式反馈（禁用 + 标题说明），不再静默吞掉点击', async () => {
    mocks.store.streaming = true
    const w = mountShell({})
    const newChat = w.find('.new-chat-btn')
    expect(newChat.attributes('disabled')).toBeDefined()
    expect(newChat.attributes('title')).toContain('生成中')
    await newChat.trigger('click')
    expect(w.emitted('new-session')).toBeFalsy()
  })

  it('流式中切换为停止按钮并调用 stopStreaming', async () => {
    mocks.store.streaming = true
    const w = mountShell({})
    const stopBtn = w.find('button[aria-label="停止生成"]')
    expect(stopBtn.exists()).toBe(true)
    expect(w.find('button[aria-label="发送"]').exists()).toBe(false)
    await stopBtn.trigger('click')
    expect(mocks.store.stopStreaming).toHaveBeenCalled()
  })

  it('侧栏按 props 渲染副标题与返回链接（顶栏已移除，logo/返回链接均在侧栏）', () => {
    const w = mountShell({ backLinkTo: '/ai-assistant', backLinkText: '返回 AI 助手' })
    expect(w.find('.logo-sub').text()).toBe('AI 叉车助手 · 测试')
    expect(w.find('.back-link').text()).toContain('返回 AI 助手')
  })
})

// #1104：失败/中断走 store.lastTurnError 独立通道——正文不再拼「[生成失败：…]」，
// 壳在输入框上方渲染可重试入口，重试原样重发该轮输入与差异参数（store.retryLastTurn）。
describe('ChatPageShell 当轮失败/中断与重试入口（#1104）', () => {
  it('无失败通道时不渲染重试入口', () => {
    const w = mountShell({})
    expect(w.find('.turn-error').exists()).toBe(false)
  })

  it('生成失败：渲染原因文案 + 点击重试调用 store.retryLastTurn', async () => {
    mocks.store.lastTurnError = { kind: 'error', message: '上游超时', content: '再问一次', opts: {} }
    const w = mountShell({})
    const banner = w.find('.turn-error')
    expect(banner.exists()).toBe(true)
    expect(banner.text()).toContain('生成失败：上游超时')

    const retry = banner.findAll('button').find(b => b.text().includes('重试'))
    expect(retry).toBeTruthy()
    await retry!.trigger('click')
    expect(mocks.store.retryLastTurn).toHaveBeenCalledTimes(1)
  })

  it('用户中断：文案只描述中断事实，同样给重试入口', async () => {
    mocks.store.lastTurnError = { kind: 'aborted', message: '', content: '中断的问题', opts: {} }
    const w = mountShell({})
    const banner = w.find('.turn-error')
    expect(banner.text()).toContain('已中断生成')
    expect(banner.findAll('button').some(b => b.text().includes('重试'))).toBe(true)
  })

  it('重试被前置校验拒绝：把可执行原因弹给用户，不静默', async () => {
    mocks.store.lastTurnError = { kind: 'error', message: '上游超时', content: '再问一次', opts: {} }
    mocks.store.retryLastTurn = vi.fn().mockRejectedValue(new Error('通用对话暂不可用；可改用「智能维修诊断」'))
    const w = mountShell({})
    const retry = w.find('.turn-error').findAll('button').find(b => b.text().includes('重试'))
    await retry!.trigger('click')
    await flushPromises()
    expect(ElMessage.warning).toHaveBeenCalled()
  })
})

describe('ChatPageShell 当轮计费脚注（#620）', () => {
  it('store.lastUsage 存在时渲染当轮脚注；消息正文不含计费文本（usage 与正文分离）', async () => {
    mocks.store = makeStore({
      lastUsage: { points_cost: 5, total_tokens: 1500, balance: 95 },
      messages: [{ id: 2, role: 'assistant', content: '回答内容' }]
    })
    const w = mountShell({})
    const footnote = w.find('.usage-footnote')
    expect(footnote.exists()).toBe(true)
    expect(footnote.text()).toContain('本轮消耗 5 分')
    expect(footnote.text()).toContain('1.5k tokens')
    expect(footnote.text()).toContain('余额 95')
    // 助手正文只有对话内容
    const body = w.findAll('.message-text').map(d => d.text()).join('')
    expect(body).not.toContain('本轮消耗')
  })

  it('无 lastUsage（未发送/已切会话）不渲染脚注', () => {
    const w = mountShell({})
    expect(w.find('.usage-footnote').exists()).toBe(false)
  })
})

describe('ChatPageShell 登出（#620）', () => {
  it('退出登录走 store.clearMessages + loadSessions action，不再直改消息数组', async () => {
    const w = mountShell({})
    // 侧栏底部的用户菜单（首个 ElDropdown 是主题切换的，需定位到 footer 内）
    const userMenu = w.find('.sidebar-footer').findComponent({ name: 'ElDropdown' })
    expect(userMenu.exists()).toBe(true)
    userMenu.vm.$emit('command', 'logout')
    await flushPromises()

    expect(mocks.store.clearMessages).toHaveBeenCalledTimes(1)
    expect(mocks.store.loadSessions).toHaveBeenCalledTimes(1)
  })
})

// 助手气泡图片点击放大：正文 markdown 图与来源面板缩略图共用一个预览器（移动端
// ai-chat-sources 早就是 uni.previewImage，Web 两处此前都点不开 ⇒ 跨端不对称）。
describe('ChatPageShell 助手图片预览', () => {
  const viewerStub = {
    name: 'ElImageViewer',
    props: ['urlList', 'initialIndex'],
    emits: ['close'],
    template: '<div class="viewer-stub"/>'
  }

  function mountWithMessages(slots: Record<string, any> = {}) {
    mocks.store.messages = [
      { id: 1, role: 'assistant', content: '正文', created_at: '2026-09-22T00:00:00Z', images: null, sources: null },
      { id: 2, role: 'user', content: '我问的', created_at: '2026-09-22T00:01:00Z', images: ['/uploads/mine.png'], sources: null }
    ]
    return mountShell({}, slots, { ElImageViewer: viewerStub })
  }

  it('点来源缩略图打开预览：列表取该气泡内全部图片、定位到被点那张', async () => {
    const w = mountWithMessages({
      'assistant-extra': '<div class="sources"><img src="/api/a.png"><img src="/api/b.png"></div>'
    })
    expect(w.find('.assistant-image-viewer').exists()).toBe(false)

    await w.findAll('.sources img')[1].trigger('click')

    const viewer = w.findComponent({ name: 'ElImageViewer' })
    expect(viewer.exists()).toBe(true)
    const urls = viewer.props('urlList') as string[]
    // DOM 读出的 src 已被解析成绝对地址，判据同样从 DOM 取，别把 localhost 写进期望
    const domSrcs = w.findAll('.sources img').map(i => (i.element as HTMLImageElement).src)
    expect(urls).toEqual(domSrcs)
    expect(viewer.props('initialIndex')).toBe(1)
  })

  it('点正文文字不打开预览；点用户消息的上传图片也不归本委托管', async () => {
    const w = mountWithMessages()
    await w.find('.message-item.assistant .message-text').trigger('click')
    expect(w.find('.assistant-image-viewer').exists()).toBe(false)

    const userImg = w.find('.message-item.user .message-images img')
    expect(userImg.exists()).toBe(true)
    await userImg.trigger('click')
    expect(w.find('.assistant-image-viewer').exists()).toBe(false)
  })

  it('预览关闭后再次可开（不残留上一次列表）', async () => {
    const w = mountWithMessages({
      'assistant-extra': '<div class="sources"><img src="/api/only.png"></div>'
    })
    await w.find('.sources img').trigger('click')
    const viewer = w.findComponent({ name: 'ElImageViewer' })
    expect(viewer.props('urlList')).toHaveLength(1)
    viewer.vm.$emit('close')
    await nextTick()
    expect(w.find('.assistant-image-viewer').exists()).toBe(false)
  })
})

// ===== 输入法（CJK 选词）守卫 =====
// 键盘事件必须手工 dispatch：@vue/test-utils 的 trigger 不接受 isComposing / keyCode 这类 init。
function dispatchEnter(el: Element, patch: Partial<KeyboardEvent> = {}) {
  const evt = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
  for (const [k, v] of Object.entries(patch)) {
    Object.defineProperty(evt, k, { configurable: true, value: v })
  }
  el.dispatchEvent(evt)
  return evt
}

describe('ChatPageShell 输入法守卫（CJK 选词不误发）', () => {
  it('组字中按 Enter 不发送（isComposing），也不抢输入法的默认行为', () => {
    const w = mountShell({ canSend: true })
    const evt = dispatchEnter(w.find('textarea').element, { isComposing: true })
    expect(evt.defaultPrevented).toBe(false)
    expect(w.emitted('send')).toBeFalsy()
  })

  it('组字中按 Enter 不发送（keyCode 229 的兼容路径）', () => {
    const w = mountShell({ canSend: true })
    dispatchEnter(w.find('textarea').element, { keyCode: 229 })
    expect(w.emitted('send')).toBeFalsy()
  })

  it('选词确认后的伴生 Enter 被拦截，且哨兵立刻复位（下一次真击键畅通）', () => {
    const w = mountShell({ canSend: true })
    // 组合事件必须**同步**派发：`await trigger` 会刷一轮渲染，happy-dom 下这轮能吃掉上百毫秒，
    // 把 100ms 的伴生窗口直接耗光（真实浏览器里 compositionend 与伴生 keydown 同一任务内到达）。
    const wrapEl = w.find('.input-wrap').element as HTMLElement
    wrapEl.dispatchEvent(new Event('compositionstart', { bubbles: true }))
    wrapEl.dispatchEvent(new Event('compositionend', { bubbles: true }))

    const ghost = dispatchEnter(w.find('textarea').element)
    expect(ghost.defaultPrevented).toBe(true)
    expect(w.emitted('send')).toBeFalsy()

    dispatchEnter(w.find('textarea').element)
    expect(w.emitted('send')).toHaveLength(1)
  })

  it('选完词 200ms 后按 Enter 正常发送（窗口不吞真正的发送键）', () => {
    const w = mountShell({ canSend: true })
    const wrapEl = w.find('.input-wrap').element as HTMLElement
    wrapEl.dispatchEvent(new Event('compositionend', { bubbles: true }))
    const base = performance.now()
    const spy = vi.spyOn(performance, 'now').mockReturnValue(base + 200)
    try {
      dispatchEnter(w.find('textarea').element)
    } finally {
      spy.mockRestore()
    }
    expect(w.emitted('send')).toHaveLength(1)
  })

  it('发送闸门关着时 Enter 不再被 preventDefault（还能敲换行）', () => {
    const w = mountShell({ canSend: false })
    const evt = dispatchEnter(w.find('textarea').element)
    expect(evt.defaultPrevented).toBe(false)
    expect(w.emitted('send')).toBeFalsy()
  })

  it('Shift+Enter 保留换行语义，不发送', () => {
    const w = mountShell({ canSend: true })
    const evt = dispatchEnter(w.find('textarea').element, { shiftKey: true })
    expect(evt.defaultPrevented).toBe(false)
    expect(w.emitted('send')).toBeFalsy()
  })
})

// ===== 视口跟随（回翻用户不被流式吐字夺走视口）=====
// happy-dom 的滚动几何恒为 0：按用例桩掉 scrollHeight / clientHeight / scrollTop，
// 断言的是「组件的跟随判定与滚底动作」，不是真实布局。
interface ScrollerStubOptions {
  scrollHeight?: number
  clientHeight?: number
  scrollTop?: number
}

function stubScroller(el: HTMLElement, opts: ScrollerStubOptions = {}) {
  const scrollHeight = opts.scrollHeight ?? 1000
  const clientHeight = opts.clientHeight ?? 400
  let top = opts.scrollTop ?? 0
  const scrollCalls: ScrollToOptions[] = []
  Object.defineProperty(el, 'scrollHeight', { configurable: true, get: () => scrollHeight })
  Object.defineProperty(el, 'clientHeight', { configurable: true, get: () => clientHeight })
  Object.defineProperty(el, 'scrollTop', {
    configurable: true,
    get: () => top,
    set: (v: number) => { top = v }
  })
  // 平滑滚动的落点交给桩记录：只断言组件「请求滚到哪里、用不用 smooth」
  Object.defineProperty(el, 'scrollTo', {
    configurable: true,
    value: (options: ScrollToOptions) => {
      scrollCalls.push(options)
      top = options.top ?? top
    }
  })
  return { read: () => top, scrollCalls }
}

describe('ChatPageShell 视口跟随（回翻不被夺走）', () => {
  /** 挂一个「有消息」的壳，并按给定 scrollTop 制造贴底 / 回翻状态 */
  async function mountChatting(scrollTop = 0) {
    mocks.store = makeStore({ messages: [{ id: 1, role: 'user', content: '问题' }] })
    const w = mountShell({})
    const list = w.find('.message-list')
    const stub = stubScroller(list.element as HTMLElement, { scrollTop })
    list.element.dispatchEvent(new Event('scroll'))
    await nextTick()
    return { w, ...stub }
  }

  it('贴底时不出现入口，流式追加自动跟随', async () => {
    const { w, read } = await mountChatting(600) // 1000 - 600 - 400 = 0，贴底
    expect(w.find('.scroll-to-bottom').exists()).toBe(false)

    mocks.store.streamingContent = '新片段'
    await nextTick()
    await nextTick()
    expect(read()).toBe(1000)
  })

  it('回翻时流式追加不夺视口，入口改说「有新回复」', async () => {
    const { w, read } = await mountChatting(0) // 距底 600px
    expect(w.find('.scroll-to-bottom').text()).toContain('回到底部')

    mocks.store.streaming = true
    mocks.store.streamingContent = '新片段'
    await nextTick()
    await nextTick()
    expect(read()).toBe(0)
    expect(w.find('.scroll-to-bottom').text()).toContain('有新回复')
  })

  it('点击入口回到最新：请求平滑滚底并隐藏入口', async () => {
    const { w, read, scrollCalls } = await mountChatting(0)
    await w.find('.scroll-to-bottom').trigger('click')
    expect(read()).toBe(1000)
    expect(scrollCalls.at(-1)).toMatchObject({ top: 1000, behavior: 'smooth' })
    expect(w.find('.scroll-to-bottom').exists()).toBe(false)
  })

  it('prefers-reduced-motion 下回底瞬时完成，不请求平滑滚动', async () => {
    mockViewport(false, true)
    const { w, read, scrollCalls } = await mountChatting(0)
    await w.find('.scroll-to-bottom').trigger('click')
    expect(read()).toBe(1000)
    expect(scrollCalls).toHaveLength(0)
    expect(w.find('.scroll-to-bottom').exists()).toBe(false)
  })

  it('发送新一轮（追加用户消息）强制落底，即使此前在回翻', async () => {
    const { read } = await mountChatting(0)
    mocks.store.messages.push({ id: 2, role: 'user', content: '再问一次' })
    await nextTick()
    expect(read()).toBe(1000)
  })

  it('会话装载完成时落底（装载期间不抢滚，避免滚在上一会话的内容上）', async () => {
    mocks.store = makeStore({ messagesLoading: true, messages: [] })
    const w = mountShell({})
    const { read } = stubScroller(w.find('.message-list').element as HTMLElement, { scrollTop: 0 })

    mocks.store.messagesLoading = false
    await nextTick()
    expect(read()).toBe(1000)
  })
})

// ===== 空态与文案收敛 =====
describe('ChatPageShell 空态与文案', () => {
  it('会话装载中不渲染欢迎区（不与「会话加载中…」同屏）', () => {
    mocks.store = makeStore({ messagesLoading: true, messages: [] })
    const w = mountShell({})
    expect(w.find('.welcome-area').exists()).toBe(false)
    expect(w.find('.message-loading-more').exists()).toBe(true)
  })

  it('游客提示只有一句：侧栏空列表与欢迎区各一处，侧栏底不再重复', () => {
    mocks.store = makeStore({ isLoggedIn: false, sessions: [] })
    const w = mountShell({})
    expect(w.find('.guest-hint').text()).toBe('登录后可保存对话历史')
    // 命中 2 处（侧栏空列表 + 欢迎区）；侧栏底部那行重复文案已删
    expect(w.text().split('登录后可保存对话历史')).toHaveLength(3)
  })

  it('占位文案由壳统一拼上发送提示（页面只传任务片段）', () => {
    const w = mountShell({ inputPlaceholder: '描述故障现象' })
    expect(w.find('textarea').attributes('placeholder')).toBe('描述故障现象（Enter 发送，Shift+Enter 换行）')
  })
})

// ===== 可访问性：纯图标按钮必须有可读名字 =====
describe('ChatPageShell 可访问性', () => {
  it('纯图标按钮带 aria-label，title 仍保留', () => {
    const w = mountShell({ suggestions: ['一', '二', '三', '四'] })
    const collapse = w.find('button[aria-label="收起侧栏"]')
    expect(collapse.exists()).toBe(true)
    expect(collapse.attributes('title')).toBe('收起侧栏')
    // 发送 / 停止是纯图标按钮（圆形），名字挂在按钮上而不是图标自证
    const send = w.find('button[aria-label="发送"]')
    expect(send.exists()).toBe(true)
    expect(send.attributes('title')).toBe('发送')
    expect(send.text()).toBe('')
  })
})
