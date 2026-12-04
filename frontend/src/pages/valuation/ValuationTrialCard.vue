<script setup lang="ts">
import UiButton from '@/components/ui/UiButton.vue'
import type { TrialResponse } from '@/api/generated/valuation'
import { fieldLabels, formatMoney, type FieldKey } from './fields'

withDefaults(defineProps<{ result: TrialResponse; busy: boolean; showFollowUp?: boolean }>(), { showFollowUp: true })
const emit = defineEmits<{ explain: [] }>()

function missingLabel(key: string) {
  return Object.hasOwn(fieldLabels, key) ? fieldLabels[key as FieldKey] : undefined
}
</script>

<template>
  <article class="grid min-w-0 gap-3 rounded-card border border-line p-4" aria-label="参考试算">
    <h3 class="font-semibold">参考试算</h3>
    <template v-if="result.interval">
      <strong class="text-xl tabular-nums">{{ formatMoney(result.interval.min) }} – {{ formatMoney(result.interval.max) }}</strong>
      <details v-if="result.assumptions.length || result.candidates.length" class="text-sm text-ink-2">
        <summary class="cursor-pointer">查看试算依据</summary>
        <ul class="list-disc pl-5">
          <li v-for="assumption in result.assumptions" :key="assumption">{{ assumption }}</li>
          <li v-for="candidate in result.candidates" :key="candidate.id">
            {{ candidate.brand }} · {{ candidate.series }} · {{ candidate.config_type }}
          </li>
        </ul>
      </details>
      <UiButton v-if="result.snapshot_id" variant="text" class="justify-self-start" :disabled="busy" @click="emit('explain')">询问这份结果</UiButton>
    </template>
    <p v-else class="text-sm text-ink-2">{{ result.message || '请补充资料后再试算。' }}</p>
    <p v-if="showFollowUp && result.missing_fields.some(missingLabel)" class="text-sm text-ink-2">
      优先补充 {{ result.missing_fields.map(missingLabel).find(Boolean) }}
    </p>
  </article>
</template>
