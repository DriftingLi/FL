import { isAxiosError } from 'axios'
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { conversationApi, type EvaluationSubmission, type ExplanationCard } from '@/api/valuation/conversation'
import type {
  ConversationOperation, DraftField, EvaluationDetail, TrialResponse, ValuationDraft, ValuationExplanationResult,
  ValuationSuggestionResult
} from '@/api/generated/valuation'
import { confirmedValues, fieldKeys, formatMoney, trialFields, type FieldKey } from './fields'

export type ConversationEntry =
  | { kind: 'user'; text: string }
  | { kind: 'reply'; text: string; recalculateFrom?: string }
  | { kind: 'suggestion'; draftId: string; result: ValuationSuggestionResult }
  | { kind: 'formal'; evaluation: EvaluationDetail; operation: string; version: number }
  | { kind: 'trial'; result: TrialResponse; version: number }

export interface ExplanationTarget {
  card: ExplanationCard
  version: number
  label: string
  fallback: string
}

type PendingTurn = { key: string; text: string; acceptedID?: string } & (
  | { kind: 'suggestion'; draft: string; version: number; chat?: boolean }
  | { kind: 'explanation'; target: ExplanationTarget }
)

interface Recovery {
  draft?: string
  formal?: string
  formalVersion?: number
  entries?: ConversationEntry[]
  message?: string
  question?: string
  target?: ExplanationTarget
  turn?: PendingTurn
}

const storageKey = 'valuation:active-estimate'
const trialUnavailable = new Set(['global_disabled', 'policy_disabled', 'policy_not_configured', 'policy_forbidden'])

function readRecovery(): Recovery | undefined {
  try {
    const value = JSON.parse(sessionStorage.getItem(storageKey) ?? 'null')
    if (value && typeof value === 'object') {
      return {
        draft: typeof value.draft === 'string' ? value.draft : undefined,
        formal: typeof value.formal === 'string' ? value.formal : undefined,
        formalVersion: typeof value.formalVersion === 'number' ? value.formalVersion : undefined,
        entries: Array.isArray(value.entries) ? value.entries : undefined,
        message: typeof value.message === 'string' ? value.message : undefined,
        question: typeof value.question === 'string' ? value.question : undefined,
        target: value.target?.card ? value.target : undefined,
        turn: typeof value.turn?.key === 'string' && typeof value.turn?.text === 'string' ? value.turn : undefined
      }
    }
  } catch {
    // The active page remains usable when session storage is disabled.
  }
}

function statusOf(error: unknown) {
  if (isAxiosError(error)) return error.response?.status
  if (error instanceof Error && 'status' in error && typeof error.status === 'number') return error.status
}

class OperationResolutionError extends Error {
  constructor(message: string, readonly pending = false, readonly retryable = true) {
    super(message)
  }
}

const operationFailures: Record<string, string> = {
  suggestion_not_configured: '智能填写和追问尚未启用。你可以直接编辑车辆草稿，或查看结果卡里的评估依据。',
  suggestion_unavailable: '智能处理暂时不可用。你可以直接编辑车辆草稿，或查看结果卡里的评估依据。',
  suggestion_timeout: '智能处理超时，输入已保留。你可以重试。',
  suggestion_validation_failed: '这次未能整理出可用的信息。请换一种说法，或直接核对车辆草稿。',
  evaluation_rejected: '本次评估未通过校验。请核对车辆草稿后再次确认。'
}

function errorMessage(error: unknown, fallback: string) {
  if (!isAxiosError<{ message?: string }>(error)) return error instanceof Error ? error.message : fallback
  const status = error.response?.status
  if (status === 429) return '智能处理次数已达上限。你可以直接编辑车辆草稿，或查看结果卡里的评估依据。'
  if (status === 409) return '草稿已更新。请核对最新资料后再试，当前输入已保留。'
  if (status === 404) return '找不到这份草稿或操作，可能已过期。'
  if (!status) return '连接中断。请检查网络后重试。'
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

export function useValuationConversation(chatTurns = false) {
  const saved = readRecovery()
  const draft = shallowRef<ValuationDraft>()
  const entries = ref<ConversationEntry[]>(saved?.entries ?? [])
  const draftMessage = ref(saved?.message ?? '')
  const question = ref(saved?.question ?? '')
  const target = ref<ExplanationTarget | undefined>(saved?.target)
  const message = computed({
    get: () => (target.value ? question.value : draftMessage.value),
    set: (value: string) => { if (target.value) question.value = value; else draftMessage.value = value }
  })
  const busy = ref('')
  const error = ref('')
  const slow = ref(false)
  const retry = shallowRef<() => Promise<unknown>>()
  const trialState = ref<'idle' | 'attempted' | 'closed'>('idle')
  const lastTrialVersion = ref<number>()
  const hasActiveResult = ref(entries.value.some(entry => entry.kind === 'formal' && entry.operation === saved?.formal))
  let active = true
  let draftID = saved?.draft
  let submittedKey = saved?.formal
  let formalVersion = saved?.formalVersion
  let confirmation: EvaluationSubmission | undefined
  let pendingTurn = saved?.turn
  let turnController: AbortController | undefined
  const canStop = ref(false)

  const editing = computed(() => draft.value?.status !== 'submitted' && !hasActiveResult.value)
  const verifiedCount = computed(() => Object.keys(confirmedValues(draft.value?.fields ?? {})).length)
  const canTrial = computed(() => Boolean(draft.value && trialFields(draft.value.fields)) &&
    trialState.value !== 'closed' && draft.value?.version !== lastTrialVersion.value && editing.value)

  function saveState() {
    if (!active) return
    try {
      sessionStorage.setItem(storageKey, JSON.stringify({
        draft: draftID, formal: submittedKey, formalVersion, entries: entries.value,
        message: draftMessage.value, question: question.value, target: target.value, turn: pendingTurn
      }))
    } catch {
      // Session storage is an optional convenience.
    }
  }

  watch([entries, draftMessage, question, target], saveState, { deep: true, flush: 'sync' })

  async function run(label: string, work: () => Promise<void>, retryWork?: () => Promise<unknown>) {
    if (!active || busy.value) return
    busy.value = label
    error.value = ''
    retry.value = undefined
    const waiting = setTimeout(() => { slow.value = true }, 5000)
    try {
      await work()
    } catch (cause) {
      if (!active) return
      error.value = errorMessage(cause, '请求未完成。请重试，或继续核对车辆草稿。')
      const status = statusOf(cause)
      if (retryWork && (!status || status >= 500) && (!(cause instanceof OperationResolutionError) || cause.retryable)) {
        retry.value = retryWork
      }
      if (draft.value && (status === 404 || status === 409)) {
        try {
          draft.value = await conversationApi.getDraft(draft.value.id)
        } catch (refreshError) {
          if (statusOf(refreshError) === 404) {
            expireDraft()
            error.value = '这份草稿已过期。发送消息或编辑字段即可开始新草稿。'
          }
        }
      }
    } finally {
      clearTimeout(waiting)
      slow.value = false
      busy.value = ''
    }
  }

  function expireDraft() {
    draft.value = undefined
    draftID = undefined
    confirmation = undefined
    pendingTurn = undefined
    lastTrialVersion.value = undefined
    if (trialState.value !== 'closed') trialState.value = 'idle'
    const results = entries.value.filter(entry => entry.kind === 'formal')
    entries.value = results
    if (target.value?.card.kind !== 'formal') target.value = undefined
    saveState()
  }

  async function ensureDraft() {
    if (!draft.value) {
      draft.value = await conversationApi.createDraft()
      draftID = draft.value.id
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
    if (result.status === 'stale') {
      if (draft.value) draft.value = await conversationApi.getDraft(draft.value.id)
      throw new OperationResolutionError('草稿已更新，请按当前资料重新提交。')
    }
    if (result.status !== 'succeeded') {
      const message = result.error_code && operationFailures[result.error_code]
      throw new OperationResolutionError(message || '本次处理未完成，请重试或直接修改草稿。', false,
        result.error_code !== 'suggestion_not_configured' && result.error_code !== 'evaluation_rejected')
    }
    return result
  }

  async function send(raw: string) {
    const text = raw.trim()
    if (!text || !editing.value) return false
    let completed = false
    await run('正在提取车辆资料', async () => {
      const current = await ensureDraft()
      let turn = pendingTurn
      if (turn?.kind !== 'suggestion' || turn.draft !== current.id || turn.text !== text) {
        turn = { kind: 'suggestion', draft: current.id, version: current.version, text, key: crypto.randomUUID(), chat: chatTurns }
        pendingTurn = turn
        entries.value.push({ kind: 'user', text })
      }
      const request = turn.acceptedID
        ? () => conversationApi.getOperation(turn.acceptedID!)
        : () => requestSuggestion(turn, current)
      await resolveTurn(turn, request)
      completed = true
    }, () => send(text))
    return completed
  }

  async function requestSuggestion(turn: Extract<PendingTurn, { kind: 'suggestion' }>, current: ValuationDraft) {
    if (!turn.chat) return conversationApi.suggest({ ...current, version: turn.version }, turn.text, turn.key)
    const controller = new AbortController()
    turnController = controller
    canStop.value = true
    try {
      return await conversationApi.turn({
        draft_id: turn.draft, base_version: turn.version, operation_id: turn.key, text: turn.text,
        history: entries.value.slice(0, -1).filter(entry => entry.kind === 'user').slice(-6).map(entry => entry.text)
      }, label => { busy.value = label }, controller.signal)
    } catch (error) {
      if (controller.signal.aborted) {
        throw new OperationResolutionError('已停止等待，可重试查看这轮结果。', true)
      }
      throw error
    } finally {
      turnController = undefined
      canStop.value = false
    }
  }

  async function resolveTurn(turn: PendingTurn, request: () => Promise<ConversationOperation>, recovering = false) {
    let operation: ConversationOperation
    try {
      const accepted = await request()
      turn.acceptedID = accepted.id || accepted.operation_id
      saveState()
      operation = await settle(accepted)
    } catch (cause) {
      const status = statusOf(cause)
      if (recovering && status === 404) {
        pendingTurn = undefined
        saveState()
        throw new OperationResolutionError('上次的对话操作已不可恢复。当前输入已保留，可以重新发送。')
      }
      if ((status && status >= 400 && status < 500) || (cause instanceof OperationResolutionError && !cause.pending)) {
        pendingTurn = undefined
        saveState()
      }
      throw cause
    }
    if (!active) return
    if (turn.kind === 'suggestion') {
      const result = operation.result
      const updated = result && result.draft_version > turn.version
      if (updated && (!draft.value || result.draft_version > draft.value.version)) {
        draft.value = await conversationApi.getDraft(turn.draft)
      }
      if (result?.intent === 'answer' && result.reply) {
        entries.value.push({ kind: 'reply', text: result.reply })
      } else if (result && (updated || result.questions.length)) {
        entries.value.push({ kind: 'suggestion', draftId: turn.draft, result })
      } else if (result?.reply && !result.trial) {
        entries.value.push({ kind: 'reply', text: result.reply })
      } else if (!result?.trial) {
        entries.value.push({ kind: 'reply', text: '这条描述里暂时没有可更新的资料。可以补充品牌、车型、吨位或年份。' })
      }
      if (result?.trial) {
        lastTrialVersion.value = result.draft_version
        trialState.value = result.trial.reason_code && trialUnavailable.has(result.trial.reason_code) ? 'closed' : 'attempted'
        entries.value.push({ kind: 'trial', result: result.trial, version: result.draft_version })
      }
      finishTurn(turn)
      if (!turn.chat && updated && draft.value && !recovering) await tryEstimate(draft.value)
      return
    }
    const result = operation.explanation
    let text = result ? explanationText(result) : turn.target.fallback
    if (result?.requires_user_action) text += ' 比较调整后的价格时，请修改草稿后重新评估。'
    const card = turn.target.card
    const recalculateFrom = result?.requires_user_action && card.kind === 'formal' ? card.operation_id : undefined
    entries.value.push(recalculateFrom ? { kind: 'reply', text, recalculateFrom } : { kind: 'reply', text })
    finishTurn(turn)
  }

  function finishTurn(turn: PendingTurn) {
    pendingTurn = undefined
    const input = turn.kind === 'suggestion' ? draftMessage : question
    if (input.value.trim() === turn.text) input.value = ''
    saveState()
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
      await tryEstimate(saved, chatTurns && entries.value.some(entry => entry.kind === 'trial' && !!entry.result.interval))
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
      formalVersion = input.draft_version
      saveState()
      try {
        showFormal(await settle(await conversationApi.evaluate(input)), input.operation_id)
      } catch (cause) {
        const status = statusOf(cause)
        if ((status && status >= 400 && status < 500) || (cause instanceof OperationResolutionError && !cause.pending)) {
          confirmation = undefined
          submittedKey = undefined
          formalVersion = undefined
          saveState()
        }
        throw cause
      }
    }, submit)
  }

  async function startAgain(copy: boolean, evaluation?: EvaluationDetail) {
    await run('正在创建新草稿', async () => {
      const previous = draft.value
      const fields = evaluation ? Object.fromEntries(fieldKeys.map(key => [key, {
        state: 'value', value: evaluation[key], source: 'user'
      } satisfies DraftField])) : previous?.fields
      draft.value = await conversationApi.createDraft(copy ? fields : undefined, copy && !evaluation ? previous?.supplemental : undefined)
      draftID = draft.value.id
      if (!copy) entries.value = []
      hasActiveResult.value = false
      submittedKey = undefined
      formalVersion = undefined
      confirmation = undefined
      pendingTurn = undefined
      draftMessage.value = ''
      question.value = ''
      target.value = undefined
      lastTrialVersion.value = undefined
      if (trialState.value !== 'closed') trialState.value = 'idle'
      saveState()
    })
  }

  async function restore() {
    if (!draftID && !submittedKey && !pendingTurn) return
    await run('正在恢复估值草稿', async () => {
      let expired = false
      if (draftID) {
        try {
          draft.value = await conversationApi.getDraft(draftID)
        } catch (cause) {
          if (statusOf(cause) !== 404) throw cause
          expired = true
        }
      }
      if (submittedKey && !hasActiveResult.value) {
        try {
          showFormal(await settle(await conversationApi.getOperation(submittedKey)), submittedKey)
        } catch (cause) {
          if (statusOf(cause) !== 404) {
            if (cause instanceof OperationResolutionError && !cause.pending) {
              submittedKey = undefined
              formalVersion = undefined
              saveState()
            }
            throw cause
          }
          if (draft.value?.can_submit && formalVersion === draft.value.version) {
            confirmation = {
              operation_id: submittedKey,
              draft_id: draft.value.id,
              draft_version: draft.value.version,
              request: confirmedValues(draft.value.fields)
            }
          } else {
            submittedKey = undefined
            formalVersion = undefined
            saveState()
          }
        }
      }
      if (pendingTurn && (!expired || pendingTurn.kind === 'explanation')) {
        const turn = pendingTurn
        if (turn.acceptedID) {
          await resolveTurn(turn, () => conversationApi.getOperation(turn.acceptedID!), true)
        } else if (turn.kind === 'suggestion' && draft.value && turn.draft === draft.value.id) {
          const current = { ...draft.value, version: turn.version }
          await resolveTurn(turn, () => requestSuggestion(turn, current), true)
        } else if (turn.kind === 'explanation') {
          const { card, version } = turn.target
          await resolveTurn(turn, () => conversationApi.explain(card, version, turn.text, turn.key), true)
        }
      }
      if (expired) {
        expireDraft()
        error.value = '上次的车辆草稿已过期，可以开始新的评估。'
      }
    }, restore)
  }

  async function explain(current: ExplanationTarget, question: string) {
    let completed = false
    await run('正在解释选中的结果', async () => {
      let turn = pendingTurn
      if (turn?.kind !== 'explanation' || turn.text !== question || turn.target.version !== current.version ||
        JSON.stringify(turn.target.card) !== JSON.stringify(current.card)) {
        turn = { kind: 'explanation', key: crypto.randomUUID(), text: question, target: current }
        pendingTurn = turn
        entries.value.push({ kind: 'user', text: question })
      }
      const request = turn.acceptedID
        ? () => conversationApi.getOperation(turn.acceptedID!)
        : () => conversationApi.explain(current.card, current.version, question, turn.key)
      await resolveTurn(turn, request)
      completed = true
    }, () => explain(current, question))
    return completed
  }

  onMounted(restore)
  onBeforeUnmount(() => { active = false; turnController?.abort() })

  return {
    draft, entries, message, target, busy, slow, error, retry, editing, verifiedCount, canTrial, trialState,
    send, edit, undo, submit, startAgain, explain, canStop,
    stop: () => turnController?.abort(),
    recalculate: () => {
      const current = draft.value
      if (current && canTrial.value) return run('正在参考试算', () => tryEstimate(current, true))
    }
  }
}
