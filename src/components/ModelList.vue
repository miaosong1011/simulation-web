<script setup lang="ts">
import { ref, onMounted } from 'vue'
import { useSimulationStore } from '@/stores/simulation'
import { useModelLibraryStore } from '@/stores/modelLibrary'
import type { ModelType } from '@/types'

const store = useSimulationStore()
const modelLibrary = useModelLibraryStore()
const saveMessage = ref('')

function onTrackSpeedInput(event: Event) {
  const target = event.target as HTMLInputElement
  const value = Number(target.value)
  store.setCurrentTrackSpeed(value)
}

onMounted(() => {
  if (!modelLibrary.loaded) {
    modelLibrary.loadModels()
  }
})

function getCategoryIcon(code: string): string {
  const iconMap: Record<string, string> = {
    AIR: '✈️',
    GROUND: '🚗',
    SEA: '🚢',
    SPACE: '🛰️',
    WEAPON: '🎯',
    OTHER: '❓'
  }
  return iconMap[code] || '📦'
}

function getTypeIcon(code: string): string {
  const iconMap: Record<string, string> = {
    FIGHTER: '🛸',
    BOMBER: '✈️',
    AWACS: '📡',
    TANKER: '⛽',
    TRANSPORT: '🛫',
    UAV: '🔹',
    HELICOPTER: '🚁',
    RECON: '👁️',
    TANK: '🦾',
    APC: '🚙',
    SPG: '💥',
    AAA: '🛡️',
    RADAR: '📟',
    TRUCK: '🚚',
    CARRIER: '⚓',
    DESTROYER: '🚤',
    FRIGATE: '🚢',
    SUBMARINE: '🔻',
    LST: '🛳️',
    SATELLITE: '🛰️',
    STATION: '🏭',
    SAM: '🎯',
    ASM: '💣',
    CM: '🚀',
    BM: '⚡',
    UNKNOWN: '❓'
  }
  return iconMap[code] || '📦'
}

function handleDragStart(event: DragEvent, model: ModelType) {
  if (event.dataTransfer) {
    event.dataTransfer.setData('modelType', model.code || 'aircraft')
    event.dataTransfer.setData('modelName', model.name || 'model')
    event.dataTransfer.setData('targetFolder', getTargetFolder(model.categoryId))
    event.dataTransfer.setData('defaultAlt', String(model.defaultAltitude || 0))
    event.dataTransfer.setData('modelIcon', getTypeIcon(model.code))
    event.dataTransfer.effectAllowed = 'copy'
  }
}

function getTargetFolder(categoryId: number): string {
  void categoryId
  return 'platform'
}

function handleAreaSelect() {
  store.setToolMode(store.toolMode === 'areaSelect' ? 'none' : 'areaSelect')
}

function handleTrackPlan() {
  if (store.toolMode === 'trackPlan') {
    store.setToolMode('none')
    return
  }
  if (!store.selectedModel) {
    alert('请先在地图上选中一个模型实体，再进行航迹规划')
    return
  }
  store.setToolMode('trackPlan')
}

</script>

<template>
  <div class="model-list">
    <div class="header">
      <h3>模型列表</h3>
    </div>
    
    <div class="models">
      <div v-if="modelLibrary.loading" class="loading">加载中...</div>
      <div v-else-if="modelLibrary.categories.length === 0" class="empty">暂无模型数据</div>
      <div v-else class="category-tree">
        <div
          v-for="category in modelLibrary.categories"
          :key="category.id"
          class="category-item"
        >
          <div
            class="category-row"
            :class="{ expanded: modelLibrary.isCategoryExpanded(category.id) }"
            @click="modelLibrary.toggleCategoryExpanded(category.id)"
          >
            <span class="expand-icon">
              {{ modelLibrary.isCategoryExpanded(category.id) ? '▼' : '▶' }}
            </span>
            <span class="category-icon">{{ getCategoryIcon(category.code) }}</span>
            <span class="category-name">{{ category.name }}</span>
            <span class="category-count">({{ modelLibrary.getTypesByCategory(category.id).length }})</span>
          </div>
          
          <div v-if="modelLibrary.isCategoryExpanded(category.id)" class="model-list-container">
            <div
              v-for="model in modelLibrary.getTypesByCategory(category.id)"
              :key="model.id"
              class="model-item"
              draggable="true"
              @dragstart="handleDragStart($event, model)"
            >
              <span class="model-icon">{{ getTypeIcon(model.code) }}</span>
              <span class="model-name">{{ model.name }}</span>
            </div>
            <div v-if="modelLibrary.getTypesByCategory(category.id).length === 0" class="no-models">
              暂无模型
            </div>
          </div>
        </div>
      </div>
    </div>
    
    <div class="tips">
      <p>拖拽模型到地图上创建实例</p>
    </div>
    
    <div class="function-area">
      <div class="func-header">
        <span>功能区</span>
      </div>
      <div class="func-buttons">
        <button 
          class="func-btn" 
          :class="{ active: store.toolMode === 'areaSelect' }"
          @click="handleAreaSelect"
        >
          <span class="btn-icon">⬚</span>
          <span class="btn-text">区域规划</span>
        </button>
        <button
          class="func-btn"
          :class="{ active: store.toolMode === 'trackPlan' }"
          @click="handleTrackPlan"
          title="请先在地图上选中一个模型实体"
        >
          <span class="btn-icon">🛤️</span>
          <span class="btn-text">航迹规划</span>
        </button>
      </div>
      
      <div v-if="saveMessage" class="save-message">
        {{ saveMessage }}
      </div>
      
      <div v-if="store.toolMode === 'areaSelect'" class="area-hint">
        <p>右键点击地图添加区域点</p>
      </div>
      
      <div v-if="store.toolMode === 'trackPlan'" class="track-hint">
        <p>选中模型后可连续右键追加航点，再次点击“航迹规划”结束</p>
        <div class="speed-config">
          <label for="track-speed">航速</label>
          <input
            id="track-speed"
            type="number"
            min="1"
            step="1"
            :value="store.currentTrackSpeed"
            @input="onTrackSpeedInput"
          />
          <span class="unit">kt</span>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.model-list {
  height: 100%;
  display: flex;
  flex-direction: column;
  color: #fff;
}

.header {
  padding: 16px;
  border-bottom: 1px solid #333;
  flex-shrink: 0;
}

.header h3 {
  font-size: 14px;
  font-weight: 600;
  color: #ccc;
}

.models {
  flex: 1;
  padding: 12px;
  overflow-y: auto;
  min-height: 100px;
}

.loading, .empty {
  padding: 20px;
  text-align: center;
  color: #666;
  font-size: 13px;
}

.category-tree {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.category-item {
  border-radius: 6px;
  overflow: hidden;
}

.category-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 12px;
  background: #252526;
  cursor: pointer;
  transition: background 0.2s;
  user-select: none;
}

.category-row:hover {
  background: #2d2d2d;
}

.category-row.expanded {
  background: #2d2d2d;
}

.expand-icon {
  font-size: 10px;
  color: #666;
  width: 12px;
  text-align: center;
}

.category-icon {
  font-size: 16px;
}

.category-name {
  font-size: 13px;
  font-weight: 500;
  color: #e0e0e0;
  flex: 1;
}

.category-count {
  font-size: 11px;
  color: #666;
}

.model-list-container {
  padding: 4px 0 4px 20px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.model-item {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 12px;
  background: #2d2d2d;
  border-radius: 6px;
  cursor: grab;
  transition: all 0.2s;
}

.model-item:hover {
  background: #3d3d3d;
}

.model-item:active {
  cursor: grabbing;
}

.model-icon {
  font-size: 18px;
}

.model-name {
  font-size: 13px;
  color: #e0e0e0;
}

.no-models {
  padding: 8px 12px;
  font-size: 12px;
  color: #555;
  font-style: italic;
}

.tips {
  padding: 8px 12px;
  border-top: 1px solid #333;
  flex-shrink: 0;
}

.tips p {
  font-size: 12px;
  color: #666;
  text-align: center;
}

.function-area {
  border-top: 1px solid #333;
  flex-shrink: 0;
}

.func-header {
  padding: 8px 12px;
  background: #252526;
  border-bottom: 1px solid #1e1e1e;
}

.func-header span {
  font-size: 12px;
  font-weight: 600;
  color: #969696;
  text-transform: uppercase;
  letter-spacing: 0.5px;
}

.func-buttons {
  padding: 8px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.func-btn {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 12px;
  background: #2d2d2d;
  border: 1px solid #3d3d3d;
  border-radius: 4px;
  color: #cccccc;
  cursor: pointer;
  transition: all 0.2s;
}

.func-btn:hover {
  background: #3d3d3d;
}

.func-btn.active {
  background: #0e639c;
  border-color: #1177bb;
  color: #fff;
}

.track-hint {
  padding: 8px;
  background: #252526;
  border-top: 1px solid #1e1e1e;
}

.track-hint p {
  font-size: 12px;
  color: #969696;
  text-align: center;
  margin: 0 0 8px;
}

.speed-config {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  margin-top: 6px;
}

.speed-config label {
  font-size: 12px;
  color: #bdbdbd;
}

.speed-config input {
  width: 84px;
  padding: 4px 8px;
  border-radius: 4px;
  border: 1px solid #4a4a4a;
  background: #1f1f1f;
  color: #f2f2f2;
  font-size: 12px;
}

.speed-config .unit {
  font-size: 12px;
  color: #9a9a9a;
}

.track-save-btn {
  display: block;
  width: 100%;
  padding: 8px;
  background: #0e639c;
  color: #fff;
  border: none;
  border-radius: 4px;
  cursor: pointer;
  font-size: 13px;
  transition: background 0.2s;
}

.track-save-btn:hover {
  background: #1177bb;
}

.btn-icon {
  font-size: 16px;
}

.btn-text {
  font-size: 13px;
}

.area-hint {
  padding: 8px;
  background: #252526;
  border-top: 1px solid #1e1e1e;
}

.area-hint p {
  font-size: 12px;
  color: #969696;
  text-align: center;
}

.save-message {
  padding: 8px;
  text-align: center;
  font-size: 12px;
  color: #4caf50;
  background: #252526;
  border-top: 1px solid #1e1e1e;
  animation: fadeIn 0.3s ease;
}

@keyframes fadeIn {
  from { opacity: 0; }
  to { opacity: 1; }
}
</style>
