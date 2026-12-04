<script setup lang="ts">
import { ref } from 'vue'
import UiIcon from '@/components/ui/UiIcon.vue'
import UiButton from '@/components/ui/UiButton.vue'
import { conversationApi } from '@/api/valuation/conversation'
import { downloadBlob } from '@/composables/useReportDownload'
import type { EvaluationDetail } from '@/api/generated/valuation'
import { formatMoney } from './fields'

const props = defineProps<{ evaluation: EvaluationDetail; busy: boolean }>()
const emit = defineEmits<{ explain: [] }>()
const downloading = ref(false)
const downloadError = ref('')

async function download() {
  downloading.value = true
  downloadError.value = ''
  try {
    const blob = await conversationApi.downloadReport(props.evaluation.id)
    downloadBlob(blob, `整机残值评估-${props.evaluation.id}.pdf`)
  } catch {
    downloadError.value = '报告暂时无法下载，请重试。'
  } finally {
    downloading.value = false
  }
}
</script>

<template>
  <article class="result">
    <header>
      <UiIcon name="circle-check" :size="18" />
      <h3>正式评估</h3>
      <span>编号 {{ evaluation.id }}</span>
    </header>
    <div class="result-summary">
      <p>{{ evaluation.brand }} · {{ evaluation.vehicle_type }} · {{ evaluation.tonnage }} 吨</p>
      <strong class="price">{{ formatMoney(evaluation.estimated_value) }}</strong>
      <p>置信区间 {{ formatMoney(evaluation.confidence_low) }} – {{ formatMoney(evaluation.confidence_high) }}</p>
    </div>
    <details class="basis">
      <summary>查看评估依据</summary>
      <dl class="facts">
        <div><dt>基准原价</dt><dd>{{ formatMoney(evaluation.original_price) }}</dd></div>
        <div><dt>累计工时</dt><dd>{{ evaluation.usage_hours }} 小时</dd></div>
        <div><dt>出厂年份</dt><dd>{{ evaluation.factory_year }} 年</dd></div>
        <div><dt>公式版本</dt><dd>{{ evaluation.formula_version }}</dd></div>
      </dl>
      <ul v-if="evaluation.suggestions.length" class="recommendations">
        <li v-for="item in evaluation.suggestions" :key="item">{{ item }}</li>
      </ul>
    </details>
    <div class="actions">
      <UiButton icon="download" :loading="downloading" @click="download">下载 PDF 报告</UiButton>
      <UiButton variant="text" :disabled="busy" @click="emit('explain')">询问这份结果</UiButton>
    </div>
    <p v-if="downloadError" role="alert">{{ downloadError }}</p>
  </article>
</template>

<style scoped>
.result { display: grid; gap: var(--sp-4); min-width: 0; padding: var(--sp-4); border: 1px solid var(--color-border); border-radius: var(--radius-lg); overflow-wrap: anywhere; }
header, .actions { display: flex; align-items: center; gap: var(--sp-2); flex-wrap: wrap; }
header { font-weight: 700; }
header svg { color: var(--color-accent); }
header span { margin-inline-start: auto; color: var(--color-text-secondary); font-size: var(--text-xs); font-weight: 500; }
.result-summary { display: grid; gap: var(--sp-1); color: var(--color-text-secondary); font-size: var(--text-sm); }
.price { color: var(--color-text-primary); font-size: var(--text-3xl); font-family: var(--font-display); font-variant-numeric: tabular-nums; line-height: 1.2; }
.basis { border-top: 1px solid var(--color-border); padding-top: var(--sp-3); font-size: var(--text-sm); }
summary { cursor: pointer; }
.facts { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--sp-2); margin-top: var(--sp-3); }
dt { color: var(--color-text-secondary); }
dd { font-weight: 600; }
.recommendations { margin-top: var(--sp-3); padding-inline-start: var(--sp-5); list-style: disc; }
</style>
