<template>
  <section class="grid gap-3 sm:col-span-2">
    <h3 class="font-semibold">{{ gallery ? '产品图库' : '产品详情图' }}</h3>
    <p v-if="gallery">首张为封面，最多 3 张。JPEG、PNG 每张不超过 8 MB。</p>
    <p v-else class="text-sm text-ink-3">每组最多 20 张，支持 JPEG、PNG，每张不超过 8 MB。按顺序纵向展示，可拖动排序。专属组为空时使用通用组。</p>
    <div v-if="!gallery" class="flex flex-wrap gap-2">
      <UiButton v-for="(label, key) in languages" :key="key" :disabled="locked"
        :aria-pressed="group === key" :variant="group === key ? 'primary' : 'secondary'" @click="group = key">
        {{ label }} {{ model?.[key]?.length || 0 }}
      </UiButton>
    </div>
    <p v-if="group !== 'common' && !photos.length">当前使用通用详情图</p>
    <UiButton v-if="selected.length" :disabled="locked" @click="removeSelected">删除所选（{{ selected.length }}）</UiButton>
    <ol class="grid gap-2">
      <li v-for="(id, index) in photos" :key="id" class="flex flex-wrap items-center gap-2"
        :draggable="!locked" @dragstart="dragged = index" @dragend="dragged = -1"
        @dragover.prevent @drop.prevent="move(dragged, index)">
        <input type="checkbox" v-model="selected" :value="id" :aria-label="'选择图片 ' + (index + 1)" />
        <span>{{ gallery && !index ? '封面' : index + 1 }}</span>
        <PortalProductCover :cover="id" />
        <UiButton variant="text" :disabled="locked" @click="preview = id">预览</UiButton>
        <UiButton variant="text" :disabled="locked || !index" @click="move(index, index - 1)">上移</UiButton>
        <UiButton variant="text" :disabled="locked || index === photos.length - 1" @click="move(index, index + 1)">下移</UiButton>
        <UiUpload :show-file-list="false" :disabled="locked" accept="image/jpeg,image/png"
          :http-request="(option: UploadRequestOptions) => upload(option, index)">
          <UiButton variant="text" :disabled="locked">替换</UiButton>
        </UiUpload>
        <UiButton variant="text" :disabled="locked" @click="update(photos.filter(photo => photo !== id))">删除</UiButton>
      </li>
    </ol>
    <UiUpload multiple :show-file-list="false" accept="image/jpeg,image/png"
      :disabled="locked || photos.length >= limit" :http-request="upload">
      <UiButton :loading="busy" :disabled="locked || photos.length >= limit">{{ gallery ? '添加产品图片' : '批量选择详情图' }}</UiButton>
    </UiUpload>
    <p v-if="busy" role="status">上传中，还剩 {{ remaining }} 张</p>
    <UiButton v-if="retry && !locked" @click="retry()">重试上传</UiButton>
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
import UiAlert from '@/components/ui/UiAlert.vue'
import UiButton from '@/components/ui/UiButton.vue'
import UiDialog from '@/components/ui/UiDialog.vue'
import UiUpload from '@/components/ui/UiUpload.vue'
import PortalProductCover from './PortalProductCover.vue'

const props = defineProps<{ disabled: boolean, gallery?: boolean }>()
const model = defineModel<Record<string, string[]>>()
const busy = defineModel<boolean>('busy', { required: true })
const languages = { common: '通用', zh: '中文', en: 'English', ru: 'Русский' }
const group = ref<keyof typeof languages>('common')
const photos = computed(() => model.value?.[group.value] ?? [])
const locked = computed(() => props.disabled || busy.value)
const limit = props.gallery ? 3 : 20
const selected = ref<string[]>([])
watch(group, () => { selected.value = []; retry.value = undefined })
function removeSelected() {
  if (!window.confirm('从草稿中移除所选图片？')) return
  update(photos.value.filter(id => !selected.value.includes(id)))
  selected.value = []
}
const dragged = ref(-1)
const preview = ref('')
const showPreview = computed({
  get: () => !!preview.value,
  set: visible => { if (!visible) preview.value = '' }
})
const error = ref('')

function update(ids: string[]) {
  selected.value=selected.value.filter(id=>ids.includes(id))
  retry.value=undefined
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
