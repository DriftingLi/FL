<template>
  <UiDialog
    v-model="open" :title="product ? '编辑产品' : '新增产品'" width="680px" center
    confirm-text="保存草稿" :confirm-loading="saving" :confirm-disabled="uploading"
    :close-on-click-modal="false" @confirm="save"
  >
    <UiAlert
      v-if="product?.published" class="mb-3" type="info" :closable="false" show-icon
      title="保存后生成待发布修改，发布确认后官网才会更新。"
    />
    <div class="grid gap-3 sm:grid-cols-2">
      <p v-if="product" class="text-sm text-ink-3">产品编号 {{ product.code }}</p>
      <UiFormField label="分类" required class="sm:col-span-2">
        <div class="grid gap-2 sm:grid-cols-2">
          <UiSelect
            v-for="level in categoryLevels" :key="level.parent"
            :model-value="level.value" :options="level.options" :aria-label="level.label"
            :placeholder="level.label" @update:model-value="selectCategory(String($event ?? ''))"
          />
        </div>
      </UiFormField>
      <UiFormField label="中文名" for-id="portal-product-name-zh">
        <UiInput id="portal-product-name-zh" v-model="draft.name_zh" :maxlength="160" />
      </UiFormField>
      <UiFormField label="中文型号" for-id="portal-product-model">
        <UiInput id="portal-product-model" v-model="draft.model" :maxlength="100" />
      </UiFormField>
      <UiFormField label="英文名" for-id="portal-product-name-en">
        <UiInput id="portal-product-name-en" v-model="draft.name_en" :maxlength="160" />
      </UiFormField>
      <UiFormField label="俄文名" for-id="portal-product-name-ru">
        <UiInput id="portal-product-name-ru" v-model="draft.name_ru" :maxlength="160" />
      </UiFormField>
      <UiFormField label="排序（数值小的排在前面）" for-id="portal-product-sort-order">
        <UiInput id="portal-product-sort-order" v-model="sortOrder" type="number" min="0" max="1000000" />
      </UiFormField>
      <UiFormField label="中文简介" for-id="portal-product-description" class="sm:col-span-2">
        <UiInput id="portal-product-description" v-model="draft.description" type="textarea" :rows="3" :maxlength="2000" />
      </UiFormField>
      <fieldset class="grid gap-3 sm:col-span-2">
        <legend class="text-sm font-medium text-ink-2">英文和俄文型号、简介</legend>
        <p class="text-xs text-ink-3">新增产品、修改中文名称、含中文的型号或简介，或清空对应译文后，保存会自动翻译。保留的人工译文不会被覆盖。翻译完成后请核对并发布。</p>
        <div class="grid gap-3 sm:grid-cols-2">
          <UiFormField label="英文型号" for-id="portal-product-model-en">
            <UiInput id="portal-product-model-en" v-model="draft.model_en" :maxlength="100" />
          </UiFormField>
          <UiFormField label="俄文型号" for-id="portal-product-model-ru">
            <UiInput id="portal-product-model-ru" v-model="draft.model_ru" :maxlength="100" />
          </UiFormField>
          <UiFormField label="英文简介" for-id="portal-product-description-en">
            <UiInput id="portal-product-description-en" v-model="draft.description_en" type="textarea" :rows="3" :maxlength="2000" />
          </UiFormField>
          <UiFormField label="俄文简介" for-id="portal-product-description-ru">
            <UiInput id="portal-product-description-ru" v-model="draft.description_ru" type="textarea" :rows="3" :maxlength="2000" />
          </UiFormField>
        </div>
      </fieldset>
      <div class="grid gap-2 sm:col-span-2">
        <p class="text-sm text-ink-3">产品轮播图：每款产品 1–3 张图片，首张为封面。支持 JPEG、PNG，每张不超过 8 MB。</p>
        <div v-for="(slot, index) in photoSlots.slice(0, photoCount + 1)" :key="slot"
          class="flex flex-wrap items-center gap-2">
          <PortalProductCover v-if="draft[slot]" :cover="draft[slot] || ''" />
          <UiUpload :show-file-list="false" :http-request="(option: UploadRequestOptions) => uploadPhoto(option, slot)"
            accept="image/jpeg,image/png" :disabled="uploading || saving">
            <UiButton :loading="uploadingSlot === slot">
              {{ draft[slot] ? '重新上传' : '选择' }}{{ index ? '附图' + index : '封面' }}
            </UiButton>
          </UiUpload>
          <UiButton v-if="draft[slot]" variant="text" :disabled="uploading || saving" @click="removePhoto(index)">
            移除{{ index ? '附图' + index : '封面' }}
          </UiButton>
        </div>
      </div>
      <PortalDetailImages v-model="draft.detail_images" v-model:busy="detailBusy" :disabled="saving || !!uploadingSlot" />
    </div>
    <UiAlert v-if="error" class="mt-3" type="error" :closable="false" show-icon :title="error" />
  </UiDialog>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, reactive, ref } from 'vue'
import { isAxiosError } from 'axios'
import type { UploadRequestOptions } from 'element-plus'
import { portalProductsApi, type Category, type Fields, type Product } from '@/api/portalProducts'
import UiAlert from '@/components/ui/UiAlert.vue'
import UiButton from '@/components/ui/UiButton.vue'
import UiDialog from '@/components/ui/UiDialog.vue'
import UiFormField from '@/components/ui/UiFormField.vue'
import UiInput from '@/components/ui/UiInput.vue'
import UiSelect from '@/components/ui/UiSelect.vue'
import UiUpload from '@/components/ui/UiUpload.vue'
import PortalDetailImages from './PortalDetailImages.vue'
import PortalProductCover from './PortalProductCover.vue'
import { portalCategoryPath } from '@/utils/portalProductCategories'

const props = defineProps<{ product?: Product, categories: Category[] }>()
const emit = defineEmits<{ saved: [] }>()
const open = defineModel<boolean>({ required: true })

const draft = reactive<Fields>(props.product ? { ...props.product.draft } : {
  category: '', name_zh: '', name_en: '', name_ru: '', model: '', description: '', cover: '', sort_order: 0
})
const sortOrder = ref(draft.sort_order)
const saving = ref(false)
const photoSlots = ['cover', 'image2', 'image3'] as const
type PhotoSlot = typeof photoSlots[number]
const photoCount = computed(() => photoSlots.filter(slot => draft[slot]).length)
const uploadingSlot = ref<PhotoSlot>()
const detailBusy = ref(false)
const uploads = new AbortController()
onBeforeUnmount(() => uploads.abort())
const uploading = computed(() => detailBusy.value || !!uploadingSlot.value)

function removePhoto(index: number) {
  const photos = photoSlots.map(slot => draft[slot])
  photos.splice(index, 1)
  draft.cover = photos[0] || ''
  draft.image2 = photos[1]
  draft.image3 = photos[2]
}

const error = ref('')
const categoryKey = ref(draft.category)
const categoryLevels = computed(() => {
  const path = portalCategoryPath(props.categories, categoryKey.value)
  return ['', ...path.map(category => category.key)].flatMap((parent, index) => {
    const options = props.categories.filter(category => category.parent === parent)
      .sort((left, right) => left.order - right.order)
      .map(category => ({ value: category.key, label: category.name }))
    if (!options.length) return []
    if (index > 1) options.unshift({ value: parent, label: '归入上一级' })
    return [{
      parent,
      value: path[index]?.key ?? (index > 1 ? parent : ''),
      label: index === 0 ? '请选择大分类' : `请选择第 ${index} 级细分类`,
      options
    }]
  })
})

function selectCategory(key: string) {
  categoryKey.value = key
  const selection = props.categories.find(category => category.key === key)
  draft.category = selection?.parent ? selection.key : ''
}

async function uploadPhoto(option: UploadRequestOptions, slot: PhotoSlot) {
  const file = option.file as File
  if (!file || uploading.value) return
  uploadingSlot.value = slot
  error.value = ''
  try {
    draft[slot] = (await portalProductsApi.upload(file, uploads.signal)).id
  } catch {
    error.value = '图片上传失败，请检查格式和文件大小。'
  } finally {
    uploadingSlot.value = undefined
  }
}

async function save() {
  if (saving.value || uploading.value) return
  if (!draft.category) {
    error.value = '请选择分类。'
    return
  }
  saving.value = true
  error.value = ''
  try {
    await portalProductsApi.save({
      code: props.product?.code ?? '', version: props.product?.version ?? 0,
      draft: { ...draft, sort_order: Number(sortOrder.value) }
    })
    open.value = false
    emit('saved')
  } catch (cause) {
    error.value = isAxiosError(cause) && cause.response?.status === 409
      ? '草稿未保存。产品已更新，可能刚完成翻译。请先复制本次修改，刷新列表后重新编辑。'
      : '草稿未保存，请检查资料或重新打开最新版本后重试。'
  } finally {
    saving.value = false
  }
}
</script>
