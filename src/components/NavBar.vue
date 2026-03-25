<script setup lang="ts">
import { computed } from 'vue'
import { useRouter, useRoute } from 'vue-router'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'

const router = useRouter()
const route = useRoute()

const navItems = [
  { path: '/models', label: '模型库', icon: '🔧' },
  { path: '/', label: '想定管理', icon: '📋' },
  { path: '/simulation', label: '仿真推演', icon: '🚀' }
]

const isEditorPage = computed(() => route.path.startsWith('/scenario/'))

const activeNav = computed(() => {
  if (route.path === '/') return '/'
  if (route.path.startsWith('/models')) return '/models'
  if (route.path.startsWith('/simulation')) return '/simulation'
  return ''
})

function onNavChange(path: string | number) {
  if (typeof path === 'string' && path) {
    router.push(path)
  }
}
</script>

<template>
  <nav
    class="flex items-center gap-8 border-b border-border bg-card px-5"
    :class="isEditorPage ? 'h-10' : 'h-12'"
  >
    <div class="flex cursor-pointer items-center gap-2" @click="router.push('/')">
      <span class="text-xl">🎯</span>
      <span class="text-base font-bold tracking-wide text-foreground">AFSIM-SCS</span>
      <span class="ml-1 text-[11px] text-muted-foreground">仿真控制系统</span>
    </div>

    <div>
      <Tabs :model-value="activeNav" @update:model-value="onNavChange">
        <TabsList class="h-8 gap-1 bg-secondary px-1">
          <TabsTrigger
            v-for="item in navItems"
            :key="item.path"
            :value="item.path"
            class="h-6 gap-1.5 px-3 text-xs text-muted-foreground data-[state=active]:bg-primary data-[state=active]:text-primary-foreground"
          >
            <span class="text-sm">{{ item.icon }}</span>
            <span>{{ item.label }}</span>
          </TabsTrigger>
        </TabsList>
      </Tabs>
    </div>

    <div class="ml-auto flex items-center gap-3">
      <span
        v-if="isEditorPage"
        class="rounded-full border border-emerald-900 bg-emerald-950/60 px-2.5 py-0.5 text-[11px] text-emerald-300"
      >
        编辑模式
      </span>
    </div>
  </nav>
</template>

<style scoped>
:deep(button[data-orientation='horizontal']) {
  cursor: pointer;
}
</style>
