<template>
  <span v-if="!visible" ref="placeholder" class="block h-full w-full" aria-hidden="true" />
  <img v-else-if="source" :src="source" alt="产品图片预览" :class="full ? 'block h-auto w-full' : 'h-20 w-28 shrink-0 rounded-ctl object-contain'" />
  <p v-else-if="failed" role="status" class="text-xs text-bad-strong">无法加载图片预览</p>
</template>

<script setup lang="ts">
import { onMounted, onBeforeUnmount, ref, watch } from 'vue'
import { acquirePortalImage } from './imageCache'

const props = defineProps<{ cover: string; full?: boolean; lazy?: boolean }>()
const placeholder = ref<HTMLElement>()
const visible = ref(!props.lazy || typeof IntersectionObserver === 'undefined')
let observer: IntersectionObserver | undefined
onMounted(() => {
  if (!placeholder.value) return
  observer = new IntersectionObserver(entries => {
    if (entries.some(entry => entry.isIntersecting)) {
      visible.value = true
      observer?.disconnect()
    }
  })
  observer.observe(placeholder.value)
})
onBeforeUnmount(() => observer?.disconnect())
const source = ref('')
const failed = ref(false)

watch(() => visible.value ? props.cover : '', (cover, _, onCleanup) => {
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
