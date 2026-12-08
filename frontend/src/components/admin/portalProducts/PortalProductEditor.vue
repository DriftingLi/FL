<template>
  <UiDialog
    v-model="open" :title="product ? '编辑产品' : '新增产品'" width="680px"
    confirm-text="保存草稿" :confirm-loading="saving" :confirm-disabled="uploading"
    :close-on-click-modal="false" @confirm="save"
  >
    <p v-if="product?.published" class="mb-3">保存后生成待发布修改，发布确认后官网才会更新。</p>
    <div class="grid gap-3 sm:grid-cols-2">
      <label class="grid gap-1">产品编号
        <UiInput v-model="code" :disabled="Boolean(product)" :maxlength="64" />
      </label>
      <label class="grid gap-1">分类
        <UiSelect v-model="draft.category" :options="categoryOptions" placeholder="请选择分类" />
      </label>
      <label class="grid gap-1">中文名
        <UiInput v-model="draft.name_zh" :maxlength="160" />
      </label>
      <label class="grid gap-1">型号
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
      <label class="grid gap-1 sm:col-span-2">简介
        <UiInput v-model="draft.description" type="textarea" :rows="3" :maxlength="2000" />
      </label>
      <div class="grid gap-2 sm:col-span-2">
        <PortalProductCover :cover="draft.cover" />
        <label class="grid gap-1">封面图片（JPEG、PNG、WebP，最大 8 MB）
          <input type="file" accept="image/jpeg,image/png,image/webp" :disabled="uploading || saving" @change="upload" />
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
import { reactive, ref } from 'vue'
import { portalProductsApi, type Fields, type Product } from '@/api/portalProducts'
import UiDialog from '@/components/ui/UiDialog.vue'
import UiInput from '@/components/ui/UiInput.vue'
import UiSelect, { type UiSelectOption } from '@/components/ui/UiSelect.vue'
import UiButton from '@/components/ui/UiButton.vue'
import PortalProductCover from './PortalProductCover.vue'

const props = defineProps<{ product?: Product, categoryOptions: UiSelectOption[] }>()
const emit = defineEmits<{ saved: [] }>()
const open = defineModel<boolean>({ required: true })

const code = ref(props.product?.code ?? '')
const draft = reactive<Fields>(props.product ? { ...props.product.draft } : {
  category: '', name_zh: '', name_en: '', name_ru: '', model: '', description: '', cover: '', sort_order: 0
})
const sortOrder = ref(draft.sort_order)
const saving = ref(false)
const uploading = ref(false)
const error = ref('')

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
  if (!String(code.value).trim() || !draft.category) {
    error.value = '请填写产品编号并选择分类。'
    return
  }
  saving.value = true
  error.value = ''
  try {
    await portalProductsApi.save({
      code: String(code.value), version: props.product?.version ?? 0,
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
