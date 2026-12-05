// 助手消息动作行（ChatMessageActions）spec。
//
// 只有「复制」一个动作（答案要贴进工单、发到班组群）；剪贴板在内网 http（非安全上下文）
// 不可用，失败必须显式告知并让用户手抄，不能静默吞掉。
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { epLite } from '@/test/element-lite'

const elMessage = vi.hoisted(() => ({ warning: vi.fn(), error: vi.fn(), success: vi.fn() }))
vi.mock('element-plus', () => ({ ElMessage: elMessage }))

import ChatMessageActions from '../ChatMessageActions.vue'

function setClipboard(writeText: ReturnType<typeof vi.fn>) {
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true, writable: true })
}

function mountActions(content = '先查液压油位。') {
  return mount(ChatMessageActions, { props: { content }, global: { plugins: [epLite()] } })
}

beforeEach(() => {
  elMessage.success.mockClear()
  elMessage.warning.mockClear()
})

describe('复制', () => {
  it('有正文时渲染复制按钮；正文为空整块不渲染', () => {
    expect(mountActions().find('button').text()).toContain('复制')
    expect(mountActions('').find('button').exists()).toBe(false)
  })

  it('点击把正文原样写进剪贴板并提示成功', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    setClipboard(writeText)
    const w = mountActions('先查液压油位。')
    await w.find('button').trigger('click')
    await flushPromises()
    expect(writeText).toHaveBeenCalledWith('先查液压油位。')
    expect(elMessage.success).toHaveBeenCalledWith('已复制')
  })

  it('剪贴板不可用时给出可行动的提示，不静默失败', async () => {
    setClipboard(vi.fn().mockRejectedValue(new Error('NotAllowedError')))
    const w = mountActions()
    await w.find('button').trigger('click')
    await flushPromises()
    expect(elMessage.warning).toHaveBeenCalledWith('复制失败，请手动选择文字复制')
  })
})
