<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { href } from '@/config/pages'
import { useAuthStore } from '@/stores/auth'
import ThemeToggle from '@/components/ui/ThemeToggle.vue'
import UiButton from '@/components/ui/UiButton.vue'
import UiIcon from '@/components/ui/UiIcon.vue'
import UiUnderlineTabs from '@/components/ui/UiUnderlineTabs.vue'
import type { ExplanationCard } from '@/api/valuation/conversation'
import type { EvaluationDetail, ValuationSuggestionResult } from '@/api/generated/valuation'
import { fieldKeys, fieldLabels, fieldSummary, formatMoney, readValue, type FieldKey } from './fields'
import { useValuationConversation } from './useValuationConversation'
import ValuationDraftPanel from './ValuationDraftPanel.vue'
import ValuationResult from './ValuationResult.vue'

const auth = useAuthStore()
const router = useRouter()
const {
  draft, entries, message, target, busy, slow, error, retry, editing, verifiedCount, canTrial, trialState,
  send, edit, undo, submit, startAgain, explain, recalculate
} = useValuationConversation()

const composer = ref<HTMLTextAreaElement>()
const conversationBody = ref<HTMLElement>()
const draftPanel = ref<InstanceType<typeof ValuationDraftPanel>>()
const confirmationCard = ref<HTMLElement>()
const confirmationVersion = ref<number>()
const mobilePanel = ref('conversation')
const mobileViews = [
  { value: 'conversation', label: '估值对话' },
  { value: 'draft', label: '车辆草稿' }
]
const viewportHeight = ref<number>()
const nextFields = computed(() => fieldKeys.filter(key => readValue(draft.value?.fields[key]) === undefined).slice(0, 2))
const status = computed(() => {
  if (busy.value) return slow.value ? `${busy.value}，仍在处理中` : busy.value
  return draft.value?.can_submit && editing.value && !target.value ? '资料已齐，可以核对并评估' : ''
})
const showConfirmation = computed(() => editing.value && draft.value?.can_submit &&
  confirmationVersion.value === draft.value.version)
const hasDraftInput = computed(() => !!draft.value && (verifiedCount.value > 0 ||
  Object.values(draft.value.fields).some(field => field.state !== 'missing')))
const loginPath = computed(() => ({
  ...href('Login'), query: { redirect: router.resolve(href('ValuationConversation')).path }
}))
const samples = ['合力 3 吨柴油叉车，2020 年出厂，累计 6200 小时', '杭叉 2.5 吨电动叉车，年份大约是 2019 到 2021 年']

function scrollToLatest() {
  if (conversationBody.value) conversationBody.value.scrollTop = conversationBody.value.scrollHeight
}

watch(() => entries.value.length, async (length, previous) => {
  const body = conversationBody.value
  if (length <= previous || !body || body.scrollHeight - body.scrollTop - body.clientHeight > 100) return
  await nextTick()
  scrollToLatest()
})

function updateViewportHeight() {
  viewportHeight.value = window.visualViewport?.height
}

onMounted(() => {
  updateViewportHeight()
  window.visualViewport?.addEventListener('resize', updateViewportHeight)
  scrollToLatest()
})
onBeforeUnmount(() => window.visualViewport?.removeEventListener('resize', updateViewportHeight))

function focusComposer(text?: string) {
  if (text !== undefined) message.value = text
  composer.value?.focus({ preventScroll: true })
}

function selectExplanation(card: ExplanationCard, version: number, label: string, fallback: string) {
  target.value = { card, version, label, fallback }
  nextTick(() => focusComposer())
}

async function submitMessage() {
  const text = message.value.trim()
  if (!text || busy.value) return
  scrollToLatest()
  if (target.value) await explain(target.value, text)
  else await send(text)
}

function sendOnEnter(event: KeyboardEvent) {
  if (event.isComposing || event.keyCode === 229 || event.shiftKey || event.repeat) return
  event.preventDefault()
  void submitMessage()
}

async function review() {
  mobilePanel.value = 'conversation'
  confirmationVersion.value = draft.value?.version
  await nextTick()
  confirmationCard.value?.focus({ preventScroll: true })
  confirmationCard.value?.scrollIntoView({ block: 'nearest' })
}

async function moveToDraft(key?: FieldKey) {
  mobilePanel.value = 'draft'
  await nextTick()
  const panel = document.getElementById('valuation-draft')
  panel?.focus({ preventScroll: true })
  if (key) await draftPanel.value?.openField(key)
}

async function revise(copy: boolean, evaluation?: EvaluationDetail) {
  await startAgain(copy, evaluation)
  if (editing.value) {
    mobilePanel.value = 'conversation'
    confirmationVersion.value = undefined
    await nextTick()
    focusComposer()
  }
}

function reviseResult(operation: string) {
  const entry = entries.value.find(item => item.kind === 'formal' && item.operation === operation)
  if (!editing.value && entry?.kind === 'formal') return revise(true, entry.evaluation)
}

function missingLabel(key: string) {
  return Object.hasOwn(fieldLabels, key) ? fieldLabels[key as FieldKey] : undefined
}

function patchKeys(result: ValuationSuggestionResult) {
  return fieldKeys.filter(key => result.patches[key])
}
</script>

<template>
  <div class="valuation-root valuation-workspace" :style="viewportHeight ? { '--valuation-viewport-height': `${viewportHeight}px` } : undefined">
    <header class="workspace-header">
      <div class="header-inner">
        <div class="workspace-brand">
          <span class="brand-icon"><UiIcon name="chart-no-axes-column" :size="20" /></span>
          <h1>整机残值评估</h1>
        </div>
        <div class="header-actions">
          <UiButton v-if="!editing" variant="ghost" size="small" icon="plus" :disabled="!!busy" @click="revise(false)">新评估</UiButton>
          <RouterLink v-if="!auth.isLoggedIn" :to="loginPath" class="login-link">登录</RouterLink>
          <ThemeToggle variant="topbar" />
        </div>
      </div>
    </header>

    <main class="workspace-content">
      <UiUnderlineTabs v-model="mobilePanel" class="mobile-tabs" :options="mobileViews" aria-label="估值工作区" />
      <div class="workspace-grid" :data-panel="mobilePanel">
        <section class="conversation" aria-labelledby="valuation-chat-title">
          <div class="conversation-header">
            <h2 id="valuation-chat-title"><UiIcon name="message-circle" :size="18" /> 估值对话</h2>
          </div>

          <div ref="conversationBody" class="conversation-body" tabindex="0" aria-label="估值对话内容">
            <div class="conversation-scroll-content">
              <div v-if="!entries.length && !hasDraftInput && !busy" class="welcome">
                <h3>描述你的叉车</h3>
                <p>从品牌、吨位和年份说起。核对车辆草稿后，即可生成估值报告。</p>
                <div class="examples">
                  <button v-for="sample in samples" :key="sample" type="button" :aria-label="'使用示例 ' + sample" :disabled="!!busy" @click="focusComposer(sample)">
                    <span>{{ sample }}</span><UiIcon name="arrow-right" :size="15" />
                  </button>
                </div>
              </div>

              <div id="valuation-timeline" class="conversation-log" role="log" aria-label="对话与评估结果">
                <template v-for="(entry, index) in entries" :key="index">
                  <p v-if="entry.kind === 'user'" class="user-message">{{ entry.text }}</p>
                  <div v-else-if="entry.kind === 'reply'" class="reply">
                    <p>{{ entry.text }}</p>
                    <UiButton v-if="entry.recalculateFrom && !editing" variant="text" size="small"
                      :disabled="!!busy" @click="reviseResult(entry.recalculateFrom)">以这份评估新建草稿</UiButton>
                  </div>
                  <article v-else-if="entry.kind === 'suggestion'" class="review-card">
                    <h3>{{ patchKeys(entry.result).length || Object.keys(entry.result.supplements).length ? '草稿已更新' : '还需要补充' }}</h3>
                    <dl v-if="patchKeys(entry.result).length" class="confirmation-list">
                      <div v-for="key in patchKeys(entry.result)" :key="key">
                        <dt>{{ fieldLabels[key] }}</dt>
                        <dd>{{ fieldSummary(key, entry.result.patches[key]) }}</dd>
                      </div>
                    </dl>
                    <p v-if="Object.keys(entry.result.supplements).length">
                      补充资料 · {{ Object.values(entry.result.supplements).join('；') }}
                    </p>
                    <ul v-if="entry.result.questions.length" class="questions">
                      <li v-for="question in entry.result.questions" :key="question">{{ question }}</li>
                    </ul>
                    <div v-if="draft?.id === entry.draftId && draft.version === entry.result.draft_version" class="card-actions">
                      <UiButton v-for="key in patchKeys(entry.result).filter(field => entry.result.patches[field]?.state === 'candidate')"
                        :key="key" variant="text" :disabled="!!busy" @click="moveToDraft(key)">确认{{ fieldLabels[key] }}</UiButton>
                      <UiButton v-if="draft.can_undo && editing" variant="text" :disabled="!!busy" @click="undo">撤销上次修改</UiButton>
                      <UiButton variant="text" @click="moveToDraft()">核对草稿</UiButton>
                    </div>
                  </article>
                  <ValuationResult
                    v-else-if="entry.kind === 'formal'" :evaluation="entry.evaluation" :busy="!!busy"
                    @explain="selectExplanation(
                      { kind: 'formal', operation_id: entry.operation, evaluation_id: entry.evaluation.id },
                      entry.version, '正式评估 #' + entry.evaluation.id,
                      '这份评估使用 ' + entry.evaluation.formula_version + '，估算残值 ' + formatMoney(entry.evaluation.estimated_value) + '。'
                    )"
                  />
                  <article v-else-if="entry.kind === 'trial'" class="trial-card">
                    <h3>参考试算</h3>
                    <template v-if="entry.result.interval">
                      <strong class="trial-price">{{ formatMoney(entry.result.interval.min) }} – {{ formatMoney(entry.result.interval.max) }}</strong>
                      <p>区间根据目录候选和下方假设计算。</p>
                      <details v-if="entry.result.assumptions.length || entry.result.candidates.length">
                        <summary>查看试算依据</summary>
                        <ul>
                          <li v-for="assumption in entry.result.assumptions" :key="assumption">{{ assumption }}</li>
                          <li v-for="candidate in entry.result.candidates" :key="candidate.id">
                            {{ candidate.brand }} · {{ candidate.series }} · {{ candidate.config_type }}
                          </li>
                        </ul>
                      </details>
                      <UiButton
                        v-if="entry.result.snapshot_id" variant="text" :disabled="!!busy"
                        @click="selectExplanation(
                          { kind: 'trial', request_id: entry.result.request_id, snapshot_id: entry.result.snapshot_id },
                          entry.version, '参考试算', '这张卡的区间由卡片中列出的目录候选和假设计算。'
                        )"
                      >询问这份结果</UiButton>
                    </template>
                    <p v-else>{{ entry.result.message || '请补充资料后再试算。' }}</p>
                    <p v-if="entry.result.missing_fields.some(missingLabel)">
                      优先补充 {{ entry.result.missing_fields.map(missingLabel).filter(Boolean).join('、') }}
                    </p>
                  </article>
                </template>
              </div>

              <section
                v-if="showConfirmation" ref="confirmationCard" class="review-card" tabindex="-1"
                aria-labelledby="valuation-confirm-title"
              >
                <h3 id="valuation-confirm-title">确认本次评估的车辆资料</h3>
                <dl class="confirmation-list">
                  <div v-for="key in fieldKeys" :key="key">
                    <dt>{{ fieldLabels[key] }}</dt>
                    <dd>{{ fieldSummary(key, draft?.fields[key]) }}</dd>
                  </div>
                </dl>
                <div class="card-actions">
                  <UiButton variant="text" :disabled="!!busy" @click="confirmationVersion = undefined; moveToDraft()">返回修改</UiButton>
                  <UiButton variant="primary" :disabled="!!busy" @click="submit">确认生成正式评估</UiButton>
                </div>
              </section>

              <div v-if="editing && !target && hasDraftInput && nextFields.length && !busy" class="draft-shortcuts">
                <span>可补充</span>
                <UiButton v-for="key in nextFields" :key="key" variant="text" size="small" @click="moveToDraft(key)">{{ fieldLabels[key] }}</UiButton>
              </div>
              <div v-if="(editing && trialState === 'attempted' && canTrial) || (!editing && draft)" class="conversation-actions">
                <UiButton v-if="editing && trialState === 'attempted' && canTrial" variant="text" :disabled="!!busy" @click="recalculate">按当前资料重新试算</UiButton>
                <UiButton v-if="!editing && draft" variant="ghost" icon="pencil" :disabled="!!busy" @click="revise(true)">基于此草稿重新评估</UiButton>
              </div>
            </div>
          </div>

          <div v-if="error" class="request-error">
            <p role="alert">{{ error }}</p>
            <UiButton v-if="retry" variant="text" size="small" :disabled="!!busy" @click="retry()">重试</UiButton>
            <UiButton v-if="editing" variant="text" size="small" :disabled="!!busy" @click="moveToDraft()">查看草稿</UiButton>
          </div>
          <form v-if="editing || target" class="composer" @submit.prevent="submitMessage">
            <div v-if="target" class="composer-target">
              <span>询问 {{ target.label }}</span>
              <UiButton variant="text" size="small" :disabled="!!busy" @click="message = ''; target = undefined">结束追问</UiButton>
            </div>
            <label class="screen-reader" for="valuation-message">{{ target ? '输入结果问题' : '描述车辆或补充资料' }}</label>
            <div class="composer-input">
              <textarea
                id="valuation-message" ref="composer" v-model="message" rows="2" maxlength="4000"
                :placeholder="target ? '哪些因素对这个结果影响最大？' : '输入车辆信息，或补充和更正资料…'"
                @keydown.enter="sendOnEnter"
              />
              <div class="composer-footer">
                <span role="status">{{ status }}</span>
                <UiButton variant="primary" icon="arrow-up" native-type="submit" :disabled="!message.trim() || !!busy">发送</UiButton>
              </div>
            </div>
          </form>
          <p v-else-if="busy" class="standalone-status" role="status">{{ status }}</p>
        </section>

        <ValuationDraftPanel
          ref="draftPanel" :draft="draft" :count="verifiedCount" :locked="!editing" :busy="!!busy" class="draft-pane"
          @save="edit" @undo="undo" @review="review"
        >
          <template #status>
            <div v-if="busy || error" class="draft-mobile-status">
              <p v-if="busy" role="status">{{ status }}</p>
              <template v-else>
                <p role="alert">{{ error }}</p>
                <UiButton v-if="retry" variant="text" size="small" @click="retry()">重试</UiButton>
              </template>
            </div>
          </template>
        </ValuationDraftPanel>
      </div>
    </main>
  </div>
</template>

<style scoped>
.valuation-workspace {
  --panel-padding: var(--sp-5);
  --panel-heading-height: 54px;
  --conversation-width: 44rem;
  height: var(--valuation-viewport-height, 100dvh);
  container: valuation-viewport / size;
  display: grid;
  grid-template-rows: auto minmax(0, 1fr);
  background: var(--color-bg-page);
  color: var(--color-text-primary);
}
.workspace-header { border-bottom: 1px solid var(--color-border); background: var(--color-surface); }
.header-inner, .workspace-content { width: min(calc(100% - 48px), 74rem); margin-inline: auto; }
.header-inner { min-height: 60px; display: flex; justify-content: space-between; align-items: center; gap: var(--sp-2); }
.workspace-brand, .header-actions { display: flex; gap: var(--sp-3); align-items: center; }
.workspace-brand h1 { font-size: var(--text-lg); font-weight: 700; line-height: 1.25; }
.brand-icon { display: grid; place-items: center; flex: none; width: 34px; height: 34px; color: var(--color-accent); background: var(--color-accent-light); border-radius: var(--radius-md); }
.login-link { display: grid; align-items: center; min-height: 40px; padding-inline: var(--sp-2); color: var(--color-text-secondary); font-size: var(--text-sm); }
.login-link:hover { color: var(--color-text-primary); text-decoration: underline; }
.workspace-content {
  display: flex;
  flex-direction: column;
  min-height: 0;
  margin-block: min(var(--sp-6), 4cqh) max(min(var(--sp-6), 4cqh), env(safe-area-inset-bottom));
  overflow: hidden;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-xl);
  background: var(--color-surface);
}
.workspace-grid { display: grid; flex: 1; grid-template-columns: minmax(0, 1fr) clamp(19rem, 31%, 23rem); grid-template-rows: minmax(0, 1fr); min-height: 0; }
.draft-pane { border-inline-start: 1px solid var(--color-border); }
.conversation { display: flex; flex-direction: column; min-width: 0; min-height: 0; }
.conversation-header { display: flex; align-items: center; min-height: var(--panel-heading-height); padding-inline: var(--panel-padding); border-bottom: 1px solid var(--color-border); }
.conversation-header h2 { display: flex; align-items: center; gap: var(--sp-2); font-size: var(--text-base); font-weight: 650; }
.conversation-header svg { color: var(--color-text-tertiary); }
.mobile-tabs, .draft-mobile-status { display: none; }
.conversation-body { flex: 1; min-height: 0; overflow: auto; overscroll-behavior: contain; }
.conversation-scroll-content, .composer { width: min(100%, var(--conversation-width)); margin-inline: auto; padding-inline: var(--panel-padding); }
.conversation-scroll-content { display: grid; align-content: start; gap: var(--sp-4); min-height: 100%; padding-block: var(--sp-5); }
.conversation-scroll-content:has(> .welcome) { align-content: safe center; }
.welcome { width: min(100%, 31rem); margin-inline: auto; }
.welcome h3 { font-size: var(--text-2xl); font-weight: 700; line-height: 1.3; }
.welcome p { margin-top: var(--sp-2); color: var(--color-text-secondary); font-size: var(--text-sm); }
.examples { display: grid; gap: var(--sp-2); margin-top: var(--sp-5); }
.examples button { display: flex; align-items: center; justify-content: space-between; min-height: 44px; padding: var(--sp-2) var(--sp-3); gap: var(--sp-3); text-align: start; font-size: var(--text-sm); background: var(--color-surface); color: var(--color-text-secondary); border: 1px solid var(--color-border); border-radius: var(--radius-md); }
.examples button:hover { background: var(--color-bg-page); color: var(--color-text-primary); border-color: var(--color-border-strong); }
.examples svg { flex: none; color: var(--color-accent); }
.conversation-log, .review-card, .trial-card { display: grid; gap: var(--sp-4); min-width: 0; }
.conversation-log:empty { display: none; }
.user-message, .reply { padding: var(--sp-3) var(--sp-4); white-space: pre-wrap; overflow-wrap: anywhere; border-radius: var(--radius-lg); }
.user-message { justify-self: end; max-width: 90%; background: var(--color-accent-light); }
.reply { justify-self: start; max-width: 100%; background: var(--color-bg-secondary); }
.review-card, .trial-card { padding: var(--sp-4); border: 1px solid var(--color-border); border-radius: var(--radius-lg); overflow-wrap: anywhere; }
.review-card h3, .trial-card h3 { font-weight: 700; }
.review-card p, .trial-card p, .questions { color: var(--color-text-secondary); font-size: var(--text-sm); }
.trial-price { font-size: var(--text-xl); font-variant-numeric: tabular-nums; }
.trial-card summary { cursor: pointer; }
.trial-card > button { justify-self: start; }
.trial-card ul, .questions { list-style: disc; padding-inline-start: var(--sp-4); }
.questions li + li { margin-top: var(--sp-1); }
.card-actions, .conversation-actions { display: flex; align-items: center; justify-content: flex-end; flex-wrap: wrap; gap: var(--sp-2); }
.draft-shortcuts { display: flex; align-items: center; flex-wrap: wrap; gap: var(--sp-2); color: var(--color-text-secondary); font-size: var(--text-sm); }
.card-actions, .confirmation-list { border-top: 1px solid var(--color-border); }
.card-actions { padding-top: var(--sp-2); }
.confirmation-list { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); column-gap: var(--sp-4); font-size: var(--text-sm); }
.confirmation-list div { display: grid; grid-template-columns: max-content minmax(0, 1fr); gap: var(--sp-2); padding-block: var(--sp-2); border-bottom: 1px solid var(--color-border-light); }
.confirmation-list dt { color: var(--color-text-secondary); }
.confirmation-list dd { text-align: end; font-weight: 600; }
.request-error { display: flex; align-items: center; gap: var(--sp-2); flex-wrap: wrap; padding: var(--sp-2) var(--panel-padding); background: var(--color-bg-secondary); border-inline-start: 3px solid var(--color-danger); }
.request-error p { flex: 1 1 13rem; }
.composer { flex: none; padding-block: var(--sp-2) var(--sp-4); }
.composer-input { padding: var(--sp-2); background: var(--color-bg-page); border: 1px solid var(--color-border-strong); border-radius: var(--radius-lg); }
.composer-input:focus-within { border-color: var(--color-brand-600); }
.composer textarea { display: block; padding: var(--sp-2); width: 100%; resize: none; background: transparent; border: 0; color: inherit; }
.composer textarea:focus { outline: none; }
.composer textarea::placeholder { color: var(--color-text-tertiary); }
.composer-target, .composer-footer { display: flex; align-items: center; justify-content: space-between; gap: var(--sp-2); color: var(--color-text-secondary); font-size: var(--text-sm); }
.composer-target { flex-wrap: wrap; padding-inline: var(--sp-2); margin-bottom: var(--sp-1); }
.composer-footer { padding-inline-start: var(--sp-2); }
.composer-footer > button { flex: none; }
.standalone-status { padding: var(--sp-3) var(--panel-padding); }
.screen-reader { position: absolute; width: 1px; height: 1px; padding: 0; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
@media (max-width: 820px) {
  .valuation-workspace { --panel-padding: var(--sp-4); }
  .header-inner { width: calc(100% - 32px); min-height: 52px; }
  .workspace-content { width: 100%; margin-block: 0 env(safe-area-inset-bottom); border: 0; border-radius: 0; }
  .workspace-grid { grid-template-columns: minmax(0, 1fr); }
  .workspace-grid[data-panel='conversation'] > .draft-pane,
  .workspace-grid[data-panel='draft'] > .conversation { display: none; }
  .draft-pane { border-inline-start: 0; }
  .mobile-tabs { display: flex; justify-content: stretch; gap: 0; border-bottom: 1px solid var(--color-border); }
  .mobile-tabs :deep(button) { flex: 1; min-height: 40px; }
  .mobile-tabs :deep([aria-selected='true']) { color: var(--color-text-primary); border-color: var(--color-brand-600); }
  .conversation-header { position: absolute; width: 1px; min-height: 1px; padding: 0; overflow: hidden; clip-path: inset(50%); }
  .draft-mobile-status { display: block; padding: var(--sp-2) var(--panel-padding); color: var(--color-text-secondary); font-size: var(--text-sm); }
}
@media (max-width: 480px) {
  .workspace-brand, .header-actions { gap: var(--sp-2); }
  .workspace-brand h1 { font-size: var(--text-base); }
  .welcome h3 { font-size: var(--text-xl); }
  .confirmation-list { grid-template-columns: minmax(0, 1fr); }
}
@container valuation-viewport (max-height: 480px) {
  .header-inner { min-height: 44px; }
  .conversation-scroll-content { padding-block: var(--sp-3); }
  .composer { padding-block: var(--sp-1) var(--sp-2); }
}
</style>
