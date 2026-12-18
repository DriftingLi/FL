<script setup lang="ts">
import { ref, watch } from 'vue'
import { showApi } from '@/api/showcases'
defineOptions({ inheritAttrs: false })
const p = defineProps<{ id: string; play?: boolean }>()
const src = ref('')
const failed = ref(false)
watch(
  () => [p.id, p.play],
  async (_, __, cleanup) => {
    src.value = ''
    failed.value = false
    let current = true
    cleanup(() => {
      current = false
      if (src.value) URL.revokeObjectURL(src.value)
    })
    if (!p.id) return
    try {
      const blob = await showApi.file(p.id, p.play ? 'play.mp4' : 'thumb.jpg')
      if (current) src.value = URL.createObjectURL(blob)
    } catch {
      if (current) failed.value = true
    }
  },
  { immediate: true },
)
</script>
<template>
  <video v-if="src && play" v-bind="$attrs" :src="src" controls playsinline />
  <img v-else-if="src" v-bind="$attrs" :src="src" alt="素材预览" />
  <span v-else-if="p.id" v-bind="$attrs" class="inline-flex items-center justify-center rounded-ctl border border-dashed border-line bg-canvas text-xs text-ink-3" :class="failed ? 'text-bad' : ''">{{ failed ? '预览失败' : '加载中…' }}</span>
</template>
