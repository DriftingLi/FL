<script setup lang="ts">
import { computed, ref, watch, onBeforeUnmount } from 'vue'
import type { Fields } from '@/api/portalProducts'
import { keys, languages, type Lang } from './rich'
import RichDescription from './RichDescription.vue'
import PortalProductCover from './PortalProductCover.vue'
import UiButton from '@/components/ui/UiButton.vue'
import UiDialog from '@/components/ui/UiDialog.vue'
import UiSelect from '@/components/ui/UiSelect.vue'

const props = defineProps<{ draft: Fields }>()
const lang = ref<Lang>('zh')
const layout = ref<'detail' | 'card'>('detail')
const device = ref<'desktop' | 'mobile'>('desktop')
const card = computed(() => layout.value === 'card')
const mobile = computed(() => device.value === 'mobile')
const full = ref(false)
const zoom = ref('')
const active = ref(0)
const view = ref<HTMLElement>()
const width = ref(0)
const layoutOptions = [
  { value: 'detail', label: '详情页' },
  { value: 'card', label: '产品卡片' },
]
const deviceOptions = [
  { value: 'desktop', label: '电脑端' },
  { value: 'mobile', label: '手机端' },
]
const languageOptions = Object.entries(languages).map(([value, label]) => ({ value, label }))
function setLayout(value: unknown) { layout.value = value === 'card' ? 'card' : 'detail' }
function setDevice(value: unknown) { device.value = value === 'mobile' ? 'mobile' : 'desktop' }
function setLang(value: unknown) { lang.value = value === 'en' || value === 'ru' ? value : 'zh' }
let frame = 0
const observer = new ResizeObserver((entries) => {
  cancelAnimationFrame(frame)
  frame = requestAnimationFrame(() => { width.value = entries[0]?.contentRect.width || 0 })
})
watch(view, (el) => {
  if (el) observer.observe(el)
})
onBeforeUnmount(() => {
  cancelAnimationFrame(frame)
  observer.disconnect()
})
const viewport = computed(() => (card.value ? (mobile.value ? 170 : 336) : mobile.value ? 390 : 1440))
const field = computed(() => keys[lang.value])
const photos = computed(() =>
  [props.draft.cover, props.draft.image2, props.draft.image3].filter((p): p is string => !!p),
)
const name = computed(() => props.draft[field.value[2]] || props.draft.name_zh)
const model = computed(() => props.draft[field.value[3]] || props.draft.model)
const rich = computed(
  () => props.draft[field.value[1]] || (!props.draft[field.value[0]] ? props.draft.description_rich : undefined),
)
const details = computed(() =>
  props.draft.detail_images?.[lang.value]?.length
    ? props.draft.detail_images[lang.value]
    : props.draft.detail_images?.common,
)
const contact = { zh: '联系我们', en: 'Contact Us', ru: 'Связаться с нами' }
const more = { zh: '了解更多', en: 'Learn More', ru: 'Подробнее' }
const show = computed({
  get: () => !!zoom.value,
  set: () => {
    zoom.value = ''
  },
})
watch(
  () => props.draft.cover,
  () => {
    active.value = 0
  },
)
</script>
<template>
  <section class="preview" :class="{ expanded: full }" @keydown.esc="full = false">
    <div class="preview-toolbar">
      <strong class="mr-auto text-sm text-ink">预览</strong>
      <UiSelect :model-value="layout" size="small" class="w-24" aria-label="展示内容" :options="layoutOptions" @update:model-value="setLayout" />
      <UiSelect :model-value="device" size="small" class="w-20" aria-label="预览设备" :options="deviceOptions" @update:model-value="setDevice" />
      <UiSelect :model-value="lang" size="small" class="w-20" aria-label="预览语言" :options="languageOptions" @update:model-value="setLang" />
      <UiButton size="small" :icon="full ? 'zoom-out' : 'maximize'" @click="full = !full">{{ full ? '退出全屏' : '全屏预览' }}</UiButton>
    </div>
    <p v-if="lang !== 'zh' && (!draft[field[2]] || (draft.description && !draft[field[0]]))" class="border-b border-line bg-warn-soft px-3 py-2 text-sm text-warn-strong">
      部分译文缺失，已显示中文原文
    </p>
    <div ref="view" class="preview-scroll">
      <div
        class="canvas"
        :class="{ mobile, card }"
        :style="{ width: viewport + 'px', zoom: Math.min(1, width / viewport) || 1 }"
      >
        <div class="hero">
          <div class="gallery">
            <div v-if="photos.length > 1 && !card" class="thumbs">
              <button
                v-for="(id, i) in photos"
                :key="id"
                type="button"
                :aria-label="'查看第 ' + (i + 1) + ' 张图片'"
                :aria-pressed="active === i"
                @click="active = i"
              >
                <PortalProductCover :cover="id" full />
              </button>
            </div>
            <button
              v-if="photos.length"
              type="button"
              aria-label="放大主图"
              class="main"
              @click="zoom = photos[card ? 0 : active] || draft.cover"
            >
              <PortalProductCover :cover="photos[card ? 0 : active] || draft.cover" full />
            </button>
            <span v-else class="portal-empty">请添加产品图片</span>
          </div>
          <div class="summary">
            <div class="heading">
              <h1>{{ model || name }}</h1>
              <strong v-if="model">{{ name }}</strong>
            </div>
            <template v-if="!card">
              <RichDescription v-if="rich" :doc="rich" />
              <p v-else class="whitespace-pre-line">{{ draft[field[0]] || draft.description }}</p>
            </template>
            <div v-if="!card || !mobile" class="flex gap-2">
              <span v-if="card">{{ more[lang] }}</span><span>{{ contact[lang] }}</span>
            </div>
          </div>
        </div>
        <template v-if="!card">
          <h2 v-if="details?.length" class="details-title">{{ {zh:'产品详情',en:'Product details',ru:'Подробности'}[lang] }}</h2>
          <button v-for="id in details" :key="id" type="button" aria-label="放大详情图" class="block w-full" @click="zoom = id">
            <PortalProductCover :cover="id" full />
          </button>
        </template>
      </div>
    </div>
    <UiDialog v-model="show" title="图片预览" width="850px" append-to-body @confirm="zoom = ''">
      <PortalProductCover v-if="zoom" :cover="zoom" full />
    </UiDialog>
  </section>
</template>
<style scoped>
.preview {
  min-width: 0;
  display: flex;
  flex-direction: column;
  max-height: 78vh;
  overflow: hidden;
  border: 1px solid var(--color-border-light);
  border-radius: var(--radius-lg);
  background: var(--color-bg-card);
}
.expanded {
  position: fixed;
  inset: 0;
  z-index: 1900;
  max-height: 100vh;
  border: none;
  border-radius: 0;
  background: var(--color-bg-card);
}
.preview-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  padding: 12px;
  border-bottom: 1px solid var(--color-border-light);
  background: var(--color-bg-card);
}
.preview-scroll {
  min-height: 0;
  flex: 1 1 auto;
  overflow: auto;
  padding: 12px;
  background: var(--color-bg-page);
}
.canvas {
  /* 官网预览保持官网浅色配色，独立于后台主题。 */
  --portal-ink: #243339;
  --portal-border: #eeeeee;
  --portal-panel: #f5f6f6;
  --portal-white: #ffffff;
  --portal-brand: #007a49;
  --portal-brand-strong: #005f39;
  --color-text-primary: var(--portal-ink);
  margin: auto;
  background: var(--portal-white);
  color: var(--portal-ink);
  overflow-wrap: anywhere;
}
.hero {
  display: grid;
  grid-template-columns: minmax(0,55fr) minmax(0,45fr);
}
.canvas:not(.card) .hero { border-bottom: 6px solid var(--portal-brand); }
.canvas:not(.mobile,.card) .gallery { padding: 78px 16px 54px 58px; }
.canvas:not(.mobile,.card) .hero { min-height: 585px; }
.heading { display:flex; flex-wrap:wrap; align-items:baseline; gap:8px 3cqi; }
.heading > * { min-width:0; max-width:100%; }
.details-title {
  margin: 52px auto 24px;
  text-align:center;
  font-size: var(--fs-legacy-1, 34px);
  font-weight:700;
}
.gallery {
  display: flex;
  align-items: center;
  gap: 12px;
  justify-content: center;
}
.portal-empty {
  padding: 48px 16px;
  color: var(--portal-ink);
  opacity: 0.65;
}
.thumbs {
  width: 17%;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.thumbs button {
  border: 2px solid var(--portal-border);
  background: transparent;
  cursor: pointer;
}
.thumbs button[aria-pressed='true'] {
  border-color: var(--portal-brand);
}
.main {
  min-width: 0;
  flex: 1;
  background: transparent;
  cursor: zoom-in;
}
.gallery :deep(img) {
  aspect-ratio: 4/3;
  object-fit: contain;
}
.summary {
  background: var(--portal-panel);
  container-type: inline-size;
  padding: 86px 36px 72px;
  display: grid;
  grid-template-columns:minmax(0,1fr);
  align-content: start;
  gap: 32px;
  font-size: var(--fs-legacy-2, 17px);
  line-height: 1.8;
}
.canvas:not(.card) .summary {
  display: flex;
  flex-direction: column;
}
.canvas:not(.card) .summary > :last-child { margin-top: auto; }
.summary h1 {
  font-weight: 800;
  --text-portal-model: clamp(40px, 10cqi, 68px);
  letter-spacing: -.035em;
  font-size: var(--text-portal-model);
  line-height: 1.1;
}
.heading strong {
  color: var(--portal-brand-strong);
  --fs-legacy-3: clamp(19px,4cqi,27px); font-size: var(--fs-legacy-3);
  line-height:1.4;
  text-wrap:balance;
}
.summary :deep(.rich-description) {font-size:inherit}
.summary :deep(.rich-description h3) {font-size: var(--fs-legacy-4, 1.2em)}
.summary span {
  border: 1px solid var(--portal-brand);
  padding: 8px 12px;
  color: var(--portal-brand-strong);
  border-radius: var(--radius-md);
}
.summary span:last-child {
  background: var(--portal-brand);
  color: var(--portal-white);
}
.mobile .hero,
.card .hero {
  display: block;
}
.mobile .gallery {
  flex-direction: column-reverse;
}
.mobile .thumbs {
  width: 80%;
  flex-direction: row;
}
.mobile .summary {
  padding: 24px;
  gap: 16px;
  font-size: var(--fs-legacy-5, 16px);
}
.mobile .gallery {padding: 24px 16px;}
.mobile .main {width:100%;flex:auto}
.mobile .thumbs {justify-content:center}
.mobile .thumbs button {width:28%}
.mobile .details-title {font-size: var(--fs-legacy-6, 24px)}
.card .heading {flex-direction:column-reverse;gap:6px}
.card .gallery :deep(img) {aspect-ratio:336/210}
.card .gallery {padding:12px}
.card .heading strong {font-size: var(--fs-legacy-7, 16px)}
.card:not(.mobile) h1 {font-size: var(--fs-legacy-8, 22px)}
.card.mobile h1,.card.mobile .heading strong {font-size: var(--fs-legacy-9, 14px)}
.mobile h1 {
  --text-portal-model: 36px;
}
.card .summary {
  padding: 12px;
  background: var(--portal-white);
  gap: 8px;
}
.card h1,
.card strong {
  font-size: var(--text-lg);
}
.card span {
  flex: 1;
  text-align: center;
  font-size: var(--text-sm);
}
</style>
