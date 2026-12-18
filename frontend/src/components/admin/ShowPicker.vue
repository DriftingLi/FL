<script setup lang="ts">
import { ref } from 'vue'
import type { Asset } from '@/api/generated/portalshowcase'
import ShowFile from './ShowFile.vue'
import UiButton from '@/components/ui/UiButton.vue'
import UiSelect from '@/components/ui/UiSelect.vue'
const props = defineProps<{ media: Asset[]; label: string; max: number }>()
const ids = defineModel<string[]>({ required: true })
const start = ref(-1)
const selected = ref('')
function move(from: number, to: number) {
  if (from < 0 || to < 0 || to >= ids.value.length) return
  ids.value.splice(to, 0, ...ids.value.splice(from, 1))
  start.value = -1
}
function add(value: unknown) {
  const id = String(value || '')
  if (!id || ids.value.includes(id) || ids.value.length >= props.max) return
  ids.value.push(id)
  selected.value = ''
}
function name(id: string) {
  const item = props.media.find(m => m.id === id)
  return item?.name || item?.original || id
}
</script>
<template>
  <div class="grid gap-2 rounded-card border border-line bg-canvas/60 p-3">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <div class="flex items-center gap-2">
        <strong class="text-sm font-medium text-ink">{{ label }}</strong>
        <span class="text-xs text-ink-3">{{ ids.length }} / {{ max }}</span>
      </div>
      <UiSelect v-if="ids.length < max && media.length" class="w-48" :model-value="selected" :options="media.filter(m => !ids.includes(m.id)).map(m => ({ value: m.id, label: m.name || m.original || m.id }))" placeholder="＋ 选择素材" aria-label="选择素材" clearable @update:model-value="add" />
    </div>
    <p v-if="!ids.length" class="rounded-ctl border border-dashed border-line px-3 py-4 text-center text-xs text-ink-3">{{ media.length ? '还没有选择素材，请从上方列表添加。' : '素材库还没有可用素材，请先到素材库上传。' }}</p>
    <div v-if="ids.length" class="flex flex-wrap gap-3">
      <div
        v-for="(id, i) in ids"
        :key="id"
        class="grid w-28 shrink-0 gap-1.5 rounded-ctl border bg-panel p-2 transition-colors"
        :class="start === i ? 'border-ui-500' : 'border-line'"
        draggable="true"
        @dragstart="start = i"
        @dragover.prevent
        @drop.prevent.stop="move(start, i)"
        @dragend="start = -1"
      >
        <ShowFile :id="id" class="aspect-video w-full rounded-ctl border border-line object-cover" />
        <span class="line-clamp-1 text-xs text-ink-2" :title="name(id)">{{ name(id) }}</span>
        <div class="flex items-center justify-between gap-1">
          <UiButton size="small" circle :disabled="i === 0" :icon="'arrow-left'" aria-label="上移素材" title="上移素材" @click="move(i, i - 1)" />
          <UiButton size="small" circle :disabled="i === ids.length - 1" :icon="'arrow-right'" aria-label="下移素材" title="下移素材" @click="move(i, i + 1)" />
          <UiButton size="small" variant="text" class="px-1 text-bad" aria-label="移除素材" title="移除素材" @click="ids.splice(i, 1)">移除</UiButton>
        </div>
      </div>
    </div>
  </div>
</template>
