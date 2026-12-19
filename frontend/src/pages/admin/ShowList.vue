<script setup lang="ts">
import { computed, nextTick, onMounted, reactive, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { showApi, types, states, warnings } from '@/api/showcases'
import type { Entry, Industry } from '@/api/generated/portalshowcase'
import { useConfirm } from '@/composables/useConfirm'
import ShowFile from '@/components/admin/ShowFile.vue'
import UiAlert from '@/components/ui/UiAlert.vue'
import UiButton from '@/components/ui/UiButton.vue'
import UiCard from '@/components/ui/UiCard.vue'
import UiCheckbox from '@/components/ui/UiCheckbox.vue'
import UiEmptyState from '@/components/ui/UiEmptyState.vue'
import UiInput from '@/components/ui/UiInput.vue'
import UiPagination from '@/components/ui/UiPagination.vue'
import UiSelect from '@/components/ui/UiSelect.vue'
import UiTag from '@/components/ui/UiTag.vue'

const route = useRoute()
const router = useRouter()
const { confirm } = useConfirm()
const kind = computed(() => (route.path.endsWith('cases') ? 'case' : 'solution'))
const isCase = computed(() => kind.value === 'case')
const list = ref<Entry[]>([])
const industries = ref<Industry[]>([])
const selected = ref<string[]>([])
const loading = ref(true)
const error = ref('')
const notice = ref('')
const busyAction = ref('')
const rows = computed(() => list.value.filter(e => e.kind === kind.value))
const status = { all: '全部', live: '已发布', draft: '待发布', pending: '待核实' } as const
type StateKey = keyof typeof status
interface ListFilter { q: string; type: string; industry: string; country: string; state: StateKey; translation: string; page: number }
const emptyFilter = (): ListFilter => ({ q: '', type: '', industry: '', country: '', state: 'all', translation: '', page: 1 })
const filter = reactive<ListFilter>(emptyFilter())
const key = computed(() => route.path + '-filters')
const typeOptions = Object.entries(types).map(([value, label]) => ({ value, label }))
const translationOptions = ['done', 'manual', 'review', 'failed', 'queued'].map(v => ({ value: v, label: states[v] }))
const industryOptions = computed(() => industries.value.map(i => ({ value: i.id, label: i.names.zh || i.id })))
const matches = (e: Entry, k: string) =>
  k === 'all' ||
  (k === 'live' && !!e.live) ||
  (k === 'pending' && !e.verified) ||
  (k === 'draft' && JSON.stringify(e.live) !== JSON.stringify(e.draft))
const counts = computed(() => Object.fromEntries(Object.keys(status).map(k => [k, rows.value.filter(r => matches(r, k)).length])) as Record<StateKey, number>)
const filtered = computed(() =>
  rows.value.filter(e => {
    const f = filter
    const d = e.draft
    const text = [e.code, d.slug, ...Object.values(d.languages).map(l => l.title), ...(d.products || [])].join(' ').toLowerCase()
    return (
      matches(e, f.state) &&
      (!f.type || d.type === f.type) &&
      (!f.industry || d.industries?.includes(f.industry)) &&
      (!f.translation || Object.values(e.status || {}).some(v => f.translation==='failed' ? v.startsWith('failed') : v===f.translation)) &&
      (!f.country || d.country === f.country.toUpperCase()) &&
      text.includes(f.q.toLowerCase())
    )
  }),
)
const pageCount = computed(() => Math.max(1, Math.ceil(filtered.value.length / 12)))
const pageRows = computed(() => filtered.value.slice((filter.page - 1) * 12, filter.page * 12))
const chosen = computed(() => filtered.value.filter(e => selected.value.includes(e.code)))
const warningText = (e: Entry) => warnings(e).join('、')
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e))
function restore() {
  try {
    const saved = JSON.parse(sessionStorage.getItem(key.value) || 'null') as Partial<ListFilter> | null
    Object.assign(filter, emptyFilter(), saved || {}, { state: saved && saved.state && saved.state in status ? saved.state : 'all', page: Math.max(1, Number(saved?.page) || 1) })
  } catch {
    Object.assign(filter, emptyFilter())
  }
  selected.value = []
}
watch(kind, restore)
watch(pageCount, n => { if (filter.page > n) filter.page = n })
async function load(message = '') {
  error.value = ''
  try {
    const [entries, options] = await Promise.all([showApi.list(), showApi.industries()])
    list.value = entries
    industries.value = options
    selected.value = []
    if (message) notice.value = message
  } catch (e) {
    error.value = '加载官网展示内容失败：' + errText(e)
  } finally {
    loading.value = false
  }
}
onMounted(async () => {
  restore()
  await load()
  await nextTick()
  window.scrollTo(0, Number(sessionStorage.getItem(key.value + 'scroll')) || 0)
})
function setState(k: StateKey) {
  filter.state = k
  filter.page = 1
}
function clearFilters() {
  Object.assign(filter, emptyFilter())
  selected.value = []
}
function setPage(p: number) {
  filter.page = p
  window.scrollTo({ top: 0, behavior: 'smooth' })
}
function setSelected(code: string, on: boolean) {
  selected.value = on ? (selected.value.includes(code) ? selected.value : [...selected.value, code]) : selected.value.filter(c => c !== code)
}
function go(path: string) {
  sessionStorage.setItem(key.value, JSON.stringify(filter))
  sessionStorage.setItem(key.value + 'scroll', String(window.scrollY))
  router.push(route.path + '/' + path)
}
function review(e?: Entry) {
  const queue = e ? [e] : chosen.value.length ? chosen.value : filtered.value.filter(r => matches(r, 'draft'))
  if (!queue.length) {
    notice.value = '当前没有待发布或待审核的内容'
    return
  }
  sessionStorage.setItem(route.path + '-queue', JSON.stringify(queue.map(r => r.code)))
  go('review/' + queue[0].code)
}
async function ask(message: string) {
  try {
    await confirm(message, '官网展示')
    return true
  } catch {
    return false
  }
}
async function batch(action: 'translate' | 'publish' | 'offline') {
  if (busyAction.value || !chosen.value.length) return
  notice.value = ''
  error.value = ''
  if (action !== 'translate') {
    const online = action === 'publish'
    if (!(await ask((online ? '发布' : '下架') + '选中的 ' + chosen.value.length + ' 篇内容？'))) return
    const issues = chosen.value.filter(e => warnings(e).length)
    if (online && issues.length) {
      const text = issues.map(e => (e.draft.languages.zh.title || e.draft.slug) + ' · ' + warnings(e).join('、')).join('\n')
      if (!(await ask('以下内容存在翻译异常，后续更新需重新发布。仍然发布？\n' + text))) return
    }
  }
  busyAction.value = action
  try {
    if (action === 'translate') {
      for (const e of chosen.value) await showApi.translate(e)
      await load('已提交选中内容的翻译任务')
    } else {
      const online = action === 'publish'
      const issues = chosen.value.filter(e => warnings(e).length)
      await showApi.publish(chosen.value, online, online && issues.length > 0)
      await load(online ? '已发布选中的内容' : '已下架选中的内容')
    }
  } catch (e) {
    error.value = '批量操作失败：' + errText(e)
  } finally {
    busyAction.value = ''
  }
}
</script>
<template>
  <div class="grid min-w-0 gap-4">
    <UiPageHeader :title="isCase ? '客户案例' : '解决方案'">
      <template #actions>
        <UiButton :loading="busyAction === 'translate'" :disabled="!!busyAction" @click="batch('translate')">补译</UiButton>
        <UiButton @click="review()">进入审核</UiButton>
        <UiButton variant="primary" @click="go('new')">新增{{ isCase ? '案例' : '解决方案' }}</UiButton>
      </template>
    </UiPageHeader>

    <UiAlert v-if="error" type="error" :title="error" :closable="false" show-icon>
      <div class="mt-2"><UiButton size="small" :loading="loading" @click="load()">重新加载</UiButton></div>
    </UiAlert>
    <UiAlert v-if="notice" type="success" :title="notice" :closable="false" show-icon />

    <div class="grid grid-cols-2 gap-3 md:grid-cols-4" role="group" :aria-label="isCase ? '案例状态筛选' : '方案状态筛选'">
      <button
        v-for="(label, k) in status"
        :key="k"
        type="button"
        class="rounded-card border p-4 text-left transition-colors duration-150 focus-visible:outline-2"
        :class="filter.state === k ? 'border-ui-500 bg-ui-soft/45 text-ui-strong' : 'border-line bg-panel text-ink hover:border-ui-300'"
        :aria-pressed="filter.state === k"
        @click="setState(k)"
      >
        <span class="text-sm font-medium">{{ label }}</span>
        <strong class="mt-1 block text-2xl font-semibold tabular-nums">{{ counts[k] }}</strong>
      </button>
    </div>

    <UiCard padding="base" class="grid gap-3">
      <div class="flex flex-wrap items-end gap-3">
        <UiInput v-model="filter.q" class="w-full sm:w-64" clearable placeholder="搜索标题、编号或关联产品" aria-label="搜索官网展示内容" @input="filter.page = 1" />
        <UiSelect v-if="isCase" v-model="filter.type" class="w-full sm:w-40" clearable placeholder="全部类型" aria-label="案例类型" :options="typeOptions" @change="filter.page = 1" />
        <UiSelect v-model="filter.industry" class="w-full sm:w-44" clearable placeholder="全部行业" aria-label="筛选行业" :options="industryOptions" @change="filter.page = 1" />
        <UiInput v-model="filter.country" class="w-28" clearable :maxlength="2" placeholder="国家代码" aria-label="国家代码" @input="filter.page = 1" />
        <UiSelect v-model="filter.translation" class="w-36" clearable placeholder="翻译状态" aria-label="翻译状态" :options="translationOptions" @change="filter.page = 1" />
        <UiButton v-if="filter.q || filter.type || filter.industry || filter.country || filter.translation || filter.state !== 'all'" variant="text" @click="clearFilters">清空筛选</UiButton>
      </div>
      <div class="flex flex-wrap items-center gap-2 border-t border-line pt-3 text-sm text-ink-2">
        <UiButton size="small" :disabled="!filtered.length" @click="selected = filtered.slice(0, 100).map(e => e.code)">选择前 100 条</UiButton>
        <UiButton size="small" :disabled="!selected.length" @click="selected = []">清空已选</UiButton>
        <span class="mr-auto">已选 <strong class="text-ink">{{ chosen.length }}</strong> 篇</span>
        <template v-if="chosen.length">
          <UiButton size="small" :loading="busyAction === 'translate'" :disabled="!!busyAction" @click="batch('translate')">补译</UiButton>
          <UiButton size="small" variant="primary" plain :loading="busyAction === 'publish'" :disabled="!!busyAction" @click="batch('publish')">发布</UiButton>
          <UiButton size="small" :loading="busyAction === 'offline'" :disabled="!!busyAction" @click="batch('offline')">下架</UiButton>
        </template>
      </div>
    </UiCard>

    <UiCard v-if="loading" padding="lg" class="text-center text-sm text-ink-3">正在加载官网展示内容…</UiCard>
    <UiCard v-else-if="!filtered.length" padding="lg">
      <UiEmptyState
        v-if="!rows.length"
        icon="file-text"
        :title="isCase ? '还没有客户案例' : '还没有解决方案'"
        :description="isCase ? '创建第一条客户案例，展示设备交付、配件供应或行业应用。' : '创建第一条解决方案，整理行业需求、选型方案与关联产品。'"
        :action-text="isCase ? '新增客户案例' : '新增解决方案'"
        @action="go('new')"
      />
      <UiEmptyState v-else icon="file-text" title="没有符合条件的内容" description="试试更换关键词、行业或状态筛选。" action-text="清空筛选" @action="clearFilters" />
    </UiCard>
    <template v-else>
      <div class="grid gap-3">
        <UiCard v-for="e in pageRows" :key="e.code" padding="base">
          <div class="flex flex-col gap-3 md:flex-row md:items-center">
            <UiCheckbox :model-value="selected.includes(e.code)" :aria-label="'选择 ' + (e.draft.languages.zh?.title || e.draft.slug || e.code)" @update:model-value="v => setSelected(e.code, Boolean(v))" />
            <div class="h-16 w-24 shrink-0 overflow-hidden rounded-ctl border border-line bg-canvas">
              <ShowFile :id="e.draft.cover" class="h-full w-full object-cover" />
            </div>
            <div class="min-w-0 flex-1">
              <div class="flex flex-wrap items-center gap-2">
                <strong class="min-w-0 truncate text-base text-ink">{{ e.draft.languages.zh?.title || e.draft.slug || '未命名内容' }}</strong>
                <UiTag :tone="e.live ? (matches(e, 'draft') ? 'warning' : 'success') : e.verified ? 'info' : 'warning'" size="small">{{ !e.verified ? '待核实' : matches(e, 'draft') ? '待发布' : '已发布' }}</UiTag>
                <UiTag v-if="warnings(e).length" tone="warning" size="small" :title="warningText(e)">翻译待处理</UiTag>
                <UiTag v-else tone="success" size="small">译文就绪</UiTag>
              </div>
              <p class="mt-1 break-all text-xs text-ink-3">{{ e.code }} · {{ new Date(e.updatedAt).toLocaleString() }}</p>
              <p class="mt-1 flex flex-wrap gap-x-2 text-sm text-ink-2">
                <span v-if="e.draft.country">{{ e.draft.country }}</span>
                <span v-if="types[e.draft.type]">{{ types[e.draft.type] }}</span>
                <span v-if="e.draft.languages.zh?.summary" class="line-clamp-1">{{ e.draft.languages.zh.summary }}</span>
              </p>
            </div>
            <div class="flex shrink-0 items-center gap-2 md:ml-auto">
              <UiButton size="small" @click="go(e.code + '/edit')">编辑</UiButton>
              <UiButton size="small" variant="primary" plain @click="review(e)">审核</UiButton>
            </div>
          </div>
        </UiCard>
      </div>
      <div class="flex flex-wrap items-center justify-between gap-3">
        <span class="text-sm text-ink-3">共 {{ filtered.length }} 篇 · 每页 12 篇</span>
        <UiPagination :total="filtered.length" :page-size="12" :current-page="filter.page" :show-total="false" @current-change="setPage" />
      </div>
    </template>
  </div>
</template>