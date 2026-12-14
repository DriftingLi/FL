<template>
  <img v-if="source" :src="source" alt="产品图片预览" :class="full ? 'h-auto w-full' : 'h-20 w-28 shrink-0 object-contain'" />
  <p v-else-if="failed" role="status">无法加载图片预览</p>
</template>

<script setup lang="ts">
import { ref, watch } from 'vue'
import { portalProductsApi } from '@/api/portalProducts'

const props = defineProps<{ cover: string, full?: boolean }>()
const source = ref('')
const failed = ref(false)

watch(() => props.cover, async (cover, _, onCleanup) => {
  source.value = ''
  failed.value = false
  if (!cover) return
  if (cover.startsWith('/images/equipment/')) {
    source.value = 'https://www.hrwai.cn' + cover
    return
  }
  let current = true
  onCleanup(() => {
    current = false
    if (source.value.startsWith('blob:')) URL.revokeObjectURL(source.value)
  })
  try {
    const image = await portalProductsApi.image(cover)
    if (current) source.value = URL.createObjectURL(image)
  } catch {
    if (current) failed.value = true
  }
}, { immediate: true })
</script>
