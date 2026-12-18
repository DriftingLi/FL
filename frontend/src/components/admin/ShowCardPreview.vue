<script setup lang="ts">
import { computed } from 'vue'
import type { Asset, Content } from '@/api/generated/portalshowcase'
import type { Lang } from './portalProducts/rich'
import { previewTile, categoryName } from './previewCatalogData'
import ShowFile from './ShowFile.vue'
import UiIcon from '@/components/ui/UiIcon.vue'

const p = defineProps<{
  d: Content; lang: Lang; solution: boolean; phone: boolean; cover: string; title: string
  region: string; industries: string; models: string[]; type: string; video?: Asset
}>()
const tile = computed(() => p.solution ? previewTile(p.d.industries?.[0]) : undefined)
const duration = computed(() => {
  const n = Math.floor(p.video?.duration || 0)
  return Math.floor(n / 60) + ':' + String(n % 60).padStart(2, '0')
})
</script>
<template>
  <article v-if="solution" class="tile" :class="[tile && tile.tone !== 'scene' ? tile.tone : 'scene-photo', !phone && tile?.size]">
    <img v-if="tile?.tone === 'scene'" :src="tile.cover" :style="{objectPosition:tile.position}" alt="" />
    <ShowFile v-else-if="!tile && cover" :id="cover" />
    <h2>{{ tile?.names[lang] || title }}</h2>
    <div class="tags">
      <span v-for="key in tile?.categories || d.categories" :key="key">{{ categoryName(key,lang) }}</span>
    </div>
  </article>
  <article v-else class="case-card">
    <div class="photo">
      <ShowFile v-if="cover" :id="cover" />
      <span v-if="type" class="badge">{{ type }}</span>
      <template v-if="video">
        <UiIcon name="play" />
        <time>{{ duration }}</time>
      </template>
    </div>
    <div class="copy">
      <h2>{{ title }}</h2>
      <p v-if="region || industries">{{ [region,industries].filter(Boolean).join(' · ') }}</p>
      <p v-if="d.categories?.length">{{ d.categories.map(k=>categoryName(k,lang)).join(' | ') }}</p>
      <strong v-if="models.length">{{ models.slice(0,2).join(' | ') }} {{ models.length>2 ? '+'+(models.length-2) : '' }}</strong>
    </div>
  </article>
</template>
<style scoped>
.tile,.photo { position:relative; isolation:isolate; overflow:hidden; background:var(--case-surface, #303e44); color:white }
.tile { min-height:230px; padding:28px }

.tile.scene-photo { min-height:310px }
.tile.scene-photo.tall {min-height:480px}
.tile.green { background:var(--case-brand, #007a49) }
.tile.light { background:var(--case-light-bg, #e7eae9); color:var(--case-light-ink, #293b40) }
.tile.scene-photo:after { content:''; position:absolute; inset:0; z-index:-1; background:linear-gradient(var(--case-shade-1, #10232eef),var(--case-shade-2, #10232e9c) 40%,var(--case-shade-3, #10232e14) 85%) }
.tile > img,.tile > span,.photo > img { position:absolute; inset:0; width:100%; height:100%; object-fit:cover; z-index:-2 }
.tile h2 { --fs-legacy-10: clamp(26px,7.5cqi,34px); font-size: var(--fs-legacy-10); color:inherit; font-weight:750; line-height:1.35 }
.tile h2:after { content:''; display:block; width:38px; margin:10px 0 18px; border-bottom:2px solid }
.tags { display:flex; flex-wrap:wrap; gap:8px }
.tags span { border:1px solid; padding:6px 12px; font-size: var(--fs-legacy-11, 15px); line-height:1.5 }
.case-card { border:1px solid #dfe7e3; border-radius:var(--radius-md); overflow:hidden }
.photo { aspect-ratio:16/9 }
.badge,time { position:absolute; padding:6px 12px; background:var(--case-brand-strong, #005f39) }
time { bottom:12px; right:12px; background:var(--case-overlay, #071812b8) }
:deep(svg) { position:absolute; inset:0; margin:auto; width:54px; padding:12px; border:1px solid; border-radius:50%; background:var(--case-overlay-soft, #07181277) }
.copy { padding:22px; display:grid; gap:12px; font-size: var(--fs-legacy-12, 15px)}
.copy h2 { font-size: var(--fs-legacy-13, 23px); line-height:1.36; font-weight:700; color:inherit; display:-webkit-box; -webkit-box-orient:vertical; -webkit-line-clamp:2; overflow:hidden }
.copy strong { padding-top:16px; border-top:1px solid var(--case-line, #e2e6e4); color:var(--case-brand-strong, #005f39) }
</style>
