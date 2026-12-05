import { AI_FEATURES } from './aiFeatures'
import { href } from './pages'

export const workspaceSessionKey = 'ai_workspace'
export const valuationFeatureKey = 'valuation_draft_suggest'

export function valuationWorkspaceRoute(openDraft = false) {
  return { ...href('ValuationConversation'), query: openDraft ? { draft: 'open' } : {} }
}

export function workspaceCapabilityLabel(key: string) {
  if (key === valuationFeatureKey) return '残值评估助手'
  return AI_FEATURES.find(item => item.key === key)?.title ?? '通用助手'
}
