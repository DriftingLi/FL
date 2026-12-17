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
import UiButton from '@/components/ui/UiButton.vue'
import UiCard from '@/components/ui/UiCard.vue'
const route = useRoute(),
  router = useRouter()
const code = computed(() => String(route.params.code || ''))
const { data, draft, dirty, save, busy, uploading, pending, conflict, backup, decide, reload, message } = workspace(
  () => code.value,
)
const categories = ref<Category[]>([])
const preview = ref(false)
const back = computed(() => (route.query.from === 'review' ? reviewPath(code.value) : base))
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
  <div class="grid gap-4 pb-24 md:pb-0">
    <header
      class="fixed inset-x-0 bottom-0 md:sticky md:inset-auto md:top-0 z-10 flex flex-wrap items-center gap-3 rounded-xl bg-panel p-3"
    >
      <UiButton @click="router.push({ ...back, query: route.query })">← 返回</UiButton>
      <strong>{{ code ? '编辑产品 · ' + code : '新增产品' }}</strong>
      <span class="mr-auto text-sm" role="status">{{
        uploading ? '上传中' : busy ? '保存中' : dirty ? '有未保存的修改' : code ? '已保存' : '新草稿'
      }}</span>
      <UiButton class="xl:hidden" @click="preview = !preview">{{ preview ? '编辑' : '预览' }}</UiButton>
      <UiButton :disabled="uploading || busy || conflict" @click="submit()">保存草稿</UiButton>
      <UiButton variant="primary" :disabled="uploading || busy || conflict" @click="submit(true)"
        >审核发布</UiButton
      >
    </header>
    <div v-if="message" role="alert">{{ message }} <UiButton @click="reload">保留本地副本并重新加载</UiButton></div>
    <details v-if="backup">
      <summary>本地未保存副本</summary>
      <ProductPreview :draft="backup" />
      <pre class="whitespace-pre-wrap">{{ backup }}</pre>
    </details>
    <p v-if="data" class="text-sm">
      {{ problemText(data.status.problems) }} {{ states[data.status.status] }}
      {{ data.issues?.map((i) => fieldLabel[i.key] + ' ' + reasons[i.reason]).join(' · ') }}
    </p>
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
            @translate="decide($event, true)"
          />
        </fieldset>
      </UiCard>
      <div class="min-w-0 xl:sticky xl:top-20" :class="{ 'hidden xl:block': !preview }">
        <ProductPreview :draft="draft" />
      </div>
    </div>
  </div>
</template>
