<template>
  <div class="flex flex-col gap-4">
    <UiPageHeader title="官网产品">
      <template #actions>
        <UiButton :icon="'rotate-cw'" circle aria-label="刷新" @click="reload" />
        <UiButton @click="importOpen = true">批量导入</UiButton>
        <UiButton variant="primary" @click="edit()">新增产品</UiButton>
      </template>
    </UiPageHeader>

    <UiCard>
      <UiFilterBar>
        <template #filters>
          <UiInput v-model="search" class="w-56" aria-label="搜索产品" placeholder="搜索名称、型号或产品编号" clearable />
          <UiSelect v-model="category" class="w-48" aria-label="产品分类" :options="categoryOptions" filterable />
          <UiSelect v-model="status" class="w-36" aria-label="产品状态" :options="statusOptions" />
        </template>
        <template #actions>
          <UiButton variant="primary" :disabled="!selected.length" @click="review(selected, true)">
            批量上架或发布修改（{{ selected.length }}）
          </UiButton>
          <UiButton :disabled="!selected.length" @click="review(selected, false)">
            批量下架（{{ selected.length }}）
          </UiButton>
        </template>
      </UiFilterBar>

      <UiAsyncSection
        :error="loadError"
        :loading="loading"
        :empty="isEmptyVisible"
        :retrying="retrying"
        :skeleton="false"
        error-title="产品列表加载失败"
        error-description="网络或服务端异常，可重试"
        @retry="retryLoad"
      >
        <el-table
          v-loading="loading"
          :data="visible"
          row-key="code"
          style="width: 100%"
          @selection-change="onSelectionChange"
        >
          <el-table-column type="selection" width="46" reserve-selection />
          <el-table-column label="产品" min-width="240">
            <template #default="{ row }">
              <p class="truncate font-medium text-ink">{{ row.draft.name_zh || '未命名产品' }}</p>
              <p class="truncate text-xs text-ink-3">
                {{ row.code }}<span v-if="row.draft.model"> · {{ row.draft.model }}</span>
              </p>
            </template>
          </el-table-column>
          <el-table-column label="分类" min-width="180" show-overflow-tooltip>
            <template #default="{ row }">{{ categoryName(row.draft.category) }}</template>
          </el-table-column>
          <el-table-column label="状态" width="160">
            <template #default="{ row }">
              <UiTag :tone="STATE[stateOf(row)].tone" size="small">{{ STATE[stateOf(row)].label }}</UiTag>
              <p v-if="translations[row.code]" class="mt-1 text-xs text-ink-3">
                {{ translationText(translations[row.code]) }}
              </p>
            </template>
          </el-table-column>
          <el-table-column label="操作" width="90" fixed="right" align="center">
            <template #default="{ row }">
              <UiMoreMenu :items="rowActions(row)" trigger="text" @select="(key) => onRowAction(key, row)" />
            </template>
          </el-table-column>
        </el-table>

        <template #empty>
          <UiEmptyState description="没有符合条件的产品" size="sm" />
        </template>
      </UiAsyncSection>
    </UiCard>

    <PortalProductEditor
      v-if="editorOpen" v-model="editorOpen" :product="editing" :categories="categories"
      @saved="reload"
    />
    <PortalProductImport v-if="importOpen" v-model="importOpen" @imported="reload" />
    <UiDialog
      v-model="reviewOpen" :title="publishing ? '核对待发布产品' : '确认下架产品'" width="620px" center
      :confirm-text="publishing ? '确认发布' : '确认下架'" :confirm-loading="working"
      :confirm-disabled="targets.length === 0 || targets.length > 100" :close-on-click-modal="false" @confirm="commitPublication"
    >
      <ul class="space-y-3">
        <li v-for="product in targets" :key="product.code" class="border-b border-line pb-3">
          <div class="flex items-start gap-3">
            <template v-if="publishing">
              <PortalProductCover :cover="product.draft.cover" />
              <PortalProductCover v-if="product.draft.image2" :cover="product.draft.image2" />
              <PortalProductCover v-if="product.draft.image3" :cover="product.draft.image3" />
            </template>
            <div class="min-w-0">
              <p class="font-medium text-ink">{{ (publishing ? product.draft.name_zh : product.live.name_zh) || product.code }}</p>
              <p class="text-xs text-ink-3">{{ product.code }} · {{ categoryName(publishing ? product.draft.category : product.live.category) }}</p>
              <p v-if="publishing && product.draft.model" class="text-sm">{{ product.draft.model }}</p>
              <p v-if="publishing && product.draft.name_en" lang="en" class="text-sm">{{ product.draft.name_en }}</p>
              <p v-if="publishing && product.draft.name_ru" lang="ru" class="text-sm">{{ product.draft.name_ru }}</p>
              <p v-if="publishing && product.draft.description" class="whitespace-pre-line text-sm">{{ product.draft.description }}</p>
              <p v-if="publishing && product.draft.description_en" lang="en" class="whitespace-pre-line text-sm">{{ product.draft.description_en }}</p>
              <p v-if="publishing && product.draft.description_ru" lang="ru" class="whitespace-pre-line text-sm">{{ product.draft.description_ru }}</p>
            </div>
          </div>
        </li>
      </ul>
      <UiAlert v-if="actionError" class="mt-3" type="error" :closable="false" show-icon :title="actionError" />
    </UiDialog>
    <UiAlert v-if="notice" type="success" :closable="false" show-icon :title="notice" />
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { portalProductsApi, type Category, type Product, type TranslationStatus } from '@/api/portalProducts'
import { toPage } from '@/api/page'
import { useAdminTable } from '@/composables/useAdminTable'
import UiAlert from '@/components/ui/UiAlert.vue'
import UiAsyncSection from '@/components/ui/UiAsyncSection.vue'
import UiButton from '@/components/ui/UiButton.vue'
import UiCard from '@/components/ui/UiCard.vue'
import UiDialog from '@/components/ui/UiDialog.vue'
import UiEmptyState from '@/components/ui/UiEmptyState.vue'
import UiFilterBar from '@/components/ui/UiFilterBar.vue'
import UiInput from '@/components/ui/UiInput.vue'
import UiMoreMenu, { type UiMoreMenuItem } from '@/components/ui/UiMoreMenu.vue'
import UiPageHeader from '@/components/ui/UiPageHeader.vue'
import UiSelect from '@/components/ui/UiSelect.vue'
import UiTag, { type UiTagTone } from '@/components/ui/UiTag.vue'
import { useConfirm } from '@/composables/useConfirm'
import PortalProductCover from '@/components/admin/portalProducts/PortalProductCover.vue'
import PortalProductEditor from '@/components/admin/portalProducts/PortalProductEditor.vue'
import PortalProductImport from '@/components/admin/portalProducts/PortalProductImport.vue'
import { portalCategoryPath } from '@/utils/portalProductCategories'

type ProductState = 'draft' | 'online' | 'pending' | 'offline'

const STATE: Record<ProductState, { label: string; tone: UiTagTone }> = {
  draft: { label: '草稿', tone: 'neutral' },
  online: { label: '已上架', tone: 'success' },
  pending: { label: '待发布修改', tone: 'warning' },
  offline: { label: '已下架', tone: 'info' },
}
const HAN = /[\u4e00-\u9fff]/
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

const categories = ref<Category[]>([])
const translations = ref<Record<string, TranslationStatus>>({})
const queuing = ref(new Set<string>())
const deleting = ref(new Set<string>())
const notice = ref('')
const search = ref('')
const category = ref('')
const status = ref('')
const selectedRows = ref<Product[]>([])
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

const { loading, loadError, retrying, list: products, isEmpty, load, retry } = useAdminTable<Product>({
  fetch: async () => {
    const result = await portalProductsApi.list()
    categories.value = result.categories
    translations.value = result.translations ?? {}
    return toPage(result.products, result.products.length)
  },
})

const statusOptions = [{ value: '', label: '全部状态' }, ...Object.entries(STATE).map(([value, { label }]) => ({ value, label }))]
const categoryOptions = computed(() => [
  { value: '', label: '全部分类' }, ...categories.value.map(({ key }) => ({ value: key, label: categoryName(key) })),
])
const selectedCodes = computed(() => new Set(selectedRows.value.map(product => product.code)))
const selected = computed(() => visible.value.filter(product => selectedCodes.value.has(product.code)))
const visible = computed(() => {
  const term = String(search.value ?? '').trim().toLowerCase()
  return products.value.filter(product =>
    (!category.value || portalCategoryPath(categories.value, product.draft.category).some(node => node.key === category.value)) &&
    (!status.value || stateOf(product) === status.value) &&
    [product.code, product.draft.name_zh, product.draft.name_en, product.draft.name_ru,
      product.draft.model, product.draft.model_en ?? '', product.draft.model_ru ?? '']
      .some(value => value.toLowerCase().includes(term))
  )
})
const isEmptyVisible = computed(() => isEmpty.value || (!loadError.value && visible.value.length === 0))

function stateOf(product: Product): ProductState {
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
  const needsModel = HAN.test(draft.model) && (!draft.model_en?.trim() || !draft.model_ru?.trim())
  return status !== 'queued' && status !== 'running' && (
    (!!draft.name_zh.trim() && (!draft.name_en.trim() || !draft.name_ru.trim())) ||
    (!!draft.description.trim() && (!draft.description_en?.trim() || !draft.description_ru?.trim())) ||
    needsModel
  )
}

function rowActions(product: Product): UiMoreMenuItem[] {
  const items: UiMoreMenuItem[] = [{ key: 'edit', label: '编辑' }]
  if (canTranslate(product)) items.push({ key: 'translate', label: '补翻译', disabled: queuing.value.has(product.code) })
  if (!product.published || stateOf(product) === 'pending') {
    items.push({ key: 'publish', label: product.published ? '发布修改' : '上架' })
  }
  if (product.published) items.push({ key: 'unpublish', label: '下架', tone: 'danger', divided: true })
  items.push({ key: 'delete', label: '删除', tone: 'danger', divided: true })
  return items
}

function onRowAction(key: string, product: Product) {
  if (key === 'edit') edit(product)
  else if (key === 'translate') void queueTranslation(product.code)
  else if (key === 'publish') review([product], true)
  else if (key === 'unpublish') review([product], false)
  else if (key === 'delete') void removeProduct(product)
}

function onSelectionChange(rows: Product[]) {
  selectedRows.value = rows
}

async function reload() {
  requestNumber += 1
  await load()
}

async function retryLoad() {
  requestNumber += 1
  await retry()
}

async function pollTranslations() {
  if (loading.value || polling) return
  if (!Object.values(translations.value).some(({ status }) => status === 'queued' || status === 'running')) return
  polling = true
  const request = ++requestNumber
  try {
    const result = await portalProductsApi.list()
    if (request !== requestNumber) return
    categories.value = result.categories
    translations.value = result.translations ?? {}
    products.value = result.products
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
    await reload()
  } catch {
    notice.value = '未能排队补翻译，请刷新后再试。'
  } finally {
    queuing.value.delete(code)
  }
}

async function removeProduct(product: Product) {
  if (deleting.value.has(product.code)) return
  const name = product.draft.name_zh || product.code
  const message = product.published
    ? `确定删除产品「${name}」？它当前已上架，官网会立即不可见；产品与它的图片将永久删除，不可恢复。`
    : `确定删除产品「${name}」？删除后不可恢复。`
  try {
    await useConfirm().confirmDanger(message, '删除产品')
  } catch {
    return // 取消确认：不发请求
  }
  deleting.value.add(product.code)
  try {
    await portalProductsApi.remove(product.code, product.version)
    notice.value = `已删除产品「${name}」`
    await reload()
  } catch {
    notice.value = '删除未完成，产品可能已被他人修改，请刷新后重试。'
    await reload()
  } finally {
    deleting.value.delete(product.code)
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
    await reload()
  } catch {
    actionError.value = '操作未完成。请检查名称和封面是否齐全，或刷新列表后重试。'
  } finally {
    working.value = false
  }
}

onMounted(() => {
  void reload()
  refreshTimer = setInterval(pollTranslations, 4000)
})
onUnmounted(() => clearInterval(refreshTimer))
</script>
