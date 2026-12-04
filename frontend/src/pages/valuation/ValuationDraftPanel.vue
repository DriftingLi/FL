<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import UiButton from '@/components/ui/UiButton.vue'
import UiIcon from '@/components/ui/UiIcon.vue'
import { valuationDictionaries, type DictionaryOption } from '@/api/valuation/conversation'
import type { DraftField, ValuationDraft } from '@/api/generated/valuation'
import {
  booleanOptions, confirmedValues, fieldGroups, fieldKeys, fieldLabels, fieldSummary, formatValue,
  numericFields, readValue, type FieldKey, type FieldValue
} from './fields'

const props = defineProps<{ draft?: ValuationDraft; count: number; locked: boolean; busy: boolean }>()
const emit = defineEmits<{ save: [key: FieldKey, value: DraftField]; undo: []; review: [] }>()

const selected = ref<FieldKey>()
const text = ref<string | number>('')
const range = ref(false)
const rangeEnd = ref<string | number>('')
const options = ref<DictionaryOption[]>([])
const optionState = ref<'ready' | 'loading' | 'error'>('ready')
const entries = computed(() => confirmedValues(props.draft?.fields ?? {}))

function field(key: FieldKey) {
  return props.draft?.fields[key]
}

function open(key: FieldKey) {
  if (selected.value === key) {
    selected.value = undefined
    return
  }
  const current = field(key)
  const value = readValue(current)
  range.value = current?.state === 'range'
  text.value = value === undefined ? String(current?.range?.min ?? '') : String(value)
  rangeEnd.value = String(current?.range?.max ?? '')
  selected.value = key
}

async function openField(key: FieldKey) {
  const button = document.getElementById(`valuation-field-${key}`)
  const group = button?.closest('details')
  if (group) group.open = true
  if (selected.value !== key) open(key)
  await nextTick()
  button?.focus({ preventScroll: true })
  button?.scrollIntoView({ block: 'nearest' })
}

defineExpose({ openField })

function commit(key: FieldKey, value: FieldValue) {
  emit('save', key, { state: 'value', value, source: 'user' })
}

function commitInput(key: FieldKey) {
  const value = String(text.value).trim()
  if (!value) return
  if (range.value) {
    const min = Number(value)
    const upper = String(rangeEnd.value).trim()
    const max = Number(upper)
    if (!upper || min > max) return
    emit('save', key, { state: 'range', range: { min, max }, source: 'user' })
    return
  }
  commit(key, numericFields[key] ? Number(value) : value)
}

watch(() => props.draft?.version, () => { selected.value = undefined })
watch(() => props.draft?.id, () => { selected.value = undefined })
watch([selected, entries], async ([key, params], _previous, onCleanup) => {
  options.value = []
  optionState.value = 'ready'
  if (!key || !Object.hasOwn(valuationDictionaries, key) || (key === 'city' && !params.province)) return
  let current = true
  onCleanup(() => { current = false })
  optionState.value = 'loading'
  try {
    const load = valuationDictionaries[key as keyof typeof valuationDictionaries]
    const choices = await load(params)
    if (current) {
      options.value = choices
      optionState.value = 'ready'
    }
  } catch {
    if (current) optionState.value = 'error'
  }
})
</script>

<template>
  <aside id="valuation-draft" class="draft-panel" tabindex="-1" aria-labelledby="valuation-draft-title">
    <header class="draft-header">
      <div class="draft-heading">
        <h2 id="valuation-draft-title"><UiIcon name="clipboard-list" :size="18" /> 车辆草稿</h2>
        <span>已填写 {{ count }} / {{ fieldKeys.length }}</span>
      </div>
      <progress :value="count" :max="fieldKeys.length" aria-label="已填写的车辆资料" />
      <slot name="status" />
    </header>

    <div class="draft-fields">
      <details v-for="(group, index) in fieldGroups" :key="group.label" class="field-group" :open="index === 0">
        <summary>
          {{ group.label }}
          <UiIcon name="chevron-down" :size="16" />
        </summary>
        <div v-for="key in group.keys" :key="key" class="field">
          <button
            :id="`valuation-field-${key}`" type="button" class="field-toggle" :aria-expanded="selected === key"
            :aria-label="fieldLabels[key] + '，' + fieldSummary(key, field(key))"
            :disabled="locked || busy" @click="open(key)"
          >
            <span>{{ fieldLabels[key] }}</span>
            <strong :data-state="field(key)?.state">{{ fieldSummary(key, field(key)) }}</strong>
            <UiIcon name="pencil" :size="13" />
          </button>
          <div v-if="selected === key" class="field-editor">
            <form v-if="!booleanOptions[key]" class="field-form" @submit.prevent="commitInput(key)">
              <div class="field-inputs">
                <input
                  v-model="text" :aria-label="fieldLabels[key] + (range ? '下限' : '')"
                  :type="numericFields[key] ? 'number' : 'text'"
                  :min="numericFields[key]?.min" :max="numericFields[key]?.max" :step="numericFields[key]?.step"
                  :maxlength="numericFields[key] ? undefined : 120" required
                />
                <input
                  v-if="range" v-model="rangeEnd" type="number" :aria-label="fieldLabels[key] + '上限'"
                  :min="text ? Number(text) : numericFields[key]?.min"
                  :max="numericFields[key]?.max" :step="numericFields[key]?.step" required
                />
              </div>
              <UiButton size="small" native-type="submit" :disabled="busy">保存</UiButton>
            </form>
            <label v-if="key === 'factory_year' || key === 'tonnage' || key === 'usage_hours' || key === 'mast_height_mm' || key === 'sale_year'" class="range-choice">
              <input v-model="range" type="checkbox" :disabled="busy" /> 只知道范围
            </label>
            <p v-if="optionState === 'loading'" role="status">正在加载目录</p>
            <p v-if="optionState === 'error'" role="status">目录暂时不可用，可以直接输入。</p>
            <div class="field-choices">
              <template v-if="booleanOptions[key] && !field(key)?.candidates?.length">
                <UiButton size="small" :aria-label="fieldLabels[key] + '，' + booleanOptions[key]?.[0]" :disabled="busy" @click="commit(key, true)">{{ booleanOptions[key]?.[0] }}</UiButton>
                <UiButton size="small" :aria-label="fieldLabels[key] + '，' + booleanOptions[key]?.[1]" :disabled="busy" @click="commit(key, false)">{{ booleanOptions[key]?.[1] }}</UiButton>
              </template>
              <UiButton
                v-for="(candidate, candidateIndex) in field(key)?.candidates ?? []"
                :key="candidate.id ?? candidateIndex" size="small" :disabled="busy"
                :aria-label="candidate.label === '当前确认值' ? `${candidate.label} ${formatValue(key, candidate.value as FieldValue)}` : candidate.label ?? formatValue(key, candidate.value as FieldValue)"
                @click="commit(key, candidate.value as FieldValue)"
              >{{ candidate.label === '当前确认值' ? `${candidate.label} · ${formatValue(key, candidate.value as FieldValue)}` : candidate.label ?? formatValue(key, candidate.value as FieldValue) }}</UiButton>
              <UiButton variant="text" size="small" :disabled="busy" @click="emit('save', key, { state: 'unknown', source: 'user' })">暂不清楚</UiButton>
            </div>
            <label v-if="options.length" class="field-directory">
              从目录选择
              <select
                :aria-label="'从目录选择' + fieldLabels[key]" :value="''" :disabled="busy"
                @change="commit(key, options[Number(($event.target as HTMLSelectElement).value)]!.value)"
              >
                <option value="" disabled>请选择</option>
                <option v-for="(option, optionIndex) in options" :key="option.value" :value="optionIndex">{{ option.label }}</option>
              </select>
            </label>
          </div>
        </div>
      </details>
    </div>
    <div v-if="!locked" class="draft-actions">
      <UiButton v-if="draft?.can_undo" variant="text" size="small" :disabled="busy" @click="emit('undo')">撤销修改</UiButton>
      <UiButton variant="primary" :disabled="busy || !draft?.can_submit" @click="emit('review')">核对并评估</UiButton>
    </div>
  </aside>
</template>

<style scoped>
.draft-panel { display: flex; flex-direction: column; min-width: 0; min-height: 0; }
.draft-header, .draft-actions { flex: none; }
.draft-heading, .draft-heading h2, summary { display: flex; align-items: center; gap: var(--sp-2); }
.draft-heading { min-height: calc(var(--panel-heading-height) - 2px); justify-content: space-between; padding-inline: var(--panel-padding); }
.draft-heading h2 { font-size: var(--text-base); font-weight: 650; }
.draft-heading svg, summary svg { color: var(--color-text-tertiary); flex: none; }
.draft-heading span { color: var(--color-text-secondary); font-size: var(--text-xs); font-variant-numeric: tabular-nums; }
progress { appearance: none; display: block; width: 100%; height: 2px; border: 0; background: var(--color-border); }
progress::-webkit-progress-bar { background: var(--color-border); }
progress::-webkit-progress-value { background: var(--color-brand-600); }
progress::-moz-progress-bar { background: var(--color-brand-600); }
.draft-fields { flex: 1; min-height: 0; overflow: auto; overscroll-behavior: contain; padding: var(--sp-2) var(--panel-padding) var(--sp-4); }
.field-group + .field-group { border-top: 1px solid var(--color-border); }
.field-group[open] { padding-bottom: var(--sp-2); }
summary { justify-content: space-between; min-height: 44px; cursor: pointer; list-style: none; font-size: var(--text-sm); font-weight: 650; }
summary::-webkit-details-marker { display: none; }
details[open] summary > svg { transform: rotate(180deg); }
.field + .field { border-top: 1px solid var(--color-border-light); }
.field-toggle { display: grid; grid-template-columns: 6em minmax(0, 1fr) 14px; gap: var(--sp-2); align-items: center; text-align: start; width: 100%; min-height: 38px; padding: var(--sp-1) var(--sp-2); border-radius: var(--radius-md); font-size: var(--text-sm); color: var(--color-text-secondary); background: transparent; }
.field-toggle:not(:disabled):hover, .field-toggle[aria-expanded='true'] { background: var(--color-bg-page); }
.field-toggle svg { color: var(--color-text-tertiary); }
.field-toggle:disabled svg { visibility: hidden; }
.field-toggle strong { color: var(--color-text-tertiary); font-weight: 400; overflow-wrap: anywhere; text-align: end; }
.field-toggle strong:is([data-state='value'], [data-state='range']) { color: var(--color-text-primary); font-weight: 600; }
.field-toggle strong[data-state='candidate'] { color: var(--color-brand-600); font-weight: 600; }
.field-editor { display: grid; gap: var(--sp-2); margin-bottom: var(--sp-2); padding: var(--sp-3); background: var(--color-bg-page); border: 1px solid var(--color-border); border-radius: var(--radius-md); font-size: var(--text-sm); }
.field-form, .field-inputs, .field-choices, .draft-actions { display: flex; align-items: center; gap: var(--sp-2); }
.field-inputs { flex: 1; min-width: 0; }
.field-inputs input, select { min-width: 0; width: 100%; padding: var(--sp-2); border: 1px solid var(--color-border-strong); border-radius: var(--radius-md); color: var(--color-text-primary); background: var(--color-surface); }
.field-choices { flex-wrap: wrap; }
.field-directory { display: grid; gap: var(--sp-1); }
.range-choice { display: flex; align-items: center; gap: var(--sp-1); }
.draft-actions { justify-content: flex-end; flex-wrap: wrap; padding: var(--sp-3) var(--panel-padding); border-top: 1px solid var(--color-border); }
@media (max-width: 820px) {
  .draft-heading { justify-content: flex-end; min-height: 32px; }
  .draft-heading h2 { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
  .field-toggle { min-height: 44px; }
}
</style>
