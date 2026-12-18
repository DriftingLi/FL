<script setup lang="ts">
import { languageState, normalizeDraft, mergeTranslations, stable } from '@/components/admin/showSync'
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRoute, useRouter, onBeforeRouteLeave, onBeforeRouteUpdate } from 'vue-router'
import { href } from '@/config/pages'
import { showApi, types, states, warnings, publish, translationIssues, statusLabel } from '@/api/showcases'
import { portalProductsApi, type AdminProduct, type Category } from '@/api/portalProducts'
import type { Entry, Asset, Industry, Block, Text } from '@/api/generated/portalshowcase'
import { languages, type Lang } from '@/components/admin/portalProducts/rich'
import ShowFile from '@/components/admin/ShowFile.vue'
import ShowPicker from '@/components/admin/ShowPicker.vue'
import ShowCompare from '@/components/admin/ShowCompare.vue'
import ShowPreview from '@/components/admin/ShowPreview.vue'
import ShowText from '@/components/admin/ShowText.vue'
import { useConfirm } from '@/composables/useConfirm'
import UiAlert from '@/components/ui/UiAlert.vue'
import UiButton from '@/components/ui/UiButton.vue'
import UiCard from '@/components/ui/UiCard.vue'
import UiCheckbox from '@/components/ui/UiCheckbox.vue'
import UiCheckboxGroup from '@/components/ui/UiCheckboxGroup.vue'
import UiEmptyState from '@/components/ui/UiEmptyState.vue'
import UiFormField from '@/components/ui/UiFormField.vue'
import UiInput from '@/components/ui/UiInput.vue'
import UiSegmentTabs from '@/components/ui/UiSegmentTabs.vue'
import UiSelect from '@/components/ui/UiSelect.vue'
import UiSwitch from '@/components/ui/UiSwitch.vue'
import UiTag from '@/components/ui/UiTag.vue'
import UiUnderlineTabs from '@/components/ui/UiUnderlineTabs.vue'

const route = useRoute()
const router = useRouter()
const { confirm, confirmDanger } = useConfirm()
const root = computed(() => route.path.split('/').slice(0, 3).join('/'))
const kind = computed(() => (root.value.endsWith('cases') ? 'case' : 'solution'))
const isCase = computed(() => kind.value === 'case')
const kindLabel = computed(() => (isCase.value ? '客户案例' : '解决方案'))
const reviewing = computed(() => route.path.includes('/review'))
const lang = ref<Lang>('zh')
const row = ref<Entry>()
const original = ref('')
const saved = ref('')
const error = ref('')
const busy = ref(false)
const preview = ref(false)
const epoch = ref(0)
const section = ref('basic')
const tab = ref('preview')
const live = ref(false)
const drag = ref(-1)
const entries = ref<Entry[]>([])
const media = ref<Asset[]>([])
const industries = ref<Industry[]>([])
const products = ref<AdminProduct[]>([])
const categories = ref<Category[]>([])
const queue = ref<string[]>([])
const productQuery = ref('')

const d = computed(() => row.value!.draft)
const current = computed(() => d.value.languages[lang.value])
const index = computed(() => queue.value.indexOf(row.value?.code || ''))
const dirty = computed(() => !!row.value && stable(row.value) !== original.value)
const pageTitle = computed(() => {
  const action = reviewing.value ? '审核' : row.value?.code ? '编辑' : '新增'
  return action + kindLabel.value + (row.value?.code ? ' · ' + row.value.code : '')
})
const languageOptions = Object.entries(languages).map(([value, label]) => ({ value, label }))
const typeOptions = Object.entries(types).map(([value, label]) => ({ value, label }))
const categoryOptions = computed(() => categories.value.map(c => ({ value: c.key, label: c.name })))
const sectionOptions = [
  { value: 'basic', label: '基本信息' },
  { value: 'media', label: '媒体' },
  { value: 'blocks', label: '正文' },
  { value: 'relations', label: '关联' },
]
const reviewTabs = [{ value: 'preview', label: '官网预览' }, { value: 'diff', label: '修改对比' }, { value: 'languages', label: '多语言核对' }, { value: 'assets', label: '素材核实' }]
const layoutOptions = [{ value: 'image-left', label: '左图右文' }, { value: 'image-right', label: '左文右图' }]
const blocks: Record<string, string> = {
  richText: '富文本', image: '整幅图片', gallery: '图片组', imageText: '图文', video: '视频', highlights: '重点信息', testimonial: '客户反馈',
}
const mediaOptions = computed(() => media.value.map(m => ({ value: m.id, label: (m.name || m.original || m.id) + ' · ' + (states[m.auth] || m.auth || '待核实') })))
const queueOptions = computed(() => queue.value.map((code, i) => ({ value: String(i), label: (entries.value.find(x => x.code === code)?.draft.languages.zh?.title || code) + (i === index.value ? '（当前）' : '') })))
const ids = computed(() =>
  Array.from(new Set([d.value.cover, d.value.banner, ...(d.value.gallery || []), ...d.value.blocks.flatMap(b => b.media || [])].filter(Boolean))),
)
const used = computed(() =>
  media.value.filter(m => ids.value.includes(m.id) || Object.values(d.value.languages).some(l => Object.values(l.overrides || {}).includes(m.id))),
)
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e))
const stateTone = (v?: string) => (v === 'done' || v === 'manual' ? 'success' : v?.startsWith('failed') ? 'danger' : v === 'review' ? 'warning' : 'info') as 'success' | 'danger' | 'warning' | 'info'
const authTone = (v?: string) => (v === 'public' ? 'success' : v === 'revoked' || v === 'redact' ? 'danger' : 'warning') as 'success' | 'danger' | 'warning'

function setLang(value: string) { lang.value = value as Lang }
function setRank(value: unknown) { d.value.rank = Number(value) || 0 }
function addBlock(type: string, caption = '', copy?: Block) {
  const id = typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : 'block-' + Date.now() + '-' + Math.random().toString(36).slice(2)
  const block: Block = { id, type, media: copy ? [...copy.media] : [], layout: copy?.layout || 'image-left' }
  d.value.blocks.push(block)
  for (const k of Object.keys(languages)) {
    const l = d.value.languages[k as Lang]
    l.blocks[id] = copy ? JSON.parse(JSON.stringify(l.blocks[copy.id])) : ({ caption: k === 'zh' ? caption : '' } as Text)
  }
}
async function ask(message: string, title = '官网展示', danger = false) {
  try {
    if (danger) await confirmDanger(message, title)
    else await confirm(message, title)
    return true
  } catch { return false }
}
async function applyTemplate() {
  if (d.value.blocks.length && !(await ask('替换现有正文区块？当前正文区块将被重置。', '应用内容模板'))) return
  d.value.blocks = []
  for (const l of Object.values(d.value.languages)) l.blocks = {}
  for (const title of kind.value === 'solution'
    ? ['行业需求与挑战', '解决方案']
    : d.value.type === 'application'
      ? ['客户需求', '选型方案', '实际作业情况']
      : d.value.type === 'parts'
        ? ['项目概述', '配件型号及规格', '包装与发货']
        : ['项目概述', '设备型号', '装柜与交付']) addBlock('richText', title)
}
function move(from: number, to: number) {
  if (from >= 0 && to >= 0 && to < d.value.blocks.length && from !== to) d.value.blocks.splice(to, 0, ...d.value.blocks.splice(from, 1))
  drag.value = -1
}
async function removeBlock(i: number) {
  const b = d.value.blocks[i]
  if (!b || !(await ask('删除此区块？区块内的文字也会一并移除。', '删除区块', true))) return
  d.value.blocks.splice(i, 1)
  for (const l of Object.values(d.value.languages)) delete l.blocks[b.id]
  if (current.value?.overrides) delete current.value.overrides[b.id]
}
function assign(r: Entry) {
  row.value = normalizeDraft(r)
  if (!r.code) applyTemplate()
  original.value = stable(row.value)
  epoch.value++
}
async function load() {
  const path = route.path
  error.value = ''
  saved.value = ''
  live.value = false
  const [rows, m, i] = await Promise.all([showApi.list(), showApi.media(), showApi.industries()])
  if (path !== route.path) return
  entries.value = rows
  media.value = m
  industries.value = i
  const code = String(route.params.code || '')
  const stored: string[] = JSON.parse(sessionStorage.getItem(root.value + '-queue') || '[]')
  const available = rows.filter(e => e.kind === kind.value)
  queue.value = stored.includes(code) ? stored.filter(c => available.some(e => e.code === c)) : available.map(e => e.code)
  if (!code && reviewing.value) {
    if (queue.value.length) {
      await router.replace(root.value + '/review/' + queue.value[0])
      return
    }
    error.value = '暂无审核内容'
    row.value = undefined
    return
  }
  if (code) {
    const r = available.find(e => e.code === code)
    if (!r) {
      error.value = '内容不存在或已删除'
      row.value = undefined
      return
    }
    assign(JSON.parse(JSON.stringify(r)))
  } else {
    assign({
      code: '', version: 0, live: null, publishedAt: null, updatedAt: '', kind: kind.value, verified: false, status: {}, notes: '',
      draft: { slug: '', type: kind.value === 'case' ? 'delivery' : '', cover: '', banner: '', gallery: [], products: [], categories: [], industries: [], related: [], languages: {}, blocks: [], rank: 0, featured: false, country: '', quantity: '', date: '' },
    } as Entry)
  }
}
async function lookup(keyword = '') {
  try {
    const result = await portalProductsApi.list({ keyword, page: 1, page_size: 50 })
    products.value = result.products
    categories.value = result.categories
  } catch (e) {
    error.value = '查询关联产品或分类失败：' + errText(e)
  }
}
async function run(fn: () => Promise<void>) {
  if (busy.value) return
  busy.value = true
  error.value = ''
  try { await fn() } catch (e) {
    error.value = errText(e) + ' · 本地内容已保留，请核对最新版本。'
  } finally { busy.value = false }
}
function synchronize(e:Entry, latest:Entry) {
  if (latest.version === e.version) return
  const base:Entry = JSON.parse(original.value)
  normalizeDraft(latest)
  if (!mergeTranslations(base,e,latest)) throw Error('其他操作已更新草稿，请先保留本地修改，再重新加载核对')
  original.value = stable(latest)
  saved.value = reviewing.value ? '翻译已更新，请重新核对' : '已同步最新译文'
}
let refreshing = false
async function refreshWorkspace() {
  const e = row.value
  if (!e || busy.value || refreshing || document.hidden) return
  refreshing = true
  const version = e.version
  const before = media.value
  try {
    const [assets, latest] = await Promise.all([
      reviewing.value || section.value==='media' || used.value.some(m=>['queued','processing'].includes(m.state))
        ? showApi.media().catch(()=>null) : null,
      e.code && Object.values(e.status || {}).includes('queued') ? showApi.read(e.code).catch(()=>null) : null,
    ])
    if (busy.value || row.value!==e || version!==e.version) return
    if (assets && media.value===before) media.value=assets
    if (latest) synchronize(e, latest)
  } catch (err) { error.value = errText(err) }
  finally { refreshing=false }
}
watch([tab,section],refreshWorkspace)
async function writeDraft(e:Entry) {
  for (let attempt=0; ; attempt++) {
    const request = JSON.stringify(e)
    try {
      const result=await showApi.save(JSON.parse(request))
      return {result,request}
    } catch (err) {
      if (!e.code || row.value!==e || attempt>=2 || (err as {response?:{status:number}})?.response?.status!==409 && !/\b409\b/.test(errText(err))) throw err
      const latest=await showApi.read(e.code)
      if(row.value!==e || latest.version===e.version) throw err
      synchronize(e,latest)
    }
  }
}
async function save(review = false) {
  if (!row.value) return
  if (dirty.value || !row.value.code) {
    for (const l of Object.values(d.value.languages)) for (const key in l.overrides) if (!ids.value.includes(key) || !l.overrides[key]) delete l.overrides[key]
    const editing = row.value
    const {result:r,request} = await writeDraft(editing)
    if (row.value!==editing) return
    if (JSON.stringify(row.value) !== request) {
      row.value.version = r.version
      row.value.code = r.code
      row.value.status = r.status
      row.value.verified = r.verified
      row.value.updatedAt = r.updatedAt
      original.value = stable(normalizeDraft(r))
      error.value = '保存期间有新修改，请再次保存'
      return
    }
    assign(r)
    saved.value = '已保存'
  }
  const path = root.value + (review ? '/review/' + row.value.code : '/' + row.value.code + '/edit')
  if (path !== route.path) await router.replace(path)
}
function go(i: number) {
  if (queue.value[i]) router.push(root.value + '/review/' + queue.value[i])
}
function goEdit() {
  if (row.value?.code) router.push(root.value + '/' + row.value.code + '/edit')
}
async function release(next: boolean) {
  if (!row.value || dirty.value) return
  const r = await showApi.read(row.value.code)
  if (r.version !== row.value.version) throw Error('版本已更新，请重新审核')
  if (!(await ask('发布选中的 1 篇内容？发布后官网将展示这一版本。', '发布确认'))) return
  const issues = translationIssues([r])
  if (issues.length && !(await ask('以下内容存在翻译异常，后续更新需重新发布。仍然发布？\n' + issues.join('\n'), '翻译异常'))) return
  if (dirty.value || row.value?.version !== r.version) throw Error('审核期间内容有变化，请重新核对')
  if (await publish([r])) {
    saved.value = '已发布'
    if (next && index.value + 1 < queue.value.length) go(index.value + 1)
    else await load()
  }
}
async function decide(field: string, translate: boolean) {
  if (translate && !(await ask('重新翻译并覆盖 ' + field + ' 的当前译文？', '重新翻译'))) return
  if (dirty.value) return
  if (translate) await showApi.translate(row.value!, field)
  else await showApi.review(row.value!, field)
  await load()
}
async function guard() {
  return !dirty.value || await ask('有未保存的修改，确定离开？', '离开页面')
}
function leave(e: BeforeUnloadEvent) {
  if (dirty.value) { e.preventDefault(); e.returnValue = true }
}
function hotkey(e: KeyboardEvent) {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
    e.preventDefault()
    void run(() => save(reviewing.value))
  }
}
onBeforeRouteLeave(guard)
onBeforeRouteUpdate(guard)
watch(() => route.path, () => {
  row.value = undefined
  saved.value = ''
  void run(async () => { await load(); await lookup() })
})
let timer: number
onMounted(() => {
  void run(async () => { await load(); await lookup() })
  window.addEventListener('beforeunload', leave)
  window.addEventListener('keydown', hotkey)
  window.addEventListener('focus',refreshWorkspace)
  timer = window.setInterval(refreshWorkspace,6000)
})
onUnmounted(() => {
  window.removeEventListener('focus',refreshWorkspace)
  clearInterval(timer)
  window.removeEventListener('beforeunload', leave)
  window.removeEventListener('keydown', hotkey)
})
function reload() {
  void run(async () => {
    if (dirty.value && !(await ask('重新加载将丢弃未保存的修改，确定继续？','重新加载',true))) return
    await load()
    await lookup()
  })
}
function addProduct(code: string) {
  if (!code || d.value.products.includes(code) || d.value.products.length >= 20) return
  d.value.products.push(code)
}
function removeProduct(code: string) { d.value.products = d.value.products.filter(c => c !== code) }
</script>
<template>
  <div class="grid min-w-0 gap-4 pb-24 md:pb-0">
    <header class="sticky bottom-0 z-20 flex flex-wrap items-center gap-2 rounded-card border border-line bg-panel p-3 shadow-card md:top-[var(--topbar-height)] md:z-30 md:bottom-auto">
      <RouterLink :to="root" class="inline-flex items-center rounded-ctl px-2 py-1.5 text-sm font-medium text-ui-strong transition-colors hover:bg-ui-soft focus-visible:outline-2">← {{ reviewing ? '返回列表' : kindLabel }}</RouterLink>
      <div class="flex min-w-0 items-center gap-2">
        <strong class="truncate text-base text-ink">{{ pageTitle }}</strong>
        <UiTag v-if="row" :tone="dirty ? 'warning' : busy ? 'info' : 'success'" size="small">{{ busy ? '处理中' : dirty ? '有未保存的修改' : saved || '已加载' }}</UiTag>
      </div>
      <div v-if="row" class="ml-auto flex flex-wrap items-center gap-2">
        <template v-if="!reviewing">
          <UiButton :disabled="busy" :loading="busy" @click="run(() => save(false))">保存草稿</UiButton>
          <UiButton variant="primary" :disabled="busy" @click="run(() => save(true))">审核发布</UiButton>
        </template>
        <template v-else>
          <UiButton size="small" :disabled="busy || index <= 0" @click="go(index - 1)">上一条</UiButton>
          <span class="text-sm text-ink-2" aria-live="polite">{{ index + 1 }} / {{ queue.length }}</span>
          <UiButton size="small" :disabled="busy || index < 0 || index + 1 >= queue.length" @click="go(index + 1)">跳过</UiButton>
          <UiButton size="small" :disabled="busy || dirty" @click="goEdit">编辑</UiButton>
          <UiButton size="small" :disabled="busy || dirty" :loading="busy" @click="run(() => release(false))">发布</UiButton>
          <UiButton size="small" variant="primary" :disabled="busy || dirty" @click="run(() => release(true))">发布并审核下一条</UiButton>
        </template>
        <UiButton v-if="!reviewing" class="xl:hidden" size="small" @click="preview = !preview">{{ preview ? '返回编辑' : '预览' }}</UiButton>
        <UiButton size="small" :disabled="busy" @click="reload">重新加载</UiButton>
      </div>
    </header>

    <UiAlert v-if="error" type="error" :title="error" :closable="false" show-icon />

    <UiCard v-if="!row && busy" padding="lg" class="text-center text-sm text-ink-3">正在加载官网展示内容…</UiCard>
    <UiCard v-if="!row && !busy && !error" padding="lg">
      <UiEmptyState icon="file-text" title="暂无可编辑内容" description="返回列表创建或选择一篇内容。" action-text="返回列表" @action="router.push(root)" />
    </UiCard>

    <template v-if="row">
      <template v-if="reviewing">
        <div class="flex flex-wrap items-center gap-2 rounded-card border border-line bg-panel p-3">
          <UiSelect v-if="queue.length" :model-value="String(Math.max(0, index))" class="w-64" :options="queueOptions" aria-label="切换审核内容" @update:model-value="v => go(Number(v))" />
          <UiUnderlineTabs v-model="tab" :options="reviewTabs" panel-id="show-review-panel" class="min-w-0 flex-1" />
          <UiButton v-if="row.live" size="small" @click="live = !live">{{ live ? '返回草稿' : '查看官网版本' }}</UiButton>
        </div>
        <UiCard padding="base" class="grid gap-2">
          <div class="flex flex-wrap items-center gap-2">
            <UiTag :tone="row.verified ? 'success' : 'warning'">{{ row.verified ? '项目已核实' : '项目待核实' }}</UiTag>
            <UiTag v-for="m in used" :key="m.id" :tone="authTone(m.auth)" size="small">{{ m.name || m.original }} · {{ states[m.auth] || m.auth || '待核实' }} · {{ states[m.state] || m.state }}</UiTag>
            <UiTag v-if="used.some(m => m.subtitle)" tone="warning" size="small">含中文字幕，请检查外语版</UiTag>
            <UiTag v-if="live" tone="info" size="small">当前查看已发布版本</UiTag>
          </div>
          <p v-if="warnings(row).length" class="text-sm text-warn-strong">译文提醒：{{ warnings(row).join('、') }}</p>
        </UiCard>

        <div id="show-review-panel" role="tabpanel" :aria-labelledby="'show-review-panel-tab-' + tab">
          <ShowPreview v-if="tab === 'preview'" :d="live && row.live ? row.live : d" :media="media" :kind="kind" :industries="industries" :products="products" />
          <ShowCompare v-else-if="tab === 'diff'" :live="row.live" :draft="d" />
          <template v-else-if="tab === 'languages'">
            <div class="grid gap-4 xl:grid-cols-3">
              <UiCard v-for="l in Object.keys(languages)" :key="l" padding="base" class="grid min-w-0 content-start gap-3">
                <div class="flex items-center gap-2 border-b border-line pb-2">
                  <strong class="text-base text-ink">{{ languages[l as Lang] }}</strong>
                  <UiTag v-if="l === 'zh'" tone="brand" size="small">原文</UiTag>
                  <UiTag v-else :tone="stateTone(languageState(row,l))" size="small">{{ states[languageState(row,l) || ''] || '待翻译' }}</UiTag>
                </div>
                <UiFormField label="标题" :for-id="'review-' + l + '-title'"><UiInput :id="'review-' + l + '-title'" v-model="d.languages[l as Lang].title" /></UiFormField>
                <UiFormField label="简介" :for-id="'review-' + l + '-summary'"><UiInput :id="'review-' + l + '-summary'" v-model="d.languages[l as Lang].summary" type="textarea" :rows="3" /></UiFormField>
                <UiFormField label="SEO 标题" :for-id="'review-' + l + '-seo'"><UiInput :id="'review-' + l + '-seo'" v-model="d.languages[l as Lang].seo" /></UiFormField>
                <UiFormField label="SEO 描述" :for-id="'review-' + l + '-desc'"><UiInput :id="'review-' + l + '-desc'" v-model="d.languages[l as Lang].description" type="textarea" :rows="3" /></UiFormField>
                <div v-for="(b, bi) in d.blocks" :key="b.id" class="grid gap-2 border-t border-line pt-3">
                  <UiFormField :label="'正文区块 ' + (bi + 1) + ' · 标题'" :for-id="'review-' + l + '-' + b.id + '-caption'">
                    <UiInput :id="'review-' + l + '-' + b.id + '-caption'" v-model="d.languages[l as Lang].blocks[b.id].caption" placeholder="区块标题" />
                  </UiFormField>
                  <ShowText :key="epoch + '-' + l + '-' + b.id" :text="d.languages[l as Lang].blocks[b.id]" />
                </div>
              </UiCard>
            </div>
            <UiCard v-if="Object.keys(row.status || {}).length" padding="base" class="mt-4 grid gap-2">
              <strong class="text-sm text-ink">译文状态与处理</strong>
              <div v-for="(v, k) in row.status" :key="k" class="flex flex-wrap items-center gap-2 rounded-ctl border border-line bg-canvas p-2 text-sm">
                <span class="text-ink-2">{{ statusLabel(String(k)) }}</span>
                <UiTag :tone="stateTone(String(v))" size="small">{{ states[String(v)] || v }}</UiTag>
                <div class="ml-auto flex items-center gap-1">
                  <UiButton size="small" :disabled="busy || dirty" @click="run(() => decide(String(k), true))">重译</UiButton>
                  <UiButton v-if="v === 'review'" size="small" variant="primary" plain :disabled="busy || dirty" @click="run(() => decide(String(k), false))">确认核对</UiButton>
                </div>
              </div>
            </UiCard>
          </template>
          <UiCard v-else padding="base" class="grid gap-4">
            <UiAlert type="info" title="请逐项核对订单归属、项目真实性、客户授权、画面隐私、字幕及音频。" :closable="false" show-icon />
            <div v-if="used.length" class="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
              <UiCard v-for="m in used" :key="m.id" padding="base" class="grid min-w-0 gap-2">
                <ShowFile :id="m.id" :play="m.video" class="aspect-video w-full rounded-ctl border border-line bg-canvas object-cover" />
                <strong class="break-all text-sm text-ink">{{ m.name || m.original }}</strong>
                <div class="flex flex-wrap items-center gap-1.5">
                  <UiTag :tone="authTone(m.auth)" size="small">{{ states[m.auth] || m.auth || '待核实' }}</UiTag>
                  <UiTag :tone="stateTone(m.state)" size="small">{{ states[m.state] || m.state }}</UiTag>
                  <UiTag v-if="m.subtitle" tone="warning" size="small">含中文字幕</UiTag>
                </div>
                <p class="text-xs leading-relaxed text-ink-2">{{ [m.source, m.notes].filter(Boolean).join(' · ') || '暂无来源与核实记录' }}</p>
              </UiCard>
            </div>
            <UiEmptyState v-else icon="upload-cloud" title="当前内容未引用素材" description="封面、图库和正文中均没有素材，核对前可先返回编辑添加。" size="sm" />
            <div class="flex flex-wrap items-center gap-3 border-t border-line pt-3">
              <UiButton variant="primary" :disabled="busy || dirty" :loading="busy" @click="run(async () => { await showApi.verify(row!); await load() })">{{ row.verified ? '撤销项目核实' : '已完成真实性与授权核实' }}</UiButton>
              <span class="text-xs text-ink-3">{{ row.verified ? '已标记为核实通过。' : '确认后再发布；待核实内容会提示编辑核对。' }}</span>
            </div>
            <UiCard v-if="row.notes" padding="base" class="bg-canvas text-sm leading-relaxed text-ink-2"><strong class="mr-2 text-ink">内部备注</strong>{{ row.notes }}</UiCard>
          </UiCard>
        </div>
      </template>

      <template v-else>
        <div class="grid items-start gap-4 xl:grid-cols-[minmax(0,55fr)_minmax(0,45fr)]">
          <UiCard padding="base" :class="preview ? 'hidden xl:grid' : 'grid'" class="min-w-0 content-start gap-4">
            <UiUnderlineTabs v-model="section" :options="sectionOptions" panel-id="show-edit-panel" />
            <div id="show-edit-panel" role="tabpanel" :aria-labelledby="'show-edit-panel-tab-' + section" class="grid min-w-0 gap-5">
              <template v-if="section === 'basic'">
                <div class="flex flex-wrap items-center gap-2 text-sm text-ink-2">
                  <UiTag :tone="row.code ? 'info' : 'warning'" size="small">{{ row.code ? '已保存草稿' : '新草稿' }}</UiTag>
                  <span>{{ row.code || '首次保存后生成编号' }}</span>
                  <UiTag v-if="row.live" tone="success" size="small">已有官网版本</UiTag>
                </div>
                <UiSegmentTabs :model-value="lang" :options="languageOptions" @update:model-value="setLang" />
                <div class="grid gap-3 sm:grid-cols-2">
                  <UiFormField label="网址标识" for-id="show-slug" required>
                    <UiInput id="show-slug" v-model="d.slug" :disabled="!!row.publishedAt" placeholder="小写英文、数字、连字符" />
                  </UiFormField>
                  <UiFormField v-if="isCase" label="案例类型" for-id="show-type">
                    <UiSelect id="show-type" v-model="d.type" :options="typeOptions" aria-label="案例类型" />
                  </UiFormField>
                  <UiFormField label="国家代码" for-id="show-country"><UiInput id="show-country" v-model="d.country" :maxlength="2" placeholder="如 RU" /></UiFormField>
                  <UiFormField label="交付时间" for-id="show-date"><UiInput id="show-date" v-model="d.date" placeholder="YYYY-MM" /></UiFormField>
                  <UiFormField label="数量" for-id="show-quantity"><UiInput id="show-quantity" v-model="d.quantity" placeholder="如 3 台" /></UiFormField>
                  <UiFormField label="排序（数值小的在前）" for-id="show-rank"><UiInput id="show-rank" :model-value="d.rank" type="number" min="0" @update:model-value="setRank" /></UiFormField>
                  <UiFormField label="首页推荐" for-id="show-featured">
                    <div class="flex min-h-9 items-center gap-2"><UiSwitch id="show-featured" v-model="d.featured" :aria-label="isCase ? '首页推荐该案例' : '首页推荐该方案'" /><span class="text-sm text-ink-2">{{ d.featured ? '推荐到官网首页' : '不推荐' }}</span></div>
                  </UiFormField>
                </div>
                <UiFormField label="内部备注（仅管理端可见）" for-id="show-notes"><UiInput id="show-notes" v-model="row.notes" type="textarea" :rows="3" placeholder="记录素材授权、客户沟通或发布注意事项" /></UiFormField>

                <section class="grid gap-3 rounded-card border border-line bg-canvas/40 p-4">
                  <div class="flex items-center gap-2"><strong class="text-sm text-ink">{{ languages[lang] }}内容</strong><UiTag v-if="lang === 'zh'" tone="brand" size="small">原文</UiTag><UiTag v-else tone="info" size="small">当前编辑语言</UiTag></div>
                  <UiFormField label="标题" :for-id="'show-' + lang + '-title'"><UiInput :id="'show-' + lang + '-title'" v-model="current.title" :maxlength="160" /></UiFormField>
                  <UiFormField label="简介" :for-id="'show-' + lang + '-summary'"><UiInput :id="'show-' + lang + '-summary'" v-model="current.summary" type="textarea" :rows="3" /></UiFormField>
                  <div class="grid gap-3 sm:grid-cols-2">
                    <UiFormField label="SEO 标题" :for-id="'show-' + lang + '-seo'"><UiInput :id="'show-' + lang + '-seo'" v-model="current.seo" /></UiFormField>
                    <UiFormField label="SEO 描述" :for-id="'show-' + lang + '-desc'"><UiInput :id="'show-' + lang + '-desc'" v-model="current.description" type="textarea" :rows="3" /></UiFormField>
                  </div>
                </section>

                <section v-if="Object.keys(row.status || {}).length" class="grid gap-2">
                  <strong class="text-sm text-ink">译文状态</strong>
                  <div v-for="(v, k) in row.status" :key="k" class="flex flex-wrap items-center gap-2 rounded-ctl border border-line bg-canvas p-2 text-sm">
                    <span class="break-all text-ink-2">{{ statusLabel(String(k)) }}</span>
                    <UiTag :tone="stateTone(String(v))" size="small">{{ states[String(v)] || v }}</UiTag>
                    <div class="ml-auto flex items-center gap-1">
                      <UiButton size="small" :disabled="busy || dirty" @click="run(() => decide(String(k), true))">重译</UiButton>
                      <UiButton v-if="v === 'review'" size="small" variant="primary" plain :disabled="busy || dirty" @click="run(() => decide(String(k), false))">确认核对</UiButton>
                    </div>
                  </div>
                </section>
              </template>

              <template v-else-if="section === 'media'">
                <div class="flex flex-wrap items-center justify-between gap-2">
                  <h2 class="text-base font-semibold text-ink">图片与视频</h2>
                  <div class="flex flex-wrap items-center gap-2">
                    <UiButton size="small" :disabled="busy" @click="run(async () => { media = await showApi.media() })">刷新素材</UiButton>
                    <UiButton size="small" variant="text" @click="router.push(href('AdminPortalMedia'))">打开素材库</UiButton>
                  </div>
                </div>
                <UiAlert v-if="!media.length" type="warning" title="素材库还没有可用素材" description="请先到素材库上传并核实授权，或让管理员提供素材后再回来选择。" :closable="false" show-icon />
                <div class="grid gap-3 sm:grid-cols-2">
                  <UiFormField label="封面" for-id="show-cover"><UiSelect id="show-cover" v-model="d.cover" :options="mediaOptions" clearable placeholder="未选择封面" aria-label="封面素材" /></UiFormField>
                  <UiFormField label="顶部背景" for-id="show-banner"><UiSelect id="show-banner" v-model="d.banner" :options="mediaOptions" clearable placeholder="未选择顶部背景" aria-label="顶部背景素材" /></UiFormField>
                </div>
                <ShowPicker v-model="d.gallery" :media="media" label="首屏图库" :max="24" />
                <template v-if="lang !== 'zh'">
                  <div v-for="id in ids" :key="id" class="grid gap-1.5">
                    <UiFormField :label="(media.find(m => m.id === id)?.name || '素材') + ' · 专属替换'" :for-id="'override-' + id">
                      <UiSelect :id="'override-' + id" v-model="current.overrides[id]" :options="mediaOptions" clearable placeholder="使用通用素材" :aria-label="'专属替换 ' + id" />
                    </UiFormField>
                  </div>
                </template>
              </template>

              <template v-else-if="section === 'blocks'">
                <div class="flex flex-wrap items-center justify-between gap-2">
                  <div class="flex items-center gap-2"><h2 class="text-base font-semibold text-ink">正文区块</h2><UiTag tone="info" size="small">{{ d.blocks.length }} / 40</UiTag></div>
                  <UiButton size="small" :disabled="busy" @click="applyTemplate">应用内容模板</UiButton>
                </div>
                <UiEmptyState v-if="!d.blocks.length" icon="file-text" title="还没有正文区块" description="可以先应用内容模板，或从下方选择要添加的区块类型。" size="sm" />
                <UiCard v-for="(b, i) in d.blocks" :key="b.id" padding="base" class="grid gap-3" @dragover.prevent @drop.prevent="move(drag, i)">
                  <div class="flex flex-wrap items-center gap-2">
                    <strong draggable="true" class="cursor-grab select-none rounded-ctl px-1 py-0.5 text-sm text-ink" title="拖拽到其它区块上可调整顺序" @dragstart="drag = i" @dragend="drag = -1">☰ {{ i + 1 }} · {{ blocks[b.type] || b.type }}</strong>
                    <div class="ml-auto flex flex-wrap items-center gap-1">
                      <UiButton size="small" :disabled="i === 0" aria-label="上移区块" title="上移区块" @click="move(i, i - 1)">↑ 上移</UiButton>
                      <UiButton size="small" :disabled="i === d.blocks.length - 1" aria-label="下移区块" title="下移区块" @click="move(i, i + 1)">↓ 下移</UiButton>
                      <UiButton size="small" @click="addBlock(b.type, '', b)">复制</UiButton>
                      <UiButton size="small" variant="danger" plain :disabled="busy" @click="removeBlock(i)">删除</UiButton>
                    </div>
                  </div>
                  <UiSelect v-if="b.type === 'imageText'" v-model="b.layout" class="w-40" :options="layoutOptions" aria-label="图文布局" />
                  <ShowPicker v-if="['image', 'imageText', 'video', 'gallery'].includes(b.type)" v-model="b.media" :media="media.filter(m => !!m.video === (b.type === 'video'))" :max="b.type === 'gallery' ? 12 : 1" label="区块素材" />
                  <UiFormField :label="'区块 ' + (i + 1) + ' · 小标题或说明'" :for-id="'block-caption-' + b.id"><UiInput :id="'block-caption-' + b.id" v-model="current.blocks[b.id].caption" placeholder="小标题或说明（可选）" /></UiFormField>
                  <ShowText :key="epoch + '-' + lang + '-' + b.id" :text="current.blocks[b.id]" />
                </UiCard>
                <div class="grid gap-2 border-t border-line pt-4">
                  <span class="text-sm font-medium text-ink-2">添加区块（{{ d.blocks.length }}/40）</span>
                  <div class="flex flex-wrap gap-2">
                    <UiButton v-for="(v, k) in blocks" :key="k" size="small" :disabled="d.blocks.length >= 40" @click="addBlock(String(k))">＋ {{ v }}</UiButton>
                  </div>
                </div>
              </template>

              <template v-else>
                <UiFormField label="应用行业" for-id="show-industries">
                  <UiCheckboxGroup id="show-industries" v-model="d.industries" class="flex flex-wrap gap-x-4 gap-y-2">
                    <UiCheckbox v-for="item in industries" :key="item.id" :value="item.id" :label="item.names.zh || item.id" />
                    <span v-if="!industries.length" class="text-xs text-ink-3">暂无可选行业，请先到行业分类维护。</span>
                  </UiCheckboxGroup>
                </UiFormField>
                <UiFormField label="产品分类" for-id="show-categories">
                  <UiSelect id="show-categories" v-model="d.categories" multiple filterable collapse-tags clearable :options="categoryOptions" placeholder="选择产品分类（可搜索）" aria-label="产品分类" />
                  <p v-if="!categories.length" class="text-xs text-ink-3">暂无可选分类。</p>
                </UiFormField>
                <section class="grid gap-3 rounded-card border border-line bg-canvas/40 p-3">
                  <div class="flex flex-wrap items-end gap-2">
                    <UiFormField label="搜索关联产品（按型号或名称）" for-id="show-product-search" class="min-w-0 flex-1">
                      <UiInput id="show-product-search" v-model="productQuery" placeholder="输入型号或名称后按回车查询" clearable @keyup.enter="lookup(productQuery)" />
                    </UiFormField>
                    <UiButton size="small" :disabled="busy" @click="lookup(productQuery)">查询</UiButton>
                  </div>
                  <p class="text-xs leading-relaxed text-ink-3">已关联 {{ d.products.length }} / 20 个产品，点击下方结果添加；点击已关联项可移除。</p>
                  <div v-if="d.products.length" class="flex flex-wrap gap-2">
                    <span v-for="code in d.products" :key="code" class="inline-flex items-center gap-1 rounded-pill border border-ui-200 bg-ui-soft px-2 py-0.5 text-xs text-ui-strong">
                      {{ code }}
                      <button type="button" class="rounded-full px-1 leading-none hover:bg-ui-100 focus-visible:outline-2" :aria-label="'移除关联产品 ' + code" title="移除关联产品" @click="removeProduct(code)">×</button>
                    </span>
                  </div>
                  <div v-if="products.length" class="grid max-h-64 gap-1 overflow-auto rounded-ctl border border-line bg-panel p-1">
                    <button v-for="p in products" :key="p.code" type="button" class="flex min-w-0 flex-wrap items-center gap-2 rounded-ctl px-2.5 py-2 text-left text-sm transition-colors hover:bg-ui-soft focus-visible:outline-2 disabled:cursor-not-allowed disabled:opacity-50" :disabled="d.products.includes(p.code) || d.products.length >= 20" @click="addProduct(p.code)">
                      <span class="font-medium text-ink">{{ p.code }}</span><span class="text-ink-2">{{ p.draft.model }}</span><span class="min-w-0 truncate text-ink-3">{{ p.draft.name_zh }}</span>
                      <UiTag v-if="d.products.includes(p.code)" tone="success" size="small" class="ml-auto">已关联</UiTag>
                      <span v-else class="ml-auto text-xs text-ui-strong">＋ 添加</span>
                    </button>
                  </div>
                  <p v-else-if="productQuery" class="text-xs text-ink-3">没有找到匹配的产品，试试其它型号或名称。</p>
                </section>
                <UiFormField label="关联方案及案例" for-id="show-related">
                  <UiCheckboxGroup id="show-related" v-model="d.related" class="flex flex-wrap gap-x-4 gap-y-2">
                    <UiCheckbox v-for="e in entries.filter(e => e.code !== row?.code)" :key="e.code" :value="e.code" :label="e.draft.languages.zh?.title || e.code" />
                    <span v-if="entries.filter(e => e.code !== row?.code).length === 0" class="text-xs text-ink-3">暂无可关联的其它内容。</span>
                  </UiCheckboxGroup>
                </UiFormField>
              </template>
            </div>
          </UiCard>
          <div :class="preview ? 'min-w-0' : 'hidden min-w-0 xl:block'">
            <ShowPreview :d="d" :media="media" :kind="kind" :industries="industries" :products="products" />
          </div>
        </div>
      </template>
    </template>
  </div>
</template>