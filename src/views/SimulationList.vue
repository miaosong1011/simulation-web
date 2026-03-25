<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { scenarioApi, simulationApi } from '@/api/client'
import type { Scenario } from '@/types'

const router = useRouter()

const scenarios = ref<Scenario[]>([])
const loading = ref(false)
const starting = ref(false)
const selectedScenarioId = ref<number | null>(null)

const selectedScenario = computed(() => {
  if (!selectedScenarioId.value) return null
  return scenarios.value.find((item) => item.id === selectedScenarioId.value) || null
})

async function loadScenarios() {
  loading.value = true
  try {
    const res = await scenarioApi.list()
    scenarios.value = res.data.data || []
  } catch (e: any) {
    console.error('加载想定列表失败:', e)
  } finally {
    loading.value = false
  }
}

function selectScenario(id: number) {
  selectedScenarioId.value = id
}

function extractResident(payload: any): boolean {
  const root = payload && typeof payload === 'object' && !Array.isArray(payload) ? payload : {}
  const data = root.data && typeof root.data === 'object' && !Array.isArray(root.data) ? root.data : null
  return data?.resident === true || root.resident === true
}

async function handleStartSimulation() {
  if (!selectedScenario.value) {
    alert('请先选中一个想定')
    return
  }

  starting.value = true
  try {
    const currentRes = await simulationApi.current()
    const resident = extractResident(currentRes.data)

    if (!resident) {
      alert('当前仅 data.resident=true 允许进入仿真详情')
      return
    }

    router.push(`/simulation/${selectedScenario.value.id}`)
  } catch (e: any) {
    alert('开始仿真失败: ' + (e?.message || e))
  } finally {
    starting.value = false
  }
}

function formatDate(dateStr?: string | null) {
  if (!dateStr) return '-'
  return new Date(dateStr).toLocaleString('zh-CN')
}

function getScenarioStatusText(status: number) {
  if (status === 1) return '可用'
  if (status === 0) return '禁用'
  return String(status)
}

function getScenarioStatusClass(status: number) {
  if (status === 1) return 'status-running'
  if (status === 0) return 'status-stopped'
  return 'status-init'
}

onMounted(() => {
  loadScenarios()
})
</script>

<template>
  <div class="simulation-page">
    <div class="page-header">
      <div class="header-left">
        <h1>仿真推演</h1>
        <p class="subtitle">列表点击仅选中，选中后可开始仿真</p>
      </div>
      <div class="header-right">
        <button class="btn-primary" :disabled="!selectedScenarioId || starting || loading" @click="handleStartSimulation">
          {{ starting ? '校验中...' : '开始仿真' }}
        </button>
      </div>
    </div>

    <div v-if="selectedScenario" class="current-sim-card">
      <div class="sim-status-badge running">已选中</div>
      <div class="sim-info">
        <h3>{{ selectedScenario.name }}</h3>
        <p>ID: {{ selectedScenario.id }} | 创建时间: {{ formatDate(selectedScenario.createdAt) }}</p>
      </div>
    </div>

    <div v-if="loading" class="loading">加载中...</div>

    <div v-else-if="scenarios.length === 0" class="empty-state">
      <div class="empty-icon">🎯</div>
      <p>暂无想定数据</p>
    </div>

    <div v-else class="simulation-grid">
      <div
        v-for="item in scenarios"
        :key="item.id"
        class="simulation-card"
        :class="{ selected: selectedScenarioId === item.id }"
        @click="selectScenario(item.id)"
      >
        <div class="card-header">
          <span class="card-icon">🧭</span>
          <span class="status-badge" :class="getScenarioStatusClass(item.status)">
            {{ getScenarioStatusText(item.status) }}
          </span>
        </div>
        <h3 class="card-title">{{ item.name }}</h3>
        <div class="card-meta">
          <div class="meta-item">
            <span class="meta-label">想定ID</span>
            <span class="meta-value">#{{ item.id }}</span>
          </div>
          <div class="meta-item">
            <span class="meta-label">占用状态</span>
            <span class="meta-value">{{ item.inUse ? '使用中' : '空闲' }}</span>
          </div>
          <div class="meta-item">
            <span class="meta-label">描述</span>
            <span class="meta-value">{{ item.description || '-' }}</span>
          </div>
          <div class="meta-item">
            <span class="meta-label">创建时间</span>
            <span class="meta-value">{{ formatDate(item.createdAt) }}</span>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.simulation-page {
  height: 100%;
  padding: 32px 48px;
  overflow-y: auto;
  background: #141420;
  color: #e0e0e0;
}

.page-header {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  margin-bottom: 32px;
}

.header-left h1 {
  font-size: 24px;
  font-weight: 700;
  margin-bottom: 8px;
}

.subtitle {
  color: #888;
  font-size: 14px;
}

.btn-primary {
  padding: 10px 20px;
  background: #0e639c;
  color: #fff;
  border: none;
  border-radius: 6px;
  cursor: pointer;
  font-size: 14px;
  transition: background 0.2s;
}

.btn-primary:hover {
  background: #1177bb;
}

.btn-primary:disabled {
  background: #2c3e50;
  color: #7f8c8d;
  cursor: not-allowed;
}

.current-sim-card {
  display: flex;
  align-items: center;
  background: linear-gradient(135deg, #1a3a2a 0%, #0d2818 100%);
  border: 1px solid #2e7d5a;
  border-radius: 12px;
  padding: 20px 24px;
  margin-bottom: 24px;
}

.sim-status-badge {
  padding: 6px 12px;
  border-radius: 20px;
  font-size: 12px;
  font-weight: 600;
  margin-right: 16px;
}

.sim-status-badge.running {
  background: #2e7d32;
  color: #fff;
}

.sim-info {
  flex: 1;
}

.sim-info h3 {
  margin: 0 0 4px;
  font-size: 16px;
  color: #fff;
}

.sim-info p {
  margin: 0;
  font-size: 13px;
  color: #888;
}

.loading {
  text-align: center;
  padding: 60px;
  color: #888;
  font-size: 16px;
}

.empty-state {
  text-align: center;
  padding: 80px 20px;
}

.empty-icon {
  font-size: 48px;
  margin-bottom: 16px;
}

.empty-state p {
  color: #888;
  margin-bottom: 20px;
}

.simulation-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(340px, 1fr));
  gap: 20px;
}

.simulation-card {
  background: #1e1e2e;
  border: 1px solid #2d2d3d;
  border-radius: 12px;
  padding: 20px;
  cursor: pointer;
  transition: all 0.2s;
}

.simulation-card:hover {
  border-color: #0e639c;
  transform: translateY(-2px);
  box-shadow: 0 4px 20px rgba(0, 0, 0, 0.3);
}

.simulation-card.selected {
  border-color: #2e7d32;
  box-shadow: 0 0 0 1px #2e7d32;
}

.card-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 12px;
}

.card-icon {
  font-size: 24px;
}

.status-badge {
  padding: 4px 10px;
  border-radius: 12px;
  font-size: 11px;
  font-weight: 500;
}

.status-init {
  background: #3d3d3d;
  color: #aaa;
}

.status-running {
  background: #2e7d32;
  color: #fff;
}

.status-stopped {
  background: #c62828;
  color: #fff;
}

.card-title {
  font-size: 16px;
  font-weight: 600;
  margin: 0 0 16px;
  color: #e0e0e0;
}

.card-meta {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 12px;
}

.meta-item {
  display: flex;
  flex-direction: column;
}

.meta-label {
  font-size: 11px;
  color: #666;
  margin-bottom: 2px;
}

.meta-value {
  font-size: 13px;
  color: #aaa;
}
</style>
