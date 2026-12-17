<script setup lang="ts">
import { computed, reactive, watch } from 'vue'
import { useEditor, EditorContent } from '@tiptap/vue-3'
import StarterKit from '@tiptap/starter-kit'
import { ListItem } from '@tiptap/extension-list'
import type { Fields, RichDocument, RichNode } from '@/api/generated/portalproduct'
import { keys, fromText, paste, clean, plain, type Lang } from './rich'

const props = defineProps<{ draft: Fields; lang: Lang; block?: boolean }>()
const [textKey, richKey] = keys[props.lang]
const doc = () => props.draft[richKey] ?? fromText(props.draft[textKey] || '')
const count = computed(() => Array.from(props.draft[textKey] || '').length)
const limit = computed(() => (props.block ? 20000 : 2000))
const active = reactive({
  heading: false,
  bold: false,
  bulletList: false,
  orderedList: false,
  canUndo: false,
  canRedo: false,
})
function syncToolbar() {
  const current = editor.value
  if (!current) return
  active.heading = current.isActive('heading')
  active.bold = current.isActive('bold')
  active.bulletList = current.isActive('bulletList')
  active.orderedList = current.isActive('orderedList')
  active.canUndo = current.can().undo()
  active.canRedo = current.can().redo()
}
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
  editorProps: { transformPastedHTML: paste, attributes: { 'aria-label': '产品简介', role: 'textbox', 'aria-multiline': 'true' } },
  onCreate: syncToolbar,
  onSelectionUpdate: syncToolbar,
  onTransaction: syncToolbar,
  onUpdate({ editor: current }) {
    const rich = clean(current.getJSON() as RichNode) as RichDocument
    const text = plain(rich).trim()
    props.draft[textKey] = text
    props.draft[richKey] = text ? rich : undefined
    syncToolbar()
  },
})
watch(
  () => props.draft,
  () => {
    editor.value?.commands.setContent(doc(), { emitUpdate: false })
    syncToolbar()
  },
)
</script>
<template>
  <div v-if="editor" class="editor">
    <div class="editor-toolbar" role="toolbar" aria-label="简介格式">
      <button
        type="button"
        class="toolbar-btn toolbar-btn--icon"
        aria-label="撤销"
        title="撤销"
        :disabled="!active.canUndo"
        @mousedown.prevent
        @click="editor.chain().focus().undo().run()"
      >
        <span aria-hidden="true">↶</span>
      </button>
      <button
        type="button"
        class="toolbar-btn toolbar-btn--icon"
        aria-label="重做"
        title="重做"
        :disabled="!active.canRedo"
        @mousedown.prevent
        @click="editor.chain().focus().redo().run()"
      >
        <span aria-hidden="true">↷</span>
      </button>
      <span class="toolbar-divider" aria-hidden="true" />
      <button
        type="button"
        class="toolbar-btn"
        :aria-pressed="active.heading"
        :disabled="!editor.can().toggleHeading({ level: 3 })"
        @mousedown.prevent
        @click="editor.chain().focus().toggleHeading({ level: 3 }).run()"
      >
        小标题
      </button>
      <button
        type="button"
        class="toolbar-btn toolbar-btn--icon"
        aria-label="加粗"
        title="加粗"
        :aria-pressed="active.bold"
        :disabled="!editor.can().toggleBold()"
        @mousedown.prevent
        @click="editor.chain().focus().toggleBold().run()"
      >
        <strong aria-hidden="true">B</strong>
      </button>
      <button
        type="button"
        class="toolbar-btn"
        :aria-pressed="active.bulletList"
        :disabled="!editor.can().toggleBulletList()"
        @mousedown.prevent
        @click="editor.chain().focus().toggleBulletList().run()"
      >
        • 列表
      </button>
      <button
        type="button"
        class="toolbar-btn"
        :aria-pressed="active.orderedList"
        :disabled="!editor.can().toggleOrderedList()"
        @mousedown.prevent
        @click="editor.chain().focus().toggleOrderedList().run()"
      >
        1. 列表
      </button>
      <button
        type="button"
        class="toolbar-btn toolbar-btn--end"
        @mousedown.prevent
        @click="editor.chain().focus().unsetAllMarks().clearNodes().run()"
      >
        清除格式
      </button>
    </div>
    <EditorContent :editor="editor" />
    <div class="editor-footer">
      <span class="text-ink-3">{{ count ? '' : block ? '输入区块内容' : '输入产品简介，支持纯文本粘贴' }}</span>
      <span :class="count > limit ? 'font-medium text-bad-strong' : 'text-ink-3'">{{ count }} / {{ limit }}</span>
    </div>
  </div>
</template>
<style scoped>
.editor {
  border: 1px solid var(--color-border-light);
  border-radius: var(--radius-lg);
  overflow: hidden;
  background: var(--color-bg-card);
  transition: border-color var(--duration-fast) var(--ease-default), box-shadow var(--duration-fast) var(--ease-default);
}
.editor:focus-within {
  border-color: var(--color-primary-500);
  box-shadow: 0 0 0 2px var(--color-primary-soft);
}
.editor-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px;
  padding: 8px;
  border-bottom: 1px solid var(--color-border-light);
  background: var(--color-bg-page);
}
.toolbar-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 30px;
  padding: 4px 10px;
  border: 1px solid transparent;
  border-radius: var(--radius-md);
  background: transparent;
  color: var(--color-text-secondary);
  font: inherit;
  font-size: var(--text-sm);
  line-height: 1.4;
  cursor: pointer;
  transition: background var(--duration-fast) var(--ease-default), color var(--duration-fast) var(--ease-default), border-color var(--duration-fast) var(--ease-default);
}
.toolbar-btn--icon {
  width: 32px;
  padding-inline: 0;
}
.toolbar-btn--end {
  margin-left: auto;
}
.toolbar-btn:hover:not(:disabled) {
  background: var(--color-border-light);
  color: var(--color-text-primary);
}
.toolbar-btn[aria-pressed='true'] {
  background: var(--color-primary-soft);
  border-color: var(--color-primary-200);
  color: var(--color-primary-soft-ink);
}
.toolbar-btn:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}
.toolbar-divider {
  width: 1px;
  align-self: stretch;
  margin: 2px 4px;
  background: var(--color-border-light);
}
.editor-footer {
  display: flex;
  justify-content: space-between;
  gap: 12px;
  padding: 8px 12px;
  border-top: 1px solid var(--color-border-light);
  font-size: var(--text-xs);
  background: var(--color-bg-card);
}
:deep(.tiptap) {
  outline: none;
  min-height: 200px;
  padding: 16px;
  color: var(--color-text-primary);
  background: var(--color-bg-card);
  font-size: var(--text-base);
  line-height: 1.8;
  overflow-wrap: anywhere;
  white-space: pre-wrap;
}
:deep(.tiptap p + p) {
  margin-top: 0.65em;
}
:deep(.tiptap > :first-child) {
  margin-top: 0;
}
:deep(h3) {
  margin: 0.8em 0 0.35em;
  font-size: var(--text-xl);
  font-weight: 700;
  line-height: 1.4;
  color: var(--color-text-primary);
}
:deep(ul) {
  list-style: disc;
  padding-left: 1.4em;
  margin: 0.5em 0;
}
:deep(ol) {
  list-style: decimal;
  padding-left: 1.4em;
  margin: 0.5em 0;
}
:deep(li + li) {
  margin-top: 0.25em;
}
:deep(li p) {
  margin: 0;
}
</style>
