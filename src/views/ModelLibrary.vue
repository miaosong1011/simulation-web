<script setup lang="ts">
import { onMounted } from 'vue'
import { useModelLibraryStore } from '@/stores/modelLibrary'

const store = useModelLibraryStore()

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

onMounted(() => {
  store.init()
})
</script>

<template>
  <div class="model-library-page">
    <div class="page-header">
      <div>
        <h1>模型库管理</h1>
        <p class="subtitle">AFSIM平台分类与类型数据管理</p>
      </div>
    </div>

    <div class="three-panel-layout">
      <!-- Left Panel: Category Tree -->
      <div class="panel left-panel">
        <div class="panel-header">
          <h3>平台分类</h3>
        </div>
        <div class="panel-content">
          <div v-if="store.loading" class="loading">加载中...</div>
          <div v-else-if="store.categories.length === 0" class="empty">暂无分类数据</div>
          <div v-else class="category-tree">
            <div
              v-for="category in store.categories"
              :key="category.id"
              class="tree-item"
            >
              <div
                class="category-row"
                :class="{ 
                  selected: store.selectedCategoryId === category.id,
                  expanded: store.isCategoryExpanded(category.id)
                }"
                @click="store.selectCategory(category.id)"
              >
                <span 
                  class="expand-icon"
                  @click.stop="store.toggleCategoryExpanded(category.id)"
                >
                  {{ store.isCategoryExpanded(category.id) ? '▼' : '▶' }}
                </span>
                <span class="category-icon">{{ getCategoryIcon(category.code) }}</span>
                <span class="category-name">{{ category.name }}</span>
                <span class="category-code">({{ category.code }})</span>
              </div>
              
              <div v-if="store.isCategoryExpanded(category.id)" class="type-list">
                <div
                  v-for="type in store.getTypesByCategory(category.id)"
                  :key="type.id"
                  class="type-row"
                  :class="{ selected: store.selectedTypeId === type.id }"
                  @click="store.selectType(type.id)"
                >
                  <span class="type-icon">{{ getTypeIcon(type.code) }}</span>
                  <span class="type-name">{{ type.name }}</span>
                  <span class="type-code">({{ type.code }})</span>
                </div>
                <div v-if="store.getTypesByCategory(category.id).length === 0" class="no-types">
                  暂无类型
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      <!-- Middle Panel: Reserved -->
      <div class="panel middle-panel">
        <div class="panel-header">
          <h3>行为算子</h3>
        </div>
        <div class="panel-content reserved">
          <div class="reserved-content">
            <span class="reserved-icon">🔧</span>
            <p>算子拓扑图</p>
            <p class="reserved-hint">待开发...</p>
          </div>
        </div>
      </div>

      <!-- Right Panel: Details -->
      <div class="panel right-panel">
        <div class="panel-header">
          <h3>类型详情</h3>
        </div>
        <div class="panel-content">
          <div v-if="!store.currentTypeDetail" class="empty-details">
            <p>请选择左侧分类下的类型</p>
          </div>
          <div v-else class="details-form">
            <div class="detail-row">
              <label>ID</label>
              <span>{{ store.currentTypeDetail.id }}</span>
            </div>
            <div class="detail-row">
              <label>名称</label>
              <span>{{ store.currentTypeDetail.name }}</span>
            </div>
            <div class="detail-row">
              <label>编码</label>
              <span class="code">{{ store.currentTypeDetail.code }}</span>
            </div>
            <div class="detail-row">
              <label>所属分类</label>
              <span>{{ store.selectedCategory?.name || '-' }}</span>
            </div>
            <div class="detail-row">
              <label>描述</label>
              <span>{{ store.currentTypeDetail.description || '-' }}</span>
            </div>
            <div class="detail-row">
              <label>图标</label>
              <span>{{ store.currentTypeDetail.icon || '-' }}</span>
            </div>
            <div class="detail-section">
              <h4>DIS属性</h4>
              <div class="detail-row">
                <label>DIS类别</label>
                <span>{{ store.currentTypeDetail.disCategory || '-' }}</span>
              </div>
              <div class="detail-row">
                <label>DIS子类别</label>
                <span>{{ store.currentTypeDetail.disSubcategory || '-' }}</span>
              </div>
            </div>
            <div class="detail-section">
              <h4>性能参数</h4>
              <div class="detail-row">
                <label>默认高度</label>
                <span>{{ store.currentTypeDetail.defaultAltitude ? store.currentTypeDetail.defaultAltitude + 'm' : '-' }}</span>
              </div>
              <div class="detail-row">
                <label>默认速度</label>
                <span>{{ store.currentTypeDetail.defaultSpeed ? store.currentTypeDetail.defaultSpeed + 'm/s' : '-' }}</span>
              </div>
              <div class="detail-row">
                <label>最大速度</label>
                <span>{{ store.currentTypeDetail.maxSpeed ? store.currentTypeDetail.maxSpeed + 'm/s' : '-' }}</span>
              </div>
              <div class="detail-row">
                <label>最大航程</label>
                <span>{{ store.currentTypeDetail.maxRange ? store.currentTypeDetail.maxRange + 'm' : '-' }}</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.model-library-page {
  height: 100%;
  padding: 24px 32px;
  overflow: hidden;
  background: #141420;
  color: #e0e0e0;
  display: flex;
  flex-direction: column;
}

.page-header {
  margin-bottom: 20px;
  flex-shrink: 0;
}

.page-header h1 {
  font-size: 24px;
  font-weight: 700;
  margin-bottom: 8px;
}

.subtitle {
  color: #888;
  font-size: 14px;
}

.three-panel-layout {
  flex: 1;
  display: flex;
  gap: 16px;
  overflow: hidden;
  min-height: 0;
}

.panel {
  background: #1e1e2e;
  border: 1px solid #2d2d3d;
  border-radius: 8px;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.left-panel {
  width: 320px;
  flex-shrink: 0;
}

.middle-panel {
  flex: 1;
  min-width: 200px;
}

.right-panel {
  width: 360px;
  flex-shrink: 0;
}

.panel-header {
  padding: 12px 16px;
  background: #252535;
  border-bottom: 1px solid #2d2d3d;
  flex-shrink: 0;
}

.panel-header h3 {
  margin: 0;
  font-size: 14px;
  font-weight: 600;
}

.panel-content {
  flex: 1;
  overflow-y: auto;
  padding: 8px;
}

.loading {
  text-align: center;
  padding: 40px;
  color: #888;
}

.empty {
  text-align: center;
  padding: 40px;
  color: #666;
  font-size: 13px;
}

.category-tree {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.tree-item {
  display: flex;
  flex-direction: column;
}

.category-row {
  display: flex;
  align-items: center;
  padding: 8px 10px;
  border-radius: 4px;
  cursor: pointer;
  transition: background 0.15s;
}

.category-row:hover {
  background: #2a2d3e;
}

.category-row.selected {
  background: #0e639c;
}

.expand-icon {
  width: 20px;
  font-size: 10px;
  color: #666;
  cursor: pointer;
}

.category-icon {
  margin-right: 8px;
  font-size: 16px;
}

.category-name {
  font-weight: 500;
  font-size: 13px;
}

.category-code {
  margin-left: 6px;
  font-size: 11px;
  color: #666;
}

.type-list {
  margin-left: 20px;
  display: flex;
  flex-direction: column;
  gap: 1px;
}

.type-row {
  display: flex;
  align-items: center;
  padding: 6px 10px;
  border-radius: 4px;
  cursor: pointer;
  transition: background 0.15s;
}

.type-row:hover {
  background: #2a2d3e;
}

.type-row.selected {
  background: #094771;
}

.type-icon {
  margin-right: 8px;
  font-size: 14px;
}

.type-name {
  font-size: 12px;
}

.type-code {
  margin-left: 6px;
  font-size: 10px;
  color: #666;
}

.no-types {
  padding: 8px 10px;
  font-size: 11px;
  color: #555;
  font-style: italic;
}

.reserved {
  display: flex;
  align-items: center;
  justify-content: center;
}

.reserved-content {
  text-align: center;
  color: #555;
}

.reserved-icon {
  font-size: 48px;
  display: block;
  margin-bottom: 16px;
  opacity: 0.5;
}

.reserved-content p {
  margin: 0;
  font-size: 14px;
}

.reserved-hint {
  font-size: 12px !important;
  color: #444 !important;
  margin-top: 8px !important;
}

.empty-details {
  display: flex;
  align-items: center;
  justify-content: center;
  height: 100%;
  color: #555;
  font-size: 13px;
}

.details-form {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.detail-row {
  display: flex;
  padding: 8px 0;
  border-bottom: 1px solid #2a2d3e;
}

.detail-row label {
  width: 80px;
  flex-shrink: 0;
  color: #666;
  font-size: 12px;
}

.detail-row span {
  flex: 1;
  font-size: 13px;
}

.detail-row span.code {
  color: #4fc3f7;
}

.detail-section {
  margin-top: 12px;
}

.detail-section h4 {
  margin: 0 0 8px;
  font-size: 12px;
  color: #888;
  text-transform: uppercase;
  letter-spacing: 0.5px;
}
</style>
