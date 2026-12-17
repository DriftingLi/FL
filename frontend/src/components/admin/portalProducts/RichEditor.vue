<script setup lang="ts">
import { computed, watch } from 'vue'
import { useEditor, EditorContent } from '@tiptap/vue-3'
import StarterKit from '@tiptap/starter-kit'
import { ListItem } from '@tiptap/extension-list'
import type { Fields, RichDocument, RichNode } from '@/api/generated/portalproduct'
import { keys, fromText, paste, clean, plain, type Lang } from './rich'

const props = defineProps<{ draft: Fields; lang: Lang }>()
const [textKey, richKey] = keys[props.lang]
const doc = () => props.draft[richKey] ?? fromText(props.draft[textKey] || '')
const count = computed(() => Array.from(props.draft[textKey] || '').length)
const editor = useEditor({
  extensions: [
    StarterKit.configure({
      heading: { levels: [3] },
      listItem: false,
      blockquote: false,
      code: false,
      codeBlock: false,
      horizontalRule: false,
      italic: false,
      link: false,
      strike: false,
      underline: false,
    }),
    ListItem.extend({ content: 'paragraph' }),
  ],
  content: doc(),
  editorProps: { transformPastedHTML: paste, attributes: { 'aria-label': '产品简介', role: 'textbox' } },
  onUpdate({ editor: active }) {
    const rich = clean(active.getJSON() as RichNode) as RichDocument
    const text = plain(rich).trim()
    props.draft[textKey] = text
    props.draft[richKey] = text ? rich : undefined
  },
})
watch(
  () => props.draft,
  () => editor.value?.commands.setContent(doc(), { emitUpdate: false }),
)
</script>
<template>
  <div v-if="editor" class="editor">
    <div class="flex flex-wrap gap-1 border-b border-line p-2" @mousedown.prevent>
      <button type="button" aria-label="撤销" @click="editor.chain().focus().undo().run()">↶</button>
      <button type="button" aria-label="重做" @click="editor.chain().focus().redo().run()">↷</button>
      <button
        type="button"
        :aria-pressed="editor.isActive('heading')"
        @click="editor.chain().focus().toggleHeading({ level: 3 }).run()"
      >
        小标题
      </button>
      <button
        type="button"
        aria-label="加粗"
        :aria-pressed="editor.isActive('bold')"
        @click="editor.chain().focus().toggleBold().run()"
      >
        <b>B</b>
      </button>
      <button
        type="button"
        :aria-pressed="editor.isActive('bulletList')"
        @click="editor.chain().focus().toggleBulletList().run()"
      >
        • 列表
      </button>
      <button
        type="button"
        :aria-pressed="editor.isActive('orderedList')"
        @click="editor.chain().focus().toggleOrderedList().run()"
      >
        1. 列表
      </button>
      <button type="button" @click="editor.chain().focus().unsetAllMarks().clearNodes().run()">清除格式</button>
    </div>
    <EditorContent :editor="editor" />
    <div class="flex justify-between p-2 text-xs text-ink-3">
      <span>{{ count ? '' : '输入产品简介，支持纯文本粘贴' }}</span
      ><span :class="{ 'text-danger': count > 2000 }">{{ count }} / 2000</span>
    </div>
  </div>
</template>
<style scoped>
.editor {
  border: 1px solid var(--color-border-line);
  border-radius: var(--radius-md);
  overflow: hidden;
}
.editor:focus-within {
  border-color: var(--color-primary-500);
}
button {
  padding: 5px 9px;
  border-radius: var(--radius-md);
  cursor: pointer;
}
button:hover,
button[aria-pressed='true'] {
  background: var(--color-primary-50);
  color: var(--color-primary-700);
}
:deep(.tiptap) {
  outline: none;
  padding: 16px;
  min-height: 200px;
  line-height: 1.8;
}
:deep(h3) {
  font-size: var(--text-xl);
  font-weight: bold;
}
:deep(ul) {
  list-style: disc;
  padding-left: 1.4em;
}
:deep(ol) {
  list-style: decimal;
  padding-left: 1.4em;
}
</style>
