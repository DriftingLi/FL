<script setup lang="ts">
import { AI_AGENTS } from '@/config/aiFeatures'
import { href } from '@/config/pages'
</script>

<template>
  <div class="min-h-screen bg-canvas text-ink">
    <header class="border-b border-line px-6 py-4 font-semibold">AI 工作台</header>
    <main class="mx-auto max-w-5xl px-5 py-10 md:py-20">
      <h1 class="mb-6 text-2xl font-semibold">选择一个智能体</h1>
      <nav aria-label="智能体" class="grid gap-4 md:grid-cols-3">
        <RouterLink
          v-for="agent in AI_AGENTS"
          :key="agent.key"
          :to="href(agent.route_name)"
          class="block rounded-card border border-line bg-panel p-5 hover:border-ui-400"
        >
          <h2 class="mb-2 font-semibold">{{ agent.title }}</h2>
          <p class="text-sm text-ink-2">{{ agent.description }}</p>
        </RouterLink>
      </nav>
    </main>
  </div>
</template>
