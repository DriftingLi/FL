<script setup lang="ts">
import { computed, ref } from 'vue'
import type { Content, Block, RichDocument, RichNode } from '@/api/generated/portalshowcase'
import ShowFile from './ShowFile.vue'
import RichDescription from './portalProducts/RichDescription.vue'
import { languages, plain } from './portalProducts/rich'
import { changed, diffText } from './showDiff'
import UiCard from '@/components/ui/UiCard.vue'
import UiCheckbox from '@/components/ui/UiCheckbox.vue'
import UiEmptyState from '@/components/ui/UiEmptyState.vue'
import UiTag from '@/components/ui/UiTag.vue'
const p = defineProps<{ live: Content | null; draft: Content }>()
const only = ref(true)
const scalarLabels: Record<string, string> = {
  slug: '网址标识', type: '案例类型', country: '国家/地区', date: '交付时间', quantity: '数量',
  products: '关联产品', categories: '产品分类', industries: '应用行业', related: '关联内容',
  rank: '排序', featured: '首页推荐',
}
const fieldLabels: Record<string, string> = { title: '标题', summary: '简介', seo: 'SEO 标题', description: 'SEO 描述' }
const blockLabels: Record<string, string> = { richText: '富文本', image: '整幅图片', gallery: '图片组', imageText: '图文', video: '视频', highlights: '重点信息', testimonial: '客户反馈' }
const versions = computed<Array<Content | null>>(() => [p.live, p.draft])
const ids = computed(() => Array.from(new Set([...(p.live?.blocks || []), ...p.draft.blocks].map(b => b.id))))
const gallery = (c?: Content | null) => (c ? [c.cover, c.banner, ...(c.gallery || [])].filter(Boolean) : [])
const block = (c: Content | null | undefined, id: string) => c?.blocks?.find(b => b.id === id)
const text = (c: Content | null | undefined, lang: string, id: string) => c?.languages?.[lang]?.blocks?.[id]
const hasChanges = computed(() => changed(p.live, p.draft))
const totalChanges = computed(() => {
  if (!p.live) return 1
  let n = 0
  for (const k of Object.keys(scalarLabels)) if (changed(p.live[k as keyof Content], p.draft[k as keyof Content])) n++
  if (changed(gallery(p.live), gallery(p.draft))) n++
  if (changed(p.live.blocks.map(b => b.id), p.draft.blocks.map(b => b.id))) n++
  for (const id of ids.value) if (changed(block(p.live, id), block(p.draft, id))) n++
  for (const lang of Object.keys(languages)) {
    for (const k of Object.keys(fieldLabels)) if (changed(p.live.languages[lang]?.[k as keyof typeof p.live.languages[typeof lang]], p.draft.languages[lang]?.[k as keyof typeof p.draft.languages[typeof lang]])) n++
    for (const id of ids.value) if (changed(text(p.live, lang, id), text(p.draft, lang, id))) n++
    if (changed(p.live.languages[lang]?.overrides, p.draft.languages[lang]?.overrides)) n++
  }
  return n
})
function showScalar(k: string) { return !only.value || changed(p.live?.[k as keyof Content], p.draft[k as keyof Content]) }
function showField(lang: string, k: string) { return !only.value || changed(p.live?.languages[lang]?.[k as keyof typeof p.draft.languages[typeof lang]], p.draft.languages[lang]?.[k as keyof typeof p.draft.languages[typeof lang]]) }
function showText(lang: string, id: string) { return !only.value || changed(text(p.live, lang, id), text(p.draft, lang, id)) }
function display(v: unknown, key: string) {
  if (Array.isArray(v)) return v.length ? v.join('、') : '—'
  if (key === 'featured') return v ? '是' : '否'
  if (v === null || v === undefined || v === '') return '—'
  return String(v)
}
function styles(i: number, dirty: boolean) {
  if (!dirty) return 'border-line bg-canvas'
  return i === 0 ? 'border-bad-strong/40 bg-bad-soft/40' : 'border-ok-strong/40 bg-ok-soft/45'
}
function valueClass(i: number, dirty: boolean) {
  if (!dirty) return 'text-ink'
  return i === 0 ? 'text-bad-strong line-through decoration-bad-strong/70' : 'text-ok-strong underline decoration-ok-strong/70 underline-offset-2'
}
function parts(lang: string, k: string) {
  return { before: diffText(String(p.live?.languages[lang]?.[k as 'title'] || ''), String(p.draft.languages[lang]?.[k as 'title'] || '')), after: diffText(String(p.live?.languages[lang]?.[k as 'title'] || ''), String(p.draft.languages[lang]?.[k as 'title'] || '')) }
}
function partClass(type: string) {
  if (type === 'removed') return 'bg-bad-soft-strong text-bad-strong line-through decoration-bad-strong/70'
  if (type === 'added') return 'bg-ok-soft/80 text-ok-strong underline decoration-ok-strong/80 underline-offset-2'
  return ''
}
function visibleParts(lang: string, k: string, side: number) {
  const d = parts(lang, k)
  return (side === 0 ? d.before : d.after).filter(part => !(side === 0 ? part.type === 'added' : part.type === 'removed'))
}
function docText(doc?: RichDocument) { return doc ? plain(doc as unknown as RichNode) : '' }
function blockCaption(c: Content | null | undefined, id: string) {
  return Object.keys(languages).map(lang => text(c, lang, id)?.caption).find(Boolean) || ''
}
function blockState(id: string, i: number) {
  const oldB = block(p.live, id)
  const newB = block(p.draft, id)
  if (!oldB) return i === 1 && only.value ? '新增区块' : ''
  if (!newB) return i === 0 && only.value ? '删除区块' : ''
  const textChanged = Object.keys(languages).some(lang => docText(text(p.live, lang, id)?.doc) !== docText(text(p.draft, lang, id)?.doc))
  return textChanged ? '区块内容已修改' : '仅排版或设置变化'
}
const blockType = (b?: Block) => b ? (blockLabels[b.type] || b.type) + (b.layout ? ' · ' + (b.layout === 'image-right' ? '左文右图' : '左图右文') : '') : '—'
function showBlock(id: string, i: number) { return !only.value || changed(block(p.live, id), block(p.draft, id)) || i === 0 && changed(block(p.live, id), block(p.draft, id)) }
</script>
<template>
  <div class="grid gap-4">
    <UiCard padding="base" class="flex flex-wrap items-center gap-x-4 gap-y-2">
      <UiCheckbox v-model="only" label="只看有变化" />
      <UiTag :tone="totalChanges ? 'warning' : 'success'" size="small">共 {{ totalChanges }} 项差异</UiTag>
      <span v-if="!live" class="ml-auto text-xs text-ink-3">尚未发布，本次为首发内容</span>
    </UiCard>

    <UiCard v-if="!hasChanges || (only && !totalChanges)" padding="lg">
      <UiEmptyState icon="circle-check" title="官网版本与草稿一致" description="当前没有需要核对的修改。" />
    </UiCard>
    <template v-else>
      <div class="hidden gap-3 px-3 py-2 text-sm font-semibold text-ink sm:grid sm:grid-cols-2">
        <span>当前官网版本</span><span>待发布草稿</span>
      </div>

      <template v-for="(label, k) in scalarLabels" :key="k">
        <div v-if="showScalar(k)" class="grid gap-2 sm:grid-cols-2">
          <UiCard v-for="(v, i) in versions" :key="i" padding="base" class="min-w-0 border" :class="styles(i, changed(p.live?.[k as keyof Content], draft[k as keyof Content]))">
            <div class="flex flex-wrap items-center gap-2">
              <span class="text-xs font-medium text-ink-2">{{ label }}</span>
              <UiTag v-if="changed(p.live?.[k as keyof Content], draft[k as keyof Content])" :tone="i === 0 ? 'danger' : 'success'" size="small">{{ i === 0 ? '旧值' : '新值' }}</UiTag>
              <UiTag v-else tone="neutral" size="small">未修改</UiTag>
            </div>
            <p class="mt-1 break-words text-sm" :class="valueClass(i, changed(p.live?.[k as keyof Content], draft[k as keyof Content]))">{{ display(v?.[k as keyof Content], k as string) }}</p>
          </UiCard>
        </div>
      </template>

      <div v-if="!only || changed(gallery(live), gallery(draft))" class="grid gap-2 sm:grid-cols-2">
        <UiCard v-for="(v, i) in versions" :key="i" padding="base" class="min-w-0 border" :class="styles(i, changed(gallery(live), gallery(draft)))">
          <div class="flex flex-wrap items-center gap-2">
            <strong class="text-sm text-ink">图片素材</strong>
            <UiTag v-if="changed(gallery(live), gallery(draft))" :tone="i === 0 ? 'danger' : 'success'" size="small">{{ i === 0 ? '旧图' : '新图' }}</UiTag>
          </div>
          <div v-if="gallery(v).length" class="mt-2 flex flex-wrap gap-2">
            <ShowFile v-for="id in gallery(v)" :key="id" :id="id" class="h-20 w-28 rounded-ctl border border-line bg-canvas object-cover" />
          </div>
          <p v-else class="mt-2 text-xs text-ink-3">— 暂无图片 —</p>
        </UiCard>
      </div>

      <UiCard v-if="!only || changed(live?.blocks?.map(b => b.id), draft.blocks.map(b => b.id))" padding="base" class="flex items-center gap-2 border-warn-strong/50 bg-warn-soft/40 text-sm text-warn-strong">
        <UiTag tone="warning" size="small">顺序变化</UiTag>
        正文区块的数量或顺序发生变化，请核对下方新增、删除及顺序调整后的区块。
      </UiCard>

      <template v-for="id in ids" :key="id">
        <div v-if="showBlock(id, 0)" class="grid gap-2 sm:grid-cols-2">
          <UiCard v-for="(v, i) in versions" :key="i" padding="base" class="min-w-0 border" :class="styles(i, changed(block(live, id), block(draft, id)))">
            <div class="flex flex-wrap items-center gap-2">
              <strong class="text-sm text-ink">{{ blockType(block(v, id)) }}</strong>
              <UiTag v-if="changed(block(live, id), block(draft, id))" :tone="i === 0 ? 'danger' : 'success'" size="small">{{ i === 0 ? '旧区块' : '新区块' }}</UiTag>
              <UiTag v-if="!block(v, id)" tone="neutral" size="small">无此区块</UiTag>
              <span v-if="blockState(id, i)" class="ml-auto text-xs" :class="i === 0 ? 'text-bad-strong' : 'text-ok-strong'">{{ blockState(id, i) }}</span>
            </div>
            <template v-if="block(v, id)">
              <div v-if="block(v, id)!.media?.length" class="mt-3 flex flex-wrap gap-2">
                <ShowFile v-for="m in block(v, id)!.media" :key="m" :id="m" class="h-16 w-24 rounded-ctl border border-line bg-canvas object-cover" />
              </div>
              <p v-if="blockCaption(v, id)" class="mt-3 text-sm font-medium text-ink">{{ blockCaption(v, id) }}</p>
              <p class="mt-2 text-xs text-ink-3">共 {{ block(v, id)!.media?.length || 0 }} 个媒体素材；各语言文案与排版差异见下方分语言对比。</p>
            </template>
            <p v-else class="mt-3 text-xs text-ink-3">此版本没有对应区块</p>
          </UiCard>
        </div>
      </template>

      <template v-for="(name, lang) in languages" :key="lang">
        <div class="flex items-center gap-2 pt-1">
          <h3 class="text-sm font-semibold text-ink">{{ name }}</h3>
          <span class="h-px flex-1 bg-line" aria-hidden="true" />
        </div>
        <template v-for="(label, k) in fieldLabels" :key="k">
          <div v-if="showField(String(lang), String(k))" class="grid gap-2 sm:grid-cols-2">
            <UiCard v-for="(v, i) in versions" :key="i" padding="base" class="min-w-0 border" :class="styles(i, changed(p.live?.languages[String(lang)]?.[k as keyof typeof p.draft.languages[typeof lang]], draft.languages[String(lang)]?.[k as keyof typeof p.draft.languages[typeof lang]]))">
              <div class="flex flex-wrap items-center gap-2">
                <span class="text-xs font-medium text-ink-2">{{ name }} · {{ label }}</span>
                <UiTag v-if="changed(p.live?.languages[String(lang)]?.[k as keyof typeof p.draft.languages[typeof lang]], draft.languages[String(lang)]?.[k as keyof typeof p.draft.languages[typeof lang]])" :tone="i === 0 ? 'danger' : 'success'" size="small">{{ i === 0 ? '已删除 / 修改前' : '新增 / 修改后' }}</UiTag>
              </div>
              <p class="mt-1 whitespace-pre-wrap break-words text-sm leading-relaxed" :class="changed(p.live?.languages[String(lang)]?.[k as keyof typeof p.draft.languages[typeof lang]], draft.languages[String(lang)]?.[k as keyof typeof p.draft.languages[typeof lang]]) ? 'text-ink' : 'text-ink-2'">
                <template v-if="changed(p.live?.languages[String(lang)]?.[k as keyof typeof p.draft.languages[typeof lang]], draft.languages[String(lang)]?.[k as keyof typeof p.draft.languages[typeof lang]])">
                  <span v-for="(part, pi) in visibleParts(String(lang), String(k), i)" :key="pi" class="rounded-sm px-0.5" :class="part.type === 'same' ? '' : partClass(part.type)">{{ part.text }}</span>
                  <span v-if="!visibleParts(String(lang), String(k), i).length" class="text-xs text-ink-3">（空白）</span>
                </template>
                <template v-else>{{ String(v?.languages?.[String(lang)]?.[k as keyof typeof p.draft.languages[typeof lang]] || '') || '—' }}</template>
              </p>
            </UiCard>
          </div>
        </template>
        <template v-for="id in ids" :key="id">
          <div v-if="showText(String(lang), id)" class="grid gap-2 sm:grid-cols-2">
            <UiCard v-for="(v, i) in versions" :key="i" padding="base" class="min-w-0 border" :class="styles(i, changed(text(live, String(lang), id), text(draft, String(lang), id)))">
              <div class="flex flex-wrap items-center gap-2">
                <strong class="min-w-0 break-words text-sm text-ink">{{ text(v, String(lang), id)?.caption || '（无区块标题）' }}</strong>
                <UiTag v-if="changed(text(live, String(lang), id), text(draft, String(lang), id))" :tone="i === 0 ? 'danger' : 'success'" size="small">{{ i === 0 ? '旧稿' : '新稿' }}</UiTag>
              </div>
              <div v-if="text(v, String(lang), id)?.doc" class="mt-2 text-sm leading-relaxed" :class="changed(text(live, String(lang), id), text(draft, String(lang), id)) ? (i === 0 ? 'text-bad-strong [&_*]:line-through' : 'text-ok-strong') : 'text-ink'">
                <RichDescription :doc="text(v, String(lang), id)!.doc!" />
              </div>
              <p v-else class="mt-2 text-xs text-ink-3">（本语言此区块暂无富文本）</p>
            </UiCard>
          </div>
        </template>
        <div v-if="!only || changed(live?.languages[String(lang)]?.overrides, draft.languages[String(lang)]?.overrides)" class="grid gap-2 sm:grid-cols-2">
          <UiCard v-for="(v, i) in versions" :key="i" padding="base" class="min-w-0 border" :class="styles(i, changed(live?.languages[String(lang)]?.overrides, draft.languages[String(lang)]?.overrides))">
            <span class="text-xs font-medium text-ink-2">{{ name }} · 专属素材替换</span>
            <div v-if="Object.keys(v?.languages?.[String(lang)]?.overrides || {}).length" class="mt-2 flex flex-wrap gap-2">
              <ShowFile v-for="(target, source) in v?.languages?.[String(lang)]?.overrides" :key="source" :id="target" class="h-16 w-24 rounded-ctl border border-line bg-canvas object-cover" />
            </div>
            <p v-else class="mt-2 text-xs text-ink-3">使用通用素材</p>
          </UiCard>
        </div>
      </template>
    </template>
  </div>
</template>