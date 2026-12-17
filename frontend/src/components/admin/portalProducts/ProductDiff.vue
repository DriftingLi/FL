<script setup lang="ts">
import { computed, ref } from 'vue'
import type { Fields } from '@/api/portalProducts'
import { languages, keys } from './rich'
import PortalProductCover from './PortalProductCover.vue'
import RichDescription from './RichDescription.vue'
import UiDialog from '@/components/ui/UiDialog.vue'
const props = defineProps<{ before: Fields; after: Fields }>()
const changes = ref(true),
  zoom = ref('')
const show = computed({
  get: () => !!zoom.value,
  set: () => {
    zoom.value = ''
  },
})
const labels: Partial<Record<keyof Fields, string>> = {
  category: '分类',
  sort_order: '排序',
  cover: '封面',
  image2: '附图 1',
  image3: '附图 2',
}
for (const lang of Object.keys(keys) as (keyof typeof keys)[]) {
  keys[lang].forEach((key, i) => {
    labels[key] = languages[lang] + ['简介', '简介排版', '名称', '型号'][i]
  })
}
const rows = computed(() => {
  const result = Object.entries(labels).map(([k, label]) => {
    const key = k as keyof Fields
    return { key, label, changed: JSON.stringify(props.before[key]) !== JSON.stringify(props.after[key]) }
  })
  return result.filter((r) => !changes.value || r.changed)
})
const groups = computed(() =>
  Object.entries({ common: '通用', ...languages })
    .map(([key, label]) => ({
      key,
      label,
      changed:
        JSON.stringify(props.before.detail_images?.[key] || []) !==
        JSON.stringify(props.after.detail_images?.[key] || []),
    }))
    .filter((r) => !changes.value || r.changed),
)
function diff(key: keyof Fields, side: number) {
  const a = Array.from(String(props.before[key] ?? '')),
    b = Array.from(String(props.after[key] ?? ''))
  let left = 0,
    right = 0
  const end = Math.min(a.length, b.length)
  while (left < end && a[left] === b[left]) left++
  while (right < end - left && a[a.length - 1 - right] === b[b.length - 1 - right]) right++
  const chars = side ? b : a
  return [
    chars.slice(0, left).join(''),
    chars.slice(left, chars.length - right).join(''),
    chars.slice(chars.length - right).join(''),
  ]
}
</script>
<template>
  <label><input v-model="changes" type="checkbox" /> 只看有变化的内容</label>
  <div class="grid grid-cols-2 gap-3 py-3"><strong>当前官网版本</strong><strong>待发布草稿</strong></div>
  <p v-if="!rows.length && !groups.length">没有差异</p>
  <div v-for="r in rows" :key="r.key" class="border-t border-line py-3">
    <p class="mb-2 text-sm text-ink-3">{{ r.label }} {{ r.changed ? '· 已修改' : '' }}</p>
    <div class="grid grid-cols-2 gap-3">
      <div
        v-for="(d, i) in [before, after]"
        :key="i"
        class="min-w-0 whitespace-pre-wrap break-all rounded-lg p-2"
        :class="r.changed ? (i ? 'bg-primary-50' : 'bg-canvas') : ''"
      >
        <button
          aria-label="放大图片"
          v-if="['cover', 'image2', 'image3'].includes(r.key) && d[r.key]"
          @click="zoom = String(d[r.key])"
        >
          <PortalProductCover :cover="String(d[r.key])" />
        </button>
        <RichDescription
          v-else-if="r.key.startsWith('description_rich') && d[r.key]"
          :doc="d[r.key] as NonNullable<Fields['description_rich']>"
        />
        <template v-else-if="r.changed && d[r.key] != null"
          ><span
            v-for="(part, j) in diff(r.key, i)"
            :key="j"
            :class="j === 1 ? (i ? 'underline font-semibold' : 'line-through') : ''"
            >{{ part }}</span
          ></template
        >
        <template v-else>{{ d[r.key] ?? '—' }}</template>
      </div>
    </div>
  </div>
  <div v-for="g in groups" :key="g.key">
    <strong>{{ g.label }}详情图 {{ g.changed ? '· 已修改' : '' }}</strong>
    <div class="grid grid-cols-2 gap-3">
      <div v-for="(d, i) in [before, after]" :key="i">
        <button v-for="(id, j) in d.detail_images?.[g.key]" :key="id" @click="zoom = id">
          <PortalProductCover :cover="id" />{{ j + 1 }}
          {{ [after, before][i]?.detail_images?.[g.key]?.includes(id) ? '' : i ? '新增' : '删除' }}
        </button>
      </div>
    </div>
  </div>
  <UiDialog v-model="show" title="图片预览" width="820px" @confirm="zoom = ''"
    ><PortalProductCover v-if="zoom" :cover="zoom" full
  /></UiDialog>
</template>
