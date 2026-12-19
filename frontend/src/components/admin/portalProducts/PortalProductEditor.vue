<template>
  <div class="grid gap-6">
    <nav class="flex flex-wrap items-center gap-2 text-sm" aria-label="编辑分区">
      <UiButton v-for="(label, i) in sections" :key="label" variant="ghost" size="small" @click="jump(i)">{{ label }}</UiButton>
    </nav>
    <section ref="basic" class="grid gap-3 sm:grid-cols-2">
      <UiFormField label="分类" required class="sm:col-span-2">
        <div class="grid gap-2 sm:grid-cols-2">
          <UiSelect
            v-for="level in categoryLevels"
            :key="level.parent"
            :model-value="level.value"
            :options="level.options"
            :aria-label="level.label"
            :placeholder="level.label"
            @update:model-value="selectCategory"
          />
        </div>
      </UiFormField>
      <UiFormField label="中文名" for-id="portal-product-name-zh">
        <UiInput id="portal-product-name-zh" v-model="draft.name_zh" :maxlength="160" placeholder="输入产品中文名称" />
      </UiFormField>
      <UiFormField label="中文型号" for-id="portal-product-model">
        <UiInput id="portal-product-model" v-model="draft.model" :maxlength="100" placeholder="输入产品型号" />
      </UiFormField>
      <UiFormField label="排序（数值小的排在前面）" for-id="portal-product-sort">
        <UiInput id="portal-product-sort" v-model="draft.sort_order" type="number" min="0" max="1000000" />
      </UiFormField>
      <details class="sm:col-span-2 rounded-ctl border border-line bg-canvas p-3">
        <summary class="cursor-pointer text-sm font-medium text-ink-2">英文和俄文名称、型号</summary>
        <div class="mt-3 grid gap-3 sm:grid-cols-2">
          <UiFormField label="英文名" for-id="portal-product-name-en">
            <UiInput id="portal-product-name-en" v-model="draft.name_en" :maxlength="160" />
          </UiFormField>
          <UiFormField label="俄文名" for-id="portal-product-name-ru">
            <UiInput id="portal-product-name-ru" v-model="draft.name_ru" :maxlength="160" />
          </UiFormField>
          <UiFormField label="英文型号" for-id="portal-product-model-en">
            <UiInput id="portal-product-model-en" v-model="draft.model_en" :maxlength="100" />
          </UiFormField>
          <UiFormField label="俄文型号" for-id="portal-product-model-ru">
            <UiInput id="portal-product-model-ru" v-model="draft.model_ru" :maxlength="100" />
          </UiFormField>
        </div>
      </details>
      <PortalDetailImages gallery v-model="gallery" v-model:busy="galleryBusy" :disabled="detailBusy" />
    </section>
    <section ref="intro" class="grid gap-3">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <h3 class="font-semibold text-ink">产品简介</h3>
        <UiSegmentTabs :model-value="lang" :options="languageOptions" @update:model-value="setLang" />
      </div>
      <template v-if="lang !== 'zh'">
        <div class="flex flex-wrap items-center gap-2">
          <UiTag :tone="translationTone" size="small">{{ translationLabel }}</UiTag>
          <UiButton
            size="small"
            :disabled="locked || !draft.description"
            :loading="translating"
            @click="emit('translate', keys[lang][0])"
          >重新翻译当前简介</UiButton>
        </div>
        <details v-if="draft.description" class="rounded-ctl border border-line bg-canvas p-3">
          <summary class="cursor-pointer text-sm font-medium text-ink-2">查看中文原文</summary>
          <p class="mt-2 whitespace-pre-line text-sm leading-relaxed text-ink">{{ draft.description }}</p>
        </details>
      </template>
      <RichEditor :key="lang" :draft="draft" :lang="lang" />
      <p class="text-xs leading-relaxed text-ink-3">保存后自动翻译缺失或需更新的机器译文，人工译文将保留。修改后请先保存再重新翻译。</p>
    </section>
    <section ref="details" class="grid gap-3">
      <PortalDetailImages v-model="draft.detail_images" v-model:busy="detailBusy" :disabled="galleryBusy" />
    </section>
  </div>
</template>
<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { Fields, Category, AdminProduct } from '@/api/portalProducts'
import UiButton from '@/components/ui/UiButton.vue'
import UiFormField from '@/components/ui/UiFormField.vue'
import UiInput from '@/components/ui/UiInput.vue'
import UiSegmentTabs from '@/components/ui/UiSegmentTabs.vue'
import UiSelect from '@/components/ui/UiSelect.vue'
import UiTag, { type UiTagTone } from '@/components/ui/UiTag.vue'
import PortalDetailImages from './PortalDetailImages.vue'
import RichEditor from './RichEditor.vue'
import { keys, languages, type Lang } from './rich'
import { indexPortalCategories } from '@/utils/portalProductCategories'

const props = defineProps<{ product?: AdminProduct; categories: Category[]; draft: Fields; locked: boolean; translating?: boolean }>()
const emit = defineEmits<{ translate: [field: string] }>()
const busy = defineModel<boolean>('busy')
const lang = ref<Lang>('zh')
const sections = ['基本信息', '产品简介', '详情图片']
const languageOptions = Object.entries(languages).map(([value, label]) => ({ value, label }))
const galleryBusy = ref(false)
const detailBusy = ref(false)
watch([galleryBusy, detailBusy], () => {
  busy.value = galleryBusy.value || detailBusy.value
})
const basic = ref<HTMLElement>()
const intro = ref<HTMLElement>()
const details = ref<HTMLElement>()
function jump(i: number) {
  ;[basic, intro, details][i]?.value?.scrollIntoView({ block: 'start', behavior: 'smooth' })
}
function setLang(value: string) {
  lang.value = value as Lang
}
const translationLabel = computed(() => {
  const key = keys[lang.value][0]
  if (!props.draft[key]) return '未翻译'
  return props.product?.generated?.[key] ? '机器翻译' : '人工维护或历史译文'
})
const translationTone = computed<UiTagTone>(() => {
  if (!props.draft[keys[lang.value][0]]) return 'warning'
  return props.product?.generated?.[keys[lang.value][0]] ? 'info' : 'neutral'
})
const gallery = computed({
  get: () =>
    ({
      common: [props.draft.cover, props.draft.image2, props.draft.image3].filter((id): id is string => !!id),
    }) as Record<string, string[]>,
  set: (v: Record<string, string[]> | undefined) => {
    const [first = '', second, third] = v?.common || []
    props.draft.cover = first
    props.draft.image2 = second
    props.draft.image3 = third
  },
})
const categoryKey = ref(props.draft.category)
const categoryIndex = computed(() => indexPortalCategories(props.categories))
const categoryLevels = computed(() => {
  const index = categoryIndex.value
  const path = index.pathOf(categoryKey.value)
  return ['', ...path.map((category) => category.key)].flatMap((parent, level) => {
    const options = (index.children.get(parent) ?? []).map((category) => ({ value: category.key, label: category.name }))
    if (!options.length) return []
    const selected = path[level]?.key ?? (level > 1 ? parent : '')
    if (level > 1) options.unshift({ value: parent, label: '归入上一级' })
    return [
      {
        parent,
        value: selected,
        label: level === 0 ? '请选择大分类' : `请选择第 ${level} 级细分类`,
        options,
      },
    ]
  })
})
function selectCategory(value: unknown) {
  const key = String(value ?? '')
  categoryKey.value = key
  const selection = categoryIndex.value.byKey.get(key)
  props.draft.category = selection?.parent ? selection.key : ''
}
</script>
