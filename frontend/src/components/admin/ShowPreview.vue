<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { Content, Asset, Industry } from '@/api/generated/portalshowcase'
import type { AdminProduct } from '@/api/generated/portalproduct'
import PortalProductCover from './portalProducts/PortalProductCover.vue'
import ShowCardPreview from './ShowCardPreview.vue'
import { previewTile, categoryName, caseTypes } from './previewCatalogData'
import ShowFile from './ShowFile.vue'
import RichDescription from './portalProducts/RichDescription.vue'
import UiButton from '@/components/ui/UiButton.vue'
import UiSelect from '@/components/ui/UiSelect.vue'
import { languages, type Lang } from './portalProducts/rich'
const props = defineProps<{ d: Content; media: Asset[]; kind: string; industries?: Industry[]; products?: AdminProduct[] }>()
const lang = ref<Lang>('zh')
const device = ref<'desktop' | 'phone'>('desktop')
const layout = ref<'detail' | 'card'>('detail')
const full = ref(false)
const slide = ref(0)
const languageOptions = Object.entries(languages).map(([value, label]) => ({ value, label }))
const deviceOptions = [{ value: 'desktop', label: '电脑端' }, { value: 'phone', label: '手机端' }]
const layoutOptions = [{ value: 'detail', label: '详情页' }, { value: 'card', label: '列表卡片' }]
const tr = computed(() => props.d.languages[lang.value])
const zh = computed(() => props.d.languages.zh)
const asset = (id: string) => tr.value?.overrides?.[id] || id
const slides = computed(() => (props.d.gallery?.length ? props.d.gallery : [props.d.cover]).map(asset))
const current = computed(() => slides.value[slide.value] || slides.value[0])
const video = (id: string) => !!props.media.find(m => m.id === id)?.video
const phone = computed(() => device.value === 'phone')
const card = computed(() => layout.value === 'card')
const heroImage = computed(() => asset(card.value ? props.d.cover : props.d.banner || props.d.cover))
const title = computed(() => tr.value?.title || zh.value?.title || '内容标题')
const summary = computed(() => tr.value?.summary || zh.value?.summary || '')
const region = computed(() => {
  if (!/^[A-Z]{2}$/.test(props.d.country)) return ''
  return new Intl.DisplayNames([lang.value], {type:'region'}).of(props.d.country) || props.d.country
})
const projectLabel = computed(() => ({zh:'项目信息',en:'Project details',ru:'О проекте'})[lang.value])
const contactLabel = computed(() => (props.kind==='case'
  ? {zh:'咨询同类产品',en:'Ask about similar products',ru:'Подобрать аналог'}
  : {zh:'获取解决方案',en:'Request a solution',ru:'Обсудить решение'})[lang.value])
const tile = computed(()=>props.kind==='solution' ? previewTile(props.d.industries?.[0]) : undefined)
const typeLabel = computed(()=>caseTypes[props.d.type]?.[lang.value] || '')
const industryNames = computed(()=>(props.d.industries || []).map(id=>{
  const names=props.industries?.find(i=>i.id===id)?.names
  return names?.[lang.value] || names?.zh || previewTile(id)?.names[lang.value] || id
}).join(' · '))
const related = computed(() => (props.d.products || []).map(code => {
  const row = props.products?.find(p => p.code === code)
  const product = row?.published ? row.live : row?.draft
  const name = product?.[`name_${lang.value}`] || product?.name_zh || ''
  const model = (lang.value === 'en' ? product?.model_en : lang.value === 'ru' ? product?.model_ru : '') || product?.model
  return { code, name, model: model || name || code, cover: product?.cover }
}))
const models = computed(() => related.value.map(item => item.model))
const firstVideo = computed(() => {
  const ids = [...slides.value, ...(props.d.blocks || []).flatMap(b => (b.media || []).map(asset))]
  for (const id of ids) {
    const match = props.media.find(m => m.id === id && m.video)
    if (match) return match
  }
  return undefined
})
const stage = ref<HTMLElement>()
const width = ref(0)
watch(stage,(node,_,cleanup)=>{
  if(!node)return
  let frame = 0
  const observer = new ResizeObserver(([entry]) => {
    cancelAnimationFrame(frame)
    frame = requestAnimationFrame(() => { width.value = entry?.contentRect.width || 0 })
  })
  observer.observe(node)
  cleanup(() => {
    cancelAnimationFrame(frame)
    observer.disconnect()
  })
})
const viewport=computed(()=>phone.value?390:card.value?(tile.value?.size==='wide'?920:450):1440)
const facts = computed(() => [
  { label:{zh:'产品分类',en:'Equipment',ru:'Категория'}, value:props.d.categories?.map(k=>categoryName(k,lang.value)).join(' · ') },
  { label:{zh:'应用行业',en:'Industry',ru:'Отрасль'}, value:industryNames.value },
  { label:{zh:'国家地区',en:'Country',ru:'Страна'}, value:region.value },
  { label:{zh:'交付时间',en:'Delivery date',ru:'Дата поставки'}, value:props.d.date },
  { label:{zh:'数量',en:'Quantity',ru:'Количество'}, value:props.d.quantity },
].filter(item=>item.value))
function setLang(value: unknown) { lang.value = value === 'en' || value === 'ru' ? value : 'zh' }
function setDevice(value: unknown) { device.value = value === 'phone' ? 'phone' : 'desktop' }
function setLayout(value: unknown) { layout.value = value === 'card' ? 'card' : 'detail' }
function caption(id: string) {
  return tr.value?.blocks?.[id]?.caption || zh.value?.blocks?.[id]?.caption || ''
}
function doc(id: string) {
  return tr.value?.blocks?.[id]?.doc || zh.value?.blocks?.[id]?.doc
}
function hasMedia(id?: string) { return !!id }
</script>
<template>
  <Teleport to="body" :disabled="!full">
  <section class="preview overflow-hidden rounded-card border border-line bg-panel" :class="{ full }" tabindex="-1" aria-label="官网预览" @keydown.esc="full = false">
    <div class="flex flex-wrap items-center gap-2 border-b border-line bg-panel p-3">
      <strong class="mr-auto text-sm font-medium text-ink">官网预览</strong>
      <UiSelect :model-value="lang" size="small" class="w-24" aria-label="预览语言" :options="languageOptions" @update:model-value="setLang" />
      <UiSelect :model-value="device" size="small" class="w-24" aria-label="预览设备" :options="deviceOptions" @update:model-value="setDevice" />
      <UiSelect :model-value="layout" size="small" class="w-24" aria-label="展示内容" :options="layoutOptions" @update:model-value="setLayout" />
      <UiButton size="small" @click="full = !full">{{ full ? '退出全屏' : '全屏预览' }}</UiButton>
    </div>
    <div ref="stage" class="stage flex-1" :class="{ 'stage-full': full }">
      <div class="preview-page" :class="{ phone, card }" :style="{width:viewport+'px',zoom:Math.min(1,width/viewport)||1}">
        <div v-if="lang !== 'zh'" class="translation-tip text-xs">缺失译文显示中文，未指定专属素材时使用通用版本</div>
        <ShowCardPreview v-if="card" :d="d" :lang="lang" :solution="kind==='solution'" :phone="phone"
          :title="title" :cover="heroImage" :region="region" :type="typeLabel" :industries="industryNames"
          :models="models" :video="firstVideo" />
        <div v-else-if="kind === 'solution'" class="hero solution">
          <img v-if="tile" :src="tile.cover" alt="" class="hero-media" />
          <ShowFile v-else-if="hasMedia(heroImage)" :id="heroImage" class="hero-media" />
          <div v-else class="empty-media">暂无封面图片</div>
          <div class="hero-copy">
            <span class="eyebrow">SOLUTIONS</span>
            <h2>{{ title }}</h2>
            <p v-if="summary" class="hero-summary">{{ summary }}</p>
            <span class="cta-btn">{{ contactLabel }}</span>
          </div>
        </div>
        <div v-else class="case-hero grid gap-5">
          <h2 class="case-title text-2xl font-bold text-center">{{title}}</h2>
          <div class="grid content-start gap-3">
            <ShowFile v-if="hasMedia(current)" :id="current" :play="video(current)" class="case-media rounded-ctl" />
            <div v-else class="empty-media case-media rounded-ctl">暂无项目图片</div>
            <div v-if="slides.filter(id => !!id).length > 1" class="flex flex-wrap gap-2">
              <button v-for="(id, i) in slides" :key="i" type="button" class="overflow-hidden rounded-ctl border-2 bg-transparent p-0 transition-colors" :class="i === slide ? 'border-show-brand' : 'border-show-line'" :aria-label="'切换素材 ' + (i + 1)" :aria-pressed="i === slide" @click="slide = i">
                <ShowFile v-if="hasMedia(id)" :id="id" class="h-14 w-20 object-cover" />
              </button>
            </div>
          </div>
          <div class="project-info grid content-start gap-3">
            <h3 class="text-xl font-bold">{{ projectLabel }}</h3>
            <small class="type-label">{{ typeLabel }}</small>
            <p v-if="summary" class="text-sm leading-7 text-show-muted">{{ summary }}</p>
            <dl v-if="facts.length" class="grid gap-3">
              <div v-for="item in facts" :key="item.label.zh" class="flex justify-between gap-3">
                <dt>{{item.label[lang]}}</dt><dd class="font-bold">{{item.value}}</dd>
              </div>
            </dl>
            <span class="cta-btn">{{ contactLabel }}</span>
          </div>
        </div>
        <template v-if="!card">
          <section v-for="(b, i) in d.blocks" :key="b.id" class="block-section" :class="[b.type, b.type === 'imageText' ? 'image-text' : '', b.layout]">
            <div v-if="b.media?.length" class="block-media grid gap-3" :class="b.type === 'gallery' ? 'sm:grid-cols-2' : ''">
              <ShowFile v-for="id in b.media" :key="id" :id="asset(id)" :play="video(asset(id))" class="rounded-ctl" />
            </div>
            <div class="grid content-start gap-2">
              <h3 v-if="caption(b.id)" class="text-base font-semibold text-show-ink">{{ caption(b.id) }}</h3>
              <RichDescription v-if="doc(b.id)" :doc="doc(b.id)!" />
              <div v-else-if="!b.media?.length" class="rounded-ctl border border-dashed border-show-line px-3 py-5 text-center text-xs text-show-muted">第 {{ i + 1 }} 个区块等待补充正文</div>
            </div>
          </section>
          <section v-if="related.length" class="related">
            <h2>{{ {zh:'相关产品',en:'Related products',ru:'Связанная техника'}[lang] }}</h2>
            <div class="models">
              <article v-for="product in related" :key="product.code">
                <PortalProductCover v-if="product.cover" :cover="product.cover" full />
                <p v-if="product.name !== product.model">{{ product.name }}</p>
                <strong>{{ product.model }}</strong>
                <div v-if="!phone" class="actions">
                  <span>{{ {zh:'了解更多',en:'Learn More',ru:'Подробнее'}[lang] }}</span>
                  <span>{{ {zh:'联系我们',en:'Contact Us',ru:'Связаться с нами'}[lang] }}</span>
                </div>
              </article>
            </div>
          </section>
          <footer>
            <h2>{{ {zh:'需要设备选型建议？',en:'Need help choosing equipment?',ru:'Нужна помощь в выборе техники?'}[lang] }}</h2>
            <span class="cta-btn">{{ {zh:'联系我们',en:'Contact us',ru:'Связаться с нами'}[lang] }}</span>
          </footer>
        </template>
      </div>
    </div>
  </section>
  </Teleport>
</template>
<style scoped src="./showPreview.css"></style>
