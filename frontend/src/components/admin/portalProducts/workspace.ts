import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { onBeforeRouteLeave, onBeforeRouteUpdate } from 'vue-router'
import { portalProductsApi as api, type Fields, type Product } from '@/api/portalProducts'
import type { ProductWorkspace } from '@/api/generated/portalproduct'
import { useConfirm } from '@/composables/useConfirm'
import { emptyDraft, keys, fromText } from './rich'
import { href } from '@/config/pages'

export const fieldLabel: Record<string, string> = {
  name_en: '英文名称',
  name_ru: '俄文名称',
  model_en: '英文型号',
  model_ru: '俄文型号',
  description_en: '英文简介',
  description_ru: '俄文简介',
}
export const base = href('AdminPortalProducts')
export const editPath = (code?: string) =>
  code ? href('AdminPortalProductEdit', { code }) : href('AdminPortalProductNew')
export const reviewPath = (code?: string) =>
  code ? href('AdminPortalProductReviewItem', { code }) : href('AdminPortalProductReview')
export const states: Record<string, string> = {
  draft: '新产品',
  pending: '待发布修改',
  online: '已上架',
  offline: '已下架',
  queued: '翻译排队中',
  running: '翻译中',
  done: '翻译完成',
  failed: '翻译失败',
  review: '待核对',
}
export const reasons: Record<string, string> = {
  duplicate: '型号译文与名称重复',
  brand: '品牌缺失或混淆',
  pinyin: '俄文中残留拼音',
  mixed: '俄文中混入英文或未识别的拉丁词',
  length: '译文超出字数限制',
  json: '模型返回格式无效',
  missing: '缺少译文',
  chinese: '译文含中文',
  language: '语言异常',
  parameters: '参数不符',
  format: '排版异常',
  placeholder: '术语占位符丢失或错位',
  review: '原文已更新',
}
/** 只有判断型提示可「确认核对」；硬错误（chinese/missing/length/language/duplicate）只能改译或重译。 */
export const confirmableReasons = new Set(['brand', 'mixed', 'pinyin', 'parameters', 'format', 'review'])

export function problemText(problems?: Record<string, string>) {
  return Object.entries(problems ?? {})
    .map(([field, reason]) => (fieldLabel[field] ?? field) + ' · ' + (reasons[reason] ?? '校验失败'))
    .join('，')
}
export type WorkspaceMessageKind = '' | 'validation' | 'error' | 'conflict' | 'load'

export function workspace(code: () => string) {
  const data = ref<ProductWorkspace>()
  const draft = ref<Fields>(emptyDraft())
  const busy = ref(false)
  const uploading = ref(false)
  const message = ref('')
  const messageKind = ref<WorkspaceMessageKind>('')
  const baseline = ref(JSON.stringify(draft.value))
  const dirty = computed(() => baseline.value !== JSON.stringify(draft.value))
  const pending = computed(() => ['queued', 'running'].includes(data.value?.status.status || ''))
  const conflict = ref(false)
  const backup = ref<Fields>()
  let serial = 0
  function report(text: string, kind: WorkspaceMessageKind) {
    message.value = text
    messageKind.value = kind
  }
  async function load(id = code(), poll = false) {
    const n = ++serial
    if (!id) {
      data.value = undefined
      draft.value = emptyDraft()
      baseline.value = JSON.stringify(draft.value)
      return
    }
    try {
      const row = await api.workspace(id)
      if (n !== serial || (poll && (dirty.value || busy.value || uploading.value))) return
      if (poll && data.value?.product.version === row.product.version) {
        data.value = row
        return
      }
      data.value = row
      draft.value = JSON.parse(JSON.stringify(row.product.draft))
      baseline.value = JSON.stringify(draft.value)
      conflict.value = false
      report('', '')
    } catch {
      if (n === serial) report('读取产品失败，请重试。', 'load')
    }
  }
  async function save(): Promise<Product | undefined> {
    if (busy.value || uploading.value || conflict.value) return
    if (!draft.value.category) {
      report('请选择分类。', 'validation')
      return
    }
    if (Object.values(keys).some(([k]) => Array.from(draft.value[k] || '').length > 2000)) {
      report('简介不能超过 2000 字符。', 'validation')
      return
    }
    busy.value = true
    report('', '')
    serial++
    try {
      const content = { ...draft.value, sort_order: Number(draft.value.sort_order) }
      for (const [text, rich] of Object.values(keys)) {
        if (content[text] && !content[rich]) content[rich] = fromText(content[text])
      }
      const saved = await api.save({ code: code(), version: data.value?.product.version || 0, draft: content })
      baseline.value = JSON.stringify(draft.value)
      await load(saved.code)
      return saved
    } catch (err: any) {
      conflict.value = err.response?.status === 409
      report(
        conflict.value ? '产品已更新，请保留本地内容并核对最新版本。' : '保存失败，请检查分类、名称及图片后重试。',
        conflict.value ? 'conflict' : 'error',
      )
    } finally {
      busy.value = false
    }
  }
  async function decide(field: string, translate: boolean) {
    if (busy.value || !data.value || dirty.value || uploading.value || pending.value) return
    if (translate) {
      try {
        await useConfirm().confirm(
          '重新翻译 ' + fieldLabel[field] + '？成功后将替换该字段现有译文，包括人工修改。',
          '重新翻译',
        )
      } catch {
        return
      }
    }
    busy.value = true
    try {
      await api.decide(code(), data.value.product.version, field, translate)
      await load()
    } catch {
      report('操作失败，请检查原文或重新加载最新版本。', 'error')
    } finally {
      busy.value = false
    }
  }
  function reload() {
    if (dirty.value) backup.value = draft.value
    return load()
  }
  async function leave() {
    if (busy.value || uploading.value) return false
    if (!dirty.value) return true
    try {
      await useConfirm().confirm('存在未保存的修改，确定放弃？', '未保存的修改')
      return true
    } catch {
      return false
    }
  }
  onBeforeRouteLeave(leave)
  onBeforeRouteUpdate(leave)
  function before(e: BeforeUnloadEvent) {
    if (dirty.value || uploading.value || busy.value) {
      e.preventDefault()
      e.returnValue = ''
    }
  }
  let timer: ReturnType<typeof setInterval>
  onMounted(() => {
    window.addEventListener('beforeunload', before)
    timer = setInterval(() => {
      if (!document.hidden && pending.value && !dirty.value && !busy.value && !uploading.value) void load(code(), true)
    }, 4000)
  })
  onBeforeUnmount(() => {
    serial++
    clearInterval(timer)
    window.removeEventListener('beforeunload', before)
  })
  watch(
    code,
    (id) => {
      backup.value = undefined
      conflict.value = false
      report('', '')
      data.value = undefined
      void load(id)
    },
    { immediate: true },
  )
  return { data, draft, busy, uploading, message, messageKind, dirty, pending, conflict, backup, save, load, decide, reload }
}
