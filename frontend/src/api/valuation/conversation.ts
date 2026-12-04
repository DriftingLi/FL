import { isAxiosError } from 'axios'
import { parseSSEEvent } from '@/api/aiAssistant'
import { getValidAccessToken } from '@/api/client'
import { getToken } from '@/utils/storage'
import type {
  Brand, ConditionRating, ConfigOption, ConversationOperation, DraftField, MastHeight,
  MastType, Series, Tonnage, TrialRequest, TrialResponse, ValuationChatTurnRequest, ValuationDraft, VehicleType
} from '@/api/generated/valuation'
import client from './client'

type FieldValue = string | number | boolean
export type DraftFields = Record<string, DraftField>
export interface EvaluationSubmission {
  operation_id: string
  draft_id: string
  draft_version: number
  request: Record<string, FieldValue>
  session_id?: number
}

export type ExplanationCard =
  | { kind: 'formal'; operation_id: string; evaluation_id: number }
  | { kind: 'trial'; request_id: string; snapshot_id: string }

const silent = { headers: { 'X-Silent': '1' } }
const valuationBase = (import.meta.env.VITE_API_BASE_URL || '/api').replace(/\/api$/, '') + '/api/valuation'

export type ValuationTurn = ValuationChatTurnRequest & { draft_id: string }

export class ValuationTurnError extends Error {
  constructor(message: string, readonly status: number) { super(message) }
}

export const conversationApi = {
  createDraft(fields: DraftFields = {}, supplemental: Record<string, unknown> = {}) {
    return client.post<ValuationDraft>('/conversation/drafts', { fields, supplemental }, silent)
  },

  getDraft(id: string) {
    return client.get<ValuationDraft>(`/conversation/drafts/${encodeURIComponent(id)}`, silent)
  },

  workspaceDraft(sessionId: number, reset = false) {
    return client.post<ValuationDraft>('/conversation/workspace-draft', { session_id: sessionId, reset }, silent)
  },

  async turn(input: ValuationTurn, status: (text: string) => void, signal: AbortSignal): Promise<ConversationOperation> {
    const hadToken = !!getToken()
    const token = hadToken ? await getValidAccessToken() : null
    if (input.session_id && !token) throw new ValuationTurnError('登录已过期，请登录后重试。', 401)
    const response = await fetch(valuationBase + '/conversation/turns', {
      method: 'POST', signal,
      headers: {
        'Content-Type': 'application/json', Accept: 'text/event-stream',
        ...(token ? { Authorization: 'Bearer ' + token } : {})
      },
      body: JSON.stringify(input)
    })
    if (!response.ok || !response.body) {
      const detail = await response.json().catch(() => undefined)
      throw new ValuationTurnError(detail?.message || '估值请求未完成，请重试', response.status)
    }
    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ''
    try {
      for (;;) {
        const { value, done } = await reader.read()
        if (done) throw new Error('连接中断，请重试查看估值结果')
        buffer += decoder.decode(value, { stream: true })
        let end: number
        while ((end = buffer.indexOf('\n\n')) >= 0) {
          const frame = parseSSEEvent(buffer.slice(0, end))
          buffer = buffer.slice(end + 2)
          if (frame?.event === 'status') status(frame.data.text)
          if (frame?.event === 'error') throw new Error(frame.data.message)
          if (frame?.event === 'done') return frame.data as ConversationOperation
        }
      }
    } finally {
      await reader.cancel().catch(() => {})
    }
  },

  updateDraft(draft: ValuationDraft, fields: DraftFields, supplemental?: Record<string, unknown>) {
    return client.patch<ValuationDraft>(`/conversation/drafts/${encodeURIComponent(draft.id)}`, {
      base_version: draft.version, fields, supplemental
    }, silent)
  },

  undo(draft: ValuationDraft) {
    return client.post<ValuationDraft>(`/conversation/drafts/${encodeURIComponent(draft.id)}/undo`, {
      base_version: draft.version
    }, silent)
  },

  suggest(draft: ValuationDraft, text: string, operation_id: string) {
    return client.post<ConversationOperation>(`/conversation/drafts/${encodeURIComponent(draft.id)}/suggestions`, {
      base_version: draft.version, text, operation_id
    }, silent)
  },

  getOperation(id: string) {
    return client.get<ConversationOperation>(`/conversation/operations/${encodeURIComponent(id)}`, silent)
  },

  evaluate(input: EvaluationSubmission) {
    return client.post<ConversationOperation>('/conversation/operations', input, silent)
  },

  explain(card: ExplanationCard, draft_version: number, question: string, operation_id: string,
    workspace?: { session_id: number; source_operation_id: string }) {
    return client.post<ConversationOperation>('/conversation/explanations', {
      card, draft_version, question, operation_id, ...workspace
    }, silent)
  },

  async trial(input: TrialRequest) {
    try {
      return await client.post<TrialResponse>('/trials', input, silent)
    } catch (error) {
      if (isAxiosError<{ data?: TrialResponse }>(error) && error.response?.status === 403 && error.response.data?.data) {
        return error.response.data.data
      }
      throw error
    }
  },

  downloadReport(id: number) {
    return client.get<Blob>(`/evaluations/${id}/report`, { ...silent, responseType: 'blob', timeout: 65_000 })
  }
}

export interface DictionaryOption {
  value: string | number
  label: string
}

function named(items: Array<{ name: string }>): DictionaryOption[] {
  return items.map(({ name }) => ({ value: name, label: name }))
}

function places(items: string[]): DictionaryOption[] {
  return items.map(name => ({ value: name, label: name }))
}

type CatalogParams = Partial<Record<'brand' | 'vehicle_type' | 'series' | 'tonnage' | 'config_type' | 'mast_type' | 'province', FieldValue>>

export const valuationDictionaries = {
  brand: async () => named(await client.get<Brand[]>('/dictionaries/brands', silent)),
  vehicle_type: async ({ brand }: CatalogParams) =>
    named(await client.get<VehicleType[]>('/dictionaries/vehicle-types', { ...silent, params: { brand } })),
  series: async ({ brand, vehicle_type }: CatalogParams) =>
    named(await client.get<Series[]>('/dictionaries/series', { ...silent, params: { brand, vehicle_type } })),
  tonnage: async ({ brand, vehicle_type, series }: CatalogParams) =>
    (await client.get<Tonnage[]>('/dictionaries/tonnages', { ...silent, params: { brand, vehicle_type, series } }))
      .map(({ value }) => ({ value, label: `${value} 吨` })),
  config_type: async ({ brand, vehicle_type, series, tonnage }: CatalogParams) =>
    named(await client.get<ConfigOption[]>('/dictionaries/config-types', { ...silent, params: { brand, vehicle_type, series, tonnage } })),
  mast_type: async ({ brand, vehicle_type, series, tonnage, config_type }: CatalogParams) =>
    named(await client.get<MastType[]>('/dictionaries/mast-types', { ...silent, params: { brand, vehicle_type, series, tonnage, config_type } })),
  mast_height_mm: async ({ brand, vehicle_type, series, tonnage, config_type, mast_type }: CatalogParams) =>
    (await client.get<MastHeight[]>('/dictionaries/mast-heights', { ...silent, params: { brand, vehicle_type, series, tonnage, config_type, mast_type } }))
      .map(({ value_mm }) => ({ value: value_mm, label: value_mm ? `${value_mm} 毫米` : '无' })),
  province: async () => places(await client.get<string[]>('/dictionaries/provinces', silent)),
  city: async ({ province }: CatalogParams) =>
    places(await client.get<string[]>('/dictionaries/cities', { ...silent, params: { province } })),
  condition_rating: async () =>
    (await client.get<ConditionRating[]>('/dictionaries/condition-ratings', silent))
      .map(({ rating, label }) => ({ value: rating, label }))
}
