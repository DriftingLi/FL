<template>
  <UiDialog
    v-model="open" title="批量导入官网产品" width="640px" :close-on-click-modal="false"
    confirm-text="确认导入草稿" :confirm-loading="importing" :confirm-disabled="!result?.token || checking"
    @confirm="confirm"
  >
    <div class="grid gap-3">
      <p>下载模板，每行填写一款产品。产品编号可留空，确认导入时自动生成。把封面图片放在 ZIP 根目录，文件名与表格一致。</p>
      <p>已有译文可直接填入对应列。发布时仍为空的译文字段会显示中文。原模板也可以导入。</p>
      <UiButton class="justify-self-start" @click="download">下载 Excel 模板</UiButton>
      <label class="grid gap-1">产品 Excel
        <input type="file" accept=".xlsx" :disabled="checking || importing" @change="choose($event, 'excel')" />
      </label>
      <label class="grid gap-1">封面图片 ZIP
        <input type="file" accept=".zip" :disabled="checking || importing" @change="choose($event, 'zip')" />
      </label>
      <UiButton class="justify-self-start" :loading="checking" :disabled="!excel || !archive || importing" @click="precheck">预检文件</UiButton>
      <UiCheckbox v-model="autoTranslate" :disabled="importing" label="导入后自动补齐英文、俄文名称和简介" />
      <p v-if="error" role="alert">{{ error }}</p>
      <div v-if="result">
        <ul v-if="result.issues.length" class="list-disc space-y-1 pl-5" role="alert">
          <li v-for="issue in result.issues" :key="issue.row">第 {{ issue.row }} 行：{{ issue.message }}</li>
        </ul>
        <div v-else role="status">
          <p>预检通过，确认后将创建 {{ result.count }} 款草稿。</p>
          <p v-if="result.codes.length" class="break-words">{{ result.codes.join('、') }}</p>
        </div>
      </div>
    </div>
  </UiDialog>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import { portalProductsApi, type Preview } from '@/api/portalProducts'
import UiButton from '@/components/ui/UiButton.vue'
import UiCheckbox from '@/components/ui/UiCheckbox.vue'
import UiDialog from '@/components/ui/UiDialog.vue'

const open = defineModel<boolean>({ required: true })
const emit = defineEmits<{ imported: [] }>()
const excel = ref<File>()
const archive = ref<File>()
const result = ref<Preview>()
const checking = ref(false)
const importing = ref(false)
const autoTranslate = ref(true)
const error = ref('')

function choose(event: Event, kind: 'excel' | 'zip') {
  const file = (event.currentTarget as HTMLInputElement).files?.[0]
  if (kind === 'excel') excel.value = file
  else archive.value = file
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
  result.value = undefined
  error.value = ''
  try {
    result.value = await portalProductsApi.preview(excel.value, archive.value)
  } catch {
    error.value = '预检失败，请按错误提示检查文件和模板。'
  } finally {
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
