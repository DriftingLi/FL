<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { showApi, states } from '@/api/showcases'
import type { Asset } from '@/api/generated/portalshowcase'
import { useConfirm } from '@/composables/useConfirm'
import ShowFile from '@/components/admin/ShowFile.vue'
import UiAlert from '@/components/ui/UiAlert.vue'
import UiButton from '@/components/ui/UiButton.vue'
import UiCard from '@/components/ui/UiCard.vue'
import UiCheckbox from '@/components/ui/UiCheckbox.vue'
import UiEmptyState from '@/components/ui/UiEmptyState.vue'
import UiFormField from '@/components/ui/UiFormField.vue'
import UiInput from '@/components/ui/UiInput.vue'
import UiPageHeader from '@/components/ui/UiPageHeader.vue'
import UiSelect from '@/components/ui/UiSelect.vue'
import UiTag from '@/components/ui/UiTag.vue'

const { confirm, confirmDanger } = useConfirm()
const rows = ref<Asset[]>([])
const active = ref<Asset>()
const q = ref('')
const filter = ref('')
const error = ref('')
const notice = ref('')
const progress = ref('')
const retry = ref<File[]>([])
const loading = ref(true)
const busyMode = ref('')
const dragging = ref(false)
const fileInput = ref<HTMLInputElement>()
const authOptions = ['pending', 'public', 'internal', 'redact', 'revoked'].map(k => ({ value: k, label: states[k] }))
const filterOptions = [
  { value: '', label: '全部素材' },
  { value: '图片', label: '图片' },
  { value: '视频', label: '视频' },
  ...['pending', 'public', 'internal', 'redact', 'revoked', 'queued', 'processing', 'failed'].map(k => ({ value: k, label: states[k] })),
]
const uploading = computed(() => !!progress.value)
const visible = computed(() =>
  rows.value.filter(
    m =>
      (!filter.value || [m.state, m.auth, m.video ? '视频' : '图片'].includes(filter.value)) &&
      [m.name, m.original, m.source, m.tags, m.notes].join(' ').toLowerCase().includes(q.value.toLowerCase()),
  ),
)
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e))
const authTone = (a?: string) => (a === 'public' ? 'success' : a === 'revoked' || a === 'redact' ? 'danger' : 'warning') as 'success' | 'danger' | 'warning'
const stateTone = (s?: string) => (s === 'ready' ? 'success' : s === 'failed' ? 'danger' : 'info') as 'success' | 'danger' | 'info'
async function load() {
  try {
    rows.value = await showApi.media()
    error.value = ''
  } catch (e) {
    error.value = '加载素材库失败：' + errText(e)
  } finally {
    loading.value = false
  }
}
let timer: number
onMounted(() => {
  void load()
  timer = window.setInterval(() => {
    if (rows.value.some(m => ['queued', 'processing'].includes(m.state))) void load()
  }, 5000)
})
onUnmounted(() => clearInterval(timer))
function pick() {
  if (!uploading.value) fileInput.value?.click()
}
function onPicked(event: Event) {
  const input = event.target as HTMLInputElement
  const files = Array.from(input.files || [])
  input.value = ''
  void upload(files)
}
function onDrop(event: DragEvent) {
  dragging.value = false
  if (uploading.value) return
  const files = Array.from(event.dataTransfer?.files || [])
  if (files.length) void upload(files)
}
async function upload(files: File[]) {
  if (!files.length || uploading.value) return
  retry.value = []
  error.value = ''
  notice.value = ''
  let succeeded = 0
  for (const file of files) {
    try {
      progress.value = file.name
      await showApi.upload(file, n => (progress.value = file.name + ' · ' + n + '%'))
      succeeded++
    } catch {
      retry.value.push(file)
      error.value = '部分文件上传失败，可重试失败文件。'
    }
  }
  progress.value = ''
  await load()
  if (succeeded) notice.value = '已上传 ' + succeeded + ' 个文件。'
}
async function allowed(mode: string, m: Asset) {
  try {
    if (mode === 'delete') await confirmDanger('确认删除未引用素材「' + m.original + '」？')
    else if (mode === 'auth') await confirm('确认修改授权状态？撤销后关联内容将立即停止展示。')
    else if (mode === 'poster') await confirm('重新处理将重置授权为待核实，关联内容暂时隐藏。确认音频授权及封面时间？')
    return true
  } catch {
    return false
  }
}
async function action(mode: string) {
  const m = active.value
  if (!m || busyMode.value) return
  if (['delete', 'auth', 'poster'].includes(mode) && !(await allowed(mode, m))) return
  busyMode.value = mode
  error.value = ''
  notice.value = ''
  try {
    if (mode === 'delete') await showApi.remove(m)
    else if (mode === 'auth') await showApi.auth(m)
    else if (mode === 'save') await showApi.update(m)
    else await showApi.process(m, mode === 'retry')
    active.value = undefined
    notice.value = { delete: '未引用素材已删除。', auth: '授权状态已更新。', save: '素材资料已保存。', poster: '已提交封面处理任务。', retry: '已提交转码重试任务。' }[mode] || '操作成功。'
    await load()
  } catch (e) {
    error.value = '素材操作失败：' + errText(e)
  } finally {
    busyMode.value = ''
  }
}
async function original(m: Asset) {
  try {
    const a = document.createElement('a')
    const href = URL.createObjectURL(await showApi.file(m.id, 'original'))
    a.href = href
    a.download = m.original
    a.click()
    setTimeout(() => URL.revokeObjectURL(href), 30000)
  } catch (e) {
    error.value = '下载原件失败：' + errText(e)
  }
}
</script>
<template>
  <div class="grid min-w-0 gap-4">
    <UiPageHeader title="官网素材库" subtitle="集中管理官网可见的图片与视频，核实授权与脱敏后再引用到展示内容。" />

    <UiAlert v-if="error" type="error" :title="error" :closable="false" show-icon>
      <div class="mt-2"><UiButton v-if="!rows.length && !loading" size="small" @click="load">重新加载</UiButton></div>
    </UiAlert>
    <UiAlert v-if="notice" type="success" :title="notice" :closable="false" show-icon />

    <UiCard padding="base" class="border-dashed transition-colors" :class="dragging ? 'border-ui-500 bg-ui-soft/40' : 'border-line-strong'" @dragover.prevent @dragenter.prevent="dragging = true" @dragleave.prevent="dragging = false" @drop.prevent="onDrop">
      <div class="flex flex-col items-center justify-between gap-3 sm:flex-row">
        <div class="flex min-w-0 flex-col items-center gap-3 text-center sm:flex-row sm:text-left">
          <UiButton variant="primary" icon="upload-cloud" :loading="uploading" :disabled="uploading" @click="pick">{{ uploading ? '上传中' : '选择文件' }}</UiButton>
          <div class="min-w-0">
            <p class="text-sm font-medium text-ink">拖拽图片或视频到这里，或点击选择文件</p>
            <p class="mt-0.5 text-xs leading-relaxed text-ink-3">图片 ≤ 15 MB · 视频 ≤ 500 MB / 10 分钟 · 支持批量上传，按内容去重，原件仅管理端可见</p>
          </div>
        </div>
        <div v-if="uploading" class="flex min-w-0 items-center gap-2 text-sm text-ui-strong">
          <span class="inline-block h-2 w-2 animate-pulse rounded-full bg-ui-500" aria-hidden="true" />
          <span class="truncate">{{ progress }}</span>
        </div>
        <UiButton v-if="retry.length && !uploading" size="small" @click="upload(retry)">重试失败文件（{{ retry.length }}）</UiButton>
      </div>
      <input ref="fileInput" class="sr-only" type="file" multiple accept="image/png,image/jpeg,image/webp,.mp4,.mov" tabindex="-1" @change="onPicked" />
      <div v-if="dragging" class="pointer-events-none absolute inset-0" aria-hidden="true" @dragover.prevent />
    </UiCard>

    <UiCard v-if="active" padding="base" class="grid gap-4">
      <div class="flex flex-wrap items-start justify-between gap-3 border-b border-line pb-3">
        <div class="min-w-0">
          <p class="text-xs text-ink-3">素材详情</p>
          <h2 class="break-all text-lg font-semibold text-ink">{{ active.original }}</h2>
        </div>
        <div class="flex flex-wrap items-center gap-2">
          <UiButton size="small" :disabled="!!busyMode" @click="original(active)">下载原件</UiButton>
          <UiButton size="small" :disabled="!!busyMode" @click="active = undefined">关闭</UiButton>
        </div>
      </div>
      <div class="grid gap-4 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]">
        <div class="grid gap-3 self-start">
          <div class="flex min-h-48 items-center justify-center overflow-hidden rounded-card border border-line bg-canvas p-2">
            <ShowFile v-if="active.state === 'ready'" :id="active.id" :play="active.video" class="max-h-96 max-w-full rounded-ctl object-contain" />
            <div v-else class="flex flex-col items-center gap-2 py-10 text-ink-3">
              <UiTag :tone="stateTone(active.state)" size="small">{{ states[active.state] || active.state }}</UiTag>
              <span class="text-xs">{{ active.state === 'failed' ? '转码失败，可在下方重试。' : '转码完成后可在这里预览。' }}</span>
            </div>
          </div>
          <dl class="grid grid-cols-2 gap-x-3 gap-y-1.5 text-xs text-ink-2">
            <div><dt class="inline text-ink-3">尺寸：</dt><dd class="inline">{{ active.width }} × {{ active.height }}</dd></div>
            <div><dt class="inline text-ink-3">编码：</dt><dd class="inline">{{ active.codec || '—' }}</dd></div>
            <div><dt class="inline text-ink-3">大小：</dt><dd class="inline">{{ (active.bytes / 1048576).toFixed(2) }} MB</dd></div>
            <div><dt class="inline text-ink-3">类型：</dt><dd class="inline">{{ active.video ? '视频' : '图片' }}</dd></div>
            <div><dt class="inline text-ink-3">上传人：</dt><dd class="inline">{{ active.uploader || '—' }}</dd></div>
            <div><dt class="inline text-ink-3">创建时间：</dt><dd class="inline">{{ active.createdAt }}</dd></div>
            <div class="col-span-2 break-all"><dt class="inline text-ink-3">SHA-256：</dt><dd class="inline font-mono">{{ active.id }}</dd></div>
            <div class="col-span-2"><dt class="inline text-ink-3">被引用：</dt><dd class="inline">{{ active.refs?.join('、') || '未被任何展示内容引用' }}</dd></div>
          </dl>
        </div>
        <div class="grid gap-3">
          <div class="grid gap-3 sm:grid-cols-2">
            <UiFormField label="名称" for-id="media-name"><UiInput id="media-name" v-model="active.name" /></UiFormField>
            <UiFormField label="来源" for-id="media-source"><UiInput id="media-source" v-model="active.source" placeholder="项目 / 客户 / 拍摄方" /></UiFormField>
            <UiFormField label="拍摄时间" for-id="media-taken"><UiInput id="media-taken" v-model="active.taken" placeholder="YYYY-MM-DD" /></UiFormField>
            <UiFormField label="分类及标签" for-id="media-tags"><UiInput id="media-tags" v-model="active.tags" placeholder="如 叉车, 交付, 室外" /></UiFormField>
            <UiFormField label="封面垂直焦点" for-id="media-focus" class="sm:col-span-2">
              <div class="flex items-center gap-3">
                <input id="media-focus" v-model.number="active.focus" class="h-2 min-w-0 flex-1 cursor-pointer accent-ui-600" type="range" min="0" max="100" />
                <span class="w-10 text-right text-sm tabular-nums text-ink-2">{{ active.focus }}%</span>
              </div>
            </UiFormField>
            <div class="flex items-center sm:col-span-2">
              <UiCheckbox v-model="active.subtitle" label="含中文字幕（外语版本请核对字幕）" />
            </div>
          </div>
          <UiFormField label="核实记录（归属、授权范围、隐私与音频检查）" for-id="media-notes">
            <UiInput id="media-notes" v-model="active.notes" type="textarea" :rows="3" placeholder="记录核实过程与授权范围" />
          </UiFormField>
          <div v-if="active.video && active.state === 'ready'" class="grid gap-3 rounded-ctl border border-line bg-canvas p-3 sm:grid-cols-2">
            <UiFormField label="封面秒数（0 取中间帧）" for-id="media-poster">
              <UiInput id="media-poster" :model-value="active.poster" type="number" min="0" :max="active.duration" step="0.1" @update:model-value="v => active!.poster = Number(v) || 0" />
            </UiFormField>
            <div class="flex items-end"><UiCheckbox v-model="active.audio" label="保留已获授权的原声" /></div>
            <div class="sm:col-span-2"><UiButton size="small" :loading="busyMode === 'poster'" :disabled="!!busyMode" @click="action('poster')">重新生成封面</UiButton></div>
          </div>
          <div class="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
            <UiButton :loading="busyMode === 'save'" :disabled="!!busyMode" @click="action('save')">保存资料</UiButton>
            <div class="flex flex-wrap items-center gap-2">
              <UiButton v-if="active.state === 'failed'" :loading="busyMode === 'retry'" :disabled="!!busyMode" @click="action('retry')">重试转码</UiButton>
              <UiButton variant="danger" :disabled="!!active.refs?.length || !!busyMode" :title="active.refs?.length ? '被引用素材不能删除' : '删除未引用素材'" @click="action('delete')">删除</UiButton>
            </div>
          </div>
          <div class="flex flex-wrap items-end gap-3 rounded-ctl border border-line bg-canvas p-3">
            <UiFormField label="授权状态" for-id="media-auth" class="min-w-44">
              <UiSelect id="media-auth" v-model="active.auth" :options="authOptions" aria-label="授权状态" />
            </UiFormField>
            <UiButton variant="primary" :loading="busyMode === 'auth'" :disabled="!!busyMode" @click="action('auth')">确认授权状态</UiButton>
            <p class="w-full text-xs leading-relaxed text-ink-3">撤销或待核实的素材不会出现在官网可见内容中；引用中的素材不可删除。</p>
          </div>
        </div>
      </div>
    </UiCard>

    <UiCard padding="base" class="flex flex-wrap items-center gap-3">
      <UiInput v-model="q" class="w-full sm:w-64" clearable placeholder="搜索名称、来源及标签" aria-label="搜索素材" />
      <UiSelect v-model="filter" class="w-36" aria-label="筛选素材" placeholder="全部素材" :options="filterOptions" />
      <span class="ml-auto text-sm text-ink-3">共 {{ rows.length }} 项<template v-if="q || filter"> · 当前显示 {{ visible.length }} 项</template></span>
    </UiCard>

    <UiCard v-if="loading" padding="lg" class="text-center text-sm text-ink-3">正在加载素材库…</UiCard>
    <UiCard v-else-if="!visible.length" padding="lg">
      <UiEmptyState v-if="!rows.length" icon="upload-cloud" title="素材库还是空的" description="先上传一张产品、交付或作业现场图片，之后即可在解决方案和客户案例中引用。" action-text="选择文件" @action="pick" />
      <UiEmptyState v-else icon="upload-cloud" title="没有符合条件的素材" description="试试更换关键词或素材状态。" action-text="清空筛选" @action="q = ''; filter = ''" />
    </UiCard>
    <div v-else class="grid gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
      <UiCard v-for="m in visible" :key="m.id" padding="base" class="flex min-w-0 flex-col gap-2">
        <button type="button" class="group relative block w-full overflow-hidden rounded-ctl border border-line bg-canvas text-left focus-visible:outline-2 focus-visible:outline-ui-500" :aria-label="'查看素材 ' + m.name" @click="active = { ...m }">
          <ShowFile v-if="m.state === 'ready'" :id="m.id" class="aspect-video w-full object-cover transition-transform duration-150 group-hover:scale-[1.02]" />
          <span v-else class="flex aspect-video w-full items-center justify-center text-sm text-ink-3">{{ states[m.state] || m.state }}</span>
          <span v-if="m.video && m.state === 'ready'" class="absolute bottom-2 right-2 rounded-pill bg-black/70 px-2 py-0.5 text-xs font-medium text-white">▶ {{ m.duration.toFixed(1) }}s</span>
        </button>
        <UiButton variant="text" class="h-auto min-w-0 justify-start whitespace-normal p-0 text-left" @click="active = { ...m }">
          <strong class="break-all text-sm font-medium text-ink">{{ m.name || m.original }}</strong>
        </UiButton>
        <div class="flex flex-wrap items-center gap-1.5">
          <UiTag :tone="authTone(m.auth)" size="small">{{ states[m.auth] || m.auth || '待核实' }}</UiTag>
          <UiTag :tone="stateTone(m.state)" size="small">{{ states[m.state] || m.state }}</UiTag>
          <span class="ml-auto text-xs text-ink-3">引用 {{ m.refs?.length || 0 }}</span>
        </div>
        <p v-if="m.source || m.tags" class="line-clamp-1 text-xs text-ink-3">{{ [m.source, m.tags].filter(Boolean).join(' · ') }}</p>
      </UiCard>
    </div>
  </div>
</template>
