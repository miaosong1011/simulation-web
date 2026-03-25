<script setup lang="ts">
import { TabsContent, type TabsContentProps } from 'reka-ui'
import { cn } from '@/lib/utils'

const props = withDefaults(
  defineProps<TabsContentProps & { class?: string }>(),
  {
    class: '',
  },
)
</script>

<template>
  <TabsContent
    v-bind="props"
    :class="cn('mt-2 ring-offset-background focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring', props.class)"
  >
    <slot />
  </TabsContent>
</template>
