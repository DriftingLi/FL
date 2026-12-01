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
    getOperation: vi.fn(), evaluate: vi.fn(), undo: vi.fn()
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
})
