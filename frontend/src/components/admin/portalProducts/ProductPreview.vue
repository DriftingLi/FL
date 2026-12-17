<script setup lang="ts">
import { computed, ref, watch, onBeforeUnmount } from 'vue'
import type { Fields } from '@/api/portalProducts'
import { keys, languages, type Lang } from './rich'
import RichDescription from './RichDescription.vue'
import PortalProductCover from './PortalProductCover.vue'
import UiDialog from '@/components/ui/UiDialog.vue'
const props = defineProps<{ draft: Fields }>()
const lang = ref<Lang>('zh')
const mobile = ref(false)
const card = ref(false)
const full = ref(false)
const zoom = ref('')
const active = ref(0)
const view = ref<HTMLElement>()
const width = ref(0)
const observer = new ResizeObserver((entries) => {
  width.value = entries[0]?.contentRect.width || 0
})
watch(view, (el) => {
  if (el) observer.observe(el)
})
onBeforeUnmount(() => observer.disconnect())
const viewport = computed(() => (mobile.value ? 390 : card.value ? 336 : 1200))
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
    <div class="flex flex-wrap items-center gap-2 p-3 text-sm">
      <strong>实时预览</strong>
      <select v-model="card" aria-label="展示内容">
        <option :value="false">详情页</option>
        <option :value="true">产品卡片</option>
      </select>
      <select v-model="mobile" aria-label="预览设备">
        <option :value="false">电脑端</option>
        <option :value="true">手机端</option>
      </select>
      <select v-model="lang" aria-label="预览语言">
        <option v-for="(label, k) in languages" :key="k" :value="k">{{ label }}</option>
      </select>
      <button @click="full = !full">{{ full ? '退出全屏' : '全屏预览' }}</button>
    </div>
    <p v-if="lang !== 'zh' && (!draft[field[2]] || (draft.description && !draft[field[0]]))" class="p-2 text-sm">
      部分译文缺失，已显示中文原文
    </p>
    <div ref="view" class="overflow-auto">
      <div
        class="canvas"
        :class="{ mobile, card }"
        :style="{ width: viewport + 'px', zoom: Math.min(1, width / viewport) || 1 }"
      >
        <div class="hero">
          <div class="gallery">
            <div v-if="photos.length > 1 && !card" class="thumbs">
              <button
                :aria-label="'查看第 ' + (i + 1) + ' 张图片'"
                v-for="(id, i) in photos"
                :key="id"
                :aria-pressed="active === i"
                @click="active = i"
              >
                <PortalProductCover :cover="id" full />
              </button>
            </div>
            <button
              aria-label="放大主图"
              v-if="photos.length"
              class="main"
              @click="zoom = photos[card ? 0 : active] || draft.cover"
            >
              <PortalProductCover :cover="photos[card ? 0 : active] || draft.cover" full />
            </button>
            <span v-else>请添加产品图片</span>
          </div>
          <div class="summary">
            <h1>{{ model || name }}</h1>
            <strong v-if="model">{{ name }}</strong>
            <template v-if="!card">
              <RichDescription v-if="rich" :doc="rich" />
              <p v-else class="whitespace-pre-line">{{ draft[field[0]] || draft.description }}</p>
            </template>
            <div v-if="!card || !mobile" class="flex gap-2">
              <span v-if="card">{{ more[lang] }}</span
              ><span>{{ contact[lang] }}</span>
            </div>
          </div>
        </div>
        <template v-if="!card">
          <button aria-label="放大详情图" v-for="id in details" :key="id" class="block w-full" @click="zoom = id">
            <PortalProductCover :cover="id" full />
          </button>
        </template>
      </div>
    </div>
    <UiDialog v-model="show" title="图片预览" width="850px" append-to-body @confirm="zoom = ''"
      ><PortalProductCover v-if="zoom" :cover="zoom" full
    /></UiDialog>
  </section>
</template>
<style scoped>
.preview {
  min-width: 0;
  background: var(--color-bg-card);
  display: flex;
  flex-direction: column;
  max-height: 78vh;
}
.expanded {
  position: fixed;
  inset: 0;
  z-index: 1900;
  max-height: 100vh;
  background: white;
}
select,
.preview > div > button {
  padding: 6px;
  border: 1px solid var(--color-border-seam);
  border-radius: var(--radius-md);
}
.canvas {
  /* 官网预览保持官网浅色配色，独立于后台主题。 */
  --portal-ink: #243339;
  --portal-border: #eee;
  --portal-panel: #f5f5f5;
  --color-primary-600: #007a49;
  --color-primary-700: #005f39;
  margin: auto;
  background: white;
  color: var(--portal-ink);
  overflow-wrap: anywhere;
}
.hero {
  display: grid;
  grid-template-columns: 58% 42%;
}
.gallery {
  display: flex;
  align-items: center;
  gap: 12px;
  justify-content: center;
}
.thumbs {
  width: 17%;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.thumbs button {
  border: 2px solid var(--portal-border);
}
.thumbs button[aria-pressed='true'] {
  border-color: var(--color-primary-600);
}
.main {
  min-width: 0;
  flex: 1;
}
.gallery :deep(img) {
  aspect-ratio: 4/3;
  object-fit: contain;
}
.summary {
  background: var(--portal-panel);
  padding: 48px;
  display: grid;
  align-content: center;
  gap: 20px;
  font-size: var(--text-base);
  line-height: 1.8;
}
.summary h1 {
  font-weight: 800;
  --text-portal-model: 54px;
  font-size: var(--text-portal-model);
  line-height: 1.1;
}
.summary strong {
  color: var(--color-primary-700);
  font-size: var(--text-2xl);
}
.summary span {
  border: 1px solid var(--color-primary-600);
  padding: 8px 12px;
  color: var(--color-primary-700);
  border-radius: var(--radius-md);
}
.summary span:last-child {
  background: var(--color-primary-600);
  color: white;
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
}
.mobile h1 {
  --text-portal-model: 36px;
}
.card .summary {
  padding: 12px;
  background: white;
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
