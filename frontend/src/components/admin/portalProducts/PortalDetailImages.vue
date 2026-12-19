<template>
  <section class="grid gap-3 sm:col-span-2">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <h3 class="font-semibold text-ink">{{ gallery ? '产品图库' : '产品详情图' }}</h3>
      <span v-if="!locked && photos.length" class="text-xs text-ink-3">拖动图片行可调整顺序</span>
    </div>
    <p v-if="gallery" class="text-sm text-ink-3">首张为封面，最多 3 张。支持 JPEG、PNG，每张不超过 8 MB。</p>
    <p v-else class="text-sm text-ink-3">每组最多 20 张，支持 JPEG、PNG，每张不超过 8 MB。按顺序纵向展示，可拖动排序。专属组为空时使用通用组。</p>
    <UiSegmentTabs
      v-if="!gallery"
      :model-value="group"
      :options="groupOptions"
      :disabled="locked"
      @update:model-value="selectGroup"
    />
    <p v-if="group !== 'common' && !photos.length" class="rounded-ctl bg-ui-soft px-3 py-2 text-sm text-ui-soft-ink">当前使用通用详情图</p>
    <p v-if="!photos.length" class="rounded-ctl border border-dashed border-line px-3 py-4 text-center text-sm text-ink-3">
      {{ gallery ? '还没有产品图片，添加后首张将作为封面。' : '这一组还没有详情图。' }}
    </p>
    <ol v-if="photos.length" class="grid gap-2">
      <li
        v-for="(id, index) in photos"
        :key="id"
        class="flex flex-wrap items-center gap-2 rounded-ctl border border-line bg-panel p-2 transition-colors"
        :class="{ 'cursor-grab opacity-70': dragged === index && !locked, 'cursor-grab': !locked, 'border-ui-300 bg-ui-soft/40': dragOver === index && dragged >= 0 && dragged !== index }"
        :draggable="!locked"
        @dragstart="dragged = index"
        @dragover.prevent="dragOver = index"
        @dragleave="leaveDrag(index)"
        @dragend="endDrag"
        @drop.prevent="drop(index)"
      >
        <UiCheckbox
          :model-value="selected.includes(id)"
          :disabled="locked"
          :aria-label="'选择图片 ' + (index + 1)"
          @update:model-value="toggleSelected(id, $event)"
        />
        <span class="grid h-6 min-w-6 place-items-center rounded-pill bg-canvas px-2 text-xs font-medium text-ink-2">
          {{ gallery && !index ? '封面' : index + 1 }}
        </span>
        <PortalProductCover :cover="id" />
        <div class="ml-auto flex flex-wrap items-center justify-end gap-1">
          <UiButton variant="text" size="small" :disabled="locked" @click="preview = id">预览</UiButton>
          <UiButton variant="text" size="small" :disabled="locked || !index" @click="move(index, index - 1)">上移</UiButton>
          <UiButton variant="text" size="small" :disabled="locked || index === photos.length - 1" @click="move(index, index + 1)">下移</UiButton>
          <UiUpload :show-file-list="false" :disabled="locked" accept="image/jpeg,image/png"
            :http-request="(option: UploadRequestOptions) => upload(option, index)">
            <UiButton variant="text" size="small" :disabled="locked">替换</UiButton>
          </UiUpload>
          <UiButton variant="text" size="small" class="text-bad" :disabled="locked" @click="update(photos.filter(photo => photo !== id))">删除</UiButton>
        </div>
      </li>
    </ol>
    <div class="flex flex-wrap items-center gap-2">
      <UiUpload multiple :show-file-list="false" accept="image/jpeg,image/png"
        :disabled="locked || photos.length >= limit" :http-request="upload">
        <UiButton :icon="'plus'" :loading="busy" :disabled="locked || photos.length >= limit">{{ gallery ? '添加产品图片' : '批量选择详情图' }}</UiButton>
      </UiUpload>
      <UiButton v-if="selected.length" variant="danger" plain size="small" :disabled="locked" @click="removeSelected">删除所选（{{ selected.length }}）</UiButton>
      <span v-if="photos.length" class="text-xs text-ink-3">已选 {{ photos.length }} / {{ limit }}</span>
    </div>
    <p v-if="busy" role="status" class="text-sm text-ui-soft-ink">上传中，还剩 {{ remaining }} 张</p>
    <UiButton v-if="retry && !locked" size="small" @click="retry()">重试上传</UiButton>
    <UiAlert v-if="error" type="error" :closable="false" :title="error" />
    <UiDialog v-model="showPreview" title="详情图预览" width="820px" append-to-body @confirm="preview = ''">
      <PortalProductCover v-if="preview" :cover="preview" full />
    </UiDialog>
  </section>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import type { UploadRequestOptions } from 'element-plus'
import { portalProductsApi } from '@/api/portalProducts'
import { useConfirm } from '@/composables/useConfirm'
import UiAlert from '@/components/ui/UiAlert.vue'
import UiButton from '@/components/ui/UiButton.vue'
import UiCheckbox from '@/components/ui/UiCheckbox.vue'
import UiDialog from '@/components/ui/UiDialog.vue'
import UiSegmentTabs from '@/components/ui/UiSegmentTabs.vue'
import UiUpload from '@/components/ui/UiUpload.vue'
import PortalProductCover from './PortalProductCover.vue'

const props = defineProps<{ disabled: boolean; gallery?: boolean }>()
const model = defineModel<Record<string, string[]>>()
const busy = defineModel<boolean>('busy', { required: true })
const languages = { common: '通用', zh: '中文', en: 'English', ru: 'Русский' }
type Group = keyof typeof languages
const group = ref<Group>('common')
const groupOptions = Object.entries(languages).map(([value, label]) => ({ value, label }))
const photos = computed(() => model.value?.[group.value] ?? [])
const locked = computed(() => props.disabled || busy.value)
const limit = props.gallery ? 3 : 20
const selected = ref<string[]>([])
watch(group, () => { selected.value = []; retry.value = undefined })
function selectGroup(value: string) {
  group.value = value as Group
}
function toggleSelected(id: string, checked: unknown) {
  selected.value = checked ? [...new Set([...selected.value, id])] : selected.value.filter((item) => item !== id)
}
async function removeSelected() {
  try {
    await useConfirm().confirm('从草稿中移除所选图片？', '移除图片')
  } catch {
    return
  }
  update(photos.value.filter((id) => !selected.value.includes(id)))
  selected.value = []
}
const dragged = ref(-1)
const dragOver = ref(-1)
const preview = ref('')
const showPreview = computed({
  get: () => !!preview.value,
  set: (visible) => { if (!visible) preview.value = '' },
})
const error = ref('')

function drop(index: number) {
  if (dragged.value >= 0) move(dragged.value, index)
  endDrag()
}
function leaveDrag(index: number) {
  if (dragOver.value === index) dragOver.value = -1
}
function endDrag() {
  dragged.value = -1
  dragOver.value = -1
}
function update(ids: string[]) {
  selected.value = selected.value.filter((id) => ids.includes(id))
  retry.value = undefined
  model.value = { ...model.value, [group.value]: ids }
}
function move(from: number, to: number) {
  if (locked.value || from < 0 || from === to || to < 0 || to >= photos.value.length) return
  const sorted = photos.value.slice()
  sorted.splice(to, 0, ...sorted.splice(from, 1))
  update(sorted)
}
let queue = Promise.resolve()
const uploads = new AbortController()
onBeforeUnmount(() => uploads.abort())
const remaining = ref(0)
const retry = ref<() => void>()
let pending = 0
function upload(option: UploadRequestOptions, index?: number) {
  if (!pending) error.value = ''
  pending++
  remaining.value = pending
  busy.value = true
  queue = queue.then(async () => {
    if (uploads.signal.aborted) return
    const file = option.file
    if (index === undefined && photos.value.length >= limit) {
      error.value = '超出数量限制的图片未上传。'
      return
    }
    try {
      const { id } = await portalProductsApi.upload(file, uploads.signal)
      const ids = photos.value.slice()
      ids[index ?? ids.length] = id
      update(ids)
    } catch {
      retry.value = () => { retry.value = undefined; void upload(option, index) }
      error.value = file.name + ' 上传失败，请检查图片格式及大小。'
    }
  }).finally(() => {
    pending--
    remaining.value = pending
    if (!pending) busy.value = false
  })
  return queue
}
</script>
