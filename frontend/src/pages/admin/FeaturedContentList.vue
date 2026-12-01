<template>
  <div class="featured-list-page">
    <div class="page-header">
      <h2>{{ pageTitle }}</h2>
      <UiButton variant="primary" @click="goCreate">
        <UiIcon name="plus" /> {{ createLabel }}
      </UiButton>
    </div>

    <UiUnderlineTabs
      :model-value="section"
      :options="sectionOptions"
      class="section-tabs"
      @change="changeSection"
    />

    <UiFilterBar>
        <template #filters>

      <UiSelect v-model="filterCategory" placeholder="全部分类" clearable style="width: 180px" @change="handleFilterChange" :options="categoryOptions" />
      <!-- 三态过滤（#1748）：「定时」不是一个 status 取值，故参数由 status(0/1) 改为 state -->
      <UiSelect v-model="filterState" placeholder="全部状态" clearable style="width: 140px" @change="handleFilterChange" :options="(stateOptions).map((opt) => ({ label: opt.label, value: opt.value }))" />
      <!-- 转换状态过滤（#2980）：一眼筛出「转换失败」的文章 -->
      <UiSelect v-model="filterDocxStatus" placeholder="全部转换状态" clearable style="width: 150px" @change="handleFilterChange" :options="DOCX_CONVERT_FILTER_OPTIONS" />
      <UiButton variant="primary" @click="handleFilterChange">查询</UiButton>
      <UiButton @click="resetFilter">重置</UiButton>
        </template>
        <template #actions>
          <UiButton
            :disabled="reconvertIds.length === 0"
            :loading="reconverting"
            @click="batchReconvert"
          >
            批量重转（{{ reconvertIds.length }}）
          </UiButton>
        </template>
      </UiFilterBar>

    <el-table :data="list" v-loading="loading" stripe border style="width: 100%" @selection-change="handleSelection">
      <el-table-column type="selection" width="46" :selectable="selectableRow" />
      <el-table-column prop="title" label="标题" min-width="240" show-overflow-tooltip />
      <el-table-column label="分类" width="180" align="center">
        <template #default="{ row }">
          <UiTag size="small">{{ categoryLabel(row.category, row.language) }}</UiTag>
        </template>
      </el-table-column>
      <el-table-column label="状态" width="100" align="center">
        <template #default="{ row }">
          <UiTag :tone="rowMeta(row).tone" size="small">{{ rowMeta(row).label }}</UiTag>
        </template>
      </el-table-column>
      <!-- Word 转换状态（#2976）：只有 docx 行有状态；失败原因走悬停提示，不另占一列 -->
      <el-table-column label="转换状态" width="120" align="center">
        <template #default="{ row }">
          <UiTooltip
            v-if="docxMeta(row)"
            :content="docxError(row) || '正文块与原文分开处理，转换不影响原文下载'"
            placement="top"
          >
            <UiTag :tone="docxMeta(row)!.tone" size="small">{{ docxMeta(row)!.label }}</UiTag>
          </UiTooltip>
          <span v-else class="empty-text">—</span>
        </template>
      </el-table-column>
      <el-table-column label="发布时间" width="180" align="center">
        <template #default="{ row }">
          <span v-if="rowTime(row)">
            <span v-if="rowState(row) === 'scheduled'" class="scheduled-hint">定时 </span>
            {{ formatDateTime(rowTime(row)) }}
          </span>
          <span v-else class="empty-text">—</span>
        </template>
      </el-table-column>
      <el-table-column prop="view_count" label="阅读量" width="100" align="center" />
      <el-table-column prop="sort_order" label="排序" width="80" align="center" />
      <el-table-column label="操作" width="90" fixed="right" align="center">
        <template #default="{ row }">
          <UiMoreMenu trigger="text" :items="actionItems(row)" @select="(k: string) => handleAction(k, row)" />
        </template>
      </el-table-column>
    </el-table>

      <UiPagination v-if="total > pageSize"
      v-model:current-page="currentPage"
      v-model:page-size="pageSize"
      :total="total"
      show-sizes
      :page-sizes="[10, 20, 50]"
      @current-change="load"
      @size-change="load"
    align="right" class="mt-4" />
    
  </div>
</template>

<script setup lang="ts">
import UiIcon from '@/components/ui/UiIcon.vue'
// keep-alive 的 include 按**组件名**匹配：名必须与路由名（页面描述符的 name）一致，
// 否则该页不会被缓存（#1620 的锁测试会拦下这种漂移）。
defineOptions({ name: 'AdminFeaturedContentList' })

import { ref, computed, onMounted, onActivated, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ElMessage } from 'element-plus'
import { adminFeaturedApi, FEATURED_LANGUAGE_ENGLISH, FEATURED_LANGUAGE_RUSSIAN, featuredCategoryOptions, featuredEnglishCategoryOptions, featuredRussianCategoryOptions, categoryLabel, type FeaturedContentAdminListDTO } from '@/api/featured'
import { useConfirm } from '@/composables/useConfirm'
// #1748：三态徽标与时间列的判据是纯函数（单测见 __tests__/FeaturedSchedule.spec.ts）
import { FEATURED_STATE_META, featuredRowState, featuredRowTime } from './featuredSchedule'
// #2976：Word 转换状态的三档文案与「哪一行才有状态」也是纯函数（单测见 __tests__/FeaturedDocxConversion.spec.ts）
// #2980：筛选选项、可重转判定、回执文案同样收在那份纯函数里（单测见 __tests__/FeaturedDocxReconvert.spec.ts）
import {
  DOCX_CONVERT_FILTER_OPTIONS,
  canReconvertDocx,
  describeReconvertResult,
  docxConvertError,
  docxConvertFilterParam,
  docxConvertMeta,
  reconvertTargets
} from './featuredDocxConversion'
import { useAdminTable } from '@/composables/useAdminTable'
import { formatDateTime } from '@/utils/format'
import UiButton from '@/components/ui/UiButton.vue'
import UiPagination from '@/components/ui/UiPagination.vue'
import UiFilterBar from '@/components/ui/UiFilterBar.vue'
import UiTag from '@/components/ui/UiTag.vue'
import UiTooltip from '@/components/ui/UiTooltip.vue'
import UiMoreMenu, { type UiMoreMenuItem } from '@/components/ui/UiMoreMenu.vue'
import UiSelect from '@/components/ui/UiSelect.vue'
import UiUnderlineTabs from '@/components/ui/UiUnderlineTabs.vue'

const route = useRoute()
const router = useRouter()

type FeaturedSection = 'chinese' | 'english' | 'russian'

const section = computed<FeaturedSection>(() => {
  const value = route.query?.section
  return value === 'english' || value === 'russian' ? value : 'chinese'
})
const isEnglish = computed(() => section.value === 'english')
const isRussian = computed(() => section.value === 'russian')
const activeLanguage = computed(() => isRussian.value ? FEATURED_LANGUAGE_RUSSIAN : isEnglish.value ? FEATURED_LANGUAGE_ENGLISH : '')
const pageTitle = computed(() => isRussian.value ? '俄文内容精选管理' : isEnglish.value ? '英文内容精选管理' : '内容精选管理')
const createLabel = computed(() => isRussian.value ? '新建俄文内容' : isEnglish.value ? '新建英文内容' : '新建内容')
const sectionOptions = [
  { value: 'chinese', label: '中文内容' },
  { value: 'english', label: '英文内容' },
  { value: 'russian', label: '俄文内容' }
]
const categoryOptions = computed(() => isRussian.value ? featuredRussianCategoryOptions : isEnglish.value ? featuredEnglishCategoryOptions : featuredCategoryOptions)

const filterCategory = ref('')
const filterState = ref<string>('')
const filterDocxStatus = ref<string>('')

// 模板里直接用纯函数（三态徽标 / 时间列 / Word 转换状态）——判据只有一份，页面不重写规则
const rowState = featuredRowState
const rowTime = featuredRowTime
const docxMeta = docxConvertMeta
const docxError = docxConvertError
const rowMeta = (row: { status: number; scheduled_at?: string | null }) => FEATURED_STATE_META[featuredRowState(row)]
// 筛选选项也由 descriptor 派生：状态文案在全站只此一份（ui-conventions「状态词表」）
const stateOptions = Object.entries(FEATURED_STATE_META).map(([value, meta]) => ({ value, label: meta.label }))

// admin 列表状态机：本页只声明 fetch 与行操作 adapter
const table = useAdminTable<FeaturedContentAdminListDTO>({
  fetch: (paging, filters) => {
    const params: { page?: number; page_size?: number; category?: string; state?: string; language?: string; docx_convert_status?: string } = {
      page: paging.page,
      page_size: paging.pageSize
    }
    if (activeLanguage.value) params.language = activeLanguage.value
    if (filters.category) params.category = String(filters.category)
    if (filters.state) params.state = String(filters.state)
    // 空串 = 全部：不下发参数（后端把空串与「没传」同样当不过滤，但少一个键更干净）
    const docxStatus = docxConvertFilterParam(
      filters.docxConvertStatus == null ? undefined : String(filters.docxConvertStatus)
    )
    if (docxStatus) params.docx_convert_status = docxStatus
    return adminFeaturedApi.getList(params)
  },
  actions: {
    edit: (row: FeaturedContentAdminListDTO) => goEdit(row.content_id),
    publish: (row: FeaturedContentAdminListDTO) => handlePublish(row.content_id),
    cancelSchedule: (row: FeaturedContentAdminListDTO) => cancelSchedule(row.content_id),
    reconvert: (row: FeaturedContentAdminListDTO) => reconvertOne(row.content_id),
    delete: deleteRow
  }
})
const { loading, list, total, currentPage, pageSize, load, handleAction } = table

function deleteRow(row: FeaturedContentAdminListDTO): Promise<void> {
  return table.confirmDelete(row, r => handleDelete(r.content_id), '确定删除该内容？删除后不可恢复')
}

function handleFilterChange() {
  table.applyFilters({
    category: filterCategory.value,
    state: filterState.value,
    docxConvertStatus: filterDocxStatus.value
  })
}

function resetFilter() {
  filterCategory.value = ''
  filterState.value = ''
  filterDocxStatus.value = ''
  table.applyFilters({ category: '', state: '', docxConvertStatus: '' })
}

function changeSection(value: string) {
  if (value === section.value) return
  router.push({
    name: 'AdminFeaturedContentList',
    query: value === 'chinese' ? {} : { section: value }
  })
}

watch(section, () => {
  filterCategory.value = ''
  filterState.value = ''
  filterDocxStatus.value = ''
  table.applyFilters({ category: '', state: '', docxConvertStatus: '' })
})

function sectionQuery() {
  return section.value === 'chinese' ? {} : { section: section.value }
}

function goCreate() {
  router.push({ name: 'AdminFeaturedContentEdit', query: sectionQuery() })
}

function goEdit(id: number) {
  router.push({ name: 'AdminFeaturedContentEdit', params: { id }, query: sectionQuery() })
}

/** 勾选行（#2980）：只用来算「批量重转」的目标 id，不驱动其它批量动作。 */
const selectedRows = ref<FeaturedContentAdminListDTO[]>([])
const reconverting = ref(false)
// markdown 行没有正文要转：混选时静默剔掉，不因此整批不发（判定在纯函数里，单测覆盖）
const reconvertIds = computed(() => reconvertTargets(selectedRows.value))

function handleSelection(rows: FeaturedContentAdminListDTO[]) {
  selectedRows.value = rows
}

/** 勾选框只对 docx 行可用：markdown 行点得动但重转不了，不如一开始就不可选。 */
function selectableRow(row: FeaturedContentAdminListDTO): boolean {
  return canReconvertDocx(row)
}

/** 发送重转并统一播报回执（单篇与批量同一条路：后端也是一个端点）。 */
async function runReconvert(ids: number[]) {
  if (ids.length === 0 || reconverting.value) return
  reconverting.value = true
  try {
    const res = await adminFeaturedApi.reconvert(ids)
    const hint = describeReconvertResult(res?.results)
    if (hint.type === 'success') ElMessage.success(hint.message)
    else ElMessage.warning(hint.message)
    selectedRows.value = []
    // 状态已从 pending 起跳，刷新列表让作者立刻看到「转换中」
    load()
  } catch (e: any) {
    // 错误已由全局拦截器提示
  } finally {
    reconverting.value = false
  }
}

async function batchReconvert() {
  const ids = [...reconvertIds.value]
  if (ids.length === 0) return
  try {
    // 读者可见的窗口要讲清：重转期间正文块不下发（ADR-0114 决定 5），读者看到的是「转换中」下载卡，
    // 转完才恢复。只说「原文不受影响」对作者是真的、对读者不是——作者据此点了确认，
    // 却不知道那几分钟里手机上读到的是等待页。
    await useConfirm().confirm(
      `确认重转这 ${ids.length} 篇的 Word 正文？转换期间读者端会暂时显示「转换中」下载卡，转换完成后恢复。`,
      '批量重转'
    )
  } catch {
    return
  }
  await runReconvert(ids)
}

/** 单篇重转：与批量同一个后端入口，只是列表里只有一个 id。 */
async function reconvertOne(id: number) {
  await runReconvert([id])
}

async function handlePublish(id: number) {
  try {
    // 不带 body = 立即发布（定时项也可提前上线，不必先改时间）
    await adminFeaturedApi.publish(id)
    ElMessage.success('已发布')
    load()
  } catch (e: any) {
    // 错误已由全局拦截器提示
  }
}

/** 转为草稿 = 取消排期（不带时间，后端语义就是「清空 scheduled_at」） */
async function cancelSchedule(id: number) {
  try {
    await useConfirm().confirmDanger('取消这条定时？内容会退回草稿，不再自动发布。', '取消定时', {
      confirmButtonText: '转为草稿'
    })
  } catch {
    return
  }
  try {
    await adminFeaturedApi.update(id, { status: 0 })
    ElMessage.success('已转为草稿')
    load()
  } catch (e: any) {
    // 错误已由全局拦截器提示
  }
}

async function handleDelete(id: number) {
  try {
    await adminFeaturedApi.remove(id)
    ElMessage.success('删除成功')
    load()
  } catch (e: any) {
    // 错误已由全局拦截器提示
  }
}

let hasActivated = false
onMounted(() => {
  load()
})
onActivated(() => {
  if (hasActivated) load()
  hasActivated = true
})

/** 行内「操作」菜单：编辑 / 发布态动作 / 删除走菜单收纳（登记表「菜单收纳」行） */
function actionItems(row: FeaturedContentAdminListDTO): UiMoreMenuItem[] {
  const items: UiMoreMenuItem[] = [{ key: 'edit', label: '编辑' }]
  // 立即发布：草稿与定时中都能用（定时项提前上线，不必改时间；#1748 用户故事 17）
  if (rowState(row) !== 'published') items.push({ key: 'publish', label: '立即发布' })
  // 转为草稿：只对定时行出现 —— 它是「取消排期」这类内容的唯一出口
  if (rowState(row) === 'scheduled') items.push({ key: 'cancelSchedule', label: '转为草稿' })
  // 重转 Word 正文（#2980）：只有 docx 行有正文要转，不必先取消再重传
  if (canReconvertDocx(row)) items.push({ key: 'reconvert', label: '重转正文' })
  items.push({ key: 'delete', label: '删除', divided: true })
  return items
}
</script>

<style scoped>
.featured-list-page {
  padding: 20px;
}

.page-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 20px;
}

.page-header h2 {
  margin: 0;
  font-size: var(--text-2xl);
  font-weight: 600;
  color: var(--color-text-primary);
}

.section-tabs {
  margin-bottom: var(--space-4);
  border-bottom: 1px solid var(--color-border-light);
}


.empty-text {
  color: var(--color-text-disabled);
}

.scheduled-hint {
  color: var(--el-color-warning, var(--color-text-tertiary));
}

:deep(.el-table) {
  border-radius: var(--radius-md);
  overflow: hidden;
}
</style>
