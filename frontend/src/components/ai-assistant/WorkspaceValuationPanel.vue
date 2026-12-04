<script setup lang="ts">
import { ref, watch } from 'vue'
import UiButton from '@/components/ui/UiButton.vue'
import UiDialog from '@/components/ui/UiDialog.vue'
import ValuationDraftPanel from '@/pages/valuation/ValuationDraftPanel.vue'
import { confirmedValues, fieldKeys, fieldLabels, fieldSummary, type FieldKey } from '@/pages/valuation/fields'
import { conversationApi, type EvaluationSubmission } from '@/api/valuation/conversation'
import type { DraftField, ValuationDraft } from '@/api/generated/valuation'
import { useAIAssistantStore } from '@/stores/aiAssistant'
import { valuationFeatureKey } from '@/config/aiWorkspace'

const open = defineModel<boolean>({ default: false })
const store = useAIAssistantStore()
const loading = ref(false)
const issue = ref('')
const review = ref<ValuationDraft>()
const reviewing = ref(false)
let confirmation: EvaluationSubmission | undefined

async function run(work: () => Promise<void>) {
  if (loading.value || store.streaming) return
  loading.value = true
  issue.value = ''
  try {
    await work()
  } catch (error) {
    issue.value = error instanceof Error ? error.message : '暂时无法更新草稿，请重试。'
  } finally {
    loading.value = false
  }
}

watch(open, value => {
  if (value && !store.vehicle && store.currentSessionId) void run(async () => { await store.loadVehicle() })
}, { immediate: true })

watch(() => store.currentSessionId, () => {
  reviewing.value = false
  if (open.value && !store.vehicle && store.currentSessionId) void run(async () => { await store.loadVehicle() })
})

async function save(key: FieldKey, value: DraftField) {
  let recalculate = false
  await run(async () => {
    const current = store.vehicle ?? await store.loadVehicle()
    const session = store.currentSessionId
    const next = await conversationApi.updateDraft(current, { [key]: value })
    if (session === store.currentSessionId) {
      store.vehicle = next
      recalculate = Object.values(store.valuationOperations).some(operation =>
        operation.draft_id === next.id && !!operation.result?.trial?.interval)
    }
  })
  if (recalculate) {
    store.valuationTarget = undefined
    await store.send('按当前车辆资料重新试算。', { featureKey: valuationFeatureKey })
  }
}

function openReview() {
  if (!store.vehicle?.can_submit) return
  review.value = store.vehicle
  reviewing.value = true
}

async function submit() {
  const current = review.value
  if (!current) return
  if (store.vehicle?.id !== current.id || store.vehicle.version !== current.version) {
    reviewing.value = false
    issue.value = '草稿已更新，请重新核对。'
    return
  }
  await run(async () => {
    if (confirmation?.draft_id !== current.id || confirmation.draft_version !== current.version) {
      confirmation = {
        operation_id: `workspace-${current.id}-${current.version}`, draft_id: current.id, draft_version: current.version,
        session_id: store.currentSessionId ?? undefined, request: confirmedValues(current.fields),
      }
    }
    const session = store.currentSessionId
    const result = await conversationApi.evaluate(confirmation)
    if (result.status !== 'succeeded') throw new Error('请重试查看本次正式评估。')
    if (session === store.currentSessionId) store.publishValuationResult(result)
    reviewing.value = false
  })
}
</script>

<template>
  <div v-if="open" class="valuation-root flex min-h-0 w-[340px] flex-col border-l border-line bg-panel max-[820px]:fixed max-[820px]:inset-y-0 max-[820px]:right-0 max-[820px]:z-40 max-[820px]:w-full">
    <div class="flex items-center justify-between gap-2 border-b border-line px-4 py-2">
      <UiButton size="small" :disabled="loading || store.streaming" @click="run(async () => { await store.loadVehicle(true) })">新建估值</UiButton>
      <UiButton size="small" variant="text" @click="open = false">关闭草稿</UiButton>
    </div>
    <p v-if="issue" class="px-4 py-2 text-sm" role="alert">{{ issue }}</p>
    <ValuationDraftPanel class="min-h-0 flex-1 [--panel-padding:16px] [--panel-heading-height:48px]"
      :draft="store.vehicle" :count="Object.keys(confirmedValues(store.vehicle?.fields ?? {})).length"
      :locked="store.vehicle?.status === 'submitted'" :busy="loading || store.streaming"
      @save="save" @review="openReview" @undo="run(async () => { if (store.vehicle) store.vehicle = await conversationApi.undo(store.vehicle) })" />
    <UiDialog v-model="reviewing" title="确认本次评估的车辆资料" confirm-text="确认生成正式评估"
      :confirm-loading="loading" :close-on-click-modal="!loading" @confirm="submit">
      <dl v-if="review" class="grid gap-2 sm:grid-cols-2">
        <div v-for="key in fieldKeys" :key="key" class="flex justify-between gap-3 rounded-ctl bg-canvas p-2 text-sm">
          <dt>{{ fieldLabels[key] }}</dt><dd>{{ fieldSummary(key, review.fields[key]) }}</dd>
        </div>
      </dl>
      <p v-if="issue" role="alert" class="mt-2">{{ issue }}</p>
    </UiDialog>
  </div>
</template>
