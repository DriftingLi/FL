import { isAxiosError } from 'axios'
import { computed, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import { conversationApi, type EvaluationSubmission, type ExplanationCard } from '@/api/valuation/conversation'
import type {
  ConversationOperation, DraftField, EvaluationDetail, TrialResponse, ValuationDraft, ValuationExplanationResult,
  ValuationSuggestionResult
} from '@/api/generated/valuation'
import { confirmedValues, fieldKeys, formatMoney, trialFields, type FieldKey } from './fields'

export type ConversationEntry =
  | { kind: 'user' | 'reply'; text: string }
  | { kind: 'suggestion'; draftId: string; result: ValuationSuggestionResult }
  | { kind: 'formal'; evaluation: EvaluationDetail; operation: string; version: number }
  | { kind: 'trial'; result: TrialResponse; version: number }

interface Recovery {
  draft: string
  formal?: string
  formalVersion?: number
}

const storageKey = 'valuation:active-estimate'
const trialUnavailable = new Set(['global_disabled', 'policy_disabled', 'policy_not_configured', 'policy_forbidden'])

function readRecovery(): Recovery | undefined {
  try {
    const value = JSON.parse(sessionStorage.getItem(storageKey) ?? 'null')
    if (typeof value?.draft === 'string') {
      return {
        draft: value.draft,
        formal: typeof value.formal === 'string' ? value.formal : undefined,
        formalVersion: typeof value.formalVersion === 'number' ? value.formalVersion : undefined
      }
    }
  } catch {
    // The active page remains usable when session storage is disabled.
  }
}

function statusOf(error: unknown) {
  return isAxiosError(error) ? error.response?.status : undefined
}

class OperationResolutionError extends Error {
  constructor(message: string, readonly pending = false) {
    super(message)
  }
}

function errorMessage(error: unknown, fallback: string) {
  if (!isAxiosError<{ message?: string }>(error)) return error instanceof Error ? error.message : fallback
  const status = error.response?.status
  if (status === 429) return '本次对话的智能处理暂不可用，你可以直接编辑车辆草稿。'
  if (status === 404) return '找不到这份草稿或操作，可能已过期。'
  const message = error.response?.data?.message
  return status && status < 500 && message ? message : fallback
}

function explanationText(result: ValuationExplanationResult) {
  const facts = new Map(result.facts.map(fact => [fact.id, fact.value]))
  return result.template.replace(/\{\{([\w.]+)\}\}/g, (_placeholder, key: string) => {
    const value = facts.get(key)
    if (typeof value === 'number') {
      if (key === 'result.width_ratio') return new Intl.NumberFormat('zh-CN', { style: 'percent', maximumFractionDigits: 1 }).format(value)
      if (key.startsWith('result.')) return formatMoney(value)
      return new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 4 }).format(value)
    }
    if (typeof value === 'boolean') return value ? '是' : '否'
    return typeof value === 'string' ? value : '—'
  })
}

export function useValuationConversation() {
  const draft = shallowRef<ValuationDraft>()
  const entries = ref<ConversationEntry[]>([])
  const busy = ref('')
  const error = ref('')
  const trialState = ref<'idle' | 'attempted' | 'closed'>('idle')
  const lastTrialVersion = ref<number>()
  const hasActiveResult = ref(false)
  let active = true
  let submittedKey: string | undefined
  let confirmation: EvaluationSubmission | undefined
  let sending: { draft: string; version: number; text: string; key: string } | undefined

  const editing = computed(() => draft.value?.status !== 'submitted' && !hasActiveResult.value)
  const verifiedCount = computed(() => Object.keys(confirmedValues(draft.value?.fields ?? {})).length)
  const canTrial = computed(() => Boolean(draft.value && trialFields(draft.value.fields)) &&
    trialState.value !== 'closed' && draft.value?.version !== lastTrialVersion.value && editing.value)

  function saveState() {
    if (!draft.value) return
    try {
      sessionStorage.setItem(storageKey, JSON.stringify({
        draft: draft.value.id, formal: submittedKey, formalVersion: confirmation?.draft_version
      }))
    } catch {
      // Session storage is an optional convenience.
    }
  }

  async function run(label: string, work: () => Promise<void>) {
    if (busy.value) return
    busy.value = label
    error.value = ''
    try {
      await work()
    } catch (cause) {
      if (active) error.value = errorMessage(cause, '请求未完成。请重试，或继续核对车辆草稿。')
      const status = statusOf(cause)
      if (active && draft.value && (status === 404 || status === 409)) {
        try {
          draft.value = await conversationApi.getDraft(draft.value.id)
        } catch (refreshError) {
          if (statusOf(refreshError) === 404) {
            draft.value = undefined
            confirmation = undefined
            submittedKey = undefined
            lastTrialVersion.value = undefined
            if (trialState.value !== 'closed') trialState.value = 'idle'
            error.value = '这份草稿已过期。发送消息或编辑字段即可开始新草稿。'
          }
        }
      }
    } finally {
      busy.value = ''
    }
  }

  async function ensureDraft() {
    if (!draft.value) {
      draft.value = await conversationApi.createDraft()
      saveState()
    }
    return draft.value
  }

  async function settle(operation: ConversationOperation) {
    const deadline = Date.now() + 70_000
    let result = operation
    while (result.status === 'pending' && active && Date.now() < deadline) {
      await new Promise(resolve => setTimeout(resolve, 800))
      if (!active) break
      result = await conversationApi.getOperation(result.id || result.operation_id)
    }
    if (result.status === 'pending') throw new OperationResolutionError('处理仍在进行，请重试查看结果。', true)
    if (result.status === 'stale') throw new OperationResolutionError('草稿已更新，请按当前资料重新提交。')
    if (result.status !== 'succeeded') throw new OperationResolutionError('本次处理未完成，请重试或直接修改草稿。')
    return result
  }

  async function send(raw: string) {
    const text = raw.trim()
    if (!text || !editing.value) return false
    let completed = false
    await run('正在提取车辆资料', async () => {
      const current = await ensureDraft()
      const retry = sending?.draft === current.id && sending.version === current.version && sending.text === text
      if (!retry) {
        sending = { draft: current.id, version: current.version, text, key: crypto.randomUUID() }
        entries.value.push({ kind: 'user', text })
      }
      try {
        const operation = await settle(await conversationApi.suggest(current, text, sending!.key))
        const result = operation.result
        const updated = result && result.draft_version > current.version
        if (updated) draft.value = await conversationApi.getDraft(current.id)
        sending = undefined
        if (result && (updated || result.questions.length)) {
          entries.value.push({ kind: 'suggestion', draftId: current.id, result })
          if (updated && draft.value) await tryEstimate(draft.value)
        } else {
          entries.value.push({ kind: 'reply', text: '这条描述里暂时没有可更新的资料。可以补充品牌、车型、吨位或年份。' })
        }
        completed = true
      } catch (cause) {
        const status = statusOf(cause)
        if ((status && status >= 400 && status < 500) || (cause instanceof OperationResolutionError && !cause.pending)) {
          sending = undefined
        }
        throw cause
      }
    })
    return completed
  }

  async function tryEstimate(current: ValuationDraft, manual = false) {
    const values = trialFields(current.fields)
    if (!values || trialState.value === 'closed' || (!manual && (current.can_submit || trialState.value !== 'idle'))) return
    try {
      const result = await conversationApi.trial({ ...values, policy: 'pilot', request_id: crypto.randomUUID() })
      lastTrialVersion.value = current.version
      if (result.reason_code && trialUnavailable.has(result.reason_code)) {
        trialState.value = 'closed'
        return
      }
      trialState.value = 'attempted'
      entries.value.push({ kind: 'trial', result, version: current.version })
    } catch (cause) {
      trialState.value = 'attempted'
      if (manual) throw cause
      entries.value.push({ kind: 'reply', text: '参考试算暂时不可用。补齐草稿后可以继续正式评估。' })
    }
  }

  async function edit(key: FieldKey, value: DraftField) {
    await run('正在更新草稿', async () => {
      const current = await ensureDraft()
      const saved = await conversationApi.updateDraft(current, { [key]: value })
      draft.value = saved
      await tryEstimate(saved)
    })
  }

  async function undo() {
    if (!draft.value?.can_undo) return
    await run('正在撤回上次修改', async () => {
      draft.value = await conversationApi.undo(draft.value!)
      entries.value.push({ kind: 'reply', text: '已撤回上一次草稿更新。' })
    })
  }

  function showFormal(result: ConversationOperation, key: string) {
    if (!result.evaluation) throw new Error('评估结果暂时无法读取，请重试查看。')
    if (!entries.value.some(entry => entry.kind === 'formal' && entry.operation === key)) {
      entries.value.push({ kind: 'formal', evaluation: result.evaluation, operation: key, version: result.draft_version })
    }
    if (draft.value?.id === result.draft_id) draft.value = { ...draft.value, status: 'submitted', can_submit: false }
    hasActiveResult.value = true
    submittedKey = key
    saveState()
  }

  async function submit() {
    const current = draft.value
    if (!current?.can_submit || !editing.value) return
    const previous = confirmation
    const request = confirmedValues(current.fields)
    if (Object.keys(request).length !== fieldKeys.length) return
    await run('正在生成正式评估', async () => {
      const input = previous?.draft_id === current.id && previous.draft_version === current.version
        ? previous
        : { operation_id: crypto.randomUUID(), draft_id: current.id, draft_version: current.version, request }
      confirmation = input
      submittedKey = input.operation_id
      saveState()
      try {
        showFormal(await settle(await conversationApi.evaluate(input)), input.operation_id)
      } catch (cause) {
        const status = statusOf(cause)
        if ((status && status >= 400 && status < 500) || (cause instanceof OperationResolutionError && !cause.pending)) {
          confirmation = undefined
          submittedKey = undefined
          saveState()
        }
        throw cause
      }
    })
  }

  async function startAgain(copy: boolean) {
    await run('正在创建新草稿', async () => {
      const previous = draft.value
      draft.value = await conversationApi.createDraft(copy ? previous?.fields : undefined, copy ? previous?.supplemental : undefined)
      if (!copy) entries.value = []
      hasActiveResult.value = false
      submittedKey = undefined
      confirmation = undefined
      sending = undefined
      lastTrialVersion.value = undefined
      if (trialState.value !== 'closed') trialState.value = 'idle'
      saveState()
    })
  }

  async function restore() {
    const saved = readRecovery()
    if (!saved) return
    await run('正在恢复估值草稿', async () => {
      try {
        draft.value = await conversationApi.getDraft(saved.draft)
      } catch (cause) {
        if (statusOf(cause) !== 404) throw cause
      }
      if (saved.formal) {
        try {
          showFormal(await settle(await conversationApi.getOperation(saved.formal)), saved.formal)
        } catch (cause) {
          if (statusOf(cause) !== 404) throw cause
          if (draft.value?.can_submit && saved.formalVersion === draft.value.version) {
            confirmation = {
              operation_id: saved.formal,
              draft_id: draft.value.id,
              draft_version: draft.value.version,
              request: confirmedValues(draft.value.fields)
            }
          }
        }
      }
      if (!draft.value && entries.value.length === 0) error.value = '上次的草稿已过期，可以开始新的评估。'
    })
  }

  async function explain(card: ExplanationCard, version: number, question: string, fallback: string) {
    let completed = false
    await run('正在解释选中的结果', async () => {
      entries.value.push({ kind: 'user', text: question })
      let text = fallback
      try {
        const operation = await settle(await conversationApi.explain(card, version, question, crypto.randomUUID()))
        if (operation.explanation) {
          text = explanationText(operation.explanation)
          if (operation.explanation.requires_user_action) text += ' 比较调整后的价格时，请修改草稿后重新评估。'
        }
      } catch {
        text = '暂时无法回答这个问题。' + fallback
      }
      entries.value.push({ kind: 'reply', text })
      completed = true
    })
    return completed
  }

  onMounted(restore)
  onBeforeUnmount(() => { active = false })

  return {
    draft, entries, busy, error, editing, verifiedCount, canTrial, trialState,
    send, edit, undo, submit, startAgain, explain,
    recalculate: () => {
      const current = draft.value
      if (current && canTrial.value) return run('正在参考试算', () => tryEstimate(current, true))
    }
  }
}
