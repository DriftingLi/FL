<script setup lang="ts">
import { useRouter } from 'vue-router'
import { workspaceCapabilities } from '@/config/aiWorkspace'
import { useAIAssistantStore } from '@/stores/aiAssistant'

const store = useAIAssistantStore()
const router = useRouter()

function select(event: Event) {
  const key = (event.target as HTMLSelectElement).value
  const capability = workspaceCapabilities.find(item => item.key === key)
  if (capability) void router.push(capability.route)
}
</script>

<template>
  <label class="flex items-center gap-2 text-sm text-ink-2">
    本轮能力
    <select :value="store.featureKey" :disabled="!store.canSend" class="max-w-full rounded-ctl border border-line bg-panel px-3 py-1.5 text-ink" @change="select">
      <option v-for="item in workspaceCapabilities" :key="item.key" :value="item.key">{{ item.label }}</option>
    </select>
  </label>
</template>
