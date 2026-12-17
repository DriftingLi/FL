<script setup lang="ts">
import { h, type VNodeChild } from 'vue'
import type { RichNode } from '@/api/generated/portalproduct'

const props = defineProps<{ doc: RichNode }>()
const tags = new Map(
  Object.entries({
    paragraph: 'p',
    heading: 'h3',
    bulletList: 'ul',
    orderedList: 'ol',
    listItem: 'li',
    hardBreak: 'br',
  }),
)
function renderNode(node: RichNode): VNodeChild {
  if (node.type === 'text') return node.marks?.some((m) => m.type === 'bold') ? h('strong', node.text) : node.text
  const tag = tags.get(node.type)
  return tag ? h(tag, node.content?.map(renderNode) ?? []) : null
}
const Body = () => props.doc.content?.map(renderNode)
</script>
<template>
  <div class="rich-description"><Body /></div>
</template>
<style scoped>
.rich-description {
  font-size: clamp(16px, 1.2vw, 18px);
  line-height: 1.8;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.rich-description :deep(h3) {
  font-size: 1.2em;
  font-weight: 700;
}
.rich-description :deep(ul) {
  list-style: disc;
  padding-inline-start: 1.4em;
}
.rich-description :deep(ol) {
  list-style: decimal;
  padding-inline-start: 1.4em;
}
.rich-description :deep(> * + *) {
  margin-top: 0.65em;
}
</style>
