<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { href } from '@/config/pages'
import { useAuthStore } from '@/stores/auth'
import ThemeToggle from '@/components/ui/ThemeToggle.vue'
import UiButton from '@/components/ui/UiButton.vue'
import UiIcon from '@/components/ui/UiIcon.vue'
import type { ExplanationCard } from '@/api/valuation/conversation'
import type { ValuationSuggestionResult } from '@/api/generated/valuation'
import { fieldKeys, fieldLabels, fieldSummary, formatMoney, type FieldKey } from './fields'
import { useValuationConversation } from './useValuationConversation'
import ValuationDraftPanel from './ValuationDraftPanel.vue'
import ValuationResult from './ValuationResult.vue'

const auth = useAuthStore()
const router = useRouter()
const {
  draft, entries, busy, error, editing, verifiedCount, canTrial, trialState,
  send, edit, undo, submit, startAgain, explain, recalculate
} = useValuationConversation()

const message = ref('')
const composer = ref<HTMLTextAreaElement>()
const confirmationCard = ref<HTMLElement>()
const confirmationVersion = ref<number>()
const target = ref<{ card: ExplanationCard; version: number; label: string; fallback: string }>()
const status = computed(() => busy.value || (editing.value ? '草稿可编辑' : '评估已完成'))
const showConfirmation = computed(() => editing.value && draft.value?.can_submit &&
  confirmationVersion.value === draft.value.version)
const hasDraftInput = computed(() => !!draft.value && (verifiedCount.value > 0 ||
  Object.values(draft.value.fields).some(field => field.state !== 'missing')))
const loginPath = computed(() => ({
  ...href('Login'), query: { redirect: router.resolve(href('ValuationConversation')).path }
}))
const samples = ['合力 3 吨柴油叉车，2020 年出厂，累计 6200 小时', '杭叉 2.5 吨电动叉车，年份大约是 2019 到 2021 年']

watch(() => entries.value.length, async (length, previous) => {
  if (length <= previous) return
  await nextTick()
  const feed = document.getElementById('valuation-timeline')
  const last = feed?.lastElementChild
  if (last instanceof HTMLElement) last.scrollIntoView({ block: 'nearest' })
})

function focusComposer(text?: string) {
  if (text !== undefined) message.value = text
  composer.value?.focus()
}

function selectExplanation(card: ExplanationCard, version: number, label: string, fallback: string) {
  target.value = { card, version, label, fallback }
  nextTick(() => focusComposer())
}

async function submitMessage() {
  const text = message.value.trim()
  if (!text || busy.value) return
  const current = target.value
  const done = current ? await explain(current.card, current.version, text, current.fallback) : await send(text)
  if (done && message.value.trim() === text) message.value = ''
  if (done && current === target.value) target.value = undefined
}

async function review() {
  confirmationVersion.value = draft.value?.version
  await nextTick()
  confirmationCard.value?.focus()
  confirmationCard.value?.scrollIntoView({ block: 'nearest' })
}

function moveToDraft() {
  const panel = document.getElementById('valuation-draft')
  panel?.focus({ preventScroll: true })
  panel?.scrollIntoView({ block: 'start' })
}

async function revise(copy: boolean) {
  await startAgain(copy)
  if (editing.value) {
    confirmationVersion.value = undefined
    target.value = undefined
    focusComposer()
  }
}

function missingLabel(key: string) {
  return Object.hasOwn(fieldLabels, key) ? fieldLabels[key as FieldKey] : undefined
}

function patchKeys(result: ValuationSuggestionResult) {
  return fieldKeys.filter(key => result.patches[key])
}
</script>

<template>
  <div class="valuation-root valuation-workspace">
    <header class="workspace-header">
      <div class="header-inner">
        <div class="workspace-brand">
          <span class="brand-icon"><UiIcon name="chart-no-axes-column" :size="22" /></span>
          <span>叉车估值</span>
        </div>
        <div class="header-actions">
          <RouterLink v-if="!auth.isLoggedIn" :to="loginPath" class="login-link">登录</RouterLink>
          <ThemeToggle variant="topbar" />
        </div>
      </div>
    </header>

    <main class="workspace-content">
      <div class="workspace-title">
        <div>
          <h1>整机残值评估</h1>
          <p>描述你的叉车，核对车辆资料后获取估值和 PDF 报告。</p>
        </div>
        <UiButton v-if="!editing" variant="ghost" icon="plus" :disabled="!!busy" @click="revise(false)">新评估</UiButton>
      </div>

      <div class="workspace-grid">
        <section class="conversation surface" aria-labelledby="valuation-chat-title">
          <div class="conversation-header">
            <h2 id="valuation-chat-title"><UiIcon name="message-circle" :size="18" /> 估值对话</h2>
            <button type="button" class="draft-jump" @click="moveToDraft">查看草稿 · {{ verifiedCount }}/{{ fieldKeys.length }}</button>
          </div>

          <div class="conversation-body">
            <div v-if="!entries.length && !hasDraftInput" class="welcome">
              <span class="welcome-icon"><UiIcon name="sparkles" :size="25" /></span>
              <h3>先说说你知道的车辆信息</h3>
              <p>可以从品牌、车型、吨位或出厂年份说起。</p>
              <div class="examples">
                <button v-for="sample in samples" :key="sample" type="button" :aria-label="'使用示例 ' + sample" :disabled="!!busy" @click="focusComposer(sample)">
                  {{ sample }} <UiIcon name="arrow-right" :size="14" />
                </button>
              </div>
            </div>

            <div id="valuation-timeline" class="conversation-log" role="log" aria-label="对话与评估结果">
              <template v-for="(entry, index) in entries" :key="index">
                <p v-if="entry.kind === 'user'" class="user-message">{{ entry.text }}</p>
                <p v-else-if="entry.kind === 'reply'" class="reply">{{ entry.text }}</p>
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
                    <UiButton v-if="draft.can_undo && editing" variant="text" :disabled="!!busy" @click="undo">撤销上次修改</UiButton>
                    <UiButton variant="text" @click="moveToDraft">核对草稿</UiButton>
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

            <p v-if="error" class="request-error" role="alert">{{ error }}</p>
            <div class="conversation-actions">
              <UiButton v-if="editing && trialState === 'attempted' && canTrial" variant="text" :disabled="!!busy" @click="recalculate">按当前资料重新试算</UiButton>
              <UiButton v-if="!editing && draft" variant="ghost" icon="pencil" :disabled="!!busy" @click="revise(true)">基于此草稿重新评估</UiButton>
            </div>
          </div>

          <form v-if="editing || target" class="composer" @submit.prevent="submitMessage">
            <div v-if="target" class="composer-target">
              <span>正在询问 {{ target.label }}</span>
              <UiButton variant="text" size="small" :disabled="!!busy" @click="target = undefined">取消</UiButton>
            </div>
            <label class="screen-reader" for="valuation-message">{{ target ? '输入结果问题' : '描述车辆或补充资料' }}</label>
            <textarea
              id="valuation-message" ref="composer" v-model="message" rows="3" maxlength="4000"
              :placeholder="target ? '例如，哪些因素对这个结果影响最大？' : '描述车辆，或者补充和纠正前面的信息…'"
            />
            <div class="composer-footer">
              <span role="status">{{ status }}</span>
              <UiButton variant="primary" icon="arrow-up" native-type="submit" :disabled="!message.trim() || !!busy">发送</UiButton>
            </div>
          </form>
          <p v-else-if="busy" class="standalone-status" role="status">{{ busy }}</p>
        </section>

        <ValuationDraftPanel
          :draft="draft" :count="verifiedCount" :locked="!editing" :busy="!!busy" class="surface"
          @save="edit" @undo="undo" @review="review"
        />
      </div>
    </main>
  </div>
</template>

<style scoped>
.valuation-workspace { min-height: 100dvh; background: var(--color-bg-page); color: var(--color-text-primary); }
.workspace-header { border-bottom: 1px solid var(--color-border); background: var(--color-surface); }
.header-inner, .workspace-content { width: min(100% - 48px, 1200px); margin-inline: auto; }
.header-inner { min-height: 64px; display: flex; justify-content: space-between; align-items: center; }
.workspace-brand, .header-actions { display: flex; gap: var(--sp-3); align-items: center; }
.workspace-brand { font-size: var(--text-base); font-weight: 700; }
.brand-icon, .welcome-icon { display: grid; place-items: center; color: var(--color-brand-700); background: var(--gradient-brand-soft); border: 1px solid var(--color-border); border-radius: var(--radius-lg); }
.brand-icon { width: 36px; height: 36px; }
.login-link { display: grid; align-items: center; min-height: 40px; padding-inline: var(--sp-2); color: var(--color-text-secondary); }
.login-link:hover { color: var(--color-text-primary); text-decoration: underline; }
.workspace-content { padding-block: var(--sp-7) var(--sp-8); }
.workspace-title { display: flex; justify-content: space-between; align-items: center; gap: var(--sp-3); flex-wrap: wrap; margin-bottom: var(--sp-5); }
.workspace-title h1 { font-size: var(--text-3xl); font-weight: 750; line-height: 1.25; }
.workspace-title p { margin-top: var(--sp-2); color: var(--color-text-secondary); }
.workspace-grid { display: grid; grid-template-columns: minmax(0, 1fr) minmax(280px, 340px); align-items: start; gap: var(--sp-4); }
.surface { background: var(--color-surface); border: 1px solid var(--color-border); border-radius: var(--radius-xl); }
.conversation { min-width: 0; }
.conversation-header { display: flex; gap: var(--sp-2); justify-content: space-between; align-items: center; border-bottom: 1px solid var(--color-border); padding: var(--sp-3) var(--sp-5); }
.conversation-header h2 { display: flex; align-items: center; gap: var(--sp-2); font-weight: 650; }
.draft-jump { display: none; color: var(--color-text-secondary); min-height: 40px; font-size: var(--text-xs); }
.conversation-body { padding: var(--sp-5); }
.welcome { display: grid; justify-items: start; align-content: center; gap: var(--sp-3); padding: var(--sp-6); min-height: 285px; background: var(--gradient-card); border: 1px solid var(--color-border-light); border-radius: var(--radius-xl); }
.welcome-icon { height: 48px; width: 48px; }
.welcome h3 { font-size: var(--text-2xl); font-weight: 700; }
.welcome p { color: var(--color-text-secondary); }
.examples { display: flex; align-items: start; flex-wrap: wrap; gap: var(--sp-2); margin-top: var(--sp-2); }
.examples button { display: inline-flex; align-items: center; justify-content: space-between; padding: var(--sp-2) var(--sp-3); min-height: 40px; gap: var(--sp-2); text-align: start; font-size: var(--text-sm); background: var(--color-surface); color: var(--color-text-secondary); border: 1px solid var(--color-border); border-radius: var(--radius-md); }
.examples button:hover { border-color: var(--color-brand-600); color: var(--color-text-primary); }
.examples svg { flex-shrink: 0; }
.conversation-log, .review-card, .trial-card { display: grid; gap: var(--sp-3); min-width: 0; }
.conversation-log:empty { display: none; }
.user-message, .reply { padding: var(--sp-3) var(--sp-4); white-space: pre-wrap; overflow-wrap: anywhere; border-radius: var(--radius-lg); }
.user-message { justify-self: end; max-width: 87%; background: var(--gradient-brand-soft), var(--color-bg-secondary); }
.reply { justify-self: start; max-width: 100%; background: var(--color-bg-secondary); }
.review-card, .trial-card { padding: var(--sp-4); border: 1px solid var(--color-border-strong); border-radius: var(--radius-lg); }
.review-card { margin-top: var(--sp-3); }
.review-card h3, .trial-card h3 { font-weight: 700; }
.trial-price { font-size: var(--text-xl); font-variant-numeric: tabular-nums; }
.trial-card summary { cursor: pointer; }
.trial-card ul, .questions { list-style: disc; padding-inline-start: var(--sp-5); }
.card-actions, .conversation-actions { display: flex; align-items: center; justify-content: flex-end; flex-wrap: wrap; gap: var(--sp-2); }
.conversation-actions:not(:empty) { margin-top: var(--sp-3); }
.confirmation-list dt { color: var(--color-text-secondary); }
.confirmation-list dd { overflow-wrap: anywhere; }
.confirmation-list { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--sp-2); }
.confirmation-list div { padding: var(--sp-2); background: var(--color-bg-secondary); border-radius: var(--radius-md); }
.confirmation-list dd { font-weight: 600; }
.request-error { margin-top: var(--sp-3); padding: var(--sp-3); background: var(--color-bg-secondary); border-inline-start: 3px solid var(--color-danger); }
.composer { padding: var(--sp-4) var(--sp-5); border-top: 1px solid var(--color-border); }
.composer textarea { display: block; padding: var(--sp-3); min-height: 88px; width: 100%; resize: vertical; background: var(--color-surface); border: 1px solid var(--color-border-strong); border-radius: var(--radius-lg); }
.composer textarea::placeholder { color: var(--color-text-tertiary); }
.composer textarea:focus-visible { outline: 2px solid var(--color-brand-600); outline-offset: 2px; }
.composer-target, .composer-footer { display: flex; align-items: center; justify-content: space-between; gap: var(--sp-2); }
.composer-footer { margin-top: var(--sp-3); color: var(--color-text-secondary); }
.standalone-status { padding: var(--sp-3) var(--sp-5); }
.screen-reader { position: absolute; width: 1px; height: 1px; padding: 0; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
@media (max-width: 820px) {
  .workspace-grid { grid-template-columns: minmax(0, 1fr); }
  .draft-jump { display: block; }
}
@media (max-width: 480px) {
  .header-inner, .workspace-content { width: calc(100% - 24px); }
  .header-inner { min-height: 52px; }
  .workspace-content { padding-block: var(--sp-5); }
  .conversation-body, .conversation-header, .composer { padding-inline: var(--sp-3); }
  .welcome { min-height: 0; padding: var(--sp-4); gap: var(--sp-2); }
  .welcome-icon { width: 36px; height: 36px; }
  .welcome h3 { font-size: var(--text-xl); }
  .examples button:nth-child(n+2) { display: none; }
  .workspace-title h1 { font-size: var(--text-2xl); }
  .workspace-title p { font-size: var(--text-sm); }
  .composer textarea { min-height: 76px; }
}
</style>
