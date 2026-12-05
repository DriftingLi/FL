<script setup lang="ts">
import { computed } from 'vue'
import { useRouter } from 'vue-router'
import { AI_AGENTS } from '@/config/aiFeatures'
import { aiAgentUI } from '@/config/aiAgentUI'
import { href } from '@/config/pages'
import { useAuthStore } from '@/stores/auth'
import UiIcon from '@/components/ui/UiIcon.vue'
import UiTag from '@/components/ui/UiTag.vue'
import ThemeToggle from '@/components/ui/ThemeToggle.vue'

// AI 智能体大厅：选一个智能体进入对应会话页（聊天页内不再切换智能体，只「返回大厅」）。
const router = useRouter()
const authStore = useAuthStore()

const agents = computed(() => AI_AGENTS.map(agent => ({ ...agent, ui: aiAgentUI[agent.key] })))
const displayName = computed(() => authStore.userInfo?.username || '我的账号')
/** 登录后回跳本大厅：路径由描述符表派生，不手拼绝对路径（routeHref 守卫） */
const loginRedirect = router.resolve(href('AIAssistant')).fullPath

/** 示例问句：进入智能体并把这句话预填进输入框，由用户自己按发送（不自动发出） */
function askExample(routeName: (typeof AI_AGENTS)[number]['route_name'], example: string) {
  void router.push({ ...href(routeName), query: { prompt: example } })
}
</script>

<template>
  <div class="min-h-screen bg-canvas text-ink">
    <header class="flex items-center justify-between gap-3 border-b border-line px-4 py-3 md:px-6">
      <span class="font-semibold">AI 工作台</span>
      <div class="flex shrink-0 items-center gap-2">
        <ThemeToggle variant="ghost" />
        <RouterLink
          v-if="authStore.isLoggedIn"
          :to="href('StudentProfile')"
          class="rounded-ctl px-2 py-1.5 text-sm text-ink-2 no-underline transition-colors duration-[var(--duration-fast)] ease-[var(--ease-default)] hover:bg-panel hover:text-ink"
        >{{ displayName }}</RouterLink>
        <RouterLink
          v-else
          :to="{ ...href('Login'), query: { redirect: loginRedirect } }"
          class="rounded-ctl px-2 py-1.5 text-sm text-ink-2 no-underline transition-colors duration-[var(--duration-fast)] ease-[var(--ease-default)] hover:bg-panel hover:text-ink"
        >登录</RouterLink>
      </div>
    </header>

    <main class="mx-auto max-w-5xl px-5 py-10 md:py-16">
      <h1 class="mb-6 text-2xl font-semibold">选择一个智能体</h1>

      <nav aria-label="智能体" class="grid gap-4 md:grid-cols-3">
        <article
          v-for="agent in agents"
          :key="agent.key"
          class="relative flex flex-col gap-3 rounded-card border border-line bg-panel p-5 shadow-card transition-[box-shadow,border-color] duration-[var(--duration-fast)] ease-[var(--ease-default)] hover:border-ui-400 hover:shadow-raised focus-within:border-ui-400"
        >
          <div class="flex items-start gap-3">
            <span
              class="flex h-10 w-10 shrink-0 items-center justify-center rounded-ctl bg-ui-soft-strong text-ui-soft-ink"
              aria-hidden="true"
            >
              <UiIcon :name="agent.ui.icon" :size="20" />
            </span>
            <span class="min-w-0 flex-1">
              <span class="flex items-center gap-2">
                <RouterLink
                  :to="href(agent.route_name)"
                  class="text-base font-semibold text-ink no-underline after:absolute after:inset-0 after:rounded-card"
                >{{ agent.title }}</RouterLink>
                <UiTag v-if="agent.requires_auth" tone="neutral">需登录</UiTag>
                <UiTag v-else tone="success">免登录</UiTag>
              </span>
              <span class="mt-1 block text-sm leading-[1.6] text-ink-2">{{ agent.description }}</span>
            </span>
          </div>

          <span v-if="agent.ui.examples.length" class="flex flex-col gap-2">
            <button
              v-for="example in agent.ui.examples"
              :key="example"
              type="button"
              class="relative cursor-pointer rounded-ctl border border-line bg-canvas px-3 py-2 text-left text-sm leading-[1.5] text-ink-2 transition-colors duration-[var(--duration-fast)] ease-[var(--ease-default)] hover:border-ui-400 hover:bg-ui-soft hover:text-ui-soft-ink"
              :title="example"
              @click="askExample(agent.route_name, example)"
            >
              <span class="line-clamp-2">{{ example }}</span>
            </button>
          </span>
        </article>
      </nav>
    </main>
  </div>
</template>
