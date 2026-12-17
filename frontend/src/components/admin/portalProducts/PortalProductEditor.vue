<template>
  <div class="grid gap-5">
    <nav class="flex flex-wrap gap-4 text-sm">
      <button v-for="(label, i) in ['基本信息', '产品简介', '详情图片']" :key="label" @click="jump(i)">
        {{ label }}
      </button>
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
            @update:model-value="selectCategory(String($event ?? ''))"
          />
        </div>
      </UiFormField>
      <UiFormField label="中文名" for-id="portal-product-name-zh">
        <UiInput id="portal-product-name-zh" v-model="draft.name_zh" :maxlength="160" />
      </UiFormField>
      <UiFormField label="中文型号" for-id="portal-product-model">
        <UiInput id="portal-product-model" v-model="draft.model" :maxlength="100" />
      </UiFormField>

      <UiFormField label="排序（数值小的排在前面）"
        ><UiInput v-model="draft.sort_order" type="number" min="0" max="1000000"
      /></UiFormField>
      <details class="sm:col-span-2">
        <summary>英文和俄文名称、型号</summary>
        <div class="grid gap-3 sm:grid-cols-2">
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
      <h3 class="font-semibold">产品简介</h3>
      <div class="flex flex-wrap gap-2">
        <UiButton
          v-for="(label, k) in languages"
          :key="k"
          :variant="lang === k ? 'primary' : 'secondary'"
          @click="lang = k"
          >{{ label }}</UiButton
        >
      </div>
      <template v-if="lang !== 'zh'">
        <details>
          <summary>查看中文原文</summary>
          <p class="whitespace-pre-line">{{ draft.description }}</p>
        </details>
        <span>{{
          !draft[keys[lang][0]] ? '未翻译' : product?.generated?.[keys[lang][0]] ? '机器翻译' : '人工维护或历史译文'
        }}</span>
        <UiButton :disabled="locked || !draft.description" @click="emit('translate', keys[lang][0])"
          >重新翻译当前简介</UiButton
        >
      </template>
      <RichEditor :key="lang" :draft="draft" :lang="lang" />
      <p class="text-xs text-ink-3">
        保存后自动翻译缺失或需更新的机器译文，人工译文将保留。修改后请先保存再重新翻译。
      </p>
    </section>
    <section ref="details">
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
import UiSelect from '@/components/ui/UiSelect.vue'
import PortalDetailImages from './PortalDetailImages.vue'
import RichEditor from './RichEditor.vue'
import { keys, languages, type Lang } from './rich'
import { portalCategoryPath } from '@/utils/portalProductCategories'
const props = defineProps<{ product?: AdminProduct; categories: Category[]; draft: Fields; locked: boolean }>()
const emit = defineEmits<{ translate: [field: string] }>()
const busy = defineModel<boolean>('busy')
const draft = computed(() => props.draft)
const lang = ref<Lang>('zh')
const galleryBusy = ref(false),
  detailBusy = ref(false)
watch([galleryBusy, detailBusy], () => {
  busy.value = galleryBusy.value || detailBusy.value
})
const basic = ref<HTMLElement>(),
  intro = ref<HTMLElement>(),
  details = ref<HTMLElement>()
function jump(i: number) {
  ;[basic, intro, details][i]?.value?.scrollIntoView({ block: 'center' })
}
const gallery = computed({
  get: () =>
    ({
      common: [draft.value.cover, draft.value.image2, draft.value.image3].filter((id): id is string => !!id),
    }) as Record<string, string[]>,
  set: (v: Record<string, string[]> | undefined) => {
    const [first = '', second, third] = v?.common || []
    draft.value.cover = first
    draft.value.image2 = second
    draft.value.image3 = third
  },
})
const categoryKey = ref(draft.value.category)
const categoryLevels = computed(() => {
  const path = portalCategoryPath(props.categories, categoryKey.value)
  return ['', ...path.map((category) => category.key)].flatMap((parent, index) => {
    const options = props.categories
      .filter((category) => category.parent === parent)
      .sort((left, right) => left.order - right.order)
      .map((category) => ({ value: category.key, label: category.name }))
    if (!options.length) return []
    if (index > 1) options.unshift({ value: parent, label: '归入上一级' })
    return [
      {
        parent,
        value: path[index]?.key ?? (index > 1 ? parent : ''),
        label: index === 0 ? '请选择大分类' : `请选择第 ${index} 级细分类`,
        options,
      },
    ]
  })
})

function selectCategory(key: string) {
  categoryKey.value = key
  const selection = props.categories.find((category) => category.key === key)
  draft.value.category = selection?.parent ? selection.key : ''
}
</script>
