<template>
  <ChatPageShell
    logo-sub="AI 叉车助手 · HRWAI"
    :login-redirect="route.fullPath"
    :welcome-icon="'message-circle'"
    :welcome-title="estimating ? '描述叉车，查看参考估值' : '叉车问题，随时问'"
    :suggestions="estimating ? valuationExamples : suggestions"
    enable-rename
    :raised-input="!estimating"
    :input-placeholder="estimating ? '描述车辆或询问估值' : undefined"
    :can-send="draftReady"
    v-model:input-text="inputText"
    @send="handleSend"
    @suggest="useSuggestion"
    @new-session="handleNewSession"
  >
    <!-- 输入框上方：专项功能胶囊工具栏（方案 B；空态随输入框居中，有消息沉底跟随） -->
    <template #input-toolbar>
      <div class="flex flex-wrap items-center gap-x-3 pb-2">
        <WorkspaceCapabilitySelect />
        <UiButton v-if="estimating" size="small" variant="text" @click="showDraft = !showDraft">车辆草稿</UiButton>
      </div>
      <div v-if="estimating && store.valuationTarget" class="flex items-center gap-2 pb-2 text-sm text-ink-2">
        <span>正在追问所选估值结果</span>
        <UiButton size="small" variant="text" :disabled="store.streaming" @click="store.valuationTarget = undefined">结束追问</UiButton>
      </div>
    </template>
    <template #workspace-panel><WorkspaceValuationPanel v-if="estimating && !store.viewingLegacySession" v-model="showDraft" /></template>

    <!-- 输入区差异内容：双模式下拉框 -->
    <template #input-footer-left>
      <UiSelect
        v-if="!estimating"
        v-model="selectedMode"
        size="small"
        :disabled="store.streaming"
        class="mode-select"
        style="width: 112px"
        :options="[
          { label: '普通模式', value: 'normal', disabled: !store.modeModels.normal },
          { label: '专家模式', value: 'expert', disabled: !store.modeModels.expert }
        ]"
      />
    </template>

    <!-- 输入区差异内容：模式未绑定提示 -->
    <template #input-extra>
      <div v-if="!estimating && isModeUnavailable" class="model-warning">
        通用对话暂不可用（平台模型未配置）；可改用上方「智能维修诊断」等专项功能，或联系管理员在“AI 配置”中绑定
      </div>
    </template>
  </ChatPageShell>
</template>

<script setup lang="ts">
// 通用 AI 助手主页（#398）：壳（顶栏/侧栏/消息/输入/滚底）收敛进 ChatPageShell，
// 本页仅保留双模式选择与会话重命名启用等页面差异。
import { ref, computed, watch } from 'vue'
import { useRoute } from 'vue-router'
import { ElMessage } from 'element-plus'
import ChatPageShell from '@/components/ai-assistant/ChatPageShell.vue'
import UiButton from '@/components/ui/UiButton.vue'
import UiSelect from '@/components/ui/UiSelect.vue'
import WorkspaceCapabilitySelect from '@/components/ai-assistant/WorkspaceCapabilitySelect.vue'
import WorkspaceValuationPanel from '@/components/ai-assistant/WorkspaceValuationPanel.vue'
import { useAIAssistantStore } from '@/stores/aiAssistant'
import { valuationFeatureKey } from '@/config/aiWorkspace'

const store = useAIAssistantStore()
const route = useRoute()
const estimating = computed(() => route.query.capability === 'valuation')
const showDraft = ref(false)
const valuationExamples = ['合力 3 吨柴油叉车，2020 年出厂，累计 6200 小时', '杭叉 2.5 吨电动叉车，年份大约是 2019 到 2021 年']

// 输入文本是页面 UI 态（#1104 有意不搬进 store）；draftReady 只表达「草稿就绪」，
// store 侧闸门（无在飞轮次）由壳合成，Enter 与发送按钮读同一判据。
const inputText = ref('')
const draftReady = computed(() => !!inputText.value.trim())

const selectedMode = computed({
  get: () => store.selectedMode,
  set: (v: 'normal' | 'expert') => store.selectMode(v)
})
const isModeUnavailable = computed(() => {
  const m = store.selectedMode
  if (m === 'normal') return !store.modeModels.normal
  if (m === 'expert') return !store.modeModels.expert
  return !store.modeModels.normal && !store.modeModels.expert
})

const suggestions = [
  '叉车日常检查项目有哪些？',
  '电动叉车电池续航下降怎么排查？',
  '液压系统压力不足的常见原因？',
  '叉车季度保养项目有哪些？'
]

async function handleSend() {
  const text = inputText.value.trim()
  if (!text) return
  // 发送编排与终态都在 store（#1104）：失败/中断走 store.lastTurnError，由壳渲染重试入口。
  // 清空即「已提交」；前置校验拒绝时把问题还给输入框，并把可执行原因告诉用户（#1061）。
  inputText.value = ''
  try {
    await store.send(text)
  } catch (e: any) {
    inputText.value = text
    ElMessage.warning(e?.message || '发送失败，请稍后再试')
  }
}

function useSuggestion(text: string) {
  inputText.value = text
  handleSend()
}

// 只切本地草稿态：会话在首次发消息时才创建（避免没说话就产生空历史）
function handleNewSession() {
  store.startDraft()
}

watch(() => [estimating.value, route.query.draft] as const, ([valuation, draft]) => {
  if (valuation && draft === 'open') showDraft.value = true
  if (!valuation) showDraft.value = false
  void store.initWorkspace(valuation ? valuationFeatureKey : 'ai_assistant')
}, { immediate: true })
</script>

<style scoped>
/* 模式未绑定提示（限免角标已收敛进 UiCapsule 组件） */
.model-warning {
  text-align: center;
  font-size: var(--text-xs);
  color: var(--color-warning-strong);
  margin-top: 8px;
}
</style>
