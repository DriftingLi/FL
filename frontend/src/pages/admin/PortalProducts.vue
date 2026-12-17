<template>
  <div class="flex flex-col gap-4">
    <UiPageHeader title="官网产品">
      <template #actions>
        <UiButton :icon="'rotate-cw'" circle aria-label="刷新" @click="reload" />
        <UiButton @click="navigate(reviewPath(),{audit:'ru'})">俄文检测与修复</UiButton>
        <UiButton @click="navigate(reviewPath(),{audit:'1'})">检测译文异常</UiButton>
        <UiButton @click="importOpen = true">批量导入</UiButton>
        <UiButton variant="primary" @click="edit()">新增产品</UiButton>
      </template>
    </UiPageHeader>

    <div class="grid grid-cols-2 gap-3 md:grid-cols-5">
      <button v-for="(label,k) in counters" :key="k" class="rounded-xl bg-panel p-4 text-left" @click="filterCount(k)">
        <span class="text-sm text-ink-3">{{ label }}</span>
        <strong class="mt-1 block text-xl">{{ stats[k] || 0 }}</strong>
      </button>
    </div>
    <UiCard>
      <UiFilterBar>
        <template #filters>
          <!-- 三条筛选轴都在**服务端**执行：分页后只取一页，筛选必须跟着下推，
               否则「筛选只作用于当前页」会给出错误的答案。 -->
          <UiInput
            v-model="search" class="w-56" aria-label="搜索产品" placeholder="搜索名称、型号或产品编号" clearable
            @input="onSearchInput"
          />
          <UiSelect
            v-model="category" class="w-48" aria-label="产品分类" :options="categoryOptions" filterable
            @change="reloadFromFirstPage"
          />
          <UiSelect v-model="status" class="w-36" aria-label="产品状态" :options="statusOptions" @change="reloadFromFirstPage" />
          <UiSelect v-model="translation" aria-label="翻译状态" class="w-36" :options="translationOptions" @change="reloadFromFirstPage"/>
        </template>
        <template #actions>
          <UiButton @click="navigate(reviewPath(),{codes:selected.map(p=>p.code).join(',')})">进入审核</UiButton>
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
            <template #default="{row}"><button aria-label="放大产品封面" v-if="row.draft.cover" @click="photo=row.draft.cover;showPhoto=true"><PortalProductCover :cover="row.draft.cover"/></button></template>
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
          <!-- 状态由服务端在行上给出（row.state）：前端不再拿 draft/live 做 JSON 比较，
               那会在每次渲染时对每一行序列化两遍（本页卡顿的成因之一）。 -->
          <el-table-column label="状态" width="160">
            <template #default="{ row }">
              <UiTag :tone="stateTag(row).tone" size="small">{{ stateTag(row).label }}</UiTag>
              <p v-if="translations[row.code]" class="mt-1 text-xs text-ink-3">
                {{ translationText(translations[row.code]) }} {{ problemText(translations[row.code].problems) }}
              </p>
            </template>
          </el-table-column>
          <el-table-column label="最近修改" width="168"><template #default="{row}">{{ new Date(row.updated_at).toLocaleString() }}</template></el-table-column>
          <el-table-column label="操作" width="184" fixed="right" align="center">
            <template #default="{ row }">
              <UiButton variant="text" @click="edit(row)">编辑</UiButton>
              <UiButton v-if="row.state!=='online'" variant="text" @click="navigate(reviewPath(row.code))">审核</UiButton>
              <UiMoreMenu :items="rowActions(row)" trigger="text" @select="(key) => onRowAction(key, row)" />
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

    <UiDialog v-model="showPhoto" title="产品图片" width="840px" @confirm="showPhoto=false">
      <PortalProductCover v-if="photo" :cover="photo" full/>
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
            <!-- 核对要的是「名字、编号、分类、文案、封面在不在」；附图预览在这里帮不上判断，
                 却会按 3 倍放大请求数（批量上限 100 款 → 最多 300 个 blob 请求）。只留封面。 -->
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
  type TranslationStatus
} from '@/api/portalProducts'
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
import UiPagination from '@/components/ui/UiPagination.vue'
import UiSelect from '@/components/ui/UiSelect.vue'
import UiTag, { type UiTagTone } from '@/components/ui/UiTag.vue'
import { useConfirm } from '@/composables/useConfirm'
import PortalProductCover from '@/components/admin/portalProducts/PortalProductCover.vue'
import {useRouter} from 'vue-router'
import PortalProductImport from '@/components/admin/portalProducts/PortalProductImport.vue'
import {editPath,reviewPath,problemText} from '@/components/admin/portalProducts/workspace'
import { portalCategoryPath } from '@/utils/portalProductCategories'

type ProductState = 'draft' | 'online' | 'pending' | 'offline'

// 状态标签的**展示**归前端，状态**判据**归服务端（行的 state 字段）：两者分开，
// 前端就不再需要拿 draft/live 做 JSON 比较去推导状态。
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
const router=useRouter()
const stats=ref<Record<string,number>>({})
const photo=ref(''),showPhoto=ref(false)
const translation=ref('')
const counters={all:'全部产品',online:'已上架',pending:'待发布修改',draft:'未上架草稿',issues:'翻译异常'}
const translationOptions=Object.entries({'':'全部翻译状态',queued:'排队中',running:'翻译中',done:'翻译完成',failed:'翻译失败',review:'待核对',issues:'全部异常'}).map(([value,label])=>({value,label}))
function filterCount(k:string){
  status.value=['all','issues'].includes(k)?'':k
  translation.value=k==='issues'?'issues':''
  reloadFromFirstPage()
}
const importOpen = ref(false)
const scrollKey = "portal-product-return"
const reviewOpen = ref(false)
const publishing = ref(false)
const targets = ref<AdminProduct[]>([])
const working = ref(false)
const actionError = ref('')
/** 服务端是否还有翻译任务在跑：轮询只由它决定要不要继续（不再看「这一页有没有 running」）。 */
const translationPending = ref(false)
let refreshTimer: ReturnType<typeof setInterval>
let requestNumber = 0
let polling = false
let searchTimer: ReturnType<typeof setTimeout> | undefined

const {
  loading, loadError, retrying, list: products, isEmpty, total, currentPage, pageSize, load, retry
} = useAdminTable<AdminProduct>({
  pageSize: 20,
  fetch: async paging => {
    const result = await portalProductsApi.list({
      page: paging.page,
      page_size: paging.pageSize,
      keyword: String(search.value ?? '').trim() || undefined,
      category: category.value || undefined,
      status: status.value || undefined,translation:translation.value||undefined
    })
    void portalProductsApi.stats?.().then(r=>{stats.value=r.counts}).catch(()=>{})
    categories.value = result.categories
    translations.value = result.translations ?? {}
    translationPending.value = result.translation_pending
    return toPage(result.products, result.total)
  }
})

const statusOptions = [{ value: '', label: '全部状态' }, ...Object.entries(STATE).map(([value, { label }]) => ({ value, label }))]

/**
 * 分类 key → 完整路径名。一次性建表（依赖 categories），避免每行每次渲染都沿父链 find。
 * 分类表 176 条、深 3 层：原来是每行每帧最多 ~528 次比较。
 */
const categoryPaths = computed(() => {
  const map = new Map<string, string>()
  for (const { key } of categories.value) {
    map.set(key, portalCategoryPath(categories.value, key).map(node => node.name).join(' / ') || key)
  }
  return map
})
const categoryOptions = computed(() => [
  { value: '', label: '全部分类' }, ...categories.value.map(({ key }) => ({ value: key, label: categoryName(key) })),
])
// reserve-selection 让勾选跨页保留，所以这里直接读勾选行——不能再拿「当前页过滤结果」去交集。
const selected = computed(() => selectedRows.value)
const isEmptyVisible = computed(() => isEmpty.value || (!loadError.value && products.value.length === 0))

function categoryName(key: string) {
  return categoryPaths.value.get(key) ?? key
}

/** 行状态 → 展示档。行来自 el-table 的插槽（any），在这里窄化一次，模板里不做类型体操。 */
function stateTag(row: AdminProduct): { label: string; tone: UiTagTone } {
  return STATE[row.state as ProductState] ?? STATE.draft
}

/** 筛选变化：回到第一页重装（服务端筛选，翻页后筛选条件不变）。 */
function reloadFromFirstPage() {
  currentPage.value = 1
  void load()
}

/**
 * 搜索去抖：输入框每敲一个字都发请求既费流量又会让结果闪烁。
 * 本页 5 行局部定时器即可，不为它造一个全局 composable（仓内暂无第二处需要）。
 */
function onSearchInput() {
  if (searchTimer) clearTimeout(searchTimer)
  searchTimer = setTimeout(reloadFromFirstPage, 300)
}

function translationText(status: TranslationStatus) {
  if (status.status === 'queued') return status.reason ? '翻译等待重试' : translationLabels.queued
  return translationFailures[status.reason] || translationLabels[status.status]
}

function publicationWarning(code: string) {
  const status = translations.value[code]
  const message = status && status.status !== 'done' ? translationText(status) : '译文不完整'
  return `${message}。现在发布将使用当前草稿，补译后需再次发布。`
}

function needsTranslation({ code, draft,issues }: AdminProduct) {
  if (issues?.length) return true
  const status = translations.value[code]?.status
  const needsModel = HAN.test(draft.model) && (!draft.model_en?.trim() || !draft.model_ru?.trim())
  return (!!status && status !== 'done') || (
    (!!draft.name_zh.trim() && (!draft.name_en.trim() || !draft.name_ru.trim())) ||
    (!!draft.description.trim() && (!draft.description_en?.trim() || !draft.description_ru?.trim())) ||
    needsModel
  )
}

function canTranslate(product: AdminProduct) {
  const status = translations.value[product.code]?.status
  return status !== 'queued' && status !== 'running' && needsTranslation(product)
}

function rowActions(product: AdminProduct): UiMoreMenuItem[] {
  const items: UiMoreMenuItem[] = [{ key: 'edit', label: '编辑' }]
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
  else if (key === 'translate') void queueTranslation(product.code)
  else if (key === 'publish') review([product], true)
  else if (key === 'unpublish') review([product], false)
  else if (key === 'delete') void removeProduct(product)
}

function onSelectionChange(rows: AdminProduct[]) {
  selectedRows.value = rows
}

async function reload() {
  requestNumber += 1
  await load()
}

/**
 * 删除后的重装：若这一页只剩被删的那一行，且不在第一页，先回退一页。
 * 否则会停在一个空页上（total 少了、页还在），看起来像「删完整个列表空了」。
 */
async function reloadAfterDelete() {
  if (products.value.length <= 1 && currentPage.value > 1) {
    currentPage.value -= 1
  }
  await reload()
}

async function retryLoad() {
  requestNumber += 1
  await retry()
}

/**
 * 译文进度轮询：只在**服务端说还有任务在跑**时才继续（translation_pending）。
 * 请求只取当前页 + 当前筛选，不再整表替换——分页之后整表拉一次就等于把分页省下的量还回去。
 */
async function pollTranslations() {
  if (loading.value || polling || !translationPending.value) return
  polling = true
  const request = ++requestNumber
  try {
    const result = await portalProductsApi.list({
      page: currentPage.value,
      page_size: pageSize.value,
      keyword: String(search.value ?? '').trim() || undefined,
      category: category.value || undefined,
      status: status.value || undefined,translation:translation.value||undefined
    })
    if (request !== requestNumber) return
    categories.value = result.categories
    translations.value = result.translations ?? {}
    translationPending.value = result.translation_pending
    products.value = result.products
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
    return // 取消确认：不发请求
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

function navigate(path:ReturnType<typeof editPath>,query:Record<string,string>={}){
 sessionStorage.setItem(scrollKey,JSON.stringify({q:search.value,c:category.value,s:status.value,t:translation.value,page:currentPage.value,y:window.scrollY}))
 void router.push({...path,query})
}
function edit(product?:AdminProduct){navigate(editPath(product?.code))}

function review(products: AdminProduct[], publish: boolean) {
  publishing.value = publish
  targets.value = products.filter(product => publish ? product.state !== 'online' : product.published)
  actionError.value = targets.value.length ? '' : '所选产品中没有可执行此操作的记录。'
  if (targets.value.length > 100) actionError.value = '每次最多处理 100 款产品，请缩小选择范围。'
  reviewOpen.value = true
}

async function commitPublication() {
  if (working.value || !targets.value.length || targets.value.length > 100) return
  const risky=targets.value.filter(needsTranslation)
  if(publishing.value&&risky.length&&!window.confirm('有 '+risky.length+' 款产品翻译未完成或待核对：'+risky.map(p=>p.code).join('、')+'。继续发布当前草稿？'))return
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
  const raw=sessionStorage.getItem(scrollKey)
  if(raw){
    sessionStorage.removeItem(scrollKey)
    const v=JSON.parse(raw)
    search.value=v.q;category.value=v.c;status.value=v.s;translation.value=v.t;currentPage.value=v.page
    void reload().then(()=>window.scrollTo(0,v.y))
  }else void reload()
  refreshTimer = setInterval(pollTranslations, 4000)
})
onUnmounted(() => clearInterval(refreshTimer))
</script>
