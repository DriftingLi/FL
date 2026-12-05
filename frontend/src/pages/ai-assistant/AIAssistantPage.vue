<template>
  <ChatPageShell
    logo-sub="残值评估助手"
    :back-link-to="href('AIAssistant')"
    back-link-text="返回大厅"
    :login-redirect="route.fullPath"
    :welcome-icon="'message-circle'"
    welcome-title="描述叉车，查看参考估值"
    :suggestions="valuationExamples"
    enable-rename
    dock-input
    input-placeholder="描述车辆或询问估值"
    :can-send="draftReady"
    v-model:input-text="inputText"
    @send="handleSend"
    @suggest="useSuggestion"
    @new-session="handleNewSession"
  >
    <!-- 输入框上方：专项功能胶囊工具栏（方案 B；空态随输入框居中，有消息沉底跟随） -->
    <template #input-toolbar>
      <div class="flex flex-wrap items-center gap-x-3 pb-2">
        <UiButton size="small" variant="text" @click="showDraft = !showDraft">车辆草稿</UiButton>
      </div>
      <div v-if="store.valuationTarget" class="flex items-center gap-2 pb-2 text-sm text-ink-2">
        <span>正在追问所选估值结果</span>
        <UiButton size="small" variant="text" :disabled="store.streaming" @click="store.valuationTarget = undefined">结束追问</UiButton>
      </div>
    </template>
    <template #workspace-panel><WorkspaceValuationPanel v-model="showDraft" /></template>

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
import { href } from '@/config/pages'
import WorkspaceValuationPanel from '@/components/ai-assistant/WorkspaceValuationPanel.vue'
import { useAIAssistantStore } from '@/stores/aiAssistant'
import { valuationFeatureKey } from '@/config/aiWorkspace'
import { aiAgentUI } from '@/config/aiAgentUI'

const store = useAIAssistantStore()
const route = useRoute()
const showDraft = ref(false)
const valuationExamples = aiAgentUI.valuation.examples

// 输入文本是页面 UI 态（#1104 有意不搬进 store）；draftReady 只表达「草稿就绪」，
// store 侧闸门（无在飞轮次）由壳合成，Enter 与发送按钮读同一判据。
const inputText = ref('')
const draftReady = computed(() => !!inputText.value.trim())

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

watch(() => route.query.draft, draft => {
  if (draft === 'open') showDraft.value = true
}, { immediate: true })

// 大厅示例问句（?prompt=）：只预填输入框，由用户自己按发送
watch(() => route.query?.prompt, prompt => {
  if (typeof prompt === 'string' && prompt) inputText.value = prompt
}, { immediate: true })

void store.initWorkspace(valuationFeatureKey)
</script>
