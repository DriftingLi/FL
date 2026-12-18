<template>
  <section>
    <div class="grid gap-3">
      <div class="flex flex-wrap items-center gap-2">
        <h2 class="mr-auto text-lg font-semibold">历史译文检测与修复</h2>
        <UiSegmentTabs
          :model-value="russian ? 'ru' : 'all'"
          :options="scopeOptions"
          :disabled="busy || !!batch.length"
          @update:model-value="setScope($event === 'ru')"
        />
      </div>
      <p v-if="russian" class="text-sm text-ink-2">
        仅修复俄文名称、型号和简介。检测拼音、英文混排、缺译、参数及排版异常。审核发布前请同时核对其他语言。
      </p>
      <p role="status" class="text-sm text-ink">
        <template v-if="batch.length">
          本批 {{ batch.length }} 款 · 翻译中或排队 {{ running }} 款 · 无异常 {{ complete }} 款 · 失败
          {{ failed }} 款 · 待核对 {{ remaining }} 款
        </template>
        <template v-else-if="loading">正在检测全部产品…</template>
        <template v-else
          >已检测 {{ scanned }} 款 · 草稿有疑点 {{ problems }} 款 · 官网仍有疑点 {{ liveCount }} 款</template
        >
      </p>
      <UiAlert v-if="error" type="error" show-icon :closable="false" :title="error" />
      <p class="text-sm text-ink-3">
        检测范围包括未上架产品。每批最多 100
        款，仅修复勾选字段。新译文通过校验后才会替换旧译文。人工或来源不明的译文须逐项勾选。品牌和型号请结合原文核对。
      </p>
      <div class="flex flex-wrap items-center gap-2">
        <UiButton :disabled="busy || (!!batch.length && !!running)" @click="scan">重新检测全部</UiButton>
        <UiButton v-if="batch.length" :disabled="busy" @click="refreshBatch">刷新本批</UiButton>
        <UiButton :disabled="busy || !problems" @click="selectSafe">选择缺译和机器错译</UiButton>
        <UiButton :disabled="busy || !problems" @click="selectReviewable">选择人工确认项</UiButton>
        <UiButton :disabled="busy" @click="clear">清空选择</UiButton>
      </div>
      <p v-if="!loading && !error && !rows.length" class="text-sm text-ink">未检测到缺译或明显的语言异常。</p>
      <ul class="max-h-[48vh] space-y-3 overflow-y-auto">
        <li v-for="row in rows" :key="row.code" class="space-y-2 border-b border-line pb-3">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <p class="font-medium text-ink">{{ row.name || '未命名产品' }} · {{ row.code }}</p>
            <span class="text-sm text-ink-3">{{ statusText(row) }}</span>
            <p v-if="row.status.problems" role="status">上次校验：{{ problemText(row.status.problems) }}</p>
          </div>
          <div v-for="issue in row.issues" :key="issue.key" class="rounded-ctl border border-line p-2 text-sm">
            <UiCheckbox
              :model-value="selected.has(id(row, issue))"
              :disabled="busy || pending(row)"
              :label="labels[issue.key]"
              @update:model-value="toggle(selected, id(row, issue), $event)"
            />
            <span class="ml-2 text-ink-3">{{ reasons[issue.reason] }} · {{ origin(issue) }}</span>
            <p class="whitespace-pre-wrap break-words">原文　{{ issue.source }}</p>
            <p class="whitespace-pre-wrap break-words">草稿　{{ issue.value || '（空）' }}</p>
          </div>
          <p v-for="issue in row.live_issues" :key="'live-' + issue.key" class="break-words text-sm text-ink-3">
            官网上的{{ labels[issue.key] }}（{{ reasons[issue.reason] }}）　{{ issue.value || '（空）' }}
          </p>
          <p v-for="change in repaired(row)" :key="'draft-' + change.key" class="break-words text-sm text-ink">
            {{ labels[change.key] }}　{{ change.value || '（空）' }} → {{ fieldValue(row, change.key) }}
          </p>
          <UiCheckbox
            v-if="publishable(row)"
            :model-value="publish.has(row.code)"
            :disabled="busy"
            :label="row.product && !row.product.published ? '核对后上架这款产品' : '核对后发布整份草稿'"
            @update:model-value="toggle(publish, row.code, $event)"
          />
        </li>
      </ul>
    </div>
    <footer class="mt-4 border-t border-line pt-3">
      <div class="flex flex-wrap items-center justify-end gap-2">
        <UiButton :disabled="saving" @click="open = false">关闭</UiButton>
        <UiButton :disabled="busy || !publish.size || publish.size > 100" @click="review">
          核对并批量发布（{{ publish.size }}）
        </UiButton>
        <UiButton
          variant="primary"
          :loading="saving"
          :disabled="busy || !requests.length || requests.length > 100"
          @click="repair"
        >
          批量修复译文（{{ requests.length }} 款 / {{ selected.size }} 项）
        </UiButton>
        <UiButton
          :disabled="busy || !confirmations.length || confirmations.length > 100"
          @click="confirmSelected"
        >
          确认所选无误（{{ confirmCount }} 项）
        </UiButton>
      </div>
      <p v-if="batch.length && !running" class="text-sm">本批已结束。点击“重新检测全部”可继续下一批。</p>
      <p v-if="requests.length > 100 || publish.size > 100" class="text-sm text-ink-3">
        每次最多处理 100 款，请减少选择。
      </p>
    </footer>
  </section>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import {
  portalProductsApi,
  type AdminProduct,
  type Fields,
  type TranslationAuditRow as Row,
  type TranslationIssue as Issue,
  type TranslationRepair,
} from '@/api/portalProducts'
import UiAlert from '@/components/ui/UiAlert.vue'
import UiButton from '@/components/ui/UiButton.vue'
import UiCheckbox from '@/components/ui/UiCheckbox.vue'
import UiSegmentTabs from '@/components/ui/UiSegmentTabs.vue'
import { fieldLabel as labels, reasons, problemText, confirmableReasons } from './workspace'
import { useConfirm } from '@/composables/useConfirm'

const open = defineModel<boolean>({ required: true })
const emit = defineEmits<{ changed: []; review: [products: AdminProduct[]] }>()

const props = defineProps<{ russian?: boolean }>()
const russian = ref(!!props.russian)
const scopeOptions = [
  { value: 'ru', label: '仅俄文' },
  { value: 'all', label: '全部语言' },
]
const sourceRows = ref<Row[]>([])
function scoped(row: Row): Row {
  if (!russian.value) return row
  const ru = (issue: Issue) => issue.key.endsWith('_ru')
  return { ...row, issues: row.issues.filter(ru), live_issues: row.live_issues.filter(ru) }
}
const rows = computed(() =>
  sourceRows.value.map(scoped).filter((r) => batch.value.length || r.issues.length || r.live_issues.length),
)
function setScope(only: boolean) {
  russian.value = only
  selectSafe()
}
const scanned = ref(0)
const selected = ref(new Set<string>())
const publish = ref(new Set<string>())
const batch = ref<Row[]>([])
const loading = ref(false)
const saving = ref(false)
const error = ref('')
const busy = computed(() => loading.value || saving.value)
const pending = (r: Row) => ['queued', 'running'].includes(r.status.status)
const running = computed(() => rows.value.filter(pending).length)
const problems = computed(() => rows.value.filter((r) => r.issues.length).length)
const liveCount = computed(() => rows.value.filter((r) => r.live_issues.length).length)
const failed = computed(() => rows.value.filter((r) => r.status.status === 'failed' && r.issues.length).length)
const complete = computed(() => rows.value.filter((r) => !pending(r) && r.issues.length === 0).length)
const remaining = computed(() => rows.value.length - running.value - failed.value - complete.value)
const id = (r: Row, i: Issue) => r.code + ':' + i.key
const origin = (i: Issue) => (!i.value ? '可补译' : i.manual ? '人工或来源不明，勾选即授权替换' : '机器译文')
const fieldValue = (r: Row, key: string) => r.product?.draft[key as keyof Fields]
const publishable = (r: Row) =>
  !pending(r) && !r.issues.length && r.product?.state !== 'online' && (!!r.live_issues.length || !!r.product)
const repaired = (r: Row) =>
  batch.value
    .find((old) => old.code === r.code)
    ?.issues.filter((i) => r.product && i.value !== fieldValue(r, i.key)) ?? []
let timer: ReturnType<typeof setTimeout> | undefined
let disposed = false

function statusText(r: Row) {
  if (pending(r)) return r.status.status === 'queued' ? '排队中' : '翻译中'
  if (r.issues.length && r.status.status === 'failed') return '翻译失败，可重新勾选'
  if (r.issues.length) return '待核对 ' + r.issues.length + ' 项'
  return r.product?.state === 'online' ? '已发布' : '草稿待核对'
}

function toggle(set: Set<string>, key: string, checked: unknown) {
  if (checked) set.add(key)
  else set.delete(key)
}

function clear() {
  selected.value.clear()
  publish.value.clear()
}

function selectSafe() {
  clear()
  for (const row of rows.value.filter((r) => !pending(r) && r.issues.some((i) => !i.manual)).slice(0, 100)) {
    for (const issue of row.issues) if (!issue.manual) selected.value.add(id(row, issue))
  }
}

const requests = computed(() =>
  rows.value.flatMap((row) => {
    const fields = row.issues.filter((i) => selected.value.has(id(row, i)))
    if (!fields.length || pending(row)) return []
    return [
      {
        code: row.code,
        version: row.version,
        fields: fields.filter((i) => !i.manual).map((i) => i.key),
        replace: fields.filter((i) => i.manual).map((i) => i.key),
      } satisfies TranslationRepair,
    ]
  }),
)

const confirmations = computed(() =>
  rows.value
    .filter((row) => !pending(row))
    .map((row) => ({
      code: row.code,
      version: row.version,
      fields: row.issues
        .filter((i) => selected.value.has(id(row, i)) && confirmableReasons.has(i.reason))
        .map((i) => i.key),
    }))
    .filter((item) => item.fields.length > 0),
)
const confirmCount = computed(() => confirmations.value.reduce((n, item) => n + item.fields.length, 0))

// 只选「有译文、可以确认」的 issue；空译文必须补译。
function selectReviewable() {
  clear()
  for (const row of rows.value.filter((r) => !pending(r)).slice(0, 100)) {
    for (const issue of row.issues) if (issue.value && confirmableReasons.has(issue.reason)) selected.value.add(id(row, issue))
  }
}

async function confirmSelected() {
  const items = confirmations.value
  if (busy.value || !items.length || items.length > 100) return
  saving.value = true
  try {
    try {
      await useConfirm().confirm(
        `将确认 ${items.length} 款产品的 ${confirmCount.value} 个字段现有译文无误：不改写译文，也不再提示这些字段的校验异常；原文或译文变动后会重新校验。`,
        '确认所选译文无误',
      )
    } catch {
      return
    }
    if (disposed) return
    await portalProductsApi.confirmTranslations(items)
    emit('changed')
    await scan()
  } catch {
    error.value = '未能确认所选译文，产品可能已更新。请重新检测后再操作。'
  } finally {
    saving.value = false
  }
}

async function scan() {
  clearTimeout(timer)
  loading.value = true
  error.value = ''
  clear()
  sourceRows.value = []
  batch.value = []
  try {
    const result = await portalProductsApi.translationAudit()
    scanned.value = result.scanned
    sourceRows.value = result.rows
    selectSafe()
  } catch {
    error.value = '检测失败，请重新检测。'
  } finally {
    loading.value = false
  }
}

async function refreshBatch() {
  clearTimeout(timer)
  loading.value = true
  error.value = ''
  try {
    const result = await portalProductsApi.translationAudit(batch.value.map((r) => r.code))
    sourceRows.value = result.rows
    if (result.rows.length !== batch.value.length) error.value = '部分产品已被删除，请重新检测。'
    if (running.value && !disposed) timer = setTimeout(refreshBatch, 4000)
    else emit('changed')
  } catch {
    error.value = '读取进度失败，请刷新本批。后台任务仍会继续。'
  } finally {
    loading.value = false
  }
}

async function repair() {
  const items = requests.value
  clearTimeout(timer)
  const count = items.reduce((n, item) => n + item.replace.length, 0)
  if (busy.value || !items.length || items.length > 100) return
  saving.value = true
  try {
    try {
      await useConfirm().confirm(
        `将修复 ${items.length} 款产品的 ${selected.value.size} 个字段，其中 ${count} 项为人工或来源不明的译文。结果只写入草稿。`,
        '确认批量补翻译',
      )
    } catch {
      return
    }
    if (disposed) return
    await portalProductsApi.repairTranslations(items)
    batch.value = rows.value.filter((r) => items.some((i) => i.code === r.code))
    sourceRows.value = []
    clear()
    emit('changed')
    await refreshBatch()
  } catch {
    error.value = '未能确认排队结果，产品可能已更新或正在翻译。请重新检测后再操作。'
  } finally {
    saving.value = false
    if (running.value && !disposed && batch.value.length && !timer) timer = setTimeout(refreshBatch, 4000)
  }
}

async function review() {
  loading.value = true
  try {
    const result = await portalProductsApi.translationAudit([...publish.value])
    const products = result.rows
      .map(scoped)
      .flatMap((r) =>
        r.product && publishable(r) && rows.value.some((old) => old.code === r.code && old.version === r.version)
          ? [r.product]
          : [],
      )
    if (products.length !== publish.value.size) {
      error.value = '产品已经变更，请重新检测后再核对。'
      return
    }
    emit('review', products)
  } catch {
    error.value = '读取待发布草稿失败，请重试。'
  } finally {
    loading.value = false
  }
}

onMounted(scan)
onBeforeUnmount(() => {
  disposed = true
  clearTimeout(timer)
})
</script>
