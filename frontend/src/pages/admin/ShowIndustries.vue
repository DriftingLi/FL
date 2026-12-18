<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { showApi } from '@/api/showcases'
import type { Industry, Asset } from '@/api/generated/portalshowcase'
import UiAlert from '@/components/ui/UiAlert.vue'
import UiButton from '@/components/ui/UiButton.vue'
import UiCard from '@/components/ui/UiCard.vue'
import UiEmptyState from '@/components/ui/UiEmptyState.vue'
import UiFormField from '@/components/ui/UiFormField.vue'
import UiInput from '@/components/ui/UiInput.vue'
import UiPageHeader from '@/components/ui/UiPageHeader.vue'
import UiSelect from '@/components/ui/UiSelect.vue'
import UiSwitch from '@/components/ui/UiSwitch.vue'
import UiTag from '@/components/ui/UiTag.vue'

const rows = ref<Industry[]>([])
const media = ref<Asset[]>([])
const loading = ref(true)
const saving = ref(-1)
const error = ref('')
const notice = ref('')
const mediaOptions = computed(() => media.value.map(m => ({ value: m.id, label: m.name || m.original || m.id })))
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e))
async function load() {
  error.value = ''
  loading.value = true
  try {
    const [list, assets] = await Promise.all([showApi.industries(), showApi.media()])
    rows.value = list
    media.value = assets
  } catch (e) {
    error.value = '加载行业分类失败：' + errText(e)
  } finally {
    loading.value = false
  }
}
onMounted(load)
function add() {
  notice.value = ''
  rows.value.unshift({ id: '', names: {}, icon: '', cover: '', enabled: true, version: 0, rank: rows.value.length })
}
function changeRank(row: Industry, value: unknown) {
  row.rank = Number(value) || 0
}
function rowKey(row: Industry, n: number) {
  return row.id || 'new-' + n
}
async function save(n: number) {
  const row = rows.value[n]
  if (!row || saving.value >= 0) return
  error.value = ''
  notice.value = ''
  if (!row.id.trim()) {
    error.value = '请先填写英文标识，例如 warehousing。'
    return
  }
  saving.value = n
  try {
    await showApi.industry(row)
    row.version++
    notice.value = '已保存行业「' + (row.names.zh || row.id) + '」。'
  } catch (e) {
    error.value = '保存行业失败：' + errText(e)
  } finally {
    saving.value = -1
  }
}
</script>
<template>
  <div class="grid min-w-0 gap-4">
    <UiPageHeader title="行业分类" subtitle="维护官网展示的行业名称、图标、封面与排序；停用后不再出现在前台筛选中。">
      <template #actions>
        <UiButton variant="primary" @click="add">新增行业</UiButton>
      </template>
    </UiPageHeader>

    <UiAlert v-if="error" type="error" :title="error" :closable="false" show-icon>
      <div class="mt-2"><UiButton v-if="!rows.length && !loading" size="small" @click="load">重新加载</UiButton></div>
    </UiAlert>
    <UiAlert v-if="notice" type="success" :title="notice" :closable="false" show-icon />

    <UiCard v-if="loading" padding="lg" class="text-center text-sm text-ink-3">正在加载行业分类…</UiCard>
    <UiCard v-else-if="!rows.length" padding="lg">
      <UiEmptyState icon="settings-2" title="还没有行业分类" description="新增第一个行业后，可用于解决方案与客户案例的筛选。" action-text="新增行业" @action="add" />
    </UiCard>
    <div v-else class="grid gap-3">
      <UiCard v-for="(row, n) in rows" :key="rowKey(row, n)" padding="base" :class="row.version ? '' : 'border-ui-400'">
        <div class="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div class="flex min-w-0 flex-wrap items-center gap-2">
            <strong class="truncate text-base text-ink">{{ row.names.zh || row.id || '新行业' }}</strong>
            <UiTag :tone="row.version ? 'success' : 'warning'" size="small">{{ row.version ? '已保存' : '未保存' }}</UiTag>
            <UiTag v-if="!row.enabled" tone="neutral" size="small">已停用</UiTag>
            <span class="text-xs text-ink-3">标识 {{ row.id || '待填写' }}</span>
          </div>
          <div class="flex items-center gap-2">
            <UiTag :tone="row.enabled ? 'info' : 'neutral'" size="small">{{ row.enabled ? '前台可见' : '前台隐藏' }}</UiTag>
            <UiButton variant="primary" :loading="saving === n" :disabled="saving >= 0 && saving !== n" @click="save(n)">保存</UiButton>
          </div>
        </div>
        <div class="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <UiFormField label="英文标识" :for-id="'industry-id-' + rowKey(row, n)" required>
            <UiInput :id="'industry-id-' + rowKey(row, n)" v-model="row.id" :disabled="!!row.version" placeholder="如 warehousing" />
          </UiFormField>
          <UiFormField label="中文名称" :for-id="'industry-zh-' + rowKey(row, n)">
            <UiInput :id="'industry-zh-' + rowKey(row, n)" v-model="row.names.zh" placeholder="如 仓储物流" />
          </UiFormField>
          <UiFormField label="English 名称" :for-id="'industry-en-' + rowKey(row, n)">
            <UiInput :id="'industry-en-' + rowKey(row, n)" v-model="row.names.en" placeholder="Warehousing & Logistics" />
          </UiFormField>
          <UiFormField label="Русское 名称" :for-id="'industry-ru-' + rowKey(row, n)">
            <UiInput :id="'industry-ru-' + rowKey(row, n)" v-model="row.names.ru" placeholder="Складская логистика" />
          </UiFormField>
          <UiFormField label="图标名称" :for-id="'industry-icon-' + rowKey(row, n)">
            <UiInput :id="'industry-icon-' + rowKey(row, n)" v-model="row.icon" placeholder="可选，图标标识" />
          </UiFormField>
          <UiFormField label="行业封面" :for-id="'industry-cover-' + rowKey(row, n)" class="sm:col-span-2 xl:col-span-2">
            <UiSelect :id="'industry-cover-' + rowKey(row, n)" v-model="row.cover" :options="mediaOptions" clearable placeholder="未选择行业封面" aria-label="行业封面" />
          </UiFormField>
          <UiFormField label="排序（数值小的在前）" :for-id="'industry-rank-' + rowKey(row, n)">
            <UiInput :id="'industry-rank-' + rowKey(row, n)" :model-value="row.rank" type="number" min="0" @update:model-value="changeRank(row, $event)" />
          </UiFormField>
          <UiFormField label="启用" :for-id="'industry-enabled-' + rowKey(row, n)">
            <div class="flex min-h-9 items-center gap-2">
              <UiSwitch :id="'industry-enabled-' + rowKey(row, n)" v-model="row.enabled" :aria-label="'启用行业 ' + (row.names.zh || row.id)" />
              <span class="text-sm text-ink-2">{{ row.enabled ? '前台可见' : '前台隐藏' }}</span>
            </div>
          </UiFormField>
        </div>
      </UiCard>
    </div>
  </div>
</template>
