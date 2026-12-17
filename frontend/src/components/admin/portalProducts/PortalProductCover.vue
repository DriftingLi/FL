<template>
  <img v-if="source" :src="source" alt="产品图片预览" :class="full ? 'block h-auto w-full' : 'h-20 w-28 shrink-0 rounded-ctl object-contain'" />
  <p v-else-if="failed" role="status" class="text-xs text-bad-strong">无法加载图片预览</p>
</template>

<script setup lang="ts">
import { ref, watch } from 'vue'
import { acquirePortalImage } from './imageCache'

const props = defineProps<{ cover: string; full?: boolean }>()
const source = ref('')
const failed = ref(false)

watch(() => props.cover, (cover, _, onCleanup) => {
  source.value = ''
  failed.value = false
  let active = true
  let release: (() => void) | undefined
  if (!cover) return
  if (cover.startsWith('/images/equipment/')) {
    source.value = 'https://www.hrwai.cn' + cover
    return
  }
  void acquirePortalImage(cover).then((lease) => {
    if (!active) {
      lease.release()
      return
    }
    release = lease.release
    source.value = lease.url
  }).catch(() => {
    if (active) failed.value = true
  })
  onCleanup(() => {
    active = false
    release?.()
    release = undefined
  })
}, { immediate: true })
</script>
