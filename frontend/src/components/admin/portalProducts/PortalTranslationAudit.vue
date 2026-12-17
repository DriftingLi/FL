<template>
  <UiDialog v-model="open" title="检测与修复译文" width="840px" :close-on-click-modal="false">
    <div class="grid gap-3">
      <p role="status" class="text-sm text-ink">
        <template v-if="batch.length">
          本批 {{ batch.length }} 款 · 翻译中或排队 {{ running }} 款 · 无异常 {{ complete }} 款 · 失败 {{ failed }} 款 · 待核对 {{ remaining }} 款
        </template>
        <template v-else-if="loading">正在检测全部产品…</template>
        <template v-else>已检测 {{ scanned }} 款 · 草稿有疑点 {{ problems }} 款 · 官网仍有疑点 {{ liveCount }} 款</template>
      </p>
      <UiAlert v-if="error" type="error" show-icon :closable="false" :title="error" />
      <p class="text-sm text-ink-3">
        检测范围包括未上架产品。每批最多 100 款，仅修复勾选字段。新译文通过校验后才会替换旧译文。人工或来源不明的译文须逐项勾选。品牌和型号请结合原文核对。
      </p>
      <div class="flex flex-wrap items-center gap-2">
        <UiButton :disabled="busy" @click="scan">重新检测全部</UiButton>
        <UiButton v-if="batch.length" :disabled="busy" @click="refreshBatch">刷新本批</UiButton>
        <UiButton :disabled="busy || !problems" @click="selectSafe">选择缺译和机器错译</UiButton>
        <UiButton :disabled="busy" @click="clear">清空选择</UiButton>
      </div>
      <p v-if="!loading && !error && !rows.length" class="text-sm text-ink">未检测到缺译或明显的语言异常。</p>
      <ul class="max-h-[48vh] space-y-3 overflow-y-auto">
        <li v-for="row in rows" :key="row.code" class="space-y-2 border-b border-line pb-3">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <p class="font-medium text-ink">{{ row.name || '未命名产品' }} · {{ row.code }}</p>
            <span class="text-sm text-ink-3">{{ statusText(row) }}</span>
          </div>
          <div v-for="issue in row.issues" :key="issue.key" class="rounded-ctl border border-line p-2 text-sm">
            <UiCheckbox :model-value="selected.has(id(row, issue))" :disabled="busy || pending(row)"
              :label="labels[issue.key]" @update:model-value="toggle(selected, id(row, issue), $event)" />
            <span class="ml-2 text-ink-3">{{ reasons[issue.reason] }} · {{ origin(issue) }}</span>
            <p class="whitespace-pre-wrap break-words">原文　{{ issue.source }}</p>
            <p class="whitespace-pre-wrap break-words">草稿　{{ issue.value || '（空）' }}</p>
          </div>
          <p v-for="issue in row.live_issues" :key="'live-' + issue.key" class="break-words text-sm text-ink-3">
            官网上的{{ labels[issue.key] }}　{{ issue.value || '（空）' }}
          </p>
          <p v-for="change in repaired(row)" :key="'draft-' + change.key" class="break-words text-sm text-ink">
            {{ labels[change.key] }}　{{ change.value || '（空）' }} → {{ fieldValue(row, change.key) }}
          </p>
          <UiCheckbox v-if="publishable(row)" :model-value="publish.has(row.code)" :disabled="busy"
            :label="row.product && !row.product.published ? '核对后上架这款产品' : '核对后发布整份草稿'"
            @update:model-value="toggle(publish, row.code, $event)" />
        </li>
      </ul>
    </div>
    <template #footer>
      <div class="flex flex-wrap items-center justify-end gap-2">
        <UiButton :disabled="saving" @click="open = false">关闭</UiButton>
        <UiButton :disabled="busy || !publish.size || publish.size > 100" @click="review">
          核对并批量发布（{{ publish.size }}）
        </UiButton>
        <UiButton variant="primary" :loading="saving" :disabled="busy || !requests.length || requests.length > 100" @click="repair">
          批量补翻译（{{ requests.length }} 款 / {{ selected.size }} 项）
        </UiButton>
      </div>
      <p v-if="requests.length > 100 || publish.size > 100" class="text-sm text-ink-3">每次最多处理 100 款，请减少选择。</p>
    </template>
  </UiDialog>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import {
  portalProductsApi, type AdminProduct, type Fields, type TranslationAuditRow as Row,
  type TranslationIssue as Issue, type TranslationRepair,
} from '@/api/portalProducts'
import UiAlert from '@/components/ui/UiAlert.vue'
import UiButton from '@/components/ui/UiButton.vue'
import UiCheckbox from '@/components/ui/UiCheckbox.vue'
import UiDialog from '@/components/ui/UiDialog.vue'
import { useConfirm } from '@/composables/useConfirm'

const open = defineModel<boolean>({ required: true })
const emit = defineEmits<{ changed: [], review: [products: AdminProduct[]] }>()
const labels: Record<string, string> = {
  name_en: '英文名称', name_ru: '俄文名称', model_en: '英文型号', model_ru: '俄文型号',
  description_en: '英文简介', description_ru: '俄文简介',
}
const reasons: Record<string, string> = { missing: '缺少译文', chinese: '译文含中文', language: '疑似语言不符' }
const rows = ref<Row[]>([])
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
const problems = computed(() => rows.value.filter(r => r.issues.length).length)
const liveCount = computed(() => rows.value.filter(r => r.live_issues.length).length)
const failed = computed(() => rows.value.filter(r => r.status.status === 'failed' && r.issues.length).length)
const complete = computed(() => rows.value.filter(r => !pending(r) && !r.issues.length).length)
const remaining = computed(() => rows.value.length - running.value - failed.value - complete.value)
const id = (r: Row, i: Issue) => r.code + ':' + i.key
const origin = (i: Issue) => !i.value ? '可补译' : i.manual ? '人工或来源不明，勾选即授权替换' : '机器译文'
const fieldValue = (r: Row, key: string) => r.product?.draft[key as keyof Fields]
const publishable = (r: Row) => !pending(r) && !r.issues.length && r.product?.state !== 'online' && (!!r.live_issues.length || !!r.product)
const repaired = (r: Row) => batch.value.find(old => old.code === r.code)?.issues
  .filter(i => r.product && i.value !== fieldValue(r, i.key)) ?? []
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
  for (const row of rows.value.filter(r => !pending(r) && r.issues.some(i => !i.manual)).slice(0, 100)) {
    for (const issue of row.issues) if (!issue.manual) selected.value.add(id(row, issue))
  }
}

const requests = computed(() => rows.value.flatMap(row => {
  const fields = row.issues.filter(i => selected.value.has(id(row, i)))
  if (!fields.length || pending(row)) return []
  return [{
    code: row.code, version: row.version,
    fields: fields.filter(i => !i.manual).map(i => i.key),
    replace: fields.filter(i => i.manual).map(i => i.key),
  } satisfies TranslationRepair]
}))

async function scan() {
  clearTimeout(timer)
  loading.value = true
  error.value = ''
  clear()
  rows.value = []
  batch.value = []
  try {
    const result = await portalProductsApi.translationAudit()
    scanned.value = result.scanned
    rows.value = result.rows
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
    const result = await portalProductsApi.translationAudit(batch.value.map(r => r.code))
    rows.value = result.rows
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
      await useConfirm().confirm(`将修复 ${items.length} 款产品的 ${selected.value.size} 个字段，其中 ${count} 项为人工或来源不明的译文。结果只写入草稿。`, '确认批量补翻译')
    } catch { return }
    if (disposed) return
    await portalProductsApi.repairTranslations(items)
    batch.value = rows.value.filter(r => items.some(i => i.code === r.code))
    rows.value = []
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
    const products = result.rows.flatMap(r => r.product && publishable(r) &&
      rows.value.some(old => old.code === r.code && old.version === r.version) ? [r.product] : [])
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
