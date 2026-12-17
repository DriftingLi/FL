<script setup lang="ts">
import { onMounted, onBeforeUnmount, ref, computed } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { portalProductsApi, type Category } from '@/api/portalProducts'
import PortalProductEditor from '@/components/admin/portalProducts/PortalProductEditor.vue'
import ProductPreview from '@/components/admin/portalProducts/ProductPreview.vue'
import {
  base,
  editPath,
  reviewPath,
  workspace,
  states,
  fieldLabel,
  problemText,
  reasons,
} from '@/components/admin/portalProducts/workspace'
import UiAlert from '@/components/ui/UiAlert.vue'
import UiButton from '@/components/ui/UiButton.vue'
import UiCard from '@/components/ui/UiCard.vue'
import UiTag from '@/components/ui/UiTag.vue'

const route = useRoute()
const router = useRouter()
const code = computed(() => String(route.params.code || ''))
const { data, draft, dirty, save, busy, uploading, pending, conflict, backup, decide, reload, message, messageKind } = workspace(
  () => code.value,
)
const categories = ref<Category[]>([])
const preview = ref(false)
const back = computed(() => (route.query.from === 'review' ? reviewPath(code.value) : base))
const needsReload = computed(() => messageKind.value === 'load' || messageKind.value === 'conflict')
const messageType = computed(() => (messageKind.value === 'validation' ? 'warning' : 'error'))
const statusText = computed(() => uploading.value ? '上传中' : busy.value ? '保存中' : dirty.value ? '有未保存的修改' : code.value ? '已保存' : '新草稿')
const statusTone = computed(() => dirty.value ? 'text-warn-strong' : 'text-ink-2')
async function submit(review = false) {
  if (busy.value || uploading.value) return
  const saved = dirty.value || !code.value ? await save() : data.value?.product
  if (!saved) return
  if (review) await router.push({ ...reviewPath(saved.code), query: route.query })
  else if (!code.value) await router.replace(editPath(saved.code))
}
function shortcut(e: KeyboardEvent) {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
    e.preventDefault()
    void submit()
  }
}
onMounted(async () => {
  window.addEventListener('keydown', shortcut)
  try {
    categories.value = (await portalProductsApi.list({ page: 1, page_size: 1 })).categories
  } catch {
    message.value = '分类加载失败，请刷新页面。'
  }
})
onBeforeUnmount(() => window.removeEventListener('keydown', shortcut))
</script>
<template>
  <div class="grid gap-4 pb-28 md:pb-0">
    <header
      class="fixed inset-x-0 bottom-0 z-20 flex flex-wrap items-center gap-2 rounded-card border border-line bg-panel p-3 shadow-card md:sticky md:inset-auto md:top-[var(--topbar-height)] md:z-10"
    >
      <UiButton @click="router.push({ ...back, query: route.query })">← 返回</UiButton>
      <div class="min-w-0">
        <strong class="block truncate text-ink">{{ code ? '编辑产品 · ' + code : '新增产品' }}</strong>
        <span class="text-xs" :class="statusTone" role="status">{{ statusText }}</span>
      </div>
      <div class="ml-auto flex flex-wrap items-center gap-2">
        <UiButton class="xl:hidden" @click="preview = !preview">{{ preview ? '编辑' : '预览' }}</UiButton>
        <UiButton :disabled="uploading || busy || conflict" @click="submit()">保存草稿</UiButton>
        <UiButton variant="primary" :disabled="uploading || busy || conflict" @click="submit(true)">审核发布</UiButton>
      </div>
    </header>
    <UiAlert v-if="message" :type="messageType" :title="message" :closable="false" show-icon>
      <UiButton v-if="needsReload" size="small" :disabled="busy || uploading" @click="reload">保留本地副本并重新加载</UiButton>
    </UiAlert>
    <details v-if="backup" class="rounded-card border border-line bg-panel p-3 shadow-card">
      <summary class="cursor-pointer text-sm font-medium text-ink-2">本地未保存副本（仅作对照）</summary>
      <div class="mt-3"><ProductPreview :draft="backup" /></div>
    </details>
    <div v-if="data" class="flex flex-wrap items-center gap-2 text-sm text-ink-2">
      <UiTag size="small" :tone="data.status.status === 'done' ? 'success' : data.status.status === 'failed' ? 'danger' : 'warning'">{{ states[data.status.status] || '未翻译' }}</UiTag>
      <span>{{ data.product.draft.name_zh && data.product.draft.cover ? '名称及封面已填写' : '请补充产品名称和封面' }}</span>
      <UiTag v-for="i in data.issues" :key="i.key" tone="warning" size="small">{{ fieldLabel[i.key] }} · {{ reasons[i.reason] }}</UiTag>
      <span v-if="!data.issues.length && problemText(data.status.problems)" class="text-warn-strong">{{ problemText(data.status.problems) }}</span>
    </div>
    <div v-if="!code || data" class="grid items-start gap-4 xl:grid-cols-[minmax(0,55fr)_minmax(0,45fr)]">
      <UiCard :class="{ 'hidden xl:block': preview }">
        <fieldset :inert="busy" :disabled="busy" class="min-w-0">
          <PortalProductEditor
            :key="code + '-' + data?.product.version"
            v-model:busy="uploading"
            :product="data?.product"
            :categories="categories"
            :draft="draft"
            :locked="dirty || busy || pending || uploading || !code"
            :translating="busy"
            @translate="decide($event, true)"
          />
        </fieldset>
      </UiCard>
      <div class="min-w-0 xl:sticky xl:top-24" :class="{ 'hidden xl:block': !preview }">
        <ProductPreview :draft="draft" />
      </div>
    </div>
  </div>
</template>
