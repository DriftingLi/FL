<template>
  <UiDialog
    v-model="open" :title="product ? '编辑产品' : '新增产品'" width="680px"
    confirm-text="保存草稿" :confirm-loading="saving" :confirm-disabled="uploading"
    :close-on-click-modal="false" @confirm="save"
  >
    <p v-if="product?.published" class="mb-3">保存后生成待发布修改，发布确认后官网才会更新。</p>
    <div class="grid gap-3 sm:grid-cols-2">
      <p v-if="product">产品编号 {{ product.code }}</p>
      <fieldset class="grid gap-2 sm:col-span-2">
        <legend>分类</legend>
        <div class="grid gap-2 sm:grid-cols-2">
          <UiSelect
            v-for="level in categoryLevels" :key="level.parent"
            :model-value="level.value" :options="level.options" :aria-label="level.label"
            :placeholder="level.label" @update:model-value="selectCategory(String($event ?? ''))"
          />
        </div>
      </fieldset>
      <label class="grid gap-1">中文名
        <UiInput v-model="draft.name_zh" :maxlength="160" />
      </label>
      <label class="grid gap-1">中文型号
        <UiInput v-model="draft.model" :maxlength="100" />
      </label>
      <label class="grid gap-1">英文名
        <UiInput v-model="draft.name_en" :maxlength="160" />
      </label>
      <label class="grid gap-1">俄文名
        <UiInput v-model="draft.name_ru" :maxlength="160" />
      </label>
      <label class="grid gap-1">排序（数值小的排在前面）
        <UiInput v-model="sortOrder" type="number" min="0" max="1000000" />
      </label>
      <label class="grid gap-1 sm:col-span-2">中文简介
        <UiInput v-model="draft.description" type="textarea" :rows="3" :maxlength="2000" />
      </label>
      <fieldset class="grid gap-2 sm:col-span-2">
        <legend>英文和俄文型号、简介</legend>
        <p>留空的字段会显示相应的中文内容。</p>
        <div class="grid gap-3 sm:grid-cols-2">
          <label class="grid gap-1">英文型号
            <UiInput v-model="draft.model_en" :maxlength="100" />
          </label>
          <label class="grid gap-1">俄文型号
            <UiInput v-model="draft.model_ru" :maxlength="100" />
          </label>
          <label class="grid gap-1">英文简介
            <UiInput v-model="draft.description_en" type="textarea" :rows="3" :maxlength="2000" />
          </label>
          <label class="grid gap-1">俄文简介
            <UiInput v-model="draft.description_ru" type="textarea" :rows="3" :maxlength="2000" />
          </label>
        </div>
      </fieldset>
      <div class="grid gap-2 sm:col-span-2">
        <PortalProductCover :cover="draft.cover" />
        <label class="grid gap-1">封面图片（JPEG、PNG，最大 8 MB）
          <input type="file" accept="image/jpeg,image/png" :disabled="uploading || saving" @change="upload" />
        </label>
        <p v-if="uploading" role="status">正在上传封面…</p>
        <UiButton v-if="draft.cover" class="justify-self-start" variant="text" :disabled="uploading || saving" @click="draft.cover = ''">
          移除封面
        </UiButton>
      </div>
    </div>
    <p v-if="error" class="mt-3" role="alert">{{ error }}</p>
  </UiDialog>
</template>

<script setup lang="ts">
import { computed, reactive, ref } from 'vue'
import { portalProductsApi, type Category, type Fields, type Product } from '@/api/portalProducts'
import UiDialog from '@/components/ui/UiDialog.vue'
import UiInput from '@/components/ui/UiInput.vue'
import UiSelect from '@/components/ui/UiSelect.vue'
import UiButton from '@/components/ui/UiButton.vue'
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
const uploading = ref(false)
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

async function upload(event: Event) {
  const input = event.currentTarget as HTMLInputElement
  const file = input.files?.[0]
  if (!file || uploading.value) return
  uploading.value = true
  error.value = ''
  try {
    draft.cover = (await portalProductsApi.upload(file)).id
  } catch {
    error.value = '封面上传失败，请检查格式和文件大小。'
  } finally {
    uploading.value = false
    input.value = ''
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
  } catch {
    error.value = '草稿未保存，请检查资料或重新打开最新版本后重试。'
  } finally {
    saving.value = false
  }
}
</script>
