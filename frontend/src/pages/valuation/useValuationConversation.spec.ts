import { mount, flushPromises } from '@vue/test-utils'
import { AxiosError } from 'axios'
import { defineComponent } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { conversationApi } from '@/api/valuation/conversation'
import type { ConversationOperation, EvaluationDetail, ValuationDraft } from '@/api/generated/valuation'
import { fieldKeys } from './fields'
import { useValuationConversation } from './useValuationConversation'

vi.mock('@/api/valuation/conversation', () => ({
  conversationApi: {
    createDraft: vi.fn(), updateDraft: vi.fn(), suggest: vi.fn(), getDraft: vi.fn(),
    getOperation: vi.fn(), evaluate: vi.fn(), undo: vi.fn(), explain: vi.fn()
  }
}))

const draft: ValuationDraft = {
  id: 'draft-capability', version: 1, status: 'editing', fields: {}, supplemental: {},
  can_undo: false, can_submit: false, updated_at: '', expires_at: ''
}

function operation(extra: Partial<ConversationOperation>): ConversationOperation {
  return {
    id: 'operation-key', operation_id: 'operation-key', status: 'succeeded',
    kind: 'evaluation', draft_id: draft.id, draft_version: 2,
    first_accepted_user_id: null, created_at: '', updated_at: '', ...extra
  }
}

function setupConversation() {
  let controller!: ReturnType<typeof useValuationConversation>
  const component = mount(defineComponent({
    setup() {
      controller = useValuationConversation()
      return () => null
    }
  }))
  return { controller, unmount: () => component.unmount() }
}

afterEach(() => {
  sessionStorage.clear()
  vi.resetAllMocks()
})

describe('对话估值', () => {
  it('显示后端校验并合入的字段，并能撤回草稿更新', async () => {
    const chosen = { state: 'value', value: 0 } as const
    const updated = { ...draft, version: 2, can_undo: true, fields: { usage_hours: chosen } }
    vi.mocked(conversationApi.createDraft).mockResolvedValue(draft)
    vi.mocked(conversationApi.getDraft).mockResolvedValue(updated)
    vi.mocked(conversationApi.undo).mockResolvedValue({ ...draft, version: 3 })
    vi.mocked(conversationApi.suggest).mockResolvedValue(operation({
      kind: 'suggestion',
      result: {
        schema_version: 1, draft_version: 2,
        patches: { usage_hours: chosen },
        questions: [], supplements: {}
      }
    }))
    const { controller, unmount } = setupConversation()

    await controller.send('累计工时是零')
    expect(conversationApi.getDraft).toHaveBeenCalledWith(draft.id)
    expect(conversationApi.updateDraft).not.toHaveBeenCalled()
    expect(conversationApi.evaluate).not.toHaveBeenCalled()
    expect(controller.entries.value.at(-1)).toMatchObject({ kind: 'suggestion', result: { draft_version: 2 } })
    expect(controller.verifiedCount.value).toBe(1)
    await controller.undo()
    expect(conversationApi.undo).toHaveBeenCalledWith(updated)
    expect(controller.verifiedCount.value).toBe(0)
    unmount()
  })

  it('确认请求的响应丢失时沿用操作 ID，而且保留零值和否定值', async () => {
    const fields: ValuationDraft['fields'] = Object.fromEntries(fieldKeys.map(field => [field, { state: 'value', value: '已确认' }]))
    fields.usage_hours = { state: 'value', value: 0 }
    fields.original_paint = { state: 'value', value: false }
    vi.mocked(conversationApi.getDraft).mockResolvedValue({ ...draft, fields, version: 2, can_submit: true })
    vi.mocked(conversationApi.evaluate)
      .mockRejectedValueOnce(new AxiosError('network'))
      .mockResolvedValueOnce(operation({ evaluation: { id: 12 } as EvaluationDetail }))
    sessionStorage.setItem('valuation:active-estimate', JSON.stringify({ draft: draft.id }))
    const { controller, unmount } = setupConversation()
    await flushPromises()

    await controller.submit()
    await controller.submit()

    const [first, retry] = vi.mocked(conversationApi.evaluate).mock.calls
    expect(first?.[0]).toEqual(retry?.[0])
    expect(retry?.[0].request).toMatchObject({ usage_hours: 0, original_paint: false })
    expect(controller.entries.value.filter(entry => entry.kind === 'formal')).toHaveLength(1)
    expect(controller.editing.value).toBe(false)
    unmount()
  })

  it('刷新后按服务端操作 ID 接回资料提取，不重复发送或清除后来输入的内容', async () => {
    const key = 'op:draft-capability:message-key'
    const chosen = { state: 'value', value: 0 } as const
    sessionStorage.setItem('valuation:active-estimate', JSON.stringify({
      draft: draft.id, message: '稍后补充这句话',
      entries: [{ kind: 'user', text: '累计工时是零' }],
      turn: { kind: 'suggestion', key: 'message-key', acceptedID: key,
        draft: draft.id, version: 1, text: '累计工时是零' }
    }))
    vi.mocked(conversationApi.getDraft).mockResolvedValue({ ...draft, version: 2, fields: { usage_hours: chosen } })
    vi.mocked(conversationApi.getOperation).mockResolvedValue(operation({
      id: key, kind: 'suggestion', result: {
        schema_version: 1, draft_version: 2, patches: { usage_hours: chosen }, questions: [], supplements: {}
      }
    }))

    const page = setupConversation()
    await flushPromises()
    expect(conversationApi.getOperation).toHaveBeenCalledWith(key)
    expect(conversationApi.suggest).not.toHaveBeenCalled()
    expect(page.controller.entries.value.map(entry => entry.kind)).toEqual(['user', 'suggestion'])
    expect(page.controller.message.value).toBe('稍后补充这句话')
    page.unmount()

    const refreshed = setupConversation()
    await flushPromises()
    expect(conversationApi.getOperation).toHaveBeenCalledTimes(1)
    expect(refreshed.controller.entries.value.map(entry => entry.kind)).toEqual(['user', 'suggestion'])
    refreshed.unmount()
  })

  it('重估后刷新仍能对旧结果卡追问，并保留草稿输入', async () => {
    const card = { kind: 'formal', operation_id: 'old-evaluation', evaluation_id: 12 } as const
    const target = { card, label: '正式评估 #12', version: 2, fallback: '原评估依据' }
    const result = { ...operation({}), id: 'explain:old-evaluation:question', kind: 'explanation', explanation: {
      action: 'out_of_scope', template: '可以询问这张卡片的依据。', template_key: 'out_of_scope', schema_version: 1,
      facts: [], evidence_ids: [], formula_version: '', requires_user_action: false, card_version: 2
    } }
    sessionStorage.setItem('valuation:active-estimate', JSON.stringify({
      draft: draft.id, message: '新草稿输入', question: '问原来的结果', target,
      entries: [{ kind: 'formal', evaluation: { id: 12 }, operation: 'old-evaluation', version: 2 }]
    }))
    vi.mocked(conversationApi.getDraft).mockResolvedValue(draft)
    vi.mocked(conversationApi.explain).mockResolvedValue(result)
    const { controller, unmount } = setupConversation()
    await flushPromises()

    await controller.explain(controller.target.value!, controller.message.value)
    expect(conversationApi.explain).toHaveBeenCalledWith(card, 2, '问原来的结果', expect.any(String))
    expect(controller.entries.value.at(-1)).toEqual({ kind: 'reply', text: '可以询问这张卡片的依据。' })
    expect(controller.target.value).toEqual(target)
    expect(controller.message.value).toBe('')
    controller.target.value = undefined
    expect(controller.message.value).toBe('新草稿输入')
    unmount()
  })

  it('模型未启用时保留输入，并允许直接编辑车辆草稿', async () => {
    const updated = { ...draft, version: 2, fields: { usage_hours: { state: 'value', value: 0 } as const } }
    vi.mocked(conversationApi.createDraft).mockResolvedValue(draft)
    vi.mocked(conversationApi.suggest).mockResolvedValue(operation({
      kind: 'suggestion', status: 'failed', error_code: 'suggestion_not_configured'
    }))
    vi.mocked(conversationApi.updateDraft).mockResolvedValue(updated)
    const { controller, unmount } = setupConversation()
    controller.message.value = '累计工时是零'

    await controller.send(controller.message.value)
    expect(controller.error.value).toContain('尚未启用')
    expect(controller.message.value).toBe('累计工时是零')
    expect(controller.retry.value).toBeUndefined()
    await controller.edit('usage_hours', { state: 'value', value: 0, source: 'user' })
    expect(controller.error.value).toBe('')
    expect(controller.verifiedCount.value).toBe(1)
    unmount()
  })
})
