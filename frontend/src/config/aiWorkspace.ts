import { AI_FEATURES } from './aiFeatures'
import { href } from './pages'

export const workspaceSessionKey = 'ai_workspace'
export const valuationFeatureKey = 'valuation_draft_suggest'

export function valuationWorkspaceRoute(openDraft = false) {
  return { ...href('AIAssistant'), query: openDraft ? { capability: 'valuation', draft: 'open' } : { capability: 'valuation' } }
}

export const workspaceCapabilities = [
  { key: 'ai_assistant', label: '通用助手', route: href('AIAssistant') },
  ...AI_FEATURES.map(feature => ({
    key: feature.key, label: feature.title,
    route: href('AIAssistantFeature', { featureKey: feature.routePath.split('/').at(-1)! }),
  })),
  { key: valuationFeatureKey, label: '车辆估值', route: valuationWorkspaceRoute() },
]

export function workspaceCapabilityLabel(key: string) {
  return key === workspaceSessionKey ? '工作台会话' : workspaceCapabilities.find(item => item.key === key)?.label ?? '通用助手'
}
