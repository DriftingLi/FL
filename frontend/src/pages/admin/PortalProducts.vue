<template>
  <div class="flex flex-col gap-4">
    <UiPageHeader title="官网产品">
      <template #actions>
        <UiButton :icon="'rotate-cw'" circle aria-label="刷新" @click="reload" />
        <UiButton @click="navigate(reviewPath(), { audit: 'ru' })">俄文检测与修复</UiButton>
        <UiButton @click="navigate(reviewPath(), { audit: '1' })">检测译文异常</UiButton>
        <UiButton @click="importOpen = true">批量导入</UiButton>
        <UiButton variant="primary" :icon="'plus'" @click="edit()">新增产品</UiButton>
      </template>
    </UiPageHeader>

    <div class="grid grid-cols-2 gap-3 md:grid-cols-5" role="group" aria-label="按产品状态筛选">
      <button
        v-for="(label, k) in counters"
        :key="k"
        type="button"
        class="flex cursor-pointer flex-col items-start gap-1 rounded-card border bg-panel p-4 text-left shadow-card transition-[border-color,box-shadow,transform] duration-[var(--duration-fast)] ease-[var(--ease-default)] hover:-translate-y-0.5 hover:shadow-raised focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ui-500/60"
        :class="isActiveCounter(k) ? 'border-ui-500 bg-ui-soft' : 'border-line'"
        :aria-pressed="isActiveCounter(k)"
        @click="filterCount(k)"
      >
        <span class="text-sm" :class="isActiveCounter(k) ? 'text-ui-soft-ink' : 'text-ink-3'">{{ label }}</span>
        <strong class="font-heading text-2xl font-semibold tabular-nums" :class="isActiveCounter(k) ? 'text-ui-soft-ink' : 'text-ink'">{{ stats[k] || 0 }}</strong>
      </button>
    </div>
    <UiCard>
      <UiFilterBar>
        <template #filters>
          <!-- 三条筛选轴都在服务端执行：分页后只取一页，筛选必须跟着下推。 -->
          <UiInput
            v-model="search" class="w-52" aria-label="搜索产品" placeholder="搜索名称、型号或产品编号" clearable
            @input="onSearchInput"
          />
          <UiSelect
            v-model="category" class="w-44" aria-label="产品分类" placeholder="全部分类" :options="categoryOptions" filterable
            @change="reloadFromFirstPage" @visible-change="onFilterVisible"
          />
          <UiSelect v-model="status" class="w-28" aria-label="产品状态" placeholder="全部状态" :options="statusOptions" @change="reloadFromFirstPage" @visible-change="onFilterVisible" />
          <UiSelect v-model="translation" class="w-32" aria-label="翻译状态" placeholder="译文状态" :options="translationOptions" @change="reloadFromFirstPage" @visible-change="onFilterVisible" />
        </template>
        <template #actions>
          <UiButton @click="navigate(reviewPath(), { codes: selected.map((p) => p.code).join(',') })">进入审核</UiButton>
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
          :data="products"
          row-key="code"
          style="width: 100%"
          @selection-change="onSelectionChange"
        >
          <el-table-column type="selection" width="46" reserve-selection />
          <el-table-column label="封面" width="106">
            <template #default="{ row }">
              <button
                v-if="row.draft.cover"
                type="button"
                class="block cursor-zoom-in rounded-ctl"
                aria-label="放大产品封面"
                @click="photo = row.draft.cover; showPhoto = true"
              >
                <PortalProductCover :cover="row.draft.cover" />
              </button>
              <span v-else class="text-xs text-ink-3">无封面</span>
            </template>
          </el-table-column>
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
          <!-- 状态由服务端在行上给出（row.state）：前端不再拿 draft/live 做 JSON 比较。 -->
          <el-table-column label="状态" width="170">
            <template #default="{ row }">
              <UiTag :tone="stateTag(row).tone" size="small">{{ stateTag(row).label }}</UiTag>
              <p v-if="translations[row.code]" class="mt-1 text-xs leading-relaxed text-ink-3">
                {{ translationText(translations[row.code]) }} {{ problemText(translations[row.code].problems) }}
              </p>
            </template>
          </el-table-column>
          <el-table-column label="最近修改" width="168">
            <template #default="{ row }">{{ new Date(row.updated_at).toLocaleString() }}</template>
          </el-table-column>
          <el-table-column label="操作" width="90" fixed="right" align="center">
            <template #default="{ row }">
              <UiMoreMenu :items="rowActions(row)" trigger="text" :label="'操作 ' + row.code" @select="(key) => onRowAction(key, row)" />
            </template>
          </el-table-column>
        </el-table>

        <template #empty>
          <UiEmptyState description="没有符合条件的产品" size="sm" />
        </template>
      </UiAsyncSection>

      <div class="mt-4">
        <UiPagination
          v-model:current-page="currentPage"
          :page-size="pageSize"
          :total="total"
          @current-change="load"
        />
      </div>
    </UiCard>

    <UiDialog v-model="showPhoto" title="产品图片" width="840px" @confirm="showPhoto = false">
      <PortalProductCover v-if="photo" :cover="photo" full />
    </UiDialog>
    <PortalProductImport v-if="importOpen" v-model="importOpen" @imported="reload" />
    <UiDialog
      v-model="reviewOpen" :title="publishing ? '核对待发布产品' : '确认下架产品'" width="620px" center
      :confirm-text="publishing ? '确认发布' : '确认下架'" :confirm-loading="working"
      :confirm-disabled="targets.length === 0 || targets.length > 100" :close-on-click-modal="false" @confirm="commitPublication"
    >
      <ul class="space-y-3">
        <li v-for="product in targets" :key="product.code" class="border-b border-line pb-3">
          <div class="flex items-start gap-3">
            <!-- 只留封面：附图预览在这里帮不上判断，却会按 3 倍放大请求数。 -->
            <PortalProductCover v-if="publishing" :cover="product.draft.cover" />
            <div class="min-w-0">
              <p class="font-medium text-ink">{{ (publishing ? product.draft.name_zh : product.live.name_zh) || product.code }}</p>
              <UiAlert v-if="publishing && needsTranslation(product)" type="warning" :closable="false" show-icon
                :title="publicationWarning(product.code)" />
              <p class="text-xs text-ink-3">{{ product.code }} · {{ categoryName(publishing ? product.draft.category : product.live.category) }}</p>
              <p v-if="publishing && product.draft.model" class="text-sm">{{ product.draft.model }}</p>
              <p v-if="publishing && product.draft.model_en" lang="en" class="text-sm">{{ product.draft.model_en }}</p>
              <p v-if="publishing && product.draft.model_ru" lang="ru" class="text-sm">{{ product.draft.model_ru }}</p>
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
import { isAxiosError } from 'axios'
import {
  portalProductsApi,
  type AdminProduct,
  type Category,
  type TranslationStatus,
} from '@/api/portalProducts'
import { toPage } from '@/api/page'
import { useAdminTable } from '@/composables/useAdminTable'
import { useConfirm } from '@/composables/useConfirm'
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
import UiPagination from '@/components/ui/UiPagination.vue'
import UiSelect from '@/components/ui/UiSelect.vue'
import UiTag, { type UiTagTone } from '@/components/ui/UiTag.vue'
import PortalProductCover from '@/components/admin/portalProducts/PortalProductCover.vue'
import PortalProductImport from '@/components/admin/portalProducts/PortalProductImport.vue'
import { editPath, reviewPath, problemText } from '@/components/admin/portalProducts/workspace'
import { mergeCategories, mergeProducts, mergeTranslations } from '@/components/admin/portalProducts/listState'
import { indexPortalCategories } from '@/utils/portalProductCategories'
import { useRouter } from 'vue-router'

type ProductState = 'draft' | 'online' | 'pending' | 'offline'

const STATE: Record<ProductState, { label: string; tone: UiTagTone }> = {
  draft: { label: '草稿', tone: 'neutral' },
  online: { label: '已上架', tone: 'success' },
  pending: { label: '待发布修改', tone: 'warning' },
  offline: { label: '已下架', tone: 'info' },
}
const HAN = /\p{Script=Han}/u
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
const selectedRows = ref<AdminProduct[]>([])
const router = useRouter()
const stats = ref<Record<string, number>>({})
const photo = ref('')
const showPhoto = ref(false)
const translation = ref('')
const counters = { all: '全部产品', online: '已上架', pending: '待发布修改', draft: '未上架草稿', issues: '翻译异常' }
const translationOptions = Object.entries({
  '': '全部翻译状态', queued: '排队中', running: '翻译中', done: '翻译完成', failed: '翻译失败', review: '待核对', issues: '全部异常',
}).map(([value, label]) => ({ value, label }))
function filterCount(k: string) {
  status.value = ['all', 'issues'].includes(k) ? '' : k
  translation.value = k === 'issues' ? 'issues' : ''
  reloadFromFirstPage()
}
function isActiveCounter(k: string) {
  if (k === 'all') return !status.value && !translation.value
  if (k === 'issues') return translation.value === 'issues'
  return status.value === k && !translation.value
}
const importOpen = ref(false)
const scrollKey = 'portal-product-return'
const reviewOpen = ref(false)
const publishing = ref(false)
const targets = ref<AdminProduct[]>([])
const working = ref(false)
const actionError = ref('')
const translationPending = ref(false)
const filterOpen = ref(false)
let refreshTimer: ReturnType<typeof setInterval>
let requestNumber = 0
let polling = false
let searchTimer: ReturnType<typeof setTimeout> | undefined

const {
  loading, loadError, retrying, list: products, isEmpty, total, currentPage, pageSize, load, retry,
} = useAdminTable<AdminProduct>({
  pageSize: 20,
  fetch: async (paging) => {
    const result = await portalProductsApi.list({
      page: paging.page,
      page_size: paging.pageSize,
      keyword: String(search.value ?? '').trim() || undefined,
      category: category.value || undefined,
      status: status.value || undefined,
      translation: translation.value || undefined,
    })
    void portalProductsApi.stats?.().then((r) => { stats.value = r.counts }).catch(() => {})
    categories.value = mergeCategories(categories.value, result.categories)
    translations.value = mergeTranslations(translations.value, result.translations ?? {})
    translationPending.value = result.translation_pending
    return toPage(result.products, result.total)
  },
})

const statusOptions = [{ value: '', label: '全部状态' }, ...Object.entries(STATE).map(([value, { label }]) => ({ value, label }))]

/** 分类 key → 完整路径名；只在分类表变化时重建一次。 */
const categoryIndex = computed(() => indexPortalCategories(categories.value))
const categoryOptions = computed(() => [
  { value: '', label: '全部分类' },
  ...categories.value.map(({ key }) => ({ value: key, label: categoryIndex.value.pathName(key) })),
])
const selected = computed(() => selectedRows.value)
const isEmptyVisible = computed(() => isEmpty.value || (!loadError.value && products.value.length === 0))

function categoryName(key: string) { return categoryIndex.value.pathName(key) }

function stateTag(row: AdminProduct): { label: string; tone: UiTagTone } {
  return STATE[row.state as ProductState] ?? STATE.draft
}

function reloadFromFirstPage() {
  currentPage.value = 1
  void load()
}

function onSearchInput() {
  if (searchTimer) clearTimeout(searchTimer)
  searchTimer = setTimeout(reloadFromFirstPage, 300)
}

function translationText(current: TranslationStatus) {
  if (current.status === 'queued') return current.reason ? '翻译等待重试' : translationLabels.queued
  return translationFailures[current.reason] || translationLabels[current.status]
}

function publicationWarning(code: string) {
  const current = translations.value[code]
  const message = current && current.status !== 'done' ? translationText(current) : '译文不完整'
  return `${message}。现在发布将使用当前草稿，补译后需再次发布。`
}

function needsTranslation({ code, draft, issues }: AdminProduct) {
  if (issues?.length) return true
  const state = translations.value[code]?.status
  const needsModel = HAN.test(draft.model) && (!draft.model_en?.trim() || !draft.model_ru?.trim())
  return (!!state && state !== 'done') || (
    (!!draft.name_zh.trim() && (!draft.name_en.trim() || !draft.name_ru.trim())) ||
    (!!draft.description.trim() && (!draft.description_en?.trim() || !draft.description_ru?.trim())) ||
    needsModel
  )
}

function canTranslate(product: AdminProduct) {
  const state = translations.value[product.code]?.status
  return state !== 'queued' && state !== 'running' && needsTranslation(product)
}

function rowActions(product: AdminProduct): UiMoreMenuItem[] {
  const items: UiMoreMenuItem[] = [{ key: 'edit', label: '编辑' }]
  if (product.state !== 'online') items.push({ key: 'review', label: '审核' })
  if (canTranslate(product)) items.push({ key: 'translate', label: '补翻译', disabled: queuing.value.has(product.code) })
  if (!product.published || product.state === 'pending') {
    items.push({ key: 'publish', label: product.published ? '发布修改' : '上架' })
  }
  if (product.published) items.push({ key: 'unpublish', label: '下架', tone: 'danger', divided: true })
  items.push({ key: 'delete', label: '删除', tone: 'danger', divided: true })
  return items
}

function onRowAction(key: string, product: AdminProduct) {
  if (key === 'edit') edit(product)
  else if (key === 'review') navigate(reviewPath(product.code))
  else if (key === 'translate') void queueTranslation(product.code)
  else if (key === 'publish') review([product], true)
  else if (key === 'unpublish') review([product], false)
  else if (key === 'delete') void removeProduct(product)
}

function onSelectionChange(rows: AdminProduct[]) { selectedRows.value = rows }

async function reload() {
  requestNumber += 1
  await load()
}

async function reloadAfterDelete() {
  if (products.value.length <= 1 && currentPage.value > 1) currentPage.value -= 1
  await reload()
}

async function retryLoad() {
  requestNumber += 1
  await retry()
}

function onFilterVisible(visible: boolean) {
  if (visible) {
    filterOpen.value = true
    return
  }
  filterOpen.value = false
  void pollTranslations()
}

/** 译文进度轮询：只在服务端说仍有任务时继续；筛选下拉打开或页面隐藏时暂缓，避免操作中途列表/选项被替换。 */
async function pollTranslations() {
  if (loading.value || polling || !translationPending.value || filterOpen.value || document.hidden) return
  polling = true
  const request = ++requestNumber
  try {
    const result = await portalProductsApi.list({
      page: currentPage.value,
      page_size: pageSize.value,
      keyword: String(search.value ?? '').trim() || undefined,
      category: category.value || undefined,
      status: status.value || undefined,
      translation: translation.value || undefined,
    })
    if (request !== requestNumber || filterOpen.value) return
    categories.value = mergeCategories(categories.value, result.categories)
    translations.value = mergeTranslations(translations.value, result.translations ?? {})
    translationPending.value = result.translation_pending
    products.value = mergeProducts(products.value, result.products)
    total.value = result.total
  } catch {
    // 保留上一次状态，下个周期再试。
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

async function removeProduct(product: AdminProduct) {
  if (deleting.value.has(product.code)) return
  const name = product.draft.name_zh || product.code
  const message = product.published
    ? `确定删除产品「${name}」？它当前已上架，官网会立即不可见；产品与它的图片将永久删除，不可恢复。`
    : `确定删除产品「${name}」？删除后不可恢复。`
  try {
    await useConfirm().confirmDanger(message, '删除产品')
  } catch {
    return
  }
  deleting.value.add(product.code)
  try {
    await portalProductsApi.remove(product.code, product.version)
    notice.value = `已删除产品「${name}」`
    await reloadAfterDelete()
  } catch {
    notice.value = '删除未完成，产品可能已被他人修改，请刷新后重试。'
    await reload()
  } finally {
    deleting.value.delete(product.code)
  }
}

function navigate(path: ReturnType<typeof editPath>, query: Record<string, string> = {}) {
  sessionStorage.setItem(scrollKey, JSON.stringify({
    q: search.value, c: category.value, s: status.value, t: translation.value, page: currentPage.value, y: window.scrollY,
  }))
  void router.push({ ...path, query })
}
function edit(product?: AdminProduct) { navigate(editPath(product?.code)) }

function review(productsToReview: AdminProduct[], publish: boolean) {
  publishing.value = publish
  targets.value = productsToReview.filter((product) => publish ? product.state !== 'online' : product.published)
  actionError.value = targets.value.length ? '' : '所选产品中没有可执行此操作的记录。'
  if (targets.value.length > 100) actionError.value = '每次最多处理 100 款产品，请缩小选择范围。'
  reviewOpen.value = true
}

async function commitPublication() {
  if (working.value || !targets.value.length || targets.value.length > 100) return
  const risky = targets.value.filter(needsTranslation)
  if (publishing.value && risky.length) {
    try {
      await useConfirm().confirm(
        '有 ' + risky.length + ' 款产品翻译未完成或待核对：' + risky.map((p) => p.code).join('、') + '。继续发布当前草稿？',
        '译文尚未完成',
      )
    } catch {
      return
    }
  }
  working.value = true
  actionError.value = ''
  try {
    await portalProductsApi.publication(targets.value.map(({ code, version }) => ({ code, version })), publishing.value)
    notice.value = `已${publishing.value ? '发布' : '下架'} ${targets.value.length} 款产品`
    reviewOpen.value = false
    await reload()
  } catch (error) {
    if (isAxiosError(error) && error.response?.status === 409) {
      actionError.value = '产品已更新，可能刚完成翻译。请关闭窗口，重新核对最新版本。'
      await reload()
    } else {
      actionError.value = '操作未完成。请检查名称和封面是否齐全，或刷新列表后重试。'
    }
  } finally {
    working.value = false
  }
}

onMounted(() => {
  const raw = sessionStorage.getItem(scrollKey)
  if (raw) {
    sessionStorage.removeItem(scrollKey)
    try {
      const v = JSON.parse(raw)
      search.value = v.q
      category.value = v.c
      status.value = v.s
      translation.value = v.t
      currentPage.value = v.page
      void reload().then(() => window.scrollTo(0, v.y))
    } catch {
      void reload()
    }
  } else void reload()
  refreshTimer = setInterval(pollTranslations, 4000)
})
onUnmounted(() => {
  clearInterval(refreshTimer)
  if (searchTimer) clearTimeout(searchTimer)
})
</script>
