<template>
  <UiDialog
    v-model="open" title="批量导入官网产品" width="640px" center :close-on-click-modal="false"
    confirm-text="确认导入草稿" :confirm-loading="importing" :confirm-disabled="!result?.token || checking"
    @confirm="confirm"
  >
    <div class="grid gap-3">
      <p class="text-sm text-ink-3">每行填写一款产品。点击 A 列单元格，从下拉列表选择完整分类路径。新版模板在确认导入时自动生成产品编号。每款填 1–3 张轮播图，C 列填封面，M、N 列依次选填附图。图片放在 ZIP 根目录，文件名含扩展名。每张 JPEG 或 PNG 不超过 8 MB，每批最多 100 款、2,000 个文件，Excel ≤ 4 MB，ZIP 压缩前后均 ≤ 100 MB。</p>
      <p class="text-sm text-ink-3">O–R 列依次选填通用、中文、英文、俄文详情图，每组最多 20 张。用分号或换行按展示顺序分隔，如 d01.jpg;d02.jpg。专属组为空时使用通用组。</p>
      <p class="text-sm text-ink-3">已有译文可直接填入对应列。发布时仍为空的译文字段会显示中文。原模板也可以导入。</p>
      <UiButton class="justify-self-start" @click="download">下载 Excel 模板</UiButton>
      <UiFormField label="产品 Excel">
        <UiUpload
          :show-file-list="false" :auto-upload="false" accept=".xlsx" :disabled="checking || importing"
          @change="choose($event, 'excel')"
        >
          <UiButton :disabled="checking || importing">{{ excel?.name ?? '选择 .xlsx 文件' }}</UiButton>
        </UiUpload>
      </UiFormField>
      <UiFormField label="产品图片 ZIP">
        <UiUpload
          :show-file-list="false" :auto-upload="false" accept=".zip" :disabled="checking || importing"
          @change="choose($event, 'zip')"
        >
          <UiButton :disabled="checking || importing">{{ archive?.name ?? '选择 .zip 文件' }}</UiButton>
        </UiUpload>
      </UiFormField>
      <UiButton class="justify-self-start" :loading="checking" :disabled="!excel || !archive || importing" @click="precheck">预检文件</UiButton>
      <div v-if="checking" class="flex items-center gap-2">
        <span role="status">{{ percent < 100 ? `正在上传文件 ${percent}%` : '正在校验并存储图片，请稍候…' }}</span>
        <UiButton variant="text" @click="request?.abort()">取消预检</UiButton>
      </div>
      <UiCheckbox v-model="autoTranslate" :disabled="importing" label="导入后自动补齐名称、含中文的型号和简介的英文、俄文译文" />
      <UiAlert v-if="error" type="error" :closable="false" show-icon :title="error" />
      <div v-if="result">
        <ul v-if="result.issues.length" class="list-disc space-y-1 pl-5" role="alert">
          <li v-for="issue in result.issues" :key="issue.row">第 {{ issue.row }} 行：{{ issue.message }}</li>
        </ul>
        <div v-else role="status">
          <p>预检通过，确认后将创建 {{ result.count }} 款草稿。</p>
          <p v-if="result.image_counts">
            轮播图 {{ result.image_counts.gallery || 0 }} 张；详情图：通用 {{ result.image_counts.common || 0 }} 张，
            中文 {{ result.image_counts.zh || 0 }} 张，英文 {{ result.image_counts.en || 0 }} 张，俄文 {{ result.image_counts.ru || 0 }} 张。
          </p>
          <p v-if="result.codes.length" class="break-words">{{ result.codes.join('、') }}</p>
        </div>
      </div>
    </div>
  </UiDialog>
</template>

<script setup lang="ts">
import { onBeforeUnmount, ref } from 'vue'
import type { UploadFile } from 'element-plus'
import { portalProductsApi, type Preview } from '@/api/portalProducts'
import UiAlert from '@/components/ui/UiAlert.vue'
import UiButton from '@/components/ui/UiButton.vue'
import UiCheckbox from '@/components/ui/UiCheckbox.vue'
import UiDialog from '@/components/ui/UiDialog.vue'
import UiFormField from '@/components/ui/UiFormField.vue'
import UiUpload from '@/components/ui/UiUpload.vue'

const open = defineModel<boolean>({ required: true })
const emit = defineEmits<{ imported: [] }>()
const excel = ref<File>()
const archive = ref<File>()
const result = ref<Preview>()
const checking = ref(false)
const percent = ref(0)
let request: AbortController | undefined
onBeforeUnmount(() => request?.abort())
const importing = ref(false)
const autoTranslate = ref(true)
const error = ref('')

function choose(file: UploadFile, kind: 'excel' | 'zip') {
  if (kind === 'excel') excel.value = file.raw
  else archive.value = file.raw
  result.value = undefined
  error.value = ''
}

async function download() {
  error.value = ''
  try {
    const url = URL.createObjectURL(await portalProductsApi.template())
    const link = document.createElement('a')
    link.href = url
    link.download = 'portal-products.xlsx'
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  } catch {
    error.value = '模板下载失败，请重试。'
  }
}

async function precheck() {
  if (!excel.value || !archive.value || checking.value) return
  checking.value = true
  percent.value = 0
  request = new AbortController()
  result.value = undefined
  error.value = ''
  try {
    const preview = await portalProductsApi.preview(excel.value, archive.value, request.signal, value => { percent.value = value })
    if (!request.signal.aborted) result.value = preview
  } catch {
    if (!request.signal.aborted) error.value = '预检失败，请按错误提示检查文件和模板。'
  } finally {
    request = undefined
    checking.value = false
  }
}

async function confirm() {
  if (!result.value?.token || importing.value) return
  importing.value = true
  error.value = ''
  try {
    await portalProductsApi.confirm(result.value.token, autoTranslate.value)
    open.value = false
    emit('imported')
  } catch {
    error.value = '导入未完成。您可重试；如果产品编号已被使用或预检已过期，请重新预检。'
  } finally {
    importing.value = false
  }
}
</script>
