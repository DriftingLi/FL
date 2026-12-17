<script setup lang="ts">
import { computed, ref, watch, onMounted } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useAuthStore } from '@/stores/auth'
import { portalProductsApi as api, type AdminProduct, type Category } from '@/api/portalProducts'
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
import UiInput from '@/components/ui/UiInput.vue'
import UiButton from '@/components/ui/UiButton.vue'
import UiCard from '@/components/ui/UiCard.vue'
const route = useRoute(),
  router = useRouter()
const user = useAuthStore().userInfo
const code = computed(() => String(route.params.code || ''))
const { data, draft, busy, dirty, pending, save, reload, decide, message, backup } = workspace(() => code.value)
const tab = ref('官网预览'),
  live = ref(false),
  loading = ref(false)
const list = ref<AdminProduct[]>([]),
  categories = ref<Category[]>([])
const search = ref(String(route.query.q || '')),
  category = ref(String(route.query.category || '')),
  status = ref(String(route.query.status || ''))
function filters() {
  return {
    ...route.query,
    q: search.value || undefined,
    category: category.value || undefined,
    status: status.value || undefined,
    audit: undefined,
  }
}
const chosen = computed(() =>
  String(route.query.codes || '')
    .split(',')
    .filter(Boolean),
)
const storage = computed(() =>
  JSON.stringify([
    'product-review',
    user.user_id || user.uid || user.account,
    chosen.value,
    search.value,
    category.value,
    status.value,
  ]),
)
const progress = ref({ published: [] as string[], skipped: [] as string[] })
const selected = ref<string[]>([])
const index = computed(() => list.value.findIndex((p) => p.code === code.value))
const translating = ref(new Set<string>())
const audit = ref(route.query.audit === '1' || route.query.audit === 'ru')
function go(id: string) {
  if (id) void router.replace({ ...reviewPath(id), query: filters() })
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
        page,
        page_size: 100,
        codes: ids.join(',') || undefined,
        keyword: search.value || undefined,
        category: category.value || undefined,
        status: status.value === 'issues' ? undefined : status.value || undefined,
        translation: status.value === 'issues' ? 'issues' : undefined,
        queue: ids.length || status.value ? undefined : 1,
      })
      categories.value = result.categories
      for (const p of result.products) {
        if (['queued', 'running', 'failed', 'review'].includes(result.translations?.[p.code]?.status))
          pendingCodes.add(p.code)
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
  const warnings = rows.filter(
    (r) => r.issues?.length || translating.value.has(r.code) || (r.code === code.value && pending.value),
  )
  if (
    !window.confirm(
      '确认发布 ' + rows.length + ' 款产品？\n' + rows.map((p) => p.draft.name_zh + ' · ' + p.code).join('\n'),
    )
  )
    return
  if (
    warnings.length &&
    !window.confirm(
      '以下产品存在翻译疑点或未完成翻译：\n' +
        warnings
          .map(
            (p) =>
              p.code + ' ' + (p.issues || []).map((i) => fieldLabel[i.key] + ' ' + reasons[i.reason]).join(' '),
          )
          .join('\n') +
        '\n继续将使用当前草稿，后续翻译完成需再次发布。仍然发布？',
    )
  )
    return
  busy.value = true
  const ids = rows.map((p) => p.code),
    next = nextId(ids)
  try {
    await api.publication(
      rows.map(({ code, version }) => ({ code, version })),
      true,
    )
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
async function repairs(rows: AdminProduct[]) {
  if (!rows.length) return
  await router.replace({ ...reviewPath(rows[0].code), query: { codes: rows.map((r) => r.code).join(',') } })
  audit.value = false
  search.value = category.value = status.value = ''
  await refresh()
}
watch(audit, (visible) => {
  if (!visible && route.query.audit && !code.value) {
    void router.replace({ ...reviewPath(), query: filters() }).then(() => refresh(true))
  }
})
watch(code, () => {
  live.value = false
})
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
      <h1 class="text-xl font-semibold">产品审核</h1>
      <span
        >队列 {{ list.length }} 款 · 已发布 {{ progress.published.length }} · 已跳过
        {{ progress.skipped.length }}</span
      >
      <UiButton :disabled="dirty || busy" @click="audit = !audit">{{
        audit ? '返回审核' : '检测与修复译文'
      }}</UiButton>
    </header>
    <p v-if="message" role="alert">{{ message }} <UiButton v-if="code" @click="reload">重新加载</UiButton></p>
    <details v-if="backup">
      <summary>未保存内容副本</summary>
      <pre class="whitespace-pre-wrap">{{ backup }}</pre>
    </details>
    <UiCard v-if="audit"
      ><PortalTranslationAudit
        :russian="route.query.audit === 'ru'"
        v-model="audit"
        @review="repairs"
        @changed="refresh()"
    /></UiCard>
    <div v-else class="grid items-start gap-4 lg:grid-cols-[260px_minmax(0,1fr)]">
      <UiCard>
        <fieldset class="grid min-w-0 gap-2" :disabled="dirty || busy || loading">
          <UiInput v-model="search" placeholder="搜索产品" @keyup.enter="refresh(true)" />
          <select v-model="category" aria-label="分类">
            <option value="">全部分类</option>
            <option v-for="c in categories" :key="c.key" :value="c.key">{{ c.name }}</option>
          </select>
          <select v-model="status" aria-label="审核状态">
            <option value="">待处理</option>
            <option value="draft">新产品</option>
            <option value="pending">待发布修改</option>
            <option value="issues">翻译异常</option>
          </select>
          <UiButton @click="refresh(true)">筛选 / 刷新</UiButton>
          <div class="max-h-80 overflow-auto lg:max-h-[52vh]">
            <div
              v-for="row in list"
              :key="row.code"
              class="flex items-center gap-2 rounded-lg p-2"
              :class="{ 'bg-primary-50': row.code === code }"
            >
              <input v-model="selected" type="checkbox" :value="row.code" :aria-label="'选择 ' + row.code" />
              <button class="min-w-0 flex-1 text-left" @click="go(row.code)">
                <PortalProductCover :cover="row.draft.cover" />
                <p class="truncate">{{ row.draft.model }} {{ row.draft.name_zh }}</p>
                <small>{{ states[row.state] }} · {{ row.issues?.length ? '待核对' : '无译文异常' }}</small>
              </button>
            </div>
          </div>
          <UiButton :disabled="!selected.length" @click="publish(list.filter((p) => selected.includes(p.code)))"
            >批量发布（{{ selected.length }}）</UiButton
          >
        </fieldset>
      </UiCard>
      <UiCard v-if="data" class="min-w-0">
        <h2 class="mb-3 text-lg font-semibold">{{ draft.model }} {{ draft.name_zh }} · {{ code }}</h2>
        <div class="flex flex-wrap gap-2">
          <UiButton
            v-for="label in ['官网预览', '修改对比', '多语言核对']"
            :key="label"
            :variant="tab === label ? 'primary' : 'secondary'"
            @click="tab = label"
            >{{ label }}</UiButton
          >
          <UiButton v-if="tab === '官网预览' && data.product.published" @click="live = !live">{{
            live ? '查看草稿' : '查看官网版本'
          }}</UiButton>
        </div>
        <p class="py-3 text-sm">
          {{ draft.name_zh && draft.cover ? '名称及封面已填写' : '请补充产品名称和封面' }} ·
          {{ problemText(data.status.problems) }} {{ states[data.status.status] || '未翻译' }}
        </p>
        <p v-for="i in data.issues" :key="i.key" class="text-sm text-amber-700">
          {{ fieldLabel[i.key] }} · {{ reasons[i.reason] }}
        </p>
        <ProductPreview v-if="tab === '官网预览'" :draft="live ? data.product.live : draft" />
        <ProductDiff v-else-if="tab === '修改对比'" :before="data.product.live" :after="draft" />
        <fieldset v-else :inert="busy" :disabled="busy" class="grid min-w-0 gap-3 xl:grid-cols-3">
          <div v-for="(label, k) in languages" :key="k" class="grid min-w-0 content-start gap-2">
            <strong>{{ label }}</strong>
            <UiInput v-model="draft[keys[k][2]]" :disabled="k === 'zh'" placeholder="产品名称" />
            <UiInput v-model="draft[keys[k][3]]" :disabled="k === 'zh'" placeholder="产品型号" />
            <RichEditor
              :key="code + '-' + data.product.version + '-' + k"
              v-if="k !== 'zh'"
              :draft="draft"
              :lang="k"
            />
            <RichDescription v-else-if="draft.description_rich" :doc="draft.description_rich" />
            <p v-else class="whitespace-pre-line">{{ draft.description }}</p>
            <template v-if="k !== 'zh'">
              <div
                v-for="field in [keys[k][2], keys[k][3], keys[k][0]]"
                :key="field"
                class="flex flex-wrap gap-2 text-xs"
              >
                <span
                  >{{ fieldLabel[field] }} ·
                  {{ !draft[field] ? '未翻译' : data.generated?.[field] ? '机器' : '人工或历史' }}</span
                >
                <button :disabled="dirty || pending" @click="decide(field, true)">重新翻译</button>
                <button :disabled="dirty || pending || !draft[field]" @click="decide(field, false)">
                  确认核对
                </button>
              </div>
            </template>
          </div>
        </fieldset>
        <footer class="sticky bottom-0 flex flex-wrap items-center gap-2 bg-panel py-3">
          <UiButton v-if="dirty" variant="primary" @click="save()">保存译文</UiButton>
          <template v-else>
            <UiButton :disabled="index <= 0 || busy" @click="go(list[index - 1]!.code)">上一款</UiButton>
            {{ index + 1 }} / {{ list.length }}
            <UiButton :disabled="!list[index + 1] || busy" @click="go(list[index + 1]!.code)">下一款</UiButton>
            <UiButton :disabled="busy" @click="skip">跳过</UiButton>
            <UiButton @click="router.push({ ...editPath(code), query: { ...route.query, from: 'review' } })"
              >编辑</UiButton
            >
            <UiButton :disabled="busy" @click="publish([data.product])">发布</UiButton>
            <UiButton variant="primary" :disabled="busy" @click="publish([data.product], true)"
              >发布并审核下一款</UiButton
            >
          </template>
        </footer>
      </UiCard>
      <p v-else>{{ loading ? '正在加载…' : '暂无待审核产品' }}</p>
    </div>
  </div>
</template>
<style scoped>
select {
  min-width: 0;
  width: 100%;
  padding: 8px;
  border: 1px solid var(--color-border-seam);
  border-radius: var(--radius-md);
}
button:disabled {
  opacity: 0.5;
}
</style>
