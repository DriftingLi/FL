<template>
  <section class="flex flex-col gap-4 p-4">
    <header class="flex flex-wrap items-center justify-between gap-3">
      <h1 class="text-xl font-semibold">官网产品</h1>
      <div class="flex flex-wrap gap-2">
        <UiButton @click="importOpen = true">批量导入</UiButton>
        <UiButton variant="primary" @click="edit()">新增产品</UiButton>
      </div>
    </header>

    <div class="flex flex-wrap items-center gap-3">
      <UiInput v-model="search" class="max-w-64" aria-label="搜索产品" placeholder="搜索名称、型号或产品编号" clearable />
      <UiSelect v-model="category" class="max-w-64" aria-label="产品分类" :options="categoryOptions" filterable />
      <UiSelect v-model="status" class="max-w-36" aria-label="产品状态" :options="statusOptions" />
      <UiButton @click="load">刷新</UiButton>
    </div>

    <div v-if="selected.length" class="flex flex-wrap items-center gap-2">
      <span>已选 {{ selected.length }} 款</span>
      <UiButton variant="primary" @click="review(selected, true)">批量上架或发布修改</UiButton>
      <UiButton @click="review(selected, false)">批量下架</UiButton>
    </div>

    <p v-if="loadError" role="alert">产品列表暂时无法加载，请刷新重试。</p>
    <div v-else class="overflow-x-auto">
      <table class="w-full min-w-max text-left">
        <thead class="border-b">
          <tr>
            <th class="p-3">选择</th><th class="p-3">产品</th><th class="p-3">分类</th>
            <th class="p-3">状态</th><th class="p-3">操作</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="product in visible" :key="product.code" class="border-b align-top">
            <td class="p-3">
              <input v-model="selection" type="checkbox" :value="product.code" :aria-label="'选择 ' + product.code" />
            </td>
            <td class="p-3">
              <p class="font-medium">{{ product.draft.name_zh || '未命名产品' }}</p>
              <p>{{ product.code }}<span v-if="product.draft.model"> · {{ product.draft.model }}</span></p>
            </td>
            <td class="p-3">{{ categoryName(product.draft.category) }}</td>
            <td class="p-3">
              <p>{{ stateText[stateOf(product)] }}</p>
              <p v-if="translations[product.code]">{{ translationText(translations[product.code]) }}</p>
            </td>
            <td class="p-3">
              <UiButton variant="text" @click="edit(product)">编辑</UiButton>
              <UiButton
                v-if="canTranslate(product)" variant="text"
                :loading="queuing.has(product.code)" @click="queueTranslation(product.code)"
              >补翻译</UiButton>
              <UiButton v-if="!product.published || stateOf(product) === 'pending'" variant="text" @click="review([product], true)">
                {{ product.published ? '发布修改' : '上架' }}
              </UiButton>
              <UiButton v-if="product.published" variant="text" @click="review([product], false)">下架</UiButton>
            </td>
          </tr>
          <tr v-if="!visible.length"><td colspan="5" class="p-4">{{ loading ? '正在加载…' : '没有符合条件的产品' }}</td></tr>
        </tbody>
      </table>
    </div>

    <PortalProductEditor
      v-if="editorOpen" v-model="editorOpen" :product="editing" :categories="categories"
      @saved="load"
    />
    <PortalProductImport v-if="importOpen" v-model="importOpen" @imported="load" />
    <UiDialog
      v-model="reviewOpen" :title="publishing ? '核对待发布产品' : '确认下架产品'" width="620px"
      :confirm-text="publishing ? '确认发布' : '确认下架'" :confirm-loading="working"
      :confirm-disabled="targets.length === 0 || targets.length > 100" :close-on-click-modal="false" @confirm="commitPublication"
    >
      <ul class="space-y-3">
        <li v-for="product in targets" :key="product.code" class="border-b pb-3">
          <div class="flex items-start gap-3">
            <PortalProductCover v-if="publishing" :cover="product.draft.cover" />
            <div>
              <p class="font-medium">{{ (publishing ? product.draft.name_zh : product.live.name_zh) || product.code }}</p>
              <p>{{ product.code }} · {{ categoryName(publishing ? product.draft.category : product.live.category) }}</p>
              <p v-if="publishing && product.draft.model">{{ product.draft.model }}</p>
              <p v-if="publishing && product.draft.name_en" lang="en">{{ product.draft.name_en }}</p>
              <p v-if="publishing && product.draft.name_ru" lang="ru">{{ product.draft.name_ru }}</p>
              <p v-if="publishing && product.draft.description" class="whitespace-pre-line">{{ product.draft.description }}</p>
              <p v-if="publishing && product.draft.description_en" lang="en" class="whitespace-pre-line">{{ product.draft.description_en }}</p>
              <p v-if="publishing && product.draft.description_ru" lang="ru" class="whitespace-pre-line">{{ product.draft.description_ru }}</p>
            </div>
          </div>
        </li>
      </ul>
      <p v-if="actionError" class="mt-3" role="alert">{{ actionError }}</p>
    </UiDialog>
    <p v-if="notice" role="status">{{ notice }}</p>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { portalProductsApi, type Category, type Product, type TranslationStatus } from '@/api/portalProducts'
import UiButton from '@/components/ui/UiButton.vue'
import UiDialog from '@/components/ui/UiDialog.vue'
import UiInput from '@/components/ui/UiInput.vue'
import UiSelect from '@/components/ui/UiSelect.vue'
import PortalProductCover from '@/components/admin/portalProducts/PortalProductCover.vue'
import PortalProductEditor from '@/components/admin/portalProducts/PortalProductEditor.vue'
import PortalProductImport from '@/components/admin/portalProducts/PortalProductImport.vue'
import { portalCategoryPath } from '@/utils/portalProductCategories'

const products = ref<Product[]>([])
const translations = ref<Record<string, TranslationStatus>>({})
const queuing = ref(new Set<string>())
const categories = ref<Category[]>([])
const loading = ref(false)
const loadError = ref(false)
const notice = ref('')
const search = ref('')
const category = ref('')
const status = ref('')
const selection = ref<string[]>([])
const editorOpen = ref(false)
const editing = ref<Product>()
const importOpen = ref(false)
const reviewOpen = ref(false)
const publishing = ref(false)
const targets = ref<Product[]>([])
const working = ref(false)
const actionError = ref('')
let refreshTimer: ReturnType<typeof setInterval>
let requestNumber = 0
let polling = false

const stateText = { draft: '草稿', online: '已上架', pending: '待发布修改', offline: '已下架' }
const translationLabels: Record<string, string> = {
  queued: '翻译排队中',
  running: '翻译中',
  done: '翻译已完成',
  review: '译文待人工核对和补充',
  failed: '翻译失败，可重试',
}
const translationFailures: Record<string, string> = {
  model_unbound: '翻译失败，请绑定翻译模型后重试',
  model_configuration: '翻译失败，请检查模型配置后重试',
  invalid_output: '译文未通过校验，可重试',
}
const statusOptions = [{ value: '', label: '全部状态' }, ...Object.entries(stateText).map(([value, label]) => ({ value, label }))]
const categoryOptions = computed(() => [
  { value: '', label: '全部分类' }, ...categories.value.map(({ key }) => ({ value: key, label: categoryName(key) }))
])
const selected = computed(() => products.value.filter(product => selection.value.includes(product.code)))
const visible = computed(() => {
  const term = String(search.value ?? '').trim().toLowerCase()
  return products.value.filter(product =>
    (!category.value || portalCategoryPath(categories.value, product.draft.category).some(node => node.key === category.value)) &&
    (!status.value || stateOf(product) === status.value) &&
    [product.code, product.draft.name_zh, product.draft.name_en, product.draft.name_ru, product.draft.model]
      .some(value => value.toLowerCase().includes(term))
  )
})

function stateOf(product: Product): keyof typeof stateText {
  if (!product.published) return product.live.name_zh ? 'offline' : 'draft'
  return JSON.stringify(product.draft) === JSON.stringify(product.live) ? 'online' : 'pending'
}

function categoryName(key: string) {
  return portalCategoryPath(categories.value, key).map(node => node.name).join(' / ') || key
}

function translationText(status: TranslationStatus) {
  return translationFailures[status.reason] || translationLabels[status.status]
}

function canTranslate({ code, draft }: Product) {
  const status = translations.value[code]?.status
  return status !== 'queued' && status !== 'running' && (
    (!!draft.name_zh.trim() && (!draft.name_en.trim() || !draft.name_ru.trim())) ||
    (!!draft.description.trim() && (!draft.description_en?.trim() || !draft.description_ru?.trim()))
  )
}

async function load() {
  loading.value = true
  loadError.value = false
  const request = ++requestNumber
  try {
    await refreshProducts(request)
  } catch {
    if (request === requestNumber) loadError.value = true
  } finally {
    if (request === requestNumber) loading.value = false
  }
}

async function refreshProducts(request: number) {
  const result = await portalProductsApi.list()
  if (request !== requestNumber) return
  products.value = result.products
  categories.value = result.categories
  translations.value = result.translations ?? {}
}

async function pollTranslations() {
  if (loading.value || polling || !Object.values(translations.value).some(({ status }) => status === 'queued' || status === 'running')) return
  polling = true
  try {
    await refreshProducts(++requestNumber)
  } catch {
    // Keep the last status and retry on the next interval.
  } finally {
    polling = false
  }
}

async function queueTranslation(code: string) {
  if (queuing.value.has(code)) return
  queuing.value.add(code)
  try {
    await portalProductsApi.queueTranslation(code)
    notice.value = '已排队补翻译。'
    await load()
  } catch {
    notice.value = '未能排队补翻译，请刷新后再试。'
  } finally {
    queuing.value.delete(code)
  }
}

function edit(product?: Product) {
  editing.value = product
  editorOpen.value = true
}

function review(products: Product[], publish: boolean) {
  publishing.value = publish
  targets.value = products.filter(product => publish ? stateOf(product) !== 'online' : product.published)
  actionError.value = targets.value.length ? '' : '所选产品中没有可执行此操作的记录。'
  if (targets.value.length > 100) actionError.value = '每次最多处理 100 款产品，请缩小选择范围。'
  reviewOpen.value = true
}

async function commitPublication() {
  if (working.value || !targets.value.length || targets.value.length > 100) return
  working.value = true
  actionError.value = ''
  try {
    await portalProductsApi.publication(targets.value.map(({ code, version }) => ({ code, version })), publishing.value)
    notice.value = `已${publishing.value ? '发布' : '下架'} ${targets.value.length} 款产品`
    reviewOpen.value = false
    await load()
  } catch {
    actionError.value = '操作未完成。请检查名称和封面是否齐全，或刷新列表后重试。'
  } finally {
    working.value = false
  }
}

onMounted(() => {
  void load()
  refreshTimer = setInterval(pollTranslations, 4000)
})
onUnmounted(() => clearInterval(refreshTimer))
</script>
