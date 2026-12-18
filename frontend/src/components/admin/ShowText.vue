<script setup lang="ts">
import { reactive, ref, watch } from 'vue'
import {plain} from './portalProducts/rich'
import RichEditor from './portalProducts/RichEditor.vue'
import type { Fields } from '@/api/generated/portalproduct'
import type { Text } from '@/api/generated/portalshowcase'
const p = defineProps<{ text: Text }>()
const draft = reactive<Fields>({
  description: p.text.doc?plain(p.text.doc):'',
  description_rich: p.text.doc,
  category: '',
  model: '',
  cover: '',
  name_zh: '',
  name_en: '',
  name_ru: '',
  sort_order: 0,
})
const revision = ref(0)
watch(() => p.text.doc, doc => {
  if (doc === draft.description_rich) return
  draft.description_rich = doc
  draft.description = doc ? plain(doc) : ''
  revision.value++
})
watch(
  () => draft.description_rich,
  (doc) => {
    if (doc) p.text.doc = doc
    else Reflect.deleteProperty(p.text, 'doc')
  },
)
</script>
<template><RichEditor :key="revision" :draft="draft" lang="zh" block /></template>
