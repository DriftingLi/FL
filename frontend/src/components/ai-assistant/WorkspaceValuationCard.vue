<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { conversationApi, type ExplanationCard } from '@/api/valuation/conversation'
import type { ConversationOperation } from '@/api/generated/valuation'
import { useAIAssistantStore } from '@/stores/aiAssistant'
import { valuationWorkspaceRoute } from '@/config/aiWorkspace'
import ValuationResult from '@/pages/valuation/ValuationResult.vue'
import ValuationTrialCard from '@/pages/valuation/ValuationTrialCard.vue'
import { fieldKeys, fieldLabels, fieldSummary } from '@/pages/valuation/fields'

const props = defineProps<{ operationId: string }>()
const store = useAIAssistantStore()
const router = useRouter()
const loaded = ref<ConversationOperation>()
const missing = ref(false)
const operation = computed(() => store.valuationOperations[props.operationId] ?? loaded.value)
const trial = computed(() => operation.value?.result?.trial)
const patches = computed(() => operation.value?.result?.patches ?? {})
const patchKeys = computed(() => fieldKeys.filter(key => patches.value[key]))
const explanation = computed(() => {
  const result = operation.value?.explanation
  if (!result) return ''
  const facts = new Map(result.facts.map(fact => [fact.id, fact.value]))
  return result.template.replace(/\{\{([\w.]+)\}\}/g, (_, key: string) => String(facts.get(key) ?? '—'))
})

watch(() => props.operationId, async (id, _, onCleanup) => {
  loaded.value = undefined
  missing.value = false
  if (store.valuationOperations[id]) return
  let active = true
  onCleanup(() => { active = false })
  try {
    const result = await conversationApi.getOperation(id)
    if (active) {
      loaded.value = result
      store.valuationOperations[id] = result
    }
  } catch {
    if (active) missing.value = true
  }
}, { immediate: true })

function ask(card: ExplanationCard) {
  const current = operation.value
  if (!current) return
  store.valuationTarget = { card, version: current.draft_version, operationId: current.id }
  void router.push(valuationWorkspaceRoute())
}
</script>

<template>
  <ValuationResult v-if="operation?.evaluation"
    class="valuation-root mt-3" :evaluation="operation.evaluation" :busy="store.streaming"
    @explain="ask({ kind: 'formal', operation_id: operation.id, evaluation_id: operation.evaluation.id })" />
  <div v-else-if="operation?.result" class="mt-2 space-y-2">
    <dl v-if="patchKeys.length" class="grid gap-x-4 gap-y-1 rounded-card border border-line bg-canvas px-3 py-2 text-sm sm:grid-cols-2">
      <div v-for="key in patchKeys" :key="key" class="flex justify-between gap-3">
        <dt>{{ fieldLabels[key] }}</dt>
        <dd>{{ fieldSummary(key, patches[key]) }}</dd>
      </div>
    </dl>
    <ValuationTrialCard v-if="trial" :result="trial" :busy="store.streaming" :show-follow-up="!operation.result.questions.length"
      @explain="trial.snapshot_id && ask({ kind: 'trial', request_id: trial.request_id, snapshot_id: trial.snapshot_id })" />
    <p v-if="operation.result.questions[0]" class="text-sm text-ink-2">{{ operation.result.questions[0] }}</p>
    <router-link v-if="operation.result.intent === 'review'" :to="valuationWorkspaceRoute(true)" class="text-sm">打开车辆草稿核对</router-link>
  </div>
  <p v-else-if="explanation" class="mt-2 whitespace-pre-line rounded-card border border-line bg-canvas px-3 py-2 text-sm">{{ explanation }}</p>
  <p v-else-if="missing" class="text-sm text-ink-2">暂时无法读取这份估值卡片。</p>
</template>
