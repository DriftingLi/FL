import type { IconName } from '@/icons/registry'
import type { AI_AGENTS } from './aiFeatures'

// AI 智能体前端展示数据（手写维护）：大厅入口卡的图标与示例问句。
// 智能体清单本身是生成物（后端 agents.go → aiFeatures.ts 的 AI_AGENTS），本文件只补展示面；
// 键集合由生成物派生（Record<AIAgentKey, …>），后端新增智能体而这里没补时 vue-tsc 报缺键。
export type AIAgentKey = (typeof AI_AGENTS)[number]['key']

export interface AIAgentUIDescriptor {
  /** 大厅入口卡的图标（注册表语义名） */
  icon: IconName
  /** 大厅入口卡上的示例问句：点击后进入该智能体并预填输入框（不自动发送） */
  examples: string[]
}

export const aiAgentUI: Record<AIAgentKey, AIAgentUIDescriptor> = {
  valuation: {
    icon: 'tag',
    examples: [
      '合力 3 吨柴油叉车，2020 年出厂，累计 6200 小时',
      '杭叉 2.5 吨电动叉车，年份大约是 2019 到 2021 年'
    ]
  },
  general: {
    icon: 'sparkles',
    examples: [
      '叉车日常检查项目有哪些？',
      '液压系统压力不足的常见原因？'
    ]
  },
  diagnosis: {
    icon: 'briefcase-medical',
    examples: [
      '电动叉车行驶正常，但货叉起升无反应，应该先检查什么？',
      '仪表报故障码，整车无法启动怎么排查？'
    ]
  }
}
