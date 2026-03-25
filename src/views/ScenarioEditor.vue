<script setup lang="ts">
import { ref, onMounted, nextTick, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import ModelList from '@/components/ModelList.vue'
import MapViewer from '@/components/MapViewer.vue'
import CodeEditor from '@/components/CodeEditor.vue'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { useSimulationStore } from '@/stores/simulation'
import { scenarioApi } from '@/api/client'
import type { Scenario } from '@/types'

const route = useRoute()
const router = useRouter()
const store = useSimulationStore()
console.log('[ScenarioEditor] Store ID:', store.storeId)
const scenario = ref<Scenario | null>(null)
const loading = ref(true)
const saving = ref(false)
const mapReady = ref(false)

async function loadScenario() {
  loading.value = true
  scenario.value = null
  store.resetScenarioEditorState()

  const scenarioId = Number(route.params.id)
  if (!scenarioId) {
    alert('无效的想定ID')
    router.push('/')
    loading.value = false
    return
  }

  try {
    const res = await scenarioApi.get(scenarioId)
    scenario.value = res.data.data
    store.currentScenarioId = scenarioId

    // 从configJson加载完整配置
    if (scenario.value?.configJson) {
      try {
        const config = JSON.parse(scenario.value.configJson)
        restoreFromConfig(config)
      } catch (e) {
        console.warn('configJson 解析失败:', e)
      }
    }
  } catch (e: any) {
    console.error('加载想定失败:', e)
    alert('加载想定失败')
    router.push('/')
  } finally {
    loading.value = false
  }
}

function restoreFromConfig(config: any) {
  const normalizeFilePath = (rawPath: string): string => {
    const normalized = typeof rawPath === 'string' ? rawPath.trim() : ''
    if (!normalized) return normalized
    const parts = normalized.split('/').filter(Boolean)
    if (parts[0] === 'platform' && parts.length > 2) {
      return `platform/${parts[parts.length - 1]}`
    }
    return normalized
  }

  // 优先使用sceneModels (新格式)，兼容platforms (旧格式)
  if (config.sceneModels && Array.isArray(config.sceneModels)) {
    store.sceneModels = config.sceneModels
  } else if (config.platforms && Array.isArray(config.platforms)) {
    const lines: string[] = ['# 想定实体配置\n']
    const models: any[] = []
    for (const p of config.platforms) {
      const typeMap: Record<string, string> = {
        CAR: 'car', BOMBER: 'bomber', FIGHTER: 'plane',
        SHIP: 'building', BUILDING: 'building'
      }
      const dslType = typeMap[p.type] || 'plane'
      const alt = p.altitude || 0
      let lng = p.lng || 0
      let lat = p.lat || 0
      if (p.position) {
        const posMatch = p.position.match(/([\d.]+)([ns])\s+([\d.]+)([ew])/i)
        if (posMatch) {
          lat = parseFloat(posMatch[1]) * (posMatch[2].toLowerCase() === 's' ? -1 : 1)
          lng = parseFloat(posMatch[3]) * (posMatch[4].toLowerCase() === 'w' ? -1 : 1)
        }
      }
      lines.push(`${dslType} ${p.name} at ${lng.toFixed(4)} ${lat.toFixed(4)} ${alt}`)
      
      models.push({
        id: p.id || `model_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
        name: p.name,
        type: dslType,
        lng,
        lat,
        alt,
        color: p.side === 'red' ? '#ff4444' : '#4488ff'
      })
    }
    
    store.sceneModels = models
    
    const mainNode = store.findNodeById('main')
    if (mainNode) {
      mainNode.code = lines.join('\n') + '\n'
    }
  }

  // 恢复区域
  store.areaSelections = Array.isArray(config.areaSelections) ? config.areaSelections : []

  // 恢复文件 - 需要创建不存在的文件节点
  if (config.files && Array.isArray(config.files)) {
    for (const f of config.files) {
      const normalizedPath = normalizeFilePath(f.path)
      const node = store.findFileByPath(normalizedPath)
      if (node) {
        node.code = f.code
      } else {
        // 文件不存在，需要创建新节点
        const pathParts = normalizedPath.split('/')
        const fileName = pathParts[pathParts.length - 1]
        const parentPath = pathParts.slice(0, -1).join('/')
        
        // 尝试找到父文件夹
        let parentNode = store.findFileByPath(parentPath)
        if (!parentNode && parentPath) {
          // 尝试直接作为根节点的文件
          parentNode = store.findNodeById('root')
        }
        
        if (parentNode) {
          store.addFileNode(parentNode.id, fileName, 'file', f.code)
        }
      }
    }
  }

  // 在恢复文件后再调用syncFromCode
  nextTick(() => {
    store.syncFromCode({ preserveExistingOnEmpty: true })
  })
}

async function saveScenario() {
  if (!scenario.value) return
  const scenarioId = Number(route.params.id)
  if (!scenarioId) return
  saving.value = true
  try {
    const allFiles = store.getAllFiles()
    const configJson = JSON.stringify({
      name: scenario.value.name,
      sceneModels: store.sceneModels,
      areaSelections: store.areaSelections,
      files: allFiles.map(f => ({
        path: f.path,
        name: f.name,
        code: f.code
      }))
    })

    await scenarioApi.update({
      id: scenarioId,
      name: scenario.value.name,
      description: scenario.value.description,
      configJson: configJson
    })
    alert('想定已保存')
  } catch (e: any) {
    alert('保存失败: ' + (e.message || e))
  } finally {
    saving.value = false
  }
}

function onMapReady() {
  mapReady.value = true
}

onMounted(() => {
  loadScenario()
})

watch(() => route.params.id, () => {
  loadScenario()
})
</script>

<template>
  <div class="editor-layout" v-if="!loading">
    <Card class="editor-toolbar rounded-none border-x-0 border-t-0">
      <Button variant="outline" size="sm" class="back-btn" @click="router.push('/')">
        ← 返回
      </Button>
      <span class="scenario-name">{{ scenario?.name || '未命名想定' }}</span>
      <div class="toolbar-right">
        <Button size="sm" class="save-btn" @click="saveScenario" :disabled="saving">
          {{ saving ? '保存中...' : '💾 保存想定' }}
        </Button>
      </div>
    </Card>
    <div class="main-area">
      <aside class="sidebar-left">
        <ModelList />
      </aside>
      <main class="map-container">
        <MapViewer @ready="onMapReady" />
      </main>
      <aside class="sidebar-right">
        <CodeEditor />
      </aside>
    </div>
  </div>
  <div v-else class="loading-state">加载中...</div>
</template>

<style scoped>
.editor-layout {
  display: flex;
  flex-direction: column;
  height: 100%;
  overflow: hidden;
}

.editor-toolbar {
  display: flex;
  align-items: center;
  gap: 16px;
  padding: 8px 16px;
  flex-shrink: 0;
}

.back-btn {
  min-width: 88px;
}

.scenario-name {
  font-size: 14px;
  font-weight: 600;
  color: #e0e0e0;
}

.toolbar-right {
  margin-left: auto;
}

.main-area {
  display: flex;
  flex: 1;
  overflow: hidden;
}

.sidebar-left {
  width: 280px;
  min-width: 280px;
  background: hsl(var(--card));
  border-right: 1px solid hsl(var(--border));
  overflow: hidden;
}

.map-container {
  flex: 1;
  position: relative;
  overflow: hidden;
}

.sidebar-right {
  width: 600px;
  min-width: 50px;
  background: hsl(var(--card));
  border-left: 1px solid hsl(var(--border));
  overflow: hidden;
}

.loading-state {
  display: flex;
  align-items: center;
  justify-content: center;
  height: 100%;
  color: #888;
  font-size: 16px;
}
</style>
