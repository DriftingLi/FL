import { isAxiosError } from 'axios'
import type {
  Brand, ConditionRating, ConfigOption, ConversationOperation, DraftField, MastHeight,
  MastType, Series, Tonnage, TrialRequest, TrialResponse, ValuationDraft, VehicleType
} from '@/api/generated/valuation'
import client from './client'

type FieldValue = string | number | boolean
export type DraftFields = Record<string, DraftField>
export interface EvaluationSubmission {
  operation_id: string
  draft_id: string
  draft_version: number
  request: Record<string, FieldValue>
}

export type ExplanationCard =
  | { kind: 'formal'; operation_id: string; evaluation_id: number }
  | { kind: 'trial'; request_id: string; snapshot_id: string }

const silent = { headers: { 'X-Silent': '1' } }

export const conversationApi = {
  createDraft(fields: DraftFields = {}, supplemental: Record<string, unknown> = {}) {
    return client.post<ValuationDraft>('/conversation/drafts', { fields, supplemental }, silent)
  },

  getDraft(id: string) {
    return client.get<ValuationDraft>(`/conversation/drafts/${encodeURIComponent(id)}`, silent)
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

  explain(card: ExplanationCard, draft_version: number, question: string, operation_id: string) {
    return client.post<ConversationOperation>('/conversation/explanations', {
      card, draft_version, question, operation_id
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
