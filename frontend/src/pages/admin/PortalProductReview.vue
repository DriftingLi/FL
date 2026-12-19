<script setup lang="ts">
import { computed, ref, watch, onMounted } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useAuthStore } from '@/stores/auth'
import { portalProductsApi as api, type AdminProduct, type Category, type Fields } from '@/api/portalProducts'
import { useConfirm } from '@/composables/useConfirm'
import UiAlert from '@/components/ui/UiAlert.vue'
import {
  workspace,
  base,
  editPath,
  reviewPath,
  states,
  fieldLabel,
  problemText,
  reasons,
} from '@/components/admin/portalProducts/workspace'
import { languages, keys } from '@/components/admin/portalProducts/rich'
import ProductPreview from '@/components/admin/portalProducts/ProductPreview.vue'
import ProductDiff from '@/components/admin/portalProducts/ProductDiff.vue'
import RichDescription from '@/components/admin/portalProducts/RichDescription.vue'
import RichEditor from '@/components/admin/portalProducts/RichEditor.vue'
import PortalProductCover from '@/components/admin/portalProducts/PortalProductCover.vue'
import PortalTranslationAudit from '@/components/admin/portalProducts/PortalTranslationAudit.vue'
import UiButton from '@/components/ui/UiButton.vue'
import UiCard from '@/components/ui/UiCard.vue'
import UiEmptyState from '@/components/ui/UiEmptyState.vue'
import UiInput from '@/components/ui/UiInput.vue'
import UiSelect from '@/components/ui/UiSelect.vue'
import UiTag, { type UiTagTone } from '@/components/ui/UiTag.vue'
import UiUnderlineTabs from '@/components/ui/UiUnderlineTabs.vue'
import { indexPortalCategories } from '@/utils/portalProductCategories'

const route = useRoute()
const router = useRouter()
const confirm = useConfirm()
const user = useAuthStore().userInfo
const code = computed(() => String(route.params.code || ''))
const { data, draft, busy, dirty, pending, save, reload, decide, message, backup } = workspace(() => code.value)
const tab = ref('preview')
const live = ref(false)
const loading = ref(false)
const list = ref<AdminProduct[]>([])
const categories = ref<Category[]>([])
const search = ref(String(route.query.q || ''))
const category = ref(String(route.query.category || ''))
const status = ref(String(route.query.status || ''))
const tabOptions = [
  { value: 'preview', label: '官网预览' },
  { value: 'diff', label: '修改对比' },
  { value: 'langs', label: '多语言核对' },
]
const statusOptions = [
  { value: '', label: '待处理' },
  { value: 'draft', label: '新产品' },
  { value: 'pending', label: '待发布修改' },
  { value: 'issues', label: '翻译异常' },
]
const categoryIndex = computed(() => indexPortalCategories(categories.value))
const categoryOptions = computed(() => [
  { value: '', label: '全部分类' },
  ...categories.value.map((item) => ({ value: item.key, label: categoryIndex.value.pathName(item.key) })),
])
const stateTones: Record<string, UiTagTone> = {
  draft: 'neutral', pending: 'warning', online: 'success', offline: 'info',
  done: 'success', failed: 'danger', review: 'warning', running: 'info', queued: 'neutral',
}
function filters() {
  return {
    ...route.query,
    q: search.value || undefined,
    category: category.value || undefined,
    status: status.value || undefined,
    audit: undefined,
  }
}
const chosen = computed(() => String(route.query.codes || '').split(',').filter(Boolean))
const storage = computed(() => JSON.stringify([
  'product-review', user.user_id || user.uid || user.account, chosen.value, search.value, category.value, status.value,
]))
const progress = ref({ published: [] as string[], skipped: [] as string[] })
const selected = ref<string[]>([])
const index = computed(() => list.value.findIndex((p) => p.code === code.value))
const translating = ref(new Set<string>())
const audit = ref(route.query.audit === '1' || route.query.audit === 'ru')
const selectedProducts = computed(() => list.value.filter((p) => selected.value.includes(p.code)))
function go(id: string) {
  if (id) void router.replace({ ...reviewPath(id), query: filters() })
}
function toggleSelected(id: string, checked: unknown) {
  selected.value = checked ? [...new Set([...selected.value, id])] : selected.value.filter((item) => item !== id)
}
function nextId(exclude: string[]) {
  const rows = list.value
  return [...rows.slice(index.value + 1), ...rows.slice(0, index.value)].find(
    (p) => p.state !== 'online' && !exclude.includes(p.code) && !progress.value.skipped.includes(p.code),
  )?.code
}
async function refresh(reset = false) {
  if (loading.value || dirty.value) return
  loading.value = true
  try {
    const rows: AdminProduct[] = []
    const seen = new Set<string>()
    const pendingCodes = new Set<string>()
    const ids = chosen.value
    for (let page = 1; ; page++) {
      const result = await api.list({
        page, page_size: 100, codes: ids.join(',') || undefined, keyword: search.value || undefined,
        category: category.value || undefined,
        status: status.value === 'issues' ? undefined : status.value || undefined,
        translation: status.value === 'issues' ? 'issues' : undefined,
        queue: ids.length || status.value ? undefined : 1,
      })
      categories.value = result.categories
      for (const p of result.products) {
        if (['queued', 'running', 'failed', 'review'].includes(result.translations?.[p.code]?.status)) pendingCodes.add(p.code)
        if (!seen.has(p.code)) {
          rows.push(p)
          seen.add(p.code)
        }
      }
      if (page * 100 >= result.total || !result.products.length) break
    }
    list.value = ids.length ? rows.sort((a, b) => ids.indexOf(a.code) - ids.indexOf(b.code)) : rows
    translating.value = pendingCodes
    selected.value = []
    progress.value = JSON.parse(sessionStorage.getItem(storage.value) || '{"published":[],"skipped":[]}')
    if ((reset || !code.value) && !audit.value) {
      const first = rows.find((p) => !progress.value.skipped.includes(p.code)) || rows[0]
      if (first) go(first.code)
      else if (code.value) await router.replace({ ...reviewPath(), query: filters() })
    }
  } catch {
    message.value = '审核列表加载失败，请重试。'
  } finally {
    loading.value = false
  }
}
function skip() {
  const next = nextId([code.value])
  if (!progress.value.skipped.includes(code.value)) progress.value.skipped.push(code.value)
  sessionStorage.setItem(storage.value, JSON.stringify(progress.value))
  if (next) go(next)
  else message.value = '本轮没有其他待核对产品，可从左侧重新选择。'
}
async function publish(rows: AdminProduct[], advance = false) {
  if (!rows.length || busy.value || dirty.value || loading.value) return
  if (rows.length > 100) {
    message.value = '每次最多发布 100 款。'
    return
  }
  const warnings = rows.filter((r) => r.issues?.length || translating.value.has(r.code) || (r.code === code.value && pending.value))
  try {
    await confirm.confirm('确认发布 ' + rows.length + ' 款产品？\n' + rows.map((p) => p.draft.name_zh + ' · ' + p.code).join('\n'), '发布产品')
    if (warnings.length) {
      await confirm.confirm(
        '以下产品存在翻译疑点或未完成翻译：\n'
        + warnings.map((p) => p.code + ' ' + (p.issues || []).map((i) => fieldLabel[i.key] + ' ' + reasons[i.reason]).join(' ')).join('\n')
        + '\n继续将使用当前草稿，后续翻译完成需再次发布。仍然发布？',
        '译文尚未完成',
      )
    }
  } catch {
    return
  }
  busy.value = true
  const ids = rows.map((p) => p.code)
  const next = nextId(ids)
  try {
    await api.publication(rows.map(({ code: rowCode, version }) => ({ code: rowCode, version })), true)
    progress.value.published = [...new Set([...progress.value.published, ...ids])]
    progress.value.skipped = progress.value.skipped.filter((id) => !ids.includes(id))
    sessionStorage.setItem(storage.value, JSON.stringify(progress.value))
    await refresh()
    if (advance && next) {
      busy.value = false
      go(next)
    } else {
      await reload()
      message.value = advance ? '本轮审核已完成。' : '已发布。'
    }
  } catch {
    message.value = '发布失败，请重新加载并核对版本、名称及图片。'
  } finally {
    busy.value = false
  }
}
function publishSelected() { void publish(selectedProducts.value) }
function publishOne() { if (data.value) void publish([data.value.product]) }
function publishNext() { if (data.value) void publish([data.value.product], true) }
function translationLabel(field: string) {
  if (!draft.value[field as keyof Fields]) return '未翻译'
  return data.value?.generated?.[field] ? '机器翻译' : '人工或历史译文'
}
function translationTone(field: string): UiTagTone {
  if (!draft.value[field as keyof Fields]) return 'warning'
  return data.value?.generated?.[field] ? 'info' : 'neutral'
}
async function repairs(rows: AdminProduct[]) {
  if (!rows.length) return
  await router.replace({ ...reviewPath(rows[0]!.code), query: { codes: rows.map((r) => r.code).join(',') } })
  audit.value = false
  search.value = category.value = status.value = ''
  await refresh()
}
watch(audit, (visible) => {
  if (!visible && route.query.audit && !code.value) {
    void router.replace({ ...reviewPath(), query: filters() }).then(() => refresh(true))
  }
})
watch(code, () => { live.value = false })
watch(data, (row) => {
  if (row && index.value >= 0) {
    list.value[index.value] = row.product
    if (!pending.value && row.status.status !== 'failed') translating.value.delete(row.product.code)
  }
})
onMounted(() => refresh())
</script>
<template>
  <div class="grid gap-4">
    <header class="flex flex-wrap items-center gap-3">
      <UiButton @click="router.push(base)">← 产品管理</UiButton>
      <h1 class="text-xl font-semibold text-ink">产品审核</h1>
      <div class="ml-auto flex flex-wrap items-center gap-2 text-sm text-ink-2">
        <UiTag tone="neutral">队列 {{ list.length }} 款</UiTag>
        <UiTag tone="success">已发布 {{ progress.published.length }}</UiTag>
        <UiTag tone="info">已跳过 {{ progress.skipped.length }}</UiTag>
        <UiButton :disabled="dirty || busy" @click="audit = !audit">{{ audit ? '返回审核' : '检测与修复译文' }}</UiButton>
      </div>
    </header>
    <UiAlert v-if="message" type="error" :title="message" :closable="false" show-icon>
      <UiButton v-if="code" size="small" @click="reload">重新加载</UiButton>
    </UiAlert>
    <details v-if="backup" class="rounded-card border border-line bg-panel p-3">
      <summary class="cursor-pointer text-sm font-medium text-ink-2">未保存内容副本</summary>
      <pre class="mt-2 max-h-64 overflow-auto whitespace-pre-wrap break-words text-xs text-ink-2">{{ backup }}</pre>
    </details>
    <UiCard v-if="audit">
      <PortalTranslationAudit :russian="route.query.audit === 'ru'" v-model="audit" @review="repairs" @changed="refresh()" />
    </UiCard>
    <div v-else class="grid items-start gap-4 lg:grid-cols-[280px_minmax(0,1fr)]">
      <UiCard>
        <fieldset class="grid min-w-0 gap-3" :disabled="dirty || busy || loading">
          <UiInput v-model="search" aria-label="搜索待审核产品" placeholder="搜索产品，回车查询" clearable @keyup.enter="refresh(true)" />
          <UiSelect v-model="category" class="w-full" aria-label="分类" placeholder="全部分类" :options="categoryOptions" filterable />
          <UiSelect v-model="status" class="w-full" aria-label="审核状态" placeholder="待处理" :options="statusOptions" />
          <UiButton @click="refresh(true)">筛选 / 刷新</UiButton>
          <div class="grid max-h-80 gap-1 overflow-auto pr-1 lg:max-h-[52vh]">
            <div
              v-for="row in list"
              :key="row.code"
              class="flex items-start gap-2 rounded-ctl border p-2 transition-colors"
              :class="row.code === code ? 'border-ui-300 bg-ui-soft' : 'border-transparent hover:bg-canvas'"
            >
              <UiCheckbox
                :model-value="selected.includes(row.code)"
                :aria-label="'选择 ' + row.code"
                class="mt-0.5 shrink-0"
                @update:model-value="toggleSelected(row.code, $event)"
              />
              <button type="button" class="flex min-w-0 flex-1 items-center gap-2 rounded-ctl text-left" @click="go(row.code)">
                <div class="flex h-12 w-16 shrink-0 items-center justify-center overflow-hidden rounded-ctl bg-canvas">
                  <PortalProductCover v-if="row.draft.cover" :cover="row.draft.cover" full lazy />
                  <span v-else class="text-xs text-ink-3">无图</span>
                </div>
                <div class="min-w-0 flex-1">
                  <p class="truncate text-sm font-medium text-ink">{{ row.draft.model }} {{ row.draft.name_zh || '未命名产品' }}</p>
                  <p class="truncate text-xs text-ink-3">{{ row.code }}</p>
                  <div class="mt-1 flex flex-wrap items-center gap-1">
                    <UiTag :tone="stateTones[row.state] || 'neutral'" size="small">{{ states[row.state] || row.state }}</UiTag>
                    <UiTag v-if="row.issues?.length" tone="warning" size="small">待核对</UiTag>
                    <span v-else class="text-xs text-ok-strong">无译文异常</span>
                  </div>
                </div>
              </button>
            </div>
            <p v-if="!list.length && !loading" class="rounded-ctl bg-canvas p-3 text-sm text-ink-3">当前没有待处理的产品。</p>
          </div>
          <UiButton :disabled="!selected.length || dirty || busy" @click="publishSelected">批量发布（{{ selected.length }}）</UiButton>
        </fieldset>
      </UiCard>
      <UiCard v-if="data" class="min-w-0">
        <h2 class="mb-3 text-lg font-semibold text-ink">{{ draft.model }} {{ draft.name_zh }} <span class="text-sm font-normal text-ink-3">· {{ code }}</span></h2>
        <div class="flex flex-wrap items-center gap-2 border-b border-line">
          <UiUnderlineTabs v-model="tab" :options="tabOptions" panel-id="review-panel" />
          <UiButton v-if="tab === 'preview' && data.product.published" size="small" @click="live = !live">{{ live ? '查看草稿' : '查看官网版本' }}</UiButton>
        </div>
        <div class="flex flex-wrap items-center gap-2 py-3 text-sm text-ink-2">
          <UiTag :tone="stateTones[data.status.status] || 'neutral'" size="small">{{ states[data.status.status] || '未翻译' }}</UiTag>
          <span>{{ draft.name_zh && draft.cover ? '名称及封面已填写' : '请补充产品名称和封面' }}</span>
          <UiTag v-for="issue in data.issues" :key="issue.key" tone="warning" size="small">{{ fieldLabel[issue.key] }} · {{ reasons[issue.reason] }}</UiTag>
          <span v-if="!data.issues.length && problemText(data.status.problems)" class="text-warn-strong">{{ problemText(data.status.problems) }}</span>
        </div>
        <div id="review-panel" role="tabpanel" :aria-labelledby="'review-panel-tab-' + tab" class="min-w-0 pt-2">
          <ProductPreview v-if="tab === 'preview'" :draft="live ? data.product.live : draft" />
          <ProductDiff v-else-if="tab === 'diff'" :before="data.product.live" :after="draft" :categories="categories" :published="data.product.published" />
          <fieldset v-else :inert="busy" :disabled="busy" class="grid min-w-0 content-start gap-3 xl:grid-cols-3">
            <div v-for="(label, k) in languages" :key="k" class="grid min-w-0 content-start gap-2 rounded-ctl border border-line bg-canvas p-3">
              <strong class="text-base text-ink">{{ label }}</strong>
              <UiInput v-model="draft[keys[k][2]]" :disabled="k === 'zh'" :aria-label="label + '产品名称'" placeholder="产品名称" />
              <UiInput v-model="draft[keys[k][3]]" :disabled="k === 'zh'" :aria-label="label + '产品型号'" placeholder="产品型号" />
              <RichEditor v-if="k !== 'zh'" :key="code + '-' + data.product.version + '-' + k" :draft="draft" :lang="k" />
              <RichDescription v-else-if="draft.description_rich" :doc="draft.description_rich" />
              <p v-else class="whitespace-pre-line rounded-ctl bg-panel p-3 text-base leading-relaxed text-ink">{{ draft.description || '暂无简介' }}</p>
              <div v-for="field in k === 'zh' ? [] : [keys[k][2], keys[k][3], keys[k][0]]" :key="field" class="grid gap-1.5 rounded-ctl border border-line bg-panel p-2">
                <div class="flex flex-wrap items-center justify-between gap-2">
                  <span class="text-xs font-medium text-ink-2">{{ fieldLabel[field] }}</span>
                  <UiTag :tone="translationTone(field)" size="small">{{ translationLabel(field) }}</UiTag>
                </div>
                <div class="flex flex-wrap gap-1.5">
                  <UiButton size="small" variant="text" :disabled="busy || dirty || pending" @click="decide(field, true)">重新翻译</UiButton>
                  <UiButton size="small" variant="text" :disabled="busy || dirty || pending || !draft[field]" @click="decide(field, false)">确认核对</UiButton>
                </div>
              </div>
            </div>
          </fieldset>
        </div>
        <footer class="sticky bottom-0 z-[2] mt-4 flex flex-wrap items-center gap-2 border-t border-line bg-panel py-3">
          <template v-if="dirty">
            <UiButton variant="primary" :disabled="busy" @click="save()">保存译文</UiButton>
            <span class="text-xs text-ink-3">保存后自动更新待发布草稿</span>
          </template>
          <template v-else>
            <UiButton :disabled="index <= 0 || busy" @click="index > 0 && go(list[index - 1]!.code)">上一款</UiButton>
            <span class="px-1 text-sm tabular-nums text-ink-2">{{ index + 1 }} / {{ list.length }}</span>
            <UiButton :disabled="!list[index + 1] || busy" @click="list[index + 1] && go(list[index + 1]!.code)">下一款</UiButton>
            <UiButton :disabled="busy" @click="skip">跳过</UiButton>
            <UiButton @click="router.push({ ...editPath(code), query: { ...route.query, from: 'review' } })">编辑</UiButton>
            <UiButton :disabled="busy" @click="publishOne">发布</UiButton>
            <UiButton variant="primary" :disabled="busy" @click="publishNext">发布并审核下一款</UiButton>
          </template>
        </footer>
      </UiCard>
      <UiCard v-else>
        <p v-if="loading" class="p-6 text-center text-sm text-ink-2">正在加载…</p>
        <UiEmptyState v-else description="暂无待审核或待处理的产品" size="sm" />
      </UiCard>
    </div>
  </div>
</template>
