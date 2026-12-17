<script setup lang="ts">
import { computed, ref } from 'vue'
import type { Category, Fields } from '@/api/generated/portalproduct'
import { buildProductDiff, type DetailImageItem, type ProductImageFieldDiff, type ProductTextFieldDiff, type RichDiffRow, type RichDiffSide } from './diff'
import PortalProductCover from './PortalProductCover.vue'
import UiCheckbox from '@/components/ui/UiCheckbox.vue'
import UiDialog from '@/components/ui/UiDialog.vue'
import UiEmptyState from '@/components/ui/UiEmptyState.vue'
import UiTag, { type UiTagTone } from '@/components/ui/UiTag.vue'

const props = withDefaults(defineProps<{ before: Fields; after: Fields; categories?: Category[]; published?: boolean }>(), {
  categories: () => [],
  published: true,
})
const showChanged = ref(true)
const zoom = ref('')
const showZoom = computed({
  get: () => !!zoom.value,
  set: (visible: boolean) => { if (!visible) zoom.value = '' },
})
const model = computed(() => buildProductDiff(props.before, props.after, props.categories))
const visibleFields = computed(() => model.value.fields.filter((field) => !showChanged.value || field.changed))
const textFields = computed(() => visibleFields.value.filter((field): field is ProductTextFieldDiff => field.kind !== 'image'))
const imageFields = computed(() => visibleFields.value.filter((field): field is ProductImageFieldDiff => field.kind === 'image'))
const visibleGroups = computed(() => model.value.groups.filter((group) => !showChanged.value || group.changed))
const noChanges = computed(() => showChanged.value && model.value.changedCount === 0)

function runClass(kind: RichDiffSide['runs'][number]['kind']) {
  if (kind === 'add') return 'rounded-sm bg-ok-soft px-0.5 text-ok-strong underline decoration-2 underline-offset-2'
  if (kind === 'remove') return 'rounded-sm bg-bad-soft px-0.5 text-bad-strong line-through decoration-2'
  return ''
}
function blockClass(side: RichDiffSide) {
  if (side.kind === 'h3') return 'text-xl font-bold leading-snug text-ink'
  if (side.kind === 'ul' || side.kind === 'ol') return 'flex items-start gap-1.5 leading-relaxed text-ink'
  return 'leading-relaxed text-ink'
}
function cellClass(row: RichDiffRow, side: RichDiffSide | null, column: number) {
  if (!row.changed) return 'bg-canvas'
  if (!side) return 'bg-canvas text-ink-3'
  return column === 0 ? 'bg-bad-soft/35' : 'bg-ok-soft/45'
}
const imageTags: Record<ProductImageFieldDiff['status'], { label: string; tone: UiTagTone }> = {
  same: { label: '未修改', tone: 'neutral' },
  added: { label: '新增图片', tone: 'success' },
  removed: { label: '删除图片', tone: 'danger' },
  replaced: { label: '替换图片', tone: 'warning' },
}
const detailTags: Record<DetailImageItem['status'], { label: string; tone: UiTagTone }> = {
  same: { label: '', tone: 'neutral' },
  added: { label: '新增', tone: 'success' },
  removed: { label: '移除', tone: 'danger' },
  moved: { label: '顺序调整', tone: 'warning' },
}
</script>
<template>
  <div class="grid gap-2">
    <div class="flex flex-wrap items-center justify-between gap-3 pb-1">
      <div class="flex flex-wrap items-center gap-3">
        <UiCheckbox v-model="showChanged" label="只看有变化" />
        <span class="text-sm text-ink-3">共 {{ model.changedCount }} 项差异</span>
      </div>
      <span v-if="!published" class="text-xs text-ink-3">该产品尚未发布，左侧暂无官网版本</span>
    </div>
    <div class="sticky top-[var(--topbar-height)] z-[1] grid grid-cols-2 gap-3 border-y border-line bg-panel py-3 text-ink">
      <strong class="flex items-center gap-2 text-sm">当前官网版本<UiTag v-if="!published" tone="neutral" size="small">尚未发布</UiTag></strong>
      <strong class="text-sm">待发布草稿</strong>
    </div>
    <UiEmptyState v-if="noChanges" description="官网版本与待发布草稿一致，没有需要核对的修改。" size="sm" />
    <template v-else>
      <section v-for="field in textFields" :key="field.key" class="border-t border-line py-4 first-of-type:border-t-0">
        <div class="mb-2 flex flex-wrap items-center gap-2">
          <h4 class="text-sm font-semibold text-ink-2">{{ field.label }}</h4>
          <UiTag v-if="field.changed" tone="warning" size="small">已修改</UiTag>
        </div>
        <div v-for="(row, rowIndex) in field.rows" :key="rowIndex" class="grid grid-cols-2 gap-3">
          <template v-for="(side, column) in [row.old, row.new]" :key="column">
            <div class="min-w-0 rounded-ctl px-3 py-2 text-sm transition-colors" :class="cellClass(row, side, column)">
              <div v-if="side" :class="blockClass(side)">
                <span v-if="side.marker" class="inline-block w-5 shrink-0 text-right text-ink-3" aria-hidden="true">{{ side.marker }}</span>
                <div class="min-w-0 flex-1 whitespace-pre-wrap break-words">
                  <template v-for="(run, runIndex) in side.runs" :key="runIndex">
                    <strong v-if="run.bold" :class="runClass(run.kind)">{{ run.text }}</strong>
                    <span v-else :class="runClass(run.kind)">{{ run.text }}</span>
                  </template>
                  <span v-if="!side.runs.length" aria-hidden="true">&nbsp;</span>
                </div>
              </div>
              <span v-else aria-label="此版本没有这一行">—</span>
            </div>
          </template>
        </div>
      </section>

      <section v-for="field in imageFields" :key="field.key" class="border-t border-line py-4">
        <div class="mb-2 flex flex-wrap items-center gap-2">
          <h4 class="text-sm font-semibold text-ink-2">{{ field.label }}</h4>
          <UiTag v-if="field.changed" :tone="imageTags[field.status].tone" size="small">{{ imageTags[field.status].label }}</UiTag>
        </div>
        <div class="grid grid-cols-2 gap-3">
          <div v-for="(id, column) in [field.before, field.after]" :key="column" class="flex min-h-28 items-center justify-center rounded-ctl border border-line bg-canvas p-2" :class="{ 'border-dashed': !id }">
            <button v-if="id" type="button" class="block cursor-zoom-in rounded-ctl" aria-label="放大产品图片" @click="zoom = id">
              <PortalProductCover :cover="id" />
            </button>
            <span v-else class="text-xs text-ink-3">未设置</span>
          </div>
        </div>
      </section>

      <section v-for="group in visibleGroups" :key="group.key" class="border-t border-line py-4">
        <div class="mb-2 flex flex-wrap items-center gap-2">
          <h4 class="text-sm font-semibold text-ink-2">{{ group.label }}详情图</h4>
          <UiTag v-if="group.changed" tone="warning" size="small">已修改</UiTag>
        </div>
        <div class="grid grid-cols-2 gap-3">
          <template v-for="(items, column) in [group.before, group.after]" :key="column">
            <div class="min-w-0 rounded-ctl border border-line bg-canvas p-3">
              <p v-if="!items.length" class="text-xs text-ink-3">未设置详情图</p>
              <ul v-else class="grid gap-2">
                <li v-for="(item, itemIndex) in items" :key="item.id + '-' + itemIndex" class="flex min-w-0 flex-wrap items-center gap-2 rounded-ctl border border-line bg-panel p-2"
                  :class="{ 'border-bad-strong/40': item.status === 'removed', 'border-ok-strong/40': item.status === 'added', 'border-warn-strong/50': item.status === 'moved' }">
                  <span class="grid h-6 min-w-6 place-items-center rounded-pill bg-canvas px-2 text-xs text-ink-2">{{ itemIndex + 1 }}</span>
                  <button type="button" class="cursor-zoom-in rounded-ctl" :aria-label="'放大第 ' + (itemIndex + 1) + ' 张详情图'" @click="zoom = item.id">
                    <PortalProductCover :cover="item.id" />
                  </button>
                  <UiTag v-if="item.status !== 'same'" :tone="detailTags[item.status].tone" size="small">{{ detailTags[item.status].label }}</UiTag>
                </li>
              </ul>
            </div>
          </template>
        </div>
      </section>
    </template>
    <UiDialog v-model="showZoom" title="图片预览" width="820px" @confirm="zoom = ''">
      <PortalProductCover v-if="zoom" :cover="zoom" full />
    </UiDialog>
  </div>
</template>
